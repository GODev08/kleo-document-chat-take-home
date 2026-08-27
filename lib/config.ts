/** Central place for tunables so limits are easy to find and explain. */

/** Vercel Functions cap request bodies at 4.5 MB, so stay just below it. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Keeps synchronous ingestion inside the function time budget. */
export const MAX_CHUNKS_PER_DOCUMENT = 300;

export const CHUNK_MAX_CHARS = 1200;
export const CHUNK_OVERLAP_CHARS = 200;

/** Must match the VECTOR(...) dimension in db/schema.sql. */
export const EMBEDDING_DIMENSIONS = Number(process.env.EMBEDDING_DIMENSIONS ?? 768);

/** Chunks are embedded in batches to stay under provider per-request limits. */
export const EMBEDDING_BATCH_SIZE = 100;

/** Number of chunks retrieved per question. */
export const RETRIEVAL_TOP_K = 6;

/** Conversation turns replayed to the model alongside the current question. */
export const HISTORY_TURN_LIMIT = 10;

export const MAX_QUESTION_CHARS = 4000;

type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high';
const REASONING_EFFORTS: readonly ReasoningEffort[] = ['none', 'minimal', 'low', 'medium', 'high'];

export const reasoningEffort = (): ReasoningEffort => {
  const value = process.env.AI_REASONING_EFFORT?.trim();
  return REASONING_EFFORTS.find((effort) => effort === value) ?? 'low';
};

/**
 * Optional cosine-similarity floor for retrieved chunks. Unset by default: the
 * grounding prompt plus the empty-evidence path handle out-of-scope questions,
 * and a badly chosen floor causes false "insufficient evidence" answers.
 */
export const retrievalMinSimilarity = (): number | null => {
  const raw = process.env.RETRIEVAL_MIN_SIMILARITY;
  if (!raw) return null;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : null;
};
