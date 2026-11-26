import { useSyncExternalStore } from 'react';

import { getAddress, type Address } from 'viem';

import { CHAINS, chainById } from '@/config/chains';
import { MSA_FACTORY } from '@/config/mass';
import { EXTRA_TOKENS } from '@/config/tokens';
import { errorMessage } from '@/lib/format';
import { scanIncomingTokens, type ScanProgress } from '@/lib/logScan';
import { indexedAccounts } from '@/lib/accountIndex';
import { findAccounts, type MsaCandidate } from '@/lib/msa';
import { clientFor } from '@/lib/rpc';
import { balancesOf, explorerTokens, fetchPrices, readMetadata, tokenList, type TokenBalance } from '@/lib/tokens';

// Discovery state for the connected owner: per chain, the owner's Mass accounts and their token balances.
// Every source failure is kept and shown: an unreachable RPC never reads as "no funds".

export interface AccountState extends MsaCandidate {
  tokens: TokenBalance[];
  /** True when the account was checked against the chain's whole token list (else: common tokens only). */
  fullListChecked: boolean;
  explorerChecked: boolean | null;
  /** False when the price source did not answer: no token can then be judged dust or spam. */
  pricesAvailable: boolean;
}

export interface ChainState {
  chainId: number;
  status: 'idle' | 'loading' | 'done' | 'error';
  error?: string;
  /** Non-fatal problems (a source that did not answer). */
  warnings: string[];
  accounts: AccountState[];
  /** Native balance of the owner wallet (pays gas). */
  ownerNative?: bigint;
  scan?: ScanProgress & { running: boolean };
}

interface State {
  owner?: Address;
  chains: Record<number, ChainState>;
  manualTokens: Record<number, Address[]>;
  manualAccounts: Address[];
}

let state: State = { chains: {}, manualTokens: {}, manualAccounts: [] };
const listeners = new Set<() => void>();
const set = (fn: (s: State) => State) => {
  state = fn(state);
  listeners.forEach((l) => l());
};
const setChain = (chainId: number, fn: (c: ChainState) => ChainState) =>
  set((s) => ({ ...s, chains: { ...s.chains, [chainId]: fn(s.chains[chainId] ?? emptyChain(chainId)) } }));
const emptyChain = (chainId: number): ChainState => ({ chainId, status: 'idle', warnings: [], accounts: [] });

export function useDiscovery(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function getDiscovery(): State {
  return state;
}

const aborts = new Map<number, AbortController>();

export function resetDiscovery(owner?: Address) {
  aborts.forEach((a) => a.abort());
  aborts.clear();
  set((s) => ({ ...s, owner, chains: {} }));
}

export function addManualToken(chainId: number, token: Address) {
  set((s) => ({
    ...s,
    manualTokens: { ...s.manualTokens, [chainId]: [...new Set([...(s.manualTokens[chainId] ?? []), getAddress(token)])] },
  }));
}

export function addManualAccount(account: Address) {
  set((s) => ({ ...s, manualAccounts: [...new Set([...s.manualAccounts, getAddress(account)])] }));
}

export async function discoverAll(owner: Address) {
  await Promise.all(CHAINS.map((c) => discoverChain(c.id, owner)));
}

/** Accounts checked against the whole token list: the main ones, and any account that is deployed. */
const FULL_LIST_KINDS = new Set(['spotMsa', 'rwaMsa', 'savingsMsa', 'savingsMsaMedium', 'custom']);

export async function discoverChain(chainId: number, owner: Address, extraTokens: Address[] = []) {
  const chain = chainById(chainId);
  setChain(chainId, (c) => ({ ...c, status: 'loading', error: undefined, warnings: [] }));
  try {
    const client = await clientFor(chainId);
    const indexed = await indexedAccounts(chainId, owner);
    const [candidates, ownerNative, list] = await Promise.all([
      findAccounts(chainId, owner, state.manualAccounts, indexed.accounts),
      client.getBalance({ address: owner }),
      tokenList(chainId),
    ]);
    const warnings: string[] = [];
    if (!indexed.complete) {
      warnings.push(
        'The index of early accounts is missing or incomplete for this network: an account from the first versions of Mass (2023-2024) may not be listed. Add it by address below if you know it.',
      );
    }
    if (list.size === 0) warnings.push('Token list unavailable: only common tokens and explorer results were checked.');

    const common = [chain.wrappedNative, ...(EXTRA_TOKENS[chainId] ?? []), ...(state.manualTokens[chainId] ?? []), ...extraTokens].map(
      (a) => getAddress(a),
    );
    const scanned = [...(state.chains[chainId]?.scan?.tokens ?? [])];
    const fullList = [...list.values()].map((t) => t.address);

    const accounts: AccountState[] = await Promise.all(
      candidates.map(async (cand): Promise<AccountState> => {
        const current = cand.factory === MSA_FACTORY;
        const full = cand.deployed || (current && FULL_LIST_KINDS.has(cand.kind));
        const explorer = cand.deployed || current ? await explorerTokens(chain, cand.address) : null;
        const toCheck = [...new Set([...common, ...scanned, ...(explorer ?? []), ...(full ? fullList : [])])];
        const balances = await balancesOf(chainId, cand.address, toCheck);
        return {
          ...cand,
          fullListChecked: full && list.size > 0,
          explorerChecked: chain.blockscoutApi ? explorer !== null : null,
          pricesAvailable: true,
          tokens: [...balances.entries()].map(([address, balance]) => {
            const meta = list.get(address.toLowerCase());
            const source: TokenBalance['source'] =
              address === getAddress(chain.wrappedNative)
                ? 'wrapped-native'
                : explorer?.includes(address)
                  ? 'explorer'
                  : scanned.includes(address)
                    ? 'logs'
                    : meta
                      ? 'list'
                      : 'manual';
            return {
              address,
              balance,
              symbol: meta?.symbol ?? '',
              name: meta?.name ?? '',
              decimals: meta?.decimals ?? -1,
              logo: meta?.logo,
              source,
            };
          }),
        };
      }),
    );

    // Metadata read on chain (source of truth for decimals) and prices.
    const held = [...new Set(accounts.flatMap((a) => a.tokens.map((t) => t.address)))];
    const [meta, { prices, available: pricesAvailable }] = await Promise.all([readMetadata(chainId, held), fetchPrices(chainId, held)]);
    if (!pricesAvailable && held.length > 0) {
      warnings.push('Prices did not load (DefiLlama did not answer): values are unknown, so every token is shown and ticked.');
    }
    for (const a of accounts) {
      a.pricesAvailable = pricesAvailable;
      a.tokens = a.tokens
        .map((t) => {
          const m = meta.get(t.address);
          return {
            ...t,
            symbol: m?.symbol || t.symbol || '???',
            name: m?.name || t.name || t.address,
            decimals: m?.decimals ?? (t.decimals >= 0 ? t.decimals : 0),
            price: prices.get(t.address),
          };
        })
        .sort((x, y) => usd(y) - usd(x) || x.symbol.localeCompare(y.symbol));
    }

    // Empty early accounts are hidden: an owner can have dozens from the first versions of Mass.
    const visible = accounts.filter(
      (a) => (a.deployed && a.kind !== 'legacy') || a.tokens.length > 0 || a.native > 0n || a.kind === 'custom',
    );
    setChain(chainId, (c) => ({ ...c, status: 'done', accounts: visible, ownerNative, warnings }));
  } catch (e) {
    setChain(chainId, (c) => ({ ...c, status: 'error', error: errorMessage(e) }));
  }
}

type JunkContext = Pick<AccountState, 'kind' | 'chainId' | 'deployed'> & { pricesAvailable?: boolean };

/** Value under which a priced token counts as dust. */
export const DUST_USD = 1;

/**
 * Stocks and savings accounts hold tokens that often have no market price (vault shares, tokenized stocks), but only
 * once Mass has used them: an account that was never deployed only receives spam airdrops.
 */
const UNPRICED_OK_KINDS = new Set(['rwaMsa', 'rwaOnrampMsa', 'savingsMsa', 'savingsMsaMedium']);

/** A token without a known price that is probably spam (airdrops, some with phishing links in their name). */
export function isUnpricedSpam(t: TokenBalance, account: JunkContext): boolean {
  if (account.pricesAvailable === false) return false;
  if (t.price !== undefined || t.source === 'wrapped-native' || t.source === 'manual') return false;
  if (account.deployed && UNPRICED_OK_KINDS.has(account.kind)) return false;
  return !(EXTRA_TOKENS[account.chainId] ?? []).some((a) => getAddress(a) === t.address);
}

/** Dust (priced under DUST_USD) or unpriced spam: hidden and not sent while "Hide dust & spam" is on. */
export function isJunk(t: TokenBalance, account: JunkContext): boolean {
  if (t.source === 'manual') return false;
  if (t.price === undefined) return isUnpricedSpam(t, account);
  return usd(t) < DUST_USD;
}

export function usd(t: TokenBalance): number {
  if (t.price === undefined || t.decimals < 0) return 0;
  return (Number(t.balance) / 10 ** t.decimals) * t.price;
}

/** Starts (or resumes) the full-history Transfer log scan of a chain, then refreshes balances with what it found. */
export async function startScan(chainId: number) {
  const owner = state.owner;
  if (!owner) return;
  const c = state.chains[chainId];
  // Scan every derived account address (deployed or not): funds may have reached an undeployed one.
  const indexed = await indexedAccounts(chainId, owner);
  const accounts = (await findAccounts(chainId, owner, state.manualAccounts, indexed.accounts)).map((a) => a.address);
  const ctrl = new AbortController();
  aborts.get(chainId)?.abort();
  aborts.set(chainId, ctrl);
  const prev = c?.scan && c.scan.cursor <= c.scan.to ? c.scan : undefined;
  try {
    const result = await scanIncomingTokens(
      chainId,
      [...new Set(accounts)],
      prev,
      (p) => setChain(chainId, (ch) => ({ ...ch, scan: { ...p, running: true } })),
      ctrl.signal,
    );
    setChain(chainId, (ch) => ({ ...ch, scan: { ...result, running: false } }));
    await discoverChain(chainId, owner, [...result.tokens]);
  } catch (e) {
    setChain(chainId, (ch) => ({ ...ch, scan: ch.scan ? { ...ch.scan, running: false, lastError: errorMessage(e) } : undefined }));
  }
}

export function stopScan(chainId: number) {
  aborts.get(chainId)?.abort();
}
