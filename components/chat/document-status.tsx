'use client';

import type { DocumentSummary } from '@/types';

function DocumentChip({ document }: { document: DocumentSummary }) {
  const detail =
    document.pageCount !== null
      ? `${document.pageCount} ${document.pageCount === 1 ? 'page' : 'pages'} · Ready`
      : 'Ready';

  return (
    <li className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
      <span aria-hidden="true" className="text-base">
        📄
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-slate-900">
          {document.filename}
        </span>
        <span className="block text-xs text-emerald-700">{detail}</span>
      </span>
    </li>
  );
}

/** Shows ready documents plus the in-flight upload, if any. */
export function DocumentStatus({
  documents,
  uploadingName,
}: {
  documents: DocumentSummary[];
  uploadingName: string | null;
}) {
  if (documents.length === 0 && !uploadingName) return null;

  return (
    <ul className="mb-4 flex flex-col gap-2" aria-label="Uploaded documents">
      {documents.map((document) => (
        <DocumentChip key={document.id} document={document} />
      ))}

      {uploadingName && (
        <li
          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
          aria-live="polite"
        >
          <span aria-hidden="true" className="text-base">
            ⏳
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-slate-900">
              {uploadingName}
            </span>
            <span className="block text-xs text-slate-500">
              Processing… extracting, chunking and embedding
            </span>
          </span>
        </li>
      )}
    </ul>
  );
}
