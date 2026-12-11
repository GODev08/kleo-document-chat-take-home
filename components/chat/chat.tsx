'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { Composer } from '@/components/chat/composer';
import { DocumentStatus } from '@/components/chat/document-status';
import { Message } from '@/components/chat/message';
import { SampleQuestions } from '@/components/chat/sample-questions';
import { SAMPLE_DOCUMENT } from '@/lib/demo';
import { oversizedFileError, uploadDocument } from '@/lib/upload-client';
import type { DocChatUIMessage, DocumentSummary } from '@/types';

type ChatProps = {
  chatId: string;
  initialDocuments: DocumentSummary[];
  initialMessages: DocChatUIMessage[];
  /** Answers come from the deterministic scripted model; see lib/fixture-mode.ts. */
  fixtureMode: boolean;
};

export function Chat({ chatId, initialDocuments, initialMessages, fixtureMode }: ChatProps) {
  const [documents, setDocuments] = useState(initialDocuments);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement>(null);

  const { messages, sendMessage, regenerate, stop, status, error, clearError } =
    useChat<DocChatUIMessage>({
      id: chatId,
      messages: initialMessages,
      // Message ids are database primary keys, so they must be stable UUIDs.
      generateId: () => crypto.randomUUID(),
      transport: new DefaultChatTransport({
        api: '/api/chat',
        // Only the new message travels; history is loaded server-side from
        // Postgres, which keeps the request small and the DB authoritative.
        prepareSendMessagesRequest: ({ id, messages: current, trigger }) => ({
          body: { id, message: current[current.length - 1], trigger },
        }),
      }),
    });

  const isGenerating = status === 'submitted' || status === 'streaming';
  const hasDocument = documents.length > 0;
  const hasSample = documents.some((document) => document.filename === SAMPLE_DOCUMENT.filename);
  const canSend = input.trim().length > 0 && hasDocument && !isGenerating && !uploadingName;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isGenerating]);

  const handleUpload = useCallback(
    async (file: File) => {
      setUploadError(null);

      // Checked here as well as on the server: Vercel rejects bodies above
      // 4.5 MB before the route runs, so an oversized file would otherwise
      // fail with a platform error instead of a useful message.
      const tooLarge = oversizedFileError(file);
      if (tooLarge) {
        setUploadError(tooLarge);
        return;
      }

      setUploadingName(file.name);
      try {
        const result = await uploadDocument(chatId, file);
        if (result.ok) {
          setDocuments((current) => [...current, result.document]);
        } else {
          setUploadError(result.error);
        }
      } finally {
        setUploadingName(null);
      }
    },
    [chatId],
  );

  // The sample goes through exactly the same upload path as a user's own file.
  const handleUseSample = useCallback(async () => {
    setUploadError(null);
    let sample: File;
    try {
      const response = await fetch(SAMPLE_DOCUMENT.url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      sample = new File([await response.blob()], SAMPLE_DOCUMENT.filename, {
        type: 'text/markdown',
      });
    } catch {
      setUploadError('The sample document could not be loaded. Please try again.');
      return;
    }
    await handleUpload(sample);
  }, [handleUpload]);

  const handlePickQuestion = useCallback((question: string) => {
    setInput(question);
    document.getElementById('chat-input')?.focus();
  }, []);

  const handleSubmit = useCallback(() => {
    const text = input.trim();
    if (!text) return;
    clearError();
    setInput('');
    void sendMessage({ text });
  }, [clearError, input, sendMessage]);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-4 pt-5">
      <div className="flex-1">
        {fixtureMode && (
          <p
            role="note"
            className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900"
          >
            <strong>Fixture mode — not live AI.</strong> Answers come from a deterministic
            scripted model running locally. Upload, retrieval, citation resolution and
            persistence run the real code against an in-memory Postgres, so this shows how the
            pipeline behaves, not how well a live model answers.
          </p>
        )}

        <DocumentStatus documents={documents} uploadingName={uploadingName} />

        {uploadError && (
          <div
            role="alert"
            className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2"
          >
            <p className="text-sm text-red-800">{uploadError}</p>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              className="shrink-0 rounded text-xs font-medium text-red-700 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
            >
              Dismiss
            </button>
          </div>
        )}

        {!hasDocument && !uploadingName && messages.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
            <h2 className="text-base font-semibold text-slate-900">
              Chat with your document
            </h2>
            <p className="max-w-sm text-sm text-slate-600">
              Upload a PDF, TXT or Markdown file to begin. Answers are grounded in the
              document and cite the exact passages they came from.
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              <label
                htmlFor="document-upload"
                className="cursor-pointer rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
              >
                Choose file
              </label>
              <button
                type="button"
                onClick={() => void handleUseSample()}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              >
                Use the sample document
              </button>
            </div>
            <p className="max-w-sm text-xs text-slate-500">
              No document handy? The sample is a short, synthetic policy for a fictional
              company, with three suggested questions.{' '}
              <a
                href={SAMPLE_DOCUMENT.url}
                target="_blank"
                rel="noreferrer"
                className="underline hover:text-slate-700"
              >
                Read the sample
              </a>
            </p>
          </div>
        )}

        <div className="flex flex-col gap-5">
          {messages.map((message) => (
            <Message key={message.id} message={message} fixtureMode={fixtureMode} />
          ))}

          {status === 'submitted' && (
            <p className="text-sm text-slate-500" aria-live="polite">
              Thinking…
            </p>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2"
          >
            <p className="text-sm text-red-800">
              {error.message || 'Something went wrong generating that answer.'}
            </p>
            <button
              type="button"
              onClick={() => void regenerate()}
              className="shrink-0 rounded text-xs font-medium text-red-700 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
            >
              Retry
            </button>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      <div className="sticky bottom-0 mt-4 bg-slate-50 pt-2">
        {hasSample && !isGenerating && <SampleQuestions onPick={handlePickQuestion} />}
        <Composer
          input={input}
          onInputChange={setInput}
          onSubmit={handleSubmit}
          onFileSelected={(file) => void handleUpload(file)}
          onStop={stop}
          canSend={canSend}
          isGenerating={isGenerating}
          isUploading={uploadingName !== null}
          hasDocument={hasDocument}
        />
        <p className="mt-1.5 text-center text-xs text-slate-400">
          PDF, TXT or Markdown · up to 4 MB
        </p>
      </div>
    </div>
  );
}
