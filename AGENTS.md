# Mass Withdrawer: notes for agents

Static recovery page for Mass users (see README.md). It must keep working without any Mass server: no call to a Mass
API, no Mass SDK, no secret. Only public RPCs, public APIs (CoinGecko, DefiLlama, Blockscout, Hyperliquid, Polymarket)
and the user's wallet.

- Every third-party API is optional: the page must work with only a static host, an RPC and the wallet (README,
  "Without third-party APIs"). A failing API degrades the display, never hides funds: no price → nothing filtered.

- Code that moves funds: `src/lib/sweepProgram.ts` (HyVM bytecode), `src/lib/msa.ts` (accounts, calldata),
  `src/lib/send.ts` (simulation, sending), `src/lib/wirex.ts` and `src/lib/wirexSend.ts` (Mass Card: Kernel user
  operations, Wirex delay policy). Any change there needs `bun run test:fork` to pass.
- Account discovery: `src/lib/msa.ts` (salts) and `public/accounts/` (index of non-derivable accounts, `bun run accounts`).
- UI: React, Tailwind v4 tokens in `src/index.css` (Mass dark theme), components in `src/components/ui`. No native
  `<select>`: segmented controls or chips.
- Texts in the page: English, factual, no marketing.
- Checks before a commit: `bun run typecheck && bun run lint && bun run test && bun run test:fork && bun run build`.
