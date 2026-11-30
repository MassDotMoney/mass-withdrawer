import { encodeFunctionData, erc20Abi, getAddress, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';

import { syntheticAbi } from '../src/config/wirex';
import { customNonceKey, encodeKernelCalls, kernelNonceKey, requestHash, wirexAccountAddress } from '../src/lib/wirex';

// Reference vectors read on Base mainnet (2026-11-30).

describe('Wirex card account derivation', () => {
  it('matches accounts registered under the Mass partner id', () => {
    // UserAccountCreated events of the Wirex Accounts contract (0x51ca…9DB7), parentEntity 0x…2000000000000007.
    expect(wirexAccountAddress(getAddress('0x58fb8484e35122cbc3c38f2266594be800ffb931'))).toBe(
      getAddress('0xb0abe643c782200f8dc0c44e759bd937551efa12'),
    );
    expect(wirexAccountAddress(getAddress('0xbe9a3ba8a58be964c778d611d75404e35debf153'))).toBe(
      getAddress('0x8ee8de74f2af9fcd07291d4d3bd4a01539aeb43e'),
    );
  });
});

describe('Wirex withdrawal request', () => {
  // ErcWithdrawalRequested in tx 0x89d5c1997518740f38485d373d937d09fc246f552fa91deb9b9aab46137534e9, made by the
  // Wirex SDK: unwrap 78.04 WUSD and send 78.04 USDC. Root validator permission id 0xf743d562 (read from the account).
  const account = getAddress('0xe72b699fa136317CEA3aa41e7D0704AFC2a5Ad22');
  const recipient = getAddress('0x7214fc8faba8ecf87dc438e62e971a27458bb5b5');
  const callData = encodeKernelCalls([
    {
      to: '0xb4bB2032A73A53C0Aa7Dc9ee2d9658a978fA7bC2',
      data: encodeFunctionData({ abi: syntheticAbi, functionName: 'withdraw', args: [78_040_000_000_000_000_000n] }),
    },
    {
      to: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [recipient, 78_040_000n] }),
    },
  ]);

  it('encodes the same call data as the Wirex SDK', () => {
    expect(callData.length).toBe(1290);
    expect(callData.slice(0, 10)).toBe('0xe9ae5c53');
  });

  it('derives the nonce the policy stored', () => {
    const nonce = kernelNonceKey('0xf743d562', customNonceKey(callData)) << 64n;
    expect(requestHash(account, callData, nonce)).toBe('0x7b3a67b8ab29f20c788468defcea658d46ca6a15893d35ec8074993d6accbeac' as Hex);
  });
});
