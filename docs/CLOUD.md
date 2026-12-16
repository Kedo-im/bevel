# Bevel Cloud

The backend for what a Bevel can't do alone: web search, AI models, plans and billing. It runs on the founder's Mac for now (`cloud/`, port 7400, this computer only).

## Why

A regular owner shouldn't need an API key. The provider keys can't ship inside a device, where they could be extracted, so a server holds them, checks that a real Bevel is asking, counts its use and passes the request on. Owners with their own keys (Advanced) don't go through it.

## Principles

1. **Counts, never words.** A search or question is passed on in memory. It isn't stored or logged. The database holds devices, plans and monthly counts.
2. **The least identity.** A Bevel is known by a key made for the cloud alone. The cloud never gets the device id, the owner's name, the phone, the library or a conversation.
3. **The device still decides.** The router, the privacy rules and the owner's tap are on the Bevel and the phone. The cloud only answers.
4. **Off is fine.** Without the cloud, Bevel keeps its library, its own model and Wikipedia.
5. **The founder's bill is capped.** Every request reserves its estimated cost against a monthly budget before anything is bought.

The one place the cloud keeps what people typed is **early access**: the website's form (the `Kedo-im/bevelcomputer.com` repo) sends an email, and optionally a name and country, to `POST /v1/signups`. They sit in their own table, never linked to a device, readable with `npm run admin -- signups` (add `csv` to export) and deleted on request with `npm run admin -- unsignup <email>`. Only the pages in `SIGNUP_ORIGINS` (default: bevelcomputer.com, www, and a local preview on port 8080) can read the answers in a browser; a hidden field catches simple bots; five tries a minute per address.

## Parts

| Part | Now | Later |
|---|---|---|
| **Devices** | Ed25519 key per Bevel; joins with a one-time claim code; every request signed, dated and used once | Claim codes written at the factory, the key in the secure element |
| **Search** | Brave | A second provider, so an outage or a price change isn't fatal |
| **AI** | OpenAI, Claude (Plus only) | Choice by cost and measured quality |
| **Plans** | Included and Plus, from Stripe's answer; `npm run admin` can set one by hand | Signed notices as well, once the cloud is online |
| **Billing** | Stripe, test mode only, placeholder $9 a month | Live; app-store rules checked first |
| **Limits** | Monthly per Bevel, per minute, and one total budget | Abuse detection on counts only |
| **Keys** | `cloud/.env`, readable by its owner only | The host's secret store |

## Plans

| | Included | Plus |
|---|---|---|
| Web searches a month | 50 | 500 |
| AI answers a month | 0 | 100 |

Placeholders in `cloud/src/plans.ts`. At Brave's $5 per 1,000, 50 searches cost up to 25¢ per Bevel a month, and Brave's free credit covers about 1,000 searches for the whole account. No price for Plus has been set.

## API

| | Signed | What it does |
|---|---|---|
| `GET /v1/health` | No | Which parts are set up. No keys, no counts |
| `POST /v1/devices/enroll` | Its own key | `{ claim, publicKey, proof }` → the device's cloud id. A claim works once |
| `GET /v1/account` | Yes | Plan, use this month, when it resets |
| `POST /v1/search` | Yes | `{ query, count }` → results. 402 `quota` when used up |
| `POST /v1/ask` | Yes | `{ question, tier, context?, task?, draft? }` → an answer with pages. Plus only |
| `POST /v1/needs` | Yes | `{ question }` → what the model needs to know. Plus only; not an AI answer, at most 3 for each |
| `POST /v1/signups` | No | From the website: `{ email, name?, country? }` → `{ ok }`. The same answer for a new or known email |
| `POST /v1/billing/checkout` | Yes | Stripe's payment page. 501 until Stripe is set up |
| `POST /v1/billing/portal` | Yes | Stripe's page to change the card or cancel |

A signed request carries `x-bevel-device`, `x-bevel-time`, `x-bevel-nonce` and `x-bevel-signature` over method, path, time, nonce and the body's SHA-256. Times more than 5 minutes off and repeated nonces are refused.

## Billing (Stripe test mode, built 30 Nov 2026)

- **Set up:** `npm run admin -- stripe` saves a test key (hidden) and makes the placeholder product and price, $9 a month, in Stripe's test mode. Live keys are refused by the prompt, the config and the client, and any object marked live is refused.
- **Flow:** the app asks for a payment link made for this Bevel alone, limited to one payment → it opens inside the app → Stripe shows the confirmation → closing it comes back → the cloud asks Stripe, then switches the link off. (The first version sent the browser to a page on the Bevel; the founder's phone couldn't open it.)
- **Only Stripe's answer grants Plus.** The cloud pulls the payment and the subscription. This also works on a Mac that Stripe can't reach. Asked again every 10 minutes, or every few seconds while a payment or a change is expected.
- **Rules:** one open payment link per Bevel, reused. Paid until the period's end, plus 3 days in case Stripe can't be reached. A failed renewal has 3 days' grace. Cancelled: Plus until the date paid to.
- **What's kept:** Stripe's session, subscription and customer ids beside the device's cloud id. Never a name, email or card. Stripe gets a random reference, not the Bevel's id, but it does know who paid. So with the database, a payer can be matched to a Bevel's monthly counts; say so in the privacy policy.
- **Before live:** real prices and tax, the LLC's details, refunds and receipts, signed webhooks, the portal's settings, Apple's and Google's rules, reviewing `billing.ts`, and moving a subscription to a replacement Bevel. Don't sell Plus before AI answers work.

## Before real customers

- **Terms:** confirm in writing that Brave, OpenAI and Anthropic allow serving customers this way, and what Brave allows for storing results.
- **Privacy:** a policy that says words pass through and aren't kept, what each provider keeps, and a data-processing agreement with each. Anonymous tokens, so the cloud can count searches without knowing which Bevel asked.
- **Early access:** the website posts to `https://cloud.bevelcomputer.com` (the form's `data-cloud`), which doesn't exist until the cloud is online, so sign-ups from the live site fail until then. Behind a proxy, set Fastify's `trustProxy`, or the per-address limit counts the proxy. Say in the privacy policy what the form keeps and how to have it deleted.
- **Hosting:** a domain, HTTPS (a Bevel refuses plain HTTP except to its own computer), backups of `cloud.db`, monitoring without words, and several servers (the nonce memory moves to the database).
- **Payments:** a provider, prices, tax, refunds, and Apple and Google's rules for subscriptions.
- **A security review.**
