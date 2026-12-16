import type { WebSocket } from 'ws';
import type { ClientStreamMessage, DeviceStatus, ErrorCode, ServerStreamMessage } from '../../shared/protocol.ts';
import { StreamCipher, openStreamAuth, type Sealed } from '../../shared/secure.ts';
import { CoreError, type BevelCore } from './core.ts';
import type { PhoneRow } from './store.ts';

/**
 * WebSocket /v1/stream. The phone sends `auth` first, then `ask` messages;
 * answers stream back as `start`, `sources`, `token`… and `done`.
 *
 * Encrypted phones start with `{ type: "secure", kid, n, c }` (a sealed auth), and every
 * frame after that, both ways, is sealed and numbered (docs/SECURITY.md).
 */
export function handleStream(core: BevelCore, socket: WebSocket): void {
  let phone: PhoneRow | null = null;
  let cipher: StreamCipher | null = null;
  const active = new Map<string, AbortController>();

  const send = (m: ServerStreamMessage) => {
    if (socket.readyState !== socket.OPEN) return;
    socket.send(JSON.stringify(cipher ? cipher.seal(m) : m));
  };
  const fail = (code: ErrorCode, message: string, requestId?: string) => send({ type: 'error', code, message, ...(requestId ? { requestId } : {}) });

  const authTimer = setTimeout(() => {
    if (!phone) {
      fail('unauthorized', 'Pair this phone with your Bevel first.');
      socket.close(4401, 'unauthorized');
    }
  }, 5000);

  const onStatus = (status: DeviceStatus) => {
    if (phone) send({ type: 'status', status });
  };
  core.events.on('status', onStatus);

  const refuse = (message: string) => {
    fail('unauthorized', message);
    socket.close(4401, 'unauthorized');
  };

  socket.on('message', (raw) => {
    let frame: unknown;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      fail('bad_request', 'That message wasn’t valid JSON.');
      return;
    }

    // An encrypted stream: every frame after the first is sealed.
    if (cipher) {
      let msg: ClientStreamMessage;
      try {
        msg = cipher.open<ClientStreamMessage>(frame as Sealed);
      } catch {
        refuse('That message wasn’t sealed for this stream.');
        return;
      }
      handle(msg);
      return;
    }

    const first = frame as { type?: string; kid?: string } & Partial<Sealed>;
    if (first.type === 'secure') {
      const key = typeof first.kid === 'string' ? core.pairKeyOf(first.kid) : null;
      if (!key) return refuse('This phone isn’t paired with this Bevel.');
      try {
        const auth = openStreamAuth(key, first.kid as string, first);
        core.checkFresh(first.n as string, auth.ts);
        const p = core.authenticate(auth.token);
        if (!p || p.id !== first.kid) return refuse('This phone isn’t paired with this Bevel.');
        phone = p;
        cipher = new StreamCipher(key, auth.cid, 'device');
      } catch (err) {
        return refuse(err instanceof CoreError ? err.message : 'That stream couldn’t be opened.');
      }
      clearTimeout(authTimer);
      void core.deviceInfo().then((device) => send({ type: 'ready', device }));
      return;
    }
    handle(frame as ClientStreamMessage);
  });

  function handle(msg: ClientStreamMessage) {
    if (msg.type === 'auth') {
      if (phone) return; // already signed in
      phone = core.authenticate(msg.token);
      if (!phone) return refuse('This phone isn’t paired with this Bevel.');
      if (phone.encrypted) {
        phone = null;
        return refuse('This phone uses the encrypted link. Update the Bevel app.');
      }
      clearTimeout(authTimer);
      void core.deviceInfo().then((device) => send({ type: 'ready', device }));
      return;
    }
    if (!phone) {
      fail('unauthorized', 'Send auth first.');
      return;
    }
    if (msg.type === 'cancel') {
      active.get(msg.requestId)?.abort();
      return;
    }
    if (msg.type === 'ask') {
      if (typeof msg.requestId !== 'string' || !msg.requestId) {
        fail('bad_request', 'An ask needs a requestId.');
        return;
      }
      void runAsk(phone, msg);
      return;
    }
    fail('bad_request', 'Unknown message type.');
  }

  async function runAsk(p: PhoneRow, msg: Extract<ClientStreamMessage, { type: 'ask' }>) {
    const ac = new AbortController();
    active.set(msg.requestId, ac);
    const requestId = msg.requestId;
    try {
      for await (const ev of core.ask(p, { text: msg.text, conversationId: msg.conversationId, history: msg.history }, ac.signal)) {
        switch (ev.type) {
          case 'start':
            send({ type: 'start', requestId, conversationId: ev.conversationId, messageId: ev.messageId });
            break;
          case 'sources':
            send({ type: 'sources', requestId, sources: ev.sources });
            break;
          case 'token':
            send({ type: 'token', requestId, text: ev.text });
            break;
          case 'done':
            send({ type: 'done', requestId, messageId: ev.messageId, stopped: ev.stopped });
            break;
        }
      }
    } catch (err) {
      if (err instanceof CoreError) fail(err.code, err.message, requestId);
      else fail('internal', 'Bevel hit a problem while answering.', requestId);
    } finally {
      active.delete(requestId);
    }
  }

  socket.on('close', () => {
    clearTimeout(authTimer);
    core.events.off('status', onStatus);
    for (const ac of active.values()) ac.abort();
  });
}
