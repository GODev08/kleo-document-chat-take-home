import { z } from 'zod';
import { MAX_CHUNKS_PER_DOCUMENT, MAX_UPLOAD_BYTES } from '@/lib/config';
import { insertDocumentWithChunks } from '@/lib/db';
import { embedTexts } from '@/lib/ai/embeddings';
import { chunkDocument } from '@/lib/documents/chunk';
import { extractDocument, type SupportedKind } from '@/lib/documents/extract';
import type { DocumentSummary } from '@/types';

export class UnsupportedFileTypeError extends Error {
  constructor(message = 'Only PDF, TXT and Markdown files are supported.') {
    super(message);
    this.name = 'UnsupportedFileTypeError';
  }
}

export class FileTooLargeError extends Error {
  constructor(message = 'This file is larger than the 4 MB limit.') {
    super(message);
    this.name = 'FileTooLargeError';
  }
}

export class DocumentTooLongError extends Error {
  constructor(message = 'This document is too long to process in a single request.') {
    super(message);
    this.name = 'DocumentTooLongError';
  }
}

/**
 * Markdown has no single agreed MIME type and browsers report it
 * inconsistently, so the extension is authoritative and the MIME type is only
 * checked against a permissive allow-list.
 */
const FILE_TYPES: Array<{
  kind: SupportedKind;
  extensions: string[];
  mimeTypes: string[];
  canonicalMime: string;
}> = [
  {
    kind: 'pdf',
    extensions: ['.pdf'],
    mimeTypes: ['application/pdf', 'application/x-pdf', 'application/octet-stream', ''],
    canonicalMime: 'application/pdf',
  },
  {
    kind: 'markdown',
    extensions: ['.md', '.markdown'],
    mimeTypes: ['text/markdown', 'text/x-markdown', 'text/plain', 'application/octet-stream', ''],
    canonicalMime: 'text/markdown',
  },
  {
    kind: 'text',
    extensions: ['.txt'],
    mimeTypes: ['text/plain', 'application/octet-stream', ''],
    canonicalMime: 'text/plain',
  },
];

const CONTROL_CHARS = /[\u0000-\u001f]/g;

/** Strips any directory component and control characters before storing. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'document';
  return base.replace(CONTROL_CHARS, '').trim().slice(0, 200) || 'document';
}

export function resolveFileType(filename: string, mimeType: string) {
  const lower = filename.toLowerCase();
  const match = FILE_TYPES.find((type) =>
    type.extensions.some((extension) => lower.endsWith(extension)),
  );
  if (!match) throw new UnsupportedFileTypeError();

  const declared = mimeType.split(';')[0].trim().toLowerCase();
  if (!match.mimeTypes.includes(declared)) {
    throw new UnsupportedFileTypeError(
      `A ${match.kind} file was expected but the browser reported "${declared}".`,
    );
  }

  return match;
}

export const uploadSchema = z.object({
  chatId: z.uuid(),
  file: z.instanceof(File),
});

/**
 * Full synchronous ingestion: validate -> extract -> chunk -> embed -> store.
 * Kept synchronous for the take-home; production would move this to a queue.
 */
export async function ingestDocument(params: {
  chatId: string;
  file: File;
}): Promise<DocumentSummary> {
  const { chatId, file } = params;

  if (file.size === 0) throw new DocumentTooLongError('This file is empty.');
  if (file.size > MAX_UPLOAD_BYTES) throw new FileTooLargeError();

  const filename = sanitizeFilename(file.name);
  const fileType = resolveFileType(filename, file.type);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extracted = await extractDocument(fileType.kind, bytes);

  const chunks = chunkDocument(extracted.units);
  if (chunks.length === 0) {
    throw new DocumentTooLongError('No readable text was found in this document.');
  }
  if (chunks.length > MAX_CHUNKS_PER_DOCUMENT) {
    throw new DocumentTooLongError(
      `This document produced ${chunks.length} chunks, above the ${MAX_CHUNKS_PER_DOCUMENT} limit.`,
    );
  }

  const embeddings = await embedTexts(chunks.map((chunk) => chunk.content));

  return insertDocumentWithChunks({
    chatId,
    filename,
    mimeType: fileType.canonicalMime,
    content: extracted.fullText,
    pageCount: extracted.pageCount,
    chunks,
    embeddings,
  });
}
