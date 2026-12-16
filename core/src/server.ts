import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import {
  UPLOAD_MAX_BYTES,
  type ErrorBody,
  type ErrorCode,
  type FileUpload,
  type NoteDraftRequest,
  type ClarifyRequest,
  type LookupPlanRequest,
  type LookupBriefRequest,
  type LookupRunRequest,
  type NoteInput,
  type SourceChange,
  type SuggestionDismiss,
  type PairFinishRequest,
  type PairStartRequest,
  type ResearchSaveRequest,
  type RestoreRequest,
  type ServiceUpdate,
  type VaultSecret,
} from '../../shared/protocol.ts';
import { SecureError, openRequest, sealReply, type SecureEnvelope } from '../../shared/secure.ts';
import { CoreError, type BevelCore } from './core.ts';
import { isLoopback } from './net.ts';
import { pairPage } from './pairpage.ts';
import type { PhoneRow } from './store.ts';
import { handleStream } from './stream.ts';

const errorBody = (code: ErrorCode, message: string): ErrorBody => ({ error: { code, message } });

/** The HTTP + WebSocket face of Bevel Core. Routes are thin; behaviour lives in core.ts. */
export async function createServer(core: BevelCore): Promise<FastifyInstance> {
  const app = Fastify({
    logger: core.cfg.logLevel === 'debug' || core.cfg.logLevel === 'info' ? { level: core.cfg.logLevel } : false,
    bodyLimit: 256 * 1024,
  });

  const allowed = new Set(core.cfg.corsOrigins);
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || allowed.has(origin)),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
  // Room for a question plus the recent turns the phone sends with it.
  await app.register(websocket, { options: { maxPayload: 512 * 1024 } });

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof CoreError) return reply.code(err.status).send(errorBody(err.code, err.message));
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send(errorBody('bad_request', err.message));
    req.log.error(err);
    return reply.code(500).send(errorBody('internal', 'Something went wrong on the Bevel.'));
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send(errorBody('not_found', 'Not found.')));

  // Requests opened from /v1/secure run through the routes below with this header. It's
  // random per run, so nothing outside can claim a request was encrypted.
  const INTERNAL = randomBytes(24).toString('base64url');
  const viaSecure = (req: FastifyRequest) => req.headers['x-bevel-internal'] === INTERNAL;

  const phoneOf = (req: FastifyRequest): PhoneRow => {
    const h = req.headers.authorization;
    const token = h?.startsWith('Bearer ') ? h.slice(7).trim() : null;
    const phone = core.authenticate(token);
    if (!phone) throw new CoreError('unauthorized', 'This phone isn’t paired with this Bevel.', 401);
    // A phone with a pairing key only ever talks through the encrypted link.
    if (phone.encrypted && !viaSecure(req)) throw new CoreError('encryption_required', 'This phone uses the encrypted link. Update the Bevel app.', 403);
    return phone;
  };

  /** Pages and actions for the test computer's own browser only. */
  const localOnly = (req: FastifyRequest, reply: FastifyReply): boolean => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    const ok = isLoopback(req.ip) && ['localhost', '127.0.0.1', '[::1]'].includes(host);
    if (!ok) void reply.code(404).send(errorBody('not_found', 'Not found.'));
    return ok;
  };

  app.get('/v1/hello', async () => core.hello());

  // Pairing is a PAKE (docs/SECURITY.md): the code never crosses the network.
  app.post('/v1/pair/start', async (req) => core.pairStart((req.body ?? {}) as Partial<PairStartRequest>));
  app.post('/v1/pair/finish', async (req) => core.pairFinish((req.body ?? {}) as Partial<PairFinishRequest>));
  app.post('/v1/pair', async () => {
    throw new CoreError('bad_request', 'This Bevel uses encrypted pairing. Update the Bevel app.', 410);
  });

  /**
   * The encrypted link: one sealed request in, one sealed reply out. The request runs
   * through the same routes as everything else, so they don't need to know about it.
   */
  // Room for a restore: a backup of up to 60 MB, base64-encoded inside the sealed request.
  app.post('/v1/secure', { bodyLimit: 160 * 1024 * 1024 }, async (req, reply) => {
    const env = (req.body ?? {}) as SecureEnvelope;
    const key = typeof env.kid === 'string' ? core.pairKeyOf(env.kid) : null;
    if (!key || env.v !== 1) throw new CoreError('unauthorized', 'This phone isn’t paired with this Bevel.', 401);
    let inner;
    try {
      inner = openRequest(key, env);
    } catch (err) {
      throw new CoreError('unauthorized', err instanceof SecureError ? err.message : 'That request couldn’t be opened.', 401);
    }
    core.checkFresh(env.n, inner.ts);
    if (typeof inner.path !== 'string' || !inner.path.startsWith('/v1/') || inner.path.startsWith('/v1/secure') || inner.path.startsWith('/v1/pair')) {
      throw new CoreError('bad_request', 'That isn’t something the encrypted link carries.');
    }
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(inner.method)) throw new CoreError('bad_request', 'Unknown method.');
    // The token inside must be this key's own phone.
    if (core.authenticate(inner.token)?.id !== env.kid) {
      return reply.send(sealReply(key, env, { status: 401, body: errorBody('unauthorized', 'This phone isn’t paired with this Bevel.') }));
    }
    const res = await app.inject({
      method: inner.method,
      url: inner.path,
      headers: {
        authorization: `Bearer ${inner.token}`,
        'x-bevel-internal': INTERNAL,
        ...(inner.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(inner.body !== undefined ? { payload: JSON.stringify(inner.body) } : {}),
    });
    let body: unknown = null;
    try {
      body = res.body ? JSON.parse(res.body) : null;
    } catch {
      body = errorBody('internal', 'Something went wrong on the Bevel.');
    }
    return reply.send(sealReply(key, env, { status: res.statusCode, body }));
  });

  app.get('/v1/device', async (req) => {
    phoneOf(req);
    return core.deviceInfo();
  });

  app.get('/v1/conversations', async (req) => core.listConversations(phoneOf(req).id));

  app.get<{ Params: { id: string } }>('/v1/conversations/:id', async (req) => core.getConversation(phoneOf(req).id, req.params.id));

  app.delete<{ Params: { id: string } }>('/v1/conversations/:id', async (req, reply) => {
    core.deleteConversation(phoneOf(req).id, req.params.id);
    return reply.code(204).send();
  });

  app.get('/v1/phones', async (req) => core.listPhones(phoneOf(req).id));

  app.delete<{ Params: { id: string } }>('/v1/phones/:id', async (req, reply) => {
    phoneOf(req);
    core.removePhone(req.params.id);
    return reply.code(204).send();
  });

  app.post('/v1/unpair', async (req, reply) => {
    core.removePhone(phoneOf(req).id);
    return reply.code(204).send();
  });

  // ---- library

  app.delete('/v1/pack', async (req, reply) => {
    phoneOf(req);
    core.removePack();
    reply.code(204);
  });
  app.get('/v1/library', async (req) => {
    phoneOf(req);
    return core.listLibrary();
  });

  app.get<{ Params: { id: string } }>('/v1/library/sources/:id', async (req) => {
    phoneOf(req);
    return core.librarySource(req.params.id);
  });

  app.delete<{ Params: { id: string } }>('/v1/library/sources/:id', async (req, reply) => {
    phoneOf(req);
    core.removeSource(req.params.id);
    return reply.code(204).send();
  });

  app.get('/v1/library/suggestions', async (req) => {
    phoneOf(req);
    return core.categorySuggestions();
  });

  app.post('/v1/library/suggestions/dismiss', async (req, reply) => {
    phoneOf(req);
    core.dismissSuggestions((req.body ?? {}) as Partial<SuggestionDismiss>);
    return reply.code(204).send();
  });

  app.patch<{ Params: { id: string } }>('/v1/library/sources/:id', async (req) => {
    phoneOf(req);
    return core.changeSource(req.params.id, (req.body ?? {}) as Partial<SourceChange>);
  });

  app.post('/v1/library/notes', { bodyLimit: 512 * 1024 }, async (req, reply) => {
    phoneOf(req);
    return reply.code(201).send(await core.addNote((req.body ?? {}) as Partial<NoteInput>));
  });

  app.put<{ Params: { id: string } }>('/v1/library/notes/:id', { bodyLimit: 512 * 1024 }, async (req) => {
    phoneOf(req);
    return core.updateNote(req.params.id, (req.body ?? {}) as Partial<NoteInput>);
  });

  app.post('/v1/library/draft', { bodyLimit: 512 * 1024 }, async (req) => {
    phoneOf(req);
    return core.draftNote((req.body ?? {}) as Partial<NoteDraftRequest>);
  });

  // Base64 makes a file about a third bigger, plus room for the JSON around it.
  app.post('/v1/library/files', { bodyLimit: Math.ceil((UPLOAD_MAX_BYTES * 4) / 3) + 64 * 1024 }, async (req, reply) => {
    phoneOf(req);
    return reply.code(201).send(await core.addFile((req.body ?? {}) as Partial<FileUpload>));
  });

  // ---- deep research: plan (nothing sent), run (the approved searches), save (the pages kept)

  app.post('/v1/research/plan', async (req) => {
    phoneOf(req);
    return core.researchPlan((req.body ?? {}) as { topic?: unknown });
  });
  app.post('/v1/research/run', async (req) => {
    phoneOf(req);
    return core.researchRun((req.body ?? {}) as { id?: unknown; queries?: unknown });
  });
  app.post('/v1/research/save', async (req) => {
    phoneOf(req);
    return core.researchSave((req.body ?? {}) as Partial<ResearchSaveRequest>);
  });

  /** Only while the owner's test recording is on. The chat history isn't repeated, and icons are left out. */
  const recorded = async <T>(kind: string, body: unknown, run: () => Promise<T>): Promise<T> => {
    const { history: _h, ...asked } = (body ?? {}) as Record<string, unknown>;
    const plain = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'icon' ? undefined : x)) ?? 'null') as unknown;
    try {
      const out = await run();
      core.recording.add(kind, { asked, got: plain(out) });
      return out;
    } catch (err) {
      core.recording.add(kind, { asked, failed: (err as Error).message });
      throw err;
    }
  };
  app.put('/v1/recording', async (req) => {
    phoneOf(req);
    core.recording.set(((req.body ?? {}) as { on?: unknown }).on === true);
    return { on: core.recording.on };
  });

  app.post('/v1/plan/checkout', async (req) => {
    phoneOf(req);
    return core.billing('checkout');
  });
  app.post('/v1/plan/portal', async (req) => {
    phoneOf(req);
    return core.billing('portal');
  });
  app.post('/v1/clarify', async (req) => {
    phoneOf(req);
    return recorded('clarify', req.body, () => core.clarify((req.body ?? {}) as Partial<ClarifyRequest>));
  });
  app.post('/v1/lookup/brief', async (req) => {
    phoneOf(req);
    return recorded('lookup/brief', req.body, () => core.lookupBrief((req.body ?? {}) as Partial<LookupBriefRequest>));
  });
  app.post('/v1/lookup/plan', async (req) => {
    phoneOf(req);
    return recorded('lookup/plan', req.body, () => core.lookupPlan((req.body ?? {}) as Partial<LookupPlanRequest>));
  });
  app.post('/v1/lookup/run', async (req) => {
    phoneOf(req);
    return recorded('lookup/run', req.body, () => core.lookupRun((req.body ?? {}) as Partial<LookupRunRequest>));
  });

  app.get('/v1/plan', async (req) => {
    phoneOf(req);
    return core.plan();
  });

  // Services: keys are accepted only over the encrypted link (vaultPhone).
  app.get('/v1/services', async (req) => {
    phoneOf(req);
    return core.listServices();
  });
  app.put<{ Params: { id: string } }>('/v1/services/:id', async (req) => {
    vaultPhone(req);
    return core.setService(req.params.id, (req.body ?? {}) as Partial<ServiceUpdate>);
  });
  app.delete<{ Params: { id: string } }>('/v1/services/:id', async (req) => {
    vaultPhone(req);
    return core.removeService(req.params.id);
  });

  // ---- encryption at rest (docs/SECURITY.md). Secrets travel only over the encrypted link.

  const vaultPhone = (req: FastifyRequest): PhoneRow => {
    const phone = phoneOf(req);
    if (!phone.encrypted) throw new CoreError('encryption_required', 'Pair this phone again to use the encrypted link first.', 403);
    return phone;
  };

  app.get('/v1/vault', async (req) => core.vaultStatus(vaultPhone(req).id));
  app.post('/v1/vault/setup', async (req) => core.vaultSetup(vaultPhone(req).id, (req.body ?? {}) as Partial<VaultSecret>));
  app.post('/v1/vault/confirm', async (req) => core.vaultConfirm(vaultPhone(req).id, (req.body ?? {}) as Partial<VaultSecret>));
  app.post('/v1/vault/unlock', async (req) => core.vaultUnlock(vaultPhone(req).id, (req.body ?? {}) as Partial<VaultSecret>));
  app.post('/v1/vault/recover', async (req) => core.vaultRecover(vaultPhone(req).id, (req.body ?? {}) as Partial<VaultSecret>));
  app.post('/v1/vault/enroll', async (req) => core.vaultEnroll(vaultPhone(req).id, (req.body ?? {}) as Partial<VaultSecret>));
  app.post('/v1/vault/backup', async (req) => {
    vaultPhone(req);
    return core.backup();
  });
  app.post('/v1/vault/restore', { bodyLimit: 120 * 1024 * 1024 }, async (req) => core.restore(vaultPhone(req).id, (req.body ?? {}) as Partial<RestoreRequest>));

  app.get('/v1/updates', async (req) => {
    phoneOf(req);
    return core.checkUpdates();
  });

  app.post('/v1/updates/rollback', async (req) => {
    phoneOf(req);
    return core.rollbackUpdate();
  });

  app.post('/v1/updates/apply', async (req) => {
    phoneOf(req);
    return core.applyUpdate();
  });

  app.get('/v1/stream', { websocket: true }, (socket) => handleStream(core, socket));

  app.get('/', async (req, reply) => {
    if (!localOnly(req, reply)) return reply;
    return reply.type('text/html; charset=utf-8').send(await pairPage(core));
  });

  // The custom header forces a CORS preflight, so other websites can't open pairing.
  app.post('/local/pair', async (req, reply) => {
    if (!localOnly(req, reply)) return reply;
    if (req.headers['x-bevel-local'] !== '1') return reply.code(403).send(errorBody('bad_request', 'Missing header.'));
    const w = core.openPairing();
    return { expiresAt: w.expiresAt };
  });

  return app;
}
