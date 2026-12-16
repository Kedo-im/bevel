import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keyFromBase64, keyToBase64, newKey, newRecoveryKey, open, parseRecoveryKey, phoneWrapKey, recoveryWrapKey, seal, type Sealed } from '../../shared/secure.ts';
import { writeAtomic } from './knowledge/sealed.ts';

/**
 * Who can unlock the library (docs/SECURITY.md). The data key that encrypts the library is
 * never stored. `vault.json` keeps it only wrapped: once per enrolled phone (with a secret
 * only that phone has) and once for the owner's recovery key.
 */
interface VaultFile {
  v: 1;
  createdAt: string;
  recovery: Sealed;
  phones: Record<string, Sealed>;
}

const FILE = 'vault.json';
const phoneAad = (phoneId: string) => `bevel-vault-v1|wrap|phone|${phoneId}`;
const RECOVERY_AAD = 'bevel-vault-v1|wrap|recovery';

export class Vault {
  private readonly path: string;
  private file: VaultFile | null;

  constructor(dataDir: string) {
    this.path = join(dataDir, FILE);
    this.file = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf8')) as VaultFile) : null;
  }

  get exists(): boolean {
    return this.file !== null;
  }

  hasPhone(phoneId: string): boolean {
    return !!this.file?.phones[phoneId];
  }

  /** Makes a data key and a recovery key. Nothing is written until `create`. */
  static propose(): { dataKey: Uint8Array; recoveryKey: string; recoveryWrap: Sealed } {
    const dataKey = newKey();
    const recovery = newRecoveryKey();
    return { dataKey, recoveryKey: recovery.text, recoveryWrap: seal(recoveryWrapKey(recovery.bytes), RECOVERY_AAD, keyToBase64(dataKey)) };
  }

  /** Writes the vault: from here on the encrypted library is the real one. `restore` uses it too. */

  create(dataKey: Uint8Array, recoveryWrap: Sealed, phoneId: string, unlockSecret: Uint8Array): void {
    if (this.file) throw new Error('This Bevel’s library is already protected.');
    const file: VaultFile = {
      v: 1,
      createdAt: new Date().toISOString(),
      recovery: recoveryWrap,
      phones: { [phoneId]: seal(phoneWrapKey(unlockSecret, phoneId), phoneAad(phoneId), keyToBase64(dataKey)) },
    };
    writeAtomic(this.path, Buffer.from(JSON.stringify(file, null, 2)));
    this.file = file;
  }

  /** The data key, with this phone's unlock secret. Throws if the secret is wrong or the phone isn't enrolled. */
  unlockWithPhone(phoneId: string, unlockSecret: Uint8Array): Uint8Array {
    const wrap = this.file?.phones[phoneId];
    if (!wrap) throw new VaultError('not_enrolled', 'This phone can’t unlock this Bevel yet. Enter your recovery key.');
    try {
      return keyFromBase64(open<string>(phoneWrapKey(unlockSecret, phoneId), phoneAad(phoneId), wrap));
    } catch {
      throw new VaultError('wrong_secret', 'This phone’s unlock key doesn’t match. Enter your recovery key.');
    }
  }

  unlockWithRecovery(recoveryKey: string): Uint8Array {
    if (!this.file) throw new VaultError('off', 'This Bevel’s library isn’t protected.');
    let bytes: Uint8Array;
    try {
      bytes = parseRecoveryKey(recoveryKey);
    } catch (err) {
      throw new VaultError('wrong_secret', (err as Error).message);
    }
    try {
      return keyFromBase64(open<string>(recoveryWrapKey(bytes), RECOVERY_AAD, this.file.recovery));
    } catch {
      throw new VaultError('wrong_secret', 'That recovery key doesn’t match this Bevel.');
    }
  }

  /** Lets another phone unlock the library. Needs the data key, so only while unlocked. */
  enroll(phoneId: string, unlockSecret: Uint8Array, dataKey: Uint8Array): void {
    if (!this.file) throw new Error('This Bevel’s library isn’t protected.');
    this.file.phones[phoneId] = seal(phoneWrapKey(unlockSecret, phoneId), phoneAad(phoneId), keyToBase64(dataKey));
    this.save();
  }

  removePhone(phoneId: string): void {
    if (!this.file?.phones[phoneId]) return;
    delete this.file.phones[phoneId];
    this.save();
  }

  /** The data key wrapped by the recovery key, for backups (a backup opens with the recovery key). */
  get recoveryWrap(): Sealed {
    if (!this.file) throw new Error('This Bevel’s library isn’t protected.');
    return this.file.recovery;
  }

  private save(): void {
    writeAtomic(this.path, Buffer.from(JSON.stringify(this.file, null, 2)));
  }
}

export class VaultError extends Error {
  override name = 'VaultError';
  readonly reason: 'not_enrolled' | 'wrong_secret' | 'off';

  constructor(reason: VaultError['reason'], message: string) {
    super(message);
    this.reason = reason;
  }
}
