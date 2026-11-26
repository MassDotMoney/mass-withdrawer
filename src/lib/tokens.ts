import { erc20Abi, getAddress, type Address } from 'viem';

import { chainById, type ChainConfig } from '@/config/chains';
import { clientFor } from '@/lib/rpc';

// Token discovery for one account on one chain, from sources that do not depend on Mass:
//  1. CoinGecko's public token list for the chain (live, or the snapshot committed in public/tokenlists): balanceOf of
//     every listed token through Multicall3;
//  2. the chain's Blockscout explorer API (token balances), when it answers from the browser;
//  3. recent ERC20 Transfer logs to the account (bounded block window: public RPCs refuse long ranges);
//  4. token addresses the user adds by hand.
// Token metadata (symbol, decimals, name) is then read on chain. Logos come from the token list, Trust Wallet's
// public asset repository, or initials.

export interface TokenMeta {
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
  logo?: string;
}

export interface TokenBalance extends TokenMeta {
  balance: bigint;
  /** USD price from DefiLlama, if known. */
  price?: number;
  /** Where the token was found first. */
  source: 'list' | 'explorer' | 'logs' | 'manual' | 'wrapped-native';
}

type ListRow = [string, string, string, number, string];
const listCache = new Map<number, Promise<Map<string, TokenMeta>>>();

const CG_PLATFORM: Record<number, string> = {
  1: 'ethereum',
  8453: 'base',
  42161: 'arbitrum-one',
  10: 'optimistic-ethereum',
  137: 'polygon-pos',
  56: 'binance-smart-chain',
  43114: 'avalanche',
  57073: 'ink',
};

async function fetchJson(url: string, timeoutMs = 15000): Promise<unknown> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

/** The token list of a chain, keyed by lowercase address. Live CoinGecko list merged over the bundled snapshot. */
export function tokenList(chainId: number): Promise<Map<string, TokenMeta>> {
  let p = listCache.get(chainId);
  if (!p) {
    p = (async () => {
      const map = new Map<string, TokenMeta>();
      try {
        const snap = (await fetchJson(`${import.meta.env.BASE_URL}tokenlists/${chainId}.json`)) as { rows: ListRow[] };
        for (const [a, symbol, name, decimals, logo] of snap.rows) {
          map.set(a, {
            address: getAddress(a),
            symbol,
            name,
            decimals,
            logo: logo ? `https://assets.coingecko.com/coins/images/${logo}` : undefined,
          });
        }
      } catch {
        /* snapshot missing: live list only */
      }
      try {
        const live = (await fetchJson(`https://tokens.coingecko.com/${CG_PLATFORM[chainId]}/all.json`)) as {
          tokens: { address: string; symbol: string; name: string; decimals: number; logoURI?: string }[];
        };
        for (const t of live.tokens) {
          map.set(t.address.toLowerCase(), {
            address: getAddress(t.address),
            symbol: t.symbol,
            name: t.name,
            decimals: t.decimals,
            logo: t.logoURI,
          });
        }
      } catch {
        /* CoinGecko unreachable: snapshot only */
      }
      return map;
    })();
    listCache.set(chainId, p);
  }
  return p;
}

const TRUSTWALLET: Record<number, string> = {
  1: 'ethereum',
  8453: 'base',
  42161: 'arbitrum',
  10: 'optimism',
  137: 'polygon',
  56: 'smartchain',
  43114: 'avalanchec',
};

export function trustWalletLogo(chainId: number, address: Address): string | undefined {
  const c = TRUSTWALLET[chainId];
  return c
    ? `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${c}/assets/${getAddress(address)}/logo.png`
    : undefined;
}

/** balanceOf(owner) for many tokens, in Multicall3 batches. Failed calls (not a token, reverted) are left out. */
export async function balancesOf(chainId: number, owner: Address, tokens: Address[]): Promise<Map<Address, bigint>> {
  const client = await clientFor(chainId);
  const out = new Map<Address, bigint>();
  const BATCH = 400;
  for (let i = 0; i < tokens.length; i += BATCH) {
    const slice = tokens.slice(i, i + BATCH);
    const res = await client.multicall({
      contracts: slice.map((address) => ({ address, abi: erc20Abi, functionName: 'balanceOf' as const, args: [owner] as const })),
      allowFailure: true,
    });
    res.forEach((r, j) => {
      if (r.status === 'success' && typeof r.result === 'bigint' && r.result > 0n) out.set(slice[j], r.result);
    });
  }
  return out;
}

/** symbol / name / decimals read on chain (the source of truth), for tokens the list does not describe. */
export async function readMetadata(chainId: number, tokens: Address[]): Promise<Map<Address, Partial<TokenMeta>>> {
  const client = await clientFor(chainId);
  const out = new Map<Address, Partial<TokenMeta>>();
  if (!tokens.length) return out;
  const calls = tokens.flatMap((address) => [
    { address, abi: erc20Abi, functionName: 'symbol' as const },
    { address, abi: erc20Abi, functionName: 'name' as const },
    { address, abi: erc20Abi, functionName: 'decimals' as const },
  ]);
  const res = await client.multicall({ contracts: calls, allowFailure: true });
  tokens.forEach((address, i) => {
    const [s, n, d] = res.slice(i * 3, i * 3 + 3);
    out.set(address, {
      symbol: s.status === 'success' ? String(s.result) : undefined,
      name: n.status === 'success' ? String(n.result) : undefined,
      decimals: d.status === 'success' ? Number(d.result) : undefined,
    });
  });
  return out;
}

/** Token contracts the Blockscout explorer reports for `owner` (best effort: null when unavailable). */
export async function explorerTokens(chain: ChainConfig, owner: Address): Promise<Address[] | null> {
  if (!chain.blockscoutApi) return null;
  try {
    const rows = (await fetchJson(`${chain.blockscoutApi}/addresses/${owner}/token-balances`, 10000)) as {
      token: { address_hash?: string; address?: string; type: string };
    }[];
    if (!Array.isArray(rows)) return null;
    return rows.filter((r) => r.token.type === 'ERC-20').map((r) => getAddress((r.token.address_hash ?? r.token.address) as string));
  } catch {
    return null;
  }
}

/**
 * USD prices from DefiLlama (no key). A token DefiLlama does not price is absent from `prices`; `available` is false
 * when DefiLlama did not answer, in which case a missing price says nothing about the token.
 */
export async function fetchPrices(chainId: number, tokens: Address[]): Promise<{ prices: Map<Address, number>; available: boolean }> {
  const out = new Map<Address, number>();
  let available = true;
  if (!tokens.length) return { prices: out, available };
  const llama = chainById(chainId).llama;
  for (let i = 0; i < tokens.length; i += 80) {
    const keys = tokens.slice(i, i + 80).map((a) => `${llama}:${a}`);
    try {
      const data = (await fetchJson(`https://coins.llama.fi/prices/current/${keys.join(',')}`, 10000)) as {
        coins: Record<string, { price: number; confidence?: number }>;
      };
      for (const [k, v] of Object.entries(data.coins)) {
        if ((v.confidence ?? 1) >= 0.8) out.set(getAddress(k.split(':')[1]), v.price);
      }
    } catch {
      available = false;
    }
  }
  return { prices: out, available };
}
