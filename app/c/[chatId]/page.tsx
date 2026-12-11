import { notFound } from 'next/navigation';
import { z } from 'zod';
import { Chat } from '@/components/chat/chat';
import { chatExists, listDocuments, listMessages } from '@/lib/db';
import { isFixtureMode } from '@/lib/fixture-mode';
import { storedMessageToUIMessage } from '@/lib/ui-messages';

/** Postgres is the source of truth, so every visit reads the live state. */
export const dynamic = 'force-dynamic';

export default async function ChatPage({ params }: PageProps<'/c/[chatId]'>) {
  const { chatId } = await params;
  if (!z.uuid().safeParse(chatId).success) notFound();
  if (!(await chatExists(chatId))) notFound();

  const [documents, messages] = await Promise.all([
    listDocuments(chatId),
    listMessages(chatId),
  ]);

  return (
    <Chat
      chatId={chatId}
      initialDocuments={documents}
      initialMessages={messages.map(storedMessageToUIMessage)}
      fixtureMode={isFixtureMode()}
    />
  );
}
