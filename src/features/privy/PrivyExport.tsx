import { useMemo, useState } from 'react';

import { PrivyProvider, useExportWallet, usePrivy, type WalletWithMetadata } from '@privy-io/react-auth';
import { useExportWallet as useExportSolanaWallet } from '@privy-io/react-auth/solana';
import { KeyRound, LogOut, TriangleExclamationPoint } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { PRIVY_APP_ID } from '@/config/mass';
import { shortAddress } from '@/lib/format';

// Loaded only when the user opens the Privy section (separate chunk): the rest of the site makes no request to Privy.
// The private key is displayed by Privy in an iframe served from Privy's own origin: this page never sees it.
export default function PrivyExport() {
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        loginMethods: ['google', 'apple'],
        appearance: { theme: 'dark', accentColor: '#D4F94E', landingHeader: 'Log in with your Mass account' },
        // Never create a wallet: a new wallet would not own the user's Mass accounts.
        embeddedWallets: { ethereum: { createOnLogin: 'off' }, solana: { createOnLogin: 'off' } },
      }}
    >
      <ExportPanel />
    </PrivyProvider>
  );
}

function ExportPanel() {
  const { ready, authenticated, login, logout, user } = usePrivy();
  const { exportWallet: exportEvm } = useExportWallet();
  const { exportWallet: exportSolana } = useExportSolanaWallet();
  const [error, setError] = useState<string>();

  const wallets = useMemo(
    () => (user?.linkedAccounts ?? []).filter((a): a is WalletWithMetadata => a.type === 'wallet' && a.walletClientType === 'privy'),
    [user],
  );
  const email = user?.google?.email ?? user?.apple?.email ?? user?.email?.address;

  if (!ready) return <p className="text-body-md text-font-variant">Loading Privy…</p>;

  if (!authenticated) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-body-md text-font-variant">
          Log in with the same Google or Apple account you use in the Mass app. Privy then shows your wallet keys.
        </p>
        <Button size="lg" onClick={login}>
          Log in with Privy
        </Button>
      </div>
    );
  }

  const run = async (fn: () => Promise<void>) => {
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-body-md text-font-variant">{email ?? 'Logged in'}</span>
        <Button variant="ghost" size="sm" onClick={logout}>
          <LogOut /> Log out
        </Button>
      </div>
      {wallets.length === 0 && (
        <p className="text-body-md text-warning">
          No Privy wallet is attached to this login. If you created your Mass wallet in the app (seed phrase), use that seed phrase instead.
        </p>
      )}
      {wallets.map((w) => (
        <div key={w.address} className="flex items-center justify-between gap-3 rounded-button border-2 border-border bg-surface1 p-3">
          <div className="flex min-w-0 flex-col">
            <span className="text-label-md">{w.chainType === 'solana' ? 'Solana wallet' : 'EVM wallet (owner of your Mass accounts)'}</span>
            <span className="font-mono text-body-sm text-font-variant">{shortAddress(w.address, 8)}</span>
          </div>
          <Button
            variant="warning"
            size="sm"
            onClick={() => run(() => (w.chainType === 'solana' ? exportSolana({ address: w.address }) : exportEvm({ address: w.address })))}
          >
            <KeyRound /> Show key
          </Button>
        </div>
      ))}
      {error && <p className="text-body-md text-danger">{error}</p>}
      <p className="flex gap-2 rounded-button border-2 border-border bg-surface-warning p-3 text-body-sm text-warning">
        <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0" />
        Anyone with this key controls your funds. Import it only into a wallet app you trust (Rabby, MetaMask, Phantom for Solana), then
        come back here and connect that wallet.
      </p>
    </div>
  );
}
