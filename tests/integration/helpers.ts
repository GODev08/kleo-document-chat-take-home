import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { POST as chatRoute } from '@/app/api/chat/route';
import { POST as documentsRoute } from '@/app/api/documents/route';
import { getSql, listMessages } from '@/lib/db';
import { SAMPLE_DOCUMENT } from '@/lib/demo';
import type { Citation, StoredMessage } from '@/types';

/**
 * Helpers that call the real route handlers in-process. In the test
 * environment KLEO_FIXTURE_MODE=1, so the database is in-memory PGlite with
 * pgvector and db/schema.sql applied, and embeddings are deterministic.
 */

export async function uploadFile(chatId: string, filePath: string, type = 'text/markdown') {
  const bytes = await readFile(path.join(process.cwd(), filePath));
  const form = new FormData();
  form.set('chatId', chatId);
  form.set('file', new File([bytes], path.basename(filePath), { type }));
  return documentsRoute(new Request('http://localhost/api/documents', { method: 'POST', body: form }));
}

export const uploadSample = (chatId: string) =>
  uploadFile(chatId, path.join('public', SAMPLE_DOCUMENT.url));

type StreamEvent = { type: string } & Record<string, unknown>;

/** Parses the UI message stream (server-sent events) the chat route returns. */
function parseEvents(body: string): StreamEvent[] {
  return body
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => JSON.parse(line.slice('data: '.length)) as StreamEvent);
}

export async function ask(chatId: string, question: string) {
  const response = await chatRoute(
    new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        id: chatId,
        message: { id: crypto.randomUUID(), role: 'user', parts: [{ type: 'text', text: question }] },
        trigger: 'submit-message',
      }),
    }),
  );

  const body = await response.text();
  if (!response.ok) return { status: response.status, body, text: '', citations: [], events: [] };

  const events = parseEvents(body);
  const text = events
    .filter((event) => event.type === 'text-delta')
    .map((event) => event.delta)
    .join('');
  const toolOutput = events.find((event) => event.type === 'tool-output-available');
  const citations = ((toolOutput?.output as { citations?: Citation[] } | undefined)?.citations ??
    []) as Citation[];

  return { status: response.status, body, text, citations, events };
}

/** Persistence runs in the stream's onEnd, so wait briefly for the row. */
export async function lastAssistantMessage(chatId: string, expectedCount: number) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const assistants = (await listMessages(chatId)).filter((message) => message.role === 'assistant');
    if (assistants.length >= expectedCount) return assistants[expectedCount - 1] as StoredMessage;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Expected ${expectedCount} assistant messages in chat ${chatId}`);
}

/** The stored chunk a citation points at, constrained to the given chat. */
export async function storedChunk(chatId: string, chunkId: string) {
  const rows = (await getSql()`
    SELECT dc.content, dc.page_number, dc.section_title, d.filename
    FROM document_chunks dc
    JOIN documents d ON d.id = dc.document_id
    WHERE dc.id = ${chunkId} AND d.chat_id = ${chatId}
  `) as Array<{ content: string; page_number: number | null; section_title: string | null; filename: string }>;
  return rows[0];
}

/**
 * Chunk ids of citations that do not match, field for field, a chunk stored for
 * this chat. An empty result means every citation came from this chat's rows.
 */
export async function findCitationMismatches(chatId: string, citations: Citation[]) {
  const mismatches: string[] = [];
  for (const citation of citations) {
    const row = await storedChunk(chatId, citation.chunkId);
    if (
      !row ||
      row.content !== citation.excerpt ||
      row.filename !== citation.filename ||
      row.page_number !== citation.pageNumber ||
      row.section_title !== citation.sectionTitle
    ) {
      mismatches.push(citation.chunkId);
    }
  }
  return mismatches;
}
