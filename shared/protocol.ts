import type { CloudAccount } from './cloud.ts';

export type { CloudAccount } from './cloud.ts';

/**
 * Bevel protocol v1: the contract between the Bevel app (phone) and Bevel Core (the device).
 *
 * Bevel Core imports this file at runtime. The app imports types only (`import type`),
 * so keep runtime values here to a few constants and mirror any the app needs.
 *
 * Transport today: HTTP + WebSocket over Wi-Fi (test computer). The same messages are
 * meant to travel over USB-C (USB network link) and Bluetooth LE (GATT bridge) later.
 * See docs/PROTOCOL.md.
 */

/** 2: the link is encrypted (docs/SECURITY.md); pairing is a PAKE. */
export const API_VERSION = 2;
export const DEFAULT_PORT = 7337;
/** Pairing QR codes carry: bevel://pair?h=<host>&p=<port>&c=<code>&n=<name>&id=<deviceId> */
export const PAIR_URI_PREFIX = 'bevel://pair';

export type DeviceStatus = 'idle' | 'thinking' | 'updating';
export type LinkKind = 'wifi' | 'usb' | 'bluetooth';
export type ProviderKind = 'ollama' | 'openai' | 'mock';

/** GET /v1/hello (no auth). Lets the app confirm it found the right device. */
export interface Hello {
  id: string;
  name: string;
  apiVersion: number;
  coreVersion: string;
  pairingOpen: boolean;
  testMode: boolean;
}

export interface ModelInfo {
  provider: ProviderKind;
  chat: string;
  embed: string | null;
  ready: boolean;
  /** Human-readable hint when the model isn't ready (for example, how to install it). */
  detail: string | null;
}

export interface PackInfo {
  id: string;
  name: string;
  business: string;
  /** "personal" for someone's own library; business packs leave it out. */
  kind?: 'business' | 'personal';
  version: string;
  documents: number;
  chunks: number;
  builtAt: string;
  /** "vector" when embeddings match the current model, otherwise keyword search. */
  searchMode: 'vector' | 'keyword';
}

// ---- My Data (docs/MYDATA.md): every source is in one category, and its category's
// privacy level decides what may leave the Bevel.

export type DataCategory = 'memory' | 'knowledge' | 'identity' | 'work' | 'money' | 'health' | 'travel' | 'media' | 'passwords';

/**
 * What may leave the Bevel. The Bevel's own model may use every level but `secret`.
 * - normal: by the rules in DELEGATION.md (only what a request needs, names hidden).
 * - personal: only what a request needs, and the answer says what was shared.
 * - sensitive: never without the owner's tap for that request; hidden on screen until tapped.
 * - secret: never in an answer, a search or a request. Passwords: Bevel signs in with them itself.
 */
export type PrivacyLevel = 'normal' | 'personal' | 'sensitive' | 'secret';

export interface CategoryInfo {
  id: DataCategory;
  name: string;
  privacy: PrivacyLevel;
}

/** The fixed categories, in the order the app shows them. Mirrored in the app. */
export const DATA_CATEGORIES: readonly CategoryInfo[] = [
  { id: 'memory', name: 'Memory', privacy: 'personal' },
  { id: 'knowledge', name: 'Knowledge', privacy: 'normal' },
  { id: 'identity', name: 'Identity', privacy: 'sensitive' },
  { id: 'work', name: 'Work & Study', privacy: 'normal' },
  { id: 'money', name: 'Money', privacy: 'sensitive' },
  { id: 'health', name: 'Health', privacy: 'sensitive' },
  { id: 'travel', name: 'Travel & Vehicles', privacy: 'personal' },
  { id: 'media', name: 'Media', privacy: 'personal' },
  { id: 'passwords', name: 'Passwords', privacy: 'secret' },
];

/** Where a source goes when no category is given (older apps, packs, learned topics). */
export const DEFAULT_CATEGORY: DataCategory = 'knowledge';

// ---- knowledge library (docs/LIBRARY.md)

export interface LibraryInfo {
  sources: number;
  excerpts: number;
  /** "vector" when every excerpt has an embedding from the current model, otherwise keyword search. */
  searchMode: 'vector' | 'keyword';
}

/** How a source got into the library. */
export type LibrarySourceKind = 'pack' | 'file' | 'note' | 'chat' | 'web';

export interface LibrarySource {
  id: string;
  kind: LibrarySourceKind;
  title: string;
  /** The file name, URL, or where it came from. */
  origin: string;
  /** "own" is the owner's own notes and files; "pack" is an installed knowledge pack. */
  collection: { id: string; name: string; kind: 'own' | 'pack' | 'topic' };
  category: DataCategory;
  chars: number;
  excerpts: number;
  addedAt: string;
  updatedAt: string;
  /** Notes and saved chat can be edited; other sources can only be deleted. */
  editable: boolean;
}

/** GET /v1/library */
export interface LibraryList {
  sources: LibrarySource[];
  totals: LibraryInfo;
  /** Every category, in order, with how many sources it holds. */
  categories: { id: DataCategory; sources: number }[];
}

/**
 * GET /v1/library/suggestions: sources in Knowledge that seem to belong elsewhere ("Sort your
 * data"), by fixed words. Packs and learned web pages are left out, and so is anything dismissed.
 */
export interface CategorySuggestions {
  suggestions: CategorySuggestion[];
}

export interface CategorySuggestion {
  sourceId: string;
  title: string;
  category: DataCategory;
  /** The words that suggested it, such as ["allergy", "doctor"]. */
  words: string[];
}

/** POST /v1/library/suggestions/dismiss: "Keep in Knowledge". Not suggested again. */
export interface SuggestionDismiss {
  sourceIds: string[];
}

/** PATCH /v1/library/sources/:id: moves a source to another category. */
export interface SourceChange {
  category: DataCategory;
}

/** GET /v1/library/sources/:id */
export interface LibrarySourceDetail extends LibrarySource {
  /** The full text: a note as written, or the text read from a file. */
  text: string;
}

/** POST /v1/library/notes, and PUT /v1/library/notes/:id */
export interface NoteInput {
  /** Optional. Without one, the first line becomes the title. */
  title?: string;
  text: string;
  /** "chat" when it was saved from a conversation ("Add to library"). Default "note". */
  kind?: 'note' | 'chat';
  /** Where a new note goes. Default Knowledge. Ignored when editing (use PATCH to move it). */
  category?: DataCategory;
}

/**
 * POST /v1/library/draft: turn a question and its answer, or a whole conversation, into a
 * note worth keeping. Send `question` and `answer`, or `conversation`.
 */
export interface NoteDraftRequest {
  question?: string;
  answer?: string;
  conversation?: HistoryTurn[];
}

export interface NoteDraft {
  title: string;
  text: string;
  /** True when the Bevel's model wrote it; false when it's the answer as it was (model busy or not running). */
  smart: boolean;
}

/** POST /v1/library/files: the file itself, base64-encoded, so it travels as ordinary JSON. */
export interface FileUpload {
  name: string;
  data: string;
  /** Default Knowledge. */
  category?: DataCategory;
}

export interface LibraryAddResult {
  source: LibrarySource;
  /** Set when the source was saved but only for keyword search (for example, the embedding model isn't running). */
  warning: string | null;
}

export const NOTE_MAX_CHARS = 100_000;
export const UPLOAD_MAX_BYTES = 15 * 1024 * 1024;

// ---- encryption at rest (docs/SECURITY.md)

export type VaultState = 'off' | 'locked' | 'unlocked';

/** GET /v1/vault */
export interface VaultStatus {
  state: VaultState;
  /** True when this phone can unlock the library itself. */
  enrolled: boolean;
  /** The Bevel's key for this run (x25519, base64): secrets sent to the vault are sealed to it. */
  exchangeKey: string;
}

/** A secret sealed to `exchangeKey` (setup, unlock, enroll): `{ u }`, the phone's unlock secret. With recover and restore: `{ u, recoveryKey }`. */
export interface VaultSecret {
  epk: string;
  n: string;
  c: string;
}

// ---- look further (docs/DELEGATION.md): more than the library holds, after the owner approves

/** A place outside the Bevel that can be asked. */
export interface LookupDestination {
  id: string;
  name: string;
  kind: 'encyclopedia' | 'search' | 'ai';
  /** The host that receives the words. */
  sendsTo: string;
  /** Estimated dollars. 0 is free. */
  cost: number;
}

/** GET /v1/services */
export interface ServiceInfo {
  id: string;
  name: string;
  kind: 'encyclopedia' | 'search' | 'ai';
  host: string;
  /** Where to get a key; null when none is needed. */
  keyUrl: string | null;
  price: string;
  privacy: string;
  connected: boolean;
  /** "…1234", never the whole key. */
  keyHint: string | null;
  /** Dollars a month Bevel may spend there, and has spent (its own estimate). */
  limit: number;
  spent: number;
  /** Through Bevel Cloud, with nothing to set up. */
  included: boolean;
  /** Dollars per search. */
  perSearch: number;
  /** Searches a month the provider doesn't charge for: show searches, not dollars. */
  freeSearches: number | null;
}

/** GET /v1/plan. Null when this Bevel isn't using Bevel Cloud, or can't reach it (`reachable` says which). */
export interface PlanInfo {
  reachable: boolean;
  joined: boolean;
  account: CloudAccount | null;
}

/** PUT /v1/services/:id. Without `key`, changes only the limit. */
export interface ServiceUpdate {
  key?: string;
  limit?: number;
}

/** POST /v1/lookup/plan. Uses the question only, never the answer or the library. Nothing is sent yet. */
export interface LookupPlanRequest {
  question: string;
  /** The question before it, so a short follow-up makes sense. */
  previous?: string;
  /** Services already tried for this question, so the next one is picked. */
  tried?: string[];
  /** The owner chose the web, or an advanced AI model. */
  prefer?: 'web' | 'ai';
  /** The chat so far. It stays on the Bevel: used to see what "it" means, and never sent on. */
  history?: HistoryTurn[];
  /** Lines the owner ticked to send, to an AI service only. */
  context?: string[];
  /** Something to make. Goes to an AI service as it's written, or nowhere. */
  task?: TaskKind;
}

/**
 * POST /v1/lookup/brief. Bevel asks the advanced model what it needs to know (sending only the
 * request), then finds it in the library and the chat, on the Bevel. Sent again with `needs` and
 * the owner's `answers` for what it couldn't find.
 */
export interface LookupBriefRequest {
  question: string;
  destination: string;
  task?: TaskKind;
  history?: HistoryTurn[];
  needs?: BriefNeed[];
  answers?: { question: string; text: string }[];
}

/** `answers` with this question are notes the owner added while Bevel worked. */
export const OWNER_NOTE = 'A note from the owner';

export interface BriefNeed {
  question: string;
  /** Likely answers, offered when Bevel asks the owner. */
  options: string[];
}

export interface BriefFact {
  /** As the owner wrote or said it. */
  text: string;
  /** Exactly what would be sent, with names hidden. The owner's own answers come after their question. */
  send: string;
  from: 'library' | 'chat' | 'web' | 'you';
  /** The note it's from. Shown, never sent. */
  title?: string;
  /** Health, money or family: used only if the owner says so. */
  sensitive?: boolean;
}

export interface LookupBrief {
  /** The request with names hidden. */
  query: string;
  needs: BriefNeed[];
  facts: BriefFact[];
  /** For Bevel to ask the owner. Empty once answers were given. */
  missing: BriefNeed[];
  /** Kept on the Bevel and the phone, and put back into the answer. */
  names: HiddenName[];
}

export const CONTEXT_MAX_LINES = 16;
export const CONTEXT_LINE_MAX_CHARS = 1000;
export const TASK_MAX_CHARS = 4000;
export const DRAFT_MAX_CHARS = 8000;

/** A name that stays on the Bevel. `token` is sent in its place. */
export interface HiddenName {
  token: string;
  name: string;
}

/** Something to make, rather than a question. */
export type TaskKind = 'write' | 'plan' | 'code';

/** POST /v1/clarify. Decided and written on the Bevel; nothing leaves it. */
export interface ClarifyRequest {
  question: string;
  /** What the owner asked before in this chat. */
  earlier?: string;
  /** The phone's region ("US"), offered as a choice. */
  region?: string;
  /** Already looking further, so the library isn't a choice. */
  looking?: boolean;
  /** What the last answer in the chat was making, so "make it shorter" is understood. */
  after?: TaskKind;
}

/** What to ask the owner first. Empty when the question is specific enough. */
export interface Clarify {
  questions: ClarifyQuestion[];
  /** Something to make, rather than look up. */
  task?: TaskKind;
  /** A change to the draft before it. */
  revises?: boolean;
}

export interface ClarifyQuestion {
  /** `how` is which way to answer; its options carry an id. */
  kind: 'place' | 'purpose' | 'how' | 'need';
  question: string;
  options: { label: string; detail?: string; id?: 'library' | 'web' | 'ai'; needsPlus?: boolean }[];
  /** For the owner's own words, after the choices. Empty when there's nothing to write. */
  hint: string;
}

export interface LookupPlan {
  /** The words that would be sent. The owner can change them. */
  query: string;
  /** The question with "it" and "that" filled in from the chat, to answer (POST /v1/lookup/run `question`). */
  question?: string;
  /** It looks like something only the owner would know (their runway, a relative's birthday). */
  personal: boolean;
  /** Names and numbers still in the query, for the owner to check before sending. */
  check: string[];
  /** Best value first: the cheapest that can do the job. Empty when nothing connected can. */
  destinations: LookupDestination[];
  /** Wait for the owner's tap: it costs money or the words look private, and choosing Advanced AI didn't already cover it. */
  confirm: boolean;
  /** Why nothing can answer, when `destinations` is empty. */
  reason?: string;
}

/** POST /v1/lookup/run: the words the owner approved. */
export interface LookupRunRequest {
  question: string;
  query: string;
  destination: string;
  /** Services already tried, so the Bevel knows when this is the last one. */
  tried?: string[];
  prefer?: 'web' | 'ai';
  /** The chat so far, to open the answer with what it's about. It stays on the Bevel. */
  history?: HistoryTurn[];
  /** Lines the owner ticked, sent as they are, to an AI service only. */
  context?: string[];
  task?: TaskKind;
  /** The draft being changed, when the owner ticked it. */
  draft?: string;
  /** Hidden in everything sent, and put back into the answer. Never sent. */
  names?: HiddenName[];
}

export interface LookupAnswer {
  text: string;
  sources: Source[];
  service: string;
  serviceId: string;
  query: string;
  /** Said earlier in the chat, word for word: what this answer is about. */
  lead?: string;
  /** The answer as it came, with names hidden, for sending back to be changed. */
  raw?: string;
  /** The names that were hidden, for sending it back. */
  names?: HiddenName[];
  /** No clear answer: `sources` are pages that may help. */
  pagesOnly?: boolean;
  /** Dollars, when it cost something. */
  cost: number;
}

/** POST /v1/vault/setup: shown once; the owner must keep it. Nothing is encrypted until POST /v1/vault/confirm sends it back. */
export interface VaultSetupResult {
  recoveryKey: string;
}

/** POST /v1/vault/backup. Opens only with the recovery key. */
export interface Backup {
  format: 'bevel-backup';
  v: 1;
  id: string;
  createdAt: string;
  device: { id: string; name: string };
  /** The data key, wrapped by the recovery key. */
  recovery: { n: string; c: string };
  /** The library and files, sealed with the data key (base64). */
  payload: string;
  /** Where the files lived on the Bevel that made it, so paths can be moved on restore. */
  root: string;
  sources: number;
}

/** POST /v1/vault/restore: onto a Bevel whose library is new and not yet protected. */
export interface RestoreRequest {
  backup: Backup;
  secret: VaultSecret;
}

// ---- deep research (docs/LIBRARY.md)

/** POST /v1/research/plan → nothing is sent yet: the owner sees the searches and where they go. */
export interface ResearchPlan {
  id: string;
  topic: string;
  queries: string[];
  /** Where the searches would go, for example { name: "Wikipedia", sendsTo: "en.wikipedia.org" }. */
  provider: { name: string; sendsTo: string };
}

export interface ResearchPage {
  id: string;
  title: string;
  url: string;
  site: string;
  chars: number;
  preview: string;
}

/** POST /v1/research/run (the approved queries) → the pages found and read. */
export interface ResearchFindings {
  id: string;
  pages: ResearchPage[];
  /** Searches or pages that failed, in plain words. */
  problems: string[];
}

/** POST /v1/research/save */
export interface ResearchSaveRequest {
  id: string;
  pageIds: string[];
  /** Also have the Bevel write a short report from the kept pages. */
  report: boolean;
}

export interface ResearchSaved {
  collection: { id: string; name: string };
  pages: number;
  report: LibrarySource | null;
}

/** GET /v1/device */
export interface DeviceInfo {
  id: string;
  name: string;
  coreVersion: string;
  apiVersion: number;
  status: DeviceStatus;
  /** True when Bevel Core runs on a test computer instead of Bevel hardware. */
  testMode: boolean;
  model: ModelInfo;
  pack: PackInfo | null;
  /** Everything the Bevel knows: the pack (if any) plus the owner's own notes and files. */
  library: LibraryInfo;
  /** The owner's test recording is on (test computers only). */
  recording?: boolean;
  /** Encryption at rest: "off" (not set up), "locked" (after a restart, until a phone unlocks it), "unlocked". */
  vault: VaultState;
  /** 0–100, or null when there's no battery (test computer). */
  battery: number | null;
}

/** POST /v1/pair (no auth, only while pairing is open) */
export interface PairRequest {
  code: string;
  phoneName: string;
  /**
   * A random id the app keeps for as long as it's installed, even after forgetting a
   * Bevel. When the same phone pairs again, it gets its conversations back.
   */
  installId?: string;
}

/** POST /v1/pair/start: the phone's half of the PAKE (docs/SECURITY.md). */
export interface PairStartRequest {
  sid: string;
  share: string;
}

export interface PairStartResponse {
  share: string;
  proof: string;
}

/** POST /v1/pair/finish: the phone's proof, and its details sealed with the new key. */
export interface PairFinishRequest {
  sid: string;
  proof: string;
  /** Sealed { phoneName, installId? }. */
  details: { n: string; c: string };
}

/** The reply to /v1/pair/finish is a sealed PairResponse. */
export interface PairResponse {
  token: string;
  phoneId: string;
  device: DeviceInfo;
}

/** GET /v1/phones */
export interface PhoneInfo {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt: string | null;
  current: boolean;
  /** False for phones paired before the link was encrypted: they should pair again. */
  encrypted: boolean;
}

/** A knowledge-pack excerpt used to answer. `n` matches citations like [1] in the answer. */
export interface Source {
  n: number;
  title: string;
  file: string;
  heading: string | null;
  snippet: string;
  /** The library source it came from, to open it. */
  sourceId?: string;
  /** For answers from the web: the page's address. */
  url?: string;
  /** The site's small icon as a data: URI, fetched by the Bevel so the phone contacts no one. */
  icon?: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources: Source[];
  createdAt: string;
  stopped: boolean;
  error: string | null;
}

export interface ConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface Conversation extends ConversationSummary {
  messages: Message[];
}

/** GET /v1/updates */
export interface UpdateCheck {
  status: 'up-to-date' | 'available' | 'unavailable';
  installed: string | null;
  latest: string | null;
  notes: string | null;
  checkedAt: string;
  detail: string | null;
  /** Who signed the available update, if it's been checked ("Bevel"). Downloads are checked when they install. */
  signedBy?: string | null;
  /** True when the available update isn't signed (allowed only on a test computer). */
  unsigned?: boolean;
  /** The version before this one, kept on the Bevel, to roll back to. */
  previous?: string | null;
}

/** POST /v1/updates/apply, and POST /v1/updates/rollback */
export interface UpdateApplyResult {
  installed: string;
  pack: PackInfo;
  /** Who signed what was installed, or null when it was unsigned. */
  signedBy?: string | null;
}

/** WebSocket /v1/stream: messages from the app. The first message must be `auth`. */
export type ClientStreamMessage =
  | { type: 'auth'; token: string }
  /**
   * With `history`, the phone keeps the conversation and sends the recent turns; the Bevel
   * answers and stores nothing. Without it (older apps), the Bevel keeps the conversation.
   */
  | { type: 'ask'; requestId: string; text: string; conversationId?: string; history?: HistoryTurn[] }
  | { type: 'cancel'; requestId: string };

/** One earlier turn sent with an ask. The Bevel uses the most recent ones. */
export interface HistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export const HISTORY_MAX_TURNS = 20;
export const HISTORY_TURN_MAX_CHARS = 8000;

/** WebSocket /v1/stream: messages from the device. */
export type ServerStreamMessage =
  | { type: 'ready'; device: DeviceInfo }
  | { type: 'start'; requestId: string; conversationId: string; messageId: string }
  | { type: 'sources'; requestId: string; sources: Source[] }
  | { type: 'token'; requestId: string; text: string }
  | { type: 'done'; requestId: string; messageId: string; stopped: boolean }
  | { type: 'status'; status: DeviceStatus }
  | { type: 'error'; requestId?: string; code: ErrorCode; message: string };

export type ErrorCode =
  | 'unauthorized'
  | 'encryption_required'
  | 'locked'
  | 'clock'
  | 'bad_request'
  | 'not_found'
  | 'model_unavailable'
  | 'no_pack'
  | 'pairing_closed'
  | 'pairing_invalid'
  | 'rate_limited'
  | 'update_failed'
  | 'internal';

/** Every non-2xx HTTP response carries this body. */
export interface ErrorBody {
  error: { code: ErrorCode; message: string };
}
