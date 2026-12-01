import React, { useMemo } from 'react';
import katex from 'katex';

interface KatexMathProps {
  latex: string;
  displayMode?: boolean;
  className?: string;
}

export const KatexMath: React.FC<KatexMathProps> = ({
  latex,
  displayMode = false,
  className = '',
}) => {
  const rendered = useMemo(() => {
    const clean = (latex || '').trim();
    if (!clean) {
      return { html: '', error: 'Rumus kosong' };
    }
    try {
      const html = katex.renderToString(clean, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        output: 'htmlAndMathml',
      });
      return { html, error: null };
    } catch (err) {
      return {
        html: '',
        error: err instanceof Error ? err.message : 'Gagal merender rumus',
      };
    }
  }, [latex, displayMode]);

  if (rendered.error) {
    return (
      <span
        className={`inline-block rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-xs text-amber-800 ${className}`}
        title={rendered.error}
      >
        {latex || '[rumus kosong]'}
      </span>
    );
  }

  return (
    <span
      className={`${displayMode ? 'block w-full overflow-x-auto text-center' : 'katex-inline-wrap inline-block align-middle'} ${className}`}
      dangerouslySetInnerHTML={{ __html: rendered.html }}
    />
  );
};
