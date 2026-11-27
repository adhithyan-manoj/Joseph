import React from 'react';

interface MarkdownAnswerProps {
  text: string;
}

function renderInlineFormatting(line: string): React.ReactNode[] {
  // Split on bold **...** and inline code `...` and page citations [Page X]
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[Page\s+\d+(?:,\s*Page\s+\d+)*\])/g;
  const parts = line.split(tokenRegex);

  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[13px] text-slate-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\[Page\s+\d+/.test(part)) {
      return (
        <span
          key={idx}
          className="font-mono text-[12px] font-medium text-blue-700 tabular-nums"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export function MarkdownAnswer({ text }: MarkdownAnswerProps) {
  const blocks = text.split(/\n{2,}/);

  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-slate-700">
      {blocks.map((block, blockIdx) => {
        const lines = block.split('\n').map((l) => l.trimEnd());
        const isBulletList = lines.every(
          (l) => l.trim().startsWith('- ') || l.trim().startsWith('* ')
        );
        const isNumberedList = lines.every((l) => /^\d+\.\s+/.test(l.trim()));

        if (isBulletList) {
          return (
            <ul key={blockIdx} className="list-disc space-y-1.5 pl-5">
              {lines.map((line, i) => (
                <li key={i}>{renderInlineFormatting(line.trim().slice(2))}</li>
              ))}
            </ul>
          );
        }

        if (isNumberedList) {
          return (
            <ol key={blockIdx} className="list-decimal space-y-1.5 pl-5">
              {lines.map((line, i) => (
                <li key={i}>
                  {renderInlineFormatting(line.trim().replace(/^\d+\.\s+/, ''))}
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={blockIdx}>
            {lines.map((line, i) => (
              <React.Fragment key={i}>
                {renderInlineFormatting(line)}
                {i < lines.length - 1 && <br />}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
