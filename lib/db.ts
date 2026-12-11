import { neon, type NeonQueryPromise } from '@neondatabase/serverless';
import type {
  Citation,
  DocumentChunkInput,
  DocumentSummary,
  RetrievedChunk,
  StoredMessage,
} from '@/types';
import { RETRIEVAL_TOP_K } from '@/lib/config';
import { isFixtureMode } from '@/lib/fixture-mode';
import { createFixtureSql } from '@/lib/fixture-db';

export type SqlRow = Record<string, unknown>;

/**
 * The part of the Neon client this module uses. The fixture database
 * (lib/fixture-db.ts) implements the same surface over PGlite, so tests run
 * these exact queries against a real Postgres with pgvector.
 */
export interface SqlClient {
  (strings: TemplateStringsArray, ...values: unknown[]): PromiseLike<SqlRow[]>;
  query(text: string, params?: unknown[]): PromiseLike<SqlRow[]>;
  transaction(queries: PromiseLike<SqlRow[]>[]): Promise<unknown>;
}

let client: SqlClient | null = null;

/** Lazily created so a missing DATABASE_URL fails per-request, not at import. */
export function getSql(): SqlClient {
  if (client) return client;
  if (isFixtureMode()) {
    client = createFixtureSql();
    return client;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  client = createNeonSql(url);
  return client;
}

function createNeonSql(url: string): SqlClient {
  const sql = neon(url);
  return Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => sql(strings, ...values),
    {
      query: (text: string, params?: unknown[]) => sql.query(text, params),
      // Only ever given queries built by this same client, which are Neon's own
      // query promises; the interface just does not name Neon's type.
      transaction: (queries: PromiseLike<SqlRow[]>[]) =>
        sql.transaction(queries as NeonQueryPromise<false, false>[]),
    },
  );
}

/**
 * Neon is reached over HTTP, so a cold or briefly unavailable connection
 * surfaces as a fetch/connect error before the query is ever sent. Those are
 * retried with a short backoff; query errors (bad SQL, constraint violations)
 * are not.
 */
const TRANSIENT =
  /fetch failed|ConnectTimeout|UND_ERR_CONNECT_TIMEOUT|ECONNRESET|ETIMEDOUT|EAI_AGAIN/i;

function isTransient(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const cause = error.cause instanceof Error ? error.cause.message : String(error.cause ?? '');
  return TRANSIENT.test(`${error.message} ${cause}`);
}

/** Only wrap reads and idempotent writes: a retry must be safe to repeat. */
async function withRetry<T>(run: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt === attempts || !isTransient(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 400));
    }
  }
}

/** Chunk rows are inserted in batches to keep each HTTP transaction small. */
const CHUNK_INSERT_BATCH = 50;

export async function createChat(): Promise<string> {
  const sql = getSql();
  const rows = await withRetry(
    async () => (await sql`INSERT INTO chats DEFAULT VALUES RETURNING id`) as { id: string }[],
  );
  return rows[0].id;
}

export async function chatExists(chatId: string): Promise<boolean> {
  const sql = getSql();
  const rows = await withRetry(
    async () => (await sql`SELECT 1 FROM chats WHERE id = ${chatId}`) as unknown[],
  );
  return rows.length > 0;
}

type DocumentRow = {
  id: string;
  filename: string;
  mime_type: string;
  page_count: number | null;
  created_at: string;
  chunk_count: number;
};

export async function listDocuments(chatId: string): Promise<DocumentSummary[]> {
  const sql = getSql();

  const rows = await withRetry(
    async () =>
      (await sql`
        SELECT d.id, d.filename, d.mime_type, d.page_count, d.created_at,
               COUNT(c.id)::int AS chunk_count
        FROM documents d
        LEFT JOIN document_chunks c ON c.document_id = d.id
        WHERE d.chat_id = ${chatId}
        GROUP BY d.id
        ORDER BY d.created_at ASC
      `) as DocumentRow[],
  );

  return rows.map((row) => ({
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    pageCount: row.page_count,
    chunkCount: row.chunk_count,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

export async function countDocuments(chatId: string): Promise<number> {
  const sql = getSql();

  const rows = await withRetry(
    async () =>
      (await sql`
        SELECT COUNT(*)::int AS count FROM documents WHERE chat_id = ${chatId}
      `) as Array<{ count: number }>,
  );

  return rows[0]?.count ?? 0;
}

/**
 * Inserts the document and its chunks, then removes the document (cascading to
 * any chunks already written) if a batch fails, so a partially embedded
 * document never becomes searchable.
 */
export async function insertDocumentWithChunks(params: {
  chatId: string;
  filename: string;
  mimeType: string;
  content: string;
  pageCount: number | null;
  chunks: DocumentChunkInput[];
  embeddings: number[][];
}): Promise<DocumentSummary> {
  const sql = getSql();

  const rows = (await sql`
    INSERT INTO documents (chat_id, filename, mime_type, content, page_count)
    VALUES (${params.chatId}, ${params.filename}, ${params.mimeType},
            ${params.content}, ${params.pageCount})
    RETURNING id, created_at
  `) as Array<{ id: string; created_at: string }>;

  const document = rows[0];

  try {
    for (let start = 0; start < params.chunks.length; start += CHUNK_INSERT_BATCH) {
      const batch = params.chunks.slice(start, start + CHUNK_INSERT_BATCH);

      await sql.transaction(
        batch.map((chunk, offset) => {
          const embedding = JSON.stringify(params.embeddings[start + offset]);
          return sql`
            INSERT INTO document_chunks
              (document_id, content, chunk_index, page_number, section_title, embedding)
            VALUES
              (${document.id}, ${chunk.content}, ${chunk.chunkIndex},
               ${chunk.pageNumber}, ${chunk.sectionTitle}, ${embedding}::vector)
          `;
        }),
      );
    }
  } catch (error) {
    await sql`DELETE FROM documents WHERE id = ${document.id}`;
    throw error;
  }

  // Name the chat after its first document so the header is meaningful.
  await sql`
    UPDATE chats SET title = ${params.filename}
    WHERE id = ${params.chatId} AND title IS NULL
  `;

  return {
    id: document.id,
    filename: params.filename,
    mimeType: params.mimeType,
    pageCount: params.pageCount,
    chunkCount: params.chunks.length,
    createdAt: new Date(document.created_at).toISOString(),
  };
}

type ChunkRow = {
  id: string;
  content: string;
  page_number: number | null;
  section_title: string | null;
  filename: string;
  similarity: number;
};

/** Exact cosine search, scoped to the documents of a single chat. */
export async function searchChunks(
  chatId: string,
  embedding: number[],
  limit: number = RETRIEVAL_TOP_K,
): Promise<Omit<RetrievedChunk, 'label'>[]> {
  const sql = getSql();

  const rows = await withRetry(
    async () =>
      (await sql.query(
        `SELECT dc.id, dc.content, dc.page_number, dc.section_title, d.filename,
                1 - (dc.embedding <=> $1::vector) AS similarity
         FROM document_chunks dc
         JOIN documents d ON d.id = dc.document_id
         WHERE d.chat_id = $2
         ORDER BY dc.embedding <=> $1::vector
         LIMIT $3`,
        [JSON.stringify(embedding), chatId, limit],
      )) as ChunkRow[],
  );

  return rows.map((row) => ({
    chunkId: row.id,
    content: row.content,
    pageNumber: row.page_number,
    sectionTitle: row.section_title,
    filename: row.filename,
    similarity: Number(row.similarity),
  }));
}

type MessageRow = {
  id: string;
  role: string;
  content: string;
  metadata: { citations?: Citation[] } | null;
  created_at: string;
};

function toStoredMessage(row: MessageRow): StoredMessage {
  return {
    id: row.id,
    role: row.role === 'assistant' ? 'assistant' : 'user',
    content: row.content,
    citations: row.metadata?.citations ?? [],
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function listMessages(chatId: string): Promise<StoredMessage[]> {
  const sql = getSql();

  const rows = await withRetry(
    async () =>
      (await sql`
        SELECT id, role, content, metadata, created_at
        FROM messages
        WHERE chat_id = ${chatId}
        ORDER BY created_at ASC
      `) as MessageRow[],
  );

  return rows.map(toStoredMessage);
}

/**
 * Most recent turns, excluding the message being answered right now, so the
 * current question is never duplicated in the model context.
 */
export async function listRecentMessages(
  chatId: string,
  excludeMessageId: string,
  limit: number,
): Promise<StoredMessage[]> {
  const sql = getSql();

  const rows = await withRetry(
    async () =>
      (await sql`
        SELECT id, role, content, metadata, created_at
        FROM messages
        WHERE chat_id = ${chatId} AND id <> ${excludeMessageId}
        ORDER BY created_at DESC
        LIMIT ${limit}
      `) as MessageRow[],
  );

  return rows.map(toStoredMessage).reverse();
}

/** Idempotent: a retried request reuses the client-generated message id. */
export async function insertUserMessage(params: {
  id: string;
  chatId: string;
  content: string;
}): Promise<void> {
  const sql = getSql();

  await withRetry(async () => {
    await sql`
      INSERT INTO messages (id, chat_id, role, content)
      VALUES (${params.id}, ${params.chatId}, 'user', ${params.content})
      ON CONFLICT (id) DO NOTHING
    `;
  });
}

export async function insertAssistantMessage(params: {
  id: string;
  chatId: string;
  content: string;
  citations: Citation[];
}): Promise<void> {
  const sql = getSql();
  const metadata = JSON.stringify({ citations: params.citations });

  await withRetry(async () => {
    await sql`
      INSERT INTO messages (id, chat_id, role, content, metadata)
      VALUES (${params.id}, ${params.chatId}, 'assistant', ${params.content}, ${metadata}::jsonb)
      ON CONFLICT (id) DO NOTHING
    `;
  });
}
