import { useEffect, useMemo, useState } from 'react';

import { LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { getAddress, isAddress } from 'viem';

import { Header } from '@/components/Header';
import { Section } from '@/components/Section';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/ui/chip';
import { Input } from '@/components/ui/input';
import { CHAINS } from '@/config/chains';
import { REPO_URL } from '@/config/mass';
import { WIREX_CHAIN_ID } from '@/config/wirex';
import { AccessOptions } from '@/features/access/AccessOptions';
import { ChainPanel } from '@/features/accounts/ChainPanel';
import { Destination, type DestinationCheck } from '@/features/destination/Destination';
import { OtherAccounts } from '@/features/partners/OtherAccounts';
import { RpcSettings } from '@/features/settings/RpcSettings';
import { ConnectWallet, type Connection } from '@/features/wallet/ConnectWallet';
import { addManualAccount, discoverAll, discoverChain, isJunk, resetDiscovery, usd, useDiscovery } from '@/lib/discovery';
import { formatUsd } from '@/lib/format';
import { setWalletProvider } from '@/lib/rpc';
import { wirexAccountAddress } from '@/lib/wirex';
import { loadWirexCard, useWirexCard, wirexCardVisible } from '@/lib/wirexStore';

export function App() {
  const [connection, setConnection] = useState<Connection>();
  const [destInput, setDestInput] = useState('');
  const [dest, setDest] = useState<DestinationCheck>({ status: 'empty' });
  const [showEmpty, setShowEmpty] = useState(false);
  const [hideJunk, setHideJunk] = useState(true);
  const [manualMsa, setManualMsa] = useState('');
  const discovery = useDiscovery();
  const wirex = useWirexCard();

  const connect = (c: Connection) => {
    setConnection(c);
    setWalletProvider(c.provider);
    resetDiscovery(c.address);
    void discoverAll(c.address);
    void loadWirexCard(c.address);
  };
  const disconnect = () => {
    setConnection(undefined);
    setWalletProvider(undefined);
    resetDiscovery(undefined);
    void loadWirexCard(undefined);
  };

  // Follow account switches in the wallet.
  useEffect(() => {
    const p = connection?.provider;
    if (!p?.on) return;
    const onAccounts = (accounts: string[]) => {
      if (!accounts[0]) return disconnect();
      const address = getAddress(accounts[0]);
      if (address !== connection?.address) connect({ ...connection!, address });
    };
    p.on('accountsChanged', onAccounts as never);
    return () => p.removeListener?.('accountsChanged', onAccounts as never);
  }, [connection]);

  const chains = Object.values(discovery.chains);
  const loading = chains.some((c) => c.status === 'loading');
  const allAccounts = chains.flatMap((c) => c.accounts);
  const total = allAccounts.reduce((s, a) => s + a.tokens.reduce((x, t) => x + usd(t), 0), 0);
  const withFunds = (id: number) =>
    (id === WIREX_CHAIN_ID && wirexCardVisible(wirex)) ||
    (discovery.chains[id]?.accounts ?? []).some((a) => a.native > 0n || a.tokens.some((t) => !hideJunk || !isJunk(t, a)));
  const failed = chains.filter((c) => c.status === 'error');
  const visibleChains = useMemo(
    () => CHAINS.filter((c) => showEmpty || withFunds(c.id) || discovery.chains[c.id]?.status !== 'done'),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [discovery, showEmpty, hideJunk, wirex],
  );
  const destination = dest.status === 'ok' ? dest.address : undefined;

  return (
    <div className="min-h-screen">
      <Header right={<ConnectWallet connection={connection} onConnect={connect} onDisconnect={disconnect} />} />
      <main className="mx-auto flex max-w-[1120px] flex-col gap-12 px-4 pb-24 pt-10">
        {/* Intro */}
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="flex max-w-[680px] flex-col gap-3">
            <h1 className="font-title text-[40px] uppercase leading-[1.05] md:text-[52px]">
              Withdraw your <span className="text-accent">Mass</span> funds, on your own
            </h1>
            <p className="text-body-lg text-font-variant">
              Your Mass accounts are smart contracts owned by your wallet. This page finds them on every network, lists what they hold and
              sends it to an address you choose, in one transaction per account and network signed with your wallet.
            </p>
          </div>
          <Card className="flex max-w-[360px] flex-col gap-2 p-4 text-body-sm text-font-variant">
            <span className="flex items-center gap-2 font-title text-label-md uppercase text-font">
              <ShieldCheck className="size-4 text-success" /> No Mass server involved
            </span>
            Runs entirely in your browser. It reads public blockchain endpoints, never asks for your key, and only sends the transactions
            you sign. It keeps working even if Mass stops operating.{' '}
            <a href={REPO_URL} className="text-accent underline" target="_blank" rel="noreferrer">
              Source code
            </a>
          </Card>
        </div>

        <Section
          step={1}
          title="Get your wallet in a browser"
          description="The wallet that signs in to Mass owns your Mass accounts. Put it in a browser wallet extension."
        >
          <AccessOptions />
          <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
            <span className="text-body-md text-font-variant">
              {connection ? (
                <>
                  Connected with {connection.walletName}: <span className="break-all font-mono text-font">{connection.address}</span>
                </>
              ) : (
                'Then connect the wallet.'
              )}
            </span>
            {!connection && <ConnectWallet connection={connection} onConnect={connect} onDisconnect={disconnect} size="lg" />}
          </Card>
        </Section>

        <Section
          step={2}
          title="Choose where funds go"
          description="One address for everything: a wallet you control or an exchange deposit address."
        >
          <Destination
            value={destInput}
            onChange={setDestInput}
            connected={connection?.address}
            ownAccounts={[...allAccounts.map((a) => a.address), ...(connection ? [wirexAccountAddress(connection.address)] : [])]}
            onCheck={setDest}
          />
        </Section>

        <Section
          step={3}
          title="Send from each account"
          description="Each card is one Mass account on one network. Its button sends the ticked tokens to your destination in a single transaction. Your Mass Card balance appears under Base. Gas is paid by your wallet in the network's coin."
          aside={
            connection && (
              <div className="flex items-center gap-3">
                {total > 0 && (
                  <span className="font-title text-title-md tabular">
                    {formatUsd(total)}
                    <span className="ml-1 text-label-sm text-font-variant"> priced</span>
                  </span>
                )}
                <Button
                  variant="surface"
                  size="sm"
                  disabled={loading}
                  onClick={() => {
                    void discoverAll(connection.address);
                    void loadWirexCard(connection.address);
                  }}
                >
                  {loading ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Refresh all
                </Button>
              </div>
            )
          }
        >
          {!connection ? (
            <Card className="p-6 text-body-md text-font-variant">Connect your wallet to list your accounts.</Card>
          ) : (
            <div className="flex flex-col gap-8">
              <div className="flex flex-wrap items-center gap-2">
                {CHAINS.map((c) => {
                  const st = discovery.chains[c.id];
                  return (
                    <Chip
                      key={c.id}
                      active={withFunds(c.id)}
                      onClick={() => document.getElementById(`chain-${c.id}`)?.scrollIntoView({ behavior: 'smooth' })}
                      leading={<img src={c.icon} alt="" className="rounded-full" />}
                    >
                      {c.name}
                      {st?.status === 'loading' && <LoaderCircle className="size-3 animate-spin" />}
                      {st?.status === 'error' && <span className="text-danger">!</span>}
                    </Chip>
                  );
                })}
                <label className="ml-auto flex items-center gap-2 text-label-sm text-font-variant">
                  <input
                    type="checkbox"
                    checked={hideJunk}
                    onChange={(e) => setHideJunk(e.target.checked)}
                    className="accent-[var(--color-accent)]"
                  />
                  Hide dust & spam (under $1 or no price)
                </label>
                <label className="flex items-center gap-2 text-label-sm text-font-variant">
                  <input
                    type="checkbox"
                    checked={showEmpty}
                    onChange={(e) => setShowEmpty(e.target.checked)}
                    className="accent-[var(--color-accent)]"
                  />
                  Show networks without funds
                </label>
              </div>
              {failed.length > 0 && (
                <p className="rounded-button border-2 border-border bg-surface-danger p-3 text-body-md text-danger">
                  {failed.map((c) => CHAINS.find((x) => x.id === c.chainId)?.name).join(', ')} could not be checked. Funds there are
                  unknown, not zero.
                </p>
              )}
              {visibleChains.map((c) => (
                <div key={c.id} id={`chain-${c.id}`} className="scroll-mt-20">
                  {discovery.chains[c.id] ? (
                    <ChainPanel state={discovery.chains[c.id]} connection={connection} destination={destination} hideJunk={hideJunk} />
                  ) : null}
                </div>
              ))}
              <Card className="flex flex-col gap-2 p-4">
                <span className="text-label-md">Missing an account?</span>
                <span className="text-body-sm text-font-variant">
                  Mass accounts are found from your wallet address. If you know the address of another Mass account owned by this wallet,
                  add it here.
                </span>
                <div className="flex gap-2">
                  <Input
                    value={manualMsa}
                    onChange={(e) => setManualMsa(e.target.value)}
                    placeholder="0x… Mass account address"
                    className="h-10 font-mono text-body-md"
                  />
                  <Button
                    variant="surface"
                    size="sm"
                    disabled={!isAddress(manualMsa.trim())}
                    onClick={() => {
                      addManualAccount(manualMsa.trim() as `0x${string}`);
                      setManualMsa('');
                      CHAINS.forEach((ch) => discoverChain(ch.id, connection.address));
                    }}
                  >
                    Add
                  </Button>
                </div>
              </Card>
            </div>
          )}
        </Section>

        <Section
          title="Accounts held at partners"
          description="Perps and Predict funds are not in your Mass accounts. They are held by Hyperliquid and Polymarket, and are withdrawn on their side with the same wallet."
        >
          {connection ? (
            <OtherAccounts owner={connection.address} />
          ) : (
            <Card className="p-6 text-body-md text-font-variant">Connect your wallet to see these accounts.</Card>
          )}
          <Card className="flex flex-col gap-1 p-4 text-body-md text-font-variant">
            <span className="font-title text-label-md uppercase text-font">Solana</span>
            Solana funds sit directly in your Solana wallet (no smart account). Export the Solana key (Privy) or import your seed phrase
            into a Solana wallet such as Phantom or Solflare: the funds appear there.
          </Card>
        </Section>

        <Section title="Good to know">
          <div className="grid gap-3 md:grid-cols-2">
            <Faq q="Why does each account need its own transaction?">
              A Mass account is a smart contract on one network. Its tokens can only be moved by a call to that contract, on that network.
              Mass used to pay the network fees; here your wallet pays them, so keep a little ETH (or POL, BNB, AVAX) on each network where
              you have funds.
            </Faq>
            <Faq q="What exactly does the transaction do?">
              It asks your Mass account to run a short program: for each ticked token, read its balance and transfer all of it to your
              destination. If any transfer fails, everything is cancelled. It does nothing else: no approval, no swap.
            </Faq>
            <Faq q="What about savings and stocks?">
              They are tokens (vault shares, tokenized stocks) and are sent as they are. Redeem or sell them afterwards on the issuer's
              platform (Morpho, USD.AI, xStocks, Dinari) with the destination wallet.
            </Faq>
            <Faq q="How are tokens found?">
              Public token lists (CoinGecko) are checked against every account, plus the network explorer when it answers, plus tokens you
              add. “Find more tokens” scans the full transfer history of a network. A token missing from all of these can be added by
              contract address.
            </Faq>
          </div>
        </Section>

        <Section title="Network endpoints">
          <RpcSettings />
        </Section>
      </main>
      <footer className="border-t-2 border-border">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-3 px-4 py-6 text-body-sm text-font-variant">
          <span>Open-source recovery tool for Mass accounts. No backend, no tracking, no cookies.</span>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="hover:text-font">
            {REPO_URL.replace('https://', '')}
          </a>
        </div>
      </footer>
    </div>
  );
}

function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-2 p-4">
      <span className="font-title text-label-lg">{q}</span>
      <p className="text-body-md text-font-variant">{children}</p>
    </Card>
  );
}
