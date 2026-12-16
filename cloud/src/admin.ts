import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { BillingError, Stripe, createPlaceholderPrice, isTestKey } from './billing.ts';
import { KEY_NAMES, loadConfig, readEnvFile, writeEnv, type KeyName } from './config.ts';
import { Db } from './db.ts';

const HELP = `Bevel Cloud admin

  npm run admin -- key brave|openai|anthropic   Save a provider key (typed hidden). Empty removes it.
  npm run admin -- stripe                       Save a Stripe TEST key (typed hidden) and make the placeholder price
  npm run admin -- check                        Test the search key with one real search, and that the cloud is running
  npm run admin -- claim                        Make a one-time code that lets one Bevel join
  npm run admin -- devices                      Devices, plans and this month's counts
  npm run admin -- plan <device> included|plus [until YYYY-MM-DD]
  npm run admin -- revoke <device>
  npm run admin -- spend                        This month's cost against the budget
  npm run admin -- signups [csv]                Early-access sign-ups from the website
  npm run admin -- unsignup <email>             Delete one sign-up (when someone asks)
`;

/** Reads a line without showing it, so a key never lands on screen or in shell history. */
function hidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void };
    process.stdout.write(prompt);
    out._writeToOutput = () => {};
    rl.question('', (v) => {
      rl.close();
      process.stdout.write('\n');
      resolve(v.trim());
    });
  });
}

const [cmd, a, b, c] = process.argv.slice(2);
if (cmd === 'key') {
  if (!(a in KEY_NAMES)) {
    console.log(HELP);
    process.exit(1);
  }
  const value = await hidden(`${a} key (hidden): `);
  if (value && !/^[\x21-\x7e]{8,400}$/.test(value)) {
    console.error('That doesn’t look like a key. Nothing was saved.');
    process.exit(1);
  }
  writeEnv(KEY_NAMES[a as KeyName], value);
  console.log(value ? `Saved (…${value.slice(-4)}). Restart Bevel Cloud to use it.` : 'Removed. Restart Bevel Cloud.');
  process.exit(0);
}
if (cmd === 'stripe') {
  const saved = readEnvFile();
  const typed = await hidden('Stripe test key (hidden; Enter keeps the saved one): ');
  const key = typed || saved.STRIPE_TEST_KEY || '';
  if (/^(sk|rk)_live_/.test(key)) {
    console.error('That’s a LIVE key. Nothing was saved. Use the test key, which starts with sk_test_ or rk_test_.');
    process.exit(1);
  }
  if (!isTestKey(key)) {
    console.error('That isn’t a Stripe test key (sk_test_… or rk_test_…). Nothing was saved.');
    process.exit(1);
  }
  try {
    // A price made with another key belongs to another account, so it's made again.
    const price = saved.STRIPE_PRICE && key === saved.STRIPE_TEST_KEY ? saved.STRIPE_PRICE : await createPlaceholderPrice(new Stripe(key), 900);
    writeEnv('STRIPE_TEST_KEY', key);
    writeEnv('STRIPE_PRICE', price);
    console.log('Saved. Bevel Plus (placeholder) is $9 a month in Stripe’s test mode. Restart Bevel Cloud.');
    process.exit(0);
  } catch (err) {
    console.error(`${err instanceof BillingError ? err.message : 'That didn’t work.'} Nothing was saved. A restricted key needs: Prices and Products write, Payment Links write, Checkout Sessions read, Subscriptions read, Customer portal write.`);
    process.exit(1);
  }
}
const cfg = loadConfig();
if (cmd === 'check') {
  let good = true;
  const say = (ok: boolean, text: string) => {
    good &&= ok;
    console.log(`${ok ? '✓' : '✗'} ${text}`);
  };
  if (!cfg.keys.brave) say(false, 'No Brave key. Run: npm run admin -- key brave');
  else {
    // A fixed word, so nothing of anyone's is sent.
    const r = await fetch(`https://api.search.brave.com/res/v1/web/search?count=1&q=copper`, { headers: { accept: 'application/json', 'x-subscription-token': cfg.keys.brave }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!r) say(false, 'Couldn’t reach Brave. Check this computer’s internet connection.');
    else if (r.ok) say(((await r.json()) as { web?: { results?: unknown[] } }).web?.results?.length ? true : false, 'Brave answered a real search.');
    else say(false, r.status === 429 ? 'Brave says the limit is reached (429).' : `Brave refused the key (${r.status}). Check it’s a key for the Search plan, and that the plan is active.`);
  }
  if (cfg.stripe) {
    const p = await new Stripe(cfg.stripe.key).call<{ id: string; livemode?: boolean }>('GET', `prices/${cfg.stripe.price}`).catch(() => null);
    say(!!p, p ? 'Stripe test mode answered, with the placeholder price.' : 'Stripe test mode didn’t answer. Run: npm run admin -- stripe');
  }
  const health = (await fetch(`http://127.0.0.1:${cfg.port}/v1/health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.json(), () => null)) as { search?: boolean } | null;
  if (!health) say(false, 'Bevel Cloud isn’t running. In another terminal: npm start');
  else say(!!health.search, health.search ? 'Bevel Cloud is running with search ready.' : 'Bevel Cloud is running without the key. Restart it.');
  process.exit(good ? 0 : 1);
}
mkdirSync(cfg.dataDir, { recursive: true, mode: 0o700 });
const db = new Db(join(cfg.dataDir, 'cloud.db'));
if (cmd === 'claim') console.log(db.newClaim());
else if (cmd === 'devices') console.table(db.summary());
else if (cmd === 'plan' && a && (b === 'included' || b === 'plus')) {
  const until = c ? new Date(`${c}T00:00:00Z`) : null;
  if (until && Number.isNaN(until.getTime())) console.error('Use a date like 2027-01-31.');
  else console.log(db.setPlan(a, b, until?.toISOString() ?? null) ? `${a} is on ${b}${c ? ` until ${c}` : ''}.` : 'No such device.');
} else if (cmd === 'revoke' && a) console.log(db.revoke(a) ? `${a} can’t use the cloud any more.` : 'No such device.');
else if (cmd === 'spend') for (const k of ['search', 'ai'] as const) console.log(`${k}: $${(db.spentMicros(k) / 1e6).toFixed(3)} of $${cfg.budget[k]}`);
else if (cmd === 'signups') {
  const rows = db.signups();
  if (a === 'csv') {
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    console.log(['created,email,name,country', ...rows.map((r) => [r.created, r.email, r.name, r.country].map(q).join(','))].join('\n'));
  } else {
    console.table(rows);
    console.log(`${rows.length} sign-up${rows.length === 1 ? '' : 's'}.`);
  }
} else if (cmd === 'unsignup' && a) console.log(db.deleteSignup(a) ? `${a} was deleted.` : 'No sign-up with that email.');
else console.log(HELP);
db.close();
