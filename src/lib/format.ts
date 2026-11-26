import { formatUnits } from 'viem';

export function shortAddress(address: string, chars = 4): string {
  return address.length <= chars * 2 + 4 ? address : `${address.slice(0, chars + 2)}…${address.slice(-chars)}`;
}

/** Human amount with up to 6 significant decimals, no rounding up. */
export function formatAmount(raw: bigint, decimals: number): string {
  const s = formatUnits(raw, decimals);
  const [int, frac = ''] = s.split('.');
  const intFmt = BigInt(int).toLocaleString('en-US');
  if (!frac) return intFmt;
  if (int !== '0') return `${intFmt}.${frac.slice(0, 4).replace(/0+$/, '')}`.replace(/\.$/, '');
  const firstNonZero = frac.search(/[1-9]/);
  if (firstNonZero > 8) return '< 0.00000001';
  return `0.${frac.slice(0, firstNonZero + 4).replace(/0+$/, '')}`;
}

export function formatUsd(value: number): string {
  if (value > 0 && value < 0.01) return '< $0.01';
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
}

export function errorMessage(e: unknown): string {
  if (e && typeof e === 'object') {
    const o = e as { shortMessage?: string; message?: string };
    if (o.shortMessage) return o.shortMessage;
    if (o.message) return o.message.split('\n')[0];
  }
  return String(e);
}
