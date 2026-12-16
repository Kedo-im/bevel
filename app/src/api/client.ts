import { BevelError, createLink, type BevelLink } from './link.ts';
import type {
  DataCategory,
  LibrarySource,
  SourceChange,
  CategorySuggestions,
  SuggestionDismiss,
  Conversation,
  ConversationSummary,
  DeviceInfo,
  DeviceStatus,
  FileUpload,
  Hello,
  HistoryTurn,
  LibraryAddResult,
  LibraryList,
  LibrarySourceDetail,
  LinkKind,
  NoteDraft,
  NoteDraftRequest,
  NoteInput,
  PhoneInfo,
  ServerStreamMessage,
  Source,
  UpdateApplyResult,
  UpdateCheck,
  Backup,
  LookupAnswer,
  LookupBrief,
  LookupBriefRequest,
  TaskKind,
  Clarify,
  PlanInfo,
  ServiceInfo,
  ServiceUpdate,
  LookupPlan,
  LookupPlanRequest,
  LookupRunRequest,
  ResearchFindings,
  ResearchPlan,
  ResearchSaved,
  VaultSetupResult,
  VaultStatus,
} from './protocol.ts';
import { keyToBase64, sealToExchange } from '../../../shared/secure.ts';

/** What the phone remembers about its Bevel (kept in secure storage). */
export interface SavedDevice {
  id: string;
  name: string;
  host: string;
  port: number;
  token: string;
  phoneId: string;
  /** The pairing key for the encrypted link (base64). Missing for phones paired before version 2. */
  key?: string;
  link: LinkKind;
  pairedAt: string;
}

export interface AskHandlers {
  onStart?(e: { conversationId: string; messageId: string }): void;
  onSources?(sources: Source[]): void;
  onToken?(text: string): void;
  onDone?(e: { messageId: string; stopped: boolean }): void;
  onError?(err: BevelError): void;
  onStatus?(status: DeviceStatus): void;
}

export interface AskHandle {
  cancel(): void;
  /** Settles after done or error. Never rejects. */
  finished: Promise<void>;
}

let counter = 0;
const requestId = () => `rq_${Date.now().toString(36)}_${(counter++).toString(36)}`;

/** Everything the app can ask of a Bevel. Plain TypeScript, so Core's tests run it too. */
export class BevelClient {
  readonly link: BevelLink;
  private readonly token: string;

  constructor(link: BevelLink, token: string) {
    this.link = link;
    this.token = token;
  }

  static forDevice(d: SavedDevice): BevelClient {
    const c = new BevelClient(createLink(d), d.token);
    c.phoneId = d.phoneId;
    return c;
  }

  /** This phone's id on the Bevel (set by forDevice); secrets for the vault are bound to it. */
  phoneId = '';

  // ---- encryption at rest (docs/SECURITY.md)

  vault(): Promise<VaultStatus> {
    return this.link.request('GET', '/v1/vault');
  }

  /** Seals a secret to the Bevel's key for this run, so even recorded traffic can't reveal it later. */
  private async vaultSecret(what: string, value: Record<string, string>) {
    const status = await this.vault();
    return sealToExchange(status.exchangeKey, `bevel-vault-v1|${what}|${this.phoneId}`, value);
  }

  /** Starts turning on encryption at rest. Returns the recovery key, shown once; nothing is encrypted until vaultConfirm. */
  async vaultSetup(unlockSecret: Uint8Array): Promise<VaultSetupResult> {
    return this.link.request('POST', '/v1/vault/setup', await this.vaultSecret('setup', { u: keyToBase64(unlockSecret) }), { timeoutMs: 120_000 });
  }

  /** Once the owner has saved the recovery key: encrypts the library. */
  async vaultConfirm(unlockSecret: Uint8Array, recoveryKey: string): Promise<VaultStatus> {
    return this.link.request('POST', '/v1/vault/confirm', await this.vaultSecret('confirm', { u: keyToBase64(unlockSecret), recoveryKey }), { timeoutMs: 5 * 60_000 });
  }

  async vaultUnlock(unlockSecret: Uint8Array): Promise<VaultStatus> {
    return this.link.request('POST', '/v1/vault/unlock', await this.vaultSecret('unlock', { u: keyToBase64(unlockSecret) }), { timeoutMs: 60_000 });
  }

  async vaultRecover(unlockSecret: Uint8Array, recoveryKey: string): Promise<VaultStatus> {
    return this.link.request('POST', '/v1/vault/recover', await this.vaultSecret('recover', { u: keyToBase64(unlockSecret), recoveryKey }), { timeoutMs: 60_000 });
  }

  async vaultEnroll(unlockSecret: Uint8Array): Promise<VaultStatus> {
    return this.link.request('POST', '/v1/vault/enroll', await this.vaultSecret('enroll', { u: keyToBase64(unlockSecret) }));
  }

  backup(): Promise<Backup> {
    return this.link.request('POST', '/v1/vault/backup', undefined, { timeoutMs: 5 * 60_000 });
  }

  async restore(backup: Backup, unlockSecret: Uint8Array, recoveryKey: string): Promise<VaultStatus> {
    const secret = await this.vaultSecret('restore', { u: keyToBase64(unlockSecret), recoveryKey });
    return this.link.request('POST', '/v1/vault/restore', { backup, secret }, { timeoutMs: 5 * 60_000 });
  }

  hello(): Promise<Hello> {
    return this.link.request('GET', '/v1/hello', undefined, { auth: false, timeoutMs: 4000 });
  }

  device(): Promise<DeviceInfo> {
    return this.link.request('GET', '/v1/device', undefined, { timeoutMs: 6000 });
  }

  conversations(): Promise<ConversationSummary[]> {
    return this.link.request('GET', '/v1/conversations');
  }

  conversation(id: string): Promise<Conversation> {
    return this.link.request('GET', `/v1/conversations/${encodeURIComponent(id)}`);
  }

  deleteConversation(id: string): Promise<void> {
    return this.link.request('DELETE', `/v1/conversations/${encodeURIComponent(id)}`);
  }

  phones(): Promise<PhoneInfo[]> {
    return this.link.request('GET', '/v1/phones');
  }

  removePhone(id: string): Promise<void> {
    return this.link.request('DELETE', `/v1/phones/${encodeURIComponent(id)}`);
  }

  unpair(): Promise<void> {
    return this.link.request('POST', '/v1/unpair');
  }

  library(): Promise<LibraryList> {
    return this.link.request('GET', '/v1/library');
  }

  librarySource(id: string): Promise<LibrarySourceDetail> {
    return this.link.request('GET', `/v1/library/sources/${encodeURIComponent(id)}`);
  }

  /** Asks the Bevel to turn an answer into a note worth keeping. Falls back to the plain answer on the Bevel's side. */
  draftNote(question: string, answer: string): Promise<NoteDraft> {
    return this.link.request('POST', '/v1/library/draft', { question, answer } satisfies NoteDraftRequest, { timeoutMs: 60_000 });
  }

  /** Asks the Bevel to turn a whole conversation into one note. */
  draftConversation(conversation: HistoryTurn[]): Promise<NoteDraft> {
    return this.link.request('POST', '/v1/library/draft', { conversation } satisfies NoteDraftRequest, { timeoutMs: 90_000 });
  }

  addNote(note: NoteInput): Promise<LibraryAddResult> {
    return this.link.request('POST', '/v1/library/notes', note, { timeoutMs: 60_000 });
  }

  updateNote(id: string, note: NoteInput): Promise<LibraryAddResult> {
    return this.link.request('PUT', `/v1/library/notes/${encodeURIComponent(id)}`, note, { timeoutMs: 60_000 });
  }

  /** Uploads a file: `data` is its contents, base64-encoded. Reading and embedding can take a while. */
  addFile(name: string, data: string, category?: DataCategory): Promise<LibraryAddResult> {
    return this.link.request('POST', '/v1/library/files', { name, data, ...(category ? { category } : {}) } satisfies FileUpload, { timeoutMs: 5 * 60_000 });
  }

  /** "Sort your data": sources in Knowledge that seem to belong elsewhere. */
  categorySuggestions(): Promise<CategorySuggestions> {
    return this.link.request('GET', '/v1/library/suggestions');
  }

  /** "Keep in Knowledge": not suggested again. */
  dismissSuggestions(sourceIds: string[]): Promise<void> {
    return this.link.request('POST', '/v1/library/suggestions/dismiss', { sourceIds } satisfies SuggestionDismiss);
  }

  /** Moves a source to another My Data category. */
  moveSource(id: string, category: DataCategory): Promise<LibrarySource> {
    return this.link.request('PATCH', `/v1/library/sources/${encodeURIComponent(id)}`, { category } satisfies SourceChange);
  }

  removeSource(id: string): Promise<void> {
    return this.link.request('DELETE', `/v1/library/sources/${encodeURIComponent(id)}`);
  }

  checkUpdates(): Promise<UpdateCheck> {
    return this.link.request('GET', '/v1/updates', undefined, { timeoutMs: 20_000 });
  }

  applyUpdate(): Promise<UpdateApplyResult> {
    return this.link.request('POST', '/v1/updates/apply', undefined, { timeoutMs: 10 * 60_000 });
  }

  plan(): Promise<PlanInfo> {
    return this.link.request('GET', '/v1/plan');
  }

  /** The page to subscribe on. Payment happens there, never in the app. */
  checkout(): Promise<{ url: string }> {
    return this.link.request('POST', '/v1/plan/checkout', {}, { timeoutMs: 70_000 });
  }

  /** Stripe's page to change the card or cancel. */
  billingPortal(): Promise<{ url: string }> {
    return this.link.request('POST', '/v1/plan/portal', {}, { timeoutMs: 30_000 });
  }

  services(): Promise<ServiceInfo[]> {
    return this.link.request('GET', '/v1/services');
  }

  setService(id: string, update: ServiceUpdate): Promise<ServiceInfo[]> {
    return this.link.request('PUT', `/v1/services/${encodeURIComponent(id)}`, update, { timeoutMs: 45_000 });
  }

  removeService(id: string): Promise<ServiceInfo[]> {
    return this.link.request('DELETE', `/v1/services/${encodeURIComponent(id)}`);
  }

  /** Takes the added collection out of the library. The owner's own notes and files stay. */
  removePack(): Promise<void> {
    return this.link.request('DELETE', '/v1/pack');
  }

  /** Test computers only. Off deletes what was recorded. */
  setRecording(on: boolean): Promise<{ on: boolean }> {
    return this.link.request('PUT', '/v1/recording', { on });
  }

  // ---- look further: nothing is sent until the owner approves the words

  /** What to ask the owner first. Decided on the Bevel; nothing is sent outside. */
  clarify(question: string, earlier?: string, region?: string, looking?: boolean, after?: TaskKind): Promise<Clarify> {
    return this.link.request('POST', '/v1/clarify', { question, earlier, region, looking, after }, { timeoutMs: 20_000 });
  }

  /** What Advanced AI needs, found on the Bevel with names hidden. Sends only the request. */
  lookupBrief(req: LookupBriefRequest): Promise<LookupBrief> {
    return this.link.request('POST', '/v1/lookup/brief', req, { timeoutMs: 2 * 60_000 });
  }

  lookupPlan(req: LookupPlanRequest): Promise<LookupPlan> {
    return this.link.request('POST', '/v1/lookup/plan', req, { timeoutMs: 90_000 });
  }

  lookupRun(req: LookupRunRequest): Promise<LookupAnswer> {
    return this.link.request('POST', '/v1/lookup/run', req, { timeoutMs: 4 * 60_000 });
  }

  // ---- deep research: nothing is searched until the owner approves the plan

  researchPlan(topic: string): Promise<ResearchPlan> {
    return this.link.request('POST', '/v1/research/plan', { topic }, { timeoutMs: 90_000 });
  }

  researchRun(id: string, queries: string[]): Promise<ResearchFindings> {
    return this.link.request('POST', '/v1/research/run', { id, queries }, { timeoutMs: 4 * 60_000 });
  }

  researchSave(id: string, pageIds: string[], report: boolean): Promise<ResearchSaved> {
    return this.link.request('POST', '/v1/research/save', { id, pageIds, report }, { timeoutMs: 5 * 60_000 });
  }

  /** Goes back to the version installed before the last update (kept on the Bevel). */
  rollbackUpdate(): Promise<UpdateApplyResult> {
    return this.link.request('POST', '/v1/updates/rollback', undefined, { timeoutMs: 10 * 60_000 });
  }

  /**
   * Asks a question and streams the answer. Pass `history` (the recent turns, oldest first)
   * when the phone keeps the conversation: the Bevel then stores nothing. Without it, the
   * Bevel keeps the conversation (omit conversationId to start a new one).
   */
  ask(text: string, conversationId: string | undefined, h: AskHandlers, history?: HistoryTurn[]): AskHandle {
    const id = requestId();
    let settled = false;
    let settle!: () => void;
    const finished = new Promise<void>((r) => (settle = r));
    const end = (err: BevelError | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(readyTimer);
      if (err) h.onError?.(err);
      stream.close();
      settle();
    };

    const stream = this.link.openStream({
      onOpen: () => stream.send({ type: 'auth', token: this.token }),
      onMessage: (m: ServerStreamMessage) => {
        switch (m.type) {
          case 'ready':
            clearTimeout(readyTimer);
            stream.send({ type: 'ask', requestId: id, text, ...(conversationId ? { conversationId } : {}), ...(history ? { history } : {}) });
            break;
          case 'status':
            h.onStatus?.(m.status);
            break;
          case 'start':
            if (m.requestId === id) h.onStart?.({ conversationId: m.conversationId, messageId: m.messageId });
            break;
          case 'sources':
            if (m.requestId === id) h.onSources?.(m.sources);
            break;
          case 'token':
            if (m.requestId === id) h.onToken?.(m.text);
            break;
          case 'done':
            if (m.requestId !== id) break;
            h.onDone?.({ messageId: m.messageId, stopped: m.stopped });
            end(null);
            break;
          case 'error':
            if (m.requestId && m.requestId !== id) break;
            end(new BevelError(m.code, m.message));
            break;
        }
      },
      onClose: (err) => end(err ?? (settled ? null : new BevelError('connection_lost', 'Lost the connection to your Bevel.'))),
    });

    const readyTimer = setTimeout(() => end(new BevelError('timeout', 'Your Bevel didn’t answer. Is it on and nearby?')), 8000);

    return {
      cancel: () => {
        if (!settled) stream.send({ type: 'cancel', requestId: id });
      },
      finished,
    };
  }
}

export { BevelError };
