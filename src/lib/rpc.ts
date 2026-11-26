import { createPublicClient, custom, fallback, http, type EIP1193Provider, type PublicClient } from 'viem';

import { CHAINS, chainById, MULTICALL3 } from '@/config/chains';

// One viem public client per chain over the public RPC list (viem `fallback`: next endpoint on error or timeout).
// A user can put their own RPC URL in front (stored in this browser only). Last in line comes the connected wallet's
// own RPC, used only while the wallet is on that chain: public endpoints change over the years, a wallet always has
// a working one for the network it is on.

const STORAGE_KEY = 'mass-withdrawer.customRpc';

export function customRpcs(): Record<number, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<number, string>;
  } catch {
    return {};
  }
}

export function setCustomRpc(chainId: number, url: string | null) {
  const all = customRpcs();
  if (url) all[chainId] = url;
  else delete all[chainId];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    /* private mode: kept for this session only */
  }
  clients.delete(chainId);
}

export function rpcUrls(chainId: number): string[] {
  const custom = customRpcs()[chainId];
  const urls = chainById(chainId).rpcUrls;
  return custom ? [custom, ...urls] : urls;
}

const clients = new Map<number, PublicClient>();

let walletProvider: EIP1193Provider | undefined;

export function setWalletProvider(provider: EIP1193Provider | undefined) {
  walletProvider = provider;
  clients.clear();
}

/** The wallet's RPC for `chainId`; fails (so the fallback moves on) when no wallet or the wallet is on another chain. */
function walletTransport(chainId: number) {
  return custom(
    {
      async request(args: { method: string; params?: unknown }) {
        const p = walletProvider;
        if (!p) throw new Error('No wallet connected.');
        const current = Number(await p.request({ method: 'eth_chainId' }));
        if (current !== chainId) throw new Error(`Wallet is on chain ${current}, not ${chainId}.`);
        return p.request(args as never);
      },
    },
    { retryCount: 0 },
  );
}

export async function clientFor(chainId: number): Promise<PublicClient> {
  let c = clients.get(chainId);
  if (!c) {
    const cfg = chainById(chainId);
    c = createPublicClient({
      chain: {
        id: cfg.id,
        name: cfg.name,
        nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
        rpcUrls: { default: { http: rpcUrls(chainId) } },
        contracts: { multicall3: { address: MULTICALL3 } },
      },
      transport: fallback(
        [
          ...rpcUrls(chainId).map((u) => http(u, { timeout: 20_000, retryCount: 1, batch: { batchSize: 20, wait: 16 } })),
          walletTransport(chainId),
        ],
        { rank: false },
      ),
      batch: { multicall: { batchSize: 1024 * 64 } },
    }) as PublicClient;
    clients.set(chainId, c);
  }
  return c;
}

export const ALL_CHAIN_IDS = CHAINS.map((c) => c.id);
