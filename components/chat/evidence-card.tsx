'use client';

import { useId, useState } from 'react';
import type { Citation } from '@/types';

/** "agreement.pdf · Page 7" / "architecture.md · Architecture" / "notes.txt" */
function citationLocation(citation: Citation): string {
  if (citation.pageNumber !== null) return `Page ${citation.pageNumber}`;
  if (citation.sectionTitle !== null) return citation.sectionTitle;
  return '';
}

function EvidenceCard({ citation }: { citation: Citation }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const location = citationLocation(citation);

  return (
    <li className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-start gap-2 px-3 py-2 text-left transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-slate-900"
      >
        <span
          aria-hidden="true"
          className={`mt-1 text-xs text-slate-400 transition-transform ${open ? 'rotate-90' : ''}`}
        >
          ▶
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-slate-900">
            {citation.title || citation.filename}
          </span>
          <span className="mt-0.5 block truncate text-xs text-slate-500">
            {citation.filename}
            {location && ` · ${location}`}
          </span>
        </span>
      </button>

      {open && (
        <div id={panelId} className="border-t border-slate-100 px-3 py-2">
          {citation.relevance && (
            <p className="mb-2 text-xs text-slate-600">{citation.relevance}</p>
          )}
          <blockquote className="max-h-56 overflow-y-auto whitespace-pre-wrap border-l-2 border-slate-200 pl-3 text-xs leading-relaxed text-slate-700">
            {citation.excerpt}
          </blockquote>
        </div>
      )}
    </li>
  );
}

/**
 * The structured UI component: the model chooses which passages to show, while
 * every value rendered here comes from the database rows retrieval returned.
 */
export function EvidenceCards({ citations }: { citations: Citation[] }) {
  if (citations.length === 0) return null;

  return (
    <section className="mt-3" aria-label="Evidence">
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        Evidence ({citations.length})
      </h3>
      <ul className="flex flex-col gap-1.5">
        {citations.map((citation) => (
          <EvidenceCard key={citation.chunkId} citation={citation} />
        ))}
      </ul>
    </section>
  );
}
