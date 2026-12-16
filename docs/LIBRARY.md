# The knowledge library (design, for review)

Status: proposal, 29 Nov 2026. Steps 1 (the library database), 2 (library screen, notes, file upload, delete) 3 (conversations on the phone, "Add to library"), 4 (deep research, first version) and 5 (encryption at rest and backup, see SECURITY.md) are built. Answering uses the whole library and works with no pack installed.

Bevel is a personal knowledge device. Its library is the product: what the owner chose to keep, stored on the Bevel, searchable in a fraction of a second, and cited in every answer.

## Principles

1. **The library lives on the Bevel. Conversations live on the phone.** Chatting adds nothing to the Bevel. Something goes into the library only when the owner says so ("Add to library", upload, type a note, learn a topic).
2. **A new phone keeps the library and loses the chat history.** Pair a new phone and every source is there. Old conversations stayed on the old phone.
3. **Every piece of knowledge has a source** the owner can see, edit and delete. Deleting a source removes everything derived from it.
4. **Nothing leaves the device without the owner asking.** The only outgoing traffic is updates and the web-learning skill, which shows what it will search and fetch before it does.

## Storage: one SQLite file

Today a pack is a folder with an `index.json` that's rebuilt on every install and held in memory. That can't take one note at a time, edit or delete a single item, or grow for years. The library replaces it with one database, `data/library.db` (Node's built-in `node:sqlite`, with FTS5 confirmed available in SQLite 3.54).

| Table | Holds |
|---|---|
| `sources` | One row per thing the owner added: `id`, `kind` (`file`, `note`, `chat`, `web`, `pack`), `title`, `origin` (file name, URL, or "from a conversation, 29 Nov"), `collection` (optional, such as "Electrical engineering"), `added_at`, `updated_at`, `content_hash` |
| `chunks` | Excerpts of about 900 characters: `id`, `source_id`, `ord`, `heading`, `text`. Deleted with their source. |
| `chunks_fts` | FTS5 index over `chunks` (title, heading, text), updated by triggers. Keyword search from disk, with BM25 ranking built in. |
| `vectors` | `chunk_id`, `model`, int8 embedding blob plus a scale. A quarter the size of float32. |
| `files` | The original uploaded file (or a path to it), so it can be re-read when the chunker or embedding model changes. |
| `meta` | Schema version, the embedding model in use. |

A memory from chat is a short `chat` source holding the text the owner approved, which they can edit. It doesn't need its own table, and because conversations aren't on the Bevel there's nothing to link back to.

## Search

1. FTS5 finds the top 50 excerpts by keyword (exact names, numbers, part codes).
2. The vector search compares the question's embedding with every excerpt's embedding. They're held in memory as one `Int8Array` (about 77 MB at 100,000 excerpts with 768 dimensions).
3. The two lists are merged (reciprocal rank fusion) and the top K go to the model.

Measured on the founder's Mac: about 5 ms for 10,000 excerpts and about 50 ms for 100,000, without any vector index. Answer time is set by the model, not by search. If the library outgrows that, the `sqlite-vec` extension can index the same `vectors` table.

Changing the embedding model re-embeds from `chunks` in the background. Search uses keywords alone until that finishes.

## Adding knowledge

| Way | How |
|---|---|
| Upload a file | From the phone (document picker or share sheet) to `POST /v1/library/files`. Same readers as today: md, txt, csv, json, pdf, docx. |
| Type a note | A note screen in the app. Saved as a `note` source and editable later. |
| Add to library | On any message in a chat: the app sends the text (the owner can trim it first) as a `chat` source. |
| Learn a topic from the web | "Learn the basics of electrical engineering": see below. |
| Install a pack | A ready-made collection (still useful for a starter library, or for the business version). An update replaces that collection's sources. |

### Deep research: learning a topic from the web (a Bevel skill)

It works like the deep research in current AI apps, but the result goes into the owner's library.

1. The owner asks, for example "Learn the fundamentals of electrical engineering: circuits, Ohm's law, AC versus DC".
2. Bevel writes a research plan: subtopics and the search queries for each. **The owner sees the queries before anything is sent.**
3. Bevel searches, fetches the most promising pages from many sites, extracts the main text, and drops boilerplate, duplicates and low-quality pages. It reads, then searches again where the plan has gaps, within limits on rounds, pages and time.
4. Bevel writes a report with [n] citations to the pages it used.
5. The owner reviews the report and the list of pages (title, site, length), and keeps all or some of them.
6. The result is saved in a collection named after the topic: the report as one source and each kept page as a `web` source with its URL. Later answers cite the original page, not only the summary.

It runs as a background job with progress in the app ("Searching… 12 pages read…"), and it can be stopped.

**What leaves the device:** the search queries go to the search service, and each page fetch goes to that site. Nothing from the library or the owner's chats is sent. The search service can be swapped:

| Option | Trade-off |
|---|---|
| A search API (such as Brave Search, Tavily or Exa) | Best results and the simplest setup. The service sees the queries. Paid per search. |
| SearXNG, self-hosted | More private, since it spreads queries across engines. Needs a server to run. |

The proposed start is a search API behind a `SearchProvider` interface (like `LlmProvider`), with SearXNG as the private option. **Decision needed:** which API to start with.

**Model:** planning, reading and writing a report is much harder than answering from excerpts. `llama3.2` (3B) is likely too weak, and on the device a topic could take minutes. This needs measuring (add a research bench) and may need a larger model used only for research.

### Deep research as built (30 Nov 2026)

- **App:** Library → **Learn a topic from the web** (`app/src/app/research.tsx`).
- **Core:** `researchPlan`, `researchRun` and `researchSave` in `core.ts`; the search services are in `core/src/research/search.ts`.
- **Plan:** the local model writes 3 to 5 searches. The app shows them, the service's name and the host that receives them. The owner can remove searches. Nothing is sent before they tap Search.
- **Run:** the top 3 results per search, 12 pages at most. Pages are read as plain text: Wikipedia through its extracts API; other pages with menus, scripts and footers stripped. Pages on this computer or the local network are refused, including after redirects.
  - **Wikipedia's limits:** pages are read one at a time with a pause. "Too many requests" (429) is retried with a back-off.
- **Save:** the kept pages become `web` sources in a `topic` collection named after the topic, each cited by its URL. The optional report is a `note` in the same collection, with citations turned into page names. Deleting a topic's last source removes the topic.
- **Settings** (`research` in `bevel.config.json`):
  - `provider`: `wikipedia` (the default, no account), `brave` (with `braveKey`, or `BEVEL_BRAVE_KEY`), or `searxng` (with `searxngUrl`, and `format=json` enabled on the server).
  - `language`: Wikipedia's language.
  - `contact`: optional. It's added to the User-Agent, which Wikipedia asks for. Empty by default, so nothing about the owner is sent.
- **Measured** with Wikipedia and `gemma3:4b` on the founder's Mac:
  - plan: about 1.6 s;
  - search and read 9 pages: about 6 s;
  - save 5 pages with a report: about 11 s.
- **Next:** a stronger model for the report through delegation (`DELEGATION.md`), a second round of searches for gaps, and progress while it runs.

## Conversations move to the phone

- The app stores conversations locally (expo-sqlite) and shows history from there.
- `ask` carries the recent turns (`history`) so the model can follow up. Core keeps nothing after it answers.
- The `/v1/conversations` endpoints go away. This is a breaking change, so `API_VERSION` becomes 2.
- The business version (Core on a company server) will want server-side conversations again. It can keep today's code behind a setting.

## API v2 (outline)

- `GET /v1/library` lists sources and collections, with counts.
- `POST /v1/library/files` takes an upload. `POST /v1/library/notes` takes a note or a chat memory. `PATCH` and `DELETE /v1/library/sources/:id` edit and remove sources.
- `POST /v1/library/learn` starts a web-learning job, which streams progress and the list of pages found. `POST /v1/library/learn/:id/keep` adds the chosen pages.
- The `ask` stream message gains `history`.
- Packs and updates stay, installing into the library as a collection.

## Build order

1. **Library database.** Move packs into it with the same search quality: `npm run bench` must stay at 16/16. Migrate the installed pack on first start.
2. **Library screen and adding knowledge.** Browse, delete and edit sources, type a note, upload a file from the phone.
3. **Conversations on the phone.** Add "Add to library" and move to API v2.
4. **Learning from the web,** once the search service decision is made.
5. **Encryption at rest and backup.** One file to encrypt, and an encrypted export so the library survives losing the Bevel itself.

## Meeting and call notes (proposal, founder's idea, 29 Nov 2026)

Another source of knowledge that the owner approves before it's kept: Bevel listens to a meeting, writes notes, and offers them for the library.

1. In the app, the owner taps **Record meeting**. A clear banner shows while it records, and the app reminds them to tell the other people (see the law below).
2. The phone records with its microphone and streams or uploads the audio to the Bevel. Nothing goes to a cloud service.
3. The Bevel transcribes it (whisper.cpp, on the device) and the local model writes notes: a summary, decisions, action items with owners and dates, numbers and names mentioned.
4. The notes wait in an **Inbox** on the phone, as a draft. The owner edits, keeps all or part, or discards them. Only then do they become a `meeting` source in the library, citable like any note. The audio and transcript are deleted unless the owner chooses to keep them.

What phones allow:

| Situation | Possible? |
|---|---|
| In-person meeting, phone on the table | Yes: ordinary microphone recording. |
| Phone call on speakerphone | Yes, through the microphone: it records the room, including the speaker. |
| Capturing the call audio directly (cellular or WhatsApp-type calls) | No on iPhone. Android 10 and later block it for ordinary apps. |
| Zoom, Meet or Teams on the same phone | Generally no: these apps block other apps from capturing their audio. A later option is a desktop companion for the computer the meeting runs on. |

The law: recording a conversation without everyone's consent is illegal in many places (for example, in several US states and many countries, everyone on the call must agree). The app must never record silently or in the background without the banner. It should prompt "Let everyone know you're recording", and it can offer to start by saying so.

Needs: expo-audio for recording (check whether it works in Expo Go, or needs a development build), transcription on the Bevel (a speech-to-text model next to the chat model; measure speed and memory on the device), and an Inbox screen. Voice input (`CLAUDE.md` step 7) shares the speech-to-text part.

## Open questions

- **Search API for deep research** (above), and which model runs research.
- **Personal sample library.** Replace Demo Supply Co. with a fictional person's library (car, home, health appointments, a hobby, saved articles), plus bench questions with known answers. The "staff at a store" prompt becomes a personal one.

Decided: one owner can pair several phones. All of them share the library, and each keeps its own chats unless the owner adds one to the library.

## Made-up answers (built 30 Nov 2026)

The local model sometimes answers from its own head and cites an unrelated note. `core/src/knowledge/grounding.ts` compares words, in English only:

- **Doubtful** (under 40% of the question's words in the excerpts, or similarity under 0.6): the answer is held until it's checked, about a second. If under 25% of its own words (six or more) are in the excerpts or the chat, it becomes "That isn't in your library yet", with no sources.
- **Absent** (no shared words, similarity under 0.54, not about the owner, not a follow-up): that reply at once.
- **Measured** with `gemma3:4b`: the limits were set on 41 questions, then tried on 37 new ones. All 19 real ones were answered and no unrelated one was answered from outside the notes; one ("blood type") got a related fact instead.
- **Limits:** it doesn't catch a wrong answer built from the right notes, or one or two made-up words. A question worded unlike its note, and not about the owner, could be refused.

## Near-empty libraries (measured 30 Nov 2026)

With one unrelated note, `gemma3:4b` invented a flight date and a dentist, answered "How much runway do I have?" with "40 gardeners", and repeated the prompt's own example ("30 days with the receipt") as a fact. A similarity cut-off isn't the answer: 10 of 16 real short notes ("Left the Honda on level 3" for "Where did I park?") scored as low. So, in `knowledge/grounding.ts`:

- The prompt's example has no figures and nothing an owner would ask, and is refused if it comes back.
- A doubtful answer with a month no note has, or figures of which none is in the notes, is replaced by "That isn't in your library yet."
- When no word of the question is in the notes and similarity is under 0.55 (`far`), invented names and days are refused too, and the model is asked whether the **note** it used tells the answer. On 110 cases that caught 17 of 20 wrong answers and doubted 1 of 12 real ones; judging the answer instead caught 13 and doubted 3. A NO shows the note's own words ("I'm not sure this answers it. The closest note says: …"), never the model's sentence.
- Still possible: an invented word that is in an unrelated note ("Your lease ends in March").
