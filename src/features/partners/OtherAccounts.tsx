import { useEffect, useState, type ReactNode } from 'react';

import { ArrowUpRight, ExternalLink } from 'lucide-react';
import type { Address } from 'viem';

import { MaskIcon } from '@/components/MaskIcon';
import { Card } from '@/components/ui/card';
import cardWordmark from '@/assets/wordmarks/card-line.svg';
import perpsWordmark from '@/assets/wordmarks/perps.svg';
import predictWordmark from '@/assets/wordmarks/predict-line.svg';
import { errorMessage, formatUsd, shortAddress } from '@/lib/format';
import { hyperliquidSummary, polymarketPositionsValue, polymarketWallets, type HyperliquidSummary } from '@/lib/partners';
import { cn } from '@/lib/cn';

// Accounts Mass opened at partners for the user. Their funds are not in Mass Smart Accounts: they are withdrawn on the
// partner's own website with the same wallet.

function PartnerCard({
  wordmark,
  ratio,
  color,
  title,
  children,
  action,
}: {
  wordmark: string;
  ratio: number;
  color: string;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <MaskIcon src={wordmark} ratio={ratio} className={cn('h-5', color)} />
        <span className="text-label-sm text-font-variant">{title}</span>
      </div>
      <div className="flex flex-1 flex-col gap-2 text-body-md text-font-variant">{children}</div>
      {action}
    </Card>
  );
}

function LinkButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="group/button inline-flex rounded-button bg-border pb-[4px]">
      <span className="flex flex-1 items-center justify-center gap-2 rounded-face border-2 border-border bg-surface px-4 py-2 font-title text-label-md uppercase text-font transition-[transform,background-color] group-hover/button:bg-surface-variant group-active/button:translate-y-[1.5px]">
        {children} <ArrowUpRight className="size-4" />
      </span>
    </a>
  );
}

function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [s, setS] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  useEffect(() => {
    let live = true;
    setS({ loading: true });
    fn().then(
      (data) => live && setS({ data, loading: false }),
      (e) => live && setS({ error: errorMessage(e), loading: false }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return s;
}

export function OtherAccounts({ owner }: { owner: Address }) {
  const hl = useAsync<HyperliquidSummary>(() => hyperliquidSummary(owner), [owner]);
  const pmWallets = polymarketWallets(owner);
  const pm = useAsync(() => Promise.all(pmWallets.map((w) => polymarketPositionsValue(w.address).catch(() => NaN))), [owner]);

  return (
    <div className="grid gap-3 md:grid-cols-3">
      <PartnerCard wordmark={perpsWordmark} ratio={3} color="text-perps" title="Hyperliquid">
        <p>Your Perps account is a Hyperliquid account owned directly by your wallet {shortAddress(owner)}.</p>
        {hl.loading && <p>Reading Hyperliquid…</p>}
        {hl.error && <p className="text-warning">Hyperliquid API did not answer ({hl.error}). Check on Hyperliquid directly.</p>}
        {hl.data && (
          <p className="text-font">
            Perps account value: <b className="tabular">{formatUsd(hl.data.perpsValue)}</b>
            {hl.data.spot.length > 0 && (
              <>
                <br />
                Spot: {hl.data.spot.map((b) => `${b.total.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${b.coin}`).join(', ')}
              </>
            )}
          </p>
        )}
        <p>Connect this wallet on Hyperliquid, close positions, then withdraw USDC (to Arbitrum).</p>
        <div className="mt-auto pt-1">
          <LinkButton href="https://app.hyperliquid.xyz/portfolio">Open Hyperliquid</LinkButton>
        </div>
      </PartnerCard>

      <PartnerCard wordmark={predictWordmark} ratio={4.87} color="text-predict" title="Polymarket">
        <p>Your Predict positions are held by a Polymarket wallet controlled by your wallet:</p>
        <ul className="flex flex-col gap-1">
          {pmWallets.map((w, i) => (
            <li key={w.address} className="flex items-center justify-between gap-2">
              <a
                href={`https://polygonscan.com/address/${w.address}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-body-sm hover:text-font"
              >
                {shortAddress(w.address, 5)} <ExternalLink className="size-3" />
              </a>
              <span className="text-body-sm tabular text-font">
                {pm.loading
                  ? '…'
                  : pm.data && Number.isFinite(pm.data[i])
                    ? pm.data[i] > 0
                      ? `${formatUsd(pm.data[i])} in positions`
                      : 'no open position'
                    : 'unknown'}
              </span>
            </li>
          ))}
        </ul>
        <p>Log in on Polymarket with this wallet, sell or redeem positions, then withdraw.</p>
        <div className="mt-auto pt-1">
          <LinkButton href="https://polymarket.com/portfolio">Open Polymarket</LinkButton>
        </div>
      </PartnerCard>

      <PartnerCard wordmark={cardWordmark} ratio={2.25} color="text-saving" title="Mass Card (Wirex)">
        <p>
          The card balance is held by Wirex, the card issuer, in an account on Base linked to your wallet. Moving it out requires Wirex:
          their withdrawal process applies a delay and their approval.
        </p>
        <p>
          While the Mass app works, move the card balance back to your Crypto account from the app. Otherwise, contact Wirex support with
          your wallet address {shortAddress(owner)}.
        </p>
        <div className="mt-auto pt-1">
          <LinkButton href="https://wirexapp.com/help">Wirex support</LinkButton>
        </div>
      </PartnerCard>
    </div>
  );
}
