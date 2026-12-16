import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { DEFAULT_CATEGORY, type DataCategory } from '../../../shared/protocol.ts';
import { SECRET_CATEGORIES } from './categories.ts';
import type { Chunk } from './chunk.ts';
import type { DocKind } from './reader.ts';
import type { Hit, SearchIndex } from './search.ts';
import { queryTerms } from './text.ts';

/** How a source got into the library. Packs today; notes, chat, files and web come next (docs/LIBRARY.md). */
export type SourceKind = 'pack' | 'file' | 'note' | 'chat' | 'web';

/** The owner's own notes, files and saved chat live in this collection. */
export const OWN_COLLECTION = 'mine';

export interface CollectionRow {
  id: string;
  /** "own" holds the owner's notes and files, "pack" an installed pack, "topic" a learned topic. */
  kind: 'own' | 'pack' | 'topic';
  name: string;
  version: string | null;
  /** The pack's bevel-pack.json, as JSON. */
  manifest: string | null;
  /** Where the pack's original files are kept on the device, for re-indexing. */
  filesDir: string | null;
  installedAt: string;
}

export interface NewSource {
  kind: SourceKind;
  /** File path inside a pack, a URL, or a short description of where it came from. */
  origin: string;
  title: string;
  docKind: DocKind;
  chars: number;
}

export interface SourceRow {
  id: number;
  kind: SourceKind;
  origin: string;
  title: string;
  docKind: DocKind;
  chars: number;
  addedAt: string;
  updatedAt: string;
  collectionId: string;
  collectionName: string;
  collectionKind: CollectionRow['kind'];
  excerpts: number;
  /** A note's text as written. Null for other kinds. */
  body: string | null;
  /** The original file on the device, for uploaded files. */
  filePath: string | null;
  category: DataCategory;
}

const SOURCE_SELECT = `
  SELECT s.id, s.kind, s.origin, s.title, s.doc_kind AS docKind, s.chars, s.added_at AS addedAt, s.updated_at AS updatedAt,
         s.collection_id AS collectionId, c.name AS collectionName, c.kind AS collectionKind,
         (SELECT COUNT(*) FROM chunks k WHERE k.source_id = s.id) AS excerpts, s.body, s.file_path AS filePath, s.category
  FROM sources s JOIN collections c ON c.id = s.collection_id`;

const SCHEMA_VERSION = 1;

/**
 * The knowledge library: one SQLite file on the device. Sources belong to collections,
 * excerpts (chunks) belong to sources, and every excerpt has a full-text entry and,
 * when an embedding model is set, an int8 vector. Search reads keywords from disk
 * (FTS5) and compares vectors held in memory, so it stays fast as the library grows.
 */
export class Library implements SearchIndex {
  readonly db: DatabaseSync;
  private readonly embedModel: string | null;
  private rowids = new Int32Array(0);
  private vectors = new Int8Array(0);
  private scales = new Float32Array(0);
  private dims = 0;
  private chunkCount = 0;
  private vectorsReady = false;
  private readonly ftsQuery: StatementSync;
  private readonly chunkByRowid: StatementSync;

  /** Called after every committed write, so an encrypted library can record the change. */
  onWrite: (() => void) | null = null;

  /**
   * True when opening added a column. An encrypted library must then save a new snapshot
   * before its next change: the log doesn't record new columns, so an old snapshot plus
   * changes made with the column couldn't be replayed.
   */
  readonly migrated: boolean;

  /**
   * Opens a library file, or a database already open (an encrypted library is decrypted
   * into memory and handed over this way, see sealed.ts).
   */
  constructor(source: string | DatabaseSync, embedModel: string | null) {
    this.embedModel = embedModel;
    this.db = typeof source === 'string' ? new DatabaseSync(source) : source;
    if (typeof source === 'string' && source !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, version TEXT,
        manifest TEXT, files_dir TEXT, installed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sources (
        id INTEGER PRIMARY KEY, collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        kind TEXT NOT NULL, origin TEXT NOT NULL, title TEXT NOT NULL, doc_kind TEXT NOT NULL,
        chars INTEGER NOT NULL, added_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        body TEXT, file_path TEXT, category TEXT NOT NULL DEFAULT '${DEFAULT_CATEGORY}'
      );
      CREATE TABLE IF NOT EXISTS chunks (
        rowid INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
        ord INTEGER NOT NULL, title TEXT NOT NULL, heading TEXT, text TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vectors (
        chunk_rowid INTEGER PRIMARY KEY REFERENCES chunks(rowid) ON DELETE CASCADE,
        model TEXT NOT NULL, dims INTEGER NOT NULL, scale REAL NOT NULL, data BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS sources_collection ON sources(collection_id);
      CREATE INDEX IF NOT EXISTS chunks_source ON chunks(source_id, ord);
      CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
        title, heading, text, content='chunks', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2'
      );
      CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
        INSERT INTO chunks_fts(rowid, title, heading, text) VALUES (new.rowid, new.title, new.heading, new.text);
      END;
      CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
        INSERT INTO chunks_fts(chunks_fts, rowid, title, heading, text) VALUES ('delete', old.rowid, old.title, old.heading, old.text);
      END;
    `);
    // Columns added after the first library schema.
    const cols = (this.db.prepare('PRAGMA table_info(sources)').all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes('body')) this.db.exec('ALTER TABLE sources ADD COLUMN body TEXT');
    if (!cols.includes('file_path')) this.db.exec('ALTER TABLE sources ADD COLUMN file_path TEXT');
    // My Data (docs/MYDATA.md): everything there before starts in Knowledge.
    if (!cols.includes('category')) this.db.exec(`ALTER TABLE sources ADD COLUMN category TEXT NOT NULL DEFAULT '${DEFAULT_CATEGORY}'`);
    this.migrated = ['body', 'file_path', 'category'].some((c) => !cols.includes(c));
    this.db.prepare('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)').run('schema', String(SCHEMA_VERSION));
    this.ftsQuery = this.db.prepare('SELECT rowid, -bm25(chunks_fts) AS score FROM chunks_fts WHERE chunks_fts MATCH ? ORDER BY score DESC LIMIT 200');
    this.chunkByRowid = this.db.prepare(
      `SELECT c.rowid, c.title, c.heading, c.text, s.origin AS file, s.id AS sourceId, c.ord, s.category
       FROM chunks c JOIN sources s ON s.id = c.source_id WHERE c.rowid = ?`,
    );
    this.loadVectors();
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  getMeta(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
    this.onWrite?.();
  }

  get size(): number {
    return this.chunkCount;
  }

  /** True when every excerpt has a vector from the embedding model questions will use. */
  get hasVectors(): boolean {
    return this.vectorsReady;
  }

  // ---- collections

  collection(id: string): CollectionRow | null {
    const row = this.db
      .prepare('SELECT id, kind, name, version, manifest, files_dir AS filesDir, installed_at AS installedAt FROM collections WHERE id = ?')
      .get(id) as CollectionRow | undefined;
    return row ? { ...row } : null;
  }

  /** The installed pack. Bevel has at most one for now. */
  activePack(): CollectionRow | null {
    const row = this.db
      .prepare(
        "SELECT id, kind, name, version, manifest, files_dir AS filesDir, installed_at AS installedAt FROM collections WHERE kind = 'pack' ORDER BY installed_at DESC LIMIT 1",
      )
      .get() as CollectionRow | undefined;
    return row ? { ...row } : null;
  }

  counts(collectionId: string): { sources: number; chunks: number } {
    const r = this.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM sources WHERE collection_id = ?) AS sources,
                (SELECT COUNT(*) FROM chunks c JOIN sources s ON s.id = c.source_id WHERE s.collection_id = ?) AS chunks`,
      )
      .get(collectionId, collectionId) as { sources: number; chunks: number };
    return { sources: Number(r.sources), chunks: Number(r.chunks) };
  }

  /**
   * Replaces a collection and everything in it, in one transaction: readers see the old
   * contents or the new, never a mix. Packs and their updates install this way.
   * `vectors[i]` belongs to `chunks[i]`; `chunks[i].file` names its source's origin.
   */
  replaceCollection(
    c: Omit<CollectionRow, 'installedAt'>,
    sources: NewSource[],
    chunks: Chunk[],
    vectors: ArrayLike<number>[] | null,
    embedModel: string | null,
  ): void {
    const at = new Date().toISOString();
    const insertSource = this.db.prepare(
      'INSERT INTO sources (collection_id, kind, origin, title, doc_kind, chars, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    const insertChunk = this.db.prepare('INSERT INTO chunks (source_id, ord, title, heading, text) VALUES (?, ?, ?, ?, ?)');
    const insertVector = this.db.prepare('INSERT INTO vectors (chunk_rowid, model, dims, scale, data) VALUES (?, ?, ?, ?, ?)');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.deleteCollectionRows(c.id);
      this.db
        .prepare('INSERT INTO collections (id, kind, name, version, manifest, files_dir, installed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(c.id, c.kind, c.name, c.version, c.manifest, c.filesDir, at);
      const sourceIds = new Map<string, number>();
      for (const s of sources) {
        const r = insertSource.run(c.id, s.kind, s.origin, s.title, s.docKind, s.chars, at, at);
        sourceIds.set(s.origin, Number(r.lastInsertRowid));
      }
      const ord = new Map<number, number>();
      chunks.forEach((ch, i) => {
        const sourceId = sourceIds.get(ch.file);
        if (sourceId === undefined) throw new Error(`Excerpt from ${ch.file} has no source.`);
        const n = ord.get(sourceId) ?? 0;
        ord.set(sourceId, n + 1);
        const r = insertChunk.run(sourceId, n, ch.title, ch.heading, ch.text);
        const v = vectors?.[i];
        if (v && embedModel) {
          const q = quantize(v);
          insertVector.run(Number(r.lastInsertRowid), embedModel, v.length, q.scale, q.data);
        }
      });
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.loadVectors();
    this.onWrite?.();
  }

  removeCollection(id: string): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    let removed = false;
    try {
      removed = this.deleteCollectionRows(id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.loadVectors();
    this.onWrite?.();
    return removed;
  }

  private deleteCollectionRows(id: string): boolean {
    // Delete children explicitly so the full-text triggers run for every excerpt.
    this.db.prepare('DELETE FROM vectors WHERE chunk_rowid IN (SELECT c.rowid FROM chunks c JOIN sources s ON s.id = c.source_id WHERE s.collection_id = ?)').run(id);
    this.db.prepare('DELETE FROM chunks WHERE source_id IN (SELECT id FROM sources WHERE collection_id = ?)').run(id);
    this.db.prepare('DELETE FROM sources WHERE collection_id = ?').run(id);
    return Number(this.db.prepare('DELETE FROM collections WHERE id = ?').run(id).changes) > 0;
  }

  // ---- sources: the owner's notes and files

  /** Every source, newest first. */
  listSources(): SourceRow[] {
    return (this.db.prepare(`${SOURCE_SELECT} ORDER BY s.updated_at DESC, s.id DESC`).all() as unknown as SourceRow[]).map(cleanSource);
  }

  source(id: number): SourceRow | null {
    const row = this.db.prepare(`${SOURCE_SELECT} WHERE s.id = ?`).get(id) as SourceRow | undefined;
    return row ? cleanSource(row) : null;
  }

  /** The text of a source, put back together from its excerpts (a note's own text when it has one). */
  sourceText(id: number): string {
    const src = this.source(id);
    if (!src) return '';
    if (src.body !== null) return src.body;
    const rows = this.db.prepare('SELECT heading, text FROM chunks WHERE source_id = ? ORDER BY ord').all(id) as { heading: string | null; text: string }[];
    let last: string | null = null;
    return rows
      .map((r) => {
        const head = r.heading && r.heading !== last ? `## ${r.heading}\n\n` : '';
        last = r.heading;
        return head + r.text;
      })
      .join('\n\n');
  }

  /** How many sources each category holds. Categories with none are left out. */
  categoryCounts(): Map<DataCategory, number> {
    const rows = this.db.prepare('SELECT category, COUNT(*) AS n FROM sources GROUP BY category').all() as { category: DataCategory; n: number }[];
    return new Map(rows.map((r) => [r.category, Number(r.n)]));
  }

  /** Moves a source to another category. Its excerpts and vectors stay as they are. */
  setCategory(id: number, category: DataCategory): boolean {
    const changed = Number(this.db.prepare('UPDATE sources SET category = ? WHERE id = ?').run(category, id).changes) === 1;
    if (changed) this.onWrite?.();
    return changed;
  }

  totals(): { sources: number; excerpts: number } {
    const r = this.db.prepare('SELECT (SELECT COUNT(*) FROM sources) AS sources, (SELECT COUNT(*) FROM chunks) AS excerpts').get() as { sources: number; excerpts: number };
    return { sources: Number(r.sources), excerpts: Number(r.excerpts) };
  }

  /**
   * Adds one source to the owner's own collection, with its excerpts and vectors,
   * in one transaction. Returns the new source's id.
   */
  addSource(
    s: { kind: SourceKind; origin: string; title: string; docKind: DocKind; chars: number; body: string | null; filePath: string | null; category?: DataCategory },
    chunks: Chunk[],
    vectors: ArrayLike<number>[] | null,
    embedModel: string | null,
    /** Where it goes: the owner's own collection by default, or a topic (deep research). */
    collection: { id: string; name: string; kind: 'own' | 'topic' } = { id: OWN_COLLECTION, name: 'My library', kind: 'own' },
  ): number {
    const at = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    let id: number;
    try {
      this.db
        .prepare('INSERT OR IGNORE INTO collections (id, kind, name, version, manifest, files_dir, installed_at) VALUES (?, ?, ?, NULL, NULL, NULL, ?)')
        .run(collection.id, collection.kind, collection.name, at);
      id = Number(
        this.db
          .prepare(
            'INSERT INTO sources (collection_id, kind, origin, title, doc_kind, chars, added_at, updated_at, body, file_path, category) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(collection.id, s.kind, s.origin, s.title, s.docKind, s.chars, at, at, s.body, s.filePath, s.category ?? DEFAULT_CATEGORY).lastInsertRowid,
      );
      this.insertChunks(id, chunks, vectors, embedModel);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.loadVectors();
    this.onWrite?.();
    return id;
  }

  /** Replaces a source's text and excerpts, keeping its id (editing a note). */
  updateSource(id: number, s: { title: string; chars: number; body: string | null }, chunks: Chunk[], vectors: ArrayLike<number>[] | null, embedModel: string | null): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.deleteSourceChunks(id);
      this.db.prepare('UPDATE sources SET title = ?, chars = ?, body = ?, updated_at = ? WHERE id = ?').run(s.title, s.chars, s.body, new Date().toISOString(), id);
      this.insertChunks(id, chunks, vectors, embedModel);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.loadVectors();
    this.onWrite?.();
  }

  /** Deletes a source and everything derived from it. Returns the deleted row, or null. */
  removeSource(id: number): SourceRow | null {
    const row = this.source(id);
    if (!row) return null;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.deleteSourceChunks(id);
      this.db.prepare('DELETE FROM sources WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.loadVectors();
    this.onWrite?.();
    return row;
  }

  private insertChunks(sourceId: number, chunks: Chunk[], vectors: ArrayLike<number>[] | null, embedModel: string | null): void {
    const insertChunk = this.db.prepare('INSERT INTO chunks (source_id, ord, title, heading, text) VALUES (?, ?, ?, ?, ?)');
    const insertVector = this.db.prepare('INSERT INTO vectors (chunk_rowid, model, dims, scale, data) VALUES (?, ?, ?, ?, ?)');
    chunks.forEach((ch, i) => {
      const r = insertChunk.run(sourceId, i, ch.title, ch.heading, ch.text);
      const v = vectors?.[i];
      if (v && embedModel) {
        const q = quantize(v);
        insertVector.run(Number(r.lastInsertRowid), embedModel, v.length, q.scale, q.data);
      }
    });
  }

  private deleteSourceChunks(sourceId: number): void {
    this.db.prepare('DELETE FROM vectors WHERE chunk_rowid IN (SELECT rowid FROM chunks WHERE source_id = ?)').run(sourceId);
    this.db.prepare('DELETE FROM chunks WHERE source_id = ?').run(sourceId);
  }

  // ---- search

  /**
   * Hybrid search: BM25 keyword scores from FTS5, blended with vector similarity when
   * the library's vectors match the current embedding model. Exact words (names,
   * numbers, part codes) still win even with vectors.
   */
  search(query: string, queryVector: ArrayLike<number> | null, k: number): Hit[] {
    const keyword = new Map<number, number>();
    const terms = queryTerms(query);
    if (terms.length) {
      const match = terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(' OR ');
      for (const r of this.ftsQuery.all(match) as { rowid: number; score: number }[]) keyword.set(Number(r.rowid), r.score);
    }
    const maxKw = Math.max(0, ...keyword.values());
    const kwNorm = (rowid: number) => (maxKw > 0 ? (keyword.get(rowid) ?? 0) / maxKw : 0);

    const scored: { rowid: number; score: number; sim?: number }[] = [];
    const useVectors = !!queryVector && this.vectorsReady && queryVector.length === this.dims;
    if (useVectors) {
      const q = unit(queryVector);
      const d = this.dims;
      for (let r = 0; r < this.rowids.length; r++) {
        let dot = 0;
        const o = r * d;
        for (let i = 0; i < d; i++) dot += this.vectors[o + i] * q[i];
        const sim = dot * this.scales[r];
        const rowid = this.rowids[r];
        const hasKw = keyword.has(rowid);
        if (sim > 0.25 || hasKw) scored.push({ rowid, score: 0.65 * sim + 0.35 * kwNorm(rowid), sim });
      }
    } else {
      for (const rowid of keyword.keys()) scored.push({ rowid, score: kwNorm(rowid) });
    }
    scored.sort((a, b) => b.score - a.score);
    const hits: Hit[] = [];
    for (const { rowid, score, sim } of scored) {
      if (hits.length >= k) break;
      const c = this.chunkByRowid.get(rowid) as { title: string; heading: string | null; text: string; file: string; sourceId: number; ord: number; category: DataCategory };
      // Passwords are never found, so they can't reach an answer or leave the Bevel.
      if (SECRET_CATEGORIES.includes(c.category)) continue;
      hits.push({ chunk: { id: `${c.sourceId}-${c.ord}`, file: c.file, title: c.title, heading: c.heading, text: c.text, category: c.category }, score, ...(sim === undefined ? {} : { similarity: sim }) });
    }
    return hits;
  }

  /** How many of the owner's sources mention each phrase, most first. Those with none are left out. */
  mentions(phrases: readonly string[]): { phrase: string; sources: number }[] {
    const q = this.db.prepare(
      `SELECT COUNT(DISTINCT c.source_id) AS n FROM chunks_fts f JOIN chunks c ON c.rowid = f.rowid JOIN sources s ON s.id = c.source_id
       WHERE chunks_fts MATCH ? AND s.category NOT IN (${SECRET_CATEGORIES.map(() => '?').join(', ')})`,
    );
    return phrases
      .map((phrase) => ({ phrase, sources: Number((q.get(`"${phrase.replace(/"/g, '""')}"`, ...SECRET_CATEGORIES) as { n: number }).n) }))
      .filter((m) => m.sources > 0)
      .sort((a, b) => b.sources - a.sources);
  }

  /** Loads every vector into one Int8Array: about 77 MB for 100,000 excerpts of 768 dimensions. */
  private loadVectors(): void {
    this.chunkCount = Number((this.db.prepare('SELECT COUNT(*) AS n FROM chunks').get() as { n: number }).n);
    const rows = this.embedModel
      ? (this.db.prepare('SELECT chunk_rowid AS rowid, dims, scale, data FROM vectors WHERE model = ? ORDER BY chunk_rowid').all(this.embedModel) as {
          rowid: number;
          dims: number;
          scale: number;
          data: Uint8Array;
        }[])
      : [];
    const dims = rows[0]?.dims ?? 0;
    const usable = rows.filter((r) => r.dims === dims);
    this.dims = dims;
    this.rowids = new Int32Array(usable.length);
    this.scales = new Float32Array(usable.length);
    this.vectors = new Int8Array(usable.length * dims);
    usable.forEach((r, i) => {
      this.rowids[i] = Number(r.rowid);
      this.scales[i] = r.scale;
      this.vectors.set(new Int8Array(r.data.buffer, r.data.byteOffset, dims), i * dims);
    });
    this.vectorsReady = this.chunkCount > 0 && usable.length === this.chunkCount;
  }
}

function cleanSource(r: SourceRow): SourceRow {
  return { ...r, id: Number(r.id), chars: Number(r.chars), excerpts: Number(r.excerpts) };
}

/** Normalises to unit length, then stores each value as int8 with one scale per vector. */
export function quantize(v: ArrayLike<number>): { scale: number; data: Int8Array } {
  const u = unit(v);
  let max = 0;
  for (let i = 0; i < u.length; i++) max = Math.max(max, Math.abs(u[i]));
  const scale = max / 127 || 1;
  const data = new Int8Array(u.length);
  for (let i = 0; i < u.length; i++) data[i] = Math.round(u[i] / scale);
  return { scale, data };
}

function unit(v: ArrayLike<number>): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  const inv = n ? 1 / Math.sqrt(n) : 0;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] * inv;
  return out;
}
