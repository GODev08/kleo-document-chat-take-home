import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageModel } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { INSUFFICIENT_EVIDENCE_MESSAGE } from '@/lib/ai/evidence';
import { chatModel } from '@/lib/ai/models';
import { retrieveEvidence } from '@/lib/ai/retrieval';
import { createChat } from '@/lib/db';
import { DEMO_QUESTIONS, SAMPLE_DOCUMENT } from '@/lib/demo';
import { ask, findCitationMismatches, lastAssistantMessage, uploadSample } from './helpers';

/**
 * MOCKED MODEL: the chat model is the AI SDK's MockLanguageModelV4, scripted
 * per test to return exactly the tool input under test. These checks prove how
 * the server treats model output; they do not measure live model accuracy.
 * Everything else (routes, retrieval, SQL, persistence) is real, on the
 * fixture database.
 */

vi.mock('@/lib/ai/models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/models')>();
  return { ...actual, chatModel: vi.fn() };
});

const mockedChatModel = vi.mocked(chatModel);
const QUESTION = DEMO_QUESTIONS[0].question;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

const streamOf = <T,>(parts: T[]) =>
  new ReadableStream<T>({
    start(controller) {
      parts.forEach((part) => controller.enqueue(part));
      controller.close();
    },
  });

/** Step 0 calls showEvidence with `evidence`; step 1 writes `answer`. */
function scriptedModel(evidence: unknown[], answer: string): LanguageModel {
  return new MockLanguageModelV4({
    doStream: [
      {
        stream: streamOf([
          { type: 'stream-start', warnings: [] },
          {
            type: 'tool-call',
            toolCallId: 'call-1',
            toolName: 'showEvidence',
            input: JSON.stringify({ evidence }),
          },
          { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage },
        ]),
      },
      {
        stream: streamOf([
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 'answer' },
          { type: 'text-delta', id: 'answer', delta: answer },
          { type: 'text-end', id: 'answer' },
          { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
        ]),
      },
    ],
  });
}

describe('chat route with a mocked model', () => {
  let chatId: string;
  let answers = 0;

  beforeAll(async () => {
    chatId = await createChat();
    expect((await uploadSample(chatId)).status).toBe(201);
  });

  beforeEach(() => {
    mockedChatModel.mockReset();
  });

  it('resolves no citations when the model names labels that were not retrieved', async () => {
    mockedChatModel.mockReturnValue(
      scriptedModel(
        [
          { label: 'E42', title: 'Invented passage', relevance: 'Does not exist.' },
          { label: 'Laptop Refresh', title: 'A section name, not a label', relevance: 'No.' },
        ],
        'An answer the model wrote.',
      ),
    );

    const { text, citations } = await ask(chatId, QUESTION);

    expect(text).toBe('An answer the model wrote.');
    expect(citations).toEqual([]);
    const stored = await lastAssistantMessage(chatId, ++answers);
    expect(stored.citations).toEqual([]);
  });

  it('resolves a known label from the retrieved record and ignores metadata the model supplies', async () => {
    const [topHit] = await retrieveEvidence(chatId, QUESTION);
    mockedChatModel.mockReturnValue(
      scriptedModel(
        [
          {
            label: ' e1 ',
            title: 'Laptop replacement cycle',
            relevance: 'States the interval.',
            filename: 'invented.pdf',
            pageNumber: 99,
            excerpt: 'A fabricated quote.',
          },
          { label: 'E99', title: 'Unknown', relevance: 'Unknown.' },
        ],
        'Every 36 months.',
      ),
    );

    const { citations } = await ask(chatId, QUESTION);

    expect(citations).toEqual([
      {
        chunkId: topHit.chunkId,
        filename: SAMPLE_DOCUMENT.filename,
        pageNumber: null,
        sectionTitle: topHit.sectionTitle,
        excerpt: topHit.content,
        title: 'Laptop replacement cycle',
        relevance: 'States the interval.',
      },
    ]);
    expect(await findCitationMismatches(chatId, citations)).toEqual([]);
    const stored = await lastAssistantMessage(chatId, ++answers);
    expect(stored.citations).toEqual(citations);
  });

  it('answers deterministically without calling the model when nothing is retrieved', async () => {
    // A similarity floor no chunk can reach forces the empty-retrieval path.
    vi.stubEnv('RETRIEVAL_MIN_SIMILARITY', '1.01');

    const { text, citations, events } = await ask(chatId, QUESTION);

    expect(mockedChatModel).not.toHaveBeenCalled();
    expect(text).toBe(INSUFFICIENT_EVIDENCE_MESSAGE);
    expect(citations).toEqual([]);
    expect(events.some((event) => event.type.startsWith('tool-'))).toBe(false);
    const stored = await lastAssistantMessage(chatId, ++answers);
    expect(stored.content).toBe(INSUFFICIENT_EVIDENCE_MESSAGE);
    expect(stored.citations).toEqual([]);
  });
});
