import { getAddress, pad, type Address } from 'viem';

import { clientFor } from '@/lib/rpc';

// Full-history scan of incoming ERC20 transfers: every `Transfer(from, to, value)` log whose `to` is one of the
// accounts, from the block where the Mass factory was deployed on the chain to the latest block.
//
// Public RPCs cap eth_getLogs ranges (from 1,000 to 50,000 blocks depending on the provider, 2026-11), so a full scan
// takes many requests. The range adapts: it halves on a range error and grows back after successes. A failed range is
// retried, never skipped: the scan reports where it stopped and can resume from there.

export const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/** First block of the Mass factory per chain (scan start). Measured on 2026-11-26; Arbitrum's is a safe lower bound. */
export const SCAN_START_BLOCK: Record<number, bigint> = {
  1: 23_439_000n,
  8453: 13_223_000n,
  42161: 190_000_000n,
  10: 118_795_000n,
  137: 55_847_000n,
  56: 65_825_000n,
  43114: 44_243_000n,
  57073: 42_052_000n,
};

export interface ScanProgress {
  from: bigint;
  to: bigint;
  /** Next block to scan; equals `to + 1` when done. */
  cursor: bigint;
  tokens: Set<Address>;
  requests: number;
  lastError?: string;
}

export async function scanIncomingTokens(
  chainId: number,
  accounts: Address[],
  progress: ScanProgress | undefined,
  onProgress: (p: ScanProgress) => void,
  signal: AbortSignal,
): Promise<ScanProgress> {
  const client = await clientFor(chainId);
  const latest = await client.getBlockNumber();
  const p: ScanProgress = progress
    ? { ...progress, to: latest, tokens: new Set(progress.tokens) }
    : { from: SCAN_START_BLOCK[chainId] ?? 0n, to: latest, cursor: SCAN_START_BLOCK[chainId] ?? 0n, tokens: new Set(), requests: 0 };
  const topicTo = accounts.map((a) => pad(a, { size: 32 }).toLowerCase() as `0x${string}`);
  let span = 10_000n;
  let failures = 0;
  while (p.cursor <= p.to) {
    if (signal.aborted) break;
    const end = p.cursor + span - 1n > p.to ? p.to : p.cursor + span - 1n;
    try {
      p.requests++;
      const logs = await client.request({
        method: 'eth_getLogs',
        params: [{ fromBlock: `0x${p.cursor.toString(16)}`, toBlock: `0x${end.toString(16)}`, topics: [TRANSFER_TOPIC, null, topicTo] }],
      });
      for (const log of logs as { address: string; topics: string[] }[]) {
        // ERC721 transfers share topic0 but index the token id: keep 3-topic logs (ERC20) only.
        if (log.topics.length === 3) p.tokens.add(getAddress(log.address));
      }
      p.cursor = end + 1n;
      p.lastError = undefined;
      failures = 0;
      if (span < 50_000n) span = span * 2n > 50_000n ? 50_000n : span * 2n;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      p.lastError = msg.split('\n')[0];
      const m =
        /(\d[\d,]*)\s*(?:-\s*)?(?:block|range)/i.exec(msg) ?? /range[^\d]*(\d[\d,]*)/i.exec(msg) ?? /maximum[^\d]*(\d[\d,]*)/i.exec(msg);
      const hinted = m ? BigInt(m[1].replace(/,/g, '')) : 0n;
      if (hinted > 0n && hinted < span) span = hinted;
      else if (span > 10n) span = span / 2n;
      else {
        failures++;
        if (failures > 6) break; // the provider keeps failing: stop, keep the cursor, let the user resume
        await new Promise((r) => setTimeout(r, 1000 * failures));
      }
    }
    onProgress({ ...p, tokens: new Set(p.tokens) });
  }
  onProgress({ ...p, tokens: new Set(p.tokens) });
  return p;
}
