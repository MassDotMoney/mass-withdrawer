import {
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  getCreate2Address,
  keccak256,
  pad,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';

import { factoryAbi, HYVM, KNOWN_HYVMS, LEGACY_MSA_FACTORIES, MSA_FACTORY, msaAbi } from '@/config/mass';
import { clientFor } from '@/lib/rpc';
import { buildSweepProgram } from '@/lib/sweepProgram';

// Mass Smart Accounts (MSA) of an owner wallet.
//
// An MSA is a CREATE2 proxy deployed by the Mass factory. Its address only depends on the factory, a salt and the
// owner, so it is the same on every chain, and it exists (and can receive tokens) before it is deployed. Mass derives
// one account per use from fixed salts; this module derives all of them, asks the factory to confirm each address, and
// reads the deployed code and on-chain owner.

export type AccountKind =
  | 'spotMsa'
  | 'polymarketOnrampMsa'
  | 'rwaMsa'
  | 'hypercoreOnrampMsa'
  | 'spotOnrampMsa'
  | 'hypercorePolygonOnrampMsa'
  | 'rwaOnrampMsa'
  | 'ironOfframp'
  | 'ironPayout'
  | 'savingsMsa'
  | 'savingsMsaMedium'
  | 'legacy'
  | 'custom';

export const ACCOUNT_LABELS: Record<AccountKind, { title: string; detail: string; color: string }> = {
  spotMsa: { title: 'Crypto', detail: 'Main account: crypto holdings and cash', color: 'text-spot' },
  rwaMsa: { title: 'Stocks', detail: 'Tokenized stocks', color: 'text-stocks' },
  savingsMsa: { title: 'Save', detail: 'Savings vault shares', color: 'text-saving' },
  savingsMsaMedium: { title: 'Save (medium)', detail: 'Savings vault shares', color: 'text-saving' },
  polymarketOnrampMsa: { title: 'Predict deposits', detail: 'Transit account towards Polymarket', color: 'text-predict' },
  hypercoreOnrampMsa: { title: 'Perps deposits', detail: 'Transit account towards Hyperliquid', color: 'text-perps' },
  hypercorePolygonOnrampMsa: { title: 'Perps deposits (Polygon)', detail: 'Transit account towards Hyperliquid', color: 'text-perps' },
  spotOnrampMsa: { title: 'Crypto deposits', detail: 'Transit account for card and bank deposits', color: 'text-spot' },
  rwaOnrampMsa: { title: 'Stocks deposits', detail: 'Transit account for stock purchases', color: 'text-stocks' },
  ironOfframp: { title: 'Bank withdrawals', detail: 'Transit account towards bank transfers', color: 'text-font-variant' },
  ironPayout: { title: 'Bank payouts', detail: 'Transit account for bank payouts', color: 'text-font-variant' },
  legacy: { title: 'Early account', detail: 'Created by an earlier version of Mass', color: 'text-font-variant' },
  custom: { title: 'Other account', detail: 'Mass Smart Account added by address', color: 'text-font-variant' },
};

/** Polymarket's legacy Gnosis Safe of an owner (Polymarket's own CREATE2 derivation, on Polygon). */
export function polymarketSafeAddress(owner: Address): Address {
  return getCreate2Address({
    from: '0xaacFeEa03eb1561C4e67d661e40682Bd20E3541b',
    salt: keccak256(encodeAbiParameters([{ type: 'address' }], [owner])),
    bytecodeHash: '0x2bce2127ff07fb632d16c8347c4ebf501f4841168bed00d9e6ef715ddb6fcecf',
  });
}

/** The salts Mass uses for an owner's accounts (before the factory hashes them with the owner). */
export function massSalts(owner: Address): { kind: AccountKind; salt: Hex }[] {
  const named = (k: AccountKind) => ({ kind: k, salt: keccak256(toHex(k)) });
  return [
    { kind: 'spotMsa', salt: keccak256(owner) },
    { kind: 'polymarketOnrampMsa', salt: pad(polymarketSafeAddress(owner), { dir: 'right', size: 32 }) },
    named('rwaMsa'),
    named('savingsMsa'),
    named('savingsMsaMedium'),
    named('hypercoreOnrampMsa'),
    named('hypercorePolygonOnrampMsa'),
    named('spotOnrampMsa'),
    named('rwaOnrampMsa'),
    named('ironOfframp'),
    named('ironPayout'),
  ];
}

export interface MsaCandidate {
  chainId: number;
  address: Address;
  kind: AccountKind;
  factory: Address;
  /** Salt passed to `factory.create` (undefined for accounts added by hand). */
  salt?: Hex;
  deployed: boolean;
  /** On-chain owner, for deployed accounts. */
  onchainOwner?: Address;
  /** Native coin held (an undeployed account can hold some; a deployed one wraps it on its next call). */
  native: bigint;
}

/** Derives every candidate account of `owner` on `chainId` and reads its state. */
export async function findAccounts(
  chainId: number,
  owner: Address,
  extra: Address[] = [],
  indexed: { address: Address; factoryIndex: number }[] = [],
): Promise<MsaCandidate[]> {
  const client = await clientFor(chainId);
  const salts = massSalts(owner);
  const factories = [MSA_FACTORY, ...LEGACY_MSA_FACTORIES];
  const predicted = await client.multicall({
    allowFailure: true,
    contracts: factories.flatMap((factory) =>
      salts.map(({ salt }) => ({
        address: factory,
        abi: factoryAbi,
        functionName: 'computePredictedAddressSmartAccount' as const,
        args: [salt, owner] as const,
      })),
    ),
  });
  const candidates: Omit<MsaCandidate, 'deployed' | 'native'>[] = [];
  predicted.forEach((r, i) => {
    if (r.status !== 'success' || r.result === zeroAddress) return;
    const factory = factories[Math.floor(i / salts.length)];
    const { kind, salt } = salts[i % salts.length];
    candidates.push({ chainId, address: getAddress(r.result), kind, factory, salt });
  });
  if (!candidates.some((c) => c.factory === MSA_FACTORY)) {
    throw new Error('The Mass factory did not answer on this network (RPC error or no Mass deployment).');
  }
  for (const a of indexed) {
    if (!candidates.some((c) => c.address === a.address)) {
      candidates.push({ chainId, address: a.address, kind: 'legacy', factory: factories[a.factoryIndex] ?? MSA_FACTORY });
    }
  }
  for (const a of extra) {
    if (!candidates.some((c) => c.address === getAddress(a)))
      candidates.push({ chainId, address: getAddress(a), kind: 'custom', factory: MSA_FACTORY });
  }

  const [codes, natives, owners] = await Promise.all([
    Promise.all(candidates.map((c) => client.getCode({ address: c.address }))),
    Promise.all(candidates.map((c) => client.getBalance({ address: c.address }))),
    client.multicall({
      allowFailure: true,
      contracts: candidates.map((c) => ({ address: c.address, abi: msaAbi, functionName: 'smartAccountOwner' as const })),
    }),
  ]);
  return candidates.map((c, i) => {
    const deployed = !!codes[i] && codes[i] !== '0x';
    const o = owners[i];
    return {
      ...c,
      deployed,
      native: natives[i],
      onchainOwner: deployed && o.status === 'success' ? getAddress(o.result) : undefined,
    };
  });
}

/**
 * Calldata of the sweep: `msa.executeHyVMCall(program)`. The program also sends any native coin left in the account:
 * the current implementation wraps it into WETH before running the program (nothing left), the first ones do not.
 */
export function sweepCalldata(tokens: Address[], destination: Address): Hex {
  return encodeFunctionData({
    abi: msaAbi,
    functionName: 'executeHyVMCall',
    args: [buildSweepProgram(tokens, destination, { sendNative: true })],
  });
}

/** Calldata deploying an account that holds funds but was never deployed: `factory.create(salt, owner)`. */
export function deployCalldata(salt: Hex, owner: Address): Hex {
  return encodeFunctionData({ abi: factoryAbi, functionName: 'create', args: [salt, owner] });
}

/** Checks, right before signing, that the account is the owner's and uses the expected HyVM. */
export async function verifyBeforeSweep(chainId: number, msa: Address, owner: Address): Promise<void> {
  const client = await clientFor(chainId);
  const [onchainOwner, hyvm] = await Promise.all([
    client.readContract({ address: msa, abi: msaAbi, functionName: 'smartAccountOwner' }),
    client.readContract({ address: msa, abi: msaAbi, functionName: 'hyvm' }).catch(() => HYVM),
  ]);
  if (getAddress(onchainOwner) !== getAddress(owner)) {
    throw new Error(`This account belongs to ${onchainOwner}, not to the connected wallet ${owner}.`);
  }
  if (!KNOWN_HYVMS.some((h) => getAddress(h) === getAddress(hyvm))) {
    throw new Error(`This account uses an unknown HyVM (${hyvm}). Not sending.`);
  }
}
