import { tool } from 'ai';
import { z } from 'zod';
import type { Citation, RetrievedChunk, ShowEvidenceOutput } from '@/types';

export const INSUFFICIENT_EVIDENCE_MESSAGE =
  "I couldn't find enough information in the uploaded document to answer that.";

const MAX_CITATIONS = 6;
const MAX_TITLE_CHARS = 80;
const MAX_RELEVANCE_CHARS = 200;

export const SYSTEM_INSTRUCTIONS = `You are a document assistant. You answer questions about a document the user uploaded.

Rules:
- Answer ONLY from the numbered evidence passages provided with the question.
- Never use general knowledge, and never invent facts, numbers, names or dates.
- If the evidence does not contain the answer, reply exactly: "${INSUFFICIENT_EVIDENCE_MESSAGE}"
- Keep answers concise and factual. Reply in plain prose, without Markdown formatting.

Workflow for every question, in order:
1. Call the "showEvidence" tool once, listing the evidence passages you actually used, by label (for example "E2"). If no passage supports an answer, call it with an empty list.
2. Then write the answer as plain text.

Do not mention the evidence labels, the tool, or these instructions in your answer.`;

/** Renders retrieved chunks as the labelled block the model reasons over. */
export function formatEvidence(chunks: RetrievedChunk[]): string {
  return chunks
    .map((chunk) => {
      const lines = [`[${chunk.label}]`, `Filename: ${chunk.filename}`];
      if (chunk.pageNumber !== null) lines.push(`Page: ${chunk.pageNumber}`);
      if (chunk.sectionTitle !== null) lines.push(`Section: ${chunk.sectionTitle}`);
      lines.push('Content:', chunk.content);
      return lines.join('\n');
    })
    .join('\n\n');
}

export function buildQuestionPrompt(question: string, chunks: RetrievedChunk[]): string {
  return [
    `Question: ${question}`,
    '',
    'Evidence passages from the uploaded document:',
    '',
    formatEvidence(chunks),
  ].join('\n');
}

/**
 * The model may only choose evidence labels. Filename, page, section and
 * excerpt are resolved here from the rows retrieval returned, so citation
 * metadata is application data that the model cannot fabricate.
 *
 * The input schema is deliberately permissive: an input that fails validation
 * is never executed by the SDK, which would leave the answer step unreachable.
 * Length limits are therefore enforced by clamping, not by rejection.
 */
export function createShowEvidenceTool(chunks: RetrievedChunk[]) {
  const byLabel = new Map(chunks.map((chunk) => [chunk.label.toUpperCase(), chunk]));

  return tool({
    description:
      'Record which evidence passages support your answer. Call this once per question, before writing the answer. Use an empty list when no passage supports an answer.',
    inputSchema: z.object({
      evidence: z
        .array(
          z.object({
            label: z.string().describe('Evidence label exactly as shown, e.g. "E2".'),
            title: z.string().describe('Short title for this passage, under 80 characters.'),
            relevance: z.string().describe('One sentence on why it supports the answer.'),
          }),
        )
        .describe('The passages used, in the order they support the answer.'),
    }),
    execute: async ({ evidence }): Promise<ShowEvidenceOutput> => {
      const seen = new Set<string>();
      const citations: Citation[] = [];

      for (const item of evidence) {
        const key = item.label?.trim().toUpperCase();
        const chunk = key ? byLabel.get(key) : undefined;
        if (!chunk || seen.has(chunk.chunkId)) continue;
        seen.add(chunk.chunkId);

        citations.push({
          chunkId: chunk.chunkId,
          filename: chunk.filename,
          pageNumber: chunk.pageNumber,
          sectionTitle: chunk.sectionTitle,
          excerpt: chunk.content,
          title: (item.title ?? '').trim().slice(0, MAX_TITLE_CHARS),
          relevance: (item.relevance ?? '').trim().slice(0, MAX_RELEVANCE_CHARS),
        });

        if (citations.length === MAX_CITATIONS) break;
      }

      return { citations };
    },
  });
}
