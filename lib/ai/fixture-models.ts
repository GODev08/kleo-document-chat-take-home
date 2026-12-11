import type { EmbeddingModel, LanguageModel } from 'ai';
import { EMBEDDING_DIMENSIONS } from '@/lib/config';
import { INSUFFICIENT_EVIDENCE_MESSAGE } from '@/lib/ai/evidence';

/**
 * Deterministic stand-ins for the embedding and chat models, used only in
 * fixture mode (see lib/fixture-mode.ts). They exist so CI and keyless reviews
 * can exercise the real pipeline end to end. They are NOT a language model and
 * say nothing about live answer quality:
 *
 * - Embeddings are a hashed bag of word stems, so cosine similarity measures
 *   shared vocabulary.
 * - The chat model is extractive. Step 0 picks the passages that share at least
 *   two key terms with the question; step 1 answers with the best-matching
 *   sentence from each, or the insufficient-evidence message when none qualify.
 */

type LanguageModelV4 = Extract<LanguageModel, { specificationVersion: 'v4' }>;
type CallOptions = Parameters<LanguageModelV4['doStream']>[0];
type StreamResult = Awaited<ReturnType<LanguageModelV4['doStream']>>;
type StreamPart = StreamResult['stream'] extends ReadableStream<infer Part> ? Part : never;
type EmbeddingModelV4 = Extract<EmbeddingModel, { specificationVersion: 'v4' }>;

const STOPWORDS = new Set(
  `a an the and or but if of to in on at by for with from as is are was were be been being
  do does did have has had i me my we our you your he she they them it its this that these
  those what which who whom when where why how much many long often can could should would
  will may might must shall there here about any all some no not than then so such into per
  up out over under also only just more most very`.split(/\s+/),
);

/** Crude suffix stripping, applied identically to questions and passages. */
function stem(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  let stemmed = word;
  if (!word.endsWith('ss')) {
    for (const suffix of ['ing', 'ed', 'es', 's']) {
      if (word.length > suffix.length + 3 && word.endsWith(suffix)) {
        stemmed = word.slice(0, -suffix.length);
        break;
      }
    }
  }
  return stemmed.length > 4 && stemmed.endsWith('e') ? stemmed.slice(0, -1) : stemmed;
}

export function keyTerms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 1 && !STOPWORDS.has(word))
    .map(stem);
}

/** FNV-1a: a stable 32-bit hash, so a term always lands in the same dimension. */
function hash(term: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < term.length; index++) {
    value ^= term.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

export function fixtureEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const term of keyTerms(text)) vector[hash(term) % EMBEDDING_DIMENSIONS] += 1;

  const norm = Math.hypot(...vector);
  // pgvector cosine distance is undefined for a zero vector.
  if (norm === 0) {
    vector[0] = 1;
    return vector;
  }
  return vector.map((value) => value / norm);
}

type Passage = { label: string; title: string; content: string };

/** Reads back the prompt produced by `buildQuestionPrompt` (lib/ai/evidence.ts). */
export function parseQuestionPrompt(prompt: string): { question: string; passages: Passage[] } {
  const question = /^Question: (.*)$/m.exec(prompt)?.[1]?.trim() ?? '';
  const passages: Passage[] = [];
  const blocks = prompt.split(/^\[(E\d+)\]$/m);

  for (let index = 1; index < blocks.length; index += 2) {
    const label = blocks[index];
    const body = blocks[index + 1] ?? '';
    const field = (name: string) => new RegExp(`^${name}: (.*)$`, 'm').exec(body)?.[1]?.trim();
    const contentStart = body.indexOf('Content:\n');
    const content = contentStart === -1 ? '' : body.slice(contentStart + 'Content:\n'.length).trim();
    const page = field('Page');
    const title = field('Section') ?? (page ? `Page ${page}` : field('Filename') ?? label);
    passages.push({ label, title, content });
  }

  return { question, passages };
}

type Selection = Passage & { matched: number };

const MIN_SHARED_TERMS = 2;
const MAX_SELECTED = 3;

/**
 * Greedy cover: take passages sharing at least two key terms with the question,
 * best first, while each still contributes a term not already covered.
 */
export function selectPassages(question: string, passages: Passage[]): Selection[] {
  const wanted = new Set(keyTerms(question));
  const candidates = passages
    .map((passage, order) => {
      const shared = new Set(keyTerms(passage.content).filter((term) => wanted.has(term)));
      return { passage, shared, order };
    })
    .filter((candidate) => candidate.shared.size >= MIN_SHARED_TERMS)
    .sort((a, b) => b.shared.size - a.shared.size || a.order - b.order);

  const covered = new Set<string>();
  const selected: Selection[] = [];

  for (const { passage, shared } of candidates) {
    const fresh = [...shared].filter((term) => !covered.has(term));
    if (fresh.length === 0) continue;
    fresh.forEach((term) => covered.add(term));
    selected.push({ ...passage, matched: shared.size });
    if (selected.length === MAX_SELECTED) break;
  }

  return selected;
}

function bestSentence(question: string, content: string): string {
  const wanted = new Set(keyTerms(question));
  const sentences = content
    .split('\n')
    .filter((line) => !/^\s*(#|>)/.test(line))
    .join(' ')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);

  let best = sentences[0] ?? '';
  let bestScore = -1;
  for (const sentence of sentences) {
    const score = new Set(keyTerms(sentence).filter((term) => wanted.has(term))).size;
    if (score > bestScore) {
      best = sentence;
      bestScore = score;
    }
  }
  return best.trim();
}

function selectFromPrompt(prompt: string) {
  const { question, passages } = parseQuestionPrompt(prompt);
  return { question, selected: question ? selectPassages(question, passages) : [] };
}

/** Step 0: the `showEvidence` tool input. Labels only, like a real model. */
export function scriptEvidenceSelection(prompt: string) {
  return {
    evidence: selectFromPrompt(prompt).selected.map((passage) => ({
      label: passage.label,
      title: passage.title,
      relevance: `Scripted fixture selection: shares ${passage.matched} key terms with the question.`,
    })),
  };
}

/** Step 1: the answer text. */
export function scriptAnswer(prompt: string): string {
  const { question, selected } = selectFromPrompt(prompt);
  if (selected.length === 0) return INSUFFICIENT_EVIDENCE_MESSAGE;
  return selected.map((passage) => bestSentence(question, passage.content)).join(' ');
}

const NO_USAGE = {
  inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: undefined, text: undefined, reasoning: undefined },
};

function lastUserText(options: CallOptions): string {
  const user = options.prompt.findLast((message) => message.role === 'user');
  if (!user || user.role !== 'user') return '';
  return user.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

function streamOf(parts: StreamPart[]): ReadableStream<StreamPart> {
  return new ReadableStream({
    start(controller) {
      parts.forEach((part) => controller.enqueue(part));
      controller.close();
    },
  });
}

export function createFixtureChatModel(): LanguageModelV4 {
  let calls = 0;

  return {
    specificationVersion: 'v4',
    provider: 'fixture',
    modelId: 'scripted-extractive',
    supportedUrls: {},
    doGenerate: async () => {
      throw new Error('The fixture chat model only supports streaming.');
    },
    doStream: async (options) => {
      const prompt = lastUserText(options);
      const id = `fixture-${++calls}`;

      // The route forces the showEvidence tool on step 0 and disables tools on step 1.
      if (options.toolChoice?.type === 'tool') {
        const input = scriptEvidenceSelection(prompt);
        return {
          stream: streamOf([
            { type: 'stream-start', warnings: [] },
            {
              type: 'tool-call',
              toolCallId: id,
              toolName: options.toolChoice.toolName,
              input: JSON.stringify(input),
            },
            { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage: NO_USAGE },
          ]),
        };
      }

      const words = scriptAnswer(prompt).split(/(?<= )/);
      return {
        stream: streamOf([
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id },
          ...words.map((delta): StreamPart => ({ type: 'text-delta', id, delta })),
          { type: 'text-end', id },
          { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: NO_USAGE },
        ]),
      };
    },
  };
}

export function createFixtureEmbeddingModel(): EmbeddingModelV4 {
  return {
    specificationVersion: 'v4',
    provider: 'fixture',
    modelId: 'hashed-bag-of-words',
    maxEmbeddingsPerCall: undefined,
    supportsParallelCalls: true,
    doEmbed: async ({ values }) => ({ embeddings: values.map(fixtureEmbedding), warnings: [] }),
  };
}
