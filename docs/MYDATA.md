# My Data (design, for review)

Status: decided 16 Dec 2026 (the founder took the recommendations below and added a password manager). Step 1 is built. The library becomes **My Data**: everything the owner keeps on their Bevel, in a fixed set of categories. It builds on the library as it is (`docs/LIBRARY.md`): one encrypted SQLite file, sources and excerpts, hybrid search, cited answers.

## Why

Today the library is one pile of notes, files and web pages, and "private" is guessed from words in a note (`PRIVATE_NOTE` in `delegate/brief.ts`). The product is now a home for all of a person's data: who they are, their money, their health, their work, what they know, and what Bevel has learned about them. That needs:

- **Places** the owner recognizes, so they can see what Bevel holds about them.
- **Privacy that follows the place, not a word list.** A passport number is private because it's in Identity, not because a note happens to say "passport".
- **Exact values** for things like an ID number or a policy number, not just text to search. That is what lets Bevel later share a fact without sharing the data (the website's "Verified, never sent" and "one-time token").

## The categories

A fixed list, shipped with the app and Core, so every Bevel has the same places and the privacy rules can be built into them. Each item lives in exactly one category.

| Category | What goes in it | Privacy |
|---|---|---|
| **Memory** | What Bevel has learned about the owner in chat: preferences, facts, decisions ("I'm vegetarian", "We moved to Lisbon in March"). Short, one fact each, each approved. | Personal |
| **Knowledge** | Ideas, plans, business thinking, research, saved articles, topics learned from the web, packs. The owner's thinking and what they've chosen to learn. | Normal |
| **Identity** | Name, date of birth, ID card, passport, driving licence, addresses, phone numbers, emergency contacts. | Sensitive |
| **Work & Study** | CV, employers, projects, courses, certificates, contracts. | Normal |
| **Money** | Bank accounts, cards (last four digits only), insurance, tax, subscriptions, budgets. | Sensitive |
| **Health** | Conditions, allergies, medications, doctors, appointments, test results, insurance numbers. | Sensitive |
| **Travel & Vehicles** | Car, registration, insurance, licences, loyalty numbers, trips, seat and meal preferences. | Personal |
| **Media** | Photos, scans and recordings the owner keeps, such as scanned documents and meeting notes. | Personal |
| **Passwords** | Logins for sites and apps, kept by the password manager (below). | Secret |

Possible later: **Home & Family** (lease, utilities, children's school) and **Contacts**.

**Privacy levels:**

- **Normal:** used in answers, and can go to outside AI (Advanced AI, web search) by the usual rules in `DELEGATION.md`: only what the request needs, names hidden.
- **Personal:** used in answers on the Bevel. Sent outside only when the request needs it, and the answer says what was shared.
- **Sensitive:** used in answers on the Bevel. **Never sent outside without the owner's tap for that request.** Values are hidden on screen until tapped (like a password field). Replaces the word list in `brief.ts`.
- **Secret:** passwords. Never searched, never in an answer (not even to the Bevel's own model), never sent. Only the password manager uses them.

Everything is used by the Bevel's own model, because that model is on the Bevel. The levels only decide what may leave.

## Two kinds of item

1. **Documents**: what the library holds today. Notes, files (pdf, docx, md, txt, csv, json), web pages, chat notes. Split into excerpts and searched.
2. **Records**: a fixed form with fields, such as Passport (number, country, issued, expires, name as printed), Address, Card, Vehicle, Medication, Allergy, Employer, Insurance policy. Stored as fields and also written out as one line of text, so search and answers find them like any note ("Passport: number X1234567, Portugal, expires 3 May 2031"). Records come from templates per category; a template is data, so updates can add new ones.

Records also make useful reminders possible ("Your passport expires in 4 months"), and later the gatekeeping on the website: answer "Is the passport valid until June?" without sending the number.

## Memory

Memory is **what Bevel learned about the owner in chat, as facts they approved**. It is not the chat history, which stays on the phone (decided 29 Nov 2026).

- **Remember this:** in a chat, "Remember that I'm vegetarian", or a message's menu → Remember. Bevel writes it as one short fact and shows it ("Remembered: You're vegetarian. Undo"). It is kept with the date and "from a chat".
- **Bevel suggests:** when a chat ends (or the owner leaves it), the local model lists new facts about the owner it noticed ("You moved to Lisbon in March"). They wait as suggestions in Memory: Keep, Edit or Dismiss. Nothing is kept by itself.
- **Editing:** each memory can be changed or deleted, and Bevel replaces an old fact rather than keeping both ("Moved to Lisbon" replaces "Lives in Porto"). It asks before replacing.
- **Facts about Identity, Money or Health** that come up in chat are offered to that category instead, as a record if one fits ("Add your blood type to Health?").
- "Add to library" on a chat answer stays for keeping a whole answer: it goes to Knowledge.

## Adding things

Every way of adding asks for a category, with Bevel's suggestion already chosen:

- **Upload a file or scan:** the local model suggests the category from the text ("This looks like a car insurance policy → Travel & Vehicles"). The owner confirms or changes it.
- **Write a note:** opened from a category, it goes there.
- **New record:** from a category's Add button: pick a template, fill in the fields.
- **Learn a topic from the web:** always Knowledge.
- **Packs:** Knowledge.

## In the app

- **My Data** replaces Library: a grid of the categories, each with its count and a lock on the sensitive ones. Search across everything at the top.
- **A category:** its records first (as cards with the key field, such as the passport's expiry), then its documents. Add opens: record, note or file.
- **Memory:** a list of facts with their dates, suggestions waiting at the top.
- **Desktop:** the sidebar's "Library" becomes "My Data", with the categories listed under it.
- Answers cite items as today, with the category's icon.

## In Core

- `collections` stay as they are (packs, topics, "My library").
- `sources` gains `category` (one of the fixed ids) and `kind` gains `record` and `memory`. A record keeps its fields as JSON in a new `fields` column, and its text line in `body` as a note does, so it's searched without new code.
- Templates: `core/src/knowledge/templates.ts` (id, category, fields, how to write the line), updatable like the capability catalog.
- `GET /v1/library` returns categories with counts. Adding a source takes an optional `category` (Knowledge when it's missing, so older apps keep working). New: `POST /v1/library/records`, `POST /v1/memory/suggest` (the facts in a chat; the app sends the chat, Core keeps nothing but the approved facts), `POST /v1/memory`.
- The privacy level comes from the category: `brief.ts` and the delegation router check it instead of `PRIVATE_NOTE`.
- No `API_VERSION` bump: every change adds to the API, and an older app sees everything as Knowledge.

**Existing data:** on first start everything goes to Knowledge, including answers kept from chats (only facts approved through Memory are memories). Then Bevel suggests a category for each note and file once, as a list the owner can accept in one tap. Nothing moves without that tap.

## Build order

1. **Categories in Core.** The `category` column, the migration to Knowledge, categories and counts in the API, privacy from the category in `brief.ts`. Tests.
2. **My Data in the app.** The grid, category screens, choosing a category when adding, the one-time "sort your library" suggestions. Rename Library everywhere (app, desktop sidebar, docs).
3. **Memory.** Remember this, suggestions after a chat, editing and replacing.
4. **Records.** Templates for Identity, Money, Health and Travel & Vehicles first; hidden values on screen; expiry reminders.
5. **Media.** Photos and scans stored; text from scans (OCR on the Bevel) so they can be searched; suggesting a record from a scanned ID or card.

Steps 1 and 2 are about a week of work together and change nothing for the owner's existing data until they accept the suggestions.

## Decisions (16 Dec 2026)

1. **My Data**, with the categories as listed: Memory, Knowledge, Identity, Work & Study, Money, Health, Travel & Vehicles, Media, Passwords.
2. **Memory is approved facts, not the chat history.** Conversations stay on each device.
3. **Sensitive values are hidden on screen until tapped** (Identity, Money, Health).
4. **A password manager**, as the Passwords category (below).

## Step 1, as built (16 Dec 2026)

- `shared/protocol.ts`: `DataCategory`, `PrivacyLevel`, `DATA_CATEGORIES` (mirrored in `app/src/api/protocol.ts`), `DEFAULT_CATEGORY`. `LibrarySource.category`; `LibraryList.categories` with counts; `category` on `NoteInput` and `FileUpload`; `PATCH /v1/library/sources/:id` with `SourceChange` to move a source.
- `core/src/knowledge/categories.ts`: `privacyOf`, `isCategory`, `canHold`. Core refuses `passwords` for notes, files and moves until the password manager exists.
- `library.ts`: a `category` column (Knowledge for everything already there). Search skips secret categories, so a password can't reach an answer or leave; found excerpts carry their category.
- `brief.ts`: a passage from a sensitive category is private as a whole; a secret one gives nothing. The word list stays as a backstop for notes not yet sorted out of Knowledge.
- **The encrypted library and new columns:** its log doesn't record a new column, so an old snapshot plus changes made after the column could not be replayed, and those changes would be lost. When opening adds a column (`Library.migrated`), Core writes a new snapshot at once (`useSealed`). A test shows the loss without it.
- Tests: `core/test/mydata.test.ts`.

## Step 2, as built (16 Dec 2026)

- **My Data** replaces Library in the app and the desktop sidebar (`app/src/app/library/index.tsx`): the categories as tiles (two columns, three on the desktop) with what each holds, a lock on private ones and Passwords marked as coming. New note; Add a file asks which category.
- **A category** (`library/category/[category].tsx`): what it holds, what may leave the Bevel, its items, and adding straight into it.
- **An item** (`library/[id].tsx`) shows its category and moves to another. From Identity, Money or Health its text is covered until the owner taps Show. A new note opened from a category is saved there.
- **Sort your data** (`library/sort.tsx`, `core/src/knowledge/sort.ts`): notes and files in Knowledge that look like they belong elsewhere, by fixed words. Move, Move all, or Keep in Knowledge (not suggested again). On the personal sample library it finds the finances and health notes and nothing else.
- The routes stay `/library` so links and saved notes keep working; only the words changed. Core's own messages and the model's prompt still say "library" (the chat's "Look further" offer matches the model's "isn't in your library").

## The password manager

The website promises "Passwords never leave Bevel. Leo signs you in without sending it." The aim: an AI agent or app that needs to sign in never gets the password; Bevel signs in, and passwords are changed regularly.

**Kept apart.** Logins (site or app, username, password, one-time-code secret, notes) go in their own table in the encrypted library, never in excerpts or search, with the Secret level. Each use is recorded (who asked, for which site, when), which becomes the privacy record the website shows.

**Using a password, three ways, safest first:**

1. **Passkeys.** For sites that offer them, Bevel holds the passkey and signs in with it over USB-C or Bluetooth, like a security key (FIDO2/CTAP). There's no password to steal or send. Needs the USB-C and Bluetooth links (roadmap steps 3 and 4).
2. **Fill on the owner's own devices.** The phone and desktop apps offer Bevel's logins to other apps (an AutoFill provider on iPhone, an Autofill service on Android, a browser extension on the desktop). Each fill asks the Bevel, which may ask the owner. The password goes only to that device, for that site. Needs a development build.
3. **Bevel signs in for an agent.** An outside AI or app asks Bevel to sign in to a site. Bevel opens the site itself (a browser on the Bevel), signs in with the password and one-time code, and hands the agent only a session for that site, limited in time, never the password. Codes sent by text or app approval need the owner. This is the hardest part: sites change, and many block automated sign-in. Start with a few sites and measure.

**Changing passwords regularly.**

- Bevel makes long random passwords and notices reused, weak or old ones.
- **Guided change first:** Bevel opens the site's change-password page (`/.well-known/change-password` where a site has it), makes the new password, and saves it only after the site accepts it. The old one is kept until the new one is confirmed, so the owner is never locked out.
- **Automatic change** for sites where it works reliably, on a schedule the owner sets. There's no standard way to change a password on every site, so this will cover some sites, not all; passkeys make it unnecessary where they exist.
- Checking for leaked passwords sends a part of a hash to a breach service (k-anonymity); it asks first.

**Build order:** after Records (step 4). The table and the owner's own view first (add, reveal on tap, copy), then fill on the phone and desktop, then passkeys with the USB-C link, then signing in for agents.
