import { embed, embedMany } from 'ai';
import { EMBEDDING_BATCH_SIZE, EMBEDDING_DIMENSIONS } from '@/lib/config';
import { embeddingModel, embeddingModelName, embeddingProviderOptions } from '@/lib/ai/models';

/** The embedding provider failed. Surfaced as HTTP 502. */
export class EmbeddingProviderError extends Error {
  constructor(cause: unknown) {
    super('The embedding service is unavailable.');
    this.name = 'EmbeddingProviderError';
    this.cause = cause;
  }
}

function assertDimensions(vectors: number[][]): void {
  const wrong = vectors.find((vector) => vector.length !== EMBEDDING_DIMENSIONS);
  if (wrong) {
    // Fail loudly rather than writing vectors the column cannot hold.
    throw new Error(
      `Embedding model "${embeddingModelName()}" returned ${wrong.length} dimensions, ` +
        `but the schema expects ${EMBEDDING_DIMENSIONS}.`,
    );
  }
}

/**
 * Embeds chunk texts in batches: a single `embedMany` call would send every
 * chunk at once, which can exceed the provider's per-request limits.
 */
export async function embedTexts(values: string[]): Promise<number[][]> {
  const vectors: number[][] = [];

  for (let start = 0; start < values.length; start += EMBEDDING_BATCH_SIZE) {
    const batch = values.slice(start, start + EMBEDDING_BATCH_SIZE);
    try {
      const { embeddings } = await embedMany({
        model: embeddingModel(),
        values: batch,
        providerOptions: embeddingProviderOptions(),
      });
      vectors.push(...embeddings);
    } catch (error) {
      throw new EmbeddingProviderError(error);
    }
  }

  assertDimensions(vectors);
  return vectors;
}

export async function embedQuery(value: string): Promise<number[]> {
  try {
    const { embedding } = await embed({
      model: embeddingModel(),
      value,
      providerOptions: embeddingProviderOptions(),
    });
    assertDimensions([embedding]);
    return embedding;
  } catch (error) {
    if (error instanceof EmbeddingProviderError) throw error;
    throw new EmbeddingProviderError(error);
  }
}
