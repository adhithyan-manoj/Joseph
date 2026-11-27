import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { RagChunkPreview } from '../types.ts';

interface ChunkInspectorProps {
  chunks: RagChunkPreview[];
  loading: boolean;
}

export function ChunkInspector({ chunks, loading }: ChunkInspectorProps) {
  const [query, setQuery] = useState('');
  const [pageFilter, setPageFilter] = useState<string>('all');

  const availablePages = useMemo(() => {
    const pages = new Set<number>();
    for (const c of chunks) {
      pages.add(c.pageNumber);
    }
    return Array.from(pages).sort((a, b) => a - b);
  }, [chunks]);

  const filteredChunks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chunks.filter((chunk) => {
      if (pageFilter !== 'all' && chunk.pageNumber !== Number(pageFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        chunk.text.toLowerCase().includes(q) ||
        `page ${chunk.pageNumber}`.includes(q) ||
        `chunk ${chunk.chunkIndex}`.includes(q)
      );
    });
  }, [chunks, query, pageFilter]);

  if (loading) {
    return (
      <div className="space-y-3 p-6">
        {[1, 2, 3].map((item) => (
          <div
            key={item}
            className="h-28 animate-pulse rounded-lg border border-slate-200 bg-slate-100/70"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-col gap-3 border-b border-slate-200 bg-white px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter extracted chunks by keyword..."
            aria-label="Filter extracted chunks"
            className="min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <label htmlFor="page-filter" className="text-xs font-medium text-slate-500">
            Page
          </label>
          <select
            id="page-filter"
            value={pageFilter}
            onChange={(e) => setPageFilter(e.target.value)}
            className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All pages ({availablePages.length})</option>
            {availablePages.map((p) => (
              <option key={p} value={String(p)}>
                Page {p}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {filteredChunks.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-8 text-center">
            <p className="text-sm font-medium text-slate-900">No matching chunks found</p>
            <p className="mt-1 text-xs text-slate-500">
              Try clearing your search keyword or switching the page filter.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {filteredChunks.map((chunk) => (
              <article key={chunk.id} className="p-5">
                <div className="mb-2 flex items-center gap-2 font-mono text-xs text-slate-500 tabular-nums">
                  <span className="font-semibold text-slate-800">
                    Page {chunk.pageNumber}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Chunk #{chunk.chunkIndex}</span>
                  <span aria-hidden="true">·</span>
                  <span>{chunk.charCount} chars</span>
                </div>
                <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">
                  {chunk.text}
                </p>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
