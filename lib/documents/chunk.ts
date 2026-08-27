import { CHUNK_MAX_CHARS, CHUNK_OVERLAP_CHARS } from '@/lib/config';
import type { DocumentChunkInput, ExtractedUnit } from '@/types';

type ChunkOptions = { maxChars?: number; overlap?: number };

/** Splits an oversized paragraph on sentence boundaries, then hard-splits. */
function splitLongParagraph(paragraph: string, maxChars: number): string[] {
  const sentences = paragraph.split(/(?<=[.!?])\s+/);
  const pieces: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (current && current.length + 1 + sentence.length > maxChars) {
      pieces.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }

    // A single sentence longer than the limit still has to be cut.
    while (current.length > maxChars) {
      pieces.push(current.slice(0, maxChars));
      current = current.slice(maxChars);
    }
  }

  if (current) pieces.push(current);
  return pieces;
}

/** Tail of the previous chunk, trimmed to a whitespace boundary. */
function overlapFrom(text: string, overlap: number): string {
  if (overlap <= 0 || text.length <= overlap) return text;
  const tail = text.slice(-overlap);
  const boundary = tail.search(/\s/);
  return boundary === -1 ? tail : tail.slice(boundary + 1);
}

/**
 * Packs paragraphs into chunks of at most `maxChars`, prefixing each chunk
 * after the first with the tail of its predecessor so context is not lost at
 * the seams.
 */
export function chunkText(text: string, options: ChunkOptions = {}): string[] {
  const maxChars = options.maxChars ?? CHUNK_MAX_CHARS;
  const overlap = options.overlap ?? CHUNK_OVERLAP_CHARS;

  const trimmed = text.trim();
  if (!trimmed) return [];

  const paragraphs = trimmed
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .flatMap((paragraph) =>
      paragraph.length > maxChars ? splitLongParagraph(paragraph, maxChars) : [paragraph],
    );

  const chunks: string[] = [];
  let current = '';

  for (const paragraph of paragraphs) {
    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;

    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }

    if (current) chunks.push(current);
    const prefix = chunks.length > 0 ? overlapFrom(chunks[chunks.length - 1], overlap) : '';
    const withOverlap = prefix ? `${prefix}\n\n${paragraph}` : paragraph;
    current = withOverlap.length <= maxChars ? withOverlap : paragraph;
  }

  if (current) chunks.push(current);
  return chunks;
}

/**
 * Chunks each unit independently so a chunk never mixes two PDF pages or two
 * Markdown sections; that is what keeps page/section citations accurate.
 */
export function chunkDocument(
  units: ExtractedUnit[],
  options: ChunkOptions = {},
): DocumentChunkInput[] {
  const chunks: DocumentChunkInput[] = [];

  for (const unit of units) {
    for (const content of chunkText(unit.text, options)) {
      chunks.push({
        content,
        chunkIndex: chunks.length,
        pageNumber: unit.pageNumber,
        sectionTitle: unit.sectionTitle,
      });
    }
  }

  return chunks;
}
