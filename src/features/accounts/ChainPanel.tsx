import { useState } from 'react';

import { LoaderCircle, Plus, RefreshCw, Search, Square } from 'lucide-react';
import { toast } from 'sonner';
import { isAddress, type Address } from 'viem';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { chainById } from '@/config/chains';
import { WIREX_CHAIN_ID } from '@/config/wirex';
import { addManualToken, discoverChain, isJunk, startScan, stopScan, type AccountState, type ChainState } from '@/lib/discovery';
import { errorMessage, formatAmount } from '@/lib/format';
import { switchChain } from '@/lib/wallet';
import { loadWirexCard, useWirexCard, wirexCardVisible } from '@/lib/wirexStore';
import { AccountCard, Badge } from '@/features/accounts/AccountCard';
import { WirexAccountCard } from '@/features/accounts/WirexAccountCard';
import type { Connection } from '@/features/wallet/ConnectWallet';

export function ChainPanel({
  state,
  connection,
  destination,
  hideJunk,
}: {
  state: ChainState;
  connection: Connection;
  destination?: Address;
  hideJunk: boolean;
}) {
  const [switching, setSwitching] = useState(false);
  const readThroughWallet = async () => {
    setSwitching(true);
    try {
      // With the wallet on this chain, the RPC client's last fallback (the wallet itself) answers.
      await switchChain(connection.provider, chainById(state.chainId));
      await discoverChain(state.chainId, connection.address);
    } catch (e) {
      toast.error('Could not switch the wallet', { description: errorMessage(e) });
    } finally {
      setSwitching(false);
    }
  };
  // Accounts listed only because they hold tokens disappear when all of those are dust or spam.
  const accounts = hideJunk ? state.accounts.filter((a) => !onlyJunk(a)) : state.accounts;
  const chain = chainById(state.chainId);
  // The Mass Card account (Wirex) lives on Base, next to the Mass accounts of Base.
  const wirex = useWirexCard();
  const showCard = state.chainId === WIREX_CHAIN_ID && (wirexCardVisible(wirex) || !!wirex.card?.deployed);
  const [tokenInput, setTokenInput] = useState('');
  const [showTools, setShowTools] = useState(false);
  const scan = state.scan;
  const scanDone = scan && scan.cursor > scan.to;
  const pct = scan ? Number(((scan.cursor - scan.from) * 1000n) / (scan.to - scan.from + 1n)) / 10 : 0;

  const addToken = async () => {
    if (!isAddress(tokenInput.trim())) return;
    addManualToken(state.chainId, tokenInput.trim() as Address);
    setTokenInput('');
    await discoverChain(state.chainId, connection.address);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <img src={chain.icon} alt="" className="size-6 rounded-full" />
          <h3 className="font-title text-label-lg uppercase">{chain.name}</h3>
          {state.status === 'loading' && <LoaderCircle className="size-4 animate-spin text-font-variant" />}
          {state.status === 'error' && <Badge tone="danger">Not checked</Badge>}
          {scanDone && <Badge tone="success">History scanned</Badge>}
          {state.ownerNative !== undefined && (
            <span className="text-label-sm text-font-variant">
              Gas in your wallet: {formatAmount(state.ownerNative, 18)} {chain.nativeSymbol}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowTools((v) => !v)}
            className="flex items-center gap-1 rounded-full px-2.5 py-1 text-label-sm text-font-variant hover:bg-surface-muted hover:text-font"
          >
            <Search className="size-3.5" /> Find more tokens
          </button>
          <button
            type="button"
            onClick={() => {
              void discoverChain(state.chainId, connection.address);
              if (state.chainId === WIREX_CHAIN_ID) void loadWirexCard(connection.address);
            }}
            disabled={state.status === 'loading'}
            className="flex items-center gap-1 rounded-full px-2.5 py-1 text-label-sm text-font-variant hover:bg-surface-muted hover:text-font disabled:opacity-50"
          >
            <RefreshCw className="size-3.5" /> Refresh
          </button>
        </div>
      </div>

      {state.status === 'error' && (
        <div className="flex flex-col gap-3 rounded-button border-2 border-border bg-surface-danger p-3 text-body-md text-danger">
          <p>
            {chain.name} could not be checked: {state.error}. Funds there are unknown, not zero. The public endpoints of this network may be
            down: read it through your wallet's own connection (your wallet switches to {chain.name}), or set another RPC in the settings at
            the bottom of the page.
          </p>
          <div>
            <Button variant="surface" size="sm" disabled={switching} onClick={readThroughWallet}>
              {switching ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Read through my wallet
            </Button>
          </div>
        </div>
      )}
      {state.warnings.map((w) => (
        <p key={w} className="text-body-sm text-warning">
          {w}
        </p>
      ))}

      {showTools && (
        <div className="flex flex-col gap-3 rounded-card border-2 border-dashed border-border p-4">
          <div className="flex flex-col gap-1">
            <span className="text-label-md">Scan the full transfer history</span>
            <span className="text-body-sm text-font-variant">
              Reads every token transfer ever received by your accounts on {chain.name}, block by block, through public RPCs. Public
              endpoints only accept small block ranges, so this can take many minutes; it can be stopped and resumed. A private RPC
              (settings at the bottom) is much faster.
            </span>
          </div>
          {scan && (
            <div className="flex flex-col gap-1">
              <div className="h-2 overflow-hidden rounded-full bg-surface-variant">
                <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.min(100, pct)}%` }} />
              </div>
              <span className="text-body-sm text-font-variant tabular">
                {pct.toFixed(1)}% · block {scan.cursor.toString()} / {scan.to.toString()} · {scan.tokens.size} token contract(s) found ·{' '}
                {scan.requests} requests
                {scan.lastError ? ` · last error: ${scan.lastError}` : ''}
              </span>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {scan?.running ? (
              <Button variant="surface" size="sm" onClick={() => stopScan(state.chainId)}>
                <Square /> Stop
              </Button>
            ) : (
              <Button variant="surface" size="sm" onClick={() => startScan(state.chainId)} disabled={!!scanDone}>
                <Search /> {scan && !scanDone ? 'Resume scan' : 'Scan history'}
              </Button>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-label-md">Add a token by contract address</span>
            <div className="flex gap-2">
              <Input
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="0x… token contract"
                className="h-10 font-mono text-body-md"
              />
              <Button variant="surface" size="sm" onClick={addToken} disabled={!isAddress(tokenInput.trim())}>
                <Plus /> Add
              </Button>
            </div>
          </div>
        </div>
      )}

      {state.status === 'done' && accounts.length === 0 && !wirexCardVisible(wirex) && (
        <p className="rounded-card border-2 border-border px-4 py-5 text-body-md text-font-variant">
          No Mass account with funds on {chain.name}.
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {showCard && <WirexAccountCard connection={connection} destination={destination} />}
        {accounts.map((a) => (
          <AccountCard
            key={`${a.factory}-${a.address}`}
            account={a}
            connection={connection}
            destination={destination}
            ownerNative={state.ownerNative}
            hideJunk={hideJunk}
          />
        ))}
      </div>
    </div>
  );
}

/** True for an account shown only for its tokens, all of them dust or spam (no native coin, not a main account). */
function onlyJunk(a: AccountState): boolean {
  if (a.native > 0n || a.kind === 'custom' || (a.deployed && a.kind !== 'legacy')) return false;
  return a.tokens.every((t) => isJunk(t, a));
}
