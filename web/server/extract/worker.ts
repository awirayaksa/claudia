/**
 * Extraction worker (one per thread in the pool). Receives a task, parses,
 * returns plain data. Runs with a heap limit; the pool kills it on timeout.
 */
import { parseDocx, parseHtml, parsePdf, parsePptx, parseXlsx, renderDot, renderPdfPages, svgToPng } from './parsers';
import { markdownToPdfInProcess, type PdfOptions } from '../../../electron/services/builtin-mcp/pdf-render';

export type ExtractTask =
  | { op: 'pdf' | 'docx' | 'xlsx' | 'pptx'; data: Uint8Array }
  | { op: 'html'; html: string; url?: string }
  | { op: 'dot'; source: string; engine: string }
  | { op: 'png'; svg: string; scale: number }
  | { op: 'mdpdf'; markdown: string; options: PdfOptions; images: Record<string, string> }
  | { op: 'pdfpages'; data: Uint8Array; maxPages: number; maxWidth: number }
  /** Test hook: spin forever (timeout tests). */
  | { op: 'spin' };

function toBuffer(data: Uint8Array): Buffer {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
}

export default async function run(task: ExtractTask): Promise<unknown> {
  switch (task.op) {
    case 'pdf':
      return parsePdf(toBuffer(task.data));
    case 'docx':
      return parseDocx(toBuffer(task.data));
    case 'xlsx':
      return parseXlsx(toBuffer(task.data));
    case 'pptx':
      return parsePptx(toBuffer(task.data));
    case 'html':
      return parseHtml(task.html, task.url);
    case 'dot':
      return renderDot(task.source, task.engine);
    case 'png':
      return svgToPng(task.svg, task.scale);
    case 'pdfpages':
      return renderPdfPages(toBuffer(task.data), task.maxPages, task.maxWidth);
    case 'mdpdf':
      return new Uint8Array(await markdownToPdfInProcess(task.markdown, task.options, task.images));
    case 'spin':
      for (;;) {
        /* deliberately never returns */
      }
  }
}
