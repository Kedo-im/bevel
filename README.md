# Bevel

The Bevel phone app, and **Bevel Core**: the local AI service that runs on the Bevel device. Until the hardware exists, Bevel Core runs on a test computer and the phone connects to it over Wi-Fi.

| Folder | What it is |
|---|---|
| `app/` | The Bevel phone app (Expo / React Native, for iPhone and Android) |
| `core/` | Bevel Core: pairing, knowledge packs, answers, updates |
| `cloud/` | Bevel Cloud: web search, AI and plans, so owners need no keys (`docs/CLOUD.md`) |
| `shared/protocol.ts` | The API both sides speak |
| `sample-pack/` | A made-up store's knowledge pack to try things with |
| `sample-library/` | A made-up founder's personal library (ideas, meetings, research, health, finance) |
| `sample-updates/` | A newer version of that pack, to try "Check for updates" |
| `docs/PROTOCOL.md` | The API in detail |
| `CLAUDE.md` | Notes for Claude Code to continue the work |

## Try it in about 10 minutes (demo mode, no AI model needed)

You need [Node.js](https://nodejs.org) 24 LTS (22.18 or newer works), and the free **Expo Go** app on your phone. Your phone and computer must be on the same Wi-Fi.

1. **Start Bevel Core** in a terminal:

   ```bash
   cd core
   npm install
   (cd ../shared && npm install)
   npm run demo
   ```

   It installs the sample pack and prints a QR code and a 6-digit pairing code. If your computer asks whether Node.js may accept network connections, allow it on private networks.

2. **Start the app** in a second terminal:

   ```bash
   cd app
   npm install
   npx expo start
   ```

   Scan the QR code Expo shows: with the Camera app on iPhone, or inside Expo Go on Android.

   Expo Go asks you to sign in: make a free account at expo.dev, run `npx expo login` on the computer, and sign in to Expo Go on the phone with the same account.

3. **Pair:** in the Bevel app, tap **Scan pairing code** and scan the QR code from the Bevel Core terminal. For a bigger code, open http://localhost:7337 in a browser on the computer. You can also tap **Enter code instead** and type the address and code it shows.

4. **Ask:** "How many days do customers have to return something?" The answer streams in with its sources. Then try **Check for updates** on the home screen: the demo finds version 1.1.0 of the pack.

In demo mode there's no AI model: answers quote the best-matching part of the knowledge pack. Everything else (pairing, streaming, sources, history, updates) is real.

## Use a real local model

**Ollama** (the default): install it from [ollama.com](https://ollama.com), then:

```bash
ollama pull gemma3:4b
ollama pull nomic-embed-text
cd core
npm start -- --pack ../sample-pack
```

Any Ollama chat model works: add `--chat-model <name>`. To compare models, run `npm run bench -- --chat-model <name>`: it asks the sample pack a fixed set of questions and shows the speed, the answers, and which answers are wrong. Bigger models answer better and slower; on a laptop, start small. Model names change over time, so check [ollama.com/library](https://ollama.com/library) for current ones.

**LM Studio or llama.cpp** (any OpenAI-compatible server): start its local server, then:

```bash
npm start -- --provider openai --chat-model <model id> --pack ../sample-pack
```

LM Studio's server defaults to `http://127.0.0.1:1234/v1`. For llama.cpp's `llama-server`, set `BEVEL_OPENAI_URL=http://127.0.0.1:8080/v1`. Without `--embed-model`, the pack uses keyword search, which works well for exact things like prices and SKUs.

If the model isn't ready, Bevel Core says why when it starts, and the app shows the same hint (for example, "Run: ollama pull gemma3:4b").

## Make a client's knowledge pack

1. Copy `sample-pack/` to a new folder.
2. Edit `bevel-pack.json`: `id` (lowercase, dashes), `name`, `business`, `version`, and optional `instructions` for the assistant.
3. Replace the documents. Supported: `.md`, `.txt`, `.csv`, `.json`, `.pdf`, `.docx`, in any subfolders.
4. Install it: `npm run pack -- install ../my-client-pack`

To ship an update, raise `version` and put the new pack folder in an update source: a folder, or a web address that serves a small manifest and zip files (see `sample-updates/README.md`). Start Bevel Core with `--update-source <folder or URL>`, and **Check for updates** in the app finds and installs it.

## Settings

Set these as command-line flags, in `core/bevel.config.json` (see `bevel.config.example.json`), or as environment variables.

| Flag | Environment | Default |
|---|---|---|
| `--provider` | `BEVEL_PROVIDER` | `ollama` (or `openai`, `mock`) |
| `--chat-model` | `BEVEL_CHAT_MODEL` | `gemma3:4b` with Ollama |
| `--embed-model` | `BEVEL_EMBED_MODEL` | `nomic-embed-text` with Ollama; `none` for keyword search |
| `--pack` | | Installs that pack on start if it's new or newer |
| `--update-source` | `BEVEL_UPDATE_SOURCE` | none |
| `--port` | `BEVEL_PORT` | `7337` |
| `--data` | `BEVEL_DATA_DIR` | `./data` |
| `--name` | `BEVEL_DEVICE_NAME` | `Bevel` + the last 4 characters of its ID |
| | `BEVEL_OLLAMA_URL` | `http://127.0.0.1:11434` |
| | `BEVEL_OPENAI_URL` | `http://127.0.0.1:1234/v1` |

Other commands: `npm run pack -- info`, `npm run pack -- reindex` (after changing models), `npm run phones`, `npm run phones -- --reset` (unpair every phone).

## Tests

```bash
cd core && npm test          # 134 tests, including the phone app's own networking code
cd core && npm run typecheck
cd app && npm run typecheck
```

## Troubleshooting

- **The phone can't reach the Bevel.** Check that both are on the same Wi-Fi. Guest networks and some office networks stop devices from seeing each other. Allow Node.js through the computer's firewall. Use the address Bevel Core prints.
- **The computer's address changed** (after a restart, for example). In the app, open the settings button, then **Change address**.
- **Start fresh.** Stop Bevel Core and delete `core/data` (or `core/data-demo`). That removes paired phones, conversations and installed packs.

## Security in this version

- Pairing needs someone at the Bevel: the code appears only there (on a test computer, in its own window or at localhost). It works once, expires in 5 minutes, and allows 5 tries.
- Each phone gets its own token. The device stores only a hash of it, and any phone can be unpaired.
- Conversations stay on the phone, and the library stays on the Bevel. Turn on **Settings → Library protection** to encrypt the library on the Bevel. After a restart it stays locked until your phone connects, and a recovery key unlocks it if you lose the phone. Backups are encrypted and open only with that recovery key.
- Traffic between the phone and the Bevel is encrypted (version 2, `docs/SECURITY.md`). Pairing never sends the code over the network: both sides prove they know it, and agree on a key only they have. Phones paired before version 2 show "Not encrypted" until you pair them again.
