// Document parsing for RAG (course spec 3.2): the text of a PDF, Word file, web page or plain text,
// page by page. Photos have no text layer; their text comes from Claude's reading instead (see index.ts).
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';

export type Page = { page: number; text: string };

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const HTML = 'text/html';

/** File types whose words can be read without a model. */
export const hasTextLayer = (contentType: string) => ['application/pdf', 'text/plain', DOCX, HTML].includes(contentType);

export async function parsePages(contentType: string, data: Buffer): Promise<Page[]> {
  switch (contentType) {
    case 'application/pdf': {
      const pdf = await getDocumentProxy(new Uint8Array(data));
      const { text } = await extractText(pdf, { mergePages: false });
      return text.map((t, i) => ({ page: i + 1, text: tidy(t) })).filter((p) => p.text);
    }
    case DOCX:
      return [{ page: 1, text: tidy((await mammoth.extractRawText({ buffer: data })).value) }];
    case HTML:
      return [{ page: 1, text: tidy(htmlToText(data.toString('utf8'))) }];
    case 'text/plain':
      return [{ page: 1, text: tidy(data.toString('utf8')) }];
    default:
      return [];
  }
}

/** Headings, paragraphs and list items become their own lines; scripts, styles and tags go. */
export function htmlToText(html: string) {
  return html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|table|ul|ol|header|footer)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function tidy(text: string) {
  return text.replace(/\r/g, '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
