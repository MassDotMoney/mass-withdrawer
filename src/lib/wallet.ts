import { useSyncExternalStore } from 'react';

import { getAddress, numberToHex, type Address, type EIP1193Provider } from 'viem';

// Browser wallet discovery through EIP-6963 (every extension announces itself), with the legacy `window.ethereum`
// as fallback. No WalletConnect: it depends on a hosted relay with a project id.

export interface WalletInfo {
  uuid: string;
  name: string;
  icon?: string;
  rdns?: string;
  provider: EIP1193Provider;
}

interface AnnounceEvent extends Event {
  detail: { info: { uuid: string; name: string; icon: string; rdns: string }; provider: EIP1193Provider };
}

let wallets: WalletInfo[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', (e) => {
    const { info, provider } = (e as AnnounceEvent).detail;
    if (wallets.some((w) => w.uuid === info.uuid)) return;
    wallets = [...wallets, { ...info, provider }];
    emit();
  });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  // Legacy injected provider, only when no EIP-6963 wallet announced itself.
  setTimeout(() => {
    const injected = (window as { ethereum?: EIP1193Provider }).ethereum;
    if (wallets.length === 0 && injected) {
      wallets = [{ uuid: 'injected', name: 'Browser wallet', provider: injected }];
      emit();
    }
  }, 600);
}

export function useWallets(): WalletInfo[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => wallets,
  );
}

export async function requestAccounts(provider: EIP1193Provider): Promise<Address[]> {
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  return accounts.map((a) => getAddress(a));
}

export async function currentChainId(provider: EIP1193Provider): Promise<number> {
  return Number(await provider.request({ method: 'eth_chainId' }));
}

/** Switches the wallet to `chainId`, adding the network first if the wallet does not know it. */
export async function switchChain(
  provider: EIP1193Provider,
  chain: { id: number; name: string; rpcUrls: string[]; nativeSymbol: string; explorer: string },
): Promise<void> {
  const chainId = numberToHex(chain.id);
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] });
  } catch (err) {
    const code = (err as { code?: number }).code ?? (err as { data?: { originalError?: { code?: number } } }).data?.originalError?.code;
    if (code !== 4902) throw err;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId,
          chainName: chain.name,
          nativeCurrency: { name: chain.nativeSymbol, symbol: chain.nativeSymbol, decimals: 18 },
          rpcUrls: chain.rpcUrls,
          blockExplorerUrls: [chain.explorer],
        },
      ],
    });
  }
  const now = await currentChainId(provider);
  if (now !== chain.id) throw new Error(`Wallet is still on chain ${now}, expected ${chain.id}.`);
}
