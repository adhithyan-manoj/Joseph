import { ArrowLeft } from 'lucide-react';

interface PipelineGuideProps {
  onBack: () => void;
}

const PIPELINE_STEPS = [
  {
    index: '01',
    title: 'PDF Page Extraction',
    detail:
      'Uploaded PDF files are parsed page-by-page on the server so every extracted passage retains its exact page number for downstream citation.',
  },
  {
    index: '02',
    title: 'Overlapping Chunking',
    detail:
      'Each page is segmented into ~850-character passages with a 150-character overlap along sentence boundaries so context is preserved across splits.',
  },
  {
    index: '03',
    title: 'Semantic Vector Embeddings',
    detail:
      'Every chunk is encoded into a high-dimensional semantic vector using Gemini Embedding 2 and indexed in the document store.',
  },
  {
    index: '04',
    title: 'Cosine Similarity Retrieval & Grounded Answer',
    detail:
      'Your question is embedded and scored against every chunk via cosine similarity. The top-K highest-scoring excerpts are passed to Gemini 4 Hydrogen to synthesize a cited answer.',
  },
];

export function PipelineGuide({ onBack }: PipelineGuideProps) {
  return (
    <section className="mx-auto w-full max-w-4xl py-8">
      <div className="mb-8 flex items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            How FolioRAG Retrieves Answers
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            A transparent four-stage retrieval-augmented generation pipeline for PDF documents.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Workspace
        </button>
      </div>

      <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {PIPELINE_STEPS.map((step) => (
          <div key={step.index} className="flex flex-col gap-3 p-6 sm:flex-row sm:gap-8">
            <div className="shrink-0 font-mono text-sm font-semibold text-blue-600 tabular-nums">
              {step.index}
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">{step.title}</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{step.detail}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
