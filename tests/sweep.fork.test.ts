// Runs the sweep against the real Mass contracts on a local Anvil fork of Base (and of Ethereum for USDT, which returns
// no data from transfer). Nothing is sent to a public chain: transactions go to the local fork, from Anvil test
// accounts and impersonated addresses. Requires `anvil` (Foundry) and network access to public RPCs to fork.
import { spawn, type ChildProcess } from 'node:child_process';

import {
  createTestClient,
  createWalletClient,
  encodeAbiParameters,
  getCreate2Address,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  http,
  keccak256,
  parseEther,
  publicActions,
  walletActions,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { factoryAbi, HYVM, KNOWN_HYVMS, LEGACY_MSA_FACTORIES, MSA_FACTORY, msaAbi } from '../src/config/mass';
import { massSalts, sweepCalldata } from '../src/lib/msa';
import { buildSweepProgram } from '../src/lib/sweepProgram';

// Anvil's well-known first test key (public, holds only fork test ETH).
const OWNER_KEY: Hex = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const owner = privateKeyToAccount(OWNER_KEY);
const DEST: Address = '0x000000000000000000000000000000000000dEaD';
const OTHER: Address = '0x1111111111111111111111111111111111111111';

const BASE_USDC: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE_WETH: Address = '0x4200000000000000000000000000000000000006';
const ETH_USDT: Address = '0xdAC17F958D2ee523a2206206994597C13D831ec7';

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

function clients(port: number) {
  const transport = http(`http://127.0.0.1:${port}`, { timeout: 60_000 });
  const test = createTestClient({ mode: 'anvil', transport }).extend(publicActions).extend(walletActions);
  const wallet = createWalletClient({ account: owner, transport });
  return { test, wallet };
}

// Holders used to fund test accounts on the fork (impersonated: no key involved).
const WHALES: Record<string, Address> = {
  [BASE_USDC]: '0x4e65fE4DbA92790696d040ac24Aa414708F5c0AB', // Aave v3 aBasUSDC
  [ETH_USDT]: '0xF977814e90dA44bFA03b6295A0616a897441aceC',
};

/** Gives `amount` of `token` to `to` from an impersonated holder. */
async function deal(test: ReturnType<typeof clients>['test'], token: Address, to: Address, amount: bigint) {
  const whale = WHALES[token];
  await test.impersonateAccount({ address: whale });
  await test.setBalance({ address: whale, value: parseEther('1') });
  const hash = await test.sendTransaction({
    account: whale,
    chain: null,
    to: token,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }),
  });
  await test.waitForTransactionReceipt({ hash });
}

const balance = (test: ReturnType<typeof clients>['test'], token: Address, who: Address) =>
  test.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who] });

async function deployMsa(test: ReturnType<typeof clients>['test'], salt: Hex): Promise<Address> {
  const msa = await test.readContract({
    address: MSA_FACTORY,
    abi: factoryAbi,
    functionName: 'computePredictedAddressSmartAccount',
    args: [salt, owner.address],
  });
  const code = await test.getCode({ address: msa });
  if (!code || code === '0x') {
    // Anyone can deploy: use an impersonated stranger to show it.
    await test.impersonateAccount({ address: OTHER });
    await test.setBalance({ address: OTHER, value: parseEther('1') });
    const hash = await test.sendTransaction({
      account: OTHER,
      chain: null,
      to: MSA_FACTORY,
      data: encodeFunctionData({ abi: factoryAbi, functionName: 'create', args: [salt, owner.address] }),
    });
    await test.waitForTransactionReceipt({ hash });
  }
  return getAddress(msa);
}

async function sweep(port: number, msa: Address, tokens: Address[], dest = DEST) {
  const { test, wallet } = clients(port);
  const hash = await wallet.sendTransaction({
    chain: null,
    to: msa,
    data: encodeFunctionData({
      abi: msaAbi,
      functionName: 'executeHyVMCall',
      args: [buildSweepProgram(tokens, dest, { sendNative: true })],
    }),
  });
  return test.waitForTransactionReceipt({ hash });
}

// A token whose balanceOf answers 1000 and whose transfer returns false.
const FALSE_TOKEN_CODE: Hex = '0x60003560e01c6370a08231146019576000600052602060' + '00f35b6103e860005260206000f3';

describe('sweep on a Base fork', () => {
  const PORT = 18645;
  let anvil: ChildProcess;
  beforeAll(async () => {
    anvil = await startAnvil(process.env.BASE_FORK_RPC ?? 'https://base-rpc.publicnode.com', PORT);
    const { test } = clients(PORT);
    await test.setBalance({ address: owner.address, value: parseEther('10') });
  }, 90_000);
  afterAll(() => anvil?.kill());

  it('derives the same address as the factory for every Mass salt', async () => {
    const { test } = clients(PORT);
    for (const { salt } of massSalts(owner.address)) {
      const onchain = await test.readContract({
        address: MSA_FACTORY,
        abi: factoryAbi,
        functionName: 'computePredictedAddressSmartAccount',
        args: [salt, owner.address],
      });
      const local = getCreate2Address({
        from: MSA_FACTORY,
        salt: keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }], [salt, owner.address])),
        bytecodeHash: '0x1e69092221ff6a7534c74969be6d9b599c4c8054556ed9cf23f920ec9cb8767e',
      });
      expect(onchain).toBe(local);
    }
  });

  it('sends every token (USDC, wrapped native from a native deposit) to the destination', async () => {
    const { test } = clients(PORT);
    const salt = keccak256(owner.address);
    // Funds received before deployment are kept: send USDC and ETH to the predicted address first.
    const predicted = await test.readContract({
      address: MSA_FACTORY,
      abi: factoryAbi,
      functionName: 'computePredictedAddressSmartAccount',
      args: [salt, owner.address],
    });
    await deal(test, BASE_USDC, predicted, 1_234_567n);
    await test.setBalance({ address: predicted, value: parseEther('0.5') });
    const msa = await deployMsa(test, salt);
    expect(msa).toBe(getAddress(predicted));
    expect(await test.readContract({ address: msa, abi: msaAbi, functionName: 'smartAccountOwner' })).toBe(owner.address);
    expect(getAddress(await test.readContract({ address: msa, abi: msaAbi, functionName: 'hyvm' }))).toBe(HYVM);

    const usdcBefore = await balance(test, BASE_USDC, DEST);
    const wethBefore = await balance(test, BASE_WETH, DEST);
    const receipt = await sweep(PORT, msa, [BASE_USDC, BASE_WETH]);
    expect(receipt.status).toBe('success');
    expect((await balance(test, BASE_USDC, DEST)) - usdcBefore).toBe(1_234_567n);
    expect((await balance(test, BASE_WETH, DEST)) - wethBefore).toBe(parseEther('0.5'));
    expect(await balance(test, BASE_USDC, msa)).toBe(0n);
    expect(await balance(test, BASE_WETH, msa)).toBe(0n);
    expect(await test.getBalance({ address: msa })).toBe(0n);
  }, 120_000);

  it('skips zero balances without failing', async () => {
    const { test } = clients(PORT);
    const msa = await deployMsa(test, keccak256(owner.address));
    const receipt = await sweep(PORT, msa, [BASE_USDC, BASE_WETH]);
    expect(receipt.status).toBe('success');
  }, 60_000);

  it('reverts everything when one transfer returns false', async () => {
    const { test } = clients(PORT);
    const msa = await deployMsa(test, keccak256(owner.address));
    const bad = getAddress('0x00000000000000000000000000000000000fa15e');
    await test.setCode({ address: bad, bytecode: FALSE_TOKEN_CODE });
    await deal(test, BASE_USDC, msa, 1000n);
    const before = await balance(test, BASE_USDC, DEST);
    await expect(sweep(PORT, msa, [BASE_USDC, bad])).rejects.toThrow();
    expect(await balance(test, BASE_USDC, DEST)).toBe(before);
    expect(await balance(test, BASE_USDC, msa)).toBe(1000n);
  }, 60_000);

  it('refuses a caller that is not the owner', async () => {
    const { test } = clients(PORT);
    const msa = await deployMsa(test, keccak256(owner.address));
    await test.impersonateAccount({ address: OTHER });
    await deal(test, BASE_USDC, msa, 7n);
    const held = await balance(test, BASE_USDC, msa);
    const data = encodeFunctionData({ abi: msaAbi, functionName: 'executeHyVMCall', args: [buildSweepProgram([BASE_USDC], OTHER)] });
    await expect(test.call({ account: OTHER, to: msa, data })).rejects.toThrow();
    const hash = await test.sendTransaction({ account: OTHER, chain: null, to: msa, data, gas: 500_000n });
    expect((await test.waitForTransactionReceipt({ hash })).status).toBe('reverted');
    expect(await balance(test, BASE_USDC, msa)).toBe(held);
  }, 60_000);

  it('sweeps the other named accounts too (savings account, undeployed then created)', async () => {
    const { test } = clients(PORT);
    const salt = massSalts(owner.address).find((s) => s.kind === 'savingsMsa')!.salt;
    const msa = await deployMsa(test, salt);
    await deal(test, BASE_USDC, msa, 42n);
    const before = await balance(test, BASE_USDC, DEST);
    expect((await sweep(PORT, msa, [BASE_USDC])).status).toBe('success');
    expect((await balance(test, BASE_USDC, DEST)) - before).toBe(42n);
  }, 60_000);
});

describe('sweep on an Ethereum fork (USDT: transfer returns no data)', () => {
  const PORT = 18646;
  let anvil: ChildProcess;
  beforeAll(async () => {
    anvil = await startAnvil(process.env.ETH_FORK_RPC ?? 'https://ethereum-rpc.publicnode.com', PORT);
    const { test } = clients(PORT);
    await test.setBalance({ address: owner.address, value: parseEther('10') });
  }, 90_000);
  afterAll(() => anvil?.kill());

  it('sends USDT', async () => {
    const { test } = clients(PORT);
    const msa = await deployMsa(test, keccak256(owner.address));
    await deal(test, ETH_USDT, msa, 5_000_000n);
    const before = await balance(test, ETH_USDT, DEST);
    expect((await sweep(PORT, msa, [ETH_USDT])).status).toBe('success');
    expect((await balance(test, ETH_USDT, DEST)) - before).toBe(5_000_000n);
  }, 120_000);
});

// Accounts created by the first Mass factories (2023-2024) run an older implementation. Uses a real owner that has
// one account from each legacy factory on Arbitrum, impersonated on the fork.
describe('sweep on an Arbitrum fork (accounts from the legacy factories)', () => {
  const PORT = 18647;
  const ARB_USDC: Address = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
  const REAL_OWNER: Address = '0x8B09AB0612d4E1D44Cf0C1641b5d0be43a3aec9F';
  const EARLY_MSA: Address = '0x20eE22f2d71a905b1d18Eb929CD8e448392E5888'; // non-derivable salt, factory 0x509B…
  let anvil: ChildProcess;
  beforeAll(async () => {
    anvil = await startAnvil(process.env.ARB_FORK_RPC ?? 'https://arb1.arbitrum.io/rpc', PORT);
    const { test } = clients(PORT);
    await test.impersonateAccount({ address: REAL_OWNER });
    await test.setBalance({ address: REAL_OWNER, value: parseEther('1') });
    WHALES[ARB_USDC] = '0x724dc807b04555b71ed48a6896b6F41593b8C637'; // Aave v3 aArbUSDCn
  }, 90_000);
  afterAll(() => anvil?.kill());

  async function legacyAccounts(test: ReturnType<typeof clients>['test']): Promise<Address[]> {
    const out: Address[] = [EARLY_MSA];
    for (const factory of LEGACY_MSA_FACTORIES) {
      for (const { salt } of massSalts(REAL_OWNER)) {
        const a = await test.readContract({
          address: factory,
          abi: factoryAbi,
          functionName: 'computePredictedAddressSmartAccount',
          args: [salt, REAL_OWNER],
        });
        const code = await test.getCode({ address: a });
        if (code && code !== '0x' && !out.includes(a)) out.push(a);
      }
    }
    return out;
  }

  it('sends USDC and wrapped ETH from every legacy account', async () => {
    const { test } = clients(PORT);
    const accounts = await legacyAccounts(test);
    expect(accounts.length).toBeGreaterThanOrEqual(2);
    const weth = '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' as Address;
    for (const msa of accounts) {
      expect(getAddress(await test.readContract({ address: msa, abi: msaAbi, functionName: 'smartAccountOwner' }))).toBe(REAL_OWNER);
      // The check the app runs before signing (verifyBeforeSweep) accepts the account's HyVM.
      const hyvm = getAddress(await test.readContract({ address: msa, abi: msaAbi, functionName: 'hyvm' }));
      expect(KNOWN_HYVMS.map((h) => getAddress(h))).toContain(hyvm);
      // The app simulates before sending: the eth_call must succeed too.
      await test.call({ account: REAL_OWNER, to: msa, data: sweepCalldata([ARB_USDC, weth], DEST) });
      await deal(test, ARB_USDC, msa, 1_234_567n);
      await test.setBalance({ address: msa, value: 1000n });
      const [usdcBefore, wethBefore, ethBefore] = [
        await balance(test, ARB_USDC, DEST),
        await balance(test, weth, DEST),
        await test.getBalance({ address: DEST }),
      ];
      const held = await balance(test, ARB_USDC, msa);
      const hash = await test.sendTransaction({
        account: REAL_OWNER,
        chain: null,
        to: msa,
        data: sweepCalldata([ARB_USDC, weth], DEST), // the calldata the app sends
      });
      const receipt = await test.waitForTransactionReceipt({ hash });
      expect(receipt.status, `sweep of ${msa}`).toBe('success');
      expect((await balance(test, ARB_USDC, DEST)) - usdcBefore).toBe(held);
      expect(await balance(test, ARB_USDC, msa)).toBe(0n);
      // Current implementation wraps the native coin and sends WETH; legacy ones leave it native and the program sends it.
      const received = (await balance(test, weth, DEST)) - wethBefore + (await test.getBalance({ address: DEST })) - ethBefore;
      expect(received).toBeGreaterThanOrEqual(1000n);
      expect(await test.getBalance({ address: msa })).toBe(0n);
    }
  }, 180_000);
});
