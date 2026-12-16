// Bevel App for the desktop: the app's web build (desktop/web, from `npm run web`) in one window.
// The page is served from app://bevel, an origin Bevel Core allows (corsOrigins), so it talks to
// a Bevel exactly as the phone does. Nothing else is loaded: links to the web open in the browser.
import { app, BrowserWindow, nativeTheme, net, protocol, session, shell } from 'electron';
import { existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const ORIGIN = 'app://bevel';
const WEB = join(import.meta.dirname, 'web');
const DEV_URL = process.env.BEVEL_DEV_URL; // `npm run dev`: Expo's dev server instead of the build
const BG = { dark: '#111214', light: '#F7F6F3' }; // theme.ts, so the window doesn't flash

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();

// The page may run only its own code. It talks to a Bevel at whatever address it has on the
// network (http, ws), shows site icons from the web, and loads nothing else.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:",
  "connect-src 'self' http: https: ws: wss:",
  "media-src 'self' blob: mediastream:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** A file from the web build, or index.html for an app route such as /chat/new. */
async function serve(request) {
  const { host, pathname } = new URL(request.url);
  if (host !== 'bevel') return new Response('Not found', { status: 404 });
  const path = normalize(join(WEB, decodeURIComponent(pathname)));
  if (!path.startsWith(WEB + sep) && path !== WEB) return new Response('Not found', { status: 404 });
  const file = existsSync(path) && statSync(path).isFile() ? path : extname(pathname) ? null : join(WEB, 'index.html');
  if (!file) return new Response('Not found', { status: 404 });
  const res = await net.fetch(pathToFileURL(file).toString());
  const headers = new Headers(res.headers);
  if (file.endsWith('.html')) headers.set('content-security-policy', CSP);
  return new Response(res.body, { status: res.status, headers });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 420,
    minHeight: 560,
    title: 'Bevel',
    backgroundColor: nativeTheme.shouldUseDarkColors ? BG.dark : BG.light,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.once('ready-to-show', () => win.show());
  nativeTheme.on('updated', () => win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? BG.dark : BG.light));

  const home = DEV_URL ?? `${ORIGIN}/`;
  const ours = (url) => url.startsWith(home) || url.startsWith(`${ORIGIN}/`);
  // Web pages (sources, Stripe, help) open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (ours(url)) return;
    e.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });
  void win.loadURL(home);
  return win;
}

app.whenReady().then(() => {
  protocol.handle('app', serve);
  // The camera (scanning the pairing code), the clipboard, and reaching a Bevel on this network.
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'clipboard-read', 'local-network-access', 'local-network']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  if (!DEV_URL && !existsSync(join(WEB, 'index.html'))) {
    console.error('No web build yet. Run: npm run web');
    app.quit();
    return;
  }
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on('second-instance', () => {
  const [win] = BrowserWindow.getAllWindows();
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
