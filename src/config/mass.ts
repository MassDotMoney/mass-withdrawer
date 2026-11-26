import type { Address, Hex } from 'viem';

// Public identifiers of Mass's on-chain contracts and services. None of them is a secret. The contracts have the same
// address on every supported chain.

/** Mass Smart Account factory (proxy), production since April 2024. */
export const MSA_FACTORY: Address = '0xAd34595D990fc06f02424278ee7e707564DFBCED';

/** Earlier production factories (2023-2024), same account design, each with its own resolvers. */
/** keccak256 of the proxy init code deployed by MSA_FACTORY (CREATE2 salt = keccak256(abi.encode(salt, owner))). */
export const MSA_INIT_CODE_HASH = '0x1e69092221ff6a7534c74969be6d9b599c4c8054556ed9cf23f920ec9cb8767e' as const;
export const LEGACY_MSA_FACTORIES: Address[] = ['0x4F5dE2811f207922f012a1Ba9f71918b66A2226C', '0x509B15d02029b5eafE3aE3bB6Ee20658875f1dc1'];

/** HyVM (Mass fork): the EVM interpreter an MSA delegatecalls to run a program. */
export const HYVM: Address = '0x27D2d4B8A8829D0FDe95F8FdD937061aFE94924e';
/** HyVMs that accounts actually use: the current one, and the one of accounts from the first factory (0x509B…). */
export const KNOWN_HYVMS: Address[] = [HYVM, '0x97B2ac45F4d586F21E078B0a0c98d224c1836905'];

/** topic0 of `MassSmartAccountCreated(address indexed massSmartAccount, address indexed smartAccountOwner)`. */
export const MSA_CREATED_TOPIC: Hex = '0x1aca809680c5a965088f4f11c609067d23c3d1e56df1fddcf78c38a22944dedb';

export const factoryAbi = [
  {
    type: 'function',
    name: 'computePredictedAddressSmartAccount',
    stateMutability: 'view',
    inputs: [
      { name: 'salt', type: 'bytes32' },
      { name: 'smartAccountOwner', type: 'address' },
    ],
    outputs: [{ type: 'address' }],
  },
  {
    type: 'function',
    name: 'create',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'salt', type: 'bytes32' },
      { name: 'smartAccountOwner', type: 'address' },
    ],
    outputs: [{ type: 'address' }],
  },
] as const;

export const msaAbi = [
  {
    type: 'function',
    name: 'executeHyVMCall',
    stateMutability: 'payable',
    inputs: [{ name: 'bytecode', type: 'bytes' }],
    outputs: [{ type: 'bytes' }],
  },
  { type: 'function', name: 'smartAccountOwner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'hyvm', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'VERSION', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
] as const;

/** Mass's Privy application (public app id, as shipped in the Mass apps). */
export const PRIVY_APP_ID = 'clx4gd3s80021np0fd95ctgox';

/** Mass's own key export page (works as long as Mass maintains it). */
export const MASS_PRIVY_EXPORT_URL = 'https://privy.mass.money';

/** Source code of this site. */
export const REPO_URL = 'https://github.com/MassDotMoney/mass-withdrawer';
