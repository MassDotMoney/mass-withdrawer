// Mass Card (Wirex) withdrawal on a local Anvil fork of Base, against the real Wirex contracts. A fresh card account is
// set up the way the Wirex SDK does it for Mass (Kernel v3.1, ExecutionDelayPolicy as root validator, FundsManagement
// executor, registration under the Mass partner id), funded from existing holders, then emptied with the two-phase
// flow of src/lib/wirex.ts. Requires `anvil` (Foundry) and network access to a public Base RPC.
import { spawn, type ChildProcess } from 'node:child_process';

import {
  concat,
  createTestClient,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  http,
  pad,
  parseEther,
  publicActions,
  walletActions,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { UserOperation } from 'viem/account-abstraction';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  contractRegistryAbi,
  ENTRY_POINT_V07,
  KERNEL_ECDSA_VALIDATOR,
  KERNEL_V31_FACTORY,
  kernelAbi,
  MASS_WIREX_PARTNER_ID,
  WIREX_CONTRACT_REGISTRY,
} from '../src/config/wirex';
import {
  cardControlledBy,
  encodeKernelCalls,
  entryPointError,
  executeGas,
  handleOpsCalldata,
  hasLiveRequest,
  kernelNonceKey,
  accountNonce,
  planWirexWithdrawal,
  readWirexCard,
  refreshRequests,
  requestCallData,
  requestGas,
  signUserOperation,
  simulateExecution,
  userOperation,
  userOperationHash,
  userOperationResults,
  wirexAccountAddress,
} from '../src/lib/wirex';

// Anvil's well-known second test key (public, holds only fork test ETH).
const owner = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const DEST: Address = '0x000000000000000000000000000000000000dEaD';
const WUSD: Address = '0xb4bB2032A73A53C0Aa7Dc9ee2d9658a978fA7bC2';
const USDC: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
// Holders used to fund the test account (impersonated: no key involved).
const WUSD_HOLDER: Address = '0xf079C20906Bd7b38667e31d86450f909FE60f569';
const USDC_HOLDER: Address = '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB';
const ECDSA_SIGNER: Address = '0x6A6F069E2a08c2468e7724Ab3250CdBFBA14D4FF';

const setupAbi = [
  {
    type: 'function',
    name: 'createAccount',
    stateMutability: 'payable',
    inputs: [
      { name: 'data', type: 'bytes' },
      { name: 'salt', type: 'bytes32' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'changeRootValidator',
    stateMutability: 'payable',
    inputs: [
      { name: '_rootValidator', type: 'bytes21' },
      { name: 'hook', type: 'address' },
      { name: 'validatorData', type: 'bytes' },
      { name: 'hookData', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'installModule',
    stateMutability: 'payable',
    inputs: [
      { name: 'moduleType', type: 'uint256' },
      { name: 'module', type: 'address' },
      { name: 'initData', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'createUserAccountWithWallet',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'parentEntity', type: 'bytes16' }],
    outputs: [],
  },
] as const;

function startAnvil(forkUrl: string, port: number): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const p = spawn('anvil', ['--fork-url', forkUrl, '--port', String(port), '--silent', '--no-rate-limit'], { stdio: 'ignore' });
    p.on('error', reject);
    const t0 = Date.now();
    const poll = async () => {
      try {
        const r = await fetch(`http://127.0.0.1:${port}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
        });
        if (r.ok) return resolve(p);
      } catch {
        /* not up yet */
      }
      if (Date.now() - t0 > 60_000) return reject(new Error('anvil did not start'));
      setTimeout(poll, 300);
    };
    poll();
  });
}

describe('Mass Card withdrawal on a Base fork', () => {
  // Distinct from the ports of sweep.fork.test.ts: vitest runs the fork test files in parallel.
  const PORT = 18648;
  let anvil: ChildProcess;
  const test = createTestClient({ mode: 'anvil', transport: http(`http://127.0.0.1:${PORT}`, { timeout: 60_000 }) })
    .extend(publicActions)
    .extend(walletActions);
  const client = test as unknown as PublicClient;
  const account = wirexAccountAddress(owner.address);
  const sign = (hash: Hex) => owner.signMessage({ message: { raw: hash } });

  const balance = (token: Address, who: Address) =>
    test.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });

  /** Submits user operations through EntryPoint.handleOps from the owner, as the page does. */
  async function handleOps(ops: UserOperation<'0.7'>[]) {
    const data = handleOpsCalldata(ops, owner.address);
    await test.call({ account: owner.address, to: ENTRY_POINT_V07, data });
    const hash = await test.sendTransaction({ account: owner, chain: null, to: ENTRY_POINT_V07, data, gas: 8_000_000n });
    const receipt = await test.waitForTransactionReceipt({ hash });
    expect(receipt.status).toBe('success');
    return userOperationResults(receipt);
  }

  async function fund(holder: Address, token: Address, amount: bigint) {
    await test.impersonateAccount({ address: holder });
    await test.setBalance({ address: holder, value: parseEther('1') });
    const hash = await test.sendTransaction({
      account: holder,
      chain: null,
      to: token,
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [account, amount] }),
    });
    expect((await test.waitForTransactionReceipt({ hash })).status).toBe('success');
  }

  beforeAll(async () => {
    anvil = await startAnvil(process.env.BASE_FORK_RPC ?? 'https://base-rpc.publicnode.com', PORT);
    await test.setBalance({ address: owner.address, value: parseEther('10') });
  }, 90_000);
  afterAll(() => anvil?.kill());

  it('sets up a card account the way the Wirex SDK does', async () => {
    const initData = encodeFunctionData({
      abi: kernelAbi,
      functionName: 'initialize',
      args: [concat(['0x01', KERNEL_ECDSA_VALIDATOR]), zeroAddress, owner.address, '0x', []],
    });
    const hash = await test.sendTransaction({
      account: owner,
      chain: null,
      to: KERNEL_V31_FACTORY,
      data: encodeFunctionData({ abi: setupAbi, functionName: 'createAccount', args: [initData, zeroHash] }),
    });
    await test.waitForTransactionReceipt({ hash });
    expect(await test.getCode({ address: account })).not.toBe('0x');

    const resolve = (name: string) =>
      test.readContract({ address: WIREX_CONTRACT_REGISTRY, abi: contractRegistryAbi, functionName: 'contractByName', args: [name] });
    const [policy, accounts, fundsManagement] = await Promise.all([
      resolve('ExecutionDelayPolicy'),
      resolve('Accounts'),
      resolve('FundsManagement'),
    ]);
    const permissionId: Hex = '0x5a5a5a5a';
    const enableData = encodeAbiParameters(
      [{ type: 'bytes[]' }],
      [[concat(['0x0000', policy]), concat(['0x0000', ECDSA_SIGNER, owner.address])]],
    );
    const callData = encodeKernelCalls([
      {
        to: account,
        data: encodeFunctionData({
          abi: setupAbi,
          functionName: 'changeRootValidator',
          args: [concat(['0x02', pad(permissionId, { size: 20, dir: 'right' })]), zeroAddress, enableData, '0x'],
        }),
      },
      {
        to: account,
        data: encodeFunctionData({
          abi: setupAbi,
          functionName: 'installModule',
          args: [2n, fundsManagement, concat([zeroAddress, zeroHash])],
        }),
      },
      {
        to: accounts,
        data: encodeFunctionData({ abi: setupAbi, functionName: 'createUserAccountWithWallet', args: [MASS_WIREX_PARTNER_ID] }),
      },
    ]);
    // Signed by the creation validator (plain ECDSA, no 0xff prefix).
    const nonce = await accountNonce(client, account, kernelNonceKey(KERNEL_ECDSA_VALIDATOR, 0n));
    const op = userOperation(account, nonce, callData, 3_000_000n);
    const signed = { ...op, signature: await sign(userOperationHash(op)) };
    expect(await handleOps([signed])).toEqual([{ nonce, success: true }]);

    const card = await readWirexCard(client, owner.address);
    expect(card.permissionId).toBe(permissionId);
    expect(card.policy?.toLowerCase()).toBe(policy.toLowerCase());
    expect(cardControlledBy(card, owner.address)).toBe(true);
  }, 120_000);

  it('withdraws WUSD (unwrapped to USDC) and loose USDC after a request and the delay', async () => {
    await fund(WUSD_HOLDER, WUSD, 100n * 10n ** 18n + 123n); // + dust below one USDC unit
    await fund(USDC_HOLDER, USDC, 7_000_000n);
    const card = await readWirexCard(client, owner.address);
    expect(card.balances.map((b) => b.token.symbol).sort()).toEqual(['USDC', 'WUSD']);

    let items = await planWirexWithdrawal(client, card, DEST);
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.needsRequest && !i.request)).toBe(true);
    for (const i of items) await simulateExecution(client, card.address, i.callData);

    // Without a request, the policy refuses the withdrawal.
    const early = await signUserOperation(userOperation(card.address, items[0].nonce, items[0].callData, executeGas(items[0])), sign);
    const refused = await test.call({ account: owner.address, to: ENTRY_POINT_V07, data: handleOpsCalldata([early], owner.address) }).then(
      () => undefined,
      (e: unknown) => entryPointError(e) ?? String(e),
    );
    expect(refused).toMatch(/AA23/);

    // Phase 1: one operation requests both withdrawals.
    const reqNonce = await accountNonce(client, card.address, kernelNonceKey(card.permissionId!, 0n));
    const reqOp = await signUserOperation(
      userOperation(card.address, reqNonce, requestCallData(card, items), requestGas(items.length)),
      sign,
    );
    expect((await handleOps([reqOp]))[0].success).toBe(true);
    items = await refreshRequests(client, card, items);
    const now = Number((await test.getBlock()).timestamp);
    expect(items.every((i) => hasLiveRequest(i, now))).toBe(true);

    // Phase 2, after the delay: both withdrawals in one handleOps transaction.
    await test.increaseTime({ seconds: 10 });
    await test.mine({ blocks: 1 });
    const destBefore = await balance(USDC, DEST);
    const ops = [];
    for (const i of items) ops.push(await signUserOperation(userOperation(card.address, i.nonce, i.callData, executeGas(i)), sign));
    const results = await handleOps(ops);
    expect(results.map((r) => r.success)).toEqual([true, true]);
    expect((await balance(USDC, DEST)) - destBefore).toBe(107_000_000n);
    expect(await balance(WUSD, card.address)).toBe(123n);
    expect(await balance(USDC, card.address)).toBe(0n);
    items = await refreshRequests(client, card, items);
    expect(items.every((i) => !i.request)).toBe(true);
  }, 180_000);
});
