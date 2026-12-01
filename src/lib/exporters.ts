import { DocumentBlock, InlineRun, ParsedDocument } from '../types/document';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function runsToMarkdown(runs: InlineRun[]): string {
  return runs
    .map((run) => {
      if (run.type === 'lineBreak') return '  \n';
      if (run.type === 'math') return `$${run.latex}$`;
      if (run.type === 'image') return `![${run.alt || run.fileName}](${run.fileName})`;
      let txt = run.text;
      if (!txt) return '';
      if (run.bold && run.italic) txt = `***${txt}***`;
      else if (run.bold) txt = `**${txt}**`;
      else if (run.italic) txt = `*${txt}*`;
      if (run.strike) txt = `~~${txt}~~`;
      if (run.superscript) txt = `^(${txt})`;
      if (run.subscript) txt = `~(${txt})`;
      return txt;
    })
    .join('');
}

function blockToMarkdown(block: DocumentBlock): string {
  if (block.type === 'heading') return `${'#'.repeat(block.level || 1)} ${runsToMarkdown(block.runs)}`;
  if (block.type === 'paragraph') return runsToMarkdown(block.runs);
  if (block.type === 'listItem') {
    const indent = '  '.repeat(block.level || 0);
    return `${indent}${block.ordered ? block.marker : '-'} ${runsToMarkdown(block.runs)}`;
  }
  if (block.type === 'mathBlock') return `$$\n${block.latex}\n$$`;
  if (block.type === 'table') {
    if (block.rows.length === 0) return '';
    const colCount = Math.max(...block.rows.map((r) => r.length));
    const lines: string[] = [];
    block.rows.forEach((row, idx) => {
      const cells = Array.from({ length: colCount }, (_, c) => {
        const cell = row[c];
        if (!cell) return '';
        return cell.blocks.map((b) => blockToMarkdown(b).replace(/\n+/g, ' ')).join(' ').replace(/\|/g, '\\|').trim();
      });
      lines.push(`| ${cells.join(' | ')} |`);
      if (idx === 0) lines.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);
    });
    return lines.join('\n');
  }
  return '';
}

export function exportToMarkdown(doc: ParsedDocument): string {
  return doc.blocks.map((b) => blockToMarkdown(b)).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

function runsToHtml(runs: InlineRun[]): string {
  return runs
    .map((run) => {
      if (run.type === 'lineBreak') return '<br />';
      if (run.type === 'math') return `<span class="math-inline">\\(${escapeHtml(run.latex)}\\)</span>`;
      if (run.type === 'image') {
        if (run.src) {
          const w = run.widthPx ? ` width="${run.widthPx}"` : '';
          const h = run.heightPx ? ` height="${run.heightPx}"` : '';
          return `<img src="${escapeHtml(run.src)}" alt="${escapeHtml(run.alt)}"${w}${h} style="max-width:100%;height:auto;" />`;
        }
        return `<span class="legacy-placeholder">[Gambar ${escapeHtml(run.fileName)}]</span>`;
      }
      let html = escapeHtml(run.text);
      if (run.superscript) html = `<sup>${html}</sup>`;
      if (run.subscript) html = `<sub>${html}</sub>`;
      if (run.underline) html = `<u>${html}</u>`;
      if (run.strike) html = `<s>${html}</s>`;
      if (run.italic) html = `<em>${html}</em>`;
      if (run.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join('');
}

function blockToHtml(block: DocumentBlock): string {
  if (block.type === 'heading') {
    const tag = `h${block.level || 1}`;
    const style = block.align && block.align !== 'left' ? ` style="text-align:${block.align}"` : '';
    return `<${tag}${style}>${runsToHtml(block.runs)}</${tag}>`;
  }
  if (block.type === 'paragraph') {
    const style = block.align && block.align !== 'left' ? ` style="text-align:${block.align}"` : '';
    return `<p${style}>${runsToHtml(block.runs) || '&nbsp;'}</p>`;
  }
  if (block.type === 'listItem') {
    const pad = (block.level || 0) * 20;
    return `<div style="padding-left:${pad}px;margin:4px 0;"><strong>${escapeHtml(block.marker)}</strong> ${runsToHtml(block.runs)}</div>`;
  }
  if (block.type === 'mathBlock') return `<div class="math-display">$$${escapeHtml(block.latex)}$$</div>`;
  if (block.type === 'table') {
    const trs = block.rows
      .map((row, rIdx) => {
        const tag = rIdx === 0 && block.hasHeaderRow ? 'th' : 'td';
        const tds = row
          .map((cell) => {
            const span = cell.colSpan && cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : '';
            return `<${tag}${span}>${cell.blocks.map((b) => blockToHtml(b)).join('')}</${tag}>`;
          })
          .join('');
        return `<tr>${tds}</tr>`;
      })
      .join('');
    return `<table>${trs}</table>`;
  }
  return '';
}

export function exportToHtml(doc: ParsedDocument): string {
  const bodyHtml = doc.blocks.map((b) => blockToHtml(b)).join('\n    ');
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(doc.fileName)} — Word Math Reader</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" />
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" onload="renderMathInElement(document.body,{delimiters:[{left:'$$',right:'$$',display:true},{left:'\\\\(',right:'\\\\)',display:false}]});"></script>
  <style>
    body { font-family: Georgia, serif; max-width: 820px; margin: 40px auto; padding: 0 24px; line-height: 1.65; color: #0f172a; }
    h1, h2, h3, h4 { font-family: system-ui, sans-serif; margin-top: 1.5em; margin-bottom: 0.5em; }
    table { width: 100%; border-collapse: collapse; margin: 1.25em 0; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; vertical-align: top; }
    th { background: #f8fafc; font-weight: 600; }
    .math-display { margin: 1em 0; text-align: center; overflow-x: auto; }
    .legacy-placeholder { display: inline-block; padding: 4px 8px; background: #fef3c7; border: 1px solid #f59e0b; border-radius: 4px; font-size: 0.85em; }
  </style>
</head>
<body>
  ${bodyHtml}
</body>
</html>`;
}

export function exportToJson(doc: ParsedDocument): string {
  return JSON.stringify(
    {
      fileName: doc.fileName,
      fileSize: doc.fileSize,
      stats: doc.stats,
      formulas: doc.formulas.map((f) => ({
        id: f.id,
        index: f.index,
        displayMode: f.displayMode,
        latex: f.latex,
        sourceLocation: f.sourceLocation,
        isEdited: f.isEdited,
      })),
      blocks: doc.blocks,
    },
    null,
    2
  );
}
