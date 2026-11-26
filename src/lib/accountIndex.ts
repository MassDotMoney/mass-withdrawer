import { getAddress, type Address } from 'viem';

// Index of every Mass account created up to a given block, built from the factories' public creation events by
// scripts/snapshot-accounts.ts and published with the page. It finds early accounts whose salt cannot be derived
// from the owner address. Accounts created later all use derivable salts.

interface Snapshot {
  chainId: number;
  block: number;
  /** False while the script has not reached the chain head: the index only covers blocks up to `block`. */
  complete: boolean;
  accounts: [account: string, owner: string, factory: number][];
}

export interface IndexedAccount {
  address: Address;
  factoryIndex: number;
}

const cache = new Map<number, Promise<Snapshot>>();

function load(chainId: number): Promise<Snapshot> {
  let p = cache.get(chainId);
  if (!p) {
    p = fetch(`./accounts/${chainId}.json`).then((r) => {
      if (!r.ok) throw new Error(`account index: HTTP ${r.status}`);
      return r.json() as Promise<Snapshot>;
    });
    p.catch(() => cache.delete(chainId));
    cache.set(chainId, p);
  }
  return p;
}

/**
 * Accounts of `owner` listed in the published index. `complete` is false when the index is missing or partial for
 * this chain: early accounts may then be missing.
 */
export async function indexedAccounts(chainId: number, owner: Address): Promise<{ accounts: IndexedAccount[]; complete: boolean }> {
  try {
    const snap = await load(chainId);
    const o = owner.toLowerCase();
    const accounts = snap.accounts.filter((a) => a[1].toLowerCase() === o).map((a) => ({ address: getAddress(a[0]), factoryIndex: a[2] }));
    return { accounts, complete: snap.complete === true };
  } catch {
    return { accounts: [], complete: false };
  }
}
