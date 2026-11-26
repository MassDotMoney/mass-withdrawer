import { useState } from 'react';

import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { CHAINS } from '@/config/chains';
import { customRpcs, setCustomRpc } from '@/lib/rpc';

/** Optional private RPC per network (stored in this browser only). */
export function RpcSettings() {
  const [values, setValues] = useState<Record<number, string>>(customRpcs());
  return (
    <Card className="flex flex-col gap-3 p-4">
      <p className="text-body-md text-font-variant">
        This page reads blockchains through free public endpoints. If one is down or slow, paste your own RPC URL (Alchemy, Infura,
        QuickNode, your node…). It is saved in this browser only and used before the public ones.
      </p>
      <div className="grid gap-2 md:grid-cols-2">
        {CHAINS.map((c) => (
          <label key={c.id} className="flex items-center gap-2">
            <img src={c.icon} alt="" className="size-5 rounded-full" />
            <span className="w-24 shrink-0 text-label-md">{c.name}</span>
            <Input
              className="h-10 text-body-sm"
              placeholder={c.rpcUrls[0]}
              value={values[c.id] ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, [c.id]: e.target.value }))}
              onBlur={(e) => setCustomRpc(c.id, /^https?:\/\//.test(e.target.value.trim()) ? e.target.value.trim() : null)}
            />
          </label>
        ))}
      </div>
    </Card>
  );
}
