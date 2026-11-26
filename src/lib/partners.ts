import { concat, encodeAbiParameters, getCreate2Address, keccak256, pad, toHex, type Address, type Hex } from 'viem';

import { polymarketSafeAddress } from '@/lib/msa';

// Accounts held at partners (Hyperliquid, Polymarket), controlled by the same owner wallet. Their funds are withdrawn
// on the partners' own websites; this module only finds the addresses and reads public balances.

// ---------- Hyperliquid: the owner wallet itself is the HyperCore account ----------

export interface HyperliquidSummary {
  perpsValue: number;
  spot: { coin: string; total: number }[];
}

export async function hyperliquidSummary(owner: Address): Promise<HyperliquidSummary> {
  const post = async (body: object) => {
    const r = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`Hyperliquid API: HTTP ${r.status}`);
    return r.json();
  };
  const [perps, spot] = (await Promise.all([
    post({ type: 'clearinghouseState', user: owner }),
    post({ type: 'spotClearinghouseState', user: owner }),
  ])) as [{ marginSummary: { accountValue: string } }, { balances: { coin: string; total: string }[] }];
  return {
    perpsValue: Number(perps.marginSummary.accountValue),
    spot: spot.balances.map((b) => ({ coin: b.coin, total: Number(b.total) })).filter((b) => b.total > 0),
  };
}

// ---------- Polymarket: wallets derived from the owner (Polygon) ----------

const PM_FACTORY: Address = '0x00000000000Fb5C9ADea0298D729A0CB3823Cc07';

function pmArgs(owner: Address): Hex {
  return encodeAbiParameters([{ type: 'address' }, { type: 'bytes32' }], [PM_FACTORY, pad(owner, { dir: 'left', size: 32 })]);
}

/** Polymarket deposit wallet (ERC1967 proxy, UUPS implementation). */
function polymarketProxyWallet(owner: Address): Address {
  const args = pmArgs(owner);
  const n = BigInt((args.length - 2) / 2);
  const bytecodeHash = keccak256(
    concat([
      toHex(0x61003d3d8160233d3973n + (n << 56n), { size: 10 }),
      '0x58CA52ebe0DadfdF531Cde7062e76746de4Db1eB',
      '0x6009',
      '0x5155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076',
      '0xcc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3',
      args,
    ]),
  );
  return getCreate2Address({ from: PM_FACTORY, salt: keccak256(args), bytecodeHash });
}

/** Polymarket deposit wallet (ERC1967 beacon proxy). */
function polymarketBeaconWallet(owner: Address): Address {
  const args = pmArgs(owner);
  const n = BigInt((args.length - 2) / 2);
  const bytecodeHash = keccak256(
    concat([
      toHex(0x6100523d8160233d3973n + (n << 56n), { size: 10 }),
      '0x7A18EDfe055488A3128f01F563e5B479D92ffc3a',
      '0x60195155f3363d3d373d3d363d602036600436635c60da',
      '0x1b60e01b36527fa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6c',
      '0xb3582b35133d50545afa5036515af43d6000803e604d573d6000fd5b3d6000f3',
      args,
    ]),
  );
  return getCreate2Address({ from: PM_FACTORY, salt: keccak256(args), bytecodeHash });
}

export function polymarketWallets(owner: Address): { label: string; address: Address }[] {
  return [
    { label: 'Polymarket wallet (Safe)', address: polymarketSafeAddress(owner) },
    { label: 'Polymarket deposit wallet', address: polymarketBeaconWallet(owner) },
    { label: 'Polymarket deposit wallet (proxy)', address: polymarketProxyWallet(owner) },
  ];
}

/** Value of open positions (USD), from Polymarket's public data API. */
export async function polymarketPositionsValue(wallet: Address): Promise<number> {
  const r = await fetch(`https://data-api.polymarket.com/v2/value?user=${wallet}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`Polymarket API: HTTP ${r.status}`);
  const j = (await r.json()) as { data?: { value?: number } } | { value?: number }[];
  if (Array.isArray(j)) return Number(j[0]?.value ?? 0);
  return Number(j.data?.value ?? 0);
}
