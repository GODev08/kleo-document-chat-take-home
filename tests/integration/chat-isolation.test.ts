import { beforeAll, describe, expect, it } from 'vitest';
import { retrieveEvidence } from '@/lib/ai/retrieval';
import { createChat, listMessages } from '@/lib/db';
import { DEMO_QUESTIONS, SAMPLE_DOCUMENT } from '@/lib/demo';
import { ask, findCitationMismatches, uploadFile, uploadSample } from './helpers';

/**
 * Two chats, two documents that disagree: the sample says laptops are replaced
 * every 36 months, the other fixture says 24. Any retrieval leak between chats
 * shows up as the wrong filename or the wrong number.
 *
 * Retrieval runs the real pgvector query (lib/db.ts searchChunks) on the fixture
 * database. Answers use the scripted FIXTURE MODEL, not a live LLM.
 */

const OTHER_FIXTURE = 'tests/fixtures/other-team-hardware-notes.md';
const OTHER_FILENAME = 'other-team-hardware-notes.md';
const LAPTOP_QUESTION = DEMO_QUESTIONS[0].question;

describe('retrieval is scoped to the current chat', () => {
  let sampleChat: string;
  let otherChat: string;

  beforeAll(async () => {
    [sampleChat, otherChat] = await Promise.all([createChat(), createChat()]);
    expect((await uploadSample(sampleChat)).status).toBe(201);
    expect((await uploadFile(otherChat, OTHER_FIXTURE)).status).toBe(201);
  });

  it("returns only the current chat's chunks, even when another chat holds a closer match", async () => {
    const [sampleHits, otherHits] = await Promise.all([
      retrieveEvidence(sampleChat, LAPTOP_QUESTION),
      retrieveEvidence(otherChat, LAPTOP_QUESTION),
    ]);

    expect(new Set(sampleHits.map((hit) => hit.filename))).toEqual(new Set([SAMPLE_DOCUMENT.filename]));
    expect(new Set(otherHits.map((hit) => hit.filename))).toEqual(new Set([OTHER_FILENAME]));
    expect(sampleHits.some((hit) => hit.content.includes('24 months'))).toBe(false);

    // The other chat's passage outranks at least one passage the sample chat
    // received, so an unscoped top-k search would have leaked it.
    const weakestSampleHit = Math.min(...sampleHits.map((hit) => hit.similarity));
    expect(otherHits[0].similarity).toBeGreaterThan(weakestSampleHit);
  });

  it('answers each chat from its own document', async () => {
    const fromSample = await ask(sampleChat, LAPTOP_QUESTION);
    const fromOther = await ask(otherChat, LAPTOP_QUESTION);

    expect(fromSample.text).toContain('36 months');
    expect(fromSample.citations.map((citation) => citation.filename)).toEqual([SAMPLE_DOCUMENT.filename]);
    expect(await findCitationMismatches(sampleChat, fromSample.citations)).toEqual([]);

    expect(fromOther.text).toContain('24 months');
    expect(fromOther.citations.map((citation) => citation.filename)).toEqual([OTHER_FILENAME]);
    expect(await findCitationMismatches(otherChat, fromOther.citations)).toEqual([]);
  });

  it("keeps each chat's message history separate", async () => {
    const [sampleMessages, otherMessages] = await Promise.all([
      listMessages(sampleChat),
      listMessages(otherChat),
    ]);
    const sampleIds = new Set(sampleMessages.map((message) => message.id));

    expect(sampleMessages.length).toBeGreaterThan(0);
    expect(otherMessages.some((message) => sampleIds.has(message.id))).toBe(false);
  });

  it('refuses a question in a chat that has no documents', async () => {
    const emptyChat = await createChat();
    const result = await ask(emptyChat, LAPTOP_QUESTION);

    expect(result.status).toBe(400);
    expect(result.body).toBe('Upload a document before asking a question.');
  });
});
