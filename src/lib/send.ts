import { createWalletClient, custom, type Address, type EIP1193Provider, type Hash, type Hex } from 'viem';

import { chainById } from '@/config/chains';
import { MSA_FACTORY } from '@/config/mass';
import { deployCalldata, sweepCalldata, verifyBeforeSweep } from '@/lib/msa';
import { clientFor, rpcUrls } from '@/lib/rpc';
import { switchChain } from '@/lib/wallet';

// Signing and sending through the user's wallet. Every transaction is simulated on a public RPC first (eth_call from
// the owner): if the simulation fails, nothing is sent.

export interface PreparedTx {
  chainId: number;
  from: Address;
  to: Address;
  data: Hex;
  gas: bigint;
  /** Estimated fee in native coin (gas × current gas price, before the wallet's own adjustments). */
  fee: bigint;
}

export async function prepare(chainId: number, from: Address, to: Address, data: Hex): Promise<PreparedTx> {
  const client = await clientFor(chainId);
  await client.call({ account: from, to, data });
  const [gas, gasPrice] = await Promise.all([client.estimateGas({ account: from, to, data }), client.getGasPrice()]);
  const padded = (gas * 13n) / 10n;
  return { chainId, from, to, data, gas: padded, fee: padded * gasPrice };
}

/** The sweep transaction of a deployed account: checks owner and HyVM, then simulates. */
export async function prepareSweep(
  chainId: number,
  owner: Address,
  msa: Address,
  tokens: Address[],
  destination: Address,
): Promise<PreparedTx> {
  await verifyBeforeSweep(chainId, msa, owner);
  return prepare(chainId, owner, msa, sweepCalldata(tokens, destination));
}

/** The deployment transaction of an account that holds funds but was never deployed. */
export async function prepareDeploy(chainId: number, owner: Address, salt: Hex, factory: Address = MSA_FACTORY): Promise<PreparedTx> {
  return prepare(chainId, owner, factory, deployCalldata(salt, owner));
}

export async function sendPrepared(provider: EIP1193Provider, tx: PreparedTx): Promise<Hash> {
  const cfg = chainById(tx.chainId);
  await switchChain(provider, {
    id: cfg.id,
    name: cfg.name,
    rpcUrls: rpcUrls(cfg.id),
    nativeSymbol: cfg.nativeSymbol,
    explorer: cfg.explorer,
  });
  // Simulate again on the wallet's network, right before signing.
  const client = await clientFor(tx.chainId);
  await client.call({ account: tx.from, to: tx.to, data: tx.data });
  const wallet = createWalletClient({ account: tx.from, transport: custom(provider) });
  return wallet.sendTransaction({
    chain: {
      id: cfg.id,
      name: cfg.name,
      nativeCurrency: { name: cfg.nativeSymbol, symbol: cfg.nativeSymbol, decimals: 18 },
      rpcUrls: { default: { http: rpcUrls(cfg.id) } },
    },
    to: tx.to,
    data: tx.data,
    gas: tx.gas,
  });
}

export async function waitReceipt(chainId: number, hash: Hash) {
  const client = await clientFor(chainId);
  return client.waitForTransactionReceipt({ hash, timeout: 10 * 60_000, pollingInterval: 3_000 });
}
