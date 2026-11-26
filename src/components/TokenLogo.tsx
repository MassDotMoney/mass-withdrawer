import { useState } from 'react';

import type { Address } from 'viem';

import { cn } from '@/lib/cn';
import { trustWalletLogo } from '@/lib/tokens';

const PALETTE = ['bg-spot', 'bg-perps', 'bg-predict', 'bg-stocks', 'bg-saving', 'bg-accent'];

/** Token logo: list logo, then Trust Wallet's asset repository, then colored initials. */
export function TokenLogo({
  chainId,
  address,
  symbol,
  logo,
  className,
}: {
  chainId: number;
  address: Address;
  symbol: string;
  logo?: string;
  className?: string;
}) {
  const candidates = [logo, trustWalletLogo(chainId, address)].filter(Boolean) as string[];
  const [index, setIndex] = useState(0);
  const src = candidates[index];
  if (src) {
    return (
      <img
        src={src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setIndex((i) => i + 1)}
        className={cn('size-9 shrink-0 rounded-full bg-surface-variant object-cover', className)}
      />
    );
  }
  const color = PALETTE[parseInt(address.slice(-2), 16) % PALETTE.length];
  return (
    <span
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full font-title text-label-sm text-font-on-accent',
        color,
        className,
      )}
    >
      {symbol
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 3)
        .toUpperCase() || '?'}
    </span>
  );
}
