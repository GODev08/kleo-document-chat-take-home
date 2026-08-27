import type { Citation, DocChatUIMessage, StoredMessage } from '@/types';

/**
 * Rebuilds a stored assistant message as a UIMessage carrying a completed
 * `showEvidence` tool part, so restored conversations render through exactly
 * the same component path as live ones.
 */
export function storedMessageToUIMessage(message: StoredMessage): DocChatUIMessage {
  const parts: DocChatUIMessage['parts'] = [{ type: 'text', text: message.content }];

  if (message.role === 'assistant' && message.citations.length > 0) {
    parts.push({
      type: 'tool-showEvidence',
      toolCallId: `restored-${message.id}`,
      state: 'output-available',
      input: {
        evidence: message.citations.map((citation) => ({
          label: citation.chunkId,
          title: citation.title,
          relevance: citation.relevance,
        })),
      },
      output: { citations: message.citations },
    });
  }

  return {
    id: message.id,
    role: message.role,
    parts,
    metadata: message.citations.length > 0 ? { citations: message.citations } : undefined,
  };
}

/** Joins text parts and reads citations from the tool output part. */
export function readAssistantContent(message: DocChatUIMessage): {
  text: string;
  citations: Citation[];
} {
  let text = '';
  let citations: Citation[] = [];

  for (const part of message.parts) {
    if (part.type === 'text') {
      text += part.text;
    } else if (part.type === 'tool-showEvidence' && part.state === 'output-available') {
      // Later calls win if the model ever emits more than one.
      citations = part.output.citations;
    }
  }

  return { text: text.trim(), citations };
}

/** Extracts the question from an incoming user message's text parts. */
export function readUserText(message: {
  parts: Array<{ type: string; text?: string }>;
}): string {
  return message.parts
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('')
    .trim();
}
