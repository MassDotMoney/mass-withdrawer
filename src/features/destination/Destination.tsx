import { useEffect, useState } from 'react';

import { CircleCheck, Info } from 'lucide-react';
import { getAddress, isAddress, type Address } from 'viem';

import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { CHAINS } from '@/config/chains';
import { clientFor } from '@/lib/rpc';

export type DestinationCheck =
  | { status: 'empty' }
  | { status: 'invalid'; reason: string }
  | { status: 'ok'; address: Address; contractOn: number[]; warnings: string[] };

/** The one destination address every "Send all" button uses. */
export function Destination({
  value,
  onChange,
  connected,
  ownAccounts,
  onCheck,
}: {
  value: string;
  onChange: (v: string) => void;
  connected?: Address;
  ownAccounts: Address[];
  onCheck: (c: DestinationCheck) => void;
}) {
  const [check, setCheck] = useState<DestinationCheck>({ status: 'empty' });

  useEffect(() => {
    let cancelled = false;
    const v = value.trim();
    const set = (c: DestinationCheck) => {
      if (cancelled) return;
      setCheck(c);
      onCheck(c);
    };
    if (!v) return set({ status: 'empty' });
    if (!isAddress(v, { strict: false }))
      return set({ status: 'invalid', reason: 'Not an EVM address (0x followed by 40 hexadecimal characters).' });
    if (v !== v.toLowerCase() && !isAddress(v, { strict: true }))
      return set({ status: 'invalid', reason: 'Checksum mismatch: the mixed-case address has a typo. Copy it again.' });
    const address = getAddress(v);
    if (ownAccounts.includes(address))
      return set({ status: 'invalid', reason: 'This is one of your Mass accounts. Pick an address outside Mass.' });
    if (/^0x0{40}$/i.test(address)) return set({ status: 'invalid', reason: 'Zero address: funds would be burned.' });
    set({ status: 'ok', address, contractOn: [], warnings: [] });
    // Smart contract destinations (multisig, smart wallet) only exist on the chains where they are deployed.
    (async () => {
      const codes = await Promise.all(
        CHAINS.map(async (c) => {
          try {
            const code = await (await clientFor(c.id)).getCode({ address });
            return code && code !== '0x' ? c.id : null;
          } catch {
            return null;
          }
        }),
      );
      const contractOn = codes.filter((x): x is number => x !== null);
      const warnings: string[] = [];
      if (contractOn.length) {
        warnings.push(
          `This address is a smart contract on ${contractOn.length} network(s). A smart wallet usually exists only on the networks where it was deployed: send only on those, and make sure it can receive the tokens.`,
        );
      }
      set({ status: 'ok', address, contractOn, warnings });
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, ownAccounts.join()]);

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="0x… address you control (exchange deposit address, wallet)"
          className="font-mono"
          aria-label="Destination address"
        />
        {connected && (
          <button
            type="button"
            onClick={() => onChange(connected)}
            className="h-12 shrink-0 rounded-button border-2 border-border px-3 text-label-md text-font-variant hover:bg-surface-variant hover:text-font"
          >
            Use connected wallet
          </button>
        )}
      </div>
      {check.status === 'invalid' && <p className="text-body-md text-danger">{check.reason}</p>}
      {check.status === 'ok' && (
        <p className="flex items-center gap-2 text-body-md text-success">
          <CircleCheck className="size-4" /> Valid address. The same address is used on every network.
        </p>
      )}
      {check.status === 'ok' &&
        check.warnings.map((w) => (
          <p key={w} className="flex gap-2 text-body-md text-warning">
            <Info className="mt-0.5 size-4 shrink-0" /> {w}
          </p>
        ))}
      <p className="text-body-sm text-font-variant">
        Tokens arrive on the same network they are on (USDC on Base stays on Base). If you send to an exchange, check that it supports both
        the token and the network; otherwise the deposit can be lost.
      </p>
    </Card>
  );
}
