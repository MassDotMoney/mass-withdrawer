import { getAddress } from 'viem';
import { describe, expect, it } from 'vitest';

import { isJunk } from '../src/lib/discovery';
import { massSalts, polymarketSafeAddress } from '../src/lib/msa';
import type { TokenBalance } from '../src/lib/tokens';
import { polymarketWallets } from '../src/lib/partners';
import { buildSweepProgram } from '../src/lib/sweepProgram';

const OWNER = getAddress('0xa5a1c5182f5f6719ef8ba77cc45f8bab8717097b');

describe('Polymarket wallet derivation (reference vectors from Polymarket builder-relayer-client)', () => {
  it('derives the Safe and both deposit wallets', () => {
    expect(polymarketSafeAddress(OWNER)).toBe(getAddress('0x59cef1d23572e4e882b2d6d4f824b5211bc6f18b'));
    const w = polymarketWallets(OWNER).map((x) => x.address);
    expect(w).toContain(getAddress('0xc3b4d2d9e90478ad6c3476b6806d60ef28381e58'));
    expect(w).toContain(getAddress('0x8a729938f61a1bd8af14c3ff38ea9e5b084c4eca'));
  });
});

describe('Mass account salts', () => {
  it('has 11 distinct salts', () => {
    const s = massSalts(OWNER);
    expect(s).toHaveLength(11);
    expect(new Set(s.map((x) => x.salt)).size).toBe(11);
  });
});

describe('sweep program', () => {
  const T1 = getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
  const T2 = getAddress('0x4200000000000000000000000000000000000006');
  const DEST = getAddress('0x000000000000000000000000000000000000dEaD');

  it('embeds every token and the destination', () => {
    const p = buildSweepProgram([T1, T2], DEST).toLowerCase();
    expect(p).toContain(T1.slice(2).toLowerCase());
    expect(p).toContain(T2.slice(2).toLowerCase());
    expect(p).toContain(DEST.slice(2).toLowerCase());
  });

  it('rejects empty, duplicate and zero-destination inputs', () => {
    expect(() => buildSweepProgram([], DEST)).toThrow();
    expect(buildSweepProgram([], DEST, { sendNative: true })).toMatch(/^0x47/); // SELFBALANCE first
    expect(() => buildSweepProgram([T1, T1], DEST)).toThrow();
    expect(() => buildSweepProgram([T1], '0x0000000000000000000000000000000000000000')).toThrow();
  });
});

describe('dust and spam filter', () => {
  const acc = { kind: 'spotMsa' as const, chainId: 42161, deployed: true };
  const tok = (o: Partial<TokenBalance>): TokenBalance => ({
    address: getAddress('0x0000000000000000000000000000000000000abc'),
    balance: 10n ** 18n,
    symbol: 'X',
    name: 'X',
    decimals: 18,
    source: 'list',
    ...o,
  });

  it('hides unpriced tokens and tokens worth under $1', () => {
    expect(isJunk(tok({}), acc)).toBe(true);
    expect(isJunk(tok({ price: 0.5 }), acc)).toBe(true);
    expect(isJunk(tok({ price: 2 }), acc)).toBe(false);
  });

  it('keeps unpriced tokens of stocks and savings accounts, and tokens added by hand', () => {
    expect(isJunk(tok({}), { kind: 'rwaMsa', chainId: 42161, deployed: true })).toBe(false);
    // A stocks or savings account never deployed was never used by Mass: unpriced tokens there are spam.
    expect(isJunk(tok({}), { kind: 'savingsMsa', chainId: 56, deployed: false })).toBe(true);
    expect(isJunk(tok({ source: 'manual', price: 0.01 }), acc)).toBe(false);
  });
});
