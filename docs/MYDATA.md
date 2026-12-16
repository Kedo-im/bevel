# My Data (design, for review)

Status: proposal, 16 Dec 2026. The library becomes **My Data**: everything the owner keeps on their Bevel, in a fixed set of categories. It builds on the library as it is (`docs/LIBRARY.md`): one encrypted SQLite file, sources and excerpts, hybrid search, cited answers.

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

Names to decide: "Person" or "Identity", "Financial" or "Money", "Body & Health" or "Health", "Mobility" or "Travel & Vehicles". Possible later: **Home & Family** (lease, utilities, children's school), **Contacts**, and **Passwords** (the website promises "passwords never leave Bevel"; that's a password manager, a product of its own).

**Privacy levels:**

- **Normal:** used in answers, and can go to outside AI (Advanced AI, web search) by the usual rules in `DELEGATION.md`: only what the request needs, names hidden.
- **Personal:** used in answers on the Bevel. Sent outside only when the request needs it, and the answer says what was shared.
- **Sensitive:** used in answers on the Bevel. **Never sent outside without the owner's tap for that request.** Values are hidden on screen until tapped (like a password field). Replaces the word list in `brief.ts`.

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

## Decisions needed

1. **The category names and list** (above), and whether "My Data" is the name.
2. **Memory is approved facts, not the chat history.** Recommended, because it keeps conversations on the phone and keeps the owner in charge of what Bevel knows. The alternative, keeping whole chats on the Bevel as Memory, reverses the 29 Nov decision.
3. **Sensitive values hidden on screen until tapped.** Recommended for Identity, Money and Health.
4. **Passwords** as a category later, or a separate product.
