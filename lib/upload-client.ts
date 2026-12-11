import { MAX_UPLOAD_BYTES } from '@/lib/config';
import type { DocumentSummary } from '@/types';

/**
 * Browser-side upload. Kept out of the component so the two failure paths that
 * only show up in production — an oversized body rejected by the platform, and
 * a non-JSON error page from the hosting layer — can be tested directly.
 */

export const UPLOAD_ERROR_FALLBACK =
  "We couldn't process this file. Please try another PDF, TXT or Markdown file.";
export const UPLOAD_TOO_LARGE_FALLBACK = 'This file is too large to upload. The limit is 4 MB.';
export const UPLOAD_NETWORK_ERROR = 'The upload failed. Please check your connection and try again.';

export type UploadResult = { ok: true; document: DocumentSummary } | { ok: false; error: string };

/**
 * Vercel rejects request bodies above 4.5 MB before the route runs, so the
 * route's own 413 message would never arrive. Oversized files are therefore
 * stopped here, before any request is made.
 */
export function oversizedFileError(file: Pick<File, 'name' | 'size'>): string | null {
  return file.size > MAX_UPLOAD_BYTES ? `"${file.name}" is larger than the 4 MB limit.` : null;
}

/**
 * The route answers errors as JSON `{ error }`. The hosting layer does not: a
 * platform 413 or 502 arrives as plain text or HTML, so parsing must not be
 * trusted and there is always a readable fallback.
 */
async function readErrorMessage(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
    return body.error;
  }
  return response.status === 413 ? UPLOAD_TOO_LARGE_FALLBACK : UPLOAD_ERROR_FALLBACK;
}

export async function uploadDocument(
  chatId: string,
  file: File,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): Promise<UploadResult> {
  const tooLarge = oversizedFileError(file);
  if (tooLarge) return { ok: false, error: tooLarge };

  const form = new FormData();
  form.set('chatId', chatId);
  form.set('file', file);

  let response: Response;
  try {
    response = await fetchImpl('/api/documents', { method: 'POST', body: form });
  } catch {
    return { ok: false, error: UPLOAD_NETWORK_ERROR };
  }

  if (!response.ok) return { ok: false, error: await readErrorMessage(response) };

  const body = (await response.json().catch(() => null)) as { document?: DocumentSummary } | null;
  return body?.document ? { ok: true, document: body.document } : { ok: false, error: UPLOAD_ERROR_FALLBACK };
}
