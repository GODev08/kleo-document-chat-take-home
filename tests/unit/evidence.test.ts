import { describe, expect, it } from 'vitest';
import { buildQuestionPrompt, createShowEvidenceTool } from '@/lib/ai/evidence';
import type { Citation, RetrievedChunk, ShowEvidenceInput, ShowEvidenceOutput } from '@/types';

/**
 * Citation resolution in isolation: the model may only name evidence labels,
 * and every citation field that identifies the source comes from the record
 * retrieval returned. No model is involved in these tests.
 */

const RETRIEVED: RetrievedChunk[] = [
  {
    label: 'E1',
    chunkId: 'chunk-pdf-page-3',
    content: 'Either party may terminate this agreement with 30 days written notice.',
    pageNumber: 3,
    sectionTitle: null,
    filename: 'services-agreement.pdf',
    similarity: 0.78,
  },
  {
    label: 'E2',
    chunkId: 'chunk-md-retrieval',
    content: '## Retrieval\n\nThe six closest chunks belonging to the current chat are selected.',
    pageNumber: null,
    sectionTitle: 'Retrieval',
    filename: 'architecture.md',
    similarity: 0.66,
  },
  {
    label: 'E3',
    chunkId: 'chunk-txt',
    content: 'The scheduler now retries failed jobs three times.',
    pageNumber: null,
    sectionTitle: null,
    filename: 'notes.txt',
    similarity: 0.51,
  },
];

type ModelEvidence = ShowEvidenceInput['evidence'][number] & Record<string, unknown>;

async function resolveCitations(
  evidence: ModelEvidence[],
  chunks: RetrievedChunk[] = RETRIEVED,
): Promise<Citation[]> {
  const execute = createShowEvidenceTool(chunks).execute;
  if (!execute) throw new Error('showEvidence must be executable');
  const output = await execute({ evidence }, { toolCallId: 'call-1', messages: [], context: {} });
  return (output as ShowEvidenceOutput).citations;
}

const pick = (label: string, extra: Partial<ModelEvidence> = {}): ModelEvidence => ({
  label,
  title: `Title for ${label}`,
  relevance: `Why ${label} matters`,
  ...extra,
});

describe('showEvidence citation resolution', () => {
  it('resolves each label to the retrieved record: filename, page or section, and excerpt', async () => {
    const citations = await resolveCitations([pick('E1'), pick('E2'), pick('E3')]);

    expect(citations).toEqual([
      {
        chunkId: 'chunk-pdf-page-3',
        filename: 'services-agreement.pdf',
        pageNumber: 3,
        sectionTitle: null,
        excerpt: RETRIEVED[0].content,
        title: 'Title for E1',
        relevance: 'Why E1 matters',
      },
      {
        chunkId: 'chunk-md-retrieval',
        filename: 'architecture.md',
        pageNumber: null,
        sectionTitle: 'Retrieval',
        excerpt: RETRIEVED[1].content,
        title: 'Title for E2',
        relevance: 'Why E2 matters',
      },
      {
        chunkId: 'chunk-txt',
        filename: 'notes.txt',
        pageNumber: null,
        sectionTitle: null,
        excerpt: RETRIEVED[2].content,
        title: 'Title for E3',
        relevance: 'Why E3 matters',
      },
    ]);
  });

  it('ignores source metadata the model tries to supply', async () => {
    const [citation] = await resolveCitations([
      pick('E1', { filename: 'invented.pdf', pageNumber: 99, excerpt: 'A fabricated quote.' }),
    ]);

    expect(citation.filename).toBe('services-agreement.pdf');
    expect(citation.pageNumber).toBe(3);
    expect(citation.excerpt).toBe(RETRIEVED[0].content);
  });

  it('produces no citation for labels that were not retrieved', async () => {
    const citations = await resolveCitations([
      pick('E9'),
      pick('E0'),
      pick('chunk-pdf-page-3'), // a real chunk id is still not a label
      pick('E 1'),
      pick(''),
    ]);

    expect(citations).toEqual([]);
  });

  it('keeps only the known labels from a mixed selection, in the model order', async () => {
    const citations = await resolveCitations([pick('E7'), pick('E3'), pick('E42'), pick('E1')]);
    expect(citations.map((citation) => citation.chunkId)).toEqual(['chunk-txt', 'chunk-pdf-page-3']);
  });

  it('produces no citations for an empty selection', async () => {
    expect(await resolveCitations([])).toEqual([]);
  });

  it('matches labels case- and whitespace-insensitively and drops duplicates', async () => {
    const citations = await resolveCitations([pick(' e2 '), pick('E2'), pick('e1')]);
    expect(citations.map((citation) => citation.chunkId)).toEqual([
      'chunk-md-retrieval',
      'chunk-pdf-page-3',
    ]);
  });

  it('caps the list at six and clamps the model-written title and relevance', async () => {
    const many: RetrievedChunk[] = Array.from({ length: 8 }, (_, index) => ({
      ...RETRIEVED[0],
      label: `E${index + 1}`,
      chunkId: `chunk-${index + 1}`,
    }));
    const citations = await resolveCitations(
      many.map((chunk) => pick(chunk.label, { title: 'T'.repeat(500), relevance: 'R'.repeat(500) })),
      many,
    );

    expect(citations).toHaveLength(6);
    expect(citations[0].title).toHaveLength(80);
    expect(citations[0].relevance).toHaveLength(200);
  });

  it('shows the model each passage under the label that resolution uses', () => {
    const prompt = buildQuestionPrompt('When can the agreement be terminated?', RETRIEVED);

    expect(prompt).toContain('[E1]\nFilename: services-agreement.pdf\nPage: 3');
    expect(prompt).toContain('[E2]\nFilename: architecture.md\nSection: Retrieval');
    expect(prompt).toContain('[E3]\nFilename: notes.txt\nContent:');
    // Internal ids never reach the model, so it cannot cite them.
    expect(prompt).not.toContain('chunk-pdf-page-3');
  });
});
