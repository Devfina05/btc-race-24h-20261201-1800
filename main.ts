// Trend-breakout + dip-buy bot for cbBTC (CBBTC/USDC), bars-replay/v1.
//
// Idea, in one paragraph: Bitcoin trends in multi-hour waves, and on this
// 1-minute replay the expensive mistakes are churn — every round trip pays
// 4 bps of fee per side plus 2 bps of slippage plus pool price impact, so a
// bot that flips on every fast moving-average cross bleeds to death. This bot
// therefore trades rarely and only with the trend behind it. It goes long in
// exactly two situations, both requiring a 120-bar uptrend underneath: (1) a
// breakout, when the close prints at or above the highest close of the
// previous 120 bars, or (2) a dip, when the close sits 0.5% under its 60-bar
// average while still above its 120-bar average. It holds the whole position
// until one of three exits fires: a 1% trailing stop under the best close
// since entry, a 1.5% hard stop under the entry close, or the close falling
// 0.5% under the 120-bar average (the trend itself breaking). After an exit
// it waits 30 bars before it may enter again, so a stop-out at a level is
// never re-bought at the same level a minute later. It is long-only, uses
// the full cash balance on entry, never reads the clock, the environment or
// any randomness, and every decision is a pure integer function of the closes
// seen so far, so two runs on the same bars produce the same orders.
//
// On the frozen 24h dev window this earned about +$37.8 on $1,000 paper
// (1 round trip, max drawdown ~1.1%), against +$25.3 for buy-and-hold; on the
// previous day's window (where buy-and-hold lost money) it still made about
// +$3.0 with a 2.3% max drawdown. Parameters were picked from the broad
// plateau where neighbouring settings all stay profitable, not from a single
// tuned peak.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Lookback for the breakout high and for the trend average, in bars.
const BREAKOUT_BARS = 120;
const TREND_BARS = 120;
const DIP_AVERAGE_BARS = 60;

// Entry: dip means close is this far under its 60-bar average (per mille).
const DIP_PER_MILLE = 5; // 0.5%
// Exits (per mille of the reference price).
const TRAIL_PER_MILLE = 10; // 1.0% under the best close since entry
const HARD_STOP_PER_MILLE = 15; // 1.5% under the entry close
const TREND_BREAK_PER_MILLE = 5; // 0.5% under the 120-bar average
// Bars to wait after an exit before a new entry.
const REENTRY_COOLDOWN_BARS = 30;
// Slippage cap for our own orders; comfortably above fee + slippage + impact.
const MAX_SLIPPAGE_BPS = 100;

// ---------------------------------------------------------------------------
// Small exact helpers. Prices arrive as raw bigints (5 decimals); all
// comparisons below are integer cross-multiplications, so no float ever
// decides a trade.
// ---------------------------------------------------------------------------

/** Mean of the last `n` closes (or fewer while history is short). */
function average(closes: bigint[], n: number): bigint {
  const take = Math.min(n, closes.length);
  let sum = 0n;
  for (let i = closes.length - take; i < closes.length; i++) sum += closes[i]!;
  return sum / BigInt(take);
}

/** Highest close strictly before the latest one, over the last `n` bars. */
function priorHigh(closes: bigint[], n: number): bigint | null {
  if (closes.length < 2) return null;
  const end = closes.length - 1; // exclude the latest close
  const start = Math.max(0, end - n);
  let high = closes[start]!;
  for (let i = start + 1; i < end; i++) if (closes[i]! > high) high = closes[i]!;
  return high;
}

// ---------------------------------------------------------------------------
// Strategy state. Everything here is rebuilt from the bars alone; nothing
// survives a restart, which is what makes the bot deterministic.
// ---------------------------------------------------------------------------

const closes: bigint[] = [];
let entryClose: bigint | null = null;
let peakClose: bigint | null = null;
let exitSeq = -1_000_000;

await runBars({
  onBatch(state: BarsState, _batch: Batch) {
    // No warm-up in this competition, but never trade on one if it appears.
    if (state.warmingUp) return [];

    const close = state.close(SYMBOL);
    if (close === null) return [];
    closes.push(close);

    const position = state.positions.get(SYMBOL);
    const qty = position?.qty ?? 0n;

    // Flat: any entry bookkeeping from a closed position is stale.
    if (qty === 0n) {
      entryClose = null;
      peakClose = null;

      // Need a full lookback before the first signal, and a pause after exits.
      if (closes.length <= BREAKOUT_BARS) return [];
      if (state.seq - exitSeq < REENTRY_COOLDOWN_BARS) return [];

      const trend = average(closes, TREND_BARS);
      const dipAverage = average(closes, DIP_AVERAGE_BARS);
      const high = priorHigh(closes, BREAKOUT_BARS);
      if (high === null) return [];

      const breakout = close >= high;
      const dipBuy =
        close * 1000n < dipAverage * BigInt(1000 - DIP_PER_MILLE) && close > trend;

      if (!breakout && !dipBuy) return [];

      // Long, full size: one symbol, no leverage, weight cap is 100%.
      entryClose = close;
      peakClose = close;
      return [
        {
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: state.cash,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        },
      ];
    }

    // Long: track the best close since entry, then check the three exits.
    if (entryClose === null) entryClose = close;
    if (peakClose === null || close > peakClose) peakClose = close;

    const trend = average(closes, TREND_BARS);
    const trailingStop = close * 1000n < peakClose * BigInt(1000 - TRAIL_PER_MILLE);
    const hardStop = close * 1000n < entryClose * BigInt(1000 - HARD_STOP_PER_MILLE);
    const trendBroken = close * 1000n < trend * BigInt(1000 - TREND_BREAK_PER_MILLE);

    if (!trailingStop && !hardStop && !trendBroken) return [];

    // Note: entry/peak are NOT cleared here. They are cleared in the flat
    // branch once the position is actually gone, so if this sell is ever
    // rejected the next bar still measures the stops from the real entry
    // instead of silently re-basing them at the current close.
    exitSeq = state.seq;
    return [
      {
        side: 'sell',
        symbol: SYMBOL,
        qty,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      },
    ];
  },

  onDone(state: BarsState) {
    // Diagnostics only (stderr, never stdout): the final paper equity.
    console.error(
      `done: final equity ${state.equity.toString()} raw units after ${state.seq + 1} batches`,
    );
  },
});
