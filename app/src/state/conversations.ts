import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { BevelClient } from '../api/client';
import type { ConversationSummary, HiddenName, HistoryTurn, Source, TaskKind } from '../api/protocol';

/**
 * Conversations live on the phone, not on the Bevel (docs/LIBRARY.md). Each one is a
 * JSON file in the app's documents folder, plus a small index for the lists. On a web
 * preview they go in localStorage. Nothing here leaves the phone unless the owner adds
 * something to the library.
 */

export interface LocalMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources: Source[];
  createdAt: string;
  stopped: boolean;
  error: string | null;
  /** The library source this answer was saved as ("Add to library"). */
  savedSourceId?: string;
  /** What the owner thought of it. Stays on this phone. */
  feedback?: Feedback;
  /** Set when the answer came from outside the Bevel ("Look further"). */
  web?: WebOrigin;
  /** Something made (an email, a plan, code), not an answer. */
  task?: TaskKind;
}

export interface WebOrigin {
  service: string;
  query: string;
  /** The service's id, once it has answered or said it can't: the next look picks another. */
  tried?: string[];
  /** Nothing connected could answer: offer to connect a service. */
  connect?: boolean;
  /** Estimated dollars, when it cost something. */
  cost?: number;
  /** Said earlier in this chat: what the answer is about. */
  lead?: string;
  /** What was shared with it, exactly. */
  context?: string[];
  /** Names hidden from it, and its answer before they were put back. Kept on this phone. */
  names?: HiddenName[];
  raw?: string;
  /** What Bevel did to get there, in turns: steps, a note from Bevel, more steps. */
  phases?: Phase[];
  /** Bevel's note between the first steps and the second. */
  note?: string;
  /** The turn in order, with any notes the owner sent while Bevel worked. */
  timeline?: TimelineItem[];
  /** Older answers: what Bevel did, in one list. */
  steps?: string[];
  /** An AI service wrote it, so a change to it can go there. */
  ai?: boolean;
  /** The draft before it was sent along. */
  draft?: boolean;
}

/** A turn in order: lines of steps, the owner's notes sent while Bevel worked, and Bevel's own notes. */
export type TimelineItem = { kind: 'steps'; phase: Phase } | { kind: 'you'; text: string } | { kind: 'bevel'; text: string };

/** One line of steps in a turn. */
export interface Phase {
  /** The line once it's done. */
  title: string;
  steps: string[];
  /** For Advanced AI: exactly what went, and the names hidden. */
  shared?: string[];
  hidden?: HiddenName[];
}

export type Feedback = 'up' | 'wrong' | 'incomplete' | 'outdated';

export interface LocalConversation {
  id: string;
  /** The Bevel it was asked on: sources and citations refer to that Bevel's library. */
  deviceId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: LocalMessage[];
  /** The library source the whole conversation was saved as. */
  savedSourceId?: string;
}

/** A chat can be deleted only while none of it is in the library, so what was kept can't lose where it came from. */
export const canDelete = (c: { inLibrary?: LibraryStatus }): boolean => (c.inLibrary ?? 'none') === 'none';

/** How much of a conversation is in the library: none of it, some answers, or all of it. */
export type LibraryStatus = 'none' | 'some' | 'all';

/** A conversation in the lists (History, Recent). */
export interface LocalSummary extends ConversationSummary {
  inLibrary: LibraryStatus;
}

interface IndexEntry extends LocalSummary {
  deviceId: string;
}

/** Answered questions in a conversation, and how many of them are in the library. */
export function libraryStatus(c: Pick<LocalConversation, 'messages' | 'savedSourceId'>): { answered: number; saved: number; status: LibraryStatus } {
  const answers = c.messages.filter((m) => m.role === 'assistant' && m.text.trim() && !m.error);
  const saved = c.savedSourceId ? answers.length : answers.filter((m) => m.savedSourceId).length;
  const status: LibraryStatus = !answers.length || !saved ? 'none' : saved === answers.length ? 'all' : 'some';
  return { answered: answers.length, saved, status };
}

const WEB_PREFIX = 'bevel.conversation.';
const WEB_INDEX = 'bevel.conversations.index';

const dir = () => {
  const d = new Directory(Paths.document, 'conversations');
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
};
const fileFor = (id: string) => new File(dir(), `${id.replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
const indexFile = () => new File(dir(), 'index.json');

async function readJson<T>(f: File): Promise<T | null> {
  if (!f.exists) return null;
  try {
    return JSON.parse(await f.text()) as T;
  } catch {
    return null;
  }
}

async function writeJson(f: File, value: unknown): Promise<void> {
  if (!f.exists) f.create({ intermediates: true });
  await f.write(JSON.stringify(value));
}

async function loadIndex(): Promise<IndexEntry[]> {
  if (Platform.OS === 'web') return JSON.parse(globalThis.localStorage?.getItem(WEB_INDEX) ?? '[]') as IndexEntry[];
  return (await readJson<IndexEntry[]>(indexFile())) ?? [];
}

async function saveIndex(entries: IndexEntry[]): Promise<void> {
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(WEB_INDEX, JSON.stringify(entries));
  else await writeJson(indexFile(), entries);
}

// Screens showing lists listen for changes (a chat saved, a conversation moved from the Bevel).
const listeners = new Set<() => void>();
export function onConversationsChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
const changed = () => listeners.forEach((cb) => cb());

// Writes run one at a time, so the index never loses an update.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};

/** This Bevel's conversations, newest first. */
export async function listConversations(deviceId: string): Promise<LocalSummary[]> {
  const entries = await loadIndex();
  return entries
    .filter((e) => e.deviceId === deviceId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map(({ deviceId: _d, ...summary }) => ({ ...summary, inLibrary: summary.inLibrary ?? 'none' }));
}

export async function getConversation(id: string): Promise<LocalConversation | null> {
  if (Platform.OS === 'web') {
    const raw = globalThis.localStorage?.getItem(WEB_PREFIX + id);
    return raw ? (JSON.parse(raw) as LocalConversation) : null;
  }
  return readJson<LocalConversation>(fileFor(id));
}

export function saveConversation(c: LocalConversation): Promise<void> {
  return serial(async () => {
    if (Platform.OS === 'web') globalThis.localStorage?.setItem(WEB_PREFIX + c.id, JSON.stringify(c));
    else await writeJson(fileFor(c.id), c);
    const entries = (await loadIndex()).filter((e) => e.id !== c.id);
    entries.push({
      id: c.id,
      deviceId: c.deviceId,
      title: c.title,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      messageCount: c.messages.length,
      inLibrary: libraryStatus(c).status,
    });
    await saveIndex(entries);
    changed();
  });
}

export function deleteConversation(id: string): Promise<void> {
  return serial(async () => {
    if (Platform.OS === 'web') globalThis.localStorage?.removeItem(WEB_PREFIX + id);
    else {
      const f = fileFor(id);
      if (f.exists) f.delete();
    }
    await saveIndex((await loadIndex()).filter((e) => e.id !== id));
    changed();
  });
}

/** A new id for a conversation kept on this phone. */
export function newConversationId(): string {
  return `lc_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** The recent turns sent with a question so the Bevel can follow the conversation. */
export function historyFor(messages: LocalMessage[], maxTurns = 8): HistoryTurn[] {
  const turns: HistoryTurn[] = [];
  for (const m of messages) {
    if (!m.text.trim() || m.error) continue;
    const text = m.web ? `(From the web) ${m.text}` : m.text;
    const last = turns[turns.length - 1];
    // A web answer follows the Bevel's own: chat models expect the speakers to alternate.
    if (last && last.role === 'assistant' && m.role === 'assistant') last.text += `\n\n${text}`;
    else turns.push({ role: m.role, text });
  }
  return turns.slice(-maxTurns);
}

/**
 * Older versions kept conversations on the Bevel. This copies each one to the phone, then
 * deletes it from the Bevel, so conversations end up only here. Safe to run again: a
 * conversation is deleted from the Bevel only after it's saved on the phone.
 */
export async function moveConversationsFromDevice(client: BevelClient, deviceId: string): Promise<number> {
  const list = await client.conversations();
  let moved = 0;
  for (const summary of list) {
    const c = await client.conversation(summary.id);
    await saveConversation({
      id: c.id,
      deviceId,
      title: c.title,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      messages: c.messages.map((m) => ({ id: m.id, role: m.role, text: m.text, sources: m.sources, createdAt: m.createdAt, stopped: m.stopped, error: m.error })),
    });
    await client.deleteConversation(c.id);
    moved++;
  }
  return moved;
}
