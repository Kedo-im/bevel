import type { BriefFact, TaskKind } from '../api/protocol';

/**
 * The short note Bevel writes between its steps: what it found, and what happens next. Built from
 * fixed sentences and the owner's own words, never written by a model, which invents.
 */
export function bevelNote(facts: BriefFact[], told: { question: string; text: string }[], task?: TaskKind, privateLeftOut = false): string {
  const next = task === 'write' ? 'write it' : task === 'code' ? 'write the code' : task === 'plan' ? 'put the plan together' : 'work it through';
  const notes = [...new Set(facts.flatMap((f) => (f.from === 'library' && f.title ? [f.title] : [])))];
  const first = facts.find((f) => f.from === 'library')?.text.split('\n')[0].replace(/^[^:]{1,40}:\s*/, '').split(/(?<=[.!?])\s/)[0];
  const parts: string[] = [];
  if (first && first.length <= 200) parts.push(`From your notes: “${first.replace(/[.!?]$/, '')}.”`);
  if (notes.length) parts.push(`I’m using ${notes.length === 1 ? 'your note' : 'your notes'} ${notes.length > 3 ? `${notes.slice(0, 3).map((n) => `“${n}”`).join(', ')} and ${notes.length - 3} more` : list(notes.map((n) => `“${n}”`))}${told.length ? ', and what you told me' : ''}.`);
  else if (told.length) parts.push('I’m using what you told me.');
  else parts.push('Your library doesn’t say much about this, so I’ll note any assumptions.');
  if (privateLeftOut) parts.push('I left your private notes out.');
  parts.push(`Now I’m asking Advanced AI to ${next}, with your names kept private.`);
  return parts.join(' ');
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
