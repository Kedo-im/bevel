import * as Network from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { BevelClient, type SavedDevice } from '../api/client.ts';
import { moveConversationsFromDevice } from './conversations';
import { clearUnlockSecret, ensureUnlockSecret, getUnlockSecret } from './unlock';
import { findDevice, nearbyHosts, verifyAt } from '../api/discover.ts';
import { BevelError } from '../api/link.ts';
import type { DeviceInfo, DeviceStatus } from '../api/protocol.ts';
import { clearDevice, loadDevice, saveDevice } from './storage.ts';

/** `unpaired`: something with this Bevel's id says it doesn't know this phone. The saved pairing is kept; the owner decides. */
export type Connection = 'connecting' | 'online' | 'offline' | 'unpaired';

interface DeviceContextValue {
  /** False until saved settings have loaded. */
  ready: boolean;
  saved: SavedDevice | null;
  client: BevelClient | null;
  info: DeviceInfo | null;
  connection: Connection;
  /** Set when the Bevel is locked and this phone can't unlock it by itself (the recovery key is needed). */
  vaultProblem: string | null;
  /** Why the last refresh failed, in plain words. */
  problem: string | null;
  /** The Bevel says it doesn't know this phone: offer to pair again. */
  forgotten: boolean;
  /** Looking for the Bevel on this Wi-Fi. */
  finding: boolean;
  /** What the last search found out, in plain words. */
  searchNote: string | null;
  setStatus(status: DeviceStatus): void;
  refresh(): Promise<void>;
  /** "Try again": checks the saved address, then searches the Wi-Fi. */
  retry(): Promise<void>;
  setPaired(saved: SavedDevice, info: DeviceInfo): Promise<void>;
  changeAddress(host: string, port: number): Promise<void>;
  forget(opts?: { unpairOnDevice?: boolean }): Promise<void>;
}

const DeviceContext = createContext<DeviceContextValue | null>(null);

const POLL_MS = 5000;
/** Automatic searches in one outage: right away, after a minute, after five. A network change starts over. */
const SEARCH_WAITS = [0, 60_000, 300_000];

export function DeviceProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState<SavedDevice | null>(null);
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [problem, setProblem] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [searchNote, setSearchNote] = useState<string | null>(null);
  const polling = useRef<{ client: BevelClient; run: Promise<boolean> } | null>(null);
  const searching = useRef<Promise<void> | null>(null);
  const outage = useRef({ failures: 0, searches: 0, lastSearch: 0 });
  const client = useMemo(() => (saved ? BevelClient.forDevice(saved) : null), [saved]);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const clientRef = useRef(client);
  clientRef.current = client;
  // Conversations from older versions move to the phone once per connection.
  const movedFor = useRef<BevelClient | null>(null);
  // Encryption at rest: unlock a locked Bevel, and enroll this phone on an unlocked one, once per connection.
  const vaultChecked = useRef<{ client: BevelClient; state: string } | null>(null);
  const [vaultProblem, setVaultProblem] = useState<string | null>(null);

  useEffect(() => {
    void loadDevice().then((d) => {
      setSaved(d);
      setReady(true);
    });
  }, []);

  /** One check at a time per Bevel; a second caller waits for the one already running. True when it answered. */
  const poll = useCallback((): Promise<boolean> => {
    const c = clientRef.current;
    if (!c) return Promise.resolve(false);
    if (polling.current?.client === c) return polling.current.run;
    const run = checkOnce(c).finally(() => {
      if (polling.current?.client === c) polling.current = null;
    });
    polling.current = { client: c, run };
    return run;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = useCallback(async () => {
    await poll();
  }, [poll]);

  async function checkOnce(c: BevelClient): Promise<boolean> {
    try {
      const next = await c.device();
      if (clientRef.current !== c) return false;
      outage.current = { failures: 0, searches: 0, lastSearch: 0 };
      setInfo(next);
      setConnection('online');
      setProblem(null);
      setSearchNote(null);
      if (movedFor.current !== c && savedRef.current) {
        movedFor.current = c;
        moveConversationsFromDevice(c, savedRef.current.id).catch(() => {
          movedFor.current = null; // try again on the next refresh
        });
      }
      const d = savedRef.current;
      if (d?.key && next.vault !== 'off' && (vaultChecked.current?.client !== c || vaultChecked.current.state !== next.vault)) {
        vaultChecked.current = { client: c, state: next.vault };
        void (async () => {
          try {
            if (next.vault === 'locked') {
              const secret = await getUnlockSecret(d.id);
              if (!secret) {
                setVaultProblem('Your Bevel is locked, and this phone can’t unlock it yet.');
                return;
              }
              await c.vaultUnlock(secret);
              setVaultProblem(null);
              // Not through poll(): the check that started this may still be running.
              const opened = await c.device();
              if (clientRef.current === c) setInfo(opened);
            } else {
              setVaultProblem(null);
              const status = await c.vault();
              if (!status.enrolled) await c.vaultEnroll(await ensureUnlockSecret(d.id));
            }
          } catch (err) {
            const refused = err instanceof BevelError && err.code === 'locked';
            if (refused || next.vault === 'locked') setVaultProblem(err instanceof Error ? err.message : 'Your Bevel is locked.');
            // A dropped connection isn't a refusal: try again at the next check.
            if (!refused) vaultChecked.current = null;
          }
        })();
      }
      if (next.vault === 'off') setVaultProblem(null);
      return true;
    } catch (err) {
      const d = savedRef.current;
      let failure = err;
      if (d && err instanceof BevelError && err.code === 'unauthorized') {
        // "Not paired" counts only from this Bevel: its old address may belong to another one now.
        const id = await c.hello().then((h) => h.id, () => null);
        if (clientRef.current !== c) return false;
        if (id === d.id) {
          // Anyone on the network could fake this reply, so nothing is erased. Pairing again is the owner's choice.
          setConnection('unpaired');
          setProblem(err.message);
          return false;
        }
        failure = new BevelError('unreachable', `${d.name} isn’t at ${d.host} any more.`);
      }
      if (clientRef.current !== c) return false;
      setConnection('offline');
      setProblem(failure instanceof Error ? failure.message : 'Can’t reach your Bevel.');
      const o = outage.current;
      o.failures++;
      const clock = failure instanceof BevelError && failure.code === 'clock';
      if (!clock && o.failures >= 2 && o.searches < SEARCH_WAITS.length && Date.now() - o.lastSearch >= SEARCH_WAITS[o.searches]) {
        o.searches++;
        o.lastSearch = Date.now();
        void search();
      }
      return false;
    }
  }

  /** Looks for this Bevel on the Wi-Fi, and moves to its new address once it proves it's ours. */
  function search(): Promise<void> {
    searching.current ??= (async () => {
      const d = savedRef.current;
      if (!d?.key) return;
      setFinding(true);
      setSearchNote(null);
      try {
        const net = await Network.getNetworkStateAsync().catch(() => null);
        if (net?.type === Network.NetworkStateType.NONE || net?.isConnected === false) {
          setSearchNote('Your phone isn’t connected to a network. Turn on Wi-Fi.');
          return;
        }
        if (net?.type === Network.NetworkStateType.CELLULAR) {
          setSearchNote(`Your phone isn’t on Wi-Fi. Join the same Wi-Fi as ${d.name}.`);
          return;
        }
        const ip = await Network.getIpAddressAsync().catch(() => '');
        const hosts = nearbyHosts(ip, d.host);
        if (!hosts.length) {
          setSearchNote('The app couldn’t search this network. Scan to reconnect, or type the address.');
          return;
        }
        const { saved: found, issue } = await findDevice(d, hosts.map((host) => ({ host, port: d.port })));
        // The owner may have forgotten or re-paired the Bevel while this ran.
        const now = savedRef.current;
        if (!now || now.id !== d.id || now.key !== d.key) return;
        if (found) {
          if (found.host !== now.host) {
            await saveDevice(found);
            setSaved(found);
          }
        } else if (issue) setSearchNote(issue.message);
        else setSearchNote(`${d.name} isn’t answering on this Wi-Fi. Check that it’s on, and on the same Wi-Fi as this phone.`);
      } finally {
        setFinding(false);
      }
    })().finally(() => {
      searching.current = null;
    });
    return searching.current;
  }

  const retry = useCallback(async () => {
    if (await poll()) return;
    await search();
    await poll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll]);

  // Poll while the app is in the foreground.
  useEffect(() => {
    if (!client) return;
    setConnection('connecting');
    void refresh();
    let timer: ReturnType<typeof setInterval> | null = setInterval(refresh, POLL_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        outage.current = { failures: 0, searches: 0, lastSearch: 0 };
        void refresh();
        if (!timer) timer = setInterval(refresh, POLL_MS);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    });
    // A new network is a new chance to find the Bevel.
    // (Android also reports every change in signal; those don't count.)
    let network: string | null = null;
    const net = Network.addNetworkStateListener((e) => {
      const key = `${e.type}|${e.isConnected}`;
      if (key === network) return;
      network = key;
      outage.current = { failures: 0, searches: 0, lastSearch: 0 };
      void refresh();
    });
    return () => {
      if (timer) clearInterval(timer);
      net.remove();
      sub.remove();
    };
  }, [client, refresh]);

  const setPaired = useCallback(async (d: SavedDevice, i: DeviceInfo) => {
    await saveDevice(d);
    setSearchNote(null);
    setVaultProblem(null);
    setSaved(d);
    setInfo(i);
    setConnection('online');
    setProblem(null);
  }, []);

  const changeAddress = useCallback(
    async (host: string, port: number) => {
      if (!saved) return;
      const next = await verifyAt(saved, { host: host.trim(), port });
      await saveDevice(next);
      setSaved(next);
    },
    [saved],
  );

  const forget = useCallback(
    async (opts: { unpairOnDevice?: boolean } = {}) => {
      let unpaired = false;
      if (opts.unpairOnDevice && clientRef.current) {
        try {
          await clientRef.current.unpair();
          unpaired = true;
        } catch {
          // The device may be off; forgetting locally is still right.
        }
      }
      const id = savedRef.current?.id;
      await clearDevice();
      // If the Bevel didn't hear about it, it still accepts this phone's unlock key: keep it for pairing again.
      if (id && unpaired) await clearUnlockSecret(id).catch(() => {});
      setSaved(null);
      setInfo(null);
      setConnection('connecting');
    },
    [],
  );

  const setStatus = useCallback((status: DeviceStatus) => {
    setInfo((cur) => (cur ? { ...cur, status } : cur));
  }, []);

  const value = useMemo<DeviceContextValue>(
    () => ({ ready, saved, client, info, connection, problem, vaultProblem, forgotten: connection === 'unpaired', finding, searchNote, setStatus, refresh, retry, setPaired, changeAddress, forget }),
    [ready, saved, client, info, connection, problem, vaultProblem, finding, searchNote, setStatus, refresh, retry, setPaired, changeAddress, forget],
  );
  return <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>;
}

export function useDevice(): DeviceContextValue {
  const ctx = useContext(DeviceContext);
  if (!ctx) throw new Error('useDevice must be used inside <DeviceProvider>');
  return ctx;
}
