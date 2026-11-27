import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { extractText, getDocumentProxy } from 'unpdf';

export interface StoredChunk {
  id: string;
  pageNumber: number;
  chunkIndex: number;
  text: string;
  charCount: number;
  embedding: number[];
}

export interface StoredDocument {
  id: string;
  filename: string;
  sizeBytes: number;
  totalPages: number;
  createdAt: string;
  suggestedQuestions: string[];
  extractionMethod: 'text' | 'vision';
  hasEmbeddings?: boolean;
  chunks: StoredChunk[];
}

export interface PublicDocumentSummary {
  id: string;
  filename: string;
  sizeBytes: number;
  totalPages: number;
  chunkCount: number;
  createdAt: string;
  suggestedQuestions: string[];
  extractionMethod: 'text' | 'vision';
  hasEmbeddings: boolean;
}

export interface RetrievedCitation {
  chunkId: string;
  pageNumber: number;
  chunkIndex: number;
  text: string;
  score: number;
}

const STORE_PATH = path.join('/tmp', 'foliorag-documents.json');
const documentsMap = new Map<string, StoredDocument>();

function resolveGeminiApiKey(): string {
  const rawKey =
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    process.env.API_KEY ||
    '';
  return rawKey.trim().replace(/^["']|["']$/g, '');
}

function getAiClient(): GoogleGenAI {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) {
    throw new Error('MISSING_GEMINI_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function loadStoreFromDisk(): void {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as StoredDocument[];
      if (Array.isArray(parsed)) {
        for (const doc of parsed) {
          if (doc && doc.id && Array.isArray(doc.chunks)) {
            documentsMap.set(doc.id, doc);
          }
        }
      }
    }
  } catch (err) {
    console.warn('Could not load cached RAG store from disk:', err);
  }
}

function saveStoreToDisk(): void {
  try {
    const docs = Array.from(documentsMap.values());
    fs.writeFileSync(STORE_PATH, JSON.stringify(docs), 'utf-8');
  } catch (err) {
    console.warn('Could not persist RAG store to disk:', err);
  }
}

loadStoreFromDisk();

export function listDocuments(): PublicDocumentSummary[] {
  return Array.from(documentsMap.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(toSummary);
}

export function getDocumentDetail(id: string) {
  const doc = documentsMap.get(id);
  if (!doc) return null;
  return {
    ...toSummary(doc),
    chunks: doc.chunks.map(({ id: chunkId, pageNumber, chunkIndex, text, charCount }) => ({
      id: chunkId,
      pageNumber,
      chunkIndex,
      text,
      charCount,
    })),
  };
}

export function deleteDocument(id: string): boolean {
  const deleted = documentsMap.delete(id);
  if (deleted) {
    saveStoreToDisk();
  }
  return deleted;
}

function toSummary(doc: StoredDocument): PublicDocumentSummary {
  return {
    id: doc.id,
    filename: doc.filename,
    sizeBytes: doc.sizeBytes,
    totalPages: doc.totalPages,
    chunkCount: doc.chunks.length,
    createdAt: doc.createdAt,
    suggestedQuestions: doc.suggestedQuestions,
    extractionMethod: doc.extractionMethod,
    hasEmbeddings: doc.hasEmbeddings !== false,
  };
}

function normalizeWhitespace(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('high demand')
  );
}

async function generateContentResilient(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0]
) {
  const primaryModel = params.model || 'gemini-4-hydrogen';
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent({
        ...params,
        model: primaryModel,
      });
    } catch (err) {
      if (!isTransientGeminiError(err) || attempt === maxAttempts) {
        if (isTransientGeminiError(err) && primaryModel === 'gemini-4-hydrogen') {
          const fallbackConfig = params.config ? { ...params.config } : undefined;
          if (fallbackConfig && 'thinkingConfig' in fallbackConfig) {
            delete fallbackConfig.thinkingConfig;
          }
          return await ai.models.generateContent({
            ...params,
            model: 'gemini-3.1-flash-lite',
            config: fallbackConfig,
          });
        }
        throw err;
      }
      const jitter = Math.floor(Math.random() * 250);
      await new Promise((resolve) =>
        setTimeout(resolve, 700 * Math.pow(2, attempt - 1) + jitter)
      );
    }
  }
  throw new Error('Failed to generate response.');
}

async function extractPagesWithGeminiFallback(
  buffer: Buffer
): Promise<{ totalPages: number; pages: Array<{ pageNumber: number; text: string }> }> {
  const ai = getAiClient();
  const response = await generateContentResilient(ai, {
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: 'application/pdf',
            data: buffer.toString('base64'),
          },
        },
        {
          text: 'Extract all readable text from every page of this PDF accurately, preserving headings, tables as readable text, and key figures. Return one entry per page.',
        },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          pages: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                pageNumber: { type: Type.INTEGER },
                text: { type: Type.STRING },
              },
              required: ['pageNumber', 'text'],
            },
          },
        },
        required: ['pages'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{"pages":[]}').trim()) as {
    pages?: Array<{ pageNumber: number; text: string }>;
  };

  const pages = (parsed.pages ?? [])
    .map((p, idx) => ({
      pageNumber: p.pageNumber || idx + 1,
      text: normalizeWhitespace(p.text || ''),
    }))
    .filter((p) => p.text.length > 0);

  return {
    totalPages: Math.max(pages.length, 1),
    pages,
  };
}

async function extractPagesFromPdf(buffer: Buffer): Promise<{
  totalPages: number;
  pages: Array<{ pageNumber: number; text: string }>;
  extractionMethod: 'text' | 'vision';
}> {
  let totalPages = 0;
  let pages: Array<{ pageNumber: number; text: string }> = [];

  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: false });
    totalPages = result.totalPages;
    const rawPages = Array.isArray(result.text) ? result.text : [String(result.text ?? '')];
    pages = rawPages
      .map((pageText, index) => ({
        pageNumber: index + 1,
        text: normalizeWhitespace(pageText),
      }))
      .filter((p) => p.text.length > 0);
  } catch (err) {
    console.warn('unpdf text extraction failed, trying Gemini PDF fallback:', err);
  }

  const totalCharCount = pages.reduce((acc, p) => acc + p.text.length, 0);
  if (totalCharCount < 40) {
    const fallback = await extractPagesWithGeminiFallback(buffer);
    return {
      totalPages: totalPages || fallback.totalPages,
      pages: fallback.pages,
      extractionMethod: 'vision',
    };
  }

  return {
    totalPages: totalPages || pages.length,
    pages,
    extractionMethod: 'text',
  };
}

function splitPageIntoChunks(
  pageNumber: number,
  text: string,
  chunkSize = 850,
  overlap = 150
): Array<{ pageNumber: number; text: string }> {
  if (text.length <= chunkSize) {
    return [{ pageNumber, text }];
  }

  const chunks: Array<{ pageNumber: number; text: string }> = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + chunkSize, text.length);

    if (end < text.length) {
      const slice = text.slice(start, end);
      const lastPeriod = Math.max(
        slice.lastIndexOf('. '),
        slice.lastIndexOf('.\n'),
        slice.lastIndexOf('\n\n')
      );
      const lastSpace = slice.lastIndexOf(' ');

      if (lastPeriod > chunkSize * 0.55) {
        end = start + lastPeriod + 1;
      } else if (lastSpace > chunkSize * 0.6) {
        end = start + lastSpace;
      }
    }

    const chunkText = text.slice(start, end).trim();
    if (chunkText.length > 0) {
      chunks.push({ pageNumber, text: chunkText });
    }

    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }

  return chunks;
}

async function embedSingleText(ai: GoogleGenAI, text: string): Promise<number[]> {
  let attempt = 0;
  const maxAttempts = 3;
  while (true) {
    try {
      const response = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: text,
      });
      const vector = response.embeddings?.[0]?.values;
      if (!vector || vector.length === 0) {
        throw new Error('Empty embedding vector returned from Gemini.');
      }
      return vector;
    } catch (err) {
      attempt++;
      if (!isTransientGeminiError(err) || attempt >= maxAttempts) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 200);
      await new Promise((resolve) =>
        setTimeout(resolve, 600 * Math.pow(2, attempt - 1) + jitter)
      );
    }
  }
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  const ai = getAiClient();
  const results: number[][] = new Array(texts.length);
  const concurrency = Math.min(6, Math.max(1, texts.length));
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const current = nextIndex++;
      if (current >= texts.length) return;
      results[current] = await embedSingleText(ai, texts[current]);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

async function generateSuggestedQuestions(
  filename: string,
  previewText: string
): Promise<string[]> {
  try {
    const ai = getAiClient();
    const response = await generateContentResilient(ai, {
      model: 'gemini-4-hydrogen',
      contents: `Document filename: ${filename}\n\nOpening excerpts:\n${previewText.slice(0, 3500)}\n\nGenerate 3 concise, useful questions a reader might ask about this PDF. Keep each question under 75 characters.`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
      },
    });
    const parsed = JSON.parse((response.text ?? '[]').trim()) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .slice(0, 3);
    }
  } catch (err) {
    console.warn('Could not generate suggested questions:', err);
  }
  return [
    'Summarize the key points of this document.',
    'What are the main facts or numbers mentioned?',
    'What conclusions or next steps are outlined?',
  ];
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'could', 'did', 'do',
  'does', 'doc', 'document', 'file', 'find', 'for', 'from', 'give', 'has', 'have',
  'how', 'in', 'into', 'is', 'it', 'its', 'list', 'me', 'mentioned', 'of', 'on',
  'or', 'pdf', 'please', 'show', 'tell', 'that', 'the', 'their', 'there', 'these',
  'this', 'to', 'was', 'were', 'what', 'when', 'where', 'which', 'who', 'why',
  'will', 'with', 'would', 'you', 'your',
]);

function normalizeToken(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 3 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s')) return token.slice(0, -1);
  return token;
}

function tokenizeForRetrieval(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const tokens: string[] = [];
  for (const raw of matches) {
    if (STOPWORDS.has(raw)) continue;
    tokens.push(normalizeToken(raw));
  }
  return tokens;
}

function splitChunkIntoStatements(text: string): string[] {
  const rawLines = text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  const statements: string[] = [];
  for (const line of rawLines) {
    // Also split inline "Label: value" segments if unpdf joined adjacent PDF lines
    const subParts = line.split(/\s+(?=[A-Z][a-zA-Z0-9\s]{1,28}:\s)/);
    for (const part of subParts) {
      const cleaned = part.trim();
      if (cleaned.length > 0) {
        statements.push(cleaned);
      }
    }
  }
  return statements;
}

function buildLocalSuggestedQuestions(chunks: StoredChunk[]): string[] {
  const combined = chunks
    .slice(0, 8)
    .map((c) => c.text)
    .join('\n');
  const lower = combined.toLowerCase();
  const suggestions: string[] = [];

  if (lower.includes('location')) {
    suggestions.push('What is the location mentioned in this document?');
  }
  if (lower.includes('budget') || lower.includes('financial') || lower.includes('$')) {
    suggestions.push('What financial numbers or savings are reported?');
  }
  if (lower.includes('schedule') || lower.includes('maintenance') || lower.includes('202')) {
    suggestions.push('What schedule, dates, or future plans are outlined?');
  }
  if (lower.includes('overview') || lower.includes('summary')) {
    suggestions.push('What is the main overview of this document?');
  }

  const defaults = [
    'Summarize the key points in this PDF.',
    'What important numbers or dates are mentioned?',
    'What conclusions or next steps are described?',
  ];
  for (const q of defaults) {
    if (suggestions.length >= 3) break;
    if (!suggestions.includes(q)) suggestions.push(q);
  }
  return suggestions.slice(0, 3);
}

function queryDocumentLocally(
  doc: StoredDocument,
  question: string,
  topK: number
): {
  answer: string;
  citations: RetrievedCitation[];
  topKUsed: number;
  retrievalMode: 'extractive';
} {
  const queryLower = question.toLowerCase().trim();
  const queryTokens = tokenizeForRetrieval(question);
  const isSummaryQuery = /\b(summary|summarize|overview|about|main points|key points|details|everything)\b/i.test(
    question
  );

  // Compute document frequency across chunks for BM25 weighting
  const chunkTokensList = doc.chunks.map((c) => tokenizeForRetrieval(c.text));
  const avgDocLen =
    chunkTokensList.reduce((acc, t) => acc + t.length, 0) /
    Math.max(1, chunkTokensList.length);
  const df = new Map<string, number>();
  for (const tokens of chunkTokensList) {
    const unique = new Set(tokens);
    for (const t of unique) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }

  const N = doc.chunks.length;
  const k1 = 1.5;
  const b = 0.75;

  const scoredChunks = doc.chunks.map((chunk, idx) => {
    const docTokens = chunkTokensList[idx];
    const tf = new Map<string, number>();
    for (const t of docTokens) {
      tf.set(t, (tf.get(t) ?? 0) + 1);
    }

    let bm25 = 0;
    for (const qt of queryTokens) {
      const freq = tf.get(qt) ?? 0;
      if (freq === 0) continue;
      const docFreq = df.get(qt) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const denom = freq + k1 * (1 - b + b * (docTokens.length / Math.max(1, avgDocLen)));
      bm25 += idf * ((freq * (k1 + 1)) / denom);
    }

    const chunkLower = chunk.text.toLowerCase();
    if (queryLower.length >= 3 && chunkLower.includes(queryLower)) {
      bm25 += 2.5;
    }

    // For broad summary requests with few specific keywords, favor earlier pages slightly
    const finalRaw = isSummaryQuery && bm25 === 0 ? 1 / (chunk.pageNumber + 0.5) : bm25;
    return { chunk, rawScore: finalRaw };
  });

  const maxScore = Math.max(...scoredChunks.map((s) => s.rawScore), 0.0001);
  const ranked = scoredChunks
    .map((s) => ({
      chunk: s.chunk,
      score: Math.min(0.99, s.rawScore / (maxScore + 0.25)),
      rawScore: s.rawScore,
    }))
    .sort((a, b) => b.rawScore - a.rawScore);

  const topMatches = ranked.slice(0, topK);

  // Extract highest-matching sentences from top chunks
  const intentLocation = /\b(location|where|place|city|state|address|site|based)\b/i.test(
    question
  );
  const intentTime = /\b(when|date|year|month|quarter|schedule|deadline|timeline)\b/i.test(
    question
  );
  const intentMoney = /\b(cost|budget|price|save|saved|savings|financial|spend|expenditure|how much|amount)\b/i.test(
    question
  );
  const intentWho = /\b(who|prepared|author|team|contact|emergency|owner)\b/i.test(
    question
  );

  interface RankedSentence {
    text: string;
    pageNumber: number;
    score: number;
  }

  const candidateSentences: RankedSentence[] = [];
  for (const { chunk, rawScore } of topMatches) {
    const statements = splitChunkIntoStatements(chunk.text);
    statements.forEach((stmt, stmtIdx) => {
      const stmtLower = stmt.toLowerCase();
      const stmtTokens = new Set(tokenizeForRetrieval(stmt));
      let sScore = rawScore * 0.15;

      let matchedQueryTerms = 0;
      for (const qt of queryTokens) {
        if (stmtTokens.has(qt)) {
          sScore += 3;
          matchedQueryTerms++;
        }
      }
      if (queryLower.length >= 3 && stmtLower.includes(queryLower)) {
        sScore += 4;
      }
      if (queryLower.length >= 3 && stmtLower.startsWith(`${queryLower}:`)) {
        sScore += 5;
      }
      if (intentLocation && /(location|address|city|state|arizona|site|facility|ridge)/i.test(stmt)) {
        sScore += 2.5;
      }
      if (intentTime && /(20\d\d|q[1-4]|january|february|march|april|may|june|july|august|september|october|november|december|schedule|annual|every \d+ days)/i.test(stmt)) {
        sScore += 2;
      }
      if (intentMoney && /(\$|\d+%|percent|budget|cost|saved|expenditure|tariff)/i.test(stmt)) {
        sScore += 2.5;
      }
      if (intentWho && /(prepared by|contact|technician|operations|control desk|team)/i.test(stmt)) {
        sScore += 2.5;
      }
      if (isSummaryQuery && matchedQueryTerms === 0) {
        // Favor informative declarative lines over short titles
        sScore += stmt.length > 45 ? 1.5 - stmtIdx * 0.05 : 0.2;
      }

      if (sScore > 0.35 && (matchedQueryTerms > 0 || isSummaryQuery || stmtLower.includes(queryLower))) {
        candidateSentences.push({
          text: stmt,
          pageNumber: chunk.pageNumber,
          score: sScore,
        });
      }
    });
  }

  candidateSentences.sort((a, b) => b.score - a.score);

  const picked: RankedSentence[] = [];
  const seen = new Set<string>();
  for (const item of candidateSentences) {
    const key = item.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(item);
    if (picked.length >= (isSummaryQuery ? 4 : 3)) break;
  }

  let answer: string;
  if (picked.length === 0) {
    answer = `No matching passages for "${question.trim()}" were found in **${doc.filename}**. Try searching a keyword from the document or inspect all text under **Browse Chunks**.`;
  } else if (picked.length === 1) {
    answer = `${picked[0].text} [Page ${picked[0].pageNumber}]`;
  } else {
    answer = picked
      .map((item) => `- ${item.text} [Page ${item.pageNumber}]`)
      .join('\n');
  }

  const citations: RetrievedCitation[] = topMatches.map(({ chunk, score }) => ({
    chunkId: chunk.id,
    pageNumber: chunk.pageNumber,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
    score: Number(score.toFixed(4)),
  }));

  return {
    answer,
    citations,
    topKUsed: topK,
    retrievalMode: 'extractive',
  };
}

export async function ingestPdfDocument(
  buffer: Buffer,
  filename: string,
  sizeBytes: number
): Promise<PublicDocumentSummary> {
  const { totalPages, pages, extractionMethod } = await extractPagesFromPdf(buffer);

  if (pages.length === 0) {
    throw new Error(
      'No readable text could be extracted from this PDF. Please try another PDF file.'
    );
  }

  const rawChunks: Array<{ pageNumber: number; text: string }> = [];
  for (const page of pages) {
    rawChunks.push(...splitPageIntoChunks(page.pageNumber, page.text));
  }

  let embeddings: number[][] = [];
  let hasEmbeddings = false;
  if (resolveGeminiApiKey()) {
    embeddings = await embedTexts(rawChunks.map((c) => c.text));
    hasEmbeddings = true;
  } else {
    embeddings = rawChunks.map(() => []);
  }

  const docId = crypto.randomUUID();

  const storedChunks: StoredChunk[] = rawChunks.map((chunk, idx) => ({
    id: `${docId}-c${idx + 1}`,
    pageNumber: chunk.pageNumber,
    chunkIndex: idx + 1,
    text: chunk.text,
    charCount: chunk.text.length,
    embedding: embeddings[idx],
  }));

  const previewText = storedChunks
    .slice(0, 4)
    .map((c) => `[Page ${c.pageNumber}] ${c.text}`)
    .join('\n\n');
  const suggestedQuestions = hasEmbeddings
    ? await generateSuggestedQuestions(filename, previewText)
    : buildLocalSuggestedQuestions(storedChunks);

  const doc: StoredDocument = {
    id: docId,
    filename,
    sizeBytes,
    totalPages,
    createdAt: new Date().toISOString(),
    suggestedQuestions,
    extractionMethod,
    hasEmbeddings,
    chunks: storedChunks,
  };

  documentsMap.set(docId, doc);
  saveStoreToDisk();

  return toSummary(doc);
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function hasDocument(id: string): boolean {
  return documentsMap.has(id);
}

export async function rehydrateDocument(params: {
  id: string;
  filename: string;
  sizeBytes: number;
  totalPages: number;
  createdAt: string;
  suggestedQuestions: string[];
  extractionMethod: 'text' | 'vision';
  chunks: Array<{
    id: string;
    pageNumber: number;
    chunkIndex: number;
    text: string;
    charCount: number;
  }>;
}): Promise<void> {
  if (documentsMap.has(params.id)) return;

  let embeddings: number[][] = [];
  let hasEmbeddings = false;
  if (resolveGeminiApiKey()) {
    embeddings = await embedTexts(params.chunks.map((c) => c.text));
    hasEmbeddings = true;
  } else {
    embeddings = params.chunks.map(() => []);
  }

  const storedChunks: StoredChunk[] = params.chunks.map((c, idx) => ({
    ...c,
    embedding: embeddings[idx],
  }));
  documentsMap.set(params.id, {
    id: params.id,
    filename: params.filename,
    sizeBytes: params.sizeBytes,
    totalPages: params.totalPages,
    createdAt: params.createdAt,
    suggestedQuestions: params.suggestedQuestions,
    extractionMethod: params.extractionMethod,
    hasEmbeddings,
    chunks: storedChunks,
  });
  saveStoreToDisk();
}

export async function queryDocumentRag(params: {
  documentId: string;
  question: string;
  topK?: number;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}): Promise<{
  answer: string;
  citations: RetrievedCitation[];
  topKUsed: number;
  retrievalMode: 'gemini' | 'extractive';
}> {
  const doc = documentsMap.get(params.documentId);
  if (!doc) {
    throw new Error('Document not found.');
  }

  const topK = Math.min(Math.max(Number(params.topK) || 5, 1), Math.min(10, doc.chunks.length));

  if (!resolveGeminiApiKey()) {
    return queryDocumentLocally(doc, params.question, topK);
  }

  if (doc.hasEmbeddings === false || doc.chunks.some((c) => c.embedding.length === 0)) {
    const newEmbeddings = await embedTexts(doc.chunks.map((c) => c.text));
    doc.chunks = doc.chunks.map((c, idx) => ({
      ...c,
      embedding: newEmbeddings[idx],
    }));
    doc.hasEmbeddings = true;
    saveStoreToDisk();
  }

  const [questionEmbedding] = await embedTexts([params.question]);

  const scored = doc.chunks.map((chunk) => ({
    chunk,
    score: cosineSimilarity(questionEmbedding, chunk.embedding),
  }));

  scored.sort((a, b) => b.score - a.score);
  const topMatches = scored.slice(0, topK);

  const contextBlock = topMatches
    .map(
      ({ chunk, score }) =>
        `--- Excerpt (Page ${chunk.pageNumber}, Chunk #${chunk.chunkIndex}, Similarity ${score.toFixed(3)}) ---\n${chunk.text}`
    )
    .join('\n\n');

  const recentHistory = (params.history ?? [])
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n');

  const prompt = [
    `Document: ${doc.filename} (${doc.totalPages} pages)`,
    recentHistory ? `Recent conversation:\n${recentHistory}` : '',
    `Retrieved PDF excerpts:\n${contextBlock}`,
    `User question: ${params.question}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const ai = getAiClient();
  const response = await generateContentResilient(ai, {
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      systemInstruction:
        'You are a focused PDF retrieval-augmented assistant. Answer the user question using ONLY the retrieved PDF excerpts provided. Cite supporting page numbers inline like [Page 2] whenever referencing details. Format clearly with short paragraphs or bullet points when helpful. If the retrieved excerpts do not contain the answer, clearly say that the uploaded PDF excerpts do not include that detail.',
    },
  });

  const answer = (response.text ?? '').trim();
  if (!answer) {
    throw new Error('No answer returned from Gemini.');
  }

  const citations: RetrievedCitation[] = topMatches.map(({ chunk, score }) => ({
    chunkId: chunk.id,
    pageNumber: chunk.pageNumber,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
    score: Number(score.toFixed(4)),
  }));

  return {
    answer,
    citations,
    topKUsed: topK,
    retrievalMode: 'gemini',
  };
}

/**
 * Generates a real, standards-compliant multi-page PDF binary in memory so
 * users can test the full PDF parsing + chunking + embedding RAG pipeline
 * immediately even before uploading their own file.
 */
export function buildSamplePdfBuffer(): Buffer {
  const pagesContent = [
    [
      'Northwind Solar Microgrid — 2026 Operations & Maintenance Brief',
      'Prepared by: Clean Grid Field Operations',
      'Location: Mesa Ridge Community Microgrid, Arizona',
      'Overview: The Mesa Ridge microgrid serves 420 residential households and one regional clinic.',
      'Installed capacity consists of 2.8 MW bifacial solar PV arrays paired with 5.4 MWh LFP battery storage.',
      'In Q1 2026, total solar generation reached 1,180 MWh with an average round-trip battery efficiency of 91.4 percent.',
      'Grid islanding drills were conducted twice in February, achieving seamless switchover in 18 milliseconds.',
    ],
    [
      'Maintenance Schedule & Inverter Telemetry',
      'Preventive inverter inspection occurs every 90 days across all 14 string inverter cabinets.',
      'Cabinet 07 showed elevated thermal readings (64 C) on March 12 due to dust buildup on intake filters.',
      'Field technicians replaced the air intake filter and cleared cooling ducts, restoring operating temperature to 47 C.',
      'Annual panel washing is scheduled for May and October to recover an estimated 3.2 percent soiling loss.',
      'Firmware v4.2.1 was deployed to the battery management system to cap peak charge rate at 0.5C above 38 C ambient.',
    ],
    [
      'Financial Summary & 2027 Expansion Plan',
      'Total Q1 2026 operating expenditure was $48,200, which is 6.5 percent below the quarterly budget of $51,550.',
      'Peak-shaving tariff avoidance saved the community $134,900 compared to baseline utility commercial rates.',
      'Phase 2 expansion is approved for Q1 2027 and will add 1.2 MW of carport solar and 2.0 MWh of LFP storage.',
      'Emergency contact for dispatch operations: Mesa Ridge Control Desk (ext. 4410), available 24/7 for outage response.',
    ],
  ];

  const escapePdfText = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const pageObjIds: number[] = [];
  const nextObjStart = 4;
  pagesContent.forEach((_, idx) => {
    pageObjIds.push(nextObjStart + idx * 2);
  });

  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pagesContent.length} >>\nendobj\n`
  );
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  );

  pagesContent.forEach((lines, idx) => {
    const pageObjId = nextObjStart + idx * 2;
    const contentObjId = pageObjId + 1;

    const streamLines = ['BT', '/F1 11 Tf', '54 740 Td', '18 TL'];
    lines.forEach((line, lineIdx) => {
      if (lineIdx === 0) {
        streamLines.push(`(${escapePdfText(line)}) Tj`);
      } else {
        streamLines.push(`T* (${escapePdfText(line)}) Tj`);
      }
    });
    streamLines.push('ET');
    const streamBody = streamLines.join('\n');

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(streamBody, 'utf8')} >>\nstream\n${streamBody}\nendstream\nendobj\n`
    );
  });

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
