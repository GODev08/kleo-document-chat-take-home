import { redirect } from 'next/navigation';
import { createChat } from '@/lib/db';

/** Creates a chat per visit, so the URL is the conversation's identity. */
export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const chatId = await createChat();
  redirect(`/c/${chatId}`);
}
