import type { DataCategory } from '../../../shared/protocol.ts';
import type { SourceDoc } from './reader.ts';
import { fnv1a } from './text.ts';

export interface Chunk {
  id: string;
  file: string;
  title: string;
  heading: string | null;
  text: string;
  /** The source's My Data category, on excerpts found by a search. */
  category?: DataCategory;
}

const MAX_CHARS = 900;

/** Splits a document into excerpts of up to ~900 characters, keeping the nearest heading. */
export function chunkDoc(doc: SourceDoc, maxChars = MAX_CHARS): Chunk[] {
  const pieces = doc.kind === 'table' ? chunkTable(doc, maxChars) : chunkProse(doc.text, maxChars);
  const base = fnv1a(doc.file).toString(36);
  return pieces.map((p, i) => ({ id: `${base}-${i}`, file: doc.file, title: doc.title, heading: p.heading, text: p.text }));
}

interface Piece {
  heading: string | null;
  text: string;
}

function chunkProse(text: string, maxChars: number): Piece[] {
  const sections: Piece[] = [];
  let heading: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    const body = buf.join('\n').trim();
    if (body) sections.push({ heading, text: body });
    buf = [];
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h) {
      flush();
      // A document's own title (h1) isn't a useful heading for excerpts.
      heading = h[1].length === 1 ? null : h[2].trim();
      continue;
    }
    buf.push(line);
  }
  flush();

  const out: Piece[] = [];
  for (const s of sections) {
    let cur = '';
    for (const para of splitParagraphs(s.text, maxChars)) {
      if (cur && cur.length + para.length + 2 > maxChars) {
        out.push({ heading: s.heading, text: cur });
        cur = '';
      }
      cur = cur ? `${cur}\n\n${para}` : para;
    }
    if (cur) out.push({ heading: s.heading, text: cur });
  }
  return out;
}

function splitParagraphs(text: string, maxChars: number): string[] {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const p of paras) {
    if (p.length <= maxChars) {
      out.push(p);
      continue;
    }
    let cur = '';
    for (const sentence of p.match(/[^.!?\n]+(?:[.!?]+|\n|$)/g) ?? [p]) {
      if (cur && cur.length + sentence.length > maxChars) {
        out.push(cur.trim());
        cur = '';
      }
      if (sentence.length <= maxChars) {
        cur += sentence;
        continue;
      }
      // A run with no sentence breaks (common in text taken from PDFs): split it at
      // spaces instead of losing everything after the first maxChars characters.
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      for (const piece of hardSplit(sentence, maxChars)) {
        if (cur) out.push(cur.trim());
        cur = piece;
      }
    }
    if (cur.trim()) out.push(cur.trim());
  }
  return out;
}

function hardSplit(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    const cut = rest.lastIndexOf(' ', maxChars);
    const at = cut > maxChars / 2 ? cut : maxChars;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

function chunkTable(doc: SourceDoc, maxChars: number): Piece[] {
  const rows = doc.rows ?? doc.text.split('\n');
  const out: Piece[] = [];
  let cur: string[] = [];
  let len = 0;
  for (const r of rows) {
    if (cur.length && len + r.length + 1 > maxChars) {
      out.push({ heading: null, text: cur.join('\n') });
      cur = [];
      len = 0;
    }
    cur.push(r);
    len += r.length + 1;
  }
  if (cur.length) out.push({ heading: null, text: cur.join('\n') });
  return out;
}
