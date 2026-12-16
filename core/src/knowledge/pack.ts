import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { PackInfo } from '../../../shared/protocol.ts';
import type { LlmProvider } from '../llm/types.ts';
import { chunkDoc, type Chunk } from './chunk.ts';
import { MANIFEST_FILE, readPackDocs, type DocKind } from './reader.ts';
import type { Library } from './library.ts';
import type { SearchIndex } from './search.ts';

/** bevel-pack.json, at the root of a knowledge pack folder. */
export interface PackManifest {
  /** Stable id for this client's pack, such as "harbor-hardware". Updates must keep it. */
  id: string;
  /** Pack display name. */
  name: string;
  /** Who the library belongs to: a business, or a person for a personal library. Used in the prompt and the app. */
  business: string;
  /** "personal" for a person's own library; "business" (the default) for a team's. Changes the prompt. */
  kind?: 'business' | 'personal';
  /** Semantic version, such as 1.2.0. Updates install only higher versions. */
  version: string;
  /** Optional extra guidance for the assistant (tone, escalation contacts, do's and don'ts). */
  instructions?: string;
  description?: string;
}

/** The old v0.1 pack format: one index.json per pack folder. Read only to migrate. */
interface LegacyIndexFile {
  format: 1;
  manifest: PackManifest;
  embedModel: string | null;
  documents: { file: string; title: string; kind: DocKind; chars: number }[];
  chunks: (Chunk & { v?: string })[];
}

export interface LoadedPack {
  /** The folder holding the pack's original files on the device. */
  dir: string;
  manifest: PackManifest;
  index: SearchIndex;
  info: PackInfo;
}

export class PackError extends Error {
  override name = 'PackError';
}

export function readManifest(dir: string): PackManifest {
  const file = join(dir, MANIFEST_FILE);
  if (!existsSync(file)) throw new PackError(`No ${MANIFEST_FILE} in ${dir}. Copy one from sample-pack/.`);
  let m: Partial<PackManifest>;
  try {
    m = JSON.parse(readFileSync(file, 'utf8')) as Partial<PackManifest>;
  } catch (err) {
    throw new PackError(`Can't read ${file}: ${(err as Error).message}`);
  }
  for (const key of ['id', 'name', 'business', 'version'] as const) {
    if (typeof m[key] !== 'string' || !m[key]?.trim()) throw new PackError(`${MANIFEST_FILE} needs a "${key}".`);
  }
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(m.id as string)) {
    throw new PackError(`Pack id "${m.id}" should use lowercase letters, numbers and dashes.`);
  }
  if (!/^\d+(\.\d+){0,2}$/.test(m.version as string)) throw new PackError(`Pack version "${m.version}" should look like 1.0.0.`);
  if (m.kind !== undefined && m.kind !== 'business' && m.kind !== 'personal') throw new PackError(`Pack kind should be "business" or "personal".`);
  return m as PackManifest;
}

export interface BuildReport {
  manifest: PackManifest;
  documents: number;
  chunks: number;
  skipped: string[];
  embedModel: string | null;
  warning: string | null;
}

/**
 * Installs a pack into the library, replacing any earlier version of it in one step.
 * The original files are kept in <dataDir>/packs/<id>@<version>/files, so the device
 * can re-index offline after a model change.
 */
export async function installPack(
  dataDir: string,
  srcDir: string,
  library: Library,
  provider: LlmProvider,
  onProgress?: (msg: string) => void,
): Promise<BuildReport> {
  const manifest = readManifest(srcDir);
  const finalDir = join(dataDir, 'packs', `${manifest.id}@${manifest.version}`);
  const tmpDir = `${finalDir}.tmp`;
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  try {
    cpSync(srcDir, join(tmpDir, 'files'), { recursive: true, filter: (p) => !/[\\/]\.[^\\/]*$/.test(p) });
    const built = await buildPack(join(tmpDir, 'files'), provider, onProgress);
    rmSync(finalDir, { recursive: true, force: true });
    renameSync(tmpDir, finalDir);
    store(library, built, join(finalDir, 'files'));
    return built.report;
  } catch (err) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Re-reads and re-embeds the installed pack, for example after installing an embedding model.
 * `readDir` is where to read the files when they're kept encrypted (decrypted copies).
 */
export async function reindexPack(library: Library, provider: LlmProvider, onProgress?: (msg: string) => void, readDir?: string): Promise<BuildReport> {
  const pack = library.activePack();
  if (!pack?.filesDir || !existsSync(pack.filesDir)) throw new PackError('The installed pack has no files to re-index.');
  const built = await buildPack(readDir ?? pack.filesDir, provider, onProgress);
  store(library, built, pack.filesDir);
  return built.report;
}

interface Built {
  report: BuildReport;
  docs: { file: string; title: string; kind: DocKind; chars: number }[];
  chunks: Chunk[];
  vectors: number[][] | null;
}

async function buildPack(filesDir: string, provider: LlmProvider, onProgress?: (msg: string) => void): Promise<Built> {
  const manifest = readManifest(filesDir);
  const { docs, skipped } = await readPackDocs(filesDir);
  if (!docs.length) throw new PackError('The pack has no readable documents (.md, .txt, .csv, .json, .pdf or .docx).');
  const chunks = docs.flatMap((d) => chunkDoc(d));
  onProgress?.(`Read ${docs.length} documents into ${chunks.length} excerpts.`);

  let vectors: number[][] | null = null;
  let warning: string | null = null;
  if (provider.embedModel) {
    try {
      onProgress?.(`Embedding with ${provider.embedModel}…`);
      vectors = await provider.embed(chunks.map(embedText));
    } catch (err) {
      warning = `Indexed for keyword search only: ${(err as Error).message} Re-index when the model is running.`;
    }
  } else {
    warning = 'No embedding model is set, so the pack uses keyword search.';
  }
  return {
    report: { manifest, documents: docs.length, chunks: chunks.length, skipped, embedModel: vectors ? provider.embedModel : null, warning },
    docs: docs.map((d) => ({ file: d.file, title: d.title, kind: d.kind, chars: d.text.length })),
    chunks,
    vectors,
  };
}

/** The text an excerpt is embedded with: its title and heading carry meaning too. */
function embedText(c: Chunk): string {
  return `${c.title}${c.heading ? ` — ${c.heading}` : ''}\n${c.text}`;
}

function store(library: Library, b: Built, filesDir: string): void {
  const m = b.report.manifest;
  // One pack at a time for now: a different pack replaces the old one.
  const old = library.activePack();
  if (old && old.id !== m.id) library.removeCollection(old.id);
  library.replaceCollection(
    { id: m.id, kind: 'pack', name: m.name, version: m.version, manifest: JSON.stringify(m), filesDir },
    b.docs.map((d) => ({ kind: 'pack', origin: d.file, title: d.title, docKind: d.kind, chars: d.chars })),
    b.chunks,
    b.vectors,
    b.report.embedModel,
  );
}

/** The installed pack as answering sees it, or null. */
export function loadPack(library: Library): LoadedPack | null {
  const row = library.activePack();
  if (!row?.manifest) return null;
  const manifest = JSON.parse(row.manifest) as PackManifest;
  const counts = library.counts(row.id);
  return {
    dir: row.filesDir ?? '',
    manifest,
    index: library,
    info: {
      id: manifest.id,
      name: manifest.name,
      business: manifest.business,
      ...(manifest.kind ? { kind: manifest.kind } : {}),
      version: manifest.version,
      documents: counts.sources,
      chunks: counts.chunks,
      builtAt: row.installedAt,
      searchMode: library.hasVectors ? 'vector' : 'keyword',
    },
  };
}

/**
 * Moves a v0.1 pack (a folder with index.json) into the library, keeping its vectors,
 * so updating Bevel Core doesn't mean re-embedding. Returns false if there was nothing to move.
 */
export function migrateLegacyPack(library: Library, packDir: string): boolean {
  const file = join(packDir, 'index.json');
  if (library.activePack() || !existsSync(file)) return false;
  const raw = JSON.parse(readFileSync(file, 'utf8')) as LegacyIndexFile;
  if (raw.format !== 1) return false;
  const chunks: Chunk[] = raw.chunks.map(({ v: _v, ...c }) => c);
  const vectors = raw.embedModel && raw.chunks.every((c) => c.v) ? raw.chunks.map((c) => decodeVector(c.v as string)) : null;
  const m = raw.manifest;
  library.replaceCollection(
    { id: m.id, kind: 'pack', name: m.name, version: m.version, manifest: JSON.stringify(m), filesDir: join(packDir, 'files') },
    raw.documents.map((d) => ({ kind: 'pack', origin: d.file, title: d.title, docKind: d.kind, chars: d.chars })),
    chunks,
    vectors,
    vectors ? raw.embedModel : null,
  );
  return true;
}

function decodeVector(s: string): Float32Array {
  const buf = Buffer.from(s, 'base64');
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

/** Compares dotted versions numerically: 1.10.0 > 1.9.3. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}
