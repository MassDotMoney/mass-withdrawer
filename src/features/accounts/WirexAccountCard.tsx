import { useState } from 'react';

import { Check, Copy, ExternalLink, LoaderCircle, Send } from 'lucide-react';
import { toast } from 'sonner';
import { formatUnits, type Address, type Hash } from 'viem';

import { TokenLogo } from '@/components/TokenLogo';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { chainById } from '@/config/chains';
import { WIREX_CHAIN_ID, WIREX_TOKENS } from '@/config/wirex';
import { Badge } from '@/features/accounts/AccountCard';
import type { Connection } from '@/features/wallet/ConnectWallet';
import { errorMessage, formatAmount, shortAddress } from '@/lib/format';
import { cardControlledBy } from '@/lib/wirex';
import { loadWirexCard, useWirexCard } from '@/lib/wirexStore';
import { withdrawCard, type WirexProgress } from '@/lib/wirexSend';

// The Mass Card account (Wirex, on Base), shown among the accounts of Base. Its balance is withdrawn with Wirex's
// on-chain two-step flow (request, then withdrawal after the policy's delay), no Wirex or Mass server involved.

function progressText(p: WirexProgress): string {
  switch (p.step) {
    case 'checking':
      return 'Checking the withdrawal…';
    case 'sign-request':
      return 'Step 1 of 2: sign the withdrawal request in your wallet.';
    case 'send-request':
      return p.hash
        ? 'Step 1 of 2: request sent, waiting for confirmation…'
        : 'Step 1 of 2: confirm the request transaction in your wallet.';
    case 'delay':
      return `Waiting for Wirex's security delay (${p.seconds} s)…`;
    case 'sign-withdrawal':
      return `Step 2 of 2: sign the withdrawal in your wallet${p.count > 1 ? ` (${p.index + 1} of ${p.count})` : ''}.`;
    case 'send-withdrawal':
      return p.hash
        ? 'Step 2 of 2: withdrawal sent, waiting for confirmation…'
        : 'Step 2 of 2: confirm the withdrawal transaction in your wallet.';
    case 'done':
      return 'Card balance sent.';
  }
}

const baseSymbol = (base?: Address) => WIREX_TOKENS.find((t) => t.address === base)?.symbol ?? 'base token';

export function WirexAccountCard({ connection, destination }: { connection: Connection; destination?: Address }) {
  const s = useWirexCard();
  const chain = chainById(WIREX_CHAIN_ID);
  const [review, setReview] = useState(false);
  const [progress, setProgress] = useState<WirexProgress>();
  const [failure, setFailure] = useState<string>();
  const [hash, setHash] = useState<Hash>();
  const [copied, setCopied] = useState(false);

  const card = s.card;
  const busy = !!progress && progress.step !== 'done';
  const controlled = card ? cardControlledBy(card, connection.address) : false;
  const hasFunds = !!card && card.balances.length > 0;

  const copy = async () => {
    if (!card) return;
    try {
      await navigator.clipboard.writeText(card.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard blocked */
    }
  };

  const run = async () => {
    if (!card || !destination) return;
    setReview(false);
    setFailure(undefined);
    try {
      const h = await withdrawCard(connection.provider, card, destination, (p) => {
        setProgress(p);
        if ('hash' in p && p.hash) setHash(p.hash);
      });
      setHash(h);
      toast.success('Card balance sent.');
      await loadWirexCard(connection.address);
    } catch (e) {
      setProgress(undefined);
      setFailure(errorMessage(e));
    }
  };

  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b-2 border-border p-4">
        <img src={chain.icon} alt="" className="size-9 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-title text-label-lg uppercase text-saving">Card</span>
            <span className="text-label-sm text-font-variant">on {chain.name}</span>
            <Badge tone="info">Wirex</Badge>
          </div>
          {card && (
            <div className="flex items-center gap-1.5 font-mono text-body-sm text-font-variant">
              {shortAddress(card.address, 6)}
              <button type="button" onClick={copy} aria-label="Copy address" className="hover:text-font">
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              </button>
              <a
                href={`${chain.explorer}/address/${card.address}`}
                target="_blank"
                rel="noreferrer"
                aria-label="Open in explorer"
                className="hover:text-font"
              >
                <ExternalLink className="size-3.5" />
              </a>
            </div>
          )}
        </div>
        <div className="text-right text-label-sm text-font-variant">Mass Card balance, held by Wirex</div>
      </div>

      <ul className="flex flex-col">
        {s.status === 'error' && (
          <li className="px-4 py-5 text-body-md text-danger">
            Could not read the card account ({s.error}). Funds there are unknown, not zero.
          </li>
        )}
        {s.status === 'loading' && !card && <li className="px-4 py-5 text-body-md text-font-variant">Reading the card account…</li>}
        {card && !hasFunds && <li className="px-4 py-5 text-body-md text-font-variant">The card account is empty.</li>}
        {card?.balances.map((b) => (
          <li key={b.token.address} className="flex items-center gap-3 px-4 py-3">
            <TokenLogo chainId={WIREX_CHAIN_ID} address={b.token.base ?? b.token.address} symbol={b.token.symbol} />
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-label-lg">{b.token.symbol}</span>
              <a
                href={`${chain.explorer}/token/${b.token.address}`}
                target="_blank"
                rel="noreferrer"
                className="truncate text-body-sm text-font-variant hover:text-font"
              >
                {b.token.base ? `Card balance, sent as ${baseSymbol(b.token.base)} (1:1)` : 'Sent as is'}
              </a>
            </div>
            <span className="font-title tabular" title={formatUnits(b.amount, b.token.decimals)}>
              {formatAmount(b.amount, b.token.decimals)}
            </span>
          </li>
        ))}
      </ul>

      {(hasFunds || progress || failure || hash) && (
        <div className="flex flex-col gap-3 border-t-2 border-border bg-surface1 p-4">
          {progress && <p className="text-body-sm text-font">{progressText(progress)}</p>}
          {failure && <p className="text-body-sm text-danger">{failure}</p>}
          {hash && (
            <a
              href={`${chain.explorer}/tx/${hash}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-body-sm underline"
            >
              {shortAddress(hash, 6)} <ExternalLink className="size-3" />
            </a>
          )}
          {hasFunds && !controlled && (
            <p className="text-body-sm text-warning">
              {card!.deployed
                ? 'This account is not set up as a Mass Card account signed by this wallet. This page cannot move its funds; contact Wirex support.'
                : 'This account received funds but was never set up. This page cannot move its funds; contact Wirex support.'}
            </p>
          )}
          {hasFunds && controlled && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-body-sm text-font-variant">
                {destination ? (
                  <>
                    To <span className="font-mono text-font">{shortAddress(destination, 6)}</span> on {chain.name}
                  </>
                ) : (
                  'Enter a destination address above.'
                )}
              </span>
              <Button size="md" disabled={!destination || busy} onClick={() => setReview(true)}>
                {busy ? <LoaderCircle className="animate-spin" /> : <Send />} Withdraw card balance
              </Button>
            </div>
          )}
        </div>
      )}

      <Dialog
        open={review}
        onOpenChange={setReview}
        title="Withdraw the card balance"
        description={`Two transactions on ${chain.name}, signed by ${shortAddress(connection.address)} and paid in ${chain.nativeSymbol}. Your wallet also asks you to sign one message per step.`}
      >
        {card && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2 rounded-button border-2 border-border bg-surface1 p-3 text-body-md">
              <Row k="From" v={<span className="font-mono">{shortAddress(card.address, 6)}</span>} />
              <Row k="To" v={<span className="break-all font-mono text-accent">{destination}</span>} />
              <Row k="Network" v={chain.name} />
              <div className="mt-1 flex flex-col gap-1 border-t-2 border-border pt-2">
                {card.balances.map((b) => (
                  <Row
                    key={b.token.address}
                    k={b.token.symbol}
                    v={
                      <span className="tabular">
                        {formatAmount(b.amount, b.token.decimals)}
                        {b.token.base ? ` → ${baseSymbol(b.token.base)}` : ''}
                      </span>
                    }
                  />
                ))}
              </div>
            </div>
            <ol className="list-decimal pl-5 text-body-sm text-font-variant">
              <li>Request: the card account registers the withdrawal with Wirex's delay policy.</li>
              <li>Withdrawal, after the delay (a few seconds): the account converts WUSD/WEUR and sends the tokens to the destination.</li>
            </ol>
            <p className="text-body-sm text-font-variant">
              Less than 0.000001 of WUSD or WEUR may stay in the account: USDC and EURC have 6 decimals. Check that the destination accepts
              these tokens on {chain.name}.
            </p>
            <Button size="lg" onClick={run}>
              Confirm in wallet
            </Button>
          </div>
        )}
      </Dialog>
    </Card>
  );
}

function Row({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-font-variant">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}
