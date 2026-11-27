export interface RagChunkPreview {
  id: string;
  pageNumber: number;
  chunkIndex: number;
  text: string;
  charCount: number;
}

export interface RagDocumentSummary {
  id: string;
  filename: string;
  sizeBytes: number;
  totalPages: number;
  chunkCount: number;
  createdAt: string;
  suggestedQuestions: string[];
  extractionMethod: 'text' | 'vision';
  hasEmbeddings?: boolean;
}

export interface RagDocumentDetail extends RagDocumentSummary {
  chunks: RagChunkPreview[];
}

export interface RetrievedCitation {
  chunkId: string;
  pageNumber: number;
  chunkIndex: number;
  text: string;
  score: number;
}

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: RetrievedCitation[];
  topKUsed?: number;
  retrievalMode?: 'gemini' | 'extractive';
  createdAt: string;
}
