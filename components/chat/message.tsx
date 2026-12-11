'use client';

import { EvidenceCards } from '@/components/chat/evidence-card';
import type { DocChatUIMessage } from '@/types';

function UserMessage({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-slate-900 px-4 py-2.5 text-sm text-white">
        {text}
      </div>
    </div>
  );
}

/**
 * Renders text parts and the `showEvidence` tool part. Restored conversations
 * carry the same tool part, so history and live streaming share this path.
 */
export function Message({
  message,
  fixtureMode = false,
}: {
  message: DocChatUIMessage;
  /** Labels every answer as scripted so it is never mistaken for live AI. */
  fixtureMode?: boolean;
}) {
  if (message.role === 'user') {
    const text = message.parts
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('');
    return <UserMessage text={text} />;
  }

  return (
    <div className="flex flex-col">
      <span className="mb-1 text-xs font-medium text-slate-500">
        {fixtureMode ? 'Assistant · scripted fixture, not live AI' : 'Assistant'}
      </span>
      {message.parts.map((part, index) => {
        const key = `${message.id}-${index}`;

        if (part.type === 'text') {
          return (
            <p key={key} className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
              {part.text}
            </p>
          );
        }

        if (part.type === 'tool-showEvidence') {
          switch (part.state) {
            case 'input-streaming':
            case 'input-available':
              return (
                <p key={key} className="mt-2 text-xs text-slate-500">
                  Selecting evidence…
                </p>
              );
            case 'output-available':
              return <EvidenceCards key={key} citations={part.output.citations} />;
            case 'output-error':
              return (
                <p key={key} className="mt-2 text-xs text-slate-500">
                  Evidence could not be listed for this answer.
                </p>
              );
            default:
              return null;
          }
        }

        // Reasoning and step markers are intentionally not rendered.
        return null;
      })}
    </div>
  );
}
