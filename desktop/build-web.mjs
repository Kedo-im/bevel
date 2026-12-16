// Builds the app for the web into desktop/web, which the desktop window serves.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const out = join(import.meta.dirname, 'web');
rmSync(out, { recursive: true, force: true });
const r = spawnSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', out], {
  cwd: join(import.meta.dirname, '..', 'app'),
  stdio: 'inherit',
  env: { ...process.env, CI: '1' },
});
process.exit(r.status ?? 1);
