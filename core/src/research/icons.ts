import { deflateSync, crc32 } from 'node:zlib';
import { assertPublicHost } from './search.ts';

/**
 * Site icons for web sources. The Bevel gets them, so the phone contacts no one, and only as
 * a picture: PNG, JPEG, GIF, WebP, or an .ico turned into a PNG. Never SVG, which can hold scripts.
 */

const MAX_DOWNLOAD = 300_000;
const MAX_ICON = 40_000;
const cache = new Map<string, Promise<string | null>>();

/** Icons a page declares, best first: its own site's, then elsewhere, nearest to a useful size. */
export function declaredIcons(html: string, pageUrl: string): string[] {
  const own = new URL(pageUrl).hostname.replace(/^www\./, '');
  const found: { url: string; far: number }[] = [];
  for (const [tag] of html.slice(0, 400_000).matchAll(/<link\b[^>]*>/gi)) {
    const attr = (n: string) => {
      const m = tag.match(new RegExp(`\\s${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
      return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
    };
    const rel = attr('rel').toLowerCase();
    if (!/(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/.test(rel) || !attr('href')) continue;
    try {
      const u = new URL(attr('href').replace(/&amp;/g, '&'), pageUrl);
      if (!/^https?:$/.test(u.protocol) || /\.svg$/i.test(u.pathname) || /svg/i.test(attr('type'))) continue;
      const host = u.hostname.replace(/^www\./, '');
      const same = host === own || host.endsWith(`.${own}`) || own.endsWith(`.${host}`);
      const size = Number(attr('sizes').split(/x/i)[0]) || (rel.includes('apple') ? 180 : 32);
      found.push({ url: u.toString(), far: (same ? 0 : 1000) + Math.abs(size - 64) });
    } catch {
      // not a usable address
    }
  }
  return [...new Set(found.sort((a, b) => a.far - b.far).map((f) => f.url))].slice(0, 3);
}

/** The site's icon as a data: URI, or null. Remembered per site while the Bevel runs. */
export function siteIcon(pageUrl: string, declared: string[], allowPrivate: boolean): Promise<string | null> {
  const origin = new URL(pageUrl).origin;
  let p = cache.get(origin);
  if (!p) {
    if (cache.size > 200) cache.clear();
    p = first([...declared, `${origin}/favicon.ico`, `${origin}/apple-touch-icon.png`], allowPrivate);
    cache.set(origin, p);
    // One that failed may work next time.
    void p.then((icon) => icon ?? cache.delete(origin));
  }
  return p;
}

/**
 * The icon of a site the Bevel hasn't read, such as one an AI answer cites. Only the site's
 * front page is asked for, never the cited page, so the site doesn't learn which one it was.
 */
export function homeIcon(pageUrl: string, allowPrivate: boolean): Promise<string | null> {
  const origin = new URL(pageUrl).origin;
  let p = cache.get(origin);
  if (!p) {
    if (cache.size > 200) cache.clear();
    p = (async () => {
      const home = await download(`${origin}/`, allowPrivate, 'text/html', true).catch(() => null);
      return first([...(home ? declaredIcons(home.toString('utf8'), `${origin}/`) : []), `${origin}/favicon.ico`, `${origin}/apple-touch-icon.png`], allowPrivate);
    })();
    cache.set(origin, p);
    void p.then((icon) => icon ?? cache.delete(origin));
  }
  return p;
}

async function first(urls: string[], allowPrivate: boolean): Promise<string | null> {
  const until = Date.now() + 6000;
  for (const url of [...new Set(urls)]) {
    if (Date.now() > until) return null;
    try {
      const bytes = await download(url, allowPrivate);
      const icon = bytes && toDataUri(bytes);
      if (icon) return icon;
    } catch {
      // the next address
    }
  }
  return null;
}

/** `partial`: a page too long is cut, since its icons are near the top. */
async function download(start: string, allowPrivate: boolean, accept = 'image/*', partial = false): Promise<Buffer | null> {
  let url = start;
  for (let hop = 0; hop < 4; hop++) {
    // Redirects can lead anywhere, so each step is checked.
    if (!allowPrivate) await assertPublicHost(url);
    const res = await fetch(url, { headers: { 'user-agent': 'BevelResearch/0.1', accept }, redirect: 'manual', signal: AbortSignal.timeout(3000) });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (to) {
      await res.body?.cancel();
      url = new URL(to, url).toString();
      continue;
    }
    if (!res.ok || !res.body) return null;
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts);
      size += value.length;
      if (size > MAX_DOWNLOAD) {
        await reader.cancel();
        return partial ? Buffer.concat(parts) : null;
      }
      parts.push(value);
    }
  }
  return null;
}

/** By the bytes, not by what the site says they are. */
export function toDataUri(b: Buffer): string | null {
  const uri = (type: string, x: Buffer) => (x.length <= MAX_ICON ? `data:image/${type};base64,${x.toString('base64')}` : null);
  if (isPng(b)) return uri('png', b);
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return uri('jpeg', b);
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return uri('gif', b);
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return uri('webp', b);
  if (b.length > 22 && b.readUInt32LE(0) === 0x00010000) {
    const png = icoToPng(b);
    return png && uri('png', png);
  }
  return null;
}

const isPng = (b: Buffer) => b.length > 24 && b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));

/** The picture in an .ico nearest 48 pixels: a PNG as it is, or a bitmap drawn as one. */
function icoToPng(b: Buffer): Buffer | null {
  const n = Math.min(b.readUInt16LE(4), 32);
  const entries: { size: number; at: number; length: number }[] = [];
  for (let i = 0; i < n && 22 + i * 16 <= b.length; i++) {
    const e = 6 + i * 16;
    entries.push({ size: b[e] || 256, length: b.readUInt32LE(e + 8), at: b.readUInt32LE(e + 12) });
  }
  entries.sort((x, y) => Math.abs(x.size - 48) - Math.abs(y.size - 48));
  for (const e of entries) {
    const d = b.subarray(e.at, e.at + e.length);
    try {
      const png = isPng(d) ? (d.length <= MAX_ICON ? d : null) : bitmapToPng(d);
      if (png) return png;
    } catch {
      // a damaged picture: the next size
    }
  }
  return null;
}

/** An icon bitmap (1, 4, 8, 24 or 32 bits a pixel), bottom row first, with its transparency mask. */
function bitmapToPng(d: Buffer): Buffer | null {
  const header = d.readUInt32LE(0);
  const w = d.readInt32LE(4);
  const h = d.readInt32LE(8) / 2;
  const bits = d.readUInt16LE(14);
  if (header < 40 || w < 1 || h < 1 || w > 256 || h > 256 || h % 1 || d.readUInt32LE(16) !== 0 || ![1, 4, 8, 24, 32].includes(bits)) return null;
  const colors = bits <= 8 ? d.readUInt32LE(32) || 1 << bits : 0;
  const pixels = header + colors * 4;
  const row = Math.ceil((w * bits) / 32) * 4;
  const mask = pixels + row * h;
  const maskRow = Math.ceil(w / 32) * 4;
  const hasMask = d.length >= mask + maskRow * h;
  if (d.length < mask) return null;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  let anyAlpha = false;
  for (let y = 0; y < h; y++) {
    const from = pixels + (h - 1 - y) * row;
    for (let x = 0; x < w; x++) {
      const to = y * (w * 4 + 1) + 1 + x * 4;
      let at: number;
      if (bits <= 8) {
        const byte = d[from + Math.floor((x * bits) / 8)];
        const index = (byte >> (8 - bits - ((x * bits) % 8))) & ((1 << bits) - 1);
        at = header + Math.min(index, colors - 1) * 4;
      } else at = from + (x * bits) / 8;
      raw[to] = d[at + 2];
      raw[to + 1] = d[at + 1];
      raw[to + 2] = d[at];
      raw[to + 3] = bits === 32 ? d[at + 3] : 255;
      if (bits === 32 && d[at + 3]) anyAlpha = true;
    }
  }
  if (!anyAlpha) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const clear = hasMask && (d[mask + (h - 1 - y) * maskRow + (x >> 3)] >> (7 - (x & 7))) & 1;
        raw[y * (w * 4 + 1) + 4 + x * 4] = clear ? 0 : 255;
      }
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
