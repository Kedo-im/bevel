import { networkInterfaces } from 'node:os';

/** IPv4 addresses phones on the same network can reach, best guesses first. */
export function lanAddresses(): string[] {
  const all: { name: string; address: string }[] = [];
  for (const [name, infos] of Object.entries(networkInterfaces())) {
    for (const i of infos ?? []) {
      if (i.family === 'IPv4' && !i.internal) all.push({ name, address: i.address });
    }
  }
  const rank = (a: { name: string; address: string }) => {
    if (a.address.startsWith('169.254.')) return 9; // link-local: last resort
    if (/^(docker|br-|veth|vmnet|vbox|utun|tailscale|zt)/i.test(a.name)) return 5; // virtual adapters
    if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return /^(en|wl|eth|wi)/i.test(a.name) ? 0 : 1;
    return 3;
  };
  return all.sort((a, b) => rank(a) - rank(b)).map((a) => a.address);
}

export function isLoopback(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}
