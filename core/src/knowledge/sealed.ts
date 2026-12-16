import { closeSync, existsSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { DatabaseSync, type Session } from 'node:sqlite';
import { openBytes, randomId, sealBytes } from '../../../shared/secure.ts';

/**
 * The library, encrypted at rest (docs/SECURITY.md). On disk it's two files, both sealed
 * with the data key:
 *
 * - `library.snapshot`: the whole database at some point.
 * - `library.log`: every change since, one sealed SQLite changeset per write.
 *
 * While the Bevel is unlocked the database lives only in memory. Each write appends one
 * small record; when the log grows, a new snapshot replaces both.
 */
export const SNAPSHOT = 'library.snapshot';
export const LOG = 'library.log';
const MAGIC = 'BVL1';

/**
 * Loads database bytes into memory. A copy of a WAL-mode file still says "WAL" in its
 * header (bytes 18 and 19), and an in-memory database can't have a WAL file, so it's
 * marked as an ordinary rollback-journal database first.
 */
export function memoryDb(bytes: Uint8Array): DatabaseSync {
  const copy = Uint8Array.from(bytes);
  if (copy.length > 19 && copy[18] === 2) {
    copy[18] = 1;
    copy[19] = 1;
  }
  const db = new DatabaseSync(':memory:');
  db.deserialize(copy);
  return db;
}

export function sealedLibraryExists(dataDir: string): boolean {
  return existsSync(join(dataDir, SNAPSHOT));
}

export class SealedLibrary {
  readonly db: DatabaseSync;
  private readonly dataDir: string;
  private readonly key: Uint8Array;
  private generation: string;
  private seq = 0;
  private session: Session;

  private constructor(dataDir: string, key: Uint8Array, db: DatabaseSync, generation: string, seq: number) {
    this.dataDir = dataDir;
    this.key = key;
    this.db = db;
    this.generation = generation;
    this.seq = seq;
    this.session = db.createSession();
  }

  /** Encrypts a database (for example, the old unencrypted library.db) and opens it from memory. */
  static create(dataDir: string, key: Uint8Array, db: DatabaseSync): SealedLibrary {
    const mem = memoryDb(db.serialize());
    const generation = randomId();
    writeSnapshot(dataDir, key, generation, mem);
    writeAtomic(join(dataDir, LOG), new Uint8Array(0));
    return new SealedLibrary(dataDir, key, mem, generation, 0);
  }

  /** Decrypts the snapshot and replays the log into a database in memory. */
  static open(dataDir: string, key: Uint8Array): SealedLibrary {
    const raw = readFileSync(join(dataDir, SNAPSHOT));
    if (raw.subarray(0, 4).toString() !== MAGIC) throw new Error('library.snapshot isn’t a Bevel library.');
    const genLen = raw.readUInt8(4);
    const generation = raw.subarray(5, 5 + genLen).toString();
    const db = memoryDb(openBytes(key, `bevel-library-v1|snapshot|${generation}`, raw.subarray(5 + genLen)));

    let seq = 0;
    const logFile = join(dataDir, LOG);
    if (existsSync(logFile)) {
      const log = readFileSync(logFile);
      // Replay with the full-text triggers off, then rebuild the index from the excerpts. An
      // edited note can replay as an UPDATE, which those triggers don't handle.
      // (Library's constructor puts the triggers back.)
      db.exec('DROP TRIGGER IF EXISTS chunks_ai; DROP TRIGGER IF EXISTS chunks_ad;');
      let o = 0;
      while (o + 4 <= log.length) {
        const len = log.readUInt32BE(o);
        if (o + 4 + len > log.length) break; // a record cut off by a crash mid-write: ignore it
        let changes: Uint8Array;
        try {
          changes = openBytes(key, `bevel-library-v1|log|${generation}|${seq}`, log.subarray(o + 4, o + 4 + len));
        } catch {
          break; // from an older snapshot, or damaged: stop at the last good record
        }
        if (!db.applyChangeset(changes, { filter: (table: string) => !table.startsWith('chunks_fts') })) {
          throw new Error('A change in library.log couldn’t be replayed. Nothing was altered on disk.');
        }
        o += 4 + len;
        seq++;
      }
      db.exec("INSERT INTO chunks_fts(chunks_fts) VALUES('rebuild')");
      if (o < log.length) {
        // New records must follow the last good one, or the next start would stop before
        // them. What's cut off is set aside (still encrypted) rather than thrown away.
        writeAtomic(`${logFile}.tail`, log.subarray(o));
        writeAtomic(logFile, log.subarray(0, o));
      }
    }
    return new SealedLibrary(dataDir, key, db, generation, seq);
  }

  /** Records what changed since the last call. Library calls this after every write. */
  commit(): void {
    const changes = this.session.changeset();
    if (!changes.length) return;
    const record = sealBytes(this.key, `bevel-library-v1|log|${this.generation}|${this.seq}`, changes);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(record.length);
    const logFile = join(this.dataDir, LOG);
    const before = existsSync(logFile) ? statSync(logFile).size : 0;
    const fd = openSync(logFile, 'a');
    try {
      writeFileSync(fd, Buffer.concat([len, record]));
      fsyncSync(fd);
    } catch (err) {
      // A partial record (a full disk) must not sit in front of later ones. The session still
      // holds the change, so the next commit records it.
      ftruncateSync(fd, before);
      throw err;
    } finally {
      closeSync(fd);
    }
    this.seq++;
    this.session.close();
    this.session = this.db.createSession();
    // Keep the log small next to the snapshot.
    const logSize = statSync(logFile).size;
    if (logSize > 1024 * 1024 && logSize > statSync(join(this.dataDir, SNAPSHOT)).size / 2) this.compact();
  }

  /** Writes a new snapshot of everything and starts an empty log. */
  compact(): void {
    const generation = randomId();
    writeSnapshot(this.dataDir, this.key, generation, this.db);
    // The snapshot now holds everything. If a crash leaves the old log, its records don't match
    // the new generation and are ignored.
    this.generation = generation;
    this.seq = 0;
    writeAtomic(join(this.dataDir, LOG), new Uint8Array(0));
    this.session.close();
    this.session = this.db.createSession();
  }

  close(): void {
    this.session.close();
  }
}

function writeSnapshot(dataDir: string, key: Uint8Array, generation: string, db: DatabaseSync): void {
  const gen = Buffer.from(generation);
  const sealed = sealBytes(key, `bevel-library-v1|snapshot|${generation}`, db.serialize());
  writeAtomic(join(dataDir, SNAPSHOT), Buffer.concat([Buffer.from(MAGIC), Buffer.from([gen.length]), gen, sealed]));
}

/** Write to a temporary file, flush it, then rename: a crash leaves the old file or the new one. */
export function writeAtomic(path: string, data: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  const fd = openSync(tmp, 'w');
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

// ---- files: uploads and pack documents, encrypted one by one

export const SEALED_EXT = '.bvenc';

const fileAad = (rel: string) => `bevel-file-v1|${rel}`;

/**
 * Encrypts every file under `dir` next to itself (`name` → `name.bvenc`), checks each copy
 * opens, and then removes the plain file unless `keepPlain`. `root` names files in the AAD.
 */
export function sealTree(dir: string, key: Uint8Array, root: string, keepPlain = false): void {
  for (const abs of [...walk(dir)]) {
    if (abs.endsWith(`${SEALED_EXT}.tmp`)) {
      rmSync(abs); // a half-written copy from a crash
      continue;
    }
    if (abs.endsWith(SEALED_EXT)) continue;
    const rel = relative(root, abs).split('\\').join('/');
    const data = readFileSync(abs);
    writeAtomic(`${abs}${SEALED_EXT}`, sealBytes(key, fileAad(rel), data));
    if (!data.equals(openFile(`${abs}${SEALED_EXT}`, key, root))) throw new Error(`The encrypted copy of ${rel} doesn’t match.`);
    if (!keepPlain) rmSync(abs);
  }
}

/** Removes encrypted copies whose plain file is still there: leftovers of a setup that never finished. */
export function dropUnfinishedCopies(dir: string): void {
  for (const abs of [...walk(dir)]) {
    const plain = abs.replace(/\.bvenc(\.tmp)?$/, '');
    if (plain !== abs && existsSync(plain)) rmSync(abs);
  }
}

/** Encrypts one file's bytes to `path.bvenc`. */
export function sealFile(path: string, data: Uint8Array, key: Uint8Array, root: string): string {
  const rel = relative(root, path).split('\\').join('/');
  writeAtomic(`${path}${SEALED_EXT}`, sealBytes(key, fileAad(rel), data));
  return `${path}${SEALED_EXT}`;
}

/** Decrypts a tree into a fresh temporary folder (RAM on the device), for re-reading. Remove it after. */
export function openTreeToTemp(dir: string, key: Uint8Array, root: string): string {
  const out = join(tmpdir(), `bevel-open-${randomId().replace(/[^A-Za-z0-9]/g, '')}`);
  mkdirSync(out, { recursive: true });
  for (const abs of walk(dir)) {
    const relToDir = relative(dir, abs);
    if (abs.endsWith(SEALED_EXT)) {
      const rel = relative(root, abs.slice(0, -SEALED_EXT.length)).split('\\').join('/');
      const target = join(out, relToDir.slice(0, -SEALED_EXT.length));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, openBytes(key, fileAad(rel), readFileSync(abs)));
    } else {
      const target = join(out, relToDir);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, readFileSync(abs));
    }
  }
  return out;
}

/** The plain bytes of one sealed file. */
export function openFile(sealedPath: string, key: Uint8Array, root: string): Uint8Array {
  const rel = relative(root, sealedPath.slice(0, -SEALED_EXT.length)).split('\\').join('/');
  return openBytes(key, fileAad(rel), readFileSync(sealedPath));
}

function* walk(dir: string): Generator<string> {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) yield* walk(abs);
    else yield abs;
  }
}

