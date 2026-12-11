import { beforeAll, describe, expect, it } from 'vitest';
import { INSUFFICIENT_EVIDENCE_MESSAGE } from '@/lib/ai/evidence';
import { createChat, getSql } from '@/lib/db';
import { DEMO_QUESTIONS, SAMPLE_DOCUMENT } from '@/lib/demo';
import { ask, findCitationMismatches, lastAssistantMessage, uploadSample } from './helpers';

/**
 * The three documented demo questions, through the real upload and chat routes
 * against the fixture database.
 *
 * FIXTURE MODEL: answers come from the deterministic scripted model in
 * lib/ai/fixture-models.ts, not a live LLM. These tests prove the pipeline
 * (ingestion, retrieval, citation resolution, persistence); they say nothing
 * about live model accuracy.
 */

const question = (id: (typeof DEMO_QUESTIONS)[number]['id']) =>
  DEMO_QUESTIONS.find((item) => item.id === id)!;

describe('demo questions on the sample document (scripted fixture model)', () => {
  let chatId: string;

  beforeAll(async () => {
    chatId = await createChat();
    const response = await uploadSample(chatId);
    expect(response.status).toBe(201);
  });

  it('ingests the sample as one chunk per Markdown section, with section titles', async () => {
    const rows = (await getSql()`
      SELECT dc.section_title, dc.page_number
      FROM document_chunks dc
      JOIN documents d ON d.id = dc.document_id
      WHERE d.chat_id = ${chatId}
      ORDER BY dc.chunk_index
    `) as Array<{ section_title: string | null; page_number: number | null }>;

    expect(rows.map((row) => row.section_title)).toEqual([...SAMPLE_DOCUMENT.sections]);
    expect(rows.every((row) => row.page_number === null)).toBe(true);
  });

  it('known-answer question: answers and cites the Laptop Refresh section from the stored chunk', async () => {
    const { text, citations } = await ask(chatId, question('known-answer').question);

    expect(text).toContain('replaced every 36 months');
    expect(citations.map((citation) => citation.sectionTitle)).toEqual(['Laptop Refresh']);
    expect(citations[0].filename).toBe(SAMPLE_DOCUMENT.filename);
    expect(citations[0].excerpt).toContain('Laptops are replaced every 36 months');
    expect(await findCitationMismatches(chatId, citations)).toEqual([]);

    const stored = await lastAssistantMessage(chatId, 1);
    expect(stored.content).toBe(text.trim());
    expect(stored.citations).toEqual(citations);
  });

  it('two-section question: cites both sections the answer needs', async () => {
    const { text, citations } = await ask(chatId, question('two-sections').question);

    expect(text).toContain('600 euros');
    expect(text).toContain('within 30 days');
    expect(citations.map((citation) => citation.sectionTitle).sort()).toEqual(
      [...question('two-sections').expectedSections].sort(),
    );
    expect(await findCitationMismatches(chatId, citations)).toEqual([]);

    const stored = await lastAssistantMessage(chatId, 2);
    expect(stored.citations).toEqual(citations);
  });

  it('unanswerable question: returns the insufficient-evidence reply with no citations', async () => {
    const { text, citations, events } = await ask(chatId, question('unanswerable').question);

    expect(text).toBe(INSUFFICIENT_EVIDENCE_MESSAGE);
    expect(citations).toEqual([]);
    // The evidence step still ran and resolved an empty list.
    expect(events.some((event) => event.type === 'tool-output-available')).toBe(true);

    const stored = await lastAssistantMessage(chatId, 3);
    expect(stored.content).toBe(INSUFFICIENT_EVIDENCE_MESSAGE);
    expect(stored.citations).toEqual([]);
  });
});
