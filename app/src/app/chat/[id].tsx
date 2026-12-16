import * as Clipboard from 'expo-clipboard';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, KeyboardAvoidingView, Linking, Pressable, ScrollView, Share, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { AskHandle } from '../../api/client';
import { BevelError } from '../../api/link';
import { OWNER_NOTE } from '../../api/protocol';
import type { HistoryTurn, LookupBrief, Source, TaskKind } from '../../api/protocol';
import { type Phase, deleteConversation, getConversation, historyFor, libraryStatus, newConversationId, saveConversation, type Feedback, type LocalMessage, type WebOrigin } from '../../state/conversations';
import { useDevice } from '../../state/device';
import { aiAuto, setAiAuto } from '../../state/storage';
import { noteFromAnswer } from '../../state/draft';
import { AnswerText, citedNumbers, plainText } from '../../ui/AnswerText';
import { BevelMark } from '../../ui/Brand';
import { Composer } from '../../ui/Composer';
import { confirm } from '../../ui/confirm';
import { plural, shortTitle } from '../../ui/format';
import { BackIcon, CloseIcon, GlobeIcon, LibraryIcon, NewChatIcon, ThumbIcon } from '../../ui/Icons';
import { dismissOnScroll, keyboardBehavior, useKeyboardVisible } from '../../ui/keyboard';
import { Button, IconButton, Notice } from '../../ui/kit';
import { refine, type ClarifyAnswer } from '../../api/clarify';
import { WebSources } from '../../ui/WebSources';
import { LookLine, type Look } from '../../ui/LookLine';
import { StepLine, Timeline } from '../../ui/Steps';
import { bevelNote } from '../../state/progress';
import { SelectText } from '../../ui/SelectText';
import { Sheet, type SheetOption } from '../../ui/Sheet';
import { fonts, makeStyles, radius, useColors, useType } from '../../ui/theme';

interface UiMessage {
  key: string;
  role: 'user' | 'assistant';
  text: string;
  sources: Source[];
  streaming: boolean;
  stopped: boolean;
  error: string | null;
  /** For "Try again" on a failed answer, and the title of a note saved from it. */
  question?: string;
  createdAt: string;
  /** Set once the answer is in the library. */
  savedSourceId?: string;
  feedback?: Feedback;
  web?: WebOrigin;
  task?: TaskKind;
}

/** The question an answer belongs to: the nearest one before it (a web answer follows the Bevel's own). */
const questionBefore = (all: { role: string; text: string }[], i: number): string | undefined => {
  for (let j = i - 1; j >= 0; j--) if (all[j].role === 'user') return all[j].text;
  return undefined;
};

/** "It isn't in your library": the moment to offer looking further. */
const notInLibrary = (text: string) => /\b(isn['’]t|not|don['’]t have)\b[^.]{0,60}\b(library|knowledge pack)\b/i.test(text) || /^[^.]{0,60}\b(don['’]t|do not) have (any |enough |your )?(information|details|notes)\b/i.test(text) || /^[^.]{0,60}\b(doesn['’]t|does not|don['’]t|do not) (contain|cover|include|have)\b[^.]{0,60}\b(library|information)\b/i.test(text);

const fromLocal = (m: LocalMessage, i: number, all: LocalMessage[]): UiMessage => ({
  key: m.id,
  role: m.role,
  text: m.text,
  sources: m.sources,
  streaming: false,
  stopped: m.stopped,
  error: m.error,
  createdAt: m.createdAt,
  question: m.role === 'assistant' ? questionBefore(all, i) : undefined,
  savedSourceId: m.savedSourceId,
  feedback: m.feedback,
  web: m.web,
  task: m.task,
});

const toLocal = (m: UiMessage): LocalMessage => ({
  id: m.key,
  role: m.role,
  text: m.text,
  sources: m.sources,
  createdAt: m.createdAt,
  stopped: m.stopped,
  error: m.error,
  ...(m.savedSourceId ? { savedSourceId: m.savedSourceId } : {}),
  ...(m.feedback ? { feedback: m.feedback } : {}),
  ...(m.web ? { web: m.web } : {}),
  ...(m.task ? { task: m.task } : {}),
});

/** A question and its answer. Selection works on pairs, keyed by the answer. */
interface Pair {
  key: string;
  question: UiMessage | null;
  answer: UiMessage;
}

function pairsOf(messages: UiMessage[]): Pair[] {
  const out: Pair[] = [];
  messages.forEach((m, i) => {
    if (m.role !== 'assistant') return;
    const prev = messages[i - 1];
    out.push({ key: m.key, question: prev?.role === 'user' ? prev : null, answer: m });
  });
  return out;
}

/** The pair a message belongs to: an answer is its own pair; a question belongs to the answer after it. */
function pairKeyOf(messages: UiMessage[], key: string): string | null {
  const i = messages.findIndex((m) => m.key === key);
  if (i < 0) return null;
  if (messages[i].role === 'assistant') return messages[i].key;
  const next = messages[i + 1];
  return next?.role === 'assistant' ? next.key : null;
}

const savable = (m: UiMessage) => !m.streaming && !m.error && !!m.text.trim();

let localKey = 0;

/** One conversation. /chat/new?q=… starts a new one with that question. */
export default function Chat() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const params = useLocalSearchParams<{ id: string; q?: string }>();
  const { ready, saved, client, info, setStatus } = useDevice();
  const insets = useSafeAreaInsets();
  const isNew = !params.id || params.id === 'new';
  // Conversations are kept on this phone; the id is made here.
  const [conversationId] = useState(() => (isNew ? newConversationId() : params.id));
  const createdAt = useRef(new Date().toISOString());
  const dirty = useRef(false);
  // The library source the whole chat was saved as, and what's being drafted right now.
  const [chatSavedId, setChatSavedId] = useState<string | undefined>(undefined);
  // Saving to the library: progress while it runs, then a short banner with Undo.
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => void; action?: { label: string; run: () => void }; error?: boolean } | null>(null);
  // Feedback and "Look further" under an answer: the newest one's row shows; tapping an older answer shows its row.
  const [active, setActive] = useState<string | null>(null);
  const [rating, setRating] = useState<UiMessage | null>(null);
  const [fixing, setFixing] = useState<UiMessage | null>(null);
  const [look, setLook] = useState<Look | null>(null);
  const looking = look !== null;
  // Raised when a look is cancelled or the chat closes, so nothing is sent after that.
  const lookRun = useRef(0);
  // The look as it is now, for work that started before a note came in.
  const lookNow = useRef<Look | null>(null);
  lookNow.current = look;
  // Questions the owner answered or skipped a "Where?" for: asked once, never again.
  const clarified = useRef(new Set<string>());
  // What a question asks to make, as the Bevel saw it.
  const tasks = useRef(new Map<string, TaskKind>());
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Long-press: the message whose menu is open, the text being selected, and the question being edited.
  const [held, setHeld] = useState<UiMessage | null>(null);
  // Kept apart from `held`, so the menu isn't emptied while it slides away.
  const [heldOpen, setHeldOpen] = useState(false);
  const [selectText, setSelectText] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [focusOn, setFocusOn] = useState(0);
  // Something typed while Bevel works: folded in while it can be, otherwise sent when it's done.
  const [queued, setQueued] = useState<string | null>(null);
  const notesFor = useRef(new Map<string, string[]>());
  // The chat as it was before an edited question was sent, until that question is on its way.
  const beforeEdit = useRef<{ key: string; title: string; messages: UiMessage[] } | null>(null);
  // Long-press selection: answer keys of the selected pairs.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selecting = selected.size > 0;
  const [title, setTitle] = useState(params.q ? shortTitle(params.q) : '');
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [loading, setLoading] = useState(!isNew);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const handle = useRef<AskHandle | null>(null);
  const sentInitial = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  // Follow the answer as it streams only while the reader is at the bottom, so they can scroll up.
  const atBottom = useRef(true);
  const keyboardUp = useKeyboardVisible(() => {
    if (atBottom.current) setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  });

  useEffect(() => {
    if (isNew) return;
    let live = true;
    getConversation(conversationId)
      .then((c) => {
        if (!live) return;
        if (!c) {
          setLoadError('That conversation isn’t on this phone.');
          return;
        }
        createdAt.current = c.createdAt;
        setTitle(c.title);
        setChatSavedId(c.savedSourceId);
        setMessages(c.messages.map(fromLocal));
      })
      .catch((err: Error) => live && setLoadError(err.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // Load once per screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save to the phone once an answer has finished (or failed, or was stopped).
  useEffect(() => {
    if (!dirty.current || !saved || !messages.length || messages.some((m) => m.streaming)) return;
    dirty.current = false;
    const firstQuestion = messages.find((m) => m.role === 'user')?.text ?? '';
    void saveConversation({
      id: conversationId,
      deviceId: saved.id,
      title: title || shortTitle(firstQuestion),
      createdAt: createdAt.current,
      updatedAt: new Date().toISOString(),
      messages: messages.map(toLocal),
      ...(chatSavedId ? { savedSourceId: chatSavedId } : {}),
    });
  }, [messages, saved, conversationId, title, chatSavedId]);

  // Notes deleted from the library since: those answers can be added again.
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current || loading || !client) return;
    const ids = [chatSavedId, ...messages.map((m) => m.savedSourceId)].filter((x): x is string => !!x);
    checked.current = true;
    if (!ids.length) return;
    client
      .library()
      .then((list) => {
        const present = new Set(list.sources.map((x) => x.id));
        if (ids.every((id) => present.has(id))) return;
        dirty.current = true;
        if (chatSavedId && !present.has(chatSavedId)) setChatSavedId(undefined);
        setMessages((all) => all.map((m) => (m.savedSourceId && !present.has(m.savedSourceId) ? { ...m, savedSourceId: undefined } : m)));
      })
      .catch(() => {});
  }, [loading, client, messages, chatSavedId]);

  // Android's back gesture leaves selection before it leaves the chat.
  useEffect(() => {
    if (!selecting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelected(new Set());
      return true;
    });
    return () => sub.remove();
  }, [selecting]);

  useEffect(
    () => () => {
      handle.current?.cancel();
      lookRun.current++;
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  /** The chat above an answer, for the Bevel alone: to see what a question refers to. */
  const chatBefore = (key: string, turns = 6, drafts = true) => {
    const at = messages.findIndex((m) => m.key === key);
    // Without the question itself, which may have been narrowed since.
    return historyFor((at < 0 ? messages : messages.slice(0, at)).filter((m) => m.key !== `${key}_q` && (drafts || m.role === 'user' || !m.task)).map(toLocal), turns);
  };

  /** What was asked before in this chat, so a place named there isn't asked for again. */
  const earlierThan = (upTo: UiMessage[]) =>
    upTo
      .filter((m) => m.role === 'user')
      .slice(-3)
      .map((m) => m.text)
      .join('\n');

  /** Sends a question, after asking what it's missing, if anything. */
  const send = async (override?: string) => {
    const text = (override ?? input).trim();
    // Writing in the message field answers the question on screen.
    if (look?.stage === 'ask' && text) {
      setInput('');
      const q = look.ask?.[look.answers?.length ?? 0];
      if (q && q.kind !== 'how') giveAnswers([...(look.answers ?? []), { kind: q.kind, text }]);
      return;
    }
    if (text && override === undefined && (busy || looking) && look?.stage !== 'confirm') {
      setInput('');
      if (look && look.stage !== 'running' && look.prefer === 'ai') {
        // Nothing has left yet: the note joins what Bevel looks up.
        notesFor.current.set(look.key, [...(notesFor.current.get(look.key) ?? []), text]);
        // The line it was on stops where the note came in, and a new one goes on after it.
        const sofar = look.steps?.length ? [{ kind: 'steps' as const, phase: { title: look.steps[look.steps.length - 1].replace(/…$/, ''), steps: look.steps } }] : [];
        const timeline = [...(look.timeline ?? []), ...sofar, { kind: 'you' as const, text }];
        const steps = ['Taking your note into account…', 'Reading your notes again…'];
        if (look.stage !== 'preparing') setLook({ ...look, told: [...(look.told ?? []), { question: OWNER_NOTE, text }], timeline, steps, since: Date.now() });
        else setLook({ ...look, timeline, steps, since: Date.now() });
        return;
      }
      setQueued(queued ? `${queued}\n${text}` : text);
      return;
    }
    if (!text || !client || busy || looking) return;
    if (override === undefined) setInput('');
    atBottom.current = true;
    // An edited question takes the place of the old one, and of everything after it.
    const from = editing && override === undefined ? messages.findIndex((m) => m.key === editing) : -1;
    const before = from < 0 ? messages : messages.slice(0, from);
    setEditing(null);
    if (from >= 0) {
      beforeEdit.current = { key: messages[from].key, title, messages };
      clarified.current.delete(text);
      setActive(null);
    }
    const newTitle = from === 0 ? shortTitle(text) : undefined;
    if (clarified.current.has(text)) return answer(text, before, newTitle);
    const at = new Date().toISOString();
    const key = `ms_${Date.now().toString(36)}_${localKey++}`;
    const run = ++lookRun.current;
    const l: Look = { key, question: text, stage: 'ask', query: '', plan: null, tried: [], answers: [], before: 'answer' };
    setMessages([
      ...before,
      { key: `${key}_q`, role: 'user', text, sources: [], streaming: false, stopped: false, error: null, createdAt: at },
      { key, role: 'assistant', text: '', sources: [], streaming: true, stopped: false, error: null, question: text, createdAt: at },
    ]);
    setLook({ ...l, stage: 'planning' });
    // A Bevel without this, or one that can't, just answers.
    const last = before[before.length - 1];
    const r = await client.clarify(text, earlierThan(before), phoneRegion(), false, last?.task).catch(() => null);
    if (run !== lookRun.current) return;
    const ask = r?.questions ?? [];
    if (r?.task) tasks.current.set(text, r.task);
    if (r?.revises && last?.web?.ai && draftOf(last)) {
      // A change to what an AI service wrote goes back there, after the owner sees what's sent.
      if (newTitle || !title) setTitle(newTitle ?? shortTitle(text));
      setMessages((all) => all.map((x) => (x.key === key ? { ...x, task: r.task, web: { service: 'Outside', query: '' } } : x)));
      void planLook({ ...l, prefer: 'ai', task: r.task, draft: draftOf(last), names: last.web.names, before: 'look', stage: 'planning' }, run);
      return;
    }
    const how = ask.find((q) => q.kind === 'how');
    if (how && ask.length === 1 && how.options.some((o) => o.id === 'ai' && !o.needsPlus) && (await aiAuto())) {
      if (run !== lookRun.current) return;
      if (newTitle || !title) setTitle(newTitle ?? shortTitle(text));
      setMessages((all) => all.map((x) => (x.key === key ? { ...x, task: r?.task, web: { service: 'Outside', query: '' } } : x)));
      void planLook({ ...l, prefer: 'ai', task: r?.task, before: 'look', stage: 'planning' }, run);
      return;
    }
    if (ask.length) {
      setLook({ ...l, ask });
      return;
    }
    setLook(null);
    answer(text, before, newTitle);
  };

  const answer = (text: string, before: UiMessage[], newTitle?: string) => {
    if (!client) return;
    beforeEdit.current = null;
    atBottom.current = true;
    if (newTitle || !title) setTitle(newTitle ?? shortTitle(text));
    const history = historyFor(before.map(toLocal));
    const userKey = `ms_${Date.now().toString(36)}_${localKey++}`;
    const replyKey = `ms_${Date.now().toString(36)}_${localKey++}`;
    const at = new Date().toISOString();
    dirty.current = true;
    setMessages([
      ...before,
      { key: userKey, role: 'user', text, sources: [], streaming: false, stopped: false, error: null, createdAt: at },
      { key: replyKey, role: 'assistant', text: '', sources: [], streaming: true, stopped: false, error: null, question: text, createdAt: at, task: tasks.current.get(text) },
    ]);
    const patch = (fn: (m: UiMessage) => UiMessage) => setMessages((all) => all.map((m) => (m.key === replyKey ? fn(m) : m)));
    setBusy(true);
    setStatus('thinking');
    const h = client.ask(
      text,
      undefined,
      {
        onSources: (sources) => patch((m) => ({ ...m, sources })),
        onToken: (t) => patch((m) => ({ ...m, text: m.text + t })),
        onDone: (e) => patch((m) => ({ ...m, streaming: false, stopped: e.stopped })),
        onError: (err) => patch((m) => ({ ...m, streaming: false, error: err.message })),
      },
      history,
    );
    handle.current = h;
    void h.finished.then(() => {
      if (handle.current === h) handle.current = null;
      setBusy(false);
      setStatus('idle');
    });
  };

  useEffect(() => {
    if (client && params.q && !sentInitial.current) {
      sentInitial.current = true;
      void send(params.q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;

  const intro = 'Ask about anything in your library, or have Bevel write, plan or code something.';
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const pairs = pairsOf(messages);
  const status = libraryStatus({ messages: messages.map(toLocal), savedSourceId: chatSavedId });
  const hasAnswer = status.answered > 0;
  const chosen = pairs.filter((p) => selected.has(p.key));
  const chosenSavable = chosen.filter((p) => savable(p.answer));
  const allChosenSaved = chosenSavable.length > 0 && chosenSavable.every((p) => p.answer.savedSourceId || chatSavedId);

  const showToast = (t: { text: string; undo?: () => void; action?: { label: string; run: () => void }; error?: boolean }) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(t);
    toastTimer.current = setTimeout(() => setToast(null), t.undo || t.action ? 6000 : 4000);
  };

  /** The note for one or more pairs: written by the Bevel, or the plain text if it can't. */
  const noteFor = async (list: Pair[]): Promise<{ title: string; text: string }> => {
    // A note from the web keeps its pages, so later answers can say where it came from.
    const links = [...new Map(list.flatMap((p) => (p.answer.web ? citedSources(p.answer) : [])).map((s) => [s.url, s])).values()].filter((s) => s.url);
    const withLinks = (n: { title: string; text: string }) => (links.length ? { title: n.title, text: `${n.text}\n\nFrom the web:\n${links.map((s) => `- ${s.title}: ${s.url}`).join('\n')}` } : n);
    const asked = list[0].question?.text ?? list[0].answer.question ?? title;
    const plain = () =>
      list.length === 1
        ? noteFromAnswer(asked, list[0].answer.text)
        : {
            title: title || 'From a chat',
            text: list.map((p) => `${p.question ? `Q: ${p.question.text}\n\n` : ''}A: ${noteFromAnswer('', p.answer.text).text}`).join('\n\n'),
          };
    if (!client) return withLinks(plain());
    try {
      // Something made is kept as it is; a summary would lose it.
      if (list.length === 1 && (list[0].answer.task || list[0].answer.text.includes('```'))) return withLinks(plain());
      if (list.length === 1) return withLinks(await client.draftNote(asked, list[0].answer.text));
      const turns: HistoryTurn[] = list.flatMap((p) => [
        ...(p.question ? [{ role: 'user' as const, text: p.question.text }] : []),
        { role: 'assistant' as const, text: p.answer.text },
      ]);
      return withLinks(await client.draftConversation(turns));
    } catch {
      return withLinks(plain());
    }
  };

  /**
   * Saves straight to the library, no editor: each pair as its own note. The owner can
   * open any note later from its "In library" mark to check or edit it, or Undo now.
   */
  const addPairs = async (list: Pair[]) => {
    if (!client || !list.length || adding) return;
    const added: { key: string; id: string }[] = [];
    setAdding({ done: 0, total: list.length });
    try {
      for (const p of list) {
        const note = await noteFor([p]);
        const res = await client.addNote({ title: note.title, text: note.text, kind: 'chat' });
        added.push({ key: p.key, id: res.source.id });
        dirty.current = true;
        setMessages((all) => all.map((m) => (m.key === p.key ? { ...m, savedSourceId: res.source.id } : m)));
        setAdding({ done: added.length, total: list.length });
      }
    } catch (err) {
      showToast({ text: err instanceof Error ? err.message : 'Couldn’t add to your library.', error: true });
    } finally {
      setAdding(null);
    }
    if (!added.length) return;
    showToast({
      text: added.length === 1 ? 'Added to your library' : `Added ${added.length} to your library`,
      undo: () => void undoAdd(added),
    });
  };

  const undoAdd = async (added: { key: string; id: string }[]) => {
    setToast(null);
    const keys = new Set(added.map((a) => a.key));
    dirty.current = true;
    setMessages((all) => all.map((m) => (keys.has(m.key) ? { ...m, savedSourceId: undefined } : m)));
    for (const a of added) await client?.removeSource(a.id).catch(() => {});
  };

  const addSelected = () => {
    const list = chosenSavable.filter((p) => !p.answer.savedSourceId);
    setSelected(new Set());
    void addPairs(list);
  };

  const deletePairs = async (list: Pair[]) => {
    const n = list.length;
    const what = n === 1 && !list[0].question ? 'this answer' : `${plural(n, 'question')} and ${n === 1 ? 'its answer' : 'their answers'}`;
    if (!(await confirm(`Delete ${what}?`, 'They’re deleted from this chat on your phone. Anything already in your library stays there.', 'Delete'))) return;
    const gone = new Set(list.flatMap((p) => [p.key, ...(p.question ? [p.question.key] : [])]));
    const rest = messages.filter((m) => !gone.has(m.key));
    if (editing && gone.has(editing)) stopEdit();
    setSelected(new Set());
    if (!rest.length) {
      dirty.current = false;
      await deleteConversation(conversationId);
      back();
      return;
    }
    dirty.current = true;
    setMessages(rest);
  };

  /** The whole chat as one combined note, saved straight away. */
  const saveChat = async () => {
    if (chatSavedId) {
      router.push({ pathname: '/library/[id]', params: { id: chatSavedId } });
      return;
    }
    const list = pairs.filter((p) => savable(p.answer));
    if (!client || !list.length || adding) return;
    setAdding({ done: 0, total: 1 });
    try {
      const note = await noteFor(list);
      const res = await client.addNote({ title: note.title, text: note.text, kind: 'chat' });
      dirty.current = true;
      setChatSavedId(res.source.id);
      showToast({
        text: 'This chat is in your library',
        undo: () => {
          setToast(null);
          dirty.current = true;
          setChatSavedId(undefined);
          void client.removeSource(res.source.id).catch(() => {});
        },
      });
    } catch (err) {
      showToast({ text: err instanceof Error ? err.message : 'Couldn’t add to your library.', error: true });
    } finally {
      setAdding(null);
    }
  };

  const setFeedback = (m: UiMessage, feedback: Feedback | undefined) => {
    dirty.current = true;
    setMessages((all) => all.map((x) => (x.key === m.key ? { ...x, feedback } : x)));
  };

  const thumbUp = (m: UiMessage) => {
    const on = m.feedback === 'up';
    setFeedback(m, on ? undefined : 'up');
    const pair = pairs.find((p) => p.key === m.key);
    if (!on && pair && !m.savedSourceId && !chatSavedId) showToast({ text: 'Marked as good', action: { label: 'Add to library', run: () => void addPairs([pair]) } });
  };

  const thumbDown = (m: UiMessage) => {
    if (m.feedback && m.feedback !== 'up') setFeedback(m, undefined);
    else if (m.task) setFeedback(m, 'incomplete');
    else setRating(m);
  };

  /** One sheet closes before the next opens: two at once can leave the screen stuck. */
  const afterSheet = (fn: () => void) => setTimeout(fn, 350);

  /**
   * Looks outside for more, in place: the words show in the chat with a moment to cancel, and
   * words that look private wait for a tap. The result is its own answer, marked as from the web.
   */
  const lookFurther = async (m: UiMessage) => {
    if (!client || busy || looking) return;
    const at = messages.findIndex((x) => x.key === m.key);
    const questions = messages.slice(0, at).filter((x) => x.role === 'user');
    const question = m.question ?? title;
    const key = `ms_${Date.now().toString(36)}_${localKey++}`;
    const run = ++lookRun.current;
    if (m.task) return makeElsewhere(m, question, key, run);
    // What's been asked already for this question, so Bevel moves on to the next best.
    const tried = [...new Set(messages.filter((x) => x.question === question).flatMap((x) => x.web?.tried ?? []))];
    atBottom.current = true;
    // Trying again replaces the attempt that failed.
    setMessages((all) => [
      ...all.filter((x) => !(x.key === m.key && x.web && x.error)),
      { key, role: 'assistant', text: '', sources: [], streaming: true, stopped: false, error: null, createdAt: new Date().toISOString(), question, web: { service: 'Outside', query: '' } },
    ]);
    const l: Look = { key, question, stage: 'planning', query: '', plan: null, tried, before: 'look', previous: questions[questions.length - 2]?.text };
    setLook(l);
    if (!clarified.current.has(question)) {
      const ask = await client.clarify(question, earlierThan(messages.slice(0, at).filter((x) => x.text !== question)), phoneRegion(), true).then((r) => r.questions ?? [], () => []);
      if (run !== lookRun.current) return;
      if (ask.length) {
        setLook({ ...l, stage: 'ask', ask, answers: [] });
        return;
      }
    }
    await planLook(l, run, l.previous);
  };

  /** The same request, to Advanced AI instead. Tapping it is the choice, so there's no card for that. */
  const makeElsewhere = async (m: UiMessage, question: string, key: string, run: number) => {
    if (!client) return;
    const at = messages.findIndex((x) => x.key === m.key);
    // The draft it changes: the answer before this question.
    const asked = messages.findLastIndex((x, i) => i < at && x.role === 'user');
    const before = messages.slice(0, asked).findLast((x) => x.role === 'assistant' && x.task && savable(x));
    const failed = !!m.web && !!m.error;
    atBottom.current = true;
    setMessages((all) => [
      ...all.filter((x) => !(failed && x.key === m.key)),
      { key, role: 'assistant', text: '', sources: [], streaming: true, stopped: false, error: null, createdAt: new Date().toISOString(), question, task: m.task, web: { service: 'Outside', query: '' } },
    ]);
    const l: Look = { key, question, stage: 'planning', query: '', plan: null, tried: [], before: 'look', prefer: 'ai', task: m.task };
    setLook(l);
    const r = await client.clarify(question, undefined, undefined, true, before?.task).catch(() => null);
    if (run !== lookRun.current) return;
    if (r?.questions.find((q) => q.kind === 'how')?.options.some((o) => o.id === 'ai' && o.needsPlus)) {
      cancelWaiting(key);
      router.push({ pathname: '/plus', params: { for: 'ai' } });
      return;
    }
    await planLook({ ...l, draft: r?.revises && before ? draftOf(before) : undefined, names: before?.web?.names }, run);
  };

  const cancelWaiting = (key: string) => {
    lookRun.current++;
    setLook(null);
    setMessages((all) => all.filter((x) => x.key !== key));
  };

  /** Opens Bevel Plus, or goes on if the owner has it by now. The question waits in the chat. */
  const needsPlus = async (id: 'web' | 'ai') => {
    const p = await client?.plan().catch(() => null);
    if (p?.account?.plan === 'plus' && look?.ask) giveAnswers([...(look.answers ?? []), { kind: 'how', text: id }]);
    else router.push({ pathname: '/plus', params: { for: id } });
  };

  /** Each answer moves to the next question; after the last, on with the answer or the search. */
  const giveAnswers = (answers: (ClarifyAnswer | null)[]) => {
    if (!look?.ask) return;
    if (look.needs || look.asksPrivate) return answerNeeds(answers);
    if (answers.length < look.ask.length) {
      setLook({ ...look, answers });
      return;
    }
    const question = refine(look.question, answers.filter((a): a is ClarifyAnswer => !!a));
    clarified.current.add(question);
    clarified.current.add(look.question);
    const task = tasks.current.get(look.question);
    if (task) tasks.current.set(question, task);
    const how = answers.find((a) => a?.kind === 'how')?.text;
    // Alone, the question is about the kind of request, so the choice holds for the next ones too.
    if (how === 'ai' && (task || look.ask.length === 1)) void rememberAi();
    const prefer = how === 'web' || how === 'ai' ? how : undefined;
    if (look.before === 'answer') {
      if (!prefer) {
        setLook(null);
        const rest = messages.filter((x) => x.key !== look.key && x.key !== `${look.key}_q`);
        answer(question, rest, rest.length ? undefined : shortTitle(question));
        return;
      }
      // Straight outside, as chosen: the question, then an answer marked as from there.
      if (!title || messages[0]?.key === `${look.key}_q`) setTitle(shortTitle(question));
      setMessages((all) => all.map((x) => (x.key === `${look.key}_q` ? { ...x, text: question } : x.key === look.key ? { ...x, question, task, web: { service: 'Outside', query: '' } } : x)));
      void planLook({ ...look, question, prefer, task, before: 'look', stage: 'planning', ask: undefined }, lookRun.current);
      return;
    }
    atBottom.current = true;
    setMessages((all) => all.map((x) => (x.key === look.key ? { ...x, question } : x)));
    // A narrowed question is a new one: what was tried for the old one doesn't count.
    const tried = question === look.question ? look.tried : [];
    void planLook({ ...look, question, tried, prefer, stage: 'planning', ask: undefined }, lookRun.current, look.previous);
  };

  /**
   * Bevel gets ready to ask Advanced AI: it learns what's needed and looks it up in the library. It
   * asks the owner only for what it can't do without, or before using private notes. No step for the
   * rest: what it did shows as it goes, and stays with the answer (founder, 1 Dec 2026).
   */
  const prepare = async (given: Look, run: number) => {
    // Notes sent before this started, and the turn as shown, are carried in.
    const pending = (notesFor.current.get(given.key) ?? []).filter((n) => !given.told?.some((t) => t.question === OWNER_NOTE && t.text === n));
    const shown = lookNow.current?.key === given.key ? lookNow.current.timeline : undefined;
    const l: Look = { ...given, timeline: (shown?.length ?? 0) > (given.timeline?.length ?? 0) ? shown : given.timeline, told: [...(given.told ?? []), ...pending.map((text) => ({ question: OWNER_NOTE, text }))] };
    const to = l.plan?.destinations[0];
    if (!client || !to) return;
    if (l.draft) return sendLook({ ...l, steps: ['Working on your changes with Advanced AI…'], since: Date.now() }, run);
    setLook({ ...l, stage: 'preparing', steps: l.timeline?.length ? ['Taking your note into account…', 'Reading your notes again…'] : ['Working out what this needs…', 'Reading your notes…'], since: Date.now() });
    const brief = await client.lookupBrief({ question: l.query, destination: to.id, task: l.task, history: chatBefore(l.key, 20, false), needs: l.needs, answers: l.told }).catch(() => null);
    if (run !== lookRun.current) return;
    const fresh = (notesFor.current.get(l.key) ?? []).filter((n) => !l.told?.some((t) => t.question === OWNER_NOTE && t.text === n));
    if (fresh.length) {
      // A note came while Bevel was looking: look again with it. Nothing has been sent.
      return prepare({ ...l, timeline: lookNow.current?.timeline, needs: brief?.needs ?? l.needs, told: [...(l.told ?? []), ...fresh.map((text) => ({ question: OWNER_NOTE, text }))] }, run);
    }
    if (brief?.missing.length) {
      const ask = brief.missing.map((n) => ({ kind: 'need' as const, question: n.question, options: n.options.map((label) => ({ label })), hint: 'Something else' }));
      atBottom.current = true;
      setLook({ ...l, stage: 'ask', ask, answers: [], needs: brief.needs, steps: undefined });
      return;
    }
    const secret = brief?.facts.filter((f) => f.sensitive) ?? [];
    if (brief && secret.length) {
      const where = [...new Set(secret.map((f) => f.title ?? 'This chat'))].join(', ');
      atBottom.current = true;
      setLook({
        ...l,
        stage: 'ask',
        brief,
        asksPrivate: true,
        steps: undefined,
        answers: [],
        ask: [{ kind: 'need', question: 'Use your private notes for this?', options: [{ label: 'Use them this time', detail: where }, { label: 'Leave them out' }], hint: '' }],
      });
      return;
    }
    await shareBrief(l, brief, true, run);
  };

  /** Sends what Bevel found, with names hidden. First its steps and a short note, then the next line while Advanced AI works. */
  const shareBrief = async (l: Look, brief: LookupBrief | null, withPrivate: boolean, run: number) => {
    const facts = brief?.facts.filter((f) => withPrivate || !f.sensitive) ?? [];
    const notes = [...new Set(facts.flatMap((f) => (f.from === 'library' && f.title ? [f.title] : [])))];
    const leftOut = facts.length < (brief?.facts.length ?? 0);
    const again = !!l.timeline?.length;
    const first: Phase = {
      title: `${notes.length ? `Read ${plural(notes.length, 'note')} in your library` : 'Looked in your library'}${again ? ', with your note' : ''}`,
      steps: [
        `Worked out what this needs${brief?.needs.length ? `: ${brief.needs.map((n) => n.question.replace(/\?$/, '').toLowerCase()).slice(0, 4).join('; ')}` : ''}`,
        ...(notes.length ? notes.map((n) => `Read “${n}”`) : ['Found nothing about it in your library']),
        ...(l.told ?? []).filter((t) => t.question === OWNER_NOTE).map((t) => `Took your note: “${t.text}”`),
        ...(l.told?.some((t) => t.question !== OWNER_NOTE) ? ['Used what you told me'] : []),
        ...(leftOut ? ['Left your private notes out'] : []),
        ...(brief?.names.length ? [`Hid names: ${brief.names.map((n) => n.name).join(', ')}`] : []),
      ],
    };
    const note = bevelNote(facts, l.told ?? [], l.task, leftOut);
    await sendLook({ ...l, query: brief?.query ?? l.query, names: brief?.names, context: facts.map((f) => f.send), ask: undefined, brief: undefined, timeline: [...(l.timeline ?? []), { kind: 'steps', phase: first }, { kind: 'bevel', text: note }], steps: ['Asking Advanced AI…'], since: Date.now() }, run);
  };

  /** The owner's answers: to what the library didn't have, or about private notes. Skipped ones are left out. */
  const answerNeeds = (answers: (ClarifyAnswer | null)[]) => {
    if (!look?.ask) return;
    if (look.asksPrivate) {
      void shareBrief({ ...look, asksPrivate: undefined, answers: undefined }, look.brief ?? null, answers[0]?.text === 'Use them this time', lookRun.current);
      return;
    }
    if (answers.length < look.ask.length) {
      setLook({ ...look, answers });
      return;
    }
    const told = [...(look.told ?? []).filter((t) => t.question === OWNER_NOTE), ...look.ask.flatMap((q, i) => (answers[i] ? [{ question: q.question, text: (answers[i] as ClarifyAnswer).text }] : []))];
    void prepare({ ...look, ask: undefined, answers: undefined, told }, lookRun.current);
  };

  // What was typed while Bevel worked goes as soon as it's done.
  useEffect(() => {
    if (!queued || busy || looking || !client) return;
    const text = queued;
    setQueued(null);
    void send(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queued, busy, looking, client]);

  /**
   * Send now: stop what's in progress and start again with the note. A reply from Advanced AI
   * already on its way is dropped, and still counts.
   */
  const sendNow = () => {
    const text = queued;
    if (!text) return;
    if (busy) {
      handle.current?.cancel();
      return;
    }
    if (!look || look.stage !== 'running') return;
    setQueued(null);
    const run = ++lookRun.current;
    const told = [...(look.told ?? []), { question: OWNER_NOTE, text }];
    notesFor.current.set(look.key, told.filter((t) => t.question === OWNER_NOTE).map((t) => t.text));
    const stopped = { kind: 'steps' as const, phase: { title: 'Stopped asking Advanced AI', steps: [...(look.steps ?? []).map((x) => x.replace(/…$/, '')), 'Stopped for your note'] } };
    void prepare({ ...look, query: look.plan?.query ?? look.question, stage: 'preparing', told, timeline: [...(look.timeline ?? []), stopped, { kind: 'you', text }], context: undefined, names: undefined, needs: undefined }, run);
  };

  /** Asked once: from then on Bevel decides by itself, until Undo or Your plan says otherwise. */
  const rememberAi = async () => {
    if (await aiAuto()) return;
    await setAiAuto(true);
    showToast({ text: 'I’ll use Advanced AI for requests like this', undo: () => void setAiAuto(false).then(() => setToast(null)) });
  };

  /** What the owner told Bevel for an answer can become a note. */
  const keepTold = async (question: string, told: { question: string; text: string }[]) => {
    if (!client) return;
    try {
      await client.addNote({ title: shortTitle(question), text: told.map((t) => `${t.question} ${t.text}`).join('\n'), kind: 'chat' });
      showToast({ text: 'Added to your library' });
    } catch (err) {
      showToast({ text: err instanceof Error ? err.message : 'Couldn’t add to your library.', error: true });
    }
  };

  /** Plans the next service, then sends: at once when it's free and the words are ordinary, or after the owner's tap. */
  const planLook = async (l: Look, run: number, previous?: string) => {
    if (!client) return;
    setLook(l);
    try {
      const plan = await client.lookupPlan({ question: l.question, previous, tried: l.tried, prefer: l.prefer, history: chatBefore(l.key), context: l.context, task: l.task });
      if (run !== lookRun.current) return;
      if (!plan.destinations.length && l.tried.length && !l.note && !plan.reason) {
        // Asked again after everything has looked: let the owner change the words.
        const again = await client.lookupPlan({ question: l.question, previous: l.previous, tried: [], prefer: l.prefer, history: chatBefore(l.key), context: l.context, task: l.task });
        if (run !== lookRun.current) return;
        if (again.destinations.length) {
          setLook({ ...l, tried: [], stage: 'confirm', query: again.query, plan: again, note: `${again.destinations[0].name} has already looked. Change the words to search again.` });
          return;
        }
      }
      if (!plan.destinations.length) {
        finishLook(l.key, {
          error: plan.reason ?? (l.tried.length ? `${l.note ?? 'I didn’t find a clear answer.'} Try asking it with more detail.` : 'This needs a web search, and it isn’t set up on your Bevel yet.'),
          web: { service: 'Outside', query: '', tried: l.tried, connect: !l.tried.length || !!plan.reason },
        });
        return;
      }
      const next: Look = { ...l, stage: plan.confirm ? 'confirm' : 'soon', query: plan.query, plan };
      if (next.stage !== 'confirm' && plan.destinations[0].kind === 'ai') {
        await prepare(next, run);
        return;
      }
      setLook(next);
      if (next.stage === 'confirm') return;
      await new Promise((r) => setTimeout(r, 2000));
      if (run === lookRun.current) await sendLook(next, run);
    } catch (err) {
      if (run === lookRun.current) finishLook(l.key, { error: err instanceof Error ? err.message : 'That didn’t work.' });
    }
  };

  const finishLook = (key: string, p: Partial<UiMessage>) => {
    beforeEdit.current = null;
    dirty.current = true;
    setLook(null);
    setMessages((all) => all.map((x) => (x.key === key ? { ...x, ...p, streaming: false } : x)));
  };

  const sendLook = async (l: Look, run: number) => {
    const to = l.plan?.destinations[0];
    const query = l.query.trim();
    if (!client || !to || !query) return;
    setLook({ ...l, query, stage: 'running' });
    const context = to.kind === 'ai' && l.context?.length ? l.context : undefined;
    const names = to.kind === 'ai' && l.names?.length ? l.names : undefined;
    const web: WebOrigin = { service: to.name, query, ...(context ? { context } : {}), ...(to.kind === 'ai' ? { ai: true } : {}), ...(to.kind === 'ai' && l.draft ? { draft: true } : {}), ...(names ? { names } : {}), };
    try {
      const r = await client.lookupRun({ question: l.plan?.question ?? l.question, query, destination: to.id, tried: l.tried, prefer: l.prefer, history: chatBefore(l.key), context, task: l.task, draft: to.kind === 'ai' ? l.draft : undefined, names });
      if (run !== lookRun.current) return;
      const took = Math.max(1, Math.round((Date.now() - (l.since ?? Date.now())) / 1000));
      const second: Phase = { title: `Worked with Advanced AI for ${took}s`, steps: [`Asked ${to.name}`, ...(r.sources.length ? [`It read ${plural(r.sources.length, 'web page')}`] : []), ...(names ? ['Put your names back'] : [])], shared: [`“${query}”`, ...(l.draft ? ['The draft above'] : []), ...(context ?? [])], hidden: names };
      const timeline = to.kind === 'ai' ? [...(l.timeline ?? []), { kind: 'steps' as const, phase: second }] : undefined;
      finishLook(l.key, { text: r.text, sources: r.sources, web: { ...web, tried: [to.id], ...(r.lead ? { lead: r.lead } : {}), ...(r.raw ? { raw: r.raw } : {}), ...(r.names?.length ? { names: r.names } : {}), ...(to.kind === 'ai' ? { cost: r.cost } : {}), ...(timeline ? { timeline } : {}) } });
      const told = l.told?.filter((t) => t.question !== OWNER_NOTE);
      if (told?.length) showToast({ text: 'Bevel can remember what you told it', action: { label: 'Add to library', run: () => void keepTold(l.question, told) } });
    } catch (err) {
      if (run !== lookRun.current) return;
      if (err instanceof BevelError && err.code === 'not_found') {
        // It doesn't have the answer: on to the next service.
        await planLook({ ...l, stage: 'planning', plan: null, tried: [...l.tried, to.id], note: err.message }, run);
        return;
      }
      finishLook(l.key, { web, error: err instanceof Error ? err.message : 'That didn’t work.' });
    }
  };

  const cancelLook = () => {
    if (!look || look.stage === 'running') return;
    lookRun.current++;
    const was = beforeEdit.current;
    beforeEdit.current = null;
    if (was) {
      // Nothing was sent: the chat is as it was, with the edit still open.
      setMessages(was.messages);
      setTitle(was.title);
      setEditing(was.key);
    } else setMessages((all) => all.filter((x) => x.key !== look.key && x.key !== `${look.key}_q`));
    if (look.before === 'answer' || messages.some((x) => x.key === `${look.key}_q`)) setInput(look.question);
    setLook(null);
  };

  const removeChat = async () => {
    if (!(await confirm('Delete this chat?', 'It will be deleted from this phone. Anything you added to your library stays there.', 'Delete'))) return;
    handle.current?.cancel();
    dirty.current = false;
    await deleteConversation(conversationId);
    back();
  };

  const copy = async (text: string) => {
    const ok = await Clipboard.setStringAsync(text).catch(() => false);
    showToast(ok ? { text: 'Copied' } : { text: 'Couldn’t copy that.', error: true });
  };

  const startEdit = (m: UiMessage) => {
    setInput(m.text);
    setEditing(m.key);
    afterSheet(() => setFocusOn((n) => n + 1));
  };

  const stopEdit = () => {
    setEditing(null);
    setInput('');
  };

  /** Asks the newest question again; its new answer takes the place of the old one. */
  const askAgain = (m: UiMessage) => {
    const at = messages.findIndex((x) => x.key === m.key);
    if (m.task) tasks.current.set(messages[at - 1]?.text ?? '', m.task);
    if (m.question && messages[at - 1]?.role === 'user') answer(messages[at - 1].text, messages.slice(0, at - 1));
  };

  /** What can be done with the message held down. */
  const heldOptions = (m: UiMessage): SheetOption[] => {
    const key = pairKeyOf(messages, m.key);
    const pair = pairs.find((p) => p.key === key);
    const idle = !busy && !looking;
    const text = m.role === 'user' ? m.text : plainText(m.text);
    const noteId = pair?.answer.savedSourceId ?? (pair && savable(pair.answer) ? chatSavedId : undefined);
    const newestAnswer = m.role === 'assistant' && m.key === messages[messages.length - 1]?.key;
    return [
      ...(text ? [{ label: 'Copy', onPress: () => void copy(text) }] : []),
      ...(m.role === 'user' && idle ? [{ label: 'Edit', detail: 'Change it and ask again', onPress: () => startEdit(m) }] : []),
      ...(m.role === 'assistant' && text ? [{ label: 'Select text', onPress: () => afterSheet(() => setSelectText(text)) }, { label: 'Share', onPress: () => afterSheet(() => void Share.share({ message: text }).catch(() => {})) }] : []),
      ...(newestAnswer && idle && !m.web && pair?.question ? [{ label: 'Try again', onPress: () => askAgain(m) }] : []),
      ...(noteId
        ? [{ label: 'Open in library', onPress: () => router.push({ pathname: '/library/[id]', params: { id: noteId } }) }]
        : pair && savable(pair.answer) && !adding
          ? [{ label: 'Add to library', onPress: () => void addPairs([pair]) }]
          : []),
      ...(pair && !pair.answer.streaming && idle
        ? [
            { label: 'Select more', onPress: () => setSelected(new Set([pair.key])) },
            { label: pair.question ? 'Delete question and answer' : 'Delete answer', destructive: true, onPress: () => afterSheet(() => void deletePairs([pair])) },
          ]
        : []),
    ];
  };

  /** Long-press opens a message's menu; while selecting, a tap adds or removes a pair. */
  const pressMessage = (key: string, long: boolean) => {
    if (!selecting) {
      const m = messages.find((x) => x.key === key);
      if (!long) setActive((a) => (a === key ? null : key));
      else if (m && !m.streaming && look?.key !== key && editing !== key && heldOptions(m).length) {
        setHeld(m);
        setHeldOpen(true);
      }
      return;
    }
    const pk = pairKeyOf(messages, key);
    const pair = pk ? pairs.find((p) => p.key === pk) : null;
    if (!pk || !pair || pair.answer.streaming) return;
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(pk) && !long) next.delete(pk);
      else next.add(pk);
      return next;
    });
  };

  const newest = messages[messages.length - 1];
  /** Looking further: not for something an AI service made already. */
  const furtherFor = (m: UiMessage) => (m.task && m.web ? undefined : { label: m.task ? 'Improve with Advanced AI' : 'Look further', run: busy || looking ? undefined : () => void lookFurther(m) });
  const libraryLine = status.status === 'all' ? '✓ All in your library' : status.status === 'some' ? `${status.saved} of ${status.answered} in your library` : null;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        {selecting ? (
          <>
            <IconButton label="Stop selecting" onPress={() => setSelected(new Set())}>
              <CloseIcon />
            </IconButton>
            <Text style={styles.title} accessibilityRole="header" accessibilityLiveRegion="polite">
              {selected.size} selected
            </Text>
            <View style={{ width: 44 }} />
          </>
        ) : (
          <>
            <IconButton label="Back" onPress={back}>
              <BackIcon />
            </IconButton>
            {hasAnswer ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${title || 'This chat'}, chat options${libraryLine ? `, ${libraryLine}` : ''}`}
                accessibilityHint="Add this chat to your library, or delete it"
                onPress={() => setMenuOpen(true)}
                hitSlop={8}
                style={({ pressed }) => [styles.titleButton, pressed && { opacity: 0.7 }]}
              >
                <View style={styles.titleRow}>
                  <Text style={[styles.title, styles.titleInButton]} numberOfLines={1} accessibilityRole="header">
                    {title || 'This chat'}
                  </Text>
                  <Text style={styles.titleCaret}>▾</Text>
                </View>
                {libraryLine ? <Text style={[styles.libraryLine, status.status === 'all' && styles.libraryLineAll]}>{libraryLine}</Text> : null}
              </Pressable>
            ) : (
              <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
                {title || 'New question'}
              </Text>
            )}
            <IconButton label="New question" onPress={() => router.replace({ pathname: '/chat/[id]', params: { id: 'new' } })}>
              <NewChatIcon />
            </IconButton>
          </>
        )}
      </View>

      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.thread}
        onContentSizeChange={() => {
          if (atBottom.current && !selecting) scroll.current?.scrollToEnd({ animated: true });
        }}
        onScroll={(e) => {
          const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
          atBottom.current = contentOffset.y + layoutMeasurement.height >= contentSize.height - 80;
        }}
        scrollEventThrottle={100}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={dismissOnScroll}
      >
        {loading ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 40 }} /> : null}
        {loadError ? <Notice tone="error">{loadError}</Notice> : null}
        {!loading && !messages.length ? (
          <View style={styles.empty}>
            <BevelMark size={28} color={colors.textMuted} />
            <Text style={[type.small, { textAlign: 'center' }]}>{intro}</Text>
            <Text style={[type.small, { textAlign: 'center', color: colors.textMuted }]}>Long-press a question or answer to copy it, edit it or add it to your library.</Text>
          </View>
        ) : null}
        {messages.map((m) => {
          const pk = pairKeyOf(messages, m.key);
          const isSelected = !!pk && selected.has(pk);
          return (
            <Pressable
              key={m.key}
              onLongPress={() => pressMessage(m.key, true)}
              onPress={selecting || (m.role === 'assistant' && savable(m)) ? () => pressMessage(m.key, false) : undefined}
              delayLongPress={350}
              accessibilityState={selecting ? { selected: isSelected } : undefined}
              accessibilityHint={selecting ? 'Selects or unselects this question and answer' : 'Long-press for options'}
              style={m.role === 'user' ? styles.userRow : undefined}
            >
              {/* While selecting, taps go to the selection, not to the sources inside. */}
              <View pointerEvents={selecting ? 'none' : 'auto'}>
                {m.role === 'user' ? (
                  <View style={[styles.user, (isSelected || editing === m.key) && styles.userSelected]}>
                    <Text style={styles.userText}>{m.text}</Text>
                  </View>
                ) : (
                  <Answer
                    m={m}
                    selected={isSelected}
                    inLibraryId={m.savedSourceId ?? (savable(m) ? chatSavedId : undefined)}
                    onRetry={m.web ? () => void lookFurther(m) : m.question && !busy ? () => void send(m.question) : undefined}
                    actions={!selecting && savable(m) && (m.key === newest?.key || m.key === active) ? { up: () => thumbUp(m), down: () => thumbDown(m), further: furtherFor(m) } : undefined}
                    look={
                      look?.key === m.key ? (
                        <LookLine look={look} onAnswers={giveAnswers} onPlus={(id) => void needsPlus(id)} onQuery={(query) => setLook({ ...look, query })} onSend={() => void (look.plan?.destinations[0]?.kind === 'ai' ? prepare(look, lookRun.current) : sendLook(look, lookRun.current))} onCancel={cancelLook} />
                      ) : undefined
                    }
                  />
                )}
              </View>
            </Pressable>
          );
        })}
      </ScrollView>

      <Sheet
        visible={menuOpen}
        title={title || 'This chat'}
        onClose={() => setMenuOpen(false)}
        options={[
          chatSavedId
            ? { label: 'Open the note in your library', detail: 'This chat is already in your library', onPress: () => void saveChat() }
            : { label: 'Add this chat to library', detail: 'Your Bevel writes one note from the whole chat', onPress: () => void saveChat() },
          { label: 'Select questions and answers', onPress: () => pairs[0] && setSelected(new Set([pairs[pairs.length - 1].key])) },
          status.status === 'none' && !chatSavedId
            ? { label: 'Delete this chat', destructive: true, onPress: () => void removeChat() }
            : { label: 'Can’t delete this chat', detail: 'Part of it is in your library. Remove that first.', onPress: () => {} },
        ]}
      />

      <Sheet visible={heldOpen} title={held ? shortTitle(held.role === 'user' ? held.text : plainText(held.text)) : undefined} onClose={() => setHeldOpen(false)} options={held ? heldOptions(held) : []} />
      <SelectText text={selectText} onClose={() => setSelectText(null)} />

      <Sheet
        visible={!!rating}
        title="What was off?"
        onClose={() => setRating(null)}
        options={[
          {
            label: 'Wrong',
            detail: rating?.web ? 'The pages it read are listed under it' : 'See the notes it used, so you can fix them',
            onPress: () => {
              const m = rating;
              if (!m) return;
              setFeedback(m, 'wrong');
              if (!m.web) afterSheet(() => setFixing(m));
            },
          },
          ...(['incomplete', 'outdated'] as const).map((f) => ({
            label: f === 'incomplete' ? 'Incomplete' : 'Outdated',
            detail: 'Look further for more',
            onPress: () => {
              const m = rating;
              if (!m) return;
              setFeedback(m, f);
              void lookFurther(m);
            },
          })),
        ]}
      />
      <Sheet
        visible={!!fixing}
        title={fixing?.sources.length ? 'This answer used' : 'This answer didn’t use any notes'}
        onClose={() => setFixing(null)}
        options={[
          ...[...new Map((fixing ? citedSources(fixing) : []).map((x) => [x.sourceId ?? x.file, x])).values()].slice(0, 5).map((x) => ({
            label: x.title,
            detail: x.sourceId ? 'Open it in your library' : x.file,
            onPress: () => (x.sourceId ? router.push({ pathname: '/library/[id]', params: { id: x.sourceId } }) : router.push('/library')),
          })),
          { label: 'Write the right answer as a note', onPress: () => router.push({ pathname: '/library/[id]', params: { id: 'new' } }) },
        ]}
      />

      {selecting ? (
        <View style={[styles.actionBar, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <Button
            label={allChosenSaved ? 'Already in your library' : 'Add to library'}
            style={{ flex: 1 }}
            disabled={!chosenSavable.length || allChosenSaved}
            onPress={addSelected}
          />
          <Button label="Delete" variant="danger" onPress={() => void deletePairs(chosen)} />
        </View>
      ) : (
        <View style={[styles.composer, { paddingBottom: keyboardUp ? 12 : Math.max(insets.bottom, 16) }]}>
          {queued ? (
            <View style={styles.queued} accessibilityLiveRegion="polite">
              <View style={{ flex: 1 }}>
                <Text style={styles.queuedText} numberOfLines={2}>
                  {queued}
                </Text>
                <Text style={type.small}>Sends when Bevel finishes</Text>
              </View>
              <Button label="Send now" variant="secondary" onPress={sendNow} />
              <IconButton label="Remove" onPress={() => setQueued(null)}>
                <CloseIcon size={18} />
              </IconButton>
            </View>
          ) : null}
          {editing && !look ? (
            <View style={styles.banner} accessibilityLiveRegion="polite">
              <Text style={styles.bannerText}>{messages.findIndex((m) => m.key === editing) < messages.length - 2 ? 'Editing. Replaces this question and everything after it.' : 'Editing your question'}</Text>
              <Pressable accessibilityRole="button" onPress={stopEdit} hitSlop={10}>
                <Text style={styles.undo}>Cancel</Text>
              </Pressable>
            </View>
          ) : null}
          {adding ? (
            <View style={styles.banner} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={colors.accentText} />
              <Text style={styles.bannerText}>{adding.total > 1 ? `Adding ${Math.min(adding.done + 1, adding.total)} of ${adding.total} to your library…` : 'Adding to your library…'}</Text>
            </View>
          ) : toast ? (
            <View style={styles.banner} accessibilityLiveRegion="polite">
              <Text style={[styles.bannerText, toast.error && { color: colors.danger }]}>{toast.error ? toast.text : `✓ ${toast.text}`}</Text>
              {toast.undo ? (
                <Pressable accessibilityRole="button" onPress={toast.undo} hitSlop={10}>
                  <Text style={styles.undo}>Undo</Text>
                </Pressable>
              ) : toast.action ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const run = toast.action?.run;
                    setToast(null);
                    run?.();
                  }}
                  hitSlop={10}
                >
                  <Text style={styles.undo}>{toast.action.label}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          <Composer value={input} onChange={setInput} onSend={() => void send()} onStop={() => handle.current?.cancel()} busy={busy} focusOn={focusOn} disabled={!info || look?.stage === 'confirm'} placeholder={looking || busy ? 'Add a note for Bevel…' : undefined} />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

/** The phone's region ("US"), from its language setting. No location is used. */
function phoneRegion(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale.match(/-([A-Z]{2})\b/)?.[1];
  } catch {
    return undefined;
  }
}

/** The draft to change, with names still hidden, when it's short enough to send. */
const draftOf = (m: UiMessage) => {
  const text = m.web?.raw ?? m.text;
  return text.length <= 8000 ? text : undefined;
};

/** A page read for this answer, rather than something in the library. */
const isWeb = (m: UiMessage, s: Source) => !!m.web || (!!s.url && !s.sourceId);

/** The sources an answer cites, or all it was given when it cites none. */
function citedSources(m: UiMessage): Source[] {
  const cited = citedNumbers(m.text);
  return cited.length ? m.sources.filter((s) => cited.includes(s.n)) : m.sources;
}

interface AnswerActions {
  up: () => void;
  down: () => void;
  /** Left out when there's nowhere further; `run` is missing while something else runs. */
  further?: { label: string; run?: () => void };
}

function Answer({ m, selected, inLibraryId, onRetry, actions, look }: { m: UiMessage; selected: boolean; inLibraryId?: string; onRetry?: () => void; actions?: AnswerActions; look?: ReactNode }) {
  const colors = useColors();
  const styles = useStyles();
  const [open, setOpen] = useState<number | null>(null);
  // "It isn't in your library" has no sources: the notes it was given aren't about this.
  const absent = !m.web && !m.task && m.text.length < 180 && notInLibrary(m.text);
  const shown = absent ? [] : citedSources(m);
  const fromLibrary = shown.filter((s) => !isWeb(m, s));
  const fromWeb = shown.filter((s) => isWeb(m, s));
  const down = !!m.feedback && m.feedback !== 'up';
  const offer = !m.web && !m.task && notInLibrary(m.text);
  if (look) return <View style={styles.answer}>{look}</View>;
  return (
    <View style={[styles.answer, selected && styles.answerSelected]}>
      {m.web?.timeline?.length ? (
        <View style={{ gap: 10 }}>
          <Timeline items={m.web.timeline} />
        </View>
      ) : m.web?.phases?.length ? (
        <View style={{ gap: 10 }}>
          {m.web.phases.slice(0, -1).map((p, i) => (
            <StepLine key={i} phase={p} />
          ))}
          {m.web.note ? <Text style={styles.note}>{m.web.note}</Text> : null}
          <StepLine phase={m.web.phases[m.web.phases.length - 1]} />
        </View>
      ) : m.web && m.web.query ? (
        <View style={styles.webTag}>
          {m.web.ai ? null : <GlobeIcon size={14} color={colors.accentText} />}
          <Text style={styles.webTagText}>
            {m.web.ai ? 'Worked with Advanced AI' : `From ${m.web.service} · “${m.web.query.length > 120 ? `${m.web.query.slice(0, 117).trimEnd()}…` : m.web.query}”`}
          </Text>
        </View>
      ) : null}
      {m.web?.lead && m.text ? <Text style={styles.lead}>Earlier: {m.web.lead}</Text> : null}
      {m.streaming && !m.text ? <Text style={styles.meta}>Thinking…</Text> : null}
      {m.text ? (
        <AnswerText
          text={absent && !m.streaming ? m.text.replace(/\s?\[\d+(?:,\s*\d+)*\]/g, '') : m.text}
          streaming={m.streaming}
          onCite={
            m.web
              ? (n) => {
                  const url = m.sources.find((x) => x.n === n)?.url;
                  if (url && /^https?:\/\//.test(url)) void Linking.openURL(url).catch(() => {});
                }
              : undefined
          }
        />
      ) : null}
      {m.stopped ? <Text style={styles.meta}>Stopped</Text> : null}
      {inLibraryId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="In your library. Opens the note"
          onPress={() => router.push({ pathname: '/library/[id]', params: { id: inLibraryId } })}
          hitSlop={8}
          style={({ pressed }) => [styles.inLibrary, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.inLibraryText}>✓ In library</Text>
        </Pressable>
      ) : null}
      {m.error ? (
        <View style={{ gap: 10 }}>
          <Notice tone="error">{m.error}</Notice>
          {m.web?.connect ? <Button label="See your plan" variant="secondary" onPress={() => router.push('/services')} /> : null}
          {onRetry ? <Button label="Try again" variant={m.web?.connect ? 'ghost' : 'secondary'} onPress={onRetry} /> : null}
        </View>
      ) : null}
      {!m.streaming && fromLibrary.length ? (
        <View style={styles.sources}>
          <View style={styles.sourceHead}>
            <LibraryIcon size={14} color={colors.textSecondary} />
            <Text style={styles.sourceHeadText} accessibilityRole="header">
              From your library
            </Text>
          </View>
          {fromLibrary.map((s) => (
            <Pressable
              key={s.n}
              accessibilityRole="button"
              accessibilityState={{ expanded: open === s.n }}
              accessibilityHint="Shows the excerpt"
              onPress={() => setOpen(open === s.n ? null : s.n)}
              style={styles.source}
            >
              <Text style={styles.sourceTitle}>
                <Text style={styles.sourceN}>[{s.n}] </Text>
                {s.title}
                {s.heading ? ` · ${s.heading}` : ''}
              </Text>
              {open === s.n ? <Text style={styles.snippet}>{s.snippet}</Text> : null}
              {open === s.n && s.sourceId ? (
                <Text style={styles.link} accessibilityRole="link" onPress={() => router.push({ pathname: '/library/[id]', params: { id: s.sourceId as string } })}>
                  Open in your library
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      {!m.streaming && fromWeb.length ? <WebSources sources={fromWeb} /> : null}
      {actions?.further && offer ? <Button label={actions.further.label} variant="secondary" icon={<GlobeIcon color={colors.text} />} disabled={!actions.further.run} onPress={() => actions.further?.run?.()} /> : null}
      {actions ? (
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Good answer" accessibilityState={{ selected: m.feedback === 'up' }} onPress={actions.up} style={styles.action}>
            <ThumbIcon color={m.feedback === 'up' ? colors.accentText : colors.textMuted} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Not a good answer" accessibilityState={{ selected: down }} onPress={actions.down} style={styles.action}>
            <ThumbIcon down color={down ? colors.accentText : colors.textMuted} />
          </Pressable>
          {!offer && actions.further ? (
            <Pressable accessibilityRole="button" accessibilityState={{ disabled: !actions.further.run }} disabled={!actions.further.run} onPress={() => actions.further?.run?.()} style={[styles.action, styles.further, !actions.further.run && { opacity: 0.5 }]}>
              <GlobeIcon />
              <Text style={styles.furtherText}>{actions.further.label}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border, minHeight: 56 },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  titleButton: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  titleInButton: { flex: undefined, flexGrow: 0, flexShrink: 1, flexBasis: 'auto' },
  titleCaret: { fontFamily: fonts.medium, fontSize: 13, color: colors.textMuted },
  libraryLine: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted, marginTop: 1 },
  libraryLineAll: { color: colors.accentText },
  thread: { padding: 20, gap: 20, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 60 },
  userRow: { alignSelf: 'flex-end', maxWidth: '85%' },
  user: { backgroundColor: colors.border, borderRadius: radius.lg, borderBottomRightRadius: 6, paddingHorizontal: 16, paddingVertical: 10, borderWidth: 1, borderColor: colors.border },
  userSelected: { borderColor: colors.accent },
  userText: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22, color: colors.text },
  answer: { gap: 12, borderLeftWidth: 2, borderLeftColor: 'transparent', paddingLeft: 10, marginLeft: -12 },
  answerSelected: { borderLeftColor: colors.accent, backgroundColor: colors.accentWash },
  meta: { fontFamily: fonts.regular, fontSize: 14, color: colors.textMuted },
  sources: { gap: 6, paddingTop: 4 },
  sourceHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingBottom: 2 },
  sourceHeadText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.textSecondary },
  source: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10, gap: 6, minHeight: 44, justifyContent: 'center' },
  sourceN: { fontFamily: fonts.semibold, color: colors.accentText },
  sourceTitle: { fontFamily: fonts.medium, fontSize: 14, color: colors.text },
  snippet: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  inLibrary: { alignSelf: 'flex-start', minHeight: 24, justifyContent: 'center', marginTop: -6 },
  inLibraryText: { fontFamily: fonts.medium, fontSize: 12, color: colors.textMuted },
  lead: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.textSecondary, borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 10 },
  webTag: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  note: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.text },
  webTagText: { flex: 1, fontFamily: fonts.medium, fontSize: 12, color: colors.accentText },
  link: { fontFamily: fonts.medium, fontSize: 14, color: colors.accentText, paddingVertical: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', marginLeft: -12, marginTop: -4 },
  action: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  further: { flexDirection: 'row', gap: 6, paddingHorizontal: 10 },
  furtherText: { fontFamily: fonts.medium, fontSize: 13, color: colors.textMuted },
  composer: { paddingHorizontal: 20, paddingTop: 8, backgroundColor: colors.bg, gap: 6 },
  queued: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  queuedText: { fontFamily: fonts.regular, fontSize: 15, color: colors.text },
  banner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 32 },
  bannerText: { fontFamily: fonts.regular, fontSize: 13, color: colors.textSecondary, flexShrink: 1 },
  undo: { fontFamily: fonts.semibold, fontSize: 13, color: colors.accentText },
  actionBar: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.bg },
}));
