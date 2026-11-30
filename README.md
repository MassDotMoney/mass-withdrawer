# Mass Withdrawer

A static web page that lets a Mass user move the funds held in their Mass accounts to an address of their choice,
without any Mass server. It runs in the browser, reads public blockchain RPCs and sends transactions signed by the
user's own wallet. It keeps working if Mass stops operating.

## What it does

1. **Wallet.** The user connects the wallet that owns their Mass accounts (browser extension, EIP-6963). Users who log
   in to Mass with Google or Apple export their key from Privy first (button in the page, or Mass's export page).
2. **Destination.** One address for all networks. The page checks its format and checksum, refuses the user's own Mass
   accounts and warns when it is a smart contract on some network.
3. **Accounts.** On 8 networks (Base, Arbitrum, Ethereum, Optimism, Polygon, BNB Chain, Avalanche, Ink), the page lists
   every Mass Smart Account (MSA) of the wallet, with its tokens, amounts, logos and USD value.
4. **Send.** Each account has one button that sends all ticked tokens to the destination in one transaction, after a
   simulation and a review dialog (tokens, fee, destination). Gas is paid by the wallet.
5. **Partners.** Perps (Hyperliquid) and Predict (Polymarket) funds are not in MSAs: the page shows what it can read
   from their public APIs and links to their own websites, where the same wallet works.
6. **Card.** The Mass Card balance (Wirex) is listed under Base with the other accounts and withdrawn to the
   destination with Wirex's on-chain two-step flow (see "The card withdrawal").

## How accounts are found

An MSA is a CREATE2 proxy deployed by the Mass factory `0xAd34595D990fc06f02424278ee7e707564DFBCED` (same address on
every network). Its address depends only on the owner and a salt. Mass uses 11 fixed salts (main account, stocks,
savings, deposit accounts...), see `massSalts` in `src/lib/msa.ts`. The page computes the 11 addresses with the
factory's `computePredictedAddressSmartAccount` on each network, for the current factory and the two legacy ones.

Accounts created in 2023-2024 by the legacy factories (`0x509B…1dc1`, `0x4F5d…226C`) often used other salts. They are
listed in `public/accounts/<chainId>.json`, built by `bun run accounts` from the factories' public creation events.
That file also keeps the few current-factory accounts found with an unknown salt. Coverage on 2026-11-26:

| Network | Legacy factories | Index |
| --- | --- | --- |
| Arbitrum, Optimism, Polygon, Avalanche | deployed, used | complete (scanned with public RPCs) |
| Base | deployed, never used (0 creation events, checked on Blockscout) | complete |
| Ethereum, Ink | not deployed | complete |
| BNB Chain | `0x4F5d…` deployed | not scanned: no free public RPC serves these logs. Accounts from the legacy factories were created between 2023-10 and 2024-04 (Arbitrum dates); judged not worth it. `RPC_56=… bun run accounts 56` fills it in |

When an index is missing or incomplete, the page says so on that network. A user can always add an account by address.

An account that received funds but was never deployed is shown with an "Activate" button: it calls the factory's
`create(salt, owner)` (anyone can call it), then the funds can be sent.

## How tokens are found

Without an indexer, a page cannot list "every token ever received" cheaply. It combines:

- the CoinGecko token list of each network (live, with a snapshot in `public/tokenlists/` as fallback), checked
  against each account with Multicall3 `balanceOf` (about 19,000 tokens);
- the network's Blockscout explorer, when it answers;
- tokens the user adds by contract address;
- on demand ("Find more tokens"), a scan of every ERC20 `Transfer` log received by the accounts since the Mass factory
  was deployed. Public RPCs limit log ranges, so this takes minutes and can be stopped and resumed; a private RPC
  (settings at the bottom of the page) makes it much faster.

Prices come from DefiLlama (`coins.llama.fi`, prices with a confidence under 0.8 are ignored); logos from CoinGecko,
then Trust Wallet's GitHub assets. "Hide dust & spam" (on by default) hides, and does not send, tokens worth under $1
and tokens without a price, except on activated stocks and savings accounts (vault shares and tokenized stocks often
have no price) and tokens added by hand. With the filter off, unpriced tokens are shown but start unticked. When
DefiLlama does not answer, nothing is hidden or unticked (see below).

## Without third-party APIs

The page must keep working as long as a static host serves it and the networks run, even if every API it uses today
has disappeared. Only the blockchain itself is required; everything else is optional:

| Dependency | Used for | When it fails |
| --- | --- | --- |
| Public RPCs (`src/config/chains.ts`) | reading accounts and balances | each network falls back to the next RPC, then to the connected wallet's own RPC ("Read through my wallet" switches the wallet to that network). A custom RPC can also be set per network |
| CoinGecko token lists | which tokens to check | the snapshot in `public/tokenlists/` is used |
| Blockscout | extra tokens | ignored; "Find more tokens" (RPC logs only) and manual add remain |
| DefiLlama prices | USD values, dust filter | values shown as "No price", every token shown and ticked, a warning on the network |
| CoinGecko / Trust Wallet logos | token logos | initials |
| Hyperliquid / Polymarket APIs | partner balances | an error is shown; the links to their sites stay |
| Privy | key export for Google / Apple logins | broken if Privy or Mass's Privy app goes away (Privy Home is the fallback) |

Bundled in the build: the account index (`public/accounts/`), the token-list snapshot, fonts, icons and network
logos, the sweep program. Network calls without a response time out (RPC 20 s, APIs 15 s).

Not covered: a network whose public RPCs all disappear and that the wallet does not know either (set a custom RPC);
`wallet_addEthereumChain` proposes the RPC URLs of `src/config/chains.ts` when the wallet lacks a network; explorer
links.

Tested on 2026-11-27 with CoinGecko, DefiLlama, Blockscout, Hyperliquid, Polymarket, GitHub assets and every public
Arbitrum RPC blocked in the browser: Arbitrum accounts were read through the wallet, all tokens shown and ticked with
the prices warning.

## The transaction

The owner calls `executeHyVMCall(program)` on the MSA. The MSA delegatecalls the public HyVM
(`0x27D2d4B8A8829D0FDe95F8FdD937061aFE94924e`), which runs `program` with the MSA as `address(this)`. The program is
built in `src/lib/sweepProgram.ts` (hand-assembled, about 100 lines):

- for each token: `balanceOf(this)`, then `transfer(destination, balance)` if the balance is not zero;
- then sends the native coin left in the account, if any (accounts from the legacy factories do not wrap it into
  WETH; current ones do, before running the program);
- any failure reverts everything. No approval, no swap, no other call.

Before signing, the page checks that the account's on-chain owner is the connected wallet and that its HyVM is one of
the two Mass uses (`0x27D2…` now, `0x97B2…` for accounts of the first factory), then simulates the call. If one token makes the transfer fail, the page finds it, unticks it and lets the
user send the rest.

## The card withdrawal

The card balance sits in a Wirex smart account on Base: a ZeroDev Kernel v3.1 account whose signer is the user's
wallet, created by the Wirex SDK with the ECDSA validator of the wallet at index 0 (factory
`0xaac5…E419`). Its address is computed in the page (`wirexAccountAddress`). Its root validator is a permission whose
policy is Wirex's `ExecutionDelayPolicy` (resolved from the Wirex ContractRegistry `0xAFa6…aae4`). The policy only lets
a token leave the account after a request and a delay (3 seconds on Base, request valid 10 minutes;
docs.wirexapp.com/docs/retail-withdrawals). The page runs that flow without any Wirex or Mass server:

1. **Plan.** For each token held: WUSD/WEUR → `withdraw(amount)` (unwrap 1:1, amount rounded down to a whole unit of
   the 6-decimal base token) then `transfer(destination)` of USDC/EURC, in one batch; a loose USDC/EURC/USDT →
   `transfer(destination)`. Each batch gets the nonce Wirex's SDK would use (custom 2-byte key from the call data), so
   the policy can match it. Each withdrawal is simulated first (eth_call from the EntryPoint).
2. **Request.** One user operation of the account calls `ExecutionDelayPolicy.request(account, nonce, callData)` for
   every withdrawal. A request already recorded and not expired is reused (reloading the page in between is fine).
3. **Withdrawal.** After the delay, one user operation per withdrawal, with that exact call data and nonce.

Each user operation is signed by the wallet (a `personal_sign` of the user operation hash, prefixed with `0xff` for
the permission validator). There is no bundler and no paymaster: the wallet itself sends `EntryPoint.handleOps`
(v0.7, `0x0000…a032`) on Base, the operations carry a zero gas price, so the account pays nothing and the wallet pays
the gas in ETH. Each `handleOps` is simulated before signing the transaction, and each operation's result is checked
in the receipt.

## Limits

- **Privy (Google / Apple login).** The export uses Privy's SDK with Mass's Privy app id. It depends on Privy and on
  Mass's Privy app staying active; the page's origin must be allowed in that app. Privy Home (home.privy.io) is the
  fallback.
- **Card.** The withdrawal depends on Wirex's policy contract on Base staying as it is (it is upgradeable). A card
  account that was never set up (no policy installed) is shown but not handled.
- **Solana.** Solana funds are in the user's own Solana wallet: export the key (Privy) or import the seed phrase into
  a Solana wallet.
- **Public RPCs** can be slow, rate-limited or down. Errors are shown per network ("unknown", never "zero"), the
  connected wallet's RPC is the last fallback, and each network accepts a custom RPC URL, stored in the browser only.

## Development

```bash
bun install
bun run dev
```

Checks:

```bash
bun run typecheck
bun run lint
bun run test
bun run test:fork
```

`test:fork` runs the sweep against the real contracts on local Anvil forks of Base, Ethereum and Arbitrum (Foundry
required): current and legacy accounts, native coin, USDT (no return value), a token whose transfer returns false, and a
caller that is not the owner. It also sets up a card account on a Base fork the way the Wirex SDK does for Mass, funds
it with WUSD and USDC, and withdraws both through the request and the delay (and checks that a withdrawal without
request is refused). Nothing is sent to a public network.

Data snapshots (committed, refresh from time to time):

```bash
bun run tokenlists
bun run accounts
```

## Deployment

GitHub Pages, from `.github/workflows/pages.yml`: on each push to `master`, it runs the checks and the fork tests,
builds and publishes `dist/`. In the repository settings, Pages › Source must be "GitHub Actions". The page uses
relative paths, so it also works from any static host or from a local copy of `dist/` (served over http).

## License

MIT
