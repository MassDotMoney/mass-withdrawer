// Downloads CoinGecko's public token lists for each supported chain into public/tokenlists/<chainId>.json.
// The app fetches the live list first and falls back to this committed snapshot, so token discovery keeps working
// if CoinGecko is unreachable. Run: bun run scripts/snapshot-token-lists.ts
import { mkdirSync, writeFileSync } from 'node:fs';

const PLATFORMS: Record<number, string> = {
  1: 'ethereum',
  8453: 'base',
  42161: 'arbitrum-one',
  10: 'optimistic-ethereum',
  137: 'polygon-pos',
  56: 'binance-smart-chain',
  43114: 'avalanche',
  57073: 'ink',
};

type Token = { address: string; symbol: string; name: string; decimals: number; logoURI?: string };

mkdirSync('public/tokenlists', { recursive: true });
for (const [chainId, platform] of Object.entries(PLATFORMS)) {
  const res = await fetch(`https://tokens.coingecko.com/${platform}/all.json`);
  if (!res.ok) throw new Error(`${platform}: HTTP ${res.status}`);
  const { tokens } = (await res.json()) as { tokens: Token[] };
  // Compact rows: [address, symbol, name, decimals, logo path relative to assets.coingecko.com/coins/images/]
  const rows = tokens.map((t) => [
    t.address.toLowerCase(),
    t.symbol,
    t.name,
    t.decimals,
    (t.logoURI ?? '').replace('https://assets.coingecko.com/coins/images/', '').replace(/\?.*$/, ''),
  ]);
  writeFileSync(
    `public/tokenlists/${chainId}.json`,
    JSON.stringify({ source: 'tokens.coingecko.com', date: new Date().toISOString().slice(0, 10), rows }),
  );
  console.log(platform, rows.length);
}
