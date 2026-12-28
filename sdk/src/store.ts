/** Everything this browser remembers about its one testnet vault. Test keys only. */
import type { Attempt, OwnerKind, SetupStep, VaultView } from "./engine-types";

export const STORAGE_KEY = "orbit.vault.v3";

export interface VaultRecord {
  version: 3;
  kind: OwnerKind;
  /** Hex secrets of throwaway testnet keys. */
  feeSeed: string;
  shopSeed: string;
  thiefSeed: string;
  recoverySeed: string;
  guardianSeeds: [string, string, string];
  panicSeed: string;
  /** Hex public key behind the alarm PIN, where there is one. Its secret is only in the sealed PINs. */
  alarmKey?: string;
  /** What the guardian and recovery cards say: their keys follow from these. Older vaults have none. */
  cards?: { recovery: string; guardians: [string, string, string] };
  newOwnerScalar: string;
  ownerScalar: string | null;
  passkey: { credentialId: string; publicKey: string } | null;
  channelsKey: string | null;
  done: SetupStep[];
  vault: string | null;
  deployHash: string | null;
  fundHash: string | null;
  /** The thief's queued transfer, once there is one. */
  drainId: number | null;
  /** The last view read, so a reload has something to show at once. */
  view: VaultView | null;
  attempts: Attempt[];
}

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
  };
}

export class RecordStore {
  private current: VaultRecord | null;

  constructor(private readonly storage: KeyValue, private readonly key = STORAGE_KEY) {
    this.current = null;
    try {
      const raw = storage.getItem(key);
      const parsed = raw ? (JSON.parse(raw) as VaultRecord) : null;
      if (parsed?.version === 3) this.current = parsed;
    } catch {
      // Unreadable or blocked storage: start empty.
    }
  }

  get(): VaultRecord | null {
    return this.current;
  }

  set(record: VaultRecord | null): void {
    this.current = record;
    try {
      if (record) this.storage.setItem(this.key, JSON.stringify(record));
      else this.storage.removeItem(this.key);
    } catch {
      // A full or blocked store: the vault still works until the page is closed.
    }
  }
}
