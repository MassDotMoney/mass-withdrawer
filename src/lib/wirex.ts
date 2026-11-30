import {
  BaseError,
  concat,
  decodeErrorResult,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  erc20Abi,
  getContractAddress,
  keccak256,
  pad,
  parseEventLogs,
  slice,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem';
import { entryPoint07Abi, getUserOperationHash, toPackedUserOperation, type UserOperation } from 'viem/account-abstraction';

import {
  contractRegistryAbi,
  ecdsaSignerAbi,
  ENTRY_POINT_V07,
  executionDelayPolicyAbi,
  KERNEL_ECDSA_VALIDATOR,
  KERNEL_V31_FACTORY,
  KERNEL_V31_INIT_CODE_HASH,
  kernelAbi,
  syntheticAbi,
  tokensRegistryAbi,
  WIREX_CHAIN_ID,
  WIREX_CONTRACT_REGISTRY,
  WIREX_TOKENS,
  type WirexToken,
} from '@/config/wirex';

// Mass Card (Wirex) withdrawal, without Wirex or Mass servers, following Wirex's documented two-phase flow
// (docs.wirexapp.com/docs/retail-withdrawals):
//   1. the card account calls ExecutionDelayPolicy.request(account, nonce, callData) for the withdrawal it will run;
//   2. after the delay (3 s on Base today, valid 10 min), the account runs that exact callData with that exact nonce.
// Both steps are ERC-4337 user operations of the account (ZeroDev Kernel v3.1), signed by the owner wallet. Instead of
// a bundler, the owner's wallet submits them itself with EntryPoint.handleOps and pays the gas; the operations carry a
// zero gas price, so the account (which holds no ETH) pays nothing.

// ---------- Kernel v3.1 primitives ----------

/** Card account of `owner`: Kernel v3.1 created with the ECDSA validator of `owner`, index 0 (Wirex SDK default). */
export function wirexAccountAddress(owner: Address, index = 0n): Address {
  const initData = encodeFunctionData({
    abi: kernelAbi,
    functionName: 'initialize',
    args: [concat(['0x01', KERNEL_ECDSA_VALIDATOR]), zeroAddress, owner, '0x', []],
  });
  return getContractAddress({
    opcode: 'CREATE2',
    from: KERNEL_V31_FACTORY,
    salt: keccak256(concat([initData, toHex(index, { size: 32 })])),
    bytecodeHash: KERNEL_V31_INIT_CODE_HASH,
  });
}

export interface Call {
  to: Address;
  value?: bigint;
  data: Hex;
}

/** ERC-7579 `execute` call data of a Kernel account (single call, or atomic batch). Same encoding as ZeroDev's SDK. */
export function encodeKernelCalls(calls: Call[]): Hex {
  if (calls.length === 1) {
    const c = calls[0];
    return encodeFunctionData({
      abi: kernelAbi,
      functionName: 'execute',
      args: [pad('0x00', { size: 32 }), encodePacked(['address', 'uint256', 'bytes'], [c.to, c.value ?? 0n, c.data])],
    });
  }
  const executions = encodeAbiParameters(
    [
      {
        type: 'tuple[]',
        components: [
          { name: 'target', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'callData', type: 'bytes' },
        ],
      },
    ],
    [calls.map((c) => ({ target: c.to, value: c.value ?? 0n, callData: c.data }))],
  );
  return encodeFunctionData({ abi: kernelAbi, functionName: 'execute', args: [pad('0x01', { size: 32, dir: 'right' }), executions] });
}

/** 2-byte custom nonce key Wirex derives from a call data: ZeroDev `getCustomNonceKeyFromString(keccak256(callData), '0.7')`. */
export function customNonceKey(callData: Hex): bigint {
  // ZeroDev hashes the hex *string* (its UTF-8 bytes), not the bytes it encodes.
  return BigInt(slice(keccak256(toHex(keccak256(callData))), 0, 2));
}

/**
 * 192-bit EntryPoint nonce key of a Kernel v3.1 user operation validated by the root validator:
 * mode (1 byte, default) | type (1 byte, root) | validator id (20 bytes: the permission id, right-padded) | custom key (2 bytes).
 */
export function kernelNonceKey(permissionId: Hex, custom: bigint): bigint {
  return BigInt(concat(['0x00', '0x00', pad(permissionId, { size: 20, dir: 'right' }), toHex(custom, { size: 2 })]));
}

/** Key under which ExecutionDelayPolicy stores a request. */
export function requestHash(account: Address, callData: Hex, nonce: bigint): Hex {
  return keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'bytes' }, { type: 'uint256' }], [account, callData, nonce]));
}

// ---------- Reading the card account ----------

export interface WirexBalance {
  token: WirexToken;
  amount: bigint;
}

export interface WirexCard {
  owner: Address;
  address: Address;
  deployed: boolean;
  /** Permission id of the root validator (ExecutionDelayPolicy + ECDSA signer). Absent when the policy is not installed. */
  permissionId?: Hex;
  /** ExecutionDelayPolicy the account is bound to (read from its own validator config). */
  policy?: Address;
  /** Address that signs for the account, read from the signer module. */
  signer?: Address;
  balances: WirexBalance[];
}

export async function readWirexCard(client: PublicClient, owner: Address): Promise<WirexCard> {
  const address = wirexAccountAddress(owner);
  const balances = await Promise.all(
    WIREX_TOKENS.map(async (token) => ({
      token,
      amount: await client.readContract({ address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [address] }),
    })),
  );
  // WUSD/WEUR below one unit of their 6-decimal base token cannot be unwrapped: ignored as dust.
  const card: WirexCard = {
    owner,
    address,
    deployed: false,
    balances: balances.filter((b) => b.amount >= (b.token.base ? 10n ** 12n : 1n)),
  };
  const code = await client.getCode({ address });
  if (!code || code === '0x') return card;
  card.deployed = true;
  const root = await client.readContract({ address, abi: kernelAbi, functionName: 'rootValidator' });
  // 0x02 = permission validator. Anything else: the Wirex policy was never installed on this account.
  if (slice(root, 0, 1) !== '0x02') return card;
  const permissionId = slice(root, 1, 5);
  const config = await client.readContract({ address, abi: kernelAbi, functionName: 'permissionConfig', args: [permissionId] });
  if (config.policyData.length !== 1) return card;
  card.permissionId = permissionId;
  card.policy = slice(config.policyData[0], 2) as Address;
  card.signer = await client.readContract({
    address: config.signer,
    abi: ecdsaSignerAbi,
    functionName: 'signer',
    args: [pad(permissionId, { size: 32, dir: 'right' }), address],
  });
  return card;
}

export function cardControlledBy(card: WirexCard, owner: Address): boolean {
  return !!card.permissionId && !!card.signer && card.signer.toLowerCase() === owner.toLowerCase();
}

// ---------- Planning ----------

export interface WirexItem {
  token: WirexToken;
  /** Amount taken from the account, in `token` units. */
  amount: bigint;
  /** Token and amount the destination receives (the base token for WUSD/WEUR). */
  received: { symbol: string; decimals: number; amount: bigint };
  callData: Hex;
  nonce: bigint;
  hash: Hex;
  /** False when the policy lets this operation run without a request (token unknown to Wirex). */
  needsRequest: boolean;
  /** Pending request recorded by the policy, if any. */
  request?: { validAfter: number; validUntil: number };
}

const symbolOf = (a: Address) => WIREX_TOKENS.find((t) => t.address.toLowerCase() === a.toLowerCase());

/** One withdrawal per token held: WUSD/WEUR are unwrapped and the base token sent; base tokens are sent as they are. */
export async function planWirexWithdrawal(client: PublicClient, card: WirexCard, destination: Address): Promise<WirexItem[]> {
  if (!card.permissionId || !card.policy) throw new Error('The Wirex policy is not installed on this card account.');
  const tokensRegistry = await client.readContract({
    address: WIREX_CONTRACT_REGISTRY,
    abi: contractRegistryAbi,
    functionName: 'contractByName',
    args: ['TokensRegistry'],
  });
  const items: WirexItem[] = [];
  for (const { token, amount: balance } of card.balances) {
    let calls: Call[];
    let amount = balance;
    let received: WirexItem['received'];
    if (token.base) {
      const conversion = await client.readContract({ address: token.address, abi: syntheticAbi, functionName: 'DECIMALS_CONVERSION' });
      // The policy requires the transfer to equal the unwrapped amount exactly: leave the sub-unit remainder.
      amount = balance - (balance % conversion);
      const base = symbolOf(token.base);
      received = { symbol: base?.symbol ?? 'base token', decimals: base?.decimals ?? 6, amount: amount / conversion };
      if (received.amount === 0n) continue;
      calls = [
        { to: token.address, data: encodeFunctionData({ abi: syntheticAbi, functionName: 'withdraw', args: [amount] }) },
        { to: token.base, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [destination, received.amount] }) },
      ];
    } else {
      received = { symbol: token.symbol, decimals: token.decimals, amount };
      calls = [{ to: token.address, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [destination, amount] }) }];
    }
    const callData = encodeKernelCalls(calls);
    const nonce = await accountNonce(client, card.address, kernelNonceKey(card.permissionId, customNonceKey(callData)));
    const needsRequest = await client.readContract({
      address: tokensRegistry,
      abi: tokensRegistryAbi,
      functionName: 'isSupportedByAddress',
      args: [token.address],
    });
    items.push({ token, amount, received, callData, nonce, hash: requestHash(card.address, callData, nonce), needsRequest });
  }
  return refreshRequests(client, card, items);
}

/** Reads the policy's record of each item's request. */
export async function refreshRequests(client: PublicClient, card: WirexCard, items: WirexItem[]): Promise<WirexItem[]> {
  return Promise.all(
    items.map(async (item) => {
      const [, status, validAfter, validUntil] = await client.readContract({
        address: card.policy!,
        abi: executionDelayPolicyAbi,
        functionName: 'operationsPerAccount',
        args: [item.hash],
      });
      return { ...item, request: status === 1 ? { validAfter, validUntil } : undefined };
    }),
  );
}

/** An item whose request is recorded and not expired at `now` (seconds): it cannot be requested again until it expires. */
export function hasLiveRequest(item: WirexItem, now: number): boolean {
  return !!item.request && item.request.validUntil > now;
}

export function accountNonce(client: PublicClient, account: Address, key: bigint): Promise<bigint> {
  return client.readContract({ address: ENTRY_POINT_V07, abi: entryPoint07Abi, functionName: 'getNonce', args: [account, key] });
}

/** Call data of the request operation: one `request` per item, batched. */
export function requestCallData(card: WirexCard, items: WirexItem[]): Hex {
  return encodeKernelCalls(
    items.map((i) => ({
      to: card.policy!,
      data: encodeFunctionData({ abi: executionDelayPolicyAbi, functionName: 'request', args: [card.address, i.nonce, i.callData] }),
    })),
  );
}

// ---------- User operations, sent by the owner through EntryPoint.handleOps ----------

/** Unsigned user operation with zero gas price (nothing is charged to the account; the submitter pays the gas). */
export function userOperation(sender: Address, nonce: bigint, callData: Hex, callGasLimit: bigint): UserOperation<'0.7'> {
  return {
    sender,
    nonce,
    callData,
    callGasLimit,
    verificationGasLimit: 1_000_000n,
    preVerificationGas: 0n,
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    signature: '0x',
  };
}

/** Gas for one withdrawal's execution: an unwrap pulls funds from the yield strategy (Wirex's SDK uses at least 1.3M). */
export const executeGas = (item: WirexItem) => (item.token.base ? 2_000_000n : 300_000n);
export const requestGas = (count: number) => 400_000n + 200_000n * BigInt(count);

export function userOperationHash(op: UserOperation<'0.7'>): Hex {
  return getUserOperationHash({ chainId: WIREX_CHAIN_ID, entryPointAddress: ENTRY_POINT_V07, entryPointVersion: '0.7', userOperation: op });
}

/**
 * Signature of the permission validator: 0xff (no policy signature) followed by the owner's EIP-191 signature of the
 * user operation hash. `signMessage` is the wallet's personal_sign of the raw 32 bytes.
 */
export async function signUserOperation(op: UserOperation<'0.7'>, signMessage: (hash: Hex) => Promise<Hex>): Promise<UserOperation<'0.7'>> {
  let sig = await signMessage(userOperationHash(op));
  // Some signers return v as 0/1; ecrecover needs 27/28.
  if (sig.length === 132) {
    const v = parseInt(sig.slice(130), 16);
    if (v < 27) sig = `${sig.slice(0, 130)}${(v + 27).toString(16)}` as Hex;
  }
  return { ...op, signature: concat(['0xff', sig]) };
}

export function handleOpsCalldata(ops: UserOperation<'0.7'>[], beneficiary: Address): Hex {
  return encodeFunctionData({
    abi: entryPoint07Abi,
    functionName: 'handleOps',
    args: [ops.map((op) => toPackedUserOperation(op)), beneficiary],
  });
}

/** Runs an operation's call data as the EntryPoint would, after validation: reverts if the withdrawal itself would fail. */
export async function simulateExecution(client: PublicClient, account: Address, callData: Hex): Promise<void> {
  await client.call({ account: ENTRY_POINT_V07, to: account, data: callData });
}

/** Readable reason of a failed handleOps simulation ("AA22 expired or not due", ...), or undefined. */
export function entryPointError(e: unknown): string | undefined {
  let data: Hex | undefined;
  if (e instanceof BaseError) {
    e.walk((x) => {
      const d = (x as { data?: unknown }).data;
      if (typeof d === 'string' && d.startsWith('0x') && d.length > 10) data = d as Hex;
      return false;
    });
  }
  if (!data) return undefined;
  try {
    const err = decodeErrorResult({ abi: entryPoint07Abi, data });
    const args = err.args as readonly unknown[];
    let reason = String(args[1] ?? '');
    // FailedOpWithRevert carries the account's own revert data.
    if (err.errorName === 'FailedOpWithRevert' && typeof args[2] === 'string') {
      try {
        const inner = decodeErrorResult({
          abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
          data: args[2] as Hex,
        });
        reason += ` (${String(inner.args[0])})`;
      } catch {
        reason += ` (${(args[2] as string).slice(0, 10)})`;
      }
    }
    return reason;
  } catch {
    return undefined;
  }
}

/** Outcome of each user operation in a handleOps transaction (handleOps succeeds even when an operation's call reverts). */
export function userOperationResults(receipt: TransactionReceipt): { nonce: bigint; success: boolean }[] {
  return parseEventLogs({ abi: entryPoint07Abi, eventName: 'UserOperationEvent', logs: receipt.logs }).map((l) => ({
    nonce: l.args.nonce,
    success: l.args.success,
  }));
}
