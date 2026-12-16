# The encrypted link

Status: built 30 Nov 2026 (API version 2). The code is in `shared/secure.ts`, used by Core and the app alike. **It's our own composition of standard primitives: have it reviewed by a cryptographer before customers use it.**

## Why not TLS

TLS with a pinned device certificate needs a native module in the app, so it needs a development build instead of Expo Go. Encrypting at the application layer works in Expo Go today, protects the same things, and also works over Bluetooth later, because it seals the messages rather than the connection.

## Pairing: a PAKE keyed by the 6-digit code

A CPace-style password-authenticated key exchange over ristretto255 (`@noble/curves`).

1. **Phone → Bevel:** `POST /v1/pair/start` with a random 16-byte session id `sid` and the share `Ya = a·G`. `G = hash_to_ristretto255(DSI ‖ code ‖ deviceId ‖ sid)`, length-prefixed.
2. **Bevel → phone:** checks that pairing is open (each start uses one of the 5 tries), then replies with its share `Yb = b·G` and a proof `HMAC(kDevice, "device" ‖ transcript)`.
3. **The phone checks the proof.** A wrong code fails here. The phone then sends `POST /v1/pair/finish` with its proof `HMAC(kPhone, "phone" ‖ transcript)`, its name and its install id.
4. **The Bevel checks the phone's proof,** stores the 32-byte pairing key for that phone, and returns the token and device info sealed with that key.

Keys: `ISK = SHA-512(DSI-isk ‖ transcript ‖ K)` where `K = a·Yb = b·Ya`, then HKDF-SHA256 gives `kPhone`, `kDevice` and the pairing key. The transcript is `DSI ‖ sid ‖ Ya ‖ Yb ‖ deviceId`.

What this gives:
- **The code never crosses the network.**
- **No offline guessing:** someone who records the exchange can't test codes against what they recorded.
- **One guess per try:** an attacker in the middle gets one guess per attempt, and the window allows 5.
- **Both sides are proven:** each side proves it knows the code before anything is sealed.

## Every request after pairing

- **HTTP:** `POST /v1/secure` with `{ v: 1, kid: phoneId, n, c }`. The sealed request is `{ method, path, body, token, ts }`. Core opens it, refuses it if `ts` is more than 2 minutes off or the nonce was seen before, and runs the route internally. The reply is `{ n, c }`, sealed `{ status, body }`, bound to the request's nonce.
- **Stream:** the first WebSocket frame is `{ type: "secure", kid, n, c }`, holding `{ type: "auth", token, ts, cid }`. Every frame after that, both ways, is `{ n, c }`, with associated data `ws|cid|direction|seq`. The sequence number must go up by exactly one, so frames can't be replayed, dropped or reordered unnoticed.
- **Cipher:** XChaCha20-Poly1305 (`@noble/ciphers`), with random 24-byte nonces and one key per direction (HKDF from the pairing key).
- **Plain requests are refused** for a phone with a pairing key. Phones paired before version 2 keep working in plain until they pair again; the app shows "Not encrypted · Pair again".

Still sent in plain: `GET /v1/hello` (name, id, versions, whether pairing is open), and the pairing messages themselves (safe by design).

## Encryption at rest (built 30 Nov 2026)

The owner turns it on from Settings → Library protection. Their phone unlocks the Bevel, and a recovery key is the fallback (the founder's choice).

**Keys.** A random 32-byte data key encrypts the library. It's never written down: `data/vault.json` keeps it only wrapped.
- **Once for each enrolled phone,** with a key derived from that phone's unlock secret. That secret is 32 random bytes in the phone's Keychain or Keystore (`app/src/state/unlock.ts`), one per Bevel.
- **Once for the recovery key,** which is 160 bits written as 32 Crockford base32 characters in groups of four. It's shown once at setup and never stored.

**What's encrypted (XChaCha20-Poly1305 with the data key).**
- **The library:** it's kept in memory while unlocked. On disk it's `library.snapshot` (the whole database) plus `library.log` (one sealed SQLite changeset per write). The log is compacted into a new snapshot once it grows. Writes are flushed and files renamed atomically, and a record cut off by a crash is ignored.
- **Uploaded files and pack documents:** each one is sealed, `name` → `name.bvenc`. Readers get a decrypted copy in the temp folder for a moment, which must be RAM (tmpfs) on the device.

**Turning it on is crash-safe.**
- **Setup** only makes the keys in memory and shows the recovery key. **Confirm** (after the owner says it's saved) does the work.
- **Order:** encrypted copies are written and checked, then `vault.json` makes them the real library, then the plain files are removed. Startup drops an unfinished setup, and the next unlock finishes an interrupted clean-up.
- **Missing `vault.json`:** with an encrypted library and no plain one, Core refuses to start and touches nothing.
- **Replay:** the full-text triggers are dropped and the index is rebuilt, because an edit can replay as an UPDATE. A bad tail in the log is set aside (`library.log.tail`) and cut off, so later records stay reachable.

**Locked and unlocked.**
- **After a restart the Bevel is locked:** `/v1/device` reports `vault: "locked"`, and asking, the library and pack installs return `locked` (423).
- **The app unlocks it automatically** when it connects, and enrolls itself when it connects to an unlocked Bevel it can't yet unlock.
- **A new phone, or a lost one,** uses the recovery key once.
- **Unpairing a phone** deletes its wrap.

**Secrets in transit.** Unlock secrets and recovery keys are sealed to an x25519 key the Bevel makes fresh each run and keeps only in memory, on top of the encrypted link. Someone who records the traffic and later steals the Bevel, with its pairing keys, still can't recover them.

**Backups.** `POST /v1/vault/backup` returns the library and files sealed with the data key, plus the data key wrapped by the recovery key. So a backup opens only with the recovery key, and a cloud folder can't read it. The app saves it through the share sheet. `POST /v1/vault/restore` puts it onto a new Bevel whose library has no notes or files yet, and the restoring phone becomes the one that unlocks it. The limit is 60 MB for now; larger libraries need streaming.

## Reconnecting

- **The app never erases a pairing by itself.** A "not paired" reply can be faked, or come from another Bevel that now has the old address. The app shows **Pair again** and keeps the key. A wrong clock has its own error, `clock`.
- **Search** (`app/src/api/discover.ts`): after two failed checks it looks at the phone's own private /24 for the saved id, then again after one and five minutes, and starts over when the network changes.
- **A new address is saved only after a sealed answer**, from search, scan or typing. Phones without a pairing key never search.

## Not covered yet

- **Test recording** (test computers only, `core/src/recording.ts`) writes questions, answers and the note lines used to a plain file, `data/test-recording.jsonl`, even with protection on. Off by default, shown on the home screen, off after 7 days, deleted when turned off. Remove it before customers.
- **`core.db` isn't encrypted.** It holds the device id, phone names, token hashes, install-id hashes and pairing keys, plus conversations stored by app versions before conversations moved to the phone (the app moves those off and deletes them). It has to be readable while locked so phones can connect and unlock.
- **Plain copies may linger.** Turning protection on deletes the plain `library.db` and files, but flash storage can keep old blocks. On the device, put the data partition on full-disk encryption as well (LUKS or fscrypt, with the key in the secure element), and turn protection on before adding sensitive notes.
- **While unlocked, the library is in memory in the clear.** Someone with the running device and a way to read its RAM could read it. Locking on demand is a possible addition.
- Forward secrecy per session: a stolen pairing key would decrypt recorded traffic. Add an ephemeral X25519 exchange per stream session later.
- A compromised phone. Unpairing it from another phone revokes its key at once.
