import { extractText, getDocumentProxy } from 'unpdf';
import type { ExtractedUnit } from '@/types';

/** The file parsed but contained no usable text (e.g. a scanned PDF). */
export class EmptyDocumentError extends Error {
  constructor(message = 'No text could be extracted from this document.') {
    super(message);
    this.name = 'EmptyDocumentError';
  }
}

/** The file could not be parsed at all (corrupt or not really a PDF). */
export class DocumentExtractionError extends Error {
  constructor(message = 'This document could not be read.') {
    super(message);
    this.name = 'DocumentExtractionError';
  }
}

export type SupportedKind = 'pdf' | 'markdown' | 'text';

export type ExtractedDocument = {
  kind: SupportedKind;
  /** Units are never merged across pages or sections when chunking. */
  units: ExtractedUnit[];
  fullText: string;
  pageCount: number | null;
};

const collapseBlankLines = (text: string): string =>
  text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

/**
 * Extracts PDF text page by page so every chunk keeps the page it came from.
 * Merging pages first would make page-level citations impossible.
 */
async function extractPdf(bytes: Uint8Array): Promise<ExtractedDocument> {
  let totalPages: number;
  let pages: string[];

  try {
    const pdf = await getDocumentProxy(bytes);
    const result = await extractText(pdf, { mergePages: false });
    totalPages = result.totalPages;
    pages = result.text;
  } catch {
    throw new DocumentExtractionError(
      'This PDF could not be read. It may be corrupt or password protected.',
    );
  }

  const units: ExtractedUnit[] = [];
  pages.forEach((raw, index) => {
    const text = collapseBlankLines(raw ?? '');
    if (text) units.push({ text, pageNumber: index + 1, sectionTitle: null });
  });

  if (units.length === 0) {
    throw new EmptyDocumentError(
      'No text found in this PDF. Scanned or image-only PDFs are not supported.',
    );
  }

  return {
    kind: 'pdf',
    units,
    fullText: units.map((unit) => unit.text).join('\n\n'),
    pageCount: totalPages,
  };
}

const ATX_HEADING = /^(#{1,6})\s+(.*\S)\s*$/;
const FENCE = /^\s*(```|~~~)/;

/**
 * Splits Markdown at ATX headings so each chunk carries its nearest section
 * title. Fenced code blocks are skipped so `# comment` lines are not headings.
 */
function extractMarkdown(raw: string): ExtractedDocument {
  const lines = collapseBlankLines(raw).split('\n');
  const units: ExtractedUnit[] = [];

  let sectionTitle: string | null = null;
  let buffer: string[] = [];
  let inFence = false;

  const flush = () => {
    const text = collapseBlankLines(buffer.join('\n'));
    if (text) units.push({ text, pageNumber: null, sectionTitle });
    buffer = [];
  };

  for (const line of lines) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }

    const heading = inFence ? null : ATX_HEADING.exec(line);
    if (heading) {
      flush();
      sectionTitle = heading[2];
      // Keep the heading in the body so the section name is also embedded.
      buffer.push(line);
      continue;
    }

    buffer.push(line);
  }
  flush();

  if (units.length === 0) throw new EmptyDocumentError();

  return {
    kind: 'markdown',
    units,
    fullText: collapseBlankLines(raw),
    pageCount: null,
  };
}

function extractPlainText(raw: string): ExtractedDocument {
  const text = collapseBlankLines(raw);
  if (!text) throw new EmptyDocumentError();
  return {
    kind: 'text',
    units: [{ text, pageNumber: null, sectionTitle: null }],
    fullText: text,
    pageCount: null,
  };
}

export async function extractDocument(
  kind: SupportedKind,
  bytes: Uint8Array,
): Promise<ExtractedDocument> {
  if (kind === 'pdf') return extractPdf(bytes);
  const raw = new TextDecoder('utf-8').decode(bytes);
  return kind === 'markdown' ? extractMarkdown(raw) : extractPlainText(raw);
}
