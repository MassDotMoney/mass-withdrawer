// Builds public/accounts/<chainId>.json: the Mass accounts the app cannot derive from an owner address.
//
// Accounts from the current factory use fixed salts (src/lib/msa.ts) and are found by computation. Accounts from the
// two first factories (2023-2024) were often created with other salts: this script lists them all from the factories'
// public `MassSmartAccountCreated(account, owner)` events. It also keeps the current-factory accounts found by earlier
// full scans whose salt is not one of the known ones (a few internal test wallets).
//
// Reads public RPCs only and resumes where it stopped. A private RPC is much faster on chains whose public RPCs cap
// eth_getLogs ranges: RPC_<chainId>=https://... in the environment.
// Run: bun run scripts/snapshot-accounts.ts [chainId...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { createPublicClient, encodeAbiParameters, getAddress, getCreate2Address, http, keccak256, toHex, type Address } from 'viem';

import { CHAINS } from '../src/config/chains';
import { LEGACY_MSA_FACTORIES, MSA_CREATED_TOPIC, MSA_FACTORY, MSA_INIT_CODE_HASH } from '../src/config/mass';
import { massSalts } from '../src/lib/msa';

/** Factory index in the snapshot rows: 0 = current, 1 and 2 = legacy (same order as the app). */
const FACTORIES = [MSA_FACTORY, ...LEGACY_MSA_FACTORIES] as Address[];
const MAX_SPAN = 10_000_000n;
const MIN_SPAN = 500n;
// First block to read: the first legacy factory deployment (eth_getCode on archive RPCs), or for chains without a
// public archive RPC, the block 30 days before the first factory was deployed on Base (2023-10-30).
const START_BLOCK: Record<number, bigint> = {
  8453: 5_953_503n,
  137: 49_445_139n,
  43114: 41_032_077n,
  1: 23_439_390n,
  57073: 42_052_118n,
  42161: 136_214_480n,
  10: 110_252_788n,
  56: 32_203_531n,
};
// Public RPCs that accept large eth_getLogs ranges, tried before the app's list (checked 2026-11-26).
const SNAPSHOT_RPCS: Record<number, string[]> = {
  42161: ['https://arbitrum.gateway.tenderly.co'],
  10: ['https://optimism.gateway.tenderly.co'],
  137: ['https://polygon.gateway.tenderly.co'],
  43114: ['https://avalanche.gateway.tenderly.co'],
  8453: ['https://base.gateway.tenderly.co'],
  1: ['https://mainnet.gateway.tenderly.co'],
};

type Log = { address: string; topics: string[]; data: string; blockNumber: string };
type Row = [account: string, owner: string, factory: number];
type Snapshot = { chainId: number; block: number; complete: boolean; accounts: Row[] };

/** True when the app finds this account by itself (current factory, known salt). */
function derivable([account, owner, factory]: Row): boolean {
  if (factory !== 0) return false;
  const o = getAddress(owner);
  return massSalts(o).some(
    ({ salt }) =>
      getCreate2Address({
        from: MSA_FACTORY,
        salt: keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }], [salt, o])),
        bytecodeHash: MSA_INIT_CODE_HASH,
      }) === getAddress(account),
  );
}

mkdirSync('public/accounts', { recursive: true });
const only = process.argv.slice(2).map(Number);

const results = await Promise.allSettled(
  CHAINS.filter((c) => only.length === 0 || only.includes(c.id)).map(async (chain) => {
    const file = `public/accounts/${chain.id}.json`;
    const urls = [
      ...new Set([process.env[`RPC_${chain.id}`], ...(SNAPSHOT_RPCS[chain.id] ?? []), ...chain.rpcUrls].filter((u): u is string => !!u)),
    ];
    const clients = urls.map((url) => createPublicClient({ transport: http(url, { timeout: 30_000, retryCount: 0 }) }));
    const head = await Promise.any(clients.map((c) => c.getBlockNumber()));
    const prev: Snapshot | undefined = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
    const found = new Map<string, Row>((prev?.accounts ?? []).map((a) => [a[0], a]));
    const save = (block: bigint, complete = false) => {
      const accounts = [...found.values()]
        .filter((r) => !derivable(r))
        .sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
      writeFileSync(file, JSON.stringify({ chainId: chain.id, block: Number(block), complete, accounts } satisfies Snapshot));
    };

    // Only the legacy factories deployed on this chain need a scan.
    const codes = await Promise.all(LEGACY_MSA_FACTORIES.map((f) => Promise.any(clients.map((c) => c.getCode({ address: f })))));
    const legacy = LEGACY_MSA_FACTORIES.filter((_, i) => codes[i] && codes[i] !== '0x');
    if (legacy.length === 0) {
      save(head, true);
      console.log(`${chain.name}: no legacy factory, ${found.size} rows kept`);
      return;
    }

    let from = prev ? BigInt(prev.block) + 1n : START_BLOCK[chain.id];
    let span = MAX_SPAN;
    // Largest range the current RPC accepted or announced: growth stops there instead of failing again.
    let cap = MAX_SPAN;
    let rpc = 0;
    let failures = 0;
    while (from <= head) {
      const to = from + span - 1n > head ? head : from + span - 1n;
      try {
        const logs = (await clients[rpc].request({
          method: 'eth_getLogs',
          params: [{ address: legacy, topics: [MSA_CREATED_TOPIC], fromBlock: toHex(from), toBlock: toHex(to) }],
        } as never)) as Log[];
        for (const l of logs) {
          const factory = FACTORIES.findIndex((f) => f.toLowerCase() === l.address.toLowerCase());
          if (factory < 1) throw new Error(`unexpected log from ${l.address} at ${l.blockNumber}: the RPC ignored the filter`);
          // The first factory puts (account, owner) in data; the second indexes both.
          const [accountWord, ownerWord] =
            l.topics.length >= 3 ? [l.topics[1], l.topics[2]] : [`0x${l.data.slice(2, 66)}`, `0x${l.data.slice(66, 130)}`];
          if (!accountWord || !ownerWord || ownerWord.length !== 66) throw new Error(`unreadable creation log at ${l.blockNumber}`);
          const account = getAddress(`0x${accountWord.slice(26)}`);
          found.set(account, [account, getAddress(`0x${ownerWord.slice(26)}`), factory]);
        }
        from = to + 1n;
        failures = 0;
        if (span * 2n <= cap) span *= 2n;
        save(to);
        console.log(
          `${chain.name}: ${to}/${head} (${((Number(to) / Number(head)) * 100).toFixed(1)}%), ${found.size} rows, span ${span}, rpc ${rpc}`,
        );
      } catch (err) {
        failures++;
        const msg = String((err as { details?: string }).details ?? err);
        console.log(`${chain.name}: rpc ${rpc} span ${span} failed: ${msg.slice(0, 120)}`);
        const throttled = /429|rate limit|capacity|too many/i.test(msg);
        // Adopt the range limit the RPC states in its error ("only 10000 are allowed", "limited to a 10,000 range"...).
        const limit = msg
          .replace(/(\d),(\d{3})/g, '$1$2')
          .match(/\b(\d{3,8})\b/g)
          ?.map(BigInt)
          .filter((n) => n >= MIN_SPAN && n < span);
        if (throttled) {
          if (failures % 4 === 0) rpc = (rpc + 1) % clients.length;
        } else if (limit?.length) span = cap = limit.reduce((a, b) => (a < b ? a : b));
        else if (span > MIN_SPAN) span /= 4n;
        else {
          rpc = (rpc + 1) % clients.length;
          span = cap = MAX_SPAN;
        }
        if (failures > 60) throw new Error(`${chain.name}: giving up at block ${from}: ${msg.slice(0, 200)}`);
        await new Promise((r) => setTimeout(r, (throttled ? 3000 : 300) * Math.min(failures, 10)));
      }
    }
    save(head, true);
    console.log(`${chain.name}: done, ${found.size} rows`);
  }),
);
for (const r of results) if (r.status === 'rejected') console.error(String(r.reason));
process.exit(results.some((r) => r.status === 'rejected') ? 1 : 0);
