/**
 * The app's view of the Bevel protocol. Types come from shared/protocol.ts (type-only,
 * so the bundler never needs that file). Constants are mirrored here; a Core test
 * checks they match.
 */
export type {
  CategoryInfo,
  DataCategory,
  PrivacyLevel,
  SourceChange,
  CategorySuggestion,
  CategorySuggestions,
  SuggestionDismiss,
  ClientStreamMessage,
  Conversation,
  ConversationSummary,
  DeviceInfo,
  DeviceStatus,
  ErrorBody,
  ErrorCode,
  FileUpload,
  Hello,
  HistoryTurn,
  LibraryAddResult,
  LibraryInfo,
  LibraryList,
  LibrarySource,
  LibrarySourceDetail,
  LibrarySourceKind,
  LinkKind,
  Message,
  NoteDraft,
  NoteDraftRequest,
  NoteInput,
  PackInfo,
  PairFinishRequest,
  PairResponse,
  PairStartRequest,
  PairStartResponse,
  PhoneInfo,
  ServerStreamMessage,
  Source,
  UpdateApplyResult,
  UpdateCheck,
  Backup,
  BriefFact,
  BriefNeed,
  HiddenName,
  LookupBrief,
  LookupBriefRequest,
  LookupAnswer,
  TaskKind,
  CloudAccount,
  Clarify,
  ClarifyQuestion,
  PlanInfo,
  ServiceInfo,
  ServiceUpdate,
  LookupDestination,
  LookupPlan,
  LookupPlanRequest,
  LookupRunRequest,
  ResearchFindings,
  ResearchPage,
  ResearchPlan,
  ResearchSaved,
  RestoreRequest,
  VaultSecret,
  VaultSetupResult,
  VaultState,
  VaultStatus,
} from '../../../shared/protocol.ts';
import type { CategoryInfo, DataCategory } from '../../../shared/protocol.ts';

export const API_VERSION = 2;
export const DEFAULT_PORT = 7337;
export const PAIR_URI_PREFIX = 'bevel://pair';
export const NOTE_MAX_CHARS = 100_000;
export const OWNER_NOTE = 'A note from the owner';
export const HISTORY_MAX_TURNS = 20;
export const HISTORY_TURN_MAX_CHARS = 8000;
export const UPLOAD_MAX_BYTES = 15 * 1024 * 1024;

// My Data (docs/MYDATA.md): mirrors shared/protocol.ts.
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
export const DEFAULT_CATEGORY: DataCategory = 'knowledge';
