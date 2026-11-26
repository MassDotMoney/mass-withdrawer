import { useState } from 'react';

import { LogOut, Wallet } from 'lucide-react';
import type { Address, EIP1193Provider } from 'viem';

import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { errorMessage, shortAddress } from '@/lib/format';
import { requestAccounts, useWallets } from '@/lib/wallet';

export interface Connection {
  provider: EIP1193Provider;
  address: Address;
  walletName: string;
}

export function ConnectWallet({
  connection,
  onConnect,
  onDisconnect,
  size = 'md',
}: {
  connection?: Connection;
  onConnect: (c: Connection) => void;
  onDisconnect: () => void;
  size?: 'md' | 'lg';
}) {
  const wallets = useWallets();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();

  if (connection) {
    return (
      <div className="flex items-center gap-1">
        <span className="flex h-9 items-center gap-2 rounded-full border-2 border-border bg-surface px-3 font-mono text-label-md">
          <span className="size-2 rounded-full bg-success" />
          {shortAddress(connection.address)}
        </span>
        <button
          type="button"
          onClick={onDisconnect}
          aria-label="Disconnect"
          className="rounded-full p-2 text-font-variant hover:bg-surface-muted hover:text-font"
        >
          <LogOut className="size-4" />
        </button>
      </div>
    );
  }

  const connect = async (uuid: string) => {
    const w = wallets.find((x) => x.uuid === uuid);
    if (!w) return;
    setError(undefined);
    setPending(uuid);
    try {
      const [address] = await requestAccounts(w.provider);
      if (!address) throw new Error('The wallet returned no account.');
      onConnect({ provider: w.provider, address, walletName: w.name });
      setOpen(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(undefined);
    }
  };

  return (
    <>
      <Button size={size} onClick={() => setOpen(true)}>
        <Wallet /> Connect wallet
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Connect a wallet"
        description="Pick the browser wallet that holds the key of your Mass account."
      >
        {wallets.length === 0 ? (
          <div className="flex flex-col gap-2 text-body-md text-font-variant">
            <p>No browser wallet detected.</p>
            <p>
              Install a wallet extension such as{' '}
              <a className="text-accent underline" href="https://rabby.io" target="_blank" rel="noreferrer">
                Rabby
              </a>{' '}
              or{' '}
              <a className="text-accent underline" href="https://metamask.io" target="_blank" rel="noreferrer">
                MetaMask
              </a>
              , import your Mass seed phrase or private key into it, then reload this page.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {wallets.map((w) => (
              <button
                key={w.uuid}
                type="button"
                disabled={!!pending}
                onClick={() => connect(w.uuid)}
                className="flex items-center gap-3 rounded-button border-2 border-b-4 border-border bg-surface p-3 text-left transition-[background-color,transform] hover:bg-surface-variant active:translate-y-px disabled:opacity-60"
              >
                {w.icon ? <img src={w.icon} alt="" className="size-8 rounded-face" /> : <Wallet className="size-8 p-1" />}
                <span className="flex-1 text-label-lg">{w.name}</span>
                {pending === w.uuid && <span className="text-label-sm text-font-variant">Check your wallet…</span>}
              </button>
            ))}
          </div>
        )}
        {error && <p className="text-body-md text-danger">{error}</p>}
      </Dialog>
    </>
  );
}
