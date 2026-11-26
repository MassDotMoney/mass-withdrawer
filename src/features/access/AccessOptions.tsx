import { lazy, Suspense, useState } from 'react';

import { ArrowUpRight, KeyRound, Mail, Wallet } from 'lucide-react';

import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { MASS_PRIVY_EXPORT_URL } from '@/config/mass';

// The Privy SDK is a separate chunk, loaded only when the user opens the export dialog.
const PrivyExport = lazy(() => import('@/features/privy/PrivyExport'));

/** How each kind of Mass user gets their key into a browser wallet. */
export function AccessOptions() {
  const [privyOpen, setPrivyOpen] = useState(false);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-face border-2 border-border bg-surface-variant text-spot">
            <KeyRound className="size-5" />
          </span>
          <span className="font-title text-label-lg uppercase">I have a seed phrase</span>
        </div>
        <p className="text-body-md text-font-variant">
          You created your wallet in the Mass app (12 or 24 words, or a backup in iCloud / Google Drive). The Mass app shows it in Settings
          › Recovery phrase. Import it into a browser wallet such as{' '}
          <a className="text-accent underline" href="https://rabby.io" target="_blank" rel="noreferrer">
            Rabby
          </a>{' '}
          or{' '}
          <a className="text-accent underline" href="https://metamask.io" target="_blank" rel="noreferrer">
            MetaMask
          </a>
          , then connect it here.
        </p>
      </Card>
      <Card className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-face border-2 border-border bg-surface-variant text-predict">
            <Mail className="size-5" />
          </span>
          <span className="font-title text-label-lg uppercase">I log in with Google or Apple</span>
        </div>
        <p className="text-body-md text-font-variant">
          Your wallet key is kept by Privy, Mass's login provider. Log in to Privy with the same account to display the key, import it into
          a browser wallet, then connect it here.
        </p>
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          <Button variant="surface" onClick={() => setPrivyOpen(true)}>
            <Wallet /> Export my key
          </Button>
          <a
            href={MASS_PRIVY_EXPORT_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2 text-label-md text-font-variant hover:text-font"
          >
            Mass export page <ArrowUpRight className="size-4" />
          </a>
        </div>
      </Card>
      <Dialog
        open={privyOpen}
        onOpenChange={setPrivyOpen}
        title="Export your key from Privy"
        description="This window talks to Privy only. The key is displayed by Privy in a frame this page cannot read."
      >
        <Suspense fallback={<p className="text-body-md text-font-variant">Loading Privy…</p>}>{privyOpen && <PrivyExport />}</Suspense>
        <p className="text-body-sm text-font-variant">
          If the login fails here, try{' '}
          <a href={MASS_PRIVY_EXPORT_URL} className="underline" target="_blank" rel="noreferrer">
            Mass's export page
          </a>
          , or{' '}
          <a href="https://home.privy.io" className="underline" target="_blank" rel="noreferrer">
            Privy Home
          </a>
          , Privy's own wallet page.
        </p>
      </Dialog>
    </div>
  );
}
