import { createWalletClient, custom, type Address, type EIP1193Provider, type Hash, type Hex } from 'viem';
import type { UserOperation } from 'viem/account-abstraction';

import { ENTRY_POINT_V07, WIREX_CHAIN_ID } from '@/config/wirex';
import { errorMessage } from '@/lib/format';
import { clientFor } from '@/lib/rpc';
import { prepare, sendPrepared, waitReceipt } from '@/lib/send';
import {
  accountNonce,
  entryPointError,
  executeGas,
  handleOpsCalldata,
  hasLiveRequest,
  kernelNonceKey,
  planWirexWithdrawal,
  refreshRequests,
  requestCallData,
  requestGas,
  signUserOperation,
  simulateExecution,
  userOperation,
  userOperationResults,
  type WirexCard,
  type WirexItem,
} from '@/lib/wirex';

// The card withdrawal as the page runs it: plan, simulate, request (phase 1), wait for the delay, withdraw (phase 2).
// The owner's wallet signs each user operation (a message signature) and sends the handleOps transactions.

export type WirexProgress =
  | { step: 'checking' }
  | { step: 'sign-request' }
  | { step: 'send-request'; hash?: Hash }
  | { step: 'delay'; seconds: number }
  | { step: 'sign-withdrawal'; index: number; count: number }
  | { step: 'send-withdrawal'; hash?: Hash }
  | { step: 'done'; hash: Hash };

async function submit(provider: EIP1193Provider, owner: Address, ops: UserOperation<'0.7'>[], onHash: (h: Hash) => void, attempts = 1) {
  let tx;
  for (let attempt = 1; !tx; attempt++) {
    try {
      tx = await prepare(WIREX_CHAIN_ID, owner, ENTRY_POINT_V07, handleOpsCalldata(ops, owner));
    } catch (e) {
      // Right after the request, a public endpoint may still be a block behind: try again a few times.
      if (attempt >= attempts) throw new Error(`Simulation failed, nothing was sent: ${entryPointError(e) ?? errorMessage(e)}`);
      await new Promise((r) => setTimeout(r, 3_000));
    }
  }
  const hash = await sendPrepared(provider, tx);
  onHash(hash);
  const receipt = await waitReceipt(WIREX_CHAIN_ID, hash);
  if (receipt.status !== 'success') throw new Error('The transaction reverted on chain.');
  // handleOps succeeds even when an operation's own call reverts: check each one.
  const results = userOperationResults(receipt);
  if (results.length !== ops.length || results.some((r) => !r.success)) throw new Error('The card account rejected the operation.');
  return hash;
}

export async function withdrawCard(
  provider: EIP1193Provider,
  card: WirexCard,
  destination: Address,
  onProgress: (p: WirexProgress) => void,
): Promise<Hash> {
  const owner = card.owner;
  const client = await clientFor(WIREX_CHAIN_ID);
  const wallet = createWalletClient({ account: owner, transport: custom(provider) });
  const signMessage = (hash: Hex) => wallet.signMessage({ account: owner, message: { raw: hash } });

  onProgress({ step: 'checking' });
  let items: WirexItem[] = await planWirexWithdrawal(client, card, destination);
  if (items.length === 0) throw new Error('Nothing to withdraw.');
  // The withdrawals themselves must work before anything is requested.
  for (const item of items) {
    try {
      await simulateExecution(client, card.address, item.callData);
    } catch (e) {
      throw new Error(`The ${item.token.symbol} withdrawal would fail, nothing was sent: ${errorMessage(e)}`);
    }
  }

  // Phase 1: request what is not already requested (a request made earlier and still valid is reused).
  const now = Number((await client.getBlock()).timestamp);
  const toRequest = items.filter((i) => i.needsRequest && !hasLiveRequest(i, now));
  if (toRequest.length > 0) {
    onProgress({ step: 'sign-request' });
    const nonce = await accountNonce(client, card.address, kernelNonceKey(card.permissionId!, 0n));
    const op = await signUserOperation(
      userOperation(card.address, nonce, requestCallData(card, toRequest), requestGas(toRequest.length)),
      signMessage,
    );
    onProgress({ step: 'send-request' });
    await submit(provider, owner, [op], (hash) => onProgress({ step: 'send-request', hash }));
    items = await refreshRequests(client, card, items);
  }

  // Delay set by the policy (3 seconds on Base today).
  const requested = items.filter((i) => i.needsRequest);
  if (requested.some((i) => !i.request)) throw new Error('The request was not recorded by the policy. Try again.');
  const validAfter = Math.max(0, ...requested.map((i) => i.request!.validAfter));
  const validUntil = Math.min(...requested.map((i) => i.request!.validUntil));
  for (;;) {
    const t = Number((await client.getBlock({ blockTag: 'latest' })).timestamp);
    if (t > validAfter) break;
    if (t >= validUntil) throw new Error('The request expired. Try again.');
    onProgress({ step: 'delay', seconds: validAfter - t + 1 });
    await new Promise((r) => setTimeout(r, 2_000));
  }

  // Phase 2: every withdrawal in one handleOps transaction.
  const ops: UserOperation<'0.7'>[] = [];
  for (const [index, item] of items.entries()) {
    onProgress({ step: 'sign-withdrawal', index, count: items.length });
    ops.push(await signUserOperation(userOperation(card.address, item.nonce, item.callData, executeGas(item)), signMessage));
  }
  onProgress({ step: 'send-withdrawal' });
  const hash = await submit(provider, owner, ops, (h) => onProgress({ step: 'send-withdrawal', hash: h }), 5);
  onProgress({ step: 'done', hash });
  return hash;
}
