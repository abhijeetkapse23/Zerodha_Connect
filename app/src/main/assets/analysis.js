/*
 * Stock verdict, market regime, swing trade plan and holding actions.
 *
 * Rules come from the Swing_Trading repo:
 *  - market regime: no new longs while NIFTY 50 is below its 200-day average
 *  - stop = 3 x ATR(14) below entry, target = 9 x ATR (3R), max hold 60 days
 *  - position size: risk 1% of capital per trade, max 20% of capital in one stock
 *  - momentum bot sell rule: weekly close below the 10-week average
 */
(function (root) {
  "use strict";
  const P = typeof module !== "undefined" ? require("./patterns.js") : root.Patterns;

  const VERDICTS = [
    [6, "Strong Bullish", "sbull"], [2, "Bullish", "bull"], [-1, "Neutral", "neu"],
    [-5, "Bearish", "bear"], [-Infinity, "Strong Bearish", "sbear"],
  ];
  const fmt = x => (x >= 1000 ? x.toFixed(0) : x.toFixed(2));
  const sgn = x => (x >= 0 ? "+" : "") + x.toFixed(1) + "%";

  function weeklyBelow10(candles) {
    // group daily candles by week (Monday date) and compare the latest weekly close to the 10-week average
    const weeks = [];
    let key = null;
    for (const k of candles) {
      const d = new Date(k.t.slice(0, 10) + "T00:00:00Z");
      const mon = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
      if (mon !== key) { weeks.push(k.c); key = mon; } else weeks[weeks.length - 1] = k.c;
    }
    if (weeks.length < 10) return null;
    const last10 = weeks.slice(-10), avg = last10.reduce((a, b) => a + b, 0) / 10;
    return { below: weeks[weeks.length - 1] < avg, avg };
  }

  /**
   * candles: daily (or intraday) candles, nifty: aligned NIFTY closes or null,
   * hits: patterns found (from Patterns.scan), opts: {capital, riskPct, regimeOk, holding:{qty, avg}}
   */
  function analyze(candles, nifty, hits, opts = {}) {
    const n = candles.length, i = n - 1;
    if (n < 30) return null;
    const ind = P.indicators(candles, nifty);
    const c = candles[i].c, x = k => ind[k][i];
    const sma50 = x("sma50"), sma200 = x("sma200"), sma50p = ind.sma50[i - 10];
    const rsi = x("rsi"), macd = x("macd"), sig = x("macd_signal"), rs = x("rs63"), atr = x("atr14");
    let hi52 = -Infinity;
    for (let k = Math.max(0, n - 252); k < n; k++) hi52 = Math.max(hi52, candles[k].h);
    const reasons = [];
    let score = 0;
    const add = (pts, text) => { score += pts; reasons.push({ text, good: pts > 0, bad: pts < 0 }); };

    // Trend
    if (isFinite(sma50)) add(c > sma50 ? 1 : -1, c > sma50 ? "Above 50-day average" : "Below 50-day average");
    if (isFinite(sma200)) add(c > sma200 ? 1 : -1, c > sma200 ? "Above 200-day average" : "Below 200-day average");
    if (isFinite(sma50) && isFinite(sma200)) add(sma50 > sma200 ? 1 : -1, sma50 > sma200 ? "50-DMA above 200-DMA (long-term uptrend)" : "50-DMA below 200-DMA (long-term downtrend)");
    if (isFinite(sma50) && isFinite(sma50p)) add(sma50 > sma50p ? 1 : -1, sma50 > sma50p ? "50-day average rising" : "50-day average falling");
    // Momentum
    if (isFinite(rsi)) {
      if (rsi >= 60) add(1, `RSI ${rsi.toFixed(0)}: strong momentum`);
      else if (rsi <= 40) add(-1, `RSI ${rsi.toFixed(0)}: weak momentum`);
      else reasons.push({ text: `RSI ${rsi.toFixed(0)}: neutral` });
      if (rsi >= 80) reasons.push({ text: "RSI above 80: overbought, avoid chasing", bad: true });
    }
    if (isFinite(macd) && isFinite(sig)) add(macd > sig ? 1 : -1, macd > sig ? "MACD above signal line" : "MACD below signal line");
    // Relative strength vs NIFTY (3 months)
    if (isFinite(rs)) add(rs > 0 ? 1 : -1, rs > 0 ? `Beating NIFTY by ${sgn(rs * 100)} over 3 months` : `Lagging NIFTY by ${sgn(rs * 100)} over 3 months`);
    // 52-week position
    if (n >= 200 && isFinite(hi52)) {
      const off = c / hi52 - 1;
      if (off >= -0.10) add(1, `Near 52-week high (${sgn(off * 100)})`);
      else if (off <= -0.40) add(-1, `Far below 52-week high (${sgn(off * 100)})`);
      else reasons.push({ text: `${sgn(off * 100)} from 52-week high` });
    }
    // Patterns
    const bull = hits.filter(h => h.side !== "bear"), bear = hits.filter(h => h.side === "bear");
    const bs = bull.reduce((a, h) => a + h.strength, 0), rs_ = bear.reduce((a, h) => a + h.strength, 0);
    const pp = Math.max(-3, Math.min(3, Math.round((bs - rs_) / 2)));
    if (bull.length) reasons.push({ text: "Bullish: " + bull.map(h => h.pattern).join(", "), good: true });
    if (bear.length) reasons.push({ text: "Bearish: " + bear.map(h => h.pattern).join(", "), bad: true });
    score += pp;

    const [, verdict, cls] = VERDICTS.find(([min]) => score >= min);
    const out = { score, verdict, cls, reasons, rsi, rs, atr, sma50, sma200, bullScore: bs, bearScore: rs_ };

    // Weekly rule
    const wk = weeklyBelow10(candles);
    out.weeklyBelow = wk ? wk.below : null;
    if (wk && wk.below) reasons.push({ text: "Weekly close below 10-week average (your momentum bot's sell rule)", bad: true });

    // Swing trade plan (bullish only)
    if (isFinite(atr) && atr > 0) {
      const capital = opts.capital || 100000, riskPct = (opts.riskPct || 1) / 100;
      const stop = c - 3 * atr, target = c + 9 * atr, perShare = 3 * atr;
      let qty = Math.floor((capital * riskPct) / perShare);
      qty = Math.max(0, Math.min(qty, Math.floor((capital * 0.2) / c)));
      out.plan = { entry: c, stop, target, qty, risk: qty * perShare, stopPct: (perShare / c) * 100, targetPct: (9 * atr / c) * 100 };
      // trailing stop for holdings: highest close of the last 20 days minus 3 x ATR
      let hc = -Infinity;
      for (let k = Math.max(0, n - 20); k < n; k++) hc = Math.max(hc, candles[k].c);
      out.trailStop = hc - 3 * atr;
    }
    // setup = bullish verdict + a bullish pattern today + not overextended + beating NIFTY (your bot's rs63 > 0) + market regime ok
    out.setup = (cls === "sbull" || cls === "bull") && bull.length > 0 && !(isFinite(rsi) && rsi >= 80) &&
      !(isFinite(rs) && rs <= 0) && opts.regimeOk !== false;

    // Holding action
    const hd = opts.holding;
    if (hd && hd.qty) {
      const ts = out.trailStop;
      let action, tone;
      if (isFinite(ts) && c < ts) { action = `Consider exit: closed below the 3×ATR trailing stop (₹${fmt(ts)})`; tone = "bad"; }
      else if (cls === "sbear") { action = "Consider reducing or exiting: strong bearish picture"; tone = "bad"; }
      else if (wk && wk.below && (cls === "bear" || cls === "neu")) { action = "Consider exit: weekly close below 10-week average (your bot's sell rule)"; tone = "bad"; }
      else if (cls === "bear") { action = `Caution: tighten stop to ₹${fmt(ts)}`; tone = "warn"; }
      else if (cls === "neu") { action = `Hold, stop at ₹${fmt(ts)}`; tone = "neu"; }
      else if (cls === "sbull" && opts.regimeOk !== false && !(rsi >= 80)) { action = `Hold, can add on dips. Trail stop ₹${fmt(ts)}`; tone = "good"; }
      else { action = `Hold: trend intact. Trail stop ₹${fmt(ts)}`; tone = "good"; }
      out.action = { text: action, tone };
    }
    return out;
  }

  function market(niftyCandles) {
    if (!niftyCandles || niftyCandles.length < 210) return null;
    const ind = P.indicators(niftyCandles, null), i = niftyCandles.length - 1, c = niftyCandles[i].c;
    const sma200 = ind.sma200[i], sma50 = ind.sma50[i], rsi = ind.rsi[i];
    const ch20 = c / niftyCandles[Math.max(0, i - 20)].c - 1;
    const regimeOk = c > sma200;
    let mood, text;
    if (regimeOk && c > sma50) { mood = "good"; text = "Uptrend: NIFTY above its 50 and 200-day averages. Your bot's rules allow new swing buys."; }
    else if (regimeOk) { mood = "warn"; text = "Pullback: NIFTY above its 200-day but below its 50-day average. Buy only the strongest setups, keep size small."; }
    else { mood = "bad"; text = "Downtrend: NIFTY below its 200-day average. Your bot's rule: no new long swing trades. Protect existing positions."; }
    return { c, sma50, sma200, rsi, ch20, regimeOk, mood, text };
  }

  const api = { analyze, market, weeklyBelow10, VERDICTS };
  if (typeof module !== "undefined") module.exports = api; else root.Analysis = api;
})(this);
