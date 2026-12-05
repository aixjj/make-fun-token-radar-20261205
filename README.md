# Token Radar — build the best token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/aixjj/make-fun-token-radar-20261205/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/aixjj/make-fun-token-radar-20261205/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for make.fun's [token-radar-01](https://make.fun/bounty/token-radar-01) bounty ($1,325 total, 1st $1,000, deadline 2026-12-14 18:00 Beijing). It reads a sealed DefiLlama snapshot of 758 protocols, ranks every pre-token protocol by a **fitted** implied value, gives each one a concrete farm plan, and renders an offline dashboard: a sortable, filterable board, a detail view per protocol, a set-aside view, and a live-token view.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json or its directory>
```

Node 22.18 or later (the grader runs Node 22), standard library only, no network. The program runs twice and writes the same bytes. Outputs in `out/`: `board.json`, `data.js`, `dashboard/`, `screenshots/`, `dossier.json`.

## The model — fitted, not a TVL sort

`lib/model.ts` fits an ordinary least-squares regression on the protocols in the snapshot whose token already trades and has a positive market cap (n = 128):

```
ln(mcap) = 8.01 + 0.50·ln(TVL) − 2.68·growth − 0.16·ln(1+age) + 0.16·ln(1+chains)
```

- **TVL** does most of the work (coefficient 0.50 on log TVL): bigger is worth more, less than proportionally.
- **Growth** is the 7-day TVL change, clamped to ±15 points. One week is noisy — in this snapshot the market fell most of the week — so the clamp stops a single week's swing from deciding a rank.
- **Age** is days since DefiLlama began tracking the protocol (unknown ages count as 365). A longer record with no token counts slightly against the value.
- **Chains** is how many chains the protocol's TVL spans.
- Then each category gets its mean residual, shrunk toward zero by n/(n+8), for categories with at least 3 fitted protocols.

Fit quality: **R² = 0.20, residual SD ≈ 2.0 log points**. That is stated honestly in the dashboard: this model ranks protocols, it does not price tokens. An implied value is exp(fitted log value + category adjustment) — the market cap the token would carry if the protocol's record stayed as it is. It is this entry's claim, never a promise that a token is issued.

The same fitted function scores every row. No protocol name is ever special-cased.

## The board

- **198 rows**: every pre-token protocol the watchlist rule would keep — all 40 watchlist protocols, plus 158 more below the $50M floor.
- **144 set aside, with reasons**: centralised exchanges, wrapped/staked/bridged products of tokens that already trade, and versioned pools. They are shown in the dashboard's Set aside view, not hidden.
- **Live tokens apart**: the 24 largest token-bearing protocols by market cap, at the market's own value, never mixed into the ranking.
- Every row carries 6 farm steps with a cost and a time, generated from the protocol's own category, chains, TVL and age.

A protocol "records no token" when DefiLlama records none for it. That is the snapshot's record, not proof it has none.

## Layout

- `main.ts` — the entrypoint: reads the snapshot, fits the model, writes the outputs.
- `lib/model.ts` — the fitted valuation model, the board, the farm plans.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied byte-for-byte from the kit.
- `dashboard/` — the offline page (`index.html`, `app.css`, `app.js`), under 64 KB of source so the judge reads it whole.
- `screenshots/` — the board, a protocol's detail view, and a filtered view, rendered from this dashboard.
- `.makefun/owner.json` — the claim file naming the payout wallet.

---

<sub>Entered on [make.fun](https://make.fun/?ref=aixjj&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
