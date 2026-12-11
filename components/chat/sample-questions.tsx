'use client';

import { DEMO_QUESTIONS } from '@/lib/demo';

/** Fills the composer with one of the sample document's three demo questions. */
export function SampleQuestions({ onPick }: { onPick: (question: string) => void }) {
  return (
    <section aria-label="Sample questions" className="mb-2">
      <h2 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
        Try a sample question
      </h2>
      <ul className="flex flex-wrap gap-1.5">
        {DEMO_QUESTIONS.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => onPick(item.question)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-left text-xs text-slate-700 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
            >
              <span className="font-semibold text-slate-900">{item.label}:</span> {item.question}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
