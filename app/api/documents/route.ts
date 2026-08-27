import { chatExists } from '@/lib/db';
import { jsonError, logServerError } from '@/lib/http';
import { EmbeddingProviderError } from '@/lib/ai/embeddings';
import { DocumentExtractionError, EmptyDocumentError } from '@/lib/documents/extract';
import {
  DocumentTooLongError,
  FileTooLargeError,
  UnsupportedFileTypeError,
  ingestDocument,
  uploadSchema,
} from '@/lib/documents/ingest';

/** Ingestion is synchronous: extraction, embedding and inserts happen here. */
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(400, 'Expected a multipart form upload.');
  }

  const parsed = uploadSchema.safeParse({
    chatId: form.get('chatId'),
    file: form.get('file'),
  });

  if (!parsed.success) {
    return jsonError(400, 'A valid chat id and file are required.');
  }

  try {
    if (!(await chatExists(parsed.data.chatId))) {
      return jsonError(404, 'This chat no longer exists.');
    }

    const document = await ingestDocument(parsed.data);
    return Response.json({ document }, { status: 201 });
  } catch (error) {
    if (error instanceof FileTooLargeError) return jsonError(413, error.message);
    if (error instanceof UnsupportedFileTypeError) return jsonError(415, error.message);
    if (error instanceof EmptyDocumentError) return jsonError(422, error.message);
    if (error instanceof DocumentExtractionError) return jsonError(422, error.message);
    if (error instanceof DocumentTooLongError) return jsonError(422, error.message);

    if (error instanceof EmbeddingProviderError) {
      logServerError('documents.embed', error);
      return jsonError(502, 'The embedding service is unavailable. Please try again.');
    }

    logServerError('documents.ingest', error);
    return jsonError(500, 'We could not process this file. Please try another document.');
  }
}
