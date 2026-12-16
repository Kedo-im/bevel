# Updates: signed packs and rollback

Built 30 Nov 2026.

## Why sign

An update changes what Bevel knows, so a forged or altered pack could feed it wrong answers. Every pack update is checked before it installs. It must be signed with the publisher's Ed25519 key, and every file must be unchanged since signing.

## Publishing a pack

```bash
cd core
npm run pack -- keygen                 # once: writes publisher.key, and prints the public key
npm run pack -- sign ../my-pack        # writes my-pack/bevel-pack.sig
```

- **Keep `publisher.key` secret and backed up.** Whoever has it can sign packs that Bevels trust. `*.key` is in `.gitignore`.
- **Sign last:** after the final change to the pack, and before you zip it or copy it to the update source. Changing any file afterwards breaks the signature.
- **What's signed:** `bevel-pack.sig` covers every file except itself and hidden files: each relative path with its SHA-256, hashed together, then signed.

## Trusting a publisher

In `core/bevel.config.json`:

```json
{ "trustedKeys": [{ "name": "Bevel", "key": "<public key printed by keygen>" }] }
```

Or with the environment variable `BEVEL_TRUSTED_KEYS=Bevel:<key>`, using commas between several.

## What the Bevel accepts

| Update | Test computer (`testMode`) | Bevel device |
|---|---|---|
| Signed by a trusted publisher, files unchanged | Installs; the app shows "✓ Signed by …" | Installs |
| Unsigned | Installs; the app shows "Unsigned · allowed on a test computer only" | Refused |
| Signed, but a file changed, or the publisher isn't trusted | Refused | Refused |

`allowUnsigned` in the config overrides the default (which follows `testMode`).

## When updates are checked

- **From a folder source:** checked when the app checks for updates.
- **From a URL (zip):** checked after the download, before anything installs.

## Rollback

- **What's kept:** each installed version keeps its files in `data/packs/<id>@<version>/` (encrypted when Library protection is on).
- **Going back:** after an update, the app offers **Go back to version …**. `POST /v1/updates/rollback` reinstalls the previous version from those files, offline.
- **Going forward:** rolling back again returns to the newer version.

## Still to do

- Model updates as well as packs (the same signing, for model files).
- A signed manifest for URL sources, so the list of versions can't be tampered with either. Today each pack is signed, but the list isn't.
