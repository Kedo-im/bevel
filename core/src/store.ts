import { DatabaseSync } from 'node:sqlite';
import type { ConversationSummary, Message, Source } from '../../shared/protocol.ts';

export interface PhoneRow {
  id: string;
  name: string;
  pairedAt: string;
  lastSeenAt: string | null;
  /** Paired with the encrypted link (it has a pairing key). */
  encrypted: boolean;
}

/**
 * Everything private lives here, on the device: paired phones (token hashes only)
 * and conversations. Uses Node's built-in SQLite, so there are no native add-ons
 * to compile on the device.
 */
export class Store {
  readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS phones (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
        paired_at TEXT NOT NULL, last_seen_at TEXT
      );
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY, phone_id TEXT NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
        title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL, text TEXT NOT NULL, sources TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL, stopped INTEGER NOT NULL DEFAULT 0, error TEXT
      );
      CREATE INDEX IF NOT EXISTS conversations_phone ON conversations(phone_id, updated_at);
      CREATE INDEX IF NOT EXISTS messages_conversation ON messages(conversation_id, created_at);
    `);
    // v0.1 databases: phones gain an install id (hashed) and can be unpaired without
    // losing their conversations.
    const cols = (this.db.prepare('PRAGMA table_info(phones)').all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes('install_hash')) this.db.exec('ALTER TABLE phones ADD COLUMN install_hash TEXT');
    if (!cols.includes('unpaired_at')) this.db.exec('ALTER TABLE phones ADD COLUMN unpaired_at TEXT');
    // The pairing key for the encrypted link (base64). Encrypted at rest later (CLAUDE.md step 9).
    if (!cols.includes('pair_key')) this.db.exec('ALTER TABLE phones ADD COLUMN pair_key TEXT');
    this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS phones_install ON phones(install_hash) WHERE install_hash IS NOT NULL');
  }

  close(): void {
    this.db.close();
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  // ---- phones

  addPhone(p: { id: string; name: string; tokenHash: string; installHash: string | null; pairedAt: string; pairKey?: string | null }): void {
    this.db
      .prepare('INSERT INTO phones (id, name, token_hash, install_hash, paired_at, pair_key) VALUES (?, ?, ?, ?, ?, ?)')
      .run(p.id, p.name, p.tokenHash, p.installHash, p.pairedAt, p.pairKey ?? null);
  }

  /** The pairing key of a paired phone, or null (unknown, unpaired, or paired before encryption). */
  pairKeyOf(id: string): string | null {
    const row = this.db.prepare('SELECT pair_key AS k FROM phones WHERE id = ? AND unpaired_at IS NULL').get(id) as { k: string | null } | undefined;
    return row?.k ?? null;
  }

  /** The phone that paired before with this install id, paired now or not. */
  phoneIdByInstallHash(hash: string): string | null {
    const row = this.db.prepare('SELECT id FROM phones WHERE install_hash = ?').get(hash) as { id: string } | undefined;
    return row?.id ?? null;
  }

  /** Pairs a known phone again with a new token. Its conversations are still there. */
  repairPhone(id: string, p: { name: string; tokenHash: string; pairedAt: string; pairKey?: string | null }): void {
    this.db
      .prepare('UPDATE phones SET name = ?, token_hash = ?, paired_at = ?, pair_key = ?, unpaired_at = NULL, last_seen_at = NULL WHERE id = ?')
      .run(p.name, p.tokenHash, p.pairedAt, p.pairKey ?? null, id);
  }

  phoneByTokenHash(hash: string): PhoneRow | null {
    const row = this.db
      .prepare('SELECT id, name, paired_at AS pairedAt, last_seen_at AS lastSeenAt, pair_key IS NOT NULL AS encrypted FROM phones WHERE token_hash = ? AND unpaired_at IS NULL')
      .get(hash) as PhoneRow | undefined;
    return row ? { ...row, encrypted: !!row.encrypted } : null;
  }

  listPhones(): PhoneRow[] {
    return (
      this.db
        .prepare('SELECT id, name, paired_at AS pairedAt, last_seen_at AS lastSeenAt, pair_key IS NOT NULL AS encrypted FROM phones WHERE unpaired_at IS NULL ORDER BY paired_at')
        .all() as unknown as PhoneRow[]
    ).map((r) => ({ ...r, encrypted: !!r.encrypted }));
  }

  touchPhone(id: string, at: string): void {
    this.db.prepare('UPDATE phones SET last_seen_at = ? WHERE id = ?').run(at, id);
  }

  /**
   * Unpairs a phone: its token stops working at once. The row and its conversations
   * stay, so the same phone gets them back if it pairs again (see installId).
   * The token hash is replaced with a value no token can hash to. A phone without an
   * install id could never claim its conversations again, so those are deleted.
   */
  removePhone(id: string, at: string): boolean {
    const kept = Number(
      this.db
        .prepare("UPDATE phones SET token_hash = 'revoked:' || id, pair_key = NULL, unpaired_at = ? WHERE id = ? AND unpaired_at IS NULL AND install_hash IS NOT NULL")
        .run(at, id).changes,
    );
    const deleted = Number(this.db.prepare('DELETE FROM phones WHERE id = ? AND unpaired_at IS NULL AND install_hash IS NULL').run(id).changes);
    return kept + deleted > 0;
  }

  removeAllPhones(at: string): number {
    const kept = Number(
      this.db.prepare("UPDATE phones SET token_hash = 'revoked:' || id, pair_key = NULL, unpaired_at = ? WHERE unpaired_at IS NULL AND install_hash IS NOT NULL").run(at).changes,
    );
    const deleted = Number(this.db.prepare('DELETE FROM phones WHERE unpaired_at IS NULL AND install_hash IS NULL').run().changes);
    return kept + deleted;
  }

  // ---- conversations

  createConversation(c: { id: string; phoneId: string; title: string; at: string }): void {
    this.db.prepare('INSERT INTO conversations (id, phone_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(c.id, c.phoneId, c.title, c.at, c.at);
  }

  conversationOwner(id: string): string | null {
    const row = this.db.prepare('SELECT phone_id AS phoneId FROM conversations WHERE id = ?').get(id) as { phoneId: string } | undefined;
    return row?.phoneId ?? null;
  }

  listConversations(phoneId: string, limit = 50): ConversationSummary[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.title, c.created_at AS createdAt, c.updated_at AS updatedAt,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messageCount
         FROM conversations c WHERE c.phone_id = ? ORDER BY c.updated_at DESC LIMIT ?`,
      )
      .all(phoneId, limit) as unknown as ConversationSummary[];
    return rows.map((r) => ({ ...r, messageCount: Number(r.messageCount) }));
  }

  getConversationSummary(id: string): ConversationSummary | null {
    const row = this.db
      .prepare(
        `SELECT c.id, c.title, c.created_at AS createdAt, c.updated_at AS updatedAt,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS messageCount
         FROM conversations c WHERE c.id = ?`,
      )
      .get(id) as unknown as ConversationSummary | undefined;
    return row ? { ...row, messageCount: Number(row.messageCount) } : null;
  }

  touchConversation(id: string, at: string): void {
    this.db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(at, id);
  }

  deleteConversation(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id).changes) > 0;
  }

  // ---- messages

  addMessage(conversationId: string, m: Message): void {
    this.db
      .prepare('INSERT INTO messages (id, conversation_id, role, text, sources, created_at, stopped, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(m.id, conversationId, m.role, m.text, JSON.stringify(m.sources), m.createdAt, m.stopped ? 1 : 0, m.error);
  }

  finishMessage(id: string, m: { text: string; sources: Source[]; stopped: boolean; error: string | null }): void {
    this.db
      .prepare('UPDATE messages SET text = ?, sources = ?, stopped = ?, error = ? WHERE id = ?')
      .run(m.text, JSON.stringify(m.sources), m.stopped ? 1 : 0, m.error, id);
  }

  listMessages(conversationId: string): Message[] {
    const rows = this.db
      .prepare('SELECT id, role, text, sources, created_at AS createdAt, stopped, error FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid')
      .all(conversationId) as { id: string; role: 'user' | 'assistant'; text: string; sources: string; createdAt: string; stopped: number; error: string | null }[];
    return rows.map((r) => ({
      id: r.id,
      role: r.role,
      text: r.text,
      sources: JSON.parse(r.sources) as Source[],
      createdAt: r.createdAt,
      stopped: !!r.stopped,
      error: r.error,
    }));
  }
}
