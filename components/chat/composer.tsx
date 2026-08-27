'use client';

import { useRef, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';

const ACCEPTED_FILES = '.pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown';

type ComposerProps = {
  input: string;
  onInputChange: (value: string) => void;
  onSubmit: () => void;
  onFileSelected: (file: File) => void;
  onStop: () => void;
  canSend: boolean;
  isGenerating: boolean;
  isUploading: boolean;
  hasDocument: boolean;
};

export function Composer({
  input,
  onInputChange,
  onSubmit,
  onFileSelected,
  onStop,
  canSend,
  isGenerating,
  isUploading,
  hasDocument,
}: ComposerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSend) onSubmit();
  };

  // Enter sends, Shift+Enter inserts a newline.
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSend) onSubmit();
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset so selecting the same file twice still fires a change event.
    event.target.value = '';
    if (file) onFileSelected(file);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex items-end gap-2 rounded-2xl border border-slate-300 bg-white p-2 shadow-sm focus-within:border-slate-400"
    >
      <input
        ref={fileInputRef}
        id="document-upload"
        type="file"
        accept={ACCEPTED_FILES}
        onChange={handleFileChange}
        className="sr-only"
        disabled={isUploading}
      />
      <label
        htmlFor="document-upload"
        title="Upload a PDF, TXT or Markdown file"
        className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-300 text-lg leading-none text-slate-600 transition hover:bg-slate-100 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-slate-900 ${
          isUploading ? 'pointer-events-none opacity-50' : ''
        }`}
      >
        <span aria-hidden="true">+</span>
        <span className="sr-only">Upload a PDF, TXT or Markdown file</span>
      </label>

      <label htmlFor="chat-input" className="sr-only">
        Ask a question about the document
      </label>
      <textarea
        id="chat-input"
        rows={1}
        value={input}
        onChange={(event) => onInputChange(event.target.value)}
        onKeyDown={handleKeyDown}
        disabled={!hasDocument || isUploading}
        placeholder={
          hasDocument ? 'Ask a question about the document…' : 'Upload a document to start'
        }
        className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:cursor-not-allowed"
      />

      {isGenerating ? (
        <button
          type="button"
          onClick={onStop}
          className="h-9 shrink-0 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
        >
          Stop
        </button>
      ) : (
        <button
          type="submit"
          disabled={!canSend}
          className="h-9 shrink-0 rounded-lg bg-slate-900 px-4 text-sm font-medium text-white transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          Send
        </button>
      )}
    </form>
  );
}
