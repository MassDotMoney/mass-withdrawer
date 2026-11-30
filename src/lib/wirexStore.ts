import { useSyncExternalStore } from 'react';

import type { Address } from 'viem';

import { WIREX_CHAIN_ID } from '@/config/wirex';
import { errorMessage } from '@/lib/format';
import { clientFor } from '@/lib/rpc';
import { readWirexCard, type WirexCard } from '@/lib/wirex';

// Mass Card account of the connected wallet, read once and shared by the page (Base panel visibility) and its card.

export type CardState = { owner?: Address; card?: WirexCard; status: 'idle' | 'loading' | 'done' | 'error'; error?: string };
let state: CardState = { status: 'idle' };
const listeners = new Set<() => void>();
const set = (s: CardState) => {
  state = s;
  listeners.forEach((l) => l());
};

export async function loadWirexCard(owner: Address | undefined) {
  if (!owner) return set({ status: 'idle' });
  set({ owner, card: state.owner === owner ? state.card : undefined, status: 'loading' });
  try {
    const card = await readWirexCard(await clientFor(WIREX_CHAIN_ID), owner);
    if (state.owner === owner) set({ owner, card, status: 'done' });
  } catch (e) {
    if (state.owner === owner) set({ owner, status: 'error', error: errorMessage(e) });
  }
}

export function useWirexCard(): CardState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** True when the card account holds something to show (or could not be read: unknown, not zero). */
export function wirexCardVisible(s: CardState): boolean {
  return s.status === 'error' || (!!s.card && s.card.balances.length > 0);
}
