# Kleo Document Chat

Upload a PDF, TXT or Markdown file into a conversation and ask questions about it.
Answers stream in, grounded only in that document, and each one is backed by expandable
**evidence cards** that show the filename, page or section, and the exact excerpt.
The server builds the cards from the database rows retrieval returned, so the model
cannot invent a citation.

Next.js 16 · TypeScript · Vercel AI SDK 7 · Postgres + pgvector · Vitest · Playwright

- **Live demo:** https://kleo-document-chat-take-home.vercel.app
- **Source:** https://github.com/GODev08/kleo-document-chat-take-home
- **CI:** [`.github/workflows/ci.yml`](.github/workflows/ci.yml). Lint, typecheck,
  unit/integration tests, build and a Playwright smoke test, with no secrets.

## Try it in 90 seconds

1. Open the [live demo](https://kleo-document-chat-take-home.vercel.app). A new chat
   is created at `/c/{id}`.
2. Click **Use the sample document** and wait for **Ready**. The sample is a short,
   synthetic policy for a fictional company:
   [`public/demo/sample-equipment-travel-policy.md`](public/demo/sample-equipment-travel-policy.md).
3. Click the **Known answer** suggestion, then **Send**.
4. Expand the evidence card. It shows `sample-equipment-travel-policy.md · Laptop Refresh`
   and the stored excerpt.
5. Click **Not in the document**, then **Send**. The assistant declines and shows no
   evidence.
6. Reload the page. The messages and evidence cards come back from Postgres.

| Question (copy/paste) | What it tests | Expected result |
| --- | --- | --- |
| `How often are laptops replaced?` | Known answer, one citation | Every 36 months, or sooner if a repair quote exceeds half the cost of a new machine. Evidence: **Laptop Refresh**. |
| `How much is the home office stipend, and how long do I have to submit the claim?` | Needs two sections | 600 euros, claimable in the first 90 days; each claim within 30 days of purchase. Evidence: **Home Office Stipend** and **Expense Claims**. |
| `What is the parental leave policy?` | Not in the document | "I couldn't find enough information in the uploaded document to answer that." No evidence cards. |

The live demo calls a real model, so the wording varies. The facts and cited sections
should match the table. The same questions and expectations live in
[`lib/demo.ts`](lib/demo.ts), which the tests use too.

### No API key or live demo? Run fixture mode locally

```bash
pnpm install
pnpm demo:fixture        # http://localhost:3000, no API key and no database needed
```

Fixture mode runs the real routes, SQL, retrieval, citation resolution and UI against
an in-memory Postgres with pgvector ([PGlite](https://pglite.dev)), but replaces the
model with a **deterministic scripted one**. The chat screen shows a *"Fixture mode —
not live AI"* banner, and every answer is labelled *scripted fixture*. The scripted model picks
passages by shared keywords and quotes the best sentence, so fixture mode shows how the
pipeline behaves, **not** how well a live model answers. It is ignored on Vercel. See
[`lib/fixture-mode.ts`](lib/fixture-mode.ts).

### Using the public demo safely

- **Upload only synthetic or public documents.** There is no authentication: anyone who
  has a chat URL can read that chat. Chat ids are random UUIDs, but that is not access
  control.
- If the deployment uses the Gemini API free tier (the documented default), Google's
  terms for unpaid use allow submitted content to be used to improve its products.
- Limits: text-based PDF, TXT or Markdown; 4 MB per file; 300 chunks per document; no OCR.
- Free-tier model quotas apply. An answer can fail with "temporarily unavailable"; retry
  after a moment.
- Uploaded documents and chats are kept indefinitely; there is no delete button.

**Gaps to close before posting the link widely** (fine for sending to reviewers):
no per-IP rate limiting on `/api/chat` or `/api/documents`, so one visitor can use up the
model quota or fill the database; no retention or cleanup job; every visit to `/` creates
a chat row, crawlers included; no authentication or content moderation.

## Proof: run the checks

```bash
pnpm lint
pnpm typecheck                            # next typegen && tsc --noEmit
pnpm test                                 # Vitest: unit + integration
pnpm exec playwright install chromium     # once
pnpm test:e2e                             # next build, then Playwright against next start
```

None of these need a database, an API key or network services. The integration and E2E
tests run in fixture mode, and each run starts with an empty in-memory database.

| Behaviour | Where it is checked |
| --- | --- |
| Citation labels resolve to the right filename, page or section, and excerpt from the retrieved records; unknown labels produce no citation; metadata sent by the model is ignored | [`tests/unit/evidence.test.ts`](tests/unit/evidence.test.ts); [`tests/integration/chat-route-mocked-model.test.ts`](tests/integration/chat-route-mocked-model.test.ts) (**mocked model**) |
| Insufficient evidence: when nothing is retrieved, a fixed reply and the model is never called; when the model selects nothing, no citations | [`chat-route-mocked-model.test.ts`](tests/integration/chat-route-mocked-model.test.ts); [`demo-questions.test.ts`](tests/integration/demo-questions.test.ts) (**scripted fixture model**) |
| Retrieval stays inside the current chat, checked with two chats whose documents contradict each other | [`tests/integration/chat-isolation.test.ts`](tests/integration/chat-isolation.test.ts) |
| Oversized files are blocked before any request; a non-JSON error from the host gets a readable message | [`tests/unit/upload-client.test.ts`](tests/unit/upload-client.test.ts); [`tests/e2e/demo-flow.spec.ts`](tests/e2e/demo-flow.spec.ts) |
| Start a chat, upload the sample, ask, open the evidence card, reload, and see the chat and evidence persist | [`tests/e2e/demo-flow.spec.ts`](tests/e2e/demo-flow.spec.ts) |

**What the tests do not prove.** Mocked and scripted models check how the server handles
model output, not whether a live model answers correctly. The fixture database is
PGlite running the same `db/schema.sql` and the same queries, not Neon itself. The Vercel
4.5 MB limit is simulated, not hit.

## Key code

| File | What to look at |
| --- | --- |
| [`app/api/chat/route.ts`](app/api/chat/route.ts) | Validation, chat-scoped retrieval, the empty-evidence path, the two-step tool loop (choose evidence, then answer), persistence only after a clean finish |
| [`lib/ai/evidence.ts`](lib/ai/evidence.ts) | `showEvidence`: the model sends labels; the server resolves citations from the retrieved rows |
| [`lib/db.ts`](lib/db.ts) | `searchChunks`: exact cosine search filtered by `chat_id` |
| [`lib/documents/`](lib/documents/) | Per-page PDF and per-heading Markdown extraction; chunks never cross a page or section |
| [`lib/upload-client.ts`](lib/upload-client.ts) | Size check before upload, and the fallback for non-JSON errors |
| [`components/chat/evidence-card.tsx`](components/chat/evidence-card.tsx) | Accessible, collapsible evidence cards |
| [`lib/fixture-mode.ts`](lib/fixture-mode.ts), [`lib/fixture-db.ts`](lib/fixture-db.ts), [`lib/ai/fixture-models.ts`](lib/ai/fixture-models.ts) | The keyless test and demo harness |

## What I built

- **A document-grounded RAG chat in one Next.js App Router app.** Upload → extraction
  (`unpdf` per page, Markdown per heading) → chunking that never crosses a page or
  section → Gemini embeddings in pgvector → exact cosine retrieval scoped to the chat →
  answers streamed with AI SDK 7 → messages and citations saved to Postgres.
- **Citations the model cannot fabricate.** A forced `showEvidence` tool call selects
  passage labels, and the server turns them into citations from the database rows.
- **Evidence cards that survive a reload.** Live and restored messages share one
  render path ([`lib/ui-messages.ts`](lib/ui-messages.ts)).
- **Failure handling.** Specific statuses for each upload error, safe error messages
  for the stream, and nothing saved from an aborted or failed answer.
- **A reviewable proof layer** (this update): the synthetic sample and suggested
  questions, a keyless fixture mode, 27 Vitest tests and 2 Playwright tests, and CI
  that needs no secrets.

## Two engineering decisions

### 1. The server resolves citation metadata from retrieved records

- **Failure mode:** a model can make up a page number or a quote as easily as a
  sentence. A confident, wrong citation is worse than none, because it makes an
  unsupported answer look verified.
- **Change:** the `showEvidence` tool accepts only a label (`E1`…`E6`), a short title and
  a one-line relevance note. [`createShowEvidenceTool`](lib/ai/evidence.ts) maps each label
  to the row that retrieval returned for this request, and copies filename, page,
  section and excerpt from that row. A label that was not retrieved is dropped.
  Duplicates are removed and the list is capped.
- **Check:** [`tests/unit/evidence.test.ts`](tests/unit/evidence.test.ts) covers
  resolution, unknown labels and ignored model metadata.
  [`chat-route-mocked-model.test.ts`](tests/integration/chat-route-mocked-model.test.ts)
  sends unknown labels and fake metadata through the real route with a mocked model and
  checks the streamed and stored citations. The integration tests compare every citation
  field by field with its stored chunk. If `execute` is changed to accept a filename
  supplied by the model, the unit test fails.

### 2. The client rejects oversized files before uploading

- **Failure mode:** Vercel functions reject request bodies over 4.5 MB before the route
  runs, so the route's JSON `413` never arrives. The platform replies with plain text
  (`FUNCTION_PAYLOAD_TOO_LARGE`), and a client that expects JSON shows a confusing error
  or none.
- **Change:** [`lib/upload-client.ts`](lib/upload-client.ts) checks the 4 MB app limit
  in the browser and sends no request for a larger file. Error bodies that are not JSON
  get a readable fallback, with a size-specific message for `413`.
- **Check:** [`tests/unit/upload-client.test.ts`](tests/unit/upload-client.test.ts)
  confirms that a 4 MB + 1 byte file never calls `fetch` and that plain-text `413` and
  HTML `502` responses produce readable messages. The second test in
  [`tests/e2e/demo-flow.spec.ts`](tests/e2e/demo-flow.spec.ts) checks the same in a real
  browser: it counts the network requests and stubs a plain-text `413`.

More detail, including what was verified locally, in CI and on the live deployment:
[`docs/portfolio-evidence.md`](docs/portfolio-evidence.md).

---

# Architecture and design notes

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
| Testing | Vitest, Playwright, PGlite + pgvector (in-process Postgres for fixture mode) |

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

## Automated tests

See [Proof: run the checks](#proof-run-the-checks) at the top for commands and what each
test covers. Layout:

```
tests/unit/          pure logic: citation resolution, upload client, message restore
tests/integration/   real route handlers + real SQL on in-memory PGlite (fixture mode)
tests/e2e/           Playwright against the production build in fixture mode
tests/fixtures/      a second synthetic document for the chat-isolation test
```

## Manual verification (original take-home)

These checks were done by hand when the project was first built, before the automated
suite existed. They were not re-run as part of the portfolio update.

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
| `pnpm typecheck` | `next typegen && tsc --noEmit` (route types are generated first, so it works on a fresh clone) |
| `pnpm test` | Vitest unit + integration tests (fixture mode, no secrets) |
| `pnpm test:e2e` | `next build`, then Playwright against `next start` in fixture mode |
| `pnpm demo:fixture` | Dev server in fixture mode: no API key, no database, scripted answers |
| `pnpm db:setup` | Apply `db/schema.sql` using `DATABASE_URL` |

`PLAYWRIGHT_CHANNEL=chrome` (or `msedge`) makes Playwright use an installed browser
instead of downloading Chromium.

## Deployment (Vercel Hobby)

1. Push the repository to GitHub and import it at [vercel.com/new](https://vercel.com/new).
   The framework preset, build command and output are detected automatically.
2. Add the environment variables from `.env.local` (`DATABASE_URL`,
   `GOOGLE_GENERATIVE_AI_API_KEY`, plus any optional overrides) to the Vercel project.
3. Node.js 22 is selected automatically from `engines.node` in `package.json`.
4. Apply `db/schema.sql` to the Neon database used by the deployment (locally via
   `pnpm db:setup`, or the Neon SQL Editor).
5. Deploy, then open the production URL and upload a document to verify.
6. Do not set `KLEO_FIXTURE_MODE` on Vercel. It is ignored there, so a deployment always
   uses the live model and the real database.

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
