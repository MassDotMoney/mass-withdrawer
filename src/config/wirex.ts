import type { Address, Hex } from 'viem';

// Public identifiers of the Mass Card (Wirex) on Base. The card balance sits in a ZeroDev Kernel v3.1 smart account
// owned by the user's wallet; Wirex's ExecutionDelayPolicy is its root validator. See README, "Mass Card".

export const WIREX_CHAIN_ID = 8453;

/** Mass's partner id at Wirex (`parentEntity` in the Accounts contract). */
export const MASS_WIREX_PARTNER_ID: Hex = '0x00000000000000002000000000000007';

/** Wirex ContractRegistry on Base: every other Wirex contract is resolved from it with `contractByName`. */
export const WIREX_CONTRACT_REGISTRY: Address = '0xAFa697ebC7919998AF5CdE325Fbe990dC926aae4';

/** ERC-4337 EntryPoint v0.7 (same address on every chain). */
export const ENTRY_POINT_V07: Address = '0x0000000071727De22E5E9d8BAf0edAc6f37da032';

/** ZeroDev Kernel v3.1: factory, init code hash of its accounts, and the ECDSA validator used at creation. */
export const KERNEL_V31_FACTORY: Address = '0xaac5D4240AF87249B3f71BC8E4A2cae074A3E419';
export const KERNEL_V31_INIT_CODE_HASH: Hex = '0x85d96aa1c9a65886d094915d76ccae85f14027a02c1647dde659f869460f03e6';
export const KERNEL_ECDSA_VALIDATOR: Address = '0x845ADb2C711129d4f3966735eD98a9F09fC4cE57';

export interface WirexToken {
  symbol: string;
  address: Address;
  decimals: number;
  /** Unified (synthetic) token: unwrapped into `base` before it leaves the account. */
  base?: Address;
}

/** Tokens a card account holds: WUSD and WEUR (unified balance), and their base tokens when a deposit was not wrapped. */
export const WIREX_TOKENS: WirexToken[] = [
  {
    symbol: 'WUSD',
    address: '0xb4bB2032A73A53C0Aa7Dc9ee2d9658a978fA7bC2',
    decimals: 18,
    base: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  },
  {
    symbol: 'WEUR',
    address: '0x379e120C1921bFD8f5E0A1a3C699e7e800b66606',
    decimals: 18,
    base: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
  },
  { symbol: 'USDC', address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
  { symbol: 'EURC', address: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42', decimals: 6 },
  { symbol: 'USDT', address: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', decimals: 6 },
];

export const kernelAbi = [
  {
    type: 'function',
    name: 'initialize',
    stateMutability: 'nonpayable',
    inputs: [
      { name: '_rootValidator', type: 'bytes21' },
      { name: 'hook', type: 'address' },
      { name: 'validatorData', type: 'bytes' },
      { name: 'hookData', type: 'bytes' },
      { name: 'initConfig', type: 'bytes[]' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'execute',
    stateMutability: 'payable',
    inputs: [
      { name: 'execMode', type: 'bytes32' },
      { name: 'executionCalldata', type: 'bytes' },
    ],
    outputs: [],
  },
  { type: 'function', name: 'rootValidator', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes21' }] },
  {
    type: 'function',
    name: 'permissionConfig',
    stateMutability: 'view',
    inputs: [{ name: 'pId', type: 'bytes4' }],
    outputs: [
      {
        type: 'tuple',
        components: [
          { name: 'permissionFlag', type: 'bytes2' },
          { name: 'signer', type: 'address' },
          { name: 'policyData', type: 'bytes22[]' },
        ],
      },
    ],
  },
] as const;

export const ecdsaSignerAbi = [
  {
    type: 'function',
    name: 'signer',
    stateMutability: 'view',
    inputs: [
      { name: 'id', type: 'bytes32' },
      { name: 'wallet', type: 'address' },
    ],
    outputs: [{ type: 'address' }],
  },
] as const;

export const executionDelayPolicyAbi = [
  {
    type: 'function',
    name: 'request',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'wallet', type: 'address' },
      { name: 'nonce', type: 'uint256' },
      { name: 'callData', type: 'bytes' },
    ],
    outputs: [{ type: 'uint48' }],
  },
  {
    type: 'function',
    name: 'operationsPerAccount',
    stateMutability: 'view',
    inputs: [{ name: 'callDataAndNonceHash', type: 'bytes32' }],
    outputs: [
      { name: 'opType', type: 'uint8' },
      { name: 'status', type: 'uint8' },
      { name: 'validAfter', type: 'uint48' },
      { name: 'validUntil', type: 'uint48' },
    ],
  },
  { type: 'function', name: 'usedIds', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
] as const;

export const contractRegistryAbi = [
  {
    type: 'function',
    name: 'contractByName',
    stateMutability: 'view',
    inputs: [{ name: 'name', type: 'string' }],
    outputs: [{ type: 'address' }],
  },
] as const;

export const tokensRegistryAbi = [
  {
    type: 'function',
    name: 'isSupportedByAddress',
    stateMutability: 'view',
    inputs: [{ type: 'address' }],
    outputs: [{ type: 'bool' }],
  },
] as const;

export const syntheticAbi = [
  { type: 'function', name: 'withdraw', stateMutability: 'nonpayable', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'DECIMALS_CONVERSION', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
] as const;
