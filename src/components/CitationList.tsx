import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { RetrievedCitation } from '../types.ts';

interface CitationListProps {
  citations: RetrievedCitation[];
}

export function CitationList({ citations }: CitationListProps) {
  const [expanded, setExpanded] = useState(false);

  if (!citations || citations.length === 0) return null;

  return (
    <div className="mt-4 border-t border-slate-200 pt-3">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-slate-600 transition-colors hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        <span>
          {expanded ? 'Hide' : 'View'} {citations.length} retrieved PDF{' '}
          {citations.length === 1 ? 'excerpt' : 'excerpts'}
        </span>
        {expanded ? (
          <ChevronUp className="h-3.5 w-3.5" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
      </button>

      {!expanded ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-slate-500 tabular-nums">
          {citations.map((c, idx) => (
            <span key={c.chunkId}>
              Page {c.pageNumber} ({Math.round(c.score * 100)}% match)
              {idx < citations.length - 1 ? ' ·' : ''}
            </span>
          ))}
        </div>
      ) : (
        <div className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50">
          {citations.map((citation) => (
            <div key={citation.chunkId} className="p-3.5">
              <div className="mb-1.5 flex items-center justify-between gap-2 font-mono text-xs text-slate-500 tabular-nums">
                <span>
                  Page {citation.pageNumber} · Chunk #{citation.chunkIndex}
                </span>
                <span className="font-medium text-blue-700">
                  {citation.score.toFixed(3)} similarity
                </span>
              </div>
              <p className="text-xs leading-relaxed text-slate-700">{citation.text}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
