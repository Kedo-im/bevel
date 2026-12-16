# Bevel protocol v1

How the Bevel app talks to Bevel Core. Types live in `shared/protocol.ts`; this page explains them.

## Transports

| Link | Status | How |
|---|---|---|
| Wi-Fi | Works (test computer) | HTTP and WebSocket on port 7337 |
| USB-C | Planned | The device appears as a USB network adapter; the same HTTP API at a fixed address |
| Bluetooth LE | Planned | A GATT service carrying the same JSON stream messages, chunked |

Every link carries the same requests and messages, so only `app/src/api/link.ts` changes per link.

## Pairing

1. Someone opens pairing at the Bevel: by holding the button on the device, or by pressing **P** in the Bevel Core window on a test computer.
2. Bevel Core shows a QR code and a 6-digit code. The QR code holds `bevel://pair?h=<host>&p=<port>&c=<code>&n=<device name>&id=<device id>`.
3. The app calls `GET /v1/hello` to confirm the device ID and API version, then pairs with a PAKE keyed by the code (`POST /v1/pair/start`, then `POST /v1/pair/finish`; see `docs/SECURITY.md`). The code never crosses the network. Its name and `installId` travel sealed with the new key. `installId` is a random 16–128 character id (letters, digits, `-`, `_`) the app keeps for as long as it's installed, even after forgetting a Bevel. Core stores only its hash. When the same `installId` pairs again, the phone gets its old `phoneId` and its conversations back, with a new token.
4. Bevel Core returns `{ token, phoneId, device }`. The app keeps the token in secure storage and sends it as `Authorization: Bearer <token>`.

A code works once, expires after 5 minutes, and closes after 5 wrong tries. The device stores only a SHA-256 hash of each token.

## HTTP endpoints

All bodies are JSON. Errors are `{ "error": { "code", "message" } }` with the status shown.

| Method and path | Auth | Returns |
|---|---|---|
| `GET /v1/hello` | No | `Hello`: id, name, apiVersion, coreVersion, pairingOpen, testMode |
| `POST /v1/pair/start`, `POST /v1/pair/finish` | No | The PAKE (`docs/SECURITY.md`); finish returns a sealed `PairResponse`. Every start uses one of the window's 5 tries. `POST /v1/pair` (plain, version 1) now returns 410 |
| `POST /v1/secure` | Sealed | Every authenticated call below travels inside it, sealed with the phone's key: `{ v, kid, n, c }` in, `{ n, c }` out. A phone with a key calling a route in plain gets `encryption_required` 403 |
| ~~`POST /v1/pair`~~ | No | `PairResponse`. Errors: `bad_request` 400 (code or `installId` malformed), `pairing_closed` 403, `pairing_invalid` 403, `rate_limited` 429 |
| `GET /v1/device` | Yes | `DeviceInfo`: status, model (and whether it's ready), pack, battery |
| `GET /v1/conversations` | Yes | This phone's `ConversationSummary[]`, newest first |
| `GET /v1/conversations/:id` | Yes | `Conversation` with messages and their sources |
| `DELETE /v1/conversations/:id` | Yes | 204 |
| `GET /v1/phones` | Yes | `PhoneInfo[]`, with `current` marking the caller |
| `DELETE /v1/phones/:id` | Yes | 204, and that phone's token stops working. Its conversations are kept if it paired with an `installId`, deleted if not |
| `POST /v1/unpair` | Yes | 204, and the caller's token stops working. Conversations are kept as above |
| `GET /v1/updates` | Yes | `UpdateCheck`: `up-to-date`, `available` (with latest and notes) or `unavailable` (with detail) |
| `POST /v1/updates/apply` | Yes | `UpdateApplyResult`. Errors: `update_failed` 409 or 500 |
| `GET /v1/library` | Yes | `LibraryList`: every source (the owner's notes and files, then the pack's documents), the totals, and every My Data category with its count |
| `GET /v1/library/sources/:id` | Yes | `LibrarySourceDetail`, with the full text |
| `PATCH /v1/library/sources/:id` | Yes | `SourceChange` (`{ category }`) → `LibrarySource`. Moves a source to another category; `passwords` and unknown ids give `bad_request` |
| `GET /v1/library/suggestions` | Yes | `CategorySuggestions`: the owner's notes and files still in Knowledge that seem to belong in another category, found by fixed words (at least two different ones), never the model. Packs, web pages and dismissed sources are left out |
| `POST /v1/library/suggestions/dismiss` | Yes | `SuggestionDismiss` (`sourceIds`) → 204. "Keep in Knowledge": not suggested again. Kept in the library's `meta` |
| `DELETE /v1/library/sources/:id` | Yes | 204. Removes the source, its excerpts and vectors, and an uploaded file's copy on the device |
| `POST /v1/library/notes` | Yes | `NoteInput` → 201 `LibraryAddResult`. Up to 100,000 characters |
| `PUT /v1/library/notes/:id` | Yes | `NoteInput` → `LibraryAddResult`. Notes only; other sources give `bad_request` |
| `POST /v1/library/files` | Yes | `FileUpload` (`name`, base64 `data`, up to 15 MB) → 201 `LibraryAddResult`. md, txt, csv, json, pdf, docx; anything else gives `bad_request` |
| `POST /v1/library/draft` | Yes | `NoteDraftRequest` (`question` + `answer`, or `conversation`) → `NoteDraft`. The Bevel's model rewrites it as a self-contained note, in the answer queue. A draft that adds numbers or months not in the source, or runs much longer, is replaced by the plain text (`smart: false`), as in demo mode or when the model fails |
| `GET /v1/vault` | Sealed | `VaultStatus`: `state` (off, locked, unlocked), whether this phone is `enrolled`, and this run's `exchangeKey` |
| `POST /v1/vault/setup` | Sealed | `VaultSecret` (`{ u }` sealed to the exchange key, AAD `bevel-vault-v1|setup|<phoneId>`) → `VaultSetupResult` with the recovery key, shown once. Nothing is encrypted yet |
| `POST /v1/vault/confirm` | Sealed | `VaultSecret` with `{ u, recoveryKey }` → `VaultStatus`. Encrypts the library |
| `POST /v1/vault/unlock`, `/enroll` | Sealed | `VaultSecret` with `{ u }` → `VaultStatus`. Errors: `locked` 423 (wrong secret, or the phone isn't enrolled) |
| `POST /v1/vault/recover` | Sealed | `VaultSecret` with `{ u, recoveryKey }` → `VaultStatus`; also enrolls the phone |
| `POST /v1/vault/backup` | Sealed | `Backup`, which opens only with the recovery key (60 MB at most) |
| `POST /v1/vault/restore` | Sealed | `RestoreRequest` (`backup` plus `{ u, recoveryKey }`) → `VaultStatus`, onto a Bevel with no own notes or files that isn't protected yet |
| `POST /v1/updates/rollback` | Sealed | `UpdateApplyResult`: back to the version before the last update (`docs/UPDATES.md`). `UpdateCheck` now carries `signedBy`, `unsigned` and `previous` |
| `POST /v1/research/plan` | Sealed | `{ topic }` → `ResearchPlan`: the searches and where they'd go. Nothing is sent yet |
| `POST /v1/research/run` | Sealed | `{ id, queries }` (the approved searches) → `ResearchFindings` |
| `POST /v1/research/save` | Sealed | `ResearchSaveRequest` → `ResearchSaved`. The kept pages become `web` sources in a topic collection |
| `POST /v1/plan/portal` | Sealed | `{ url }`: Stripe's page to change the card or cancel |
| `POST /v1/plan/checkout` | Sealed | `{ url }`: the page to subscribe on, from Bevel Cloud |
| `POST /v1/clarify` | Sealed | `ClarifyRequest` → `Clarify`: the one detail to ask the owner for before answering or searching, or null. Nothing leaves the Bevel |
| `POST /v1/lookup/plan` | Sealed | `LookupPlanRequest` → `LookupPlan`: the words that would be sent, what to check in them, and where they'd go. Nothing is sent yet |
| `DELETE /v1/pack` | Sealed | Takes the added collection, and its kept versions, out of the library. The owner's own notes and files stay |
| `POST /v1/lookup/brief` | Sealed | `LookupBriefRequest` → `LookupBrief`: what an advanced model needs, found on the Bevel with names hidden. Sends only the request |
| `PUT /v1/recording` | Sealed | `{ on }`. Test computers only; off deletes the recording |
| `POST /v1/lookup/run` | Sealed | `LookupRunRequest` (the approved words) → `LookupAnswer` with page links. `Source` now has optional `sourceId` and `url` |
| `GET /v1/services` | Sealed | `ServiceInfo[]`, with keys shown only as `…1234` |
| `GET /v1/plan` | Sealed | `PlanInfo`: what Bevel Cloud includes and how much is used (`docs/CLOUD.md`) |
| `PUT /v1/services/:id`, `DELETE` | Sealed | `ServiceUpdate` → `ServiceInfo[]`. Needs Library protection unlocked; a new key is tested first |

Test computer only (loopback address and a localhost `Host` header): `GET /` shows the pairing page, and `POST /local/pair` with header `x-bevel-local: 1` opens pairing.

## Asking: WebSocket `/v1/stream`

```
app  → {"type":"auth","token":"…"}
core → {"type":"ready","device":{…}}
app  → {"type":"ask","requestId":"r1","text":"What's the return window?","conversationId":"cv_…"}   (omit conversationId to start a new one)
core → {"type":"start","requestId":"r1","conversationId":"cv_…","messageId":"ms_…"}
core → {"type":"sources","requestId":"r1","sources":[{"n":1,"title":"Returns and refunds","file":"returns-policy.md","heading":"Return window","snippet":"…"}]}
core → {"type":"token","requestId":"r1","text":"Customers "}   … many more
core → {"type":"done","requestId":"r1","messageId":"ms_…","stopped":false}
```

- Send `{"type":"cancel","requestId":"r1"}` to stop. The partial answer is saved with `stopped: true`.
- While a phone is authenticated it also receives `{"type":"status","status":"thinking"}` (or `idle`, `updating`), which can drive the status light in the app.
- Errors arrive as `{"type":"error","requestId":"r1","code":"…","message":"…"}`. Common codes: `no_pack`, `model_unavailable`, `bad_request`, `not_found`.
- One answer runs at a time on the device. Other questions wait their turn.

## Error codes

`unauthorized`, `bad_request`, `not_found`, `model_unavailable`, `no_pack`, `pairing_closed`, `pairing_invalid`, `rate_limited`, `update_failed`, `internal`. Messages are written for people and can be shown in the app as they are.

## Versioning

**Conversations live on the phone.** The app sends `ask` with `history` (the recent turns, oldest first, up to `HISTORY_MAX_TURNS`, each cut to `HISTORY_TURN_MAX_CHARS`). The Bevel answers from those turns and stores nothing; `start` then carries an empty `conversationId`. An `ask` without `history` (older apps) still makes the Bevel keep the conversation, and the `/v1/conversations` endpoints remain so the app can move those conversations to the phone once and delete them from the Bevel. `NoteInput.kind: "chat"` marks a note saved from a conversation ("Add to library"); those are editable like notes.

**My Data categories** (`docs/MYDATA.md`). Every `LibrarySource` has a `category` (`DATA_CATEGORIES` in `shared/protocol.ts`, mirrored in the app). `NoteInput` and `FileUpload` take an optional `category`; without one it's `knowledge`, so older apps keep working. A category's privacy level decides what may leave the Bevel. `passwords` is reserved for the password manager: Core refuses to put anything there, and search never returns it. The encrypted link carries `PATCH`.

Answers search the whole library: the pack and the owner's own notes and files. A Bevel with no pack still answers (a personal library can start blank), so asking no longer fails with `no_pack`. `DeviceInfo.library` gives the totals.

`API_VERSION` is 2 (the encrypted link). The app checks it before pairing and refuses a different version. Add fields freely; bump the version when something is removed or changes meaning.
