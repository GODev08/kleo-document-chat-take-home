import { google } from '@ai-sdk/google';
import type { EmbeddingModel, JSONValue, LanguageModel } from 'ai';
import { EMBEDDING_DIMENSIONS } from '@/lib/config';
import { isFixtureMode } from '@/lib/fixture-mode';
import { createFixtureChatModel, createFixtureEmbeddingModel } from '@/lib/ai/fixture-models';

/**
 * Two live providers are supported:
 *
 * - `google`  — Google AI Studio directly. Default when GOOGLE_GENERATIVE_AI_API_KEY
 *   is set, because its free tier is usable without paid credits.
 * - `gateway` — Vercel AI Gateway, which resolves plain "provider/model" strings.
 *   Selected when only AI_GATEWAY_API_KEY is set (or AI_PROVIDER=gateway).
 *
 * Both paths are driven by the same AI_CHAT_MODEL / AI_EMBEDDING_MODEL variables.
 *
 * `fixture` is not a provider: it is the deterministic scripted model used when
 * KLEO_FIXTURE_MODE=1 (see lib/fixture-mode.ts). It overrides both of the above.
 */
export type Provider = 'google' | 'gateway' | 'fixture';

const DEFAULTS = {
  google: { chat: 'gemini-3.5-flash-lite', embedding: 'gemini-embedding-001' },
  gateway: { chat: 'openai/gpt-5-nano', embedding: 'openai/text-embedding-3-small' },
  fixture: { chat: 'scripted-extractive', embedding: 'hashed-bag-of-words' },
} as const;

export function activeProvider(): Provider {
  if (isFixtureMode()) return 'fixture';
  const explicit = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (explicit === 'google' || explicit === 'gateway') return explicit;
  return process.env.GOOGLE_GENERATIVE_AI_API_KEY ? 'google' : 'gateway';
}

function modelId(variable: 'AI_CHAT_MODEL' | 'AI_EMBEDDING_MODEL', provider: Provider): string {
  const configured = provider === 'fixture' ? undefined : process.env[variable]?.trim();
  if (configured) return configured;
  return variable === 'AI_CHAT_MODEL' ? DEFAULTS[provider].chat : DEFAULTS[provider].embedding;
}

export function chatModel(): LanguageModel {
  const provider = activeProvider();
  if (provider === 'fixture') return createFixtureChatModel();
  const id = modelId('AI_CHAT_MODEL', provider);
  return provider === 'google' ? google(id) : id;
}

export function embeddingModel(): EmbeddingModel {
  const provider = activeProvider();
  if (provider === 'fixture') return createFixtureEmbeddingModel();
  const id = modelId('AI_EMBEDDING_MODEL', provider);
  return provider === 'google' ? google.embeddingModel(id) : id;
}

export function embeddingModelName(): string {
  return modelId('AI_EMBEDDING_MODEL', activeProvider());
}

/**
 * Gemini embeddings default to 3072 dimensions, so the desired size is
 * requested explicitly to match the `VECTOR(...)` column.
 */
export function embeddingProviderOptions(): Record<string, Record<string, JSONValue>> | undefined {
  if (activeProvider() !== 'google') return undefined;
  return { google: { outputDimensionality: EMBEDDING_DIMENSIONS } };
}
