import type { ClientStreamMessage, ErrorBody, ErrorCode, LinkKind, ServerStreamMessage } from './protocol.ts';

import { StreamCipher, keyFromBase64, openReply, sealRequest, sealStreamAuth, type Sealed } from '../../../shared/secure.ts';

export type LinkErrorCode = ErrorCode | 'unreachable' | 'timeout' | 'connection_lost' | 'not_available';

export class BevelError extends Error {
  override name = 'BevelError';
  readonly code: LinkErrorCode;
  readonly status: number | null;

  constructor(code: LinkErrorCode, message: string, status: number | null = null) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface RequestOptions {
  auth?: boolean;
  timeoutMs?: number;
}

export interface StreamCallbacks {
  onOpen(): void;
  onMessage(msg: ServerStreamMessage): void;
  /** Called once. `err` is null when the app closed the stream itself. */
  onClose(err: BevelError | null): void;
}

export interface StreamHandle {
  send(msg: ClientStreamMessage): void;
  close(): void;
}

/**
 * How the app reaches a Bevel. Everything above this layer (BevelClient, screens)
 * is the same whichever link is used.
 *
 * - wifi: HTTP + WebSocket on the local network (test computer, and device setup).
 * - usb: the Bevel device presents itself as a USB network adapter, so the same
 *   HttpLink works with the device's fixed USB address.
 * - bluetooth: a GATT bridge carrying the same JSON messages (needs a development
 *   build with a BLE library; not in this version).
 */
export interface BevelLink {
  readonly kind: LinkKind;
  /** For people: "Wi-Fi · 192.168.1.20". */
  readonly label: string;
  request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, opts?: RequestOptions): Promise<T>;
  openStream(cb: StreamCallbacks): StreamHandle;
}

const LINK_NAMES: Record<LinkKind, string> = { wifi: 'Wi-Fi', usb: 'USB-C', bluetooth: 'Bluetooth' };

/** A paired phone's identity on the encrypted link (docs/SECURITY.md). */
export interface LinkSecret {
  phoneId: string;
  key: Uint8Array;
}

export class HttpLink implements BevelLink {
  readonly kind: 'wifi' | 'usb';
  readonly host: string;
  readonly port: number;
  readonly token: string | null;
  /** With it, every request and stream message is sealed; without it (before pairing), nothing is. */
  readonly secret: LinkSecret | null;

  constructor(kind: 'wifi' | 'usb', host: string, port: number, token: string | null, secret: LinkSecret | null = null) {
    this.kind = kind;
    this.host = host;
    this.port = port;
    this.token = token;
    this.secret = secret;
  }

  get encrypted(): boolean {
    return !!this.secret;
  }

  get label(): string {
    return `${LINK_NAMES[this.kind]} · ${this.host}`;
  }

  private origin(scheme: 'http' | 'ws'): string {
    const h = this.host.includes(':') ? `[${this.host}]` : this.host;
    return `${scheme}://${h}:${this.port}`;
  }

  async request<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, opts: RequestOptions = {}): Promise<T> {
    const { auth = true, timeoutMs = 8000 } = opts;
    if (auth && this.secret && this.token) {
      // The encrypted link: the whole request is sealed and goes to /v1/secure.
      const env = sealRequest(this.secret.key, this.secret.phoneId, { method, path, body, token: this.token });
      const res = await this.send('POST', '/v1/secure', env, {}, timeoutMs);
      if (res.status >= 400) throw toError(res.status, res.text);
      let reply;
      try {
        reply = openReply(this.secret.key, env, JSON.parse(res.text) as Sealed);
      } catch {
        throw new BevelError('unreachable', 'Something answered that isn’t your Bevel.');
      }
      if (reply.status >= 400) throw toError(reply.status, JSON.stringify(reply.body));
      return reply.body as T;
    }
    const headers: Record<string, string> = {};
    if (auth && this.token) headers.authorization = `Bearer ${this.token}`;
    const res = await this.send(method, path, body, headers, timeoutMs);
    if (res.status >= 400) throw toError(res.status, res.text);
    return (res.text ? JSON.parse(res.text) : undefined) as T;
  }

  private async send(method: string, path: string, body: unknown, headers: Record<string, string>, timeoutMs: number): Promise<{ status: number; text: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (body !== undefined) headers['content-type'] = 'application/json';
    try {
      const res = await fetch(`${this.origin('http')}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      return { status: res.status, text: await res.text() };
    } catch {
      if (controller.signal.aborted) throw new BevelError('timeout', 'Your Bevel took too long to answer.');
      throw new BevelError('unreachable', `Can't reach your Bevel at ${this.host}. Check that your phone and the Bevel are on the same Wi-Fi.`);
    } finally {
      clearTimeout(timer);
    }
  }

  openStream(cb: StreamCallbacks): StreamHandle {
    let closed = false;
    let opened = false;
    const socket = new WebSocket(`${this.origin('ws')}/v1/stream`);
    const finish = (err: BevelError | null) => {
      if (closed) return;
      closed = true;
      cb.onClose(err);
    };
    // Encrypted phones open with a sealed auth frame; after it, every frame is sealed.
    let cipher: StreamCipher | null = null;
    socket.onopen = () => {
      opened = true;
      if (this.secret && this.token) {
        const s = sealStreamAuth(this.secret.key, this.secret.phoneId, this.token);
        socket.send(JSON.stringify(s.frame));
        cipher = s.cipher;
      }
      cb.onOpen();
    };
    socket.onmessage = (ev) => {
      let raw: unknown;
      try {
        raw = JSON.parse(String(ev.data));
      } catch {
        return; // ignore malformed frames
      }
      // A refusal before the Bevel accepted the sealed start arrives in plain.
      if (cipher && !(raw as { type?: unknown }).type) {
        try {
          raw = cipher.open(raw as Sealed);
        } catch {
          finish(new BevelError('unauthorized', 'A message wasn’t sealed with this phone’s key.'));
          socket.close();
          return;
        }
      }
      cb.onMessage(raw as ServerStreamMessage);
    };
    socket.onerror = () => {
      finish(
        opened
          ? new BevelError('connection_lost', 'Lost the connection to your Bevel.')
          : new BevelError('unreachable', `Can't reach your Bevel at ${this.host}. Check that your phone and the Bevel are on the same Wi-Fi.`),
      );
    };
    socket.onclose = () => finish(opened ? new BevelError('connection_lost', 'Lost the connection to your Bevel.') : null);
    return {
      send: (msg) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        // The sealed start replaces a plain auth.
        if (cipher && msg.type === 'auth') return;
        socket.send(JSON.stringify(cipher ? cipher.seal(msg) : msg));
      },
      close: () => {
        finish(null);
        socket.close();
      },
    };
  }
}

/** Placeholder until the Bevel hardware and a BLE library (development build) exist. */
export class BluetoothLink implements BevelLink {
  readonly kind = 'bluetooth' as const;
  readonly label = 'Bluetooth';

  async request<T>(): Promise<T> {
    throw new BevelError('not_available', 'Bluetooth arrives with the Bevel device.');
  }

  openStream(cb: StreamCallbacks): StreamHandle {
    setTimeout(() => cb.onClose(new BevelError('not_available', 'Bluetooth arrives with the Bevel device.')), 0);
    return { send: () => {}, close: () => {} };
  }
}

export function createLink(d: { link: LinkKind; host: string; port: number; token: string | null; phoneId?: string; key?: string }): BevelLink {
  const secret = d.key && d.phoneId ? { phoneId: d.phoneId, key: keyFromBase64(d.key) } : null;
  return d.link === 'bluetooth' ? new BluetoothLink() : new HttpLink(d.link, d.host, d.port, d.token, secret);
}

function toError(status: number, text: string): BevelError {
  let code: ErrorCode = 'internal';
  let message = `Your Bevel answered ${status}.`;
  try {
    const data = JSON.parse(text) as ErrorBody;
    code = data.error.code;
    message = data.error.message;
  } catch {
    // keep the generic message
  }
  return new BevelError(code, message, status);
}
