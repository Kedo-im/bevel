import QRCode from 'qrcode';
import type { BevelCore } from './core.ts';
import { lanAddresses } from './net.ts';
import { pairUri } from './pairing.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/**
 * http://localhost:7337 on the test computer: a big pairing QR code.
 * Served to this computer only (the code must never reach other machines).
 */
export async function pairPage(core: BevelCore): Promise<string> {
  const w = core.pairing.current();
  const hosts = lanAddresses();
  const host = hosts[0] ?? '127.0.0.1';
  let body: string;
  if (w) {
    const uri = pairUri({ host, port: core.listenPort, code: w.code, name: core.identity.name, id: core.identity.id });
    const svg = await QRCode.toString(uri, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#141518', light: '#F2F2F3' } });
    const mins = Math.max(1, Math.round((w.expiresAt - Date.now()) / 60_000));
    body = `
      <p class="eyebrow">Pair a phone</p>
      <h1>Scan this in the Bevel app</h1>
      <div class="qr">${svg}</div>
      <p class="code">${w.code.slice(0, 3)} ${w.code.slice(3)}</p>
      <p class="muted">Or tap “Enter code instead” and use address <b>${esc(host)}</b>, port <b>${core.listenPort}</b>.<br>
      This code works once and expires in about ${mins} minute${mins === 1 ? '' : 's'}.</p>
      ${hosts.length > 1 ? `<p class="muted small">Other addresses on this computer: ${hosts.slice(1).map(esc).join(', ')}</p>` : ''}`;
  } else {
    body = `
      <p class="eyebrow">${esc(core.identity.name)}</p>
      <h1>Pairing is closed</h1>
      <p class="muted">Open pairing to show a code for a new phone.</p>
      <button id="open" type="button">Pair a phone</button>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pair · ${esc(core.identity.name)}</title>
${w ? '<meta http-equiv="refresh" content="10">' : ''}
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#111214;color:#F2F2F3;font:16px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif}
  main{max-width:440px;padding:40px 24px;text-align:center}
  .eyebrow{margin:0;font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#8C8F96}
  h1{margin:8px 0 24px;font:600 28px/1.2 "Space Grotesk",system-ui,sans-serif;letter-spacing:-.02em}
  .qr{width:280px;margin:0 auto;background:#F2F2F3;border-radius:20px;padding:16px}
  .qr svg{display:block;width:100%;height:auto}
  .code{margin:24px 0 8px;font:600 40px/1 "Space Grotesk",system-ui,sans-serif;letter-spacing:.08em;color:#F0A54A}
  .muted{color:#A6A8AD}.small{font-size:13px}
  button{margin-top:16px;height:48px;padding:0 24px;border:0;border-radius:14px;background:#F0A54A;color:#141518;font:600 16px Inter,system-ui,sans-serif;cursor:pointer}
</style></head><body><main>${body}</main>
<script>
  const b = document.getElementById('open');
  if (b) b.addEventListener('click', async () => {
    await fetch('/local/pair', { method: 'POST', headers: { 'x-bevel-local': '1' } });
    location.reload();
  });
</script></body></html>`;
}
