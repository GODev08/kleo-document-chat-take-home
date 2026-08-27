import type { UIMessage } from 'ai';

/**
 * A citation shown in the UI. Every field except `title`/`relevance` is resolved
 * server-side from the `document_chunks`/`documents` rows that retrieval
 * returned, so the model cannot fabricate citation metadata.
 */
export type Citation = {
  chunkId: string;
  filename: string;
  pageNumber: number | null;
  sectionTitle: string | null;
  excerpt: string;
  /** Model-supplied label for the card, e.g. "Termination notice". */
  title: string;
  /** Model-supplied reason the passage supports the answer. */
  relevance: string;
};

/** A passage retrieved from pgvector, labelled E1..En for the prompt. */
export type RetrievedChunk = {
  label: string;
  chunkId: string;
  content: string;
  pageNumber: number | null;
  sectionTitle: string | null;
  filename: string;
  similarity: number;
};

/** One unit of extracted text that must not be merged with its neighbours. */
export type ExtractedUnit = {
  text: string;
  pageNumber: number | null;
  sectionTitle: string | null;
};

export type DocumentChunkInput = {
  content: string;
  chunkIndex: number;
  pageNumber: number | null;
  sectionTitle: string | null;
};

export type DocumentSummary = {
  id: string;
  filename: string;
  mimeType: string;
  pageCount: number | null;
  chunkCount: number;
  createdAt: string;
};

export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  createdAt: string;
};

export type ShowEvidenceInput = {
  evidence: Array<{ label: string; title: string; relevance: string }>;
};

export type ShowEvidenceOutput = { citations: Citation[] };

/** Tool shape shared by the server route and the client renderer. */
export type DocChatTools = {
  showEvidence: { input: ShowEvidenceInput; output: ShowEvidenceOutput };
};

export type MessageMetadata = { citations?: Citation[] };

export type DocChatUIMessage = UIMessage<
  MessageMetadata,
  Record<string, never>,
  DocChatTools
>;
