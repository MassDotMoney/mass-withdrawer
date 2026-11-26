import { useMemo, useState } from 'react';

import { ArrowUpRight, Check, Copy, ExternalLink, LoaderCircle, Send } from 'lucide-react';
import { toast } from 'sonner';
import { BaseError, formatUnits, getAddress, type Address, type Hash } from 'viem';

import { TokenLogo } from '@/components/TokenLogo';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { chainById } from '@/config/chains';
import { MSA_FACTORY } from '@/config/mass';
import { cn } from '@/lib/cn';
import { discoverChain, isJunk, isUnpricedSpam, usd, type AccountState } from '@/lib/discovery';
import { errorMessage, formatAmount, formatUsd, shortAddress } from '@/lib/format';
import { ACCOUNT_LABELS } from '@/lib/msa';
import { prepareDeploy, prepareSweep, sendPrepared, waitReceipt, type PreparedTx } from '@/lib/send';
import { MAX_TOKENS_PER_SWEEP } from '@/lib/sweepProgram';
import type { Connection } from '@/features/wallet/ConnectWallet';

type TxState = { step: 'deploy' | 'sweep'; status: 'signing' | 'pending' | 'success' | 'failed'; hash?: Hash; error?: string };

export function AccountCard({
  account,
  connection,
  destination,
  ownerNative,
  hideJunk,
}: {
  account: AccountState;
  connection: Connection;
  destination?: Address;
  ownerNative?: bigint;
  hideJunk: boolean;
}) {
  const chain = chainById(account.chainId);
  const label = ACCOUNT_LABELS[account.kind];
  // Tokens without a market price start unticked: mostly spam airdrops (some carry phishing links in their name).
  const [excluded, setExcluded] = useState<Set<Address>>(
    () => new Set(account.tokens.filter((t) => isUnpricedSpam(t, account)).map((t) => t.address)),
  );
  // With "Hide dust & spam" on, those tokens are neither shown nor sent.
  const shown = hideJunk ? account.tokens.filter((t) => !isJunk(t, account)) : account.tokens;
  const hiddenCount = account.tokens.length - shown.length;
  const [review, setReview] = useState<PreparedTx | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [tx, setTx] = useState<TxState>();
  const [copied, setCopied] = useState(false);

  const wrapped = getAddress(chain.wrappedNative);
  const selected = useMemo(() => {
    const list = shown.filter((t) => !excluded.has(t.address)).map((t) => t.address);
    // Native coin held by a deployed account is wrapped by the account when the sweep runs: send the wrapped token.
    if (account.native > 0n && !excluded.has(wrapped) && !list.includes(wrapped)) list.push(wrapped);
    return list;
  }, [account, shown, excluded, wrapped]);
  const total = account.tokens.reduce((s, t) => s + usd(t), 0);
  const ownerMismatch = account.deployed && account.onchainOwner && account.onchainOwner !== connection.address;
  const needsDeploy = !account.deployed && (account.tokens.length > 0 || account.native > 0n);
  const busy = preparing || tx?.status === 'signing' || tx?.status === 'pending';

  const toggle = (a: Address) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(a)) next.delete(a);
      else next.add(a);
      return next;
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(account.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard blocked */
    }
  };

  const openReview = async () => {
    if (!destination) return;
    setPreparing(true);
    try {
      const prepared = needsDeploy
        ? await prepareDeploy(account.chainId, connection.address, account.salt!, account.factory)
        : await prepareSweep(account.chainId, connection.address, account.address, selected, destination);
      setReview(prepared);
    } catch (e) {
      // A single token can make the whole sweep revert (spam token, paused or blocklisted transfer). Find it by
      // simulating each token alone, untick the ones that fail, and let the user send the rest.
      if (!needsDeploy && isRevert(e) && selected.length > 1 && selected.length <= 30) {
        const failing: Address[] = [];
        let unsure = false;
        for (const t of selected) {
          const err = await prepareSweep(account.chainId, connection.address, account.address, [t], destination).then(
            () => null,
            (x: unknown) => x,
          );
          // Only a revert of the simulation blames the token; a network error (timeout, rate limit) does not.
          if (err && !isRevert(err)) {
            unsure = true;
            break;
          }
          if (err) failing.push(t);
        }
        if (!unsure && failing.length > 0 && failing.length < selected.length) {
          setExcluded((prev) => new Set([...prev, ...failing]));
          const names = failing.map((a) => account.tokens.find((t) => t.address === a)?.symbol || shortAddress(a)).join(', ');
          toast.warning(`Unticked ${names}: ${failing.length > 1 ? 'these tokens refuse' : 'this token refuses'} the transfer`, {
            description: 'Often a spam token. Send again to move the others.',
          });
          return;
        }
      }
      toast.error('Simulation failed: nothing was sent', { description: errorMessage(e) });
    } finally {
      setPreparing(false);
    }
  };

  const confirm = async () => {
    if (!review) return;
    const step = needsDeploy ? 'deploy' : 'sweep';
    setReview(null);
    setTx({ step, status: 'signing' });
    try {
      const hash = await sendPrepared(connection.provider, review);
      setTx({ step, status: 'pending', hash });
      const receipt = await waitReceipt(account.chainId, hash);
      if (receipt.status !== 'success') throw new Error('The transaction reverted on chain.');
      setTx({ step, status: 'success', hash });
      toast.success(step === 'deploy' ? 'Account activated. You can now send its funds.' : 'Funds sent.');
      await discoverChain(account.chainId, connection.address);
    } catch (e) {
      setTx((t) => ({ step, status: 'failed', hash: t?.hash, error: errorMessage(e) }));
    }
  };

  const lowGas = review && ownerNative !== undefined && ownerNative < review.fee;

  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b-2 border-border p-4">
        <img src={chain.icon} alt="" className="size-9 rounded-full" />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('font-title text-label-lg uppercase', label.color)}>{label.title}</span>
            <span className="text-label-sm text-font-variant">on {chain.name}</span>
            {!account.deployed && <Badge tone="warning">Not activated</Badge>}
            {account.factory !== MSA_FACTORY && <Badge tone="info">Older factory</Badge>}
          </div>
          <div className="flex items-center gap-1.5 font-mono text-body-sm text-font-variant">
            {shortAddress(account.address, 6)}
            <button type="button" onClick={copy} aria-label="Copy address" className="hover:text-font">
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </button>
            <a
              href={`${chain.explorer}/address/${account.address}`}
              target="_blank"
              rel="noreferrer"
              aria-label="Open in explorer"
              className="hover:text-font"
            >
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>
        <div className="text-right">
          <div className="font-title text-title-sm tabular">{total > 0 ? formatUsd(total) : '—'}</div>
          <div className="text-label-sm text-font-variant">{label.detail}</div>
        </div>
      </div>

      {ownerMismatch && (
        <p className="border-b-2 border-border bg-surface-danger px-4 py-3 text-body-md text-danger">
          On-chain owner is {account.onchainOwner}, not the connected wallet. This page cannot move these funds.
        </p>
      )}

      <ul className="flex flex-col">
        {shown.length === 0 && account.native === 0n && (
          <li className="px-4 py-5 text-body-md text-font-variant">
            {hiddenCount > 0 ? 'Only dust and unpriced tokens on this account.' : 'No token found on this account.'}
          </li>
        )}
        {account.native > 0n && (
          <li className="flex items-center gap-3 px-4 py-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-surface-variant font-title text-label-sm">
              {chain.nativeSymbol.slice(0, 3)}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-label-lg">{chain.nativeSymbol}</span>
              <span className="text-body-sm text-font-variant">Native coin: sent with the tokens</span>
            </div>
            <span className="font-title tabular">{formatAmount(account.native, 18)}</span>
          </li>
        )}
        {shown.map((t) => {
          const on = !excluded.has(t.address);
          const value = usd(t);
          return (
            <li key={t.address} className={cn('flex items-center gap-3 px-4 py-3 transition-opacity', !on && 'opacity-45')}>
              <input
                type="checkbox"
                checked={on}
                onChange={() => toggle(t.address)}
                disabled={busy || needsDeploy}
                aria-label={`Include ${t.symbol}`}
                className="size-4 shrink-0 cursor-pointer accent-[var(--color-accent)]"
              />
              <TokenLogo chainId={account.chainId} address={t.address} symbol={t.symbol} logo={t.logo} />
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 text-label-lg">
                  <span className="truncate">{t.symbol}</span>
                  {t.price === undefined && <Badge tone="muted">No price</Badge>}
                </span>
                <a
                  href={`${chain.explorer}/token/${t.address}`}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate text-body-sm text-font-variant hover:text-font"
                  title={t.address}
                >
                  {t.name}
                </a>
              </div>
              <div className="flex flex-col items-end">
                <span className="font-title tabular" title={formatUnits(t.balance, t.decimals)}>
                  {formatAmount(t.balance, t.decimals)}
                </span>
                <span className="text-body-sm text-font-variant tabular">{value > 0 ? formatUsd(value) : ''}</span>
              </div>
            </li>
          );
        })}
        {hiddenCount > 0 && (
          <li className="px-4 py-2 text-body-sm text-font-variant">
            {hiddenCount} token{hiddenCount > 1 ? 's' : ''} hidden: worth under $1 or no market price. Not sent.
          </li>
        )}
      </ul>

      <div className="flex flex-col gap-3 border-t-2 border-border bg-surface1 p-4">
        {tx && <TxLine tx={tx} explorer={chain.explorer} />}
        {needsDeploy && (
          <p className="text-body-sm text-font-variant">
            This account received funds but was never activated on {chain.name}. Activation (one transaction, paid in {chain.nativeSymbol})
            creates it at this exact address; then send its funds.
          </p>
        )}
        {selected.length > MAX_TOKENS_PER_SWEEP && (
          <p className="text-body-sm text-warning">
            At most {MAX_TOKENS_PER_SWEEP} tokens per transaction: untick some, send, then send the rest.
          </p>
        )}
        {!needsDeploy && shown.length === 0 && account.native === 0n ? null : (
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
            <Button
              size="md"
              disabled={
                !destination || busy || !!ownerMismatch || (!needsDeploy && selected.length === 0) || selected.length > MAX_TOKENS_PER_SWEEP
              }
              onClick={openReview}
            >
              {preparing ? <LoaderCircle className="animate-spin" /> : needsDeploy ? <ArrowUpRight /> : <Send />}
              {needsDeploy ? 'Activate account' : `Send ${selected.length} token${selected.length > 1 ? 's' : ''}`}
            </Button>
          </div>
        )}
      </div>

      <Dialog
        open={!!review}
        onOpenChange={(o) => !o && setReview(null)}
        title={needsDeploy ? 'Activate account' : 'Review transfer'}
        description={`One transaction on ${chain.name}, signed by ${shortAddress(connection.address)}.`}
      >
        {review && (
          <div className="flex flex-col gap-4">
            {!needsDeploy && (
              <div className="flex flex-col gap-2 rounded-button border-2 border-border bg-surface1 p-3">
                <Row k="From" v={<span className="font-mono">{shortAddress(account.address, 6)}</span>} />
                <Row k="To" v={<span className="break-all font-mono text-accent">{destination}</span>} />
                <Row k="Network" v={chain.name} />
                <div className="mt-1 flex flex-col gap-1 border-t-2 border-border pt-2">
                  {account.tokens
                    .filter((t) => selected.includes(t.address))
                    .map((t) => (
                      <Row key={t.address} k={t.symbol} v={<span className="tabular">{formatAmount(t.balance, t.decimals)}</span>} />
                    ))}
                  {account.native > 0n && selected.includes(wrapped) && (
                    <Row k={`${chain.nativeSymbol} (wrapped)`} v={<span className="tabular">{formatAmount(account.native, 18)}</span>} />
                  )}
                </div>
              </div>
            )}
            <Row k="Estimated network fee" v={`${formatAmount(review.fee, 18)} ${chain.nativeSymbol}`} />
            {lowGas && (
              <p className="rounded-button border-2 border-border bg-surface-warning p-3 text-body-sm text-warning">
                Your wallet holds {formatAmount(ownerNative ?? 0n, 18)} {chain.nativeSymbol} on {chain.name}, less than the estimated fee.
                Send some {chain.nativeSymbol} on {chain.name} to {connection.address} first.
              </p>
            )}
            {!needsDeploy && (
              <p className="text-body-sm text-font-variant">
                The whole balance of each token at execution time is sent. If one transfer fails, the transaction reverts and nothing moves.
                Check that the destination accepts these tokens on {chain.name}.
              </p>
            )}
            <Button size="lg" onClick={confirm}>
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
    <div className="flex items-baseline justify-between gap-4 text-body-md">
      <span className="text-font-variant">{k}</span>
      <span className="text-right">{v}</span>
    </div>
  );
}

export function Badge({ tone, children }: { tone: 'warning' | 'info' | 'muted' | 'success' | 'danger'; children: React.ReactNode }) {
  const cls = {
    warning: 'border-warning/40 bg-surface-warning text-warning',
    info: 'border-info/40 bg-surface-info text-info',
    muted: 'border-border bg-surface-variant text-font-variant',
    success: 'border-success/40 bg-surface-success text-success',
    danger: 'border-danger/40 bg-surface-danger text-danger',
  }[tone];
  return <span className={cn('rounded-full border px-2 py-px text-label-sm', cls)}>{children}</span>;
}

function TxLine({ tx, explorer }: { tx: TxState; explorer: string }) {
  const link = tx.hash ? (
    <a href={`${explorer}/tx/${tx.hash}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-mono underline">
      {shortAddress(tx.hash, 6)} <ExternalLink className="size-3" />
    </a>
  ) : null;
  if (tx.status === 'signing')
    return (
      <p className="flex items-center gap-2 text-body-md text-font-variant">
        <LoaderCircle className="size-4 animate-spin" /> Confirm in your wallet…
      </p>
    );
  if (tx.status === 'pending')
    return (
      <p className="flex items-center gap-2 text-body-md text-font-variant">
        <LoaderCircle className="size-4 animate-spin" /> Waiting for the network: {link}
      </p>
    );
  if (tx.status === 'success')
    return (
      <p className="flex items-center gap-2 text-body-md text-success">
        <Check className="size-4" /> {tx.step === 'deploy' ? 'Activated' : 'Sent'}: {link}
      </p>
    );
  return (
    <p className="text-body-md text-danger">
      Failed: {tx.error} {link}
    </p>
  );
}

function isRevert(e: unknown): boolean {
  if (e instanceof BaseError) return !!e.walk((x) => x instanceof BaseError && x.name === 'ExecutionRevertedError');
  return /revert/i.test(String(e));
}
