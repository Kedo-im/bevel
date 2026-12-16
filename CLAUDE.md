# Bevel: notes for Claude Code

## What this is

Bevel is a screenless pocket AI device (72 × 110 × 12 mm) that a business owns. Each unit runs a model loaded with that client's own knowledge, keeps data on the device, takes updates over the internet, and uses the phone as its screen.

This repo holds both halves:

- **`core/`: Bevel Core.** The device software. Today it runs on a test computer (`testMode: true`); later it runs on the device's embedded Linux. It handles pairing, knowledge packs, retrieval, streaming answers, conversations and updates.
- **`app/`: the Bevel app** (Expo SDK 58, React Native 0.88, Expo Router). It pairs with a Bevel, shows the device and its pack, streams answers with sources, and installs updates.
- **`desktop/`: Bevel App for the desktop** (Electron). The app's web build served from `app://bevel` in one window; windows 960 or wider get a sidebar and a centred column (`app/src/ui/Sidebar.tsx`), modelled on the website's laptop mockup. Read `desktop/README.md`.
- **`shared/protocol.ts`:** the contract between them. Read `docs/PROTOCOL.md`.
- **`cloud/`: Bevel Cloud**, the backend for web search, AI answers, plans and (later) billing, so owners need no API keys. Runs on the founder's Mac on port 7400 for now. Stores counts, never words; no request logging. Read `docs/CLOUD.md`. `shared/cloud.ts` holds its types; Core's side is `core/src/delegate/cloud.ts`.
- **The website** (bevelcomputer.com) is a separate repo, `Kedo-im/bevelcomputer.com`, at `~/Documents/bevel Website`: static HTML/CSS/JS on GitHub Pages. Its early-access waitlist goes to Firestore (Firebase project `kedo-f2b75`, collection `bevel_waitlist`), not to Bevel Cloud. That project's rules are shared with Kedo and the Beda waitlist: add to them, never replace them. Its Bevel App mockups (light theme, phone and desktop) are the reference for the app's light mode and the desktop app.
- **`shared/secure.ts`:** the encrypted link (PAKE pairing, sealed requests and stream frames), one implementation used by both, with `@noble` crypto in `shared/node_modules`. Read `docs/SECURITY.md`.

The founder builds and tests on a laptop with a local model (Ollama or LM Studio). The hardware goes straight to a manufacturer (ODM) later, with no Raspberry Pi stage.

## Direction (decided by the founder, 29 Nov 2026)

Bevel is **primarily a personal, sovereign knowledge device**, not a business appliance. The owner's library can start blank or from their own files, and it grows from their conversations: what they tell Bevel in chat becomes knowledge it can use and cite later. A business version is a separate product, most likely Bevel Core installed on a company's internal server for many employees to connect to, because company knowledge is shared and the company should own it.

The app and the answering prompt are personal (30 Nov 2026); the Demo Supply Co. sample pack and the business prompt remain in Core for tests and the later business version. The roadmap below has not yet been re-planned for the personal direction. Decided: the library lives on the Bevel, conversations live on the phone, and only what the owner explicitly adds (upload, note, "Add to library", learn a topic from the web) goes into the library. The design for review is `docs/LIBRARY.md`. The library is becoming **My Data** (16 Dec 2026): fixed categories (Memory, Knowledge, Identity, Work & Study, Money, Health, Travel & Vehicles, Media) whose privacy level decides what may leave the Bevel, records with fields beside documents, and Memory as facts approved from chats. Decided 16 Dec 2026, with a password manager as the Passwords category; steps 1 (categories in Core) and 2 (My Data screens, Sort your data) are built: `docs/MYDATA.md`. Finding a lost Bevel, even when off, and making a lost one useless (lost mode, erase, Find My and Find Hub in the hardware, a buzzer): `docs/FINDMY.md`, decided 16 Dec 2026. Bevel also delegates to outside models where the local one falls short (deep research first): a router on the device, a capability catalog delivered by updates, owner-held accounts, and approval before anything is sent. Design for review: `docs/DELEGATION.md`.

## Commands

```bash
# Core (Node ≥ 22.18; TypeScript runs directly, no build step)
cd core
npm run demo        # demo mode: mock model, sample pack, sample updates, pairing open
npm start           # Ollama by default; see README for flags
npm test            # node:test, 144 tests including app/src/api against a live Core
npm run bench       # sample questions against the real model: time to first token, correctness, citations
                    #   --pack ../sample-library for the personal sample (questions per pack in CASES)
                    #   --chat-model <name>  --runs 2  --show  --top-k 5  --provider openai  --embed-model none
npm run typecheck

# Cloud
cd cloud
npm start           # http://127.0.0.1:7400
npm test            # 15 tests, with a real Core using it (needs core's and shared's node_modules)
npm run admin       # keys, stripe (test mode only), claims, devices, plans, spend

# Desktop
cd desktop
npm run web         # app's web build into desktop/web
npm start           # the Electron window (npm run dev: on Expo's dev server)

# App
cd app
npx expo start
npm run typecheck
EXPO_OFFLINE=1 CI=1 npx expo export --platform web      # bundle check (also android, ios)
```

`npx expo install <pkg>` resolves SDK-compatible versions. If the Expo API is unreachable, prefix it with `EXPO_OFFLINE=1`.

## How it fits together

**Core** (`core/src`)

- `core.ts`: `BevelCore`, all behaviour, independent of transport. One answer runs at a time (a small device has one model); others wait in a queue. Emits `status` (idle, thinking, updating), `answered` and `paired` events.
- `server.ts`: Fastify HTTP + `@fastify/websocket`, a thin adapter over `BevelCore`. A future Bluetooth bridge is a second adapter over the same class.
- `stream.ts`: WebSocket `/v1/stream` (auth → ask → start, sources, token…, done).
- `knowledge/`: `reader.ts` (md, txt, csv, json, pdf via unpdf, docx via mammoth), `chunk.ts` (≈900-character excerpts, keeps headings), `library.ts` (`Library`: `data/library.db` with collections, sources, chunks, an FTS5 index kept in sync by triggers, and int8 vectors held in memory; hybrid search blends BM25 with cosine when the vectors match the current embed model), `search.ts` (the `SearchIndex` interface answering uses), `pack.ts` (manifest with optional `kind: "personal"`; installs a pack into the library as a collection and keeps the original files in `data/packs/<id>@<version>/files`; migrates v0.1 `index.json` packs once).
- `bench.ts`: `npm run bench`. Fixed questions with known answers (including a follow-up and one the pack doesn't cover), throwaway data folder, warm-up first.
- `assistant.ts`: builds the prompt with numbered excerpts and asks for [n] citations. Sources are sent before tokens.
- `llm/`: `OllamaProvider`, `OpenAICompatibleProvider` (LM Studio, llama.cpp's llama-server, vLLM), `MockProvider` (demo mode: quotes the best excerpt; parses the prompt format in `assistant.ts`, so keep them in step).
- `research/search.ts`: deep research's search services (Wikipedia, Brave, SearXNG), page reading (`readableText`), and `assertPublicHost` (no local-network fetches). The flow lives in `core.ts` (`researchPlan`, `researchRun`, `researchSave`). `lookupPlan` and `lookupRun` are "Look further" in a chat (`ui/LookLine.tsx`, `docs/DELEGATION.md`): one search, shown in the chat with a moment to cancel, answered from the pages alone. Keep it inline, with no sheet. Privacy there comes from fixed rules, never from the model: private-looking words wait for the owner's tap. The model calls in drafts, plans and reports share `complete()`, which waits in the answer queue.
- `delegate/`: `catalog.ts` (services, prices, privacy; never add one that trains on what's sent), `router.ts` (what a question needs, cheapest capable first), `ai.ts` (OpenAI Responses over fetch, Claude with `@anthropic-ai/sdk`). Keys and spending are in the encrypted library's `meta`.
- `delegate/brief.ts`: Bevel stands between the owner and Advanced AI: it asks the model what it needs, finds it in the library, asks the owner only when it must, hides names, and puts them back (`lookupBrief` in `core.ts`). No approval step: what it did folds into the answer. Private notes (health, money, family) are asked about first. Never make the owner talk to the AI directly.
- `delegate/tasks.ts`: requests to write, plan or code, told apart by fixed rules. Answered by the Bevel's own model with a writing prompt, or sent as written to Advanced AI. `assistant.ts` uses the personal prompt even when a business pack is installed.
- `signing.ts`: Ed25519 pack signatures (`bevel-pack.sig`), checked by `checkUpdates` and `applyUpdate`. `rollbackUpdate` reinstalls the previous version from `data/packs`.
- `vault.ts` and `knowledge/sealed.ts`: encryption at rest. The data key is wrapped per phone and by the recovery key in `vault.json`. The library lives in memory while unlocked, and on disk as a sealed snapshot plus a sealed changeset log (SQLite sessions; FTS shadow tables are skipped on replay and rebuilt by the triggers). Files are sealed as `*.bvenc`. Setup is two steps (`vaultSetup`, then `vaultConfirm`); keep the order copies → `vault.json` → remove plain files. Session changesets can turn delete+insert of one rowid into an UPDATE, so replay rebuilds the FTS index. `BevelCore.library` throws `locked` while locked. Load database bytes with `memoryDb()`, never `deserialize` directly, because a WAL-mode copy can't be opened in memory.
- `store.ts`: `node:sqlite` (no native add-ons). Phones (token and install-id hashes only), conversations, messages. Unpairing revokes the token but keeps the phone row and its conversations when it has an install id, so pairing the same app again brings them back. Columns added after v0.1 are migrated in the constructor.
- `pairing.ts`: 6-digit code, 5-minute window, 5 tries, one phone per window; QR payload `bevel://pair?h&p&c&n&id`.
- `updates.ts`: update source is a folder of pack folders or an https manifest with zip URLs (fflate).
- `pairpage.ts`: http://localhost:7337, a big QR code, served to loopback with a localhost Host header only.

**App** (`app/src`)

- `app/` (routes): `_layout.tsx` (fonts, `DeviceProvider`, stack), `index.tsx` (home), `pair.tsx` (scan with expo-camera, or manual entry; also handles `bevel://pair?…` deep links), `chat/[id].tsx` (`id=new` plus `?q=` starts a conversation; tapping the title opens a `ui/Sheet.tsx` menu: add the whole chat to the library, select, or delete; long-press opens a message's menu: Copy, Edit (replaces that question and what follows), Select text, Share, Try again, Add to library, Select more (question/answer pairs, each its own note) or Delete; "✓ In library" under saved answers, and "All / N of M in your library" under the title, from `libraryStatus()`), `history.tsx` (all conversations, delete), `library/index.tsx` (My Data: the categories as tiles, Sort your data, new note, add a file), `library/category/[category].tsx` (one category's items), `library/sort.tsx`, `library/[id].tsx` (`id=new` writes a note, in `?category=`; a note opens in an editor, other sources read-only; moves between categories; private categories covered until tapped). The screens say My Data; routes stay `/library`, `device.tsx` (settings).
- `api/`: `link.ts` (`BevelLink`: `HttpLink` for wifi and usb, `BluetoothLink` placeholder), `client.ts` (`BevelClient`), `pairing.ts`, `protocol.ts` (type re-exports plus mirrored constants).
- `state/conversations.ts`: conversations kept on the phone (one JSON file per conversation in `Paths.document/conversations`, plus an index; localStorage on web). `historyFor()` builds the turns sent with each ask. `moveConversationsFromDevice()` copies conversations an older version stored on the Bevel and deletes them there (run once per connection by `state/device.tsx`).
- `state/draft.ts`: `noteFromAnswer()`, the plain note used when the Bevel can't write one. "Add to library" saves straight from the chat, with no editor: each selected pair becomes its own `chat` note (marked by `savedSourceId` on the answer), "Add this chat" one combined note (`savedSourceId` on the conversation), then a banner offers Undo. The owner edits a note later from its "✓ In library" mark. The chat checks those ids against the library when it opens, so deleted notes can be added again.
- Core's `draftNote()` (`POST /v1/library/draft`) writes the draft with the local model, and `faithful()` rejects drafts with invented numbers or months (the model once added an allergy date).
- `state/storage.ts`: the saved device and the app's `installId` (expo-secure-store; forgetting a Bevel keeps the install id).
- `state/device.tsx`: the saved device, polls `/v1/device` every 5 s while the app is in the foreground. When the Bevel doesn't answer it searches the Wi-Fi (`api/discover.ts`, expo-network) and moves to the new address once the Bevel proves itself with a sealed reply. Never erase the pairing on `unauthorized`: show Pair again. `reconnect.tsx` takes only the address from the QR code.
- `ui/pickFile.ts`: expo-document-picker, then React Native's `fetch(uri).blob()` and `FileReader` for base64 (legacy `readAsStringAsync` as a fallback). Don't use expo-file-system's `File.base64()` here: in Expo Go on Android it rejects the picker's copy with "missing read permission". Uploads travel as base64 JSON so `app/src/api` stays plain TypeScript.
- `ui/`: brand components (`Brand.tsx` has the mark, lockup and device art), `theme.ts` (tokens from the Bevel brand book, amber the only accent; a dark and a light palette that follow the phone's setting, the light one from the website's app mockups). Components read `useColors()`, `useType()` and a stylesheet from `makeStyles((colors) => …)` called as `useStyles()`: never a module-level `StyleSheet.create` with colours, which would stay in one mode. Amber as a fill is `accent`; amber text or icons use `accentText`, which is darker in light mode so it stays readable, `AnswerText.tsx` (light Markdown plus [n] citations).

## Conventions that matter

- **Core TypeScript runs under Node's type stripping.** Relative imports need `.ts` extensions, and only erasable syntax is allowed (no enums, namespaces or constructor parameter properties). `tsconfig` enforces `erasableSyntaxOnly` and `verbatimModuleSyntax`.
- **`app/src/api` must stay plain TypeScript**: `.ts` import extensions, no React Native imports. Core's tests import it to run the app's networking against a live Core. `app/src/api/package.json` marks it as ESM for Node; Metro ignores that.
- **The app imports `shared/protocol.ts` with `import type` only.** Constants are mirrored in `app/src/api/protocol.ts`, and a test checks they match. The exception is `shared/secure.ts`, which the app bundles: `app/metro.config.js` watches `../shared` and resolves its `node_modules`. Run `npm install` in `shared/` too. `app/src/state/random.ts` provides `crypto.getRandomValues` (expo-crypto) and must stay the first import in `_layout.tsx`. Keep `shared/secure.ts` free of `TextEncoder`/`TextDecoder` and Node built-ins (Hermes).
- **Changing the API** means updating `shared/protocol.ts`, the Core route, the app client, `docs/PROTOCOL.md` and the tests together. Bump `API_VERSION` for breaking changes; the app refuses to pair with a different version.
- **Expo:** read `app/AGENTS.md` (Expo changes every SDK; check the versioned docs, use Expo Router, `npx expo install`). Everything used so far works in Expo Go. BLE or speech recognition will need a development build.
- **Privacy is the product.** The library and conversations stay on the device. Never add analytics, or cloud calls that send library contents or questions off the device. The one exception (founder's decision, 29 Nov 2026) is delegation to outside services as designed in `docs/DELEGATION.md`: web search shows its words first; Advanced AI (chosen by the owner, remembered) gets only the facts a request needs, with names hidden, and every answer shows what was shared (founder, 1 Dec 2026). Health, money and family notes are used only when the owner says so.
- **Sample data is fictional** (Demo Supply Co., 555-01xx phone numbers). Mark placeholders clearly in anything that ships.

## Status (v0.1, November 2026)

Works and is tested: pairing by QR or code; token auth and unpairing; installing packs (md, txt, csv, json, pdf, docx); hybrid search; streaming answers with sources and [n] citations; stopping an answer; follow-up questions; conversations kept on the phone (the Bevel stores none; older ones move to the phone once), with "Add to library" to keep an answer; a queue for several phones; updates from a folder or URL; Ollama, OpenAI-compatible and demo providers; the app's flows in a browser run (pair, ask, sources, follow-up, update, settings, stop). On a physical Android phone in Expo Go (29 Nov 2026): pairing by code against a real model, the keyboard (every screen with an input uses `keyboardBehavior` from `ui/keyboard.ts`, because Android is edge-to-edge) and chat scrolling (follows the stream only while at the bottom), the history screen with delete, and conversations coming back after forgetting and pairing again (`installId`), opening sources, installing an update (1.1.0 from a folder source), and stopping an answer; the library (writing a note and asking about it, uploading a PDF from the phone); conversations on the phone, long-press selection, saving answers and whole chats straight to the library with Undo, and the "In library" marks; finding the Bevel at a new address on the Wi-Fi and reconnecting by itself (30 Nov 2026).

Not yet: tests on a physical iPhone (Android passed every flow, including QR pairing), USB-C and Bluetooth links, voice input, the device hardware port, and store builds. Also on the phone (30 Nov 2026): web search through Bevel Cloud with Brave, the narrowing questions, site icons, Bevel Plus in Stripe test mode (subscribe, cancel, subscribe again), AI answers through Bevel Cloud, the long-press menu, and Advanced AI answers. Built but not yet tried on a phone: scan to reconnect, Library protection and backups, update signing and rollback, deep research, answer feedback, the Advanced AI brief (`delegate/brief.ts`), the test recording, follow-ups in context (`delegate/context.ts`), the check against made-up library answers, and the owner's own service keys.

## Next steps, in order

1. **Run with a real model on the founder's laptop.** Started 29 Nov 2026 on an Apple M6 with 32 GB, Ollama, `nomic-embed-text`, `topK` 5, sample pack, `npm run bench -- --runs 2`:

   | Chat model | Correct | First token (warm) | Total | Notes |
   |---|---|---|---|---|
   | `llama3.2` (3B) | 16/16 | ≈0.2 s | ≈0.5 s | Accurate and fast on the store sample. Leaves out [n] on about 40% of answers. |
   | `gemma3:4b` | 14/16 | ≈0.5 s | ≈1.0 s | Cites well, but said staff can approve 12% themselves (wrong). Writes `[1, 2]`. |
   | `qwen2.5:7b` | 14/16 | ≈0.4 s | ≈1.1 s | Cites everything, but said full refunds run for 30 days (the pack says 14). |

   On the personal sample library (`npm run bench -- --pack ../sample-library --runs 2`): `llama3.2` 16/18 (misread 13 months of runway as 3) and 6/18 cited; `gemma3:4b` 18/18, all cited, ≈0.4 s first token; `qwen2.5:7b` 18/18, all cited. **The default is now `gemma3:4b`** (founder's decision, 29 Nov 2026), because the product is personal.

   Earlier, the default was `llama3.2`. The prompt now asks for a number on every fact, bans "according to [1]" (users can't see excerpts), forbids guessing, and shows a one-line example. The app renders `[1, 2]` as `[1][2]`. Still to do: try a real client's documents (add their questions to `CASES` in `bench.ts`), test `historyTurns` on long conversations, and test the candidate device model under llama-server.
2. **Encrypt the link. Done 30 Nov 2026 (API v2), and pairing works on a physical Android phone in Expo Go (Hermes):** PAKE pairing plus XChaCha20-Poly1305 on every request and stream frame, in Expo Go (`docs/SECURITY.md`). Still to do: a cryptographer's review before customers; forward secrecy per session; pairing keys encrypted at rest (step 9).
3. **USB-C link.** The device presents itself as a USB network adapter (CDC-NCM) at a fixed address such as 10.55.0.1. Then the app's USB link is `new HttpLink('usb', '10.55.0.1', 7337, token)`. Add detection and a "Connected · USB-C" state.
4. **Bluetooth LE.** A GATT service that carries the same `ClientStreamMessage` and `ServerStreamMessage` JSON, chunked to the MTU. Implement `BluetoothLink` with react-native-ble-plx in a development build, and add pairing over BLE using the same code.
5. **Device port.** Bevel Core on ARM64 Linux with llama.cpp's `llama-server` as the runtime (`--provider openai`), drivers for the button (opens pairing) and the amber status light (follows `status` events), and battery level in `DeviceInfo`.
6. **Updates from a server. Signed packs and rollback done 30 Nov 2026** (`docs/UPDATES.md`; `core/src/signing.ts`; `npm run pack -- keygen` and `sign`; `trustedKeys` in the config; unsigned packs install only when `testMode`). Still to do: model updates, and a signed manifest for URL sources.
7. **Voice input** with expo-speech-recognition (development build). The design shows a mic in the ask field.
8. **A pack builder** for the founder to assemble and test client packs.
9. **Encryption at rest. Done 30 Nov 2026:** the phone unlocks the Bevel, with a recovery key as the fallback, plus encrypted backups shared from the phone (`docs/SECURITY.md`). On the device, add full-disk encryption of the data partition too.
10. **Store builds** with EAS (`eas build`, then `eas submit`).
