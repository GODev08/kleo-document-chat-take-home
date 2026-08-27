# Kleo Document Chat

Upload a PDF, TXT or Markdown file inside a conversation and ask questions about it.
Answers stream in, are grounded strictly in the uploaded document, and every factual
claim is backed by expandable **Evidence Cards** showing the filename, page or section,
and the exact excerpt the answer came from.

## Live demo

**Live URL:** https://kleo-document-chat-take-home.vercel.app

## Repository

**GitHub:** https://github.com/GODev08/kleo-document-chat-take-home

## Overview

A single Next.js App Router application that implements a small retrieval-augmented
generation (RAG) pipeline:

1. A visit to `/` creates a chat row and redirects to `/c/{chatId}` — the URL is the
   conversation's identity.
2. A file uploaded from the composer is extracted, chunked, embedded and stored in Neon
   Postgres with `pgvector`.
3. A question is embedded, the closest chunks **belonging to that chat** are retrieved by
   exact cosine distance, and the model answers using only those passages.
4. The model records which passages it used through a tool call; the server resolves the
   citation metadata from the database and streams both the answer and the citations.
5. Everything is written back to Postgres, so refreshing the page restores the documents,
   the messages and the evidence cards.

## Tech stack

| Concern | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router, Turbopack), React 19 |
| Language | TypeScript (strict) |
| AI | Vercel AI SDK 7 (`ai`, `@ai-sdk/react`) |
| Model provider | Google AI Studio (`@ai-sdk/google`) by default; Vercel AI Gateway supported |
| Database | Neon Postgres + `pgvector` via `@neondatabase/serverless` |
| PDF extraction | `unpdf` |
| Validation | Zod 4 |
| Styling | Tailwind CSS 4 |
| Hosting | Vercel (Hobby plan) |

## Architecture

```
upload → extraction → chunking → embeddings → pgvector
                                                  ↓
                        grounded generation ← retrieval
                                 ↓
                     citations + evidence cards → Postgres
```

### Ingestion — `POST /api/documents`

`lib/documents/ingest.ts` runs the pipeline synchronously:

1. **Validate** — extension *and* MIME type, 4 MB size cap, chat must exist.
2. **Extract** (`lib/documents/extract.ts`)
   - **PDF**: `unpdf` with `mergePages: false`, so each page stays a separate unit and
     page numbers survive into every chunk. Text-based PDFs only (no OCR).
   - **Markdown**: split at ATX headings (`#`…`######`), skipping fenced code blocks, so
     each unit carries its nearest section title.
   - **TXT**: a single unit with no page or section metadata.
3. **Chunk** (`lib/documents/chunk.ts`) — ~1,200 characters with ~200 characters of
   overlap, packing whole paragraphs and falling back to sentence boundaries. Each unit is
   chunked independently, so **a chunk never mixes two pages or two sections** — that is
   what makes page/section citations trustworthy.
4. **Embed** (`lib/ai/embeddings.ts`) — `embedMany` in batches of 100, with a hard
   assertion that the returned vector width matches the `VECTOR(...)` column.
5. **Store** (`lib/db.ts`) — the document row, then chunks in batched transactions. If any
   batch fails the document is deleted (cascading to its chunks), so a half-embedded
   document is never searchable.

### Chat — `POST /api/chat`

1. Validate the body with Zod; reject unknown chats (404) and chats without documents (400).
2. Load recent history **excluding the incoming message id**, then insert the user message.
3. Embed the question and retrieve the top 6 chunks for this chat.
4. If nothing is retrieved, stream a fixed insufficient-evidence reply without calling the model.
5. Otherwise `streamText` runs a deliberate two-step loop (`stopWhen: isStepCount(2)`):
   - **Step 0** — `prepareStep` forces `toolChoice: { type: 'tool', toolName: 'showEvidence' }`,
     so the model must record which passages it used.
   - **Step 1** — `toolChoice: 'none'`, so the model writes the answer. Tool definitions stay
     in scope so the tool result remains valid for the provider.
6. `onEnd` persists the assistant message and its citations — but only if the stream
   finished cleanly, so an aborted or failed answer never leaves a truncated row behind.

## Database schema

Four tables (`db/schema.sql`):

```sql
chats            (id uuid pk, title text, created_at timestamptz)
documents        (id uuid pk, chat_id → chats, filename, mime_type,
                  content text, page_count int, created_at)
document_chunks  (id uuid pk, document_id → documents, content text,
                  chunk_index int, page_number int, section_title text,
                  embedding vector(768) not null)
messages         (id uuid pk, chat_id → chats, role 'user'|'assistant',
                  content text, metadata jsonb, created_at)
```

Both foreign keys cascade on delete. Indexes cover `documents(chat_id)`,
`document_chunks(document_id)` and `messages(chat_id, created_at)`.
`messages.metadata` stores `{ "citations": [...] }`, which is what allows evidence cards to
survive a reload.

> The `VECTOR(768)` width matches the default embedding model. Changing
> `AI_EMBEDDING_MODEL` means changing this dimension (and `EMBEDDING_DIMENSIONS`) together.

## Retrieval strategy

- The question is embedded with the same model used for the chunks.
- Search is scoped to the current chat by joining `documents` and filtering on `chat_id`,
  so one conversation can never read another's document.
- Exact cosine distance (`embedding <=> $1::vector`), top 6 chunks.
- Retrieved passages are labelled `E1…E6` for the prompt.
- `RETRIEVAL_MIN_SIMILARITY` can drop low-scoring chunks, but is **unset by default**.

**Why no default threshold.** Measured cosine similarity of the best-matching chunk against
the 4-page sample agreement:

| Question | Type | Top-1 similarity |
| --- | --- | --- |
| "What is the notice period for terminating the agreement?" | in scope | 0.781 |
| "Is there a cap on liability?" | in scope | 0.681 |
| "How much is the monthly fee?" | in scope | 0.669 |
| "What does this agreement say about intellectual property assignment?" | **out of scope** | 0.580 |
| "How do I bake sourdough bread?" | out of scope | 0.456 |
| "What is the capital of France?" | out of scope | 0.431 |

Obvious off-topic questions separate cleanly, but the hard case — a plausible legal topic
the document simply does not cover — scores 0.580, close enough to the in-scope band that
any threshold which caught it would risk rejecting real questions. Grounding is therefore
enforced by the prompt and the empty-selection path, which handled all six cases correctly
(see "Testing" below). The knob is left available for corpora where a clean gap exists.

## Citation strategy

> Citations are treated as application data rather than model-generated text. The model
> references retrieved evidence, while filename, page/section and excerpt are resolved from
> PostgreSQL so the model cannot fabricate citation metadata.

Concretely, the `showEvidence` tool input only accepts:

```ts
{ evidence: [{ label: "E2", title: "Termination notice", relevance: "Defines the notice period" }] }
```

The server (`lib/ai/evidence.ts`) maps each `label` back to the row retrieval returned and
builds the citation itself:

```ts
{ chunkId, filename, pageNumber, sectionTitle, excerpt,  // ← from Postgres
  title, relevance }                                     // ← model-supplied labels only
```

Unknown labels are dropped, duplicates removed, the list capped at 6, and the free-text
fields clamped. A hallucinated label yields no citation rather than a fabricated one.

The tool's input schema is deliberately permissive (no length or format constraints).
The AI SDK does not execute a tool call whose input fails schema validation, which would
leave the answer step unreachable — so limits are enforced by clamping in code, not by
rejection.

## Structured UI — Evidence Cards

`components/chat/evidence-card.tsx` renders the tool output as a collapsible list:

```
Evidence (2)
▶ Termination notice        services-agreement.pdf · Page 3
▶ Written notice delivery   services-agreement.pdf · Page 3
```

Expanding a card shows the model's one-line relevance note and the verbatim excerpt from
the database. Cards are real buttons with `aria-expanded`/`aria-controls`, so they are
keyboard accessible.

While the tool call is streaming the UI shows "Selecting evidence…"; a tool error degrades
to a short note instead of breaking the answer. Restored conversations are rebuilt into the
same `tool-showEvidence` part shape (`lib/ui-messages.ts`), so history and live streaming
share exactly one render path.

## Key trade-offs

### Exact vector search instead of HNSW
The expected corpus per chat is a single small document, so exact cosine similarity keeps
the solution simple and deterministic — no index build, no recall tuning, no surprises at
review time. At larger scale, add an HNSW index on `document_chunks.embedding`.

### Document content in Postgres instead of object storage
For a five-hour take-home the extracted text is stored in Postgres alongside its metadata.
In production the raw uploaded file would go to object storage (Vercel Blob or S3) while
Postgres kept metadata and extracted content, and uploads would go direct-to-storage —
which would also remove the 4 MB ceiling described below.

### Synchronous ingestion
Extraction, embedding and inserts all happen inside the upload request, which is simple to
reason about and easy to demo. For large documents or production traffic this belongs in a
background job with a status column the UI polls. The 300-chunk cap exists to keep this
honest within the function time budget.

### 4 MB upload cap (not 10 MB)
Vercel Functions reject request bodies larger than **4.5 MB**, so a 10 MB upload could not
reach the route on the target platform at all. The cap is set at 4 MB and enforced with a
clear error rather than allowing a platform-level failure. Larger files need the
object-storage path above.

### Provider: Google AI Studio, with the Gateway supported
The brief suggested the Vercel AI Gateway, and it is fully supported
(`AI_PROVIDER=gateway`). It is not the default because the Gateway's **free** credits are
rate-limited account-wide: measured during development, roughly two out of three requests
failed with HTTP 429, which would make a review of the live URL unreliable. Google AI
Studio's free tier needs no card and no paid credits. `lib/ai/models.ts` keeps both paths
behind one interface and auto-selects based on which key is present.

### No authentication
Explicitly excluded by the assignment. Consequently there is no multi-user isolation:
anyone with a chat URL can read that conversation. Chat ids are UUIDs, and retrieval is
always scoped by `chat_id`, but that is obscurity, not authorisation.

### No OCR
Text-based PDFs only. A scanned PDF is detected (no extractable text) and rejected with a
clear message rather than silently producing an empty document.

## Known limitations

These are deliberate scope decisions, not defects:

- **No OCR / scanned PDFs** — rejected with an explicit message.
- **One document workflow** — multiple uploads per chat work and are all searched, but
  there is no document management UI (rename, delete, re-index).
- **Synchronous ingestion** — a 300-chunk cap keeps uploads inside the function budget.
- **Basic chunking** — fixed-size with overlap; no semantic or layout-aware splitting, and
  no table/heading reconstruction for PDFs.
- **No reranker and no hybrid search** — pure dense retrieval, top-6.
- **No authentication or multi-user isolation** — see trade-offs.
- **Conversation history is plain text** — earlier turns are replayed as text without their
  citations, so follow-up questions are re-grounded from scratch each time.

## Future improvements

- Direct-to-Blob uploads plus background ingestion with a live status column.
- A reranking pass over the top-k chunks, and hybrid dense + full-text search.
- Clickable citations that open the source PDF at the cited page.
- Authentication and per-user chat isolation.

## Testing

Verified manually against the fixtures in `samples/` (a generated 4-page agreement,
a Markdown document with headings, and a plain-text file):

| Area | Result |
| --- | --- |
| PDF / TXT / Markdown upload | all ingest; 4-page PDF → 4 chunks with `page_number` 1–4 |
| Markdown section titles | `Architecture`, `Retrieval`, `Citations`, `Deployment` stored per chunk |
| TXT metadata | `page_number` and `section_title` null, as expected |
| Embeddings stored | 10/10 chunks, all 768 dimensions, none null |
| PDF page citations | fees → Page 2, termination → Page 3, liability → Page 4 (all correct) |
| Markdown section citation | retrieval question → `architecture.md · Retrieval` |
| Citation excerpts | byte-for-byte equal to the stored chunk content |
| Out-of-scope questions | **9/9 refused** across two rounds with zero citations, including a plausible-but-absent legal topic |
| In-scope controls after refusals | still answered correctly with citations (no over-refusal) |
| Reload persistence | documents, messages and evidence cards all restored from Postgres |
| Duplicate protection | same message id sent twice → exactly 1 row; 0 duplicate ids |
| No duplicated question | history query excludes the incoming message id (verified against the DB) |
| Error states | 415 unsupported, 413 oversized, 422 empty, 422 corrupt PDF, 404 unknown chat, 400 no document, 400 malformed body, 404 invalid chat URL |
| Gates | `pnpm lint`, `pnpm typecheck`, `pnpm build` all pass |

The same suite was re-run against the deployed Vercel URL after release. All results matched
local behaviour: PDF/Markdown/TXT ingestion (a 4-page PDF ingests in ~3 s), page and section
citations correct, 3/3 out-of-scope questions refused with zero citations, reload restoring
documents, messages and evidence cards, and every error state returning its expected status.

One production-only difference: a file above Vercel's 4.5 MB request-body limit is rejected
by the platform (`FUNCTION_PAYLOAD_TOO_LARGE`) before the route runs, so the app cannot
attach its own message. The client therefore checks the file size before uploading, and the
upload handler falls back to a friendly message if a response body is not JSON.

## Setup

Requires **Node.js 22** (`.nvmrc` provided) and pnpm.

```bash
nvm use            # Node 22
pnpm install
```

Create `.env.local` from the template:

```bash
cp .env.example .env.local
```

```dotenv
DATABASE_URL=postgresql://...        # Neon connection string
GOOGLE_GENERATIVE_AI_API_KEY=...     # https://aistudio.google.com/apikey (free, no card)

# Optional
# AI_GATEWAY_API_KEY=...             # use the Vercel AI Gateway instead
# AI_PROVIDER=google | gateway       # force a provider
# AI_CHAT_MODEL=gemini-3.5-flash-lite
# AI_EMBEDDING_MODEL=gemini-embedding-001
# EMBEDDING_DIMENSIONS=768           # must match db/schema.sql
# AI_REASONING_EFFORT=low
# RETRIEVAL_MIN_SIMILARITY=0.6
```

Apply the schema (idempotent), then start the app:

```bash
pnpm db:setup      # or paste db/schema.sql into the Neon SQL Editor
pnpm dev
```

Open http://localhost:3000 — a chat is created and you are redirected to `/c/{chatId}`.

### Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Development server |
| `pnpm build` / `pnpm start` | Production build / serve |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm db:setup` | Apply `db/schema.sql` using `DATABASE_URL` |

## Deployment (Vercel Hobby)

1. Push the repository to GitHub and import it at [vercel.com/new](https://vercel.com/new).
   The framework preset, build command and output are detected automatically.
2. Add the environment variables from `.env.local` (`DATABASE_URL`,
   `GOOGLE_GENERATIVE_AI_API_KEY`, plus any optional overrides) to the Vercel project.
3. Node.js 22 is selected automatically from `engines.node` in `package.json`.
4. Apply `db/schema.sql` to the Neon database used by the deployment (locally via
   `pnpm db:setup`, or the Neon SQL Editor).
5. Deploy, then open the production URL and upload a document to verify.

Both API routes declare `maxDuration = 60`, which is within Hobby limits and comfortably
covers synchronous ingestion of a capped document.

## AI tools used

Claude Code was used throughout for scaffolding, implementation, refactoring,
type/error debugging, generating test cases and reviewing the result.

Generated code was reviewed rather than accepted blindly. Two concrete examples:

**1. Verifying the SDK instead of trusting recalled APIs.** The AI SDK 7 surface differs
substantially from earlier versions (`instructions` replaced `system`, `onEnd` replaced
`onFinish`, `isStepCount` replaced `stepCountIs`, and the response helpers moved to
`createUIMessageStreamResponse` + `toUIMessageStream`). Rather than write from memory,
the installed package's bundled docs and type definitions were read first. That caught a
real mismatch: the first draft of the chat route used `writer.setOutcome` and an `outcome`
field in `onEnd`, which exist in `ai@7.0.83` but **not** in the `7.0.79` actually installed.
It was rewritten to use the `isAborted` and `finishReason` fields that version provides.

**2. Rejecting model-generated citation metadata.** The first design had the model return
citation objects directly — filename, page number and excerpt included. That was rejected:
an LLM can fabricate a page number as easily as a sentence, and a confidently wrong citation
is worse than none. The implementation now lets the model reference only opaque evidence
labels (`E1`…`E6`), while the server resolves filename, page, section and excerpt from the
PostgreSQL rows that retrieval actually returned. Citations became deterministic and
auditable, and a hallucinated label produces no citation at all.

A third correction worth noting: an early version of the `showEvidence` tool used a strict
Zod schema (`z.string().uuid()`, `.max(80)`). Reading the SDK source showed that a tool call
failing input validation is never executed — which would silently prevent the answer step
from running. The schema was loosened and the limits moved into the execute function.
