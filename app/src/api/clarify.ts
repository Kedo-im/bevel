import type { ClarifyQuestion } from './protocol.ts';

export interface ClarifyAnswer {
  kind: ClarifyQuestion['kind'];
  text: string;
}

const NEAR_ME = /\b(near|around|close to) (me|us|here|my (home|house|office))\b|\bnear ?by\b|\bin my (area|city|state|town|country)\b/i;

/** The owner's answers, put into the question: "best lawyer?" → "best lawyer in China (patent filing)?" */
export function refine(question: string, answers: ClarifyAnswer[]): string {
  const clean = (s: string) => s.trim().replace(/[?.!]+$/, '').replace(/[()]/g, '').slice(0, 120).trim();
  const q = question.trim();
  const end = q.match(/[?.!]+$/)?.[0] ?? '';
  let body = q.slice(0, q.length - end.length).trim();
  const place = clean(answers.find((a) => a.kind === 'place')?.text ?? '');
  if (place) {
    body = body.replace(NEAR_ME, '').replace(/\s+/g, ' ').trim();
    body += /^(in|near|around|anywhere|worldwide|online|remote)\b/i.test(place) ? ` ${place}` : ` in ${place}`;
  }
  const rest = answers.filter((a) => a.kind === 'purpose').map((a) => clean(a.text)).filter(Boolean);
  return `${body}${rest.length ? ` (${rest.join(', ')})` : ''}${end}`;
}
