import { RETRIEVAL_TOP_K, retrievalMinSimilarity } from '@/lib/config';
import { searchChunks } from '@/lib/db';
import { embedQuery } from '@/lib/ai/embeddings';
import type { RetrievedChunk } from '@/types';

/**
 * Embeds the question and returns the closest chunks from this chat's
 * documents. Labels (E1, E2, ...) are what the model references, so it never
 * has to reproduce identifiers or citation metadata.
 */
export async function retrieveEvidence(
  chatId: string,
  question: string,
): Promise<RetrievedChunk[]> {
  const embedding = await embedQuery(question);
  const rows = await searchChunks(chatId, embedding, RETRIEVAL_TOP_K);

  const floor = retrievalMinSimilarity();
  const kept = floor === null ? rows : rows.filter((row) => row.similarity >= floor);

  return kept.map((row, index) => ({ label: `E${index + 1}`, ...row }));
}
