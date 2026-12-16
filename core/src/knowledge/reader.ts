import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { titleFromFile } from './text.ts';

export type DocKind = 'markdown' | 'text' | 'table' | 'json' | 'pdf' | 'docx';

export interface SourceDoc {
  /** Path inside the pack, with forward slashes. */
  file: string;
  title: string;
  kind: DocKind;
  text: string;
  /** Tables keep their rows so chunks can repeat the column names. */
  rows?: string[];
}

export const SUPPORTED_EXTENSIONS = ['.md', '.markdown', '.txt', '.csv', '.json', '.pdf', '.docx'];
export const MANIFEST_FILE = 'bevel-pack.json';

/** Reads every supported document under `dir` (recursively). Unsupported files are listed in `skipped`. */
export async function readPackDocs(dir: string): Promise<{ docs: SourceDoc[]; skipped: string[] }> {
  const docs: SourceDoc[] = [];
  const skipped: string[] = [];
  for (const abs of walk(dir)) {
    const file = relative(dir, abs).split('\\').join('/');
    // The manifest and the signature describe the pack; they aren't documents.
    if (file === MANIFEST_FILE || file === 'bevel-pack.sig') continue;
    const ext = extname(file).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.includes(ext)) {
      skipped.push(file);
      continue;
    }
    try {
      const doc = await readDoc(abs, file, ext);
      if (doc && doc.text.trim()) docs.push(doc);
      else skipped.push(file);
    } catch (err) {
      skipped.push(`${file} (${(err as Error).message})`);
    }
  }
  docs.sort((a, b) => a.file.localeCompare(b.file));
  return { docs, skipped };
}

/** Reads one file saved on the device (an upload). `name` is the name shown as its origin. */
export async function readDocument(abs: string, name: string): Promise<SourceDoc | null> {
  const ext = extname(name).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.includes(ext)) return null;
  const doc = await readDoc(abs, name, ext);
  return doc && doc.text.trim() ? doc : null;
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.') || name === 'node_modules') continue;
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) yield* walk(abs);
    else yield abs;
  }
}

async function readDoc(abs: string, file: string, ext: string): Promise<SourceDoc | null> {
  const fallbackTitle = titleFromFile(file);
  switch (ext) {
    case '.md':
    case '.markdown': {
      const text = readFileSync(abs, 'utf8');
      const h1 = text.match(/^#\s+(.+)$/m);
      return { file, kind: 'markdown', title: h1 ? h1[1].trim() : fallbackTitle, text };
    }
    case '.txt':
      return { file, kind: 'text', title: fallbackTitle, text: readFileSync(abs, 'utf8') };
    case '.csv': {
      const rows = parseCsv(readFileSync(abs, 'utf8')).filter((r) => r.some((c) => c.trim()));
      if (rows.length < 2) return null;
      const [header, ...body] = rows;
      const lines = body.map((r) =>
        header
          .map((h, i) => (r[i] ?? '').trim() ? `${h.trim()}: ${(r[i] ?? '').trim()}` : '')
          .filter(Boolean)
          .join('; '),
      );
      return { file, kind: 'table', title: fallbackTitle, text: lines.join('\n'), rows: lines };
    }
    case '.json': {
      const data = JSON.parse(readFileSync(abs, 'utf8')) as unknown;
      return { file, kind: 'json', title: fallbackTitle, text: flattenJson(data).join('\n') };
    }
    case '.pdf': {
      const { extractText, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(readFileSync(abs)));
      const { text } = await extractText(pdf, { mergePages: true });
      return { file, kind: 'pdf', title: fallbackTitle, text: String(text) };
    }
    case '.docx': {
      const mammoth = (await import('mammoth')).default;
      const { value } = await mammoth.extractRawText({ buffer: readFileSync(abs) });
      return { file, kind: 'docx', title: fallbackTitle, text: value };
    }
    default:
      return null;
  }
}

/** RFC 4180-style CSV: quoted fields, escaped quotes, commas and newlines inside quotes. */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const text = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function flattenJson(value: unknown, path = ''): string[] {
  if (value === null || typeof value !== 'object') return [`${path || 'value'}: ${String(value)}`];
  if (Array.isArray(value)) return value.flatMap((v, i) => flattenJson(v, `${path}[${i}]`));
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => flattenJson(v, path ? `${path}.${k}` : k));
}
