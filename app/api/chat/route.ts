import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type ModelMessage,
} from 'ai';
import { z } from 'zod';
import { HISTORY_TURN_LIMIT, MAX_QUESTION_CHARS, reasoningEffort } from '@/lib/config';
import { chatModel } from '@/lib/ai/models';
import {
  chatExists,
  countDocuments,
  insertAssistantMessage,
  insertUserMessage,
  listRecentMessages,
} from '@/lib/db';
import { logServerError, textError } from '@/lib/http';
import { EmbeddingProviderError } from '@/lib/ai/embeddings';
import { retrieveEvidence } from '@/lib/ai/retrieval';
import {
  INSUFFICIENT_EVIDENCE_MESSAGE,
  SYSTEM_INSTRUCTIONS,
  buildQuestionPrompt,
  createShowEvidenceTool,
} from '@/lib/ai/evidence';
import { readAssistantContent, readUserText } from '@/lib/ui-messages';
import type { Citation, DocChatUIMessage } from '@/types';

export const maxDuration = 60;

const requestSchema = z.object({
  id: z.uuid(),
  message: z.object({
    id: z.uuid(),
    role: z.literal('user'),
    parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  }),
  trigger: z.string().optional(),
});

/** Shown to the user when generation fails; server detail stays in the logs. */
const streamErrorMessage = () =>
  'The assistant could not finish that answer. Please try again.';

/**
 * A stream is only persisted when it ran to completion. Aborted streams (the
 * user pressed Stop or navigated away) and failed ones leave no assistant row,
 * so the conversation never shows a truncated answer after a reload.
 */
function completedCleanly(isAborted: boolean, finishReason: string | undefined): boolean {
  return !isAborted && finishReason !== undefined && finishReason !== 'error';
}

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return textError(400, 'Invalid request body.');
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return textError(400, 'Invalid chat request.');

  const { id: chatId, message } = parsed.data;
  const question = readUserText(message);

  if (!question) return textError(400, 'Please enter a question.');
  if (question.length > MAX_QUESTION_CHARS) {
    return textError(400, 'That question is too long. Please shorten it.');
  }

  const userMessage: DocChatUIMessage = {
    id: message.id,
    role: 'user',
    parts: [{ type: 'text', text: question }],
  };

  let history: ModelMessage[];
  let evidence: Awaited<ReturnType<typeof retrieveEvidence>>;

  try {
    if (!(await chatExists(chatId))) return textError(404, 'This chat no longer exists.');
    if ((await countDocuments(chatId)) === 0) {
      return textError(400, 'Upload a document before asking a question.');
    }

    // History is read before the insert and excludes this message id, so the
    // current question appears exactly once in the model context: below,
    // together with its evidence.
    const previous = await listRecentMessages(chatId, message.id, HISTORY_TURN_LIMIT);
    history = previous.map((stored) => ({ role: stored.role, content: stored.content }));

    await insertUserMessage({ id: message.id, chatId, content: question });
    evidence = await retrieveEvidence(chatId, question);
  } catch (error) {
    if (error instanceof EmbeddingProviderError) {
      logServerError('chat.embed', error);
      return textError(502, 'The assistant is temporarily unavailable. Please try again.');
    }
    logServerError('chat.prepare', error);
    return textError(500, 'Something went wrong. Please try again.');
  }

  const persist = async (id: string, content: string, citations: Citation[]) => {
    try {
      await insertAssistantMessage({ id, chatId, content, citations });
    } catch (error) {
      logServerError('chat.persist', error);
    }
  };

  // Nothing was retrieved, so there is nothing to ground an answer in. The
  // reply is produced here rather than by the model, which makes out-of-scope
  // questions deterministic.
  if (evidence.length === 0) {
    const stream = createUIMessageStream<DocChatUIMessage>({
      originalMessages: [userMessage],
      generateId: () => crypto.randomUUID(),
      execute: ({ writer }) => {
        writer.write({ type: 'start' });
        writer.write({ type: 'text-start', id: 'answer' });
        writer.write({ type: 'text-delta', id: 'answer', delta: INSUFFICIENT_EVIDENCE_MESSAGE });
        writer.write({ type: 'text-end', id: 'answer' });
        writer.write({ type: 'finish', finishReason: 'stop' });
      },
      onEnd: async ({ responseMessage, isAborted, finishReason }) => {
        if (!completedCleanly(isAborted, finishReason)) return;
        await persist(responseMessage.id, INSUFFICIENT_EVIDENCE_MESSAGE, []);
      },
    });

    return createUIMessageStreamResponse({ stream });
  }

  const showEvidence = createShowEvidenceTool(evidence);

  const stream = createUIMessageStream<DocChatUIMessage>({
    originalMessages: [userMessage],
    generateId: () => crypto.randomUUID(),
    onError: streamErrorMessage,
    execute: ({ writer }) => {
      const result = streamText({
        model: chatModel(),
        instructions: SYSTEM_INSTRUCTIONS,
        messages: [...history, { role: 'user', content: buildQuestionPrompt(question, evidence) }],
        tools: { showEvidence },
        reasoning: reasoningEffort(),
        abortSignal: request.signal,
        // Step 0 records the evidence, step 1 writes the answer. Tools stay
        // defined in step 1 so the tool result remains valid for the provider.
        prepareStep: ({ stepNumber }) =>
          stepNumber === 0
            ? { toolChoice: { type: 'tool', toolName: 'showEvidence' } as const }
            : { toolChoice: 'none' as const },
        stopWhen: isStepCount(2),
      });

      writer.merge(
        toUIMessageStream({
          stream: result.stream,
          // Same message as the outer handler, so a failure inside the merged
          // stream is not masked by the SDK default.
          onError: streamErrorMessage,
        }),
      );
    },
    onEnd: async ({ responseMessage, isAborted, finishReason }) => {
      if (!completedCleanly(isAborted, finishReason)) return;

      const { text, citations } = readAssistantContent(responseMessage);
      if (!text) return;

      await persist(responseMessage.id, text, citations);
    },
  });

  return createUIMessageStreamResponse({ stream });
}
