/*
 * Pattern backtest, using the Swing_Trading repo's rules:
 *  - signal on the CLOSE of day i, entry at the OPEN of day i+1
 *  - exit at the close N trading days later (N = 5, 20, 60)
 *  - 0.30% round-trip cost on every trade
 *  - edge = pattern's average return minus the AVERAGE DAY's return (same stocks, same period),
 *    so a rising market doesn't make every pattern look good
 *  - robust = at least 30 signals, positive edge in BOTH halves of the period, t-stat >= 2
 *  - everything also reported for "NIFTY above its 200-day average" days only
 */
(function (root) {
  "use strict";
  const P = typeof module !== "undefined" ? require("./patterns.js") : root.Patterns;
  const HORIZONS = [5, 20, 60];
  const COST = 0.003;
  const SUBSETS = ["all", "h1", "h2", "reg", "regH1", "regH2"];

  const blank = () => ({ n: 0, sum: 0, sq: 0, win: 0 });
  function newStats(names) {
    const s = {};
    for (const nm of names.concat(["__base"])) {
      s[nm] = {};
      for (const h of HORIZONS) { s[nm][h] = {}; for (const k of SUBSETS) s[nm][h][k] = blank(); }
    }
    return s;
  }
  function add(acc, r) { acc.n++; acc.sum += r; acc.sq += r * r; if (r > 0) acc.win++; }

  /**
   * Add one stock's history to `stats`.
   * candles: [{t,o,h,l,c,v}], nifty: aligned NIFTY closes, testFrom/split: "YYYY-MM-DD".
   */
  function addStock(stats, candles, nifty, testFrom, split, names) {
    const n = candles.length;
    let from = candles.findIndex(k => k.t >= testFrom);
    if (from < 0 || n < 60) return 0;
    from = Math.max(from, 1);
    const { signals, regime } = P.signals(candles, nifty, from, 5, names);

    const record = (bucket, i) => {
      const entry = candles[i + 1].o;
      if (!(entry > 0)) return;
      const second = candles[i].t >= split, reg = regime[i];
      for (const h of HORIZONS) {
        if (i + h >= n) continue;
        const r = candles[i + h].c / entry - 1 - COST;
        const b = bucket[h];
        add(b.all, r); add(second ? b.h2 : b.h1, r);
        if (reg) { add(b.reg, r); add(second ? b.regH2 : b.regH1, r); }
      }
    };
    for (let i = from; i < n - 1; i++) record(stats.__base, i);
    for (const nm of names) for (const i of signals[nm]) if (i < n - 1) record(stats[nm], i);
    return 1;
  }

  function summarize(stats, horizon, regimeOnly) {
    const k = regimeOnly ? "reg" : "all", k1 = regimeOnly ? "regH1" : "h1", k2 = regimeOnly ? "regH2" : "h2";
    const mean = a => (a.n ? a.sum / a.n : NaN);
    const base = stats.__base[horizon];
    const bm = mean(base[k]), b1 = mean(base[k1]), b2 = mean(base[k2]);
    const rows = [];
    for (const nm in stats) {
      if (nm === "__base") continue;
      const s = stats[nm][horizon], a = s[k];
      const m = mean(a);
      const sd = a.n > 1 ? Math.sqrt(Math.max(0, (a.sq - a.n * m * m) / (a.n - 1))) : NaN;
      // bearish patterns are "right" when the stock does WORSE than an average day
      const bear = (P.PATTERNS.find(p => p.name === nm) || {}).side === "bear", sg = bear ? -1 : 1;
      const edge = sg * (m - bm), e1 = sg * (mean(s[k1]) - b1), e2 = sg * (mean(s[k2]) - b2);
      const t = a.n > 1 && sd > 0 ? edge / (sd / Math.sqrt(a.n)) : NaN;
      const robust = a.n >= 30 && s[k1].n >= 10 && s[k2].n >= 10 && e1 > 0 && e2 > 0 && t >= 2;
      let tested = 0;
      if (a.n >= 15 && edge > 0) tested = robust ? 3 : t >= 1 ? 2 : 1;
      const win = a.n ? (bear ? (a.n - a.win) / a.n : a.win / a.n) : NaN;   // bearish: share that fell
      rows.push({ name: nm, side: bear ? "bear" : "bull", n: a.n, win, avg: m, edge, e1, e2, n1: s[k1].n, n2: s[k2].n, t, robust, tested });
    }
    // patterns with enough data first (best edge on top), "few signals" at the bottom
    rows.sort((x, y) => ((y.n >= 15) - (x.n >= 15)) || ((y.n ? y.edge : -1) - (x.n ? x.edge : -1)));
    return { base: { n: base[k].n, avg: bm, win: base[k].n ? base[k].win / base[k].n : NaN }, rows };
  }

  /** Align NIFTY closes to a stock's candle dates (forward-filled). */
  function alignNifty(candles, niftyCandles) {
    if (!niftyCandles || !niftyCandles.length) return null;
    const out = new Array(candles.length);
    let j = 0, last = NaN;
    for (let i = 0; i < candles.length; i++) {
      const t = candles[i].t;
      while (j < niftyCandles.length && niftyCandles[j].t <= t) { last = niftyCandles[j].c; j++; }
      out[i] = last;
    }
    return out;
  }

  const api = { HORIZONS, COST, newStats, addStock, summarize, alignNifty };
  if (typeof module !== "undefined") module.exports = api; else root.Backtest = api;
})(this);
