import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { MANIFEST_FILE } from './knowledge/reader.ts';
import { compareVersions, readManifest } from './knowledge/pack.ts';

/**
 * Where newer knowledge packs come from. Two kinds of source:
 * - a folder that holds pack folders (handy on a test computer), or
 * - an https URL to a manifest: { "packs": [{ "id", "version", "notes", "url" }] },
 *   where "url" points to a .zip of the pack folder (relative URLs are allowed).
 */
export interface UpdateCandidate {
  id: string;
  version: string;
  notes: string | null;
  location: { kind: 'dir'; path: string } | { kind: 'zip'; url: string };
}

export async function findLatest(source: string, packId: string): Promise<UpdateCandidate | null> {
  const candidates = /^https?:\/\//i.test(source) ? await fromManifestUrl(source) : fromFolder(resolve(source));
  const mine = candidates.filter((c) => c.id === packId);
  mine.sort((a, b) => compareVersions(b.version, a.version));
  return mine[0] ?? null;
}

function fromFolder(dir: string): UpdateCandidate[] {
  if (!existsSync(dir)) throw new Error(`Update folder not found: ${dir}`);
  const out: UpdateCandidate[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!statSync(path).isDirectory() || !existsSync(join(path, MANIFEST_FILE))) continue;
    try {
      const m = readManifest(path);
      out.push({ id: m.id, version: m.version, notes: m.description ?? null, location: { kind: 'dir', path } });
    } catch {
      // ignore folders that aren't valid packs
    }
  }
  return out;
}

async function fromManifestUrl(url: string): Promise<UpdateCandidate[]> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Update server answered ${res.status}.`);
  const data = (await res.json()) as { packs?: { id: string; version: string; notes?: string; url: string }[] };
  return (data.packs ?? []).map((p) => ({
    id: p.id,
    version: p.version,
    notes: p.notes ?? null,
    location: { kind: 'zip' as const, url: new URL(p.url, url).toString() },
  }));
}

/** Returns a folder holding the candidate pack (downloads and unzips remote packs). */
export async function fetchCandidate(c: UpdateCandidate): Promise<{ dir: string; cleanup: () => void }> {
  if (c.location.kind === 'dir') return { dir: c.location.path, cleanup: () => {} };
  const res = await fetch(c.location.url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download failed (${res.status}).`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const root = mkdtempSync(join(tmpdir(), 'bevel-update-'));
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith('/')) continue;
    const target = resolve(root, name);
    if (!target.startsWith(root)) throw new Error('Unsafe path in update archive.');
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }
  const cleanup = () => rmSync(root, { recursive: true, force: true });
  if (existsSync(join(root, MANIFEST_FILE))) return { dir: root, cleanup };
  const inner = readdirSync(root).map((n) => join(root, n)).find((p) => existsSync(join(p, MANIFEST_FILE)));
  if (!inner) {
    cleanup();
    throw new Error(`The update archive has no ${MANIFEST_FILE}.`);
  }
  return { dir: inner, cleanup };
}
