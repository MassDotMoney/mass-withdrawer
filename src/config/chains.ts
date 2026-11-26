import arbitrumIcon from '@/assets/chains/arbitrum.svg';
import avalancheIcon from '@/assets/chains/avalanche.svg';
import baseIcon from '@/assets/chains/base.svg';
import bnbIcon from '@/assets/chains/bnbchain.svg';
import ethereumIcon from '@/assets/chains/ethereum.svg';
import inkIcon from '@/assets/chains/ink.svg';
import optimismIcon from '@/assets/chains/optimism.svg';
import polygonIcon from '@/assets/chains/polygon.svg';

// EVM chains where Mass deploys Mass Smart Accounts. RPC lists: public endpoints that answer browser (CORS) requests
// without an API key, checked on 2026-11-26. The first one that answers is used; a user can put their own in front.
export interface ChainConfig {
  id: number;
  name: string;
  icon: string;
  nativeSymbol: string;
  /** Wrapped native token (WETH, WPOL, WBNB, WAVAX). */
  wrappedNative: `0x${string}`;
  rpcUrls: string[];
  explorer: string;
  /** DefiLlama chain key (prices). */
  llama: string;
  /** Blockscout-compatible explorer API, when the chain has one reachable from a browser. */
  blockscoutApi?: string;
}

export const CHAINS: ChainConfig[] = [
  {
    id: 8453,
    name: 'Base',
    icon: baseIcon,
    nativeSymbol: 'ETH',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    rpcUrls: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com', 'https://base.drpc.org', 'https://1rpc.io/base'],
    explorer: 'https://basescan.org',
    llama: 'base',
    blockscoutApi: 'https://base.blockscout.com/api/v2',
  },
  {
    id: 42161,
    name: 'Arbitrum',
    icon: arbitrumIcon,
    nativeSymbol: 'ETH',
    wrappedNative: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
    rpcUrls: [
      'https://arb1.arbitrum.io/rpc',
      'https://arbitrum-one-rpc.publicnode.com',
      'https://arbitrum.drpc.org',
      'https://1rpc.io/arb',
    ],
    explorer: 'https://arbiscan.io',
    llama: 'arbitrum',
    blockscoutApi: 'https://arbitrum.blockscout.com/api/v2',
  },
  {
    id: 1,
    name: 'Ethereum',
    icon: ethereumIcon,
    nativeSymbol: 'ETH',
    wrappedNative: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    rpcUrls: ['https://ethereum-rpc.publicnode.com', 'https://rpc.mevblocker.io', 'https://eth.drpc.org', 'https://1rpc.io/eth'],
    explorer: 'https://etherscan.io',
    llama: 'ethereum',
    blockscoutApi: 'https://eth.blockscout.com/api/v2',
  },
  {
    id: 10,
    name: 'Optimism',
    icon: optimismIcon,
    nativeSymbol: 'ETH',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    rpcUrls: ['https://mainnet.optimism.io', 'https://optimism-rpc.publicnode.com', 'https://optimism.drpc.org', 'https://1rpc.io/op'],
    explorer: 'https://optimistic.etherscan.io',
    llama: 'optimism',
    blockscoutApi: 'https://explorer.optimism.io/api/v2',
  },
  {
    id: 137,
    name: 'Polygon',
    icon: polygonIcon,
    nativeSymbol: 'POL',
    wrappedNative: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
    rpcUrls: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org', 'https://1rpc.io/matic'],
    explorer: 'https://polygonscan.com',
    llama: 'polygon',
    blockscoutApi: 'https://polygon.blockscout.com/api/v2',
  },
  {
    id: 56,
    name: 'BNB Chain',
    icon: bnbIcon,
    nativeSymbol: 'BNB',
    wrappedNative: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    rpcUrls: ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com', 'https://1rpc.io/bnb'],
    explorer: 'https://bscscan.com',
    llama: 'bsc',
  },
  {
    id: 43114,
    name: 'Avalanche',
    icon: avalancheIcon,
    nativeSymbol: 'AVAX',
    wrappedNative: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
    rpcUrls: [
      'https://api.avax.network/ext/bc/C/rpc',
      'https://avalanche-c-chain-rpc.publicnode.com',
      'https://avalanche.drpc.org',
      'https://1rpc.io/avax/c',
    ],
    explorer: 'https://snowtrace.io',
    llama: 'avax',
  },
  {
    id: 57073,
    name: 'Ink',
    icon: inkIcon,
    nativeSymbol: 'ETH',
    wrappedNative: '0x4200000000000000000000000000000000000006',
    rpcUrls: ['https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com', 'https://ink.drpc.org'],
    explorer: 'https://explorer.inkonchain.com',
    llama: 'ink',
    blockscoutApi: 'https://explorer.inkonchain.com/api/v2',
  },
];

export const chainById = (id: number): ChainConfig => {
  const c = CHAINS.find((x) => x.id === id);
  if (!c) throw new Error(`Unsupported chain ${id}`);
  return c;
};

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;
