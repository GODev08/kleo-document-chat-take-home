import { describe, expect, it, vi } from 'vitest';
import { MAX_UPLOAD_BYTES } from '@/lib/config';
import {
  UPLOAD_ERROR_FALLBACK,
  UPLOAD_NETWORK_ERROR,
  UPLOAD_TOO_LARGE_FALLBACK,
  uploadDocument,
} from '@/lib/upload-client';
import type { DocumentSummary } from '@/types';

const CHAT_ID = '6f1c2a5e-0b7d-4c1e-9a8f-2d3e4f5a6b7c';

const fileOfSize = (bytes: number, name = 'document.pdf') =>
  new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });

const STORED: DocumentSummary = {
  id: 'b1a7c0de-0000-4000-8000-000000000001',
  filename: 'document.pdf',
  mimeType: 'application/pdf',
  pageCount: 1,
  chunkCount: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('uploadDocument (browser upload)', () => {
  it('blocks a file over the 4 MB limit before any request is made', async () => {
    const fetchSpy = vi.fn<typeof fetch>();

    const result = await uploadDocument(CHAT_ID, fileOfSize(MAX_UPLOAD_BYTES + 1, 'big.pdf'), fetchSpy);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: false, error: '"big.pdf" is larger than the 4 MB limit.' });
  });

  it('sends a file of exactly 4 MB to the documents route', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () =>
      Response.json({ document: STORED }, { status: 201 }),
    );

    const result = await uploadDocument(CHAT_ID, fileOfSize(MAX_UPLOAD_BYTES), fetchSpy);

    expect(result).toEqual({ ok: true, document: STORED });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('/api/documents');
    expect(init?.method).toBe('POST');
    const form = init?.body as FormData;
    expect(form.get('chatId')).toBe(CHAT_ID);
    expect((form.get('file') as File).size).toBe(MAX_UPLOAD_BYTES);
  });

  it('shows a readable message when the hosting layer rejects the body with a non-JSON 413', async () => {
    // What Vercel returns for bodies above 4.5 MB: plain text, not the route's JSON.
    const fetchSpy = vi.fn<typeof fetch>(
      async () =>
        new Response('Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE', {
          status: 413,
          headers: { 'content-type': 'text/plain' },
        }),
    );

    const result = await uploadDocument(CHAT_ID, fileOfSize(1024), fetchSpy);

    expect(result).toEqual({ ok: false, error: UPLOAD_TOO_LARGE_FALLBACK });
  });

  it('falls back to a generic message for a non-JSON error page', async () => {
    const fetchSpy = vi.fn<typeof fetch>(
      async () =>
        new Response('<html><body>502 Bad Gateway</body></html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        }),
    );

    const result = await uploadDocument(CHAT_ID, fileOfSize(1024), fetchSpy);

    expect(result).toEqual({ ok: false, error: UPLOAD_ERROR_FALLBACK });
  });

  it("shows the route's own JSON error message when there is one", async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () =>
      Response.json({ error: 'Only PDF, TXT and Markdown files are supported.' }, { status: 415 }),
    );

    const result = await uploadDocument(CHAT_ID, fileOfSize(1024), fetchSpy);

    expect(result).toEqual({ ok: false, error: 'Only PDF, TXT and Markdown files are supported.' });
  });

  it('reports a network failure without throwing', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });

    const result = await uploadDocument(CHAT_ID, fileOfSize(1024), fetchSpy);

    expect(result).toEqual({ ok: false, error: UPLOAD_NETWORK_ERROR });
  });
});
