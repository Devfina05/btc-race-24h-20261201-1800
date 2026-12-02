# btc-race-24h-20261201-1800

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Devfina05/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Devfina05/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A paper-trading bot for the make.fun "Race a BTC trading bot live for 24 hours" bounty. It trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars, starting from $1,000 of paper money. Simulation only — no real money is ever traded.

## Strategy

Bitcoin trends in multi-hour waves, and on this replay the expensive mistake is churn: every round trip pays 4 bps of fee per side plus 2 bps of slippage plus pool price impact, so a bot that flips on every fast moving-average cross bleeds to death. This bot therefore trades rarely and only with the trend behind it.

It goes long, full size, in exactly two situations, both requiring a 120-bar uptrend underneath:

- **Breakout** — the close prints at or above the highest close of the previous 120 bars.
- **Dip-buy** — the close sits 0.5% under its 60-bar average while still above its 120-bar average.

It holds until one of three exits fires:

- **Trailing stop** — 1.0% under the best close since entry.
- **Hard stop** — 1.5% under the entry close.
- **Trend break** — the close falls 0.5% under the 120-bar average.

After an exit it waits 30 bars before entering again, so a stop-out is never re-bought at the same level a minute later. Long-only, no leverage, no clock, no randomness, no network — every decision is a pure integer function of the closes seen so far, so two runs on the same bars produce the same orders.

## Local results (frozen 24h dev window, 1,440 one-minute bars)

- Net PnL: about **+$37.8** on $1,000 paper (1 round trip, max drawdown ~1.1%)
- Buy-and-hold on the same window: +$25.3
- On the previous day's window (where buy-and-hold lost money): about +$3.0, max drawdown 2.3%

## Run it

The bot is `main.ts` (Node 22, standard library only) plus the vendored harness shim in `vendor/makefun-bars.ts`. Grade it locally with the competition kit:

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

## License

MIT
