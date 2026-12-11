import { describe, expect, it } from 'vitest';
import { readAssistantContent, storedMessageToUIMessage } from '@/lib/ui-messages';
import type { Citation, StoredMessage } from '@/types';

const CITATION: Citation = {
  chunkId: '0c3f6a52-1111-4000-8000-000000000001',
  filename: 'sample-equipment-travel-policy.md',
  pageNumber: null,
  sectionTitle: 'Laptop Refresh',
  excerpt: 'Laptops are replaced every 36 months.',
  title: 'Laptop replacement cycle',
  relevance: 'States the replacement interval.',
};

const stored = (citations: Citation[]): StoredMessage => ({
  id: '0c3f6a52-2222-4000-8000-000000000002',
  role: 'assistant',
  content: 'Every 36 months.',
  citations,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('restoring persisted messages', () => {
  it('rebuilds stored citations as the same evidence part the live stream renders', () => {
    const message = storedMessageToUIMessage(stored([CITATION]));

    expect(message.parts).toContainEqual(
      expect.objectContaining({
        type: 'tool-showEvidence',
        state: 'output-available',
        output: { citations: [CITATION] },
      }),
    );
    // Round trip: what is persisted from a restored message is unchanged.
    expect(readAssistantContent(message)).toEqual({ text: 'Every 36 months.', citations: [CITATION] });
  });

  it('adds no evidence part when an answer had no citations', () => {
    const message = storedMessageToUIMessage(stored([]));
    expect(message.parts).toEqual([{ type: 'text', text: 'Every 36 months.' }]);
  });
});
