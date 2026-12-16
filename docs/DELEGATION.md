# Delegating to other models (design, for review)

Status: first version built 30 Nov 2026 (the router, connected services, OpenAI and Claude answers inside Look further). Not tried with real keys yet. See also `LIBRARY.md`.

Bevel's own model runs on the device and answers from the owner's library. Some requests need more than a small local model can do well: deep research, long reasoning, large documents, code, images. For those, Bevel acts as a router. It decides what it can do itself, picks the best outside model for the rest, asks the owner, and brings the result back into the library if the owner wants to keep it.

## Principles

1. **The core stays on the device.** The library, conversations, memory and the router itself never move to the cloud. Bevel still works for everything local with no accounts set up.
2. **Nothing is delegated without the owner's say.** Web search shows its words with a moment to cancel. Advanced AI is chosen by the owner (and remembered), and every answer from it shows what was shared. Private notes are asked about first (see *Bevel stands between*).
3. **Send as little as possible.** By default Bevel sends only the task itself. Library excerpts or chat context go only when the owner ticks them in the approval screen.
4. **Results come home.** A delegated answer is shown with its source (which service, which model). The owner can add it to the library like anything else.
5. **The owner holds the accounts.** Bevel never resells access. When a task needs a service the owner hasn't set up, Bevel says why and walks them through adding an account.

## How Bevel decides

| Step | What happens |
|---|---|
| 1. Classify | The local model labels the request: answer from the library, a general question, deep research, long document, code, image, and so on. Cheap, and done on the device. |
| 2. Check what it can do itself | Each task type has a local-ability rating for the model currently installed, measured by the bench rather than guessed. |
| 3. Pick a specialist | From a **capability catalog**: which services and models are best for each task type right now, with rough cost and speed. |
| 4. Ask | The approval screen on the phone: the service, what's sent, the cost, and Approve, Always for this kind of task, Do it locally anyway, or Cancel. |
| 5. Run and return | The result streams back to the phone, labeled with where it came from. |

### The capability catalog

Which model is best at what changes every few months, so it can't be fixed in code. The catalog is a signed data file that Bevel receives through the same update channel as packs (`CLAUDE.md` step 6, signed updates). It lists the services, their models, the task types each is good at, the cost tier, and whether the service keeps or trains on data. Bevel ships with a default catalog, and the owner can override any choice.

## Two ways to pay: your own accounts, or a Bevel plan

Offer both. The owner chooses per service, and can mix them.

| | Bring your own account | Bevel plan (subscription) |
|---|---|---|
| Who it's for | People who already pay an AI provider, or want the most privacy | People who don't want to manage accounts and keys |
| How it connects | The owner's API key, stored on the Bevel. Requests go from the Bevel straight to the provider. | Requests go through a Bevel relay, which holds the provider accounts and bills one subscription |
| Privacy | Best: only the provider sees the request | The relay also handles the request. It must pass requests through without storing or logging content, and say so plainly. |
| Choice of model | Only the providers the owner has accounts with | Bevel can route to whichever model is best for each task |
| Cost | The provider bills the owner directly | One monthly price, with a usage allowance |

Notes:

- **A chat subscription isn't an API account.** Most consumer chat plans don't give an app API access. Owners who "already have an account" usually need to create an API key as well, often billed separately. The setup screen must explain this; check each provider's current terms when building it.
- **Reselling.** A Bevel plan means Bevel buys API access and resells it. Check each provider's commercial terms first.
- **Same rules either way.** The approval screen, "send as little as possible" and the delegation history apply whichever way the owner pays. With a Bevel plan, the approval screen also shows that the request goes through the Bevel relay.
- **Suggested order.** Build "bring your own account" first: it needs no servers, no billing and no reselling agreements. Add the Bevel plan once delegation proves useful.

## Accounts

- **Setup.** When a task first needs a service, the app offers a setup screen with what it's for, a link to the provider's sign-up page, and a field for the API key. Where a provider supports signing in to authorize an app, use that instead of pasting a key.
- **Storage.** Keys are stored on the Bevel, encrypted with a key held by the device (encryption at rest, `CLAUDE.md` step 9), so every paired phone can use them. They're shown only as `sk-…1234`.
- **Spending.** Show a monthly spending limit per service, and the usage so far.
- **Removal.** Removing an account deletes its key from the device.

## Pieces in Core

- **`DelegateProvider`**, an interface shaped like `LlmProvider` (chat, stream, cost estimate), with one adapter per service. Many services speak the OpenAI-compatible API, so `OpenAICompatibleProvider` already covers part of this.
- **`SearchProvider`**, for deep research (see `LIBRARY.md`).
- **`router.ts`**, which classifies a request, looks it up in the catalog, and produces a plan that the app shows for approval.
- **An approval step in the stream protocol:** Core sends `delegate_request` (service, what's sent, cost), and the app answers `approve`, `always`, `local` or `cancel`.
- **The settings screen** gets a Services section: accounts, permissions given ("always" choices), spending, and delegation history (what was sent, when, and to which service).

## The router and services (built 30 Nov 2026)

- **Rule (founder):** no fixed service. The cheapest connected one that can do the job well. `delegate/router.ts` sorts questions into general, web or hard with fixed rules; the local model may only raise general to web. Measured on 18 questions: rules alone 11 right, the model alone 15, together 17. The miss ("How do I incorporate in Delaware?") goes to Wikipedia first, and moves on if Wikipedia doesn't have it.
- **Order:** general → Wikipedia, then search, then a quick AI model. Web → search, then quick AI. Hard → a strong AI model first. A service that doesn't have the answer is followed by the next one.
- **No unrelated pages:** the local model must say the pages answer the question, or the service counts as not having it.
- **Money:** AI always waits for a tap with an estimate (choosing Advanced AI is that tap). Each service has a monthly limit that Core enforces on its own estimate. Costs are counted from the usage each service reports.
- **Keys:** only over the encrypted link, only with Library protection on, in the encrypted library (so a backup holds them, encrypted). Shown as "…1234". A key is tested before it's saved.
- **Models** (`delegate/catalog.ts`, checked 30 Nov 2026): OpenAI `gpt-4o-mini` quick and `gpt-6.2-astra` strong; Claude `claude-haiku-5-5` quick and `claude-opus-5-5` strong (with the API's safety fallback). Up to 3 searches each.
- **Left out, because what's sent may be used for training:** Gemini's free tier (also read by human reviewers, has no search, and its terms don't allow keeping grounded results as Bevel would), Tavily and Exa. Google's search API is closed to new customers. A ChatGPT or Claude plan can't be used as an API key. Running a search engine of our own isn't practical; SearXNG is possible for someone who hosts it.
- **Open:** Brave doesn't say whether it trains on searches, and its rules on storing results need reading before "Add to library" ships for Brave answers. Conversation context is never sent; a "send this excerpt too" choice comes later. The catalog should become a signed update.

## Asking first (built 30 Nov 2026)

- **Rule (founder):** before answering or searching, get the detail that would change the answer, such as which country a lawyer should be in.
- **When:** `delegate/clarify.ts` decides with fixed rules: finding people or businesses, official rules that differ by place, and open requests ("best laptop", "plan a trip"). Not for the owner's own things, facts, or a question that's already narrowed, and not for a place named earlier in the chat. Once per question. `gemma3:4b` can't judge when: it asked about all 24 test questions, 12 already specific.
- **What:** at most two questions about the request, one at a time, then how to answer. The place question is a template. The purpose question and its choices are written by the local model from the question and the ones before it, never the library (about 0.7 s); `parseClarify` drops a badly written one.
- **How (founder):** the standard question card (`app/src/ui/AskCard.tsx`): a full question, numbered choices, a row for the owner's own words, Back, Skip, and a close button. Writing in the message field answers too. It comes before an answer as well as before Look further.
- **Choices of place:** up to three countries or US states the library mentions, the phone's region, and Anywhere. Library places are counted on the Bevel; only a picked one becomes part of the question.
- **How to answer (founder):** the last question is which way: My library, Search the web, or Advanced AI model. It comes with any other question, and alone for a hard one or something to make. The choice is the approval; the words still show with a moment to cancel, For Advanced AI, names and terms the owner typed don't wait again, and neither does the price, which the choice already showed (founder: "why do we have to ask again?"). What still waits: the owner's own affairs, words that came from elsewhere in the chat, and a second AI service after the first. A web search still waits on private-looking words. `prefer` carries it through `lookupPlan` and `lookupRun`.
- **Plus when it's needed:** a choice the plan doesn't cover is marked Plus and opens `app/plus.tsx`; the question waits in the chat. Its button asks the cloud for a payment page (`POST /v1/plan/checkout`), which says it isn't available until payments are set up.
- **Writing, planning and code (founder, built 30 Nov 2026):** `delegate/tasks.ts` tells something to make from a question, with fixed rules (62 test phrases). The choice is **Bevel alone** or **Bevel with Advanced AI**; the web isn't offered.
  - *Bevel alone* uses a writing prompt in `assistant.ts`, with notes above 0.55 similarity as background, and isn't held to the library. It puts [brackets] where a fact is missing. Measured with `gemma3:4b`: it invented calendar dates, signed poems and added introductions until told not to, and can still mix up facts from two notes.
  - *Advanced AI* gets the request exactly as written (up to 4,000 characters), with line breaks and amounts. An email address or phone number in it waits for a tap. Writing and code send no web-search tool, so nothing goes into a search. Plans may search.
  - *Changes* ("make it shorter") go on where the draft was made. If an AI service wrote it, the draft goes back there with names hidden. A draft from the Bevel starts unticked.
  - *The owner's own affairs:* hard ones now offer My library or Advanced AI, never the web. A question (not a task) about them still waits for a tap.
  - *Saving:* something made, or an answer with code, goes into the library as it is, not summarised.
- **Made-up library answers** are caught by `knowledge/grounding.ts` (see `LIBRARY.md`), not by asking the model.
- **The place stays in the search:** it's added back if the model drops it. Country and state names and ordinary abbreviations don't count as private words.
- **Limits:** the rules are in English.

## Look further (built 30 Nov 2026)

- **In a chat:** the newest answer has thumbs up, thumbs down and **Look further**; tapping an older answer shows its row. When Bevel says something isn't in the library, Look further is a full button. Thumbs down asks Wrong (opens the notes used), Incomplete or Outdated (both lead to Look further). Feedback stays on the phone and trains nothing.
- **Approval:** `lookupPlan` gives the model only the question and the one before it, never the library or an answer. Founder's decision (30 Nov 2026): no sheet. Tapping Look further is the approval for a web search. The exact words show in the chat for two seconds with Cancel, then go; words that look private (a name, a number, the owner's own affairs) wait in the chat for a tap and can be edited. Leaving the chat before that sends nothing.
- **Privacy rules don't rely on the model.** Tested with `gemma3:4b`, it never recognised a private question and kept a company name and an amount. So emails, phone numbers and amounts are always removed (`scrubPrivate`), remaining names and numbers are listed to check (`wordsToCheck`), and questions about the owner's own affairs get a warning (`looksPersonal`).
- **Web answers:** up to 9 pieces, 3 from each page, with one source number per page. With fewer, `gemma3:4b` lost names; with 12 it mixed pages up and invented source numbers. Invented numbers are removed. It can still attach a fact to the wrong page or product, so links matter; a stronger model is the real fix.
- **Sources (founder):** library sources are cards under "From your library". Web sources are a row of site icons that opens a short list (`ui/WebSources.tsx`). The Bevel fetches the icons (`research/icons.ts`): what the page declares, its own site first, then the standard addresses. A declared icon can be on the site's separate image host. Pictures only, never SVG; `.ico` is turned into PNG; private addresses are refused; otherwise the site's first letter. For pages an AI answer cites, which the Bevel hasn't read, it asks only for the site's front page. The phone contacts no one.
- **In the conversation (founder):** the Bevel fits an outside answer into the chat with its own model; the chat is never sent on unless Bevel shows lines of it in the brief (`delegate/context.ts`). It fills in what "it" or "that" means, checked by fixed rules, then searches for and answers that question. Words taken from the library's answers wait for the owner's tap. Above the answer, "Earlier: …" repeats the sentence from the chat it's about, word for word, picked by similarity (above 0.43).
- **Bevel stands between the owner and Advanced AI (founder, 1 Dec 2026):** "I am communicating with Bevel, and it stands between me and any advanced AI help it gets." The owner never talks to the AI. (The first version offered lines to tick, so "Plan my launch" came back generic.) `POST /v1/lookup/brief`, `delegate/brief.ts`:
  1. **Ask what's needed.** The cloud's `POST /v1/needs` sends only the request to the cheap model, which lists up to 7 facts it needs, never identity. Not counted as an AI answer; limited on its own. Names in the request that the library knows are hidden already. Code, poems and translations skip this.
  2. **Find it here.** "What is it about?" comes first and is looked up by its own check; if it isn't found, Bevel asks only that. For each other need, `gemma3:4b` says YES or NO to each of the closest passages, and at most 7 passages in all go **as written**. Two other ways failed: single lines (a PDF gave "launch; Core-3588JD4", a parts table's row) and answers in the small model's words ("You have 200 pre-orders", when the note says none may be promised before that). The strong model does the reading.
  3. **Ask the owner** for at most 3 things, only when it found fewer than 3, on the usual question card. Afterwards Bevel offers to keep those answers in the library.
  4. **Hide who it's about.** People, firms and products become `[Person 1]`, `[Company 1]`, `[Product 1]`. The model names them; capitals inside sentences catch what it misses; when unsure, it's hidden. Places, units, codes and technologies stay; the model's word that a firm is public isn't taken. Contacts, passwords, codes and identity numbers are never used.
  5. **No approval step (founder, 1 Dec 2026):** "users won't care to see what Bevel will share, they don't want that much steps, they just want quality responses through their Bevel." What Bevel does shows as one quiet line while it works and folds into the answer; opening it lists the steps and exactly what was shared. Bevel stops to ask only before using health, money or family notes, when a request has contact details in it, and when it found fewer than 3 facts. The first choice of Advanced AI is remembered (`aiAuto`, off in Your plan). This replaces "the owner sees what will be sent and approves it" for Advanced AI; web search still shows its words.
  - **How it shows (founder, 2 Dec 2026, "like the Claude app"):** a step line while Bevel reads its notes (`ui/Steps.tsx`; a tap opens the steps in a sheet), then a short note from Bevel saying what it found and what's next (`state/progress.ts`), then a second step line with a timer while Advanced AI works, then the answer. The lines stay above the answer; the second one's sheet lists exactly what was shared. The note is fixed sentences around the owner's own words, never the small model's, which invents.
  - **Notes while it works (founder, 2 Dec 2026):** the message field stays open. Before anything leaves, a note joins the lookup (`OWNER_NOTE` in `answers`), costs nothing and shows as "Took your note". While Advanced AI or Bevel is answering, it waits above the field ("Sends when Bevel finishes") with **Send now**, which starts again with the note; an Advanced AI reply already on its way is dropped and still counts.
  6. **Answer as Bevel.** The AI writes to the owner in Bevel's voice, asks nothing back and states any assumption. The real names are put back on the Bevel; Core hides them again in anything the phone sends.
  - Measured on six requests against the sample library: launch, pitch, supplier reply and radio comparison found 3–7 passages in 2–7 s; a trip and a workout found only private ones, which are asked about, and asked the owner the rest. Some lines are only loosely related, and nothing checks them before they go. A hidden name can still be guessed from the facts around it.
  - Two stops for a small model: text is quoted and marked, or it does the request instead of listing names; and stopping early cancels the generation.
- **The small model never rewords what came back.** Measured on ten conversations, `gemma3:4b` turned "mostly in people who rarely drink it" into "mostly in you", dropped facts, invented a source and added judgements, some past fixed checks. Both it and `qwen2.5:7b` changed "amoxicillin" to "penicillin". Interpreting an answer needs a stronger model that has the context, which the owner would have to approve sending.
- **No dead ends:** when the last search service has no clear answer, the pages found are shown as links. Asking again after everything has looked lets the owner change the words. A narrowed question starts fresh.
- **Result:** its own message marked "From the web", with links. Pages are indexed in memory only and never touch the library unless the owner adds the answer; the note then keeps the links.
- **AI services join here:** add a `LookupDestination` (`id`, `name`, `sendsTo`) and a branch in `lookupRun`. The button, the line in the chat and the labelled answer stay the same ("Asking …"). An AI service needs more than short words, so it waits for a tap (choosing Advanced AI is one), and must also show any context it would get, the cost, and whether the provider keeps the data.

## Order

This builds on the library (`LIBRARY.md`, steps 1 to 3). Deep research is the first delegated task, because it needs a search service and a stronger model.

1. `DelegateProvider` plus one service, with the approval step and the account setup screen.
2. Deep research through it.
3. The router and the catalog, so Bevel chooses rather than the owner.
4. More task types (long documents, code, images) as the bench shows where the local model falls short.

## Open questions

- **Which services go in the first catalog?** Compare current providers on quality, price, and whether they retain or train on API data. Check their current documentation when building this; don't rely on memory.
- **Per request or remembered?** Should approval be asked on every request, or remembered per task type by default? The proposal is: ask the first time, and offer "always".
