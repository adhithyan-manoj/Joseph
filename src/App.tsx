import {
  AlertCircle,
  ArrowUp,
  FileText,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChunkInspector } from './components/ChunkInspector.tsx';
import { CitationList } from './components/CitationList.tsx';
import { MarkdownAnswer } from './components/MarkdownAnswer.tsx';
import { PipelineGuide } from './components/PipelineGuide.tsx';
import {
  ChatTurn,
  RagDocumentDetail,
  RagDocumentSummary,
} from './types.ts';

type WorkspaceMode = 'qa' | 'chunks' | 'guide';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const rawText = await res.text();
  if (!rawText) {
    return {} as T;
  }
  try {
    return JSON.parse(rawText) as T;
  } catch {
    if (res.status === 404) {
      throw new Error(
        'API endpoint not found. Make sure the backend API is deployed and GEMINI_API_KEY is configured.'
      );
    }
    if (res.status === 413) {
      throw new Error(
        'PDF file exceeds the server upload limit (4.5 MB on Vercel serverless). Please try a smaller PDF.'
      );
    }
    throw new Error(
      rawText.length < 180
        ? rawText
        : `Server returned an unexpected response (HTTP ${res.status}).`
    );
  }
}

export default function App() {
  const [documents, setDocuments] = useState<RagDocumentSummary[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedDocDetail, setSelectedDocDetail] =
    useState<RagDocumentDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [mode, setMode] = useState<WorkspaceMode>('qa');

  const [chatsByDoc, setChatsByDoc] = useState<Record<string, ChatTurn[]>>({});
  const [questionInput, setQuestionInput] = useState('');
  const [isAsking, setIsAsking] = useState(false);

  const [isUploading, setIsUploading] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const docDetailsCacheRef = useRef<Record<string, RagDocumentDetail>>({});

  const activeDocument =
    documents.find((d) => d.id === selectedDocId) ?? null;
  const activeMessages = selectedDocId ? chatsByDoc[selectedDocId] ?? [] : [];

  const fetchDocuments = useCallback(async () => {
    try {
      const res = await fetch('/api/documents');
      const data = await parseApiJson<{
        documents?: RagDocumentSummary[];
        error?: string;
      }>(res);
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load documents.');
      }
      const docs = data.documents ?? [];
      setDocuments(docs);
      if (docs.length > 0) {
        setSelectedDocId((prev) =>
          prev && docs.some((d) => d.id === prev) ? prev : docs[0].id
        );
      } else {
        setSelectedDocId(null);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load indexed documents.'
      );
    }
  }, []);

  useEffect(() => {
    void fetchDocuments();
  }, [fetchDocuments]);

  useEffect(() => {
    if (!selectedDocId) {
      setSelectedDocDetail(null);
      return;
    }

    const cached = docDetailsCacheRef.current[selectedDocId];
    if (cached) {
      setSelectedDocDetail(cached);
    }

    let cancelled = false;
    setLoadingDetail(true);
    fetch(`/api/documents/${selectedDocId}`)
      .then(async (res) => {
        const data = await parseApiJson<{
          document?: RagDocumentDetail;
          error?: string;
        }>(res);
        if (!res.ok || !data.document) {
          if (res.status === 404 && cached) {
            return;
          }
          throw new Error(data.error || 'Failed to load document chunks.');
        }
        docDetailsCacheRef.current[selectedDocId] = data.document;
        if (!cancelled) {
          setSelectedDocDetail(data.document);
        }
      })
      .catch((err) => {
        if (!cancelled && !cached) {
          setErrorMessage(
            err instanceof Error ? err.message : 'Could not load document details.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedDocId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length, isAsking]);

  const handleUploadFile = async (file: File) => {
    if (
      file.type !== 'application/pdf' &&
      !file.name.toLowerCase().endsWith('.pdf')
    ) {
      setErrorMessage('Please select a valid PDF file (.pdf).');
      return;
    }

    setErrorMessage(null);
    setIsUploading(true);
    setUploadStatusText(`Extracting & indexing "${file.name}"...`);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const res = await fetch('/api/documents/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await parseApiJson<{
        document?: RagDocumentSummary;
        error?: string;
      }>(res);

      if (!res.ok || !data.document) {
        throw new Error(data.error || 'Failed to process PDF.');
      }

      const newDoc = data.document;
      setDocuments((prev) => [newDoc, ...prev]);
      setSelectedDocId(newDoc.id);
      if (mode === 'guide') {
        setMode('qa');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to upload PDF.'
      );
    } finally {
      setIsUploading(false);
      setUploadStatusText('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleLoadSamplePdf = async () => {
    setErrorMessage(null);
    setIsUploading(true);
    setUploadStatusText('Generating & indexing sample 3-page PDF...');

    try {
      const res = await fetch('/api/documents/sample', {
        method: 'POST',
      });
      const data = await parseApiJson<{
        document?: RagDocumentSummary;
        error?: string;
      }>(res);
      if (!res.ok || !data.document) {
        throw new Error(data.error || 'Failed to load sample PDF.');
      }
      const newDoc = data.document;
      setDocuments((prev) => [newDoc, ...prev]);
      setSelectedDocId(newDoc.id);
      setMode('qa');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to load sample PDF.'
      );
    } finally {
      setIsUploading(false);
      setUploadStatusText('');
    }
  };

  const handleDeleteDocument = async (
    e: React.MouseEvent,
    docId: string
  ) => {
    e.stopPropagation();
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/documents/${docId}`, {
        method: 'DELETE',
      });
      if (!res.ok && res.status !== 404) {
        const data = await parseApiJson<{ error?: string }>(res);
        throw new Error(data.error || 'Failed to remove document.');
      }
      delete docDetailsCacheRef.current[docId];
      setDocuments((prev) => {
        const next = prev.filter((d) => d.id !== docId);
        if (selectedDocId === docId) {
          setSelectedDocId(next.length > 0 ? next[0].id : null);
        }
        return next;
      });
      setChatsByDoc((prev) => {
        const copy = { ...prev };
        delete copy[docId];
        return copy;
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to delete document.'
      );
    }
  };

  const submitQuestion = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed || !selectedDocId || isAsking) return;

    const targetDocId = selectedDocId;
    const userTurn: ChatTurn = {
      id: `${Date.now()}-user`,
      role: 'user',
      content: trimmed,
      createdAt: new Date().toISOString(),
    };

    const previousHistory = (chatsByDoc[targetDocId] ?? []).map((t) => ({
      role: t.role,
      content: t.content,
    }));

    setChatsByDoc((prev) => ({
      ...prev,
      [targetDocId]: [...(prev[targetDocId] ?? []), userTurn],
    }));
    setQuestionInput('');
    setErrorMessage(null);
    setIsAsking(true);

    try {
      let res = await fetch(`/api/documents/${targetDocId}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          history: previousHistory,
        }),
      });

      const cachedDoc = docDetailsCacheRef.current[targetDocId];
      if (res.status === 404 && cachedDoc) {
        res = await fetch(`/api/documents/${targetDocId}/ask`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: trimmed,
            history: previousHistory,
            fallbackDocument: cachedDoc,
          }),
        });
      }

      const data = await parseApiJson<{
        answer?: string;
        citations?: ChatTurn['citations'];
        error?: string;
      }>(res);

      if (!res.ok || !data.answer) {
        throw new Error(data.error || 'Unable to generate an answer.');
      }

      const assistantTurn: ChatTurn = {
        id: `${Date.now()}-assistant`,
        role: 'assistant',
        content: data.answer,
        citations: data.citations ?? [],
        createdAt: new Date().toISOString(),
      };

      setChatsByDoc((prev) => ({
        ...prev,
        [targetDocId]: [...(prev[targetDocId] ?? []), assistantTurn],
      }));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to query the PDF.'
      );
    } finally {
      setIsAsking(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleUploadFile(file);
    }
  };

  const triggerFilePicker = () => {
    fileInputRef.current?.click();
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleUploadFile(file);
          }
        }}
      />

      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-8 px-6 py-3.5">
          <button
            type="button"
            onClick={() => setMode('qa')}
            className="shrink-0 whitespace-nowrap font-display text-lg font-bold tracking-tight text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            FolioRAG
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-6 text-sm font-medium md:flex"
          >
            <button
              type="button"
              onClick={() => setMode('qa')}
              className={`shrink-0 whitespace-nowrap py-1 transition-colors ${
                mode === 'qa'
                  ? 'text-blue-600 underline decoration-blue-600 decoration-2 underline-offset-8'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Document Q&amp;A
            </button>
            <button
              type="button"
              onClick={() => setMode('chunks')}
              className={`shrink-0 whitespace-nowrap py-1 transition-colors ${
                mode === 'chunks'
                  ? 'text-blue-600 underline decoration-blue-600 decoration-2 underline-offset-8'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Indexed Chunks
            </button>
            <button
              type="button"
              onClick={() => setMode('guide')}
              className={`shrink-0 whitespace-nowrap py-1 transition-colors ${
                mode === 'guide'
                  ? 'text-blue-600 underline decoration-blue-600 decoration-2 underline-offset-8'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              How It Works
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              disabled={isUploading}
              onClick={triggerFilePicker}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {isUploading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              <span>Upload PDF</span>
            </button>
          </div>
        </div>
      </header>

      {errorMessage && (
        <div className="border-b border-red-200 bg-red-50 px-6 py-3">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 text-sm text-red-800">
            <div className="flex items-center gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              aria-label="Dismiss error"
              className="rounded p-1 text-red-600 transition-colors hover:bg-red-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {mode === 'guide' ? (
        <main className="mx-auto w-full max-w-[1440px] flex-1 px-6">
          <PipelineGuide onBack={() => setMode('qa')} />
        </main>
      ) : (
        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-6 py-6 lg:flex-row">
          {/* Left Sidebar: Upload + Document Library */}
          <aside className="flex w-full shrink-0 flex-col gap-5 lg:w-[320px]">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-xl border border-dashed p-5 transition-colors ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/70'
                  : 'border-slate-300 bg-white'
              }`}
            >
              <div className="flex flex-col items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  {isUploading ? (
                    <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
                  ) : (
                    <FileText className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {isUploading ? 'Processing PDF' : 'Add a PDF Document'}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    {isUploading
                      ? uploadStatusText
                      : 'Drag and drop a PDF here, or choose a file up to 25 MB to extract and index.'}
                  </p>
                </div>
                <div className="flex w-full flex-col gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={triggerFilePicker}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
                  >
                    Choose PDF File
                  </button>
                  <button
                    type="button"
                    disabled={isUploading}
                    onClick={handleLoadSamplePdf}
                    className="inline-flex min-h-[40px] w-full items-center justify-center whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60"
                  >
                    Try Sample Report PDF
                  </button>
                </div>
              </div>
            </div>

            {/* Uploaded PDF Library */}
            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                <h2 className="text-xs font-semibold tracking-wide text-slate-700">
                  Indexed Documents
                </h2>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {documents.length}
                </span>
              </div>

              {documents.length === 0 ? (
                <div className="p-5 text-xs leading-relaxed text-slate-500">
                  No PDFs uploaded yet. Upload a document above to begin querying its contents.
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {documents.map((doc) => {
                    const isSelected = doc.id === selectedDocId;
                    return (
                      <div
                        key={doc.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedDocId(doc.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedDocId(doc.id);
                          }
                        }}
                        className={`group flex cursor-pointer items-start justify-between gap-3 px-4 py-3.5 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                          isSelected
                            ? 'bg-blue-50/70'
                            : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p
                            className={`truncate text-sm font-medium ${
                              isSelected ? 'text-blue-900' : 'text-slate-900'
                            }`}
                            title={doc.filename}
                          >
                            {doc.filename}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            <span>
                              {doc.totalPages}{' '}
                              {doc.totalPages === 1 ? 'page' : 'pages'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{doc.chunkCount} chunks</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytes(doc.sizeBytes)}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          aria-label={`Delete ${doc.filename}`}
                          onClick={(e) => handleDeleteDocument(e, doc.id)}
                          className="shrink-0 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </aside>

          {/* Right Main Workspace */}
          <section className="flex min-h-[600px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
            {!activeDocument ? (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
                <div className="max-w-lg">
                  <h1 className="text-balance text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
                    Ask grounded questions from any PDF document
                  </h1>
                  <p className="mt-3 text-sm leading-relaxed text-slate-600">
                    Upload a PDF to split it into page-indexed chunks, generate semantic
                    embeddings, and receive clear answers backed by exact page citations.
                  </p>
                  <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={triggerFilePicker}
                      className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
                    >
                      <Upload className="h-4 w-4" />
                      <span>Select PDF File</span>
                    </button>
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={handleLoadSamplePdf}
                      className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60"
                    >
                      <span>Load Sample PDF</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* Active Document Header */}
                <div className="flex flex-col gap-4 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h1
                      className="truncate text-base font-semibold text-slate-900"
                      title={activeDocument.filename}
                    >
                      {activeDocument.filename}
                    </h1>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 tabular-nums">
                      <span>
                        {activeDocument.totalPages}{' '}
                        {activeDocument.totalPages === 1 ? 'page' : 'pages'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{activeDocument.chunkCount} chunks indexed</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {activeDocument.extractionMethod === 'vision'
                          ? 'OCR PDF extraction'
                          : 'Text extraction'}
                      </span>
                    </div>
                  </div>

                  {/* Interactive Segmented Tabs */}
                  <div className="flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => setMode('qa')}
                      className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-md px-3.5 text-xs font-medium transition-colors ${
                        mode === 'qa'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Ask Questions
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('chunks')}
                      className={`min-h-[36px] shrink-0 whitespace-nowrap rounded-md px-3.5 text-xs font-medium transition-colors ${
                        mode === 'chunks'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Browse Chunks
                    </button>
                  </div>
                </div>

                {mode === 'chunks' ? (
                  <ChunkInspector
                    chunks={selectedDocDetail?.chunks ?? []}
                    loading={loadingDetail}
                  />
                ) : (
                  <div className="flex flex-1 flex-col overflow-hidden">
                    {/* Q&A Thread */}
                    <div className="flex-1 overflow-y-auto p-6">
                      {activeMessages.length === 0 ? (
                        <div className="mx-auto flex max-w-2xl flex-col py-8">
                          <h2 className="text-lg font-semibold text-slate-900">
                            {activeDocument.hasEmbeddings === false
                              ? 'PDF extracted — AI key needed for Q&A'
                              : 'Ready to answer questions from this PDF'}
                          </h2>
                          <p className="mt-1.5 text-sm text-slate-600">
                            {activeDocument.hasEmbeddings === false
                              ? 'Your PDF pages and chunks are ready to inspect and search under Browse Chunks. Configure GEMINI_API_KEY in your server environment variables to enable AI Q&A.'
                              : 'Ask anything specific or choose a suggested prompt below. Each answer retrieves the most relevant passages and cites the source page.'}
                          </p>

                          {activeDocument.hasEmbeddings === false && (
                            <div className="mt-5">
                              <button
                                type="button"
                                onClick={() => setMode('chunks')}
                                className="inline-flex min-h-[40px] items-center whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100"
                              >
                                Open Browse Chunks
                              </button>
                            </div>
                          )}

                          {activeDocument.suggestedQuestions.length > 0 && (
                            <div className="mt-6 flex flex-col gap-2.5">
                              <span className="text-xs font-medium text-slate-500">
                                Suggested questions
                              </span>
                              <div className="grid gap-2.5 sm:grid-cols-1">
                                {activeDocument.suggestedQuestions.map(
                                  (prompt, idx) => (
                                    <button
                                      key={idx}
                                      type="button"
                                      onClick={() => void submitQuestion(prompt)}
                                      className="flex min-h-[44px] items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-left text-sm font-medium text-slate-800 transition-colors hover:border-blue-300 hover:bg-blue-50/50"
                                    >
                                      <span>{prompt}</span>
                                      <ArrowUp className="h-4 w-4 shrink-0 rotate-45 text-slate-400" />
                                    </button>
                                  )
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="mx-auto flex max-w-3xl flex-col gap-6">
                          {activeMessages.map((turn) => (
                            <div
                              key={turn.id}
                              className={
                                turn.role === 'user'
                                  ? 'flex justify-end'
                                  : 'flex justify-start'
                              }
                            >
                              {turn.role === 'user' ? (
                                <div className="max-w-[85%] rounded-xl bg-slate-900 px-4 py-3 text-sm leading-relaxed text-white">
                                  {turn.content}
                                </div>
                              ) : (
                                <div className="w-full rounded-xl border border-slate-200 bg-white p-5">
                                  <div className="mb-2 font-mono text-xs text-slate-500">
                                    Grounded Answer
                                  </div>
                                  <MarkdownAnswer text={turn.content} />
                                  <CitationList citations={turn.citations ?? []} />
                                </div>
                              )}
                            </div>
                          ))}

                          {isAsking && (
                            <div className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                              <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                              <span>
                                Retrieving relevant PDF passages and drafting answer...
                              </span>
                            </div>
                          )}
                          <div ref={chatEndRef} />
                        </div>
                      )}
                    </div>

                    {/* Question Composer */}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitQuestion(questionInput);
                      }}
                      className="border-t border-slate-200 bg-slate-50/70 p-4"
                    >
                      <div className="mx-auto flex max-w-3xl items-end gap-3">
                        <textarea
                          rows={1}
                          value={questionInput}
                          onChange={(e) => setQuestionInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                              e.preventDefault();
                              void submitQuestion(questionInput);
                            }
                          }}
                          placeholder={`Ask a question about ${activeDocument.filename}...`}
                          aria-label="Ask a question about the uploaded PDF"
                          className="min-h-[44px] max-h-36 flex-1 resize-none rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={isAsking || questionInput.trim().length === 0}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                        >
                          <span>Ask</span>
                          <ArrowUp className="h-4 w-4" />
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
