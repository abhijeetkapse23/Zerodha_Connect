/*
 * Bullish pattern detection on OHLCV candles.
 * candles: array of {t, o, h, l, c, v}, oldest first.
 */
(function (root) {
  "use strict";

  function rollingMean(arr, w, shift) {
    const out = new Array(arr.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      sum += arr[i];
      if (i >= w) sum -= arr[i - w];
      if (i >= w - 1) out[i] = sum / w;
    }
    if (!shift) return out;
    const s = new Array(arr.length).fill(NaN);
    for (let i = 1; i < arr.length; i++) s[i] = out[i - 1];
    return s;
  }

  function ema(arr, span) {
    const a = 2 / (span + 1), out = new Array(arr.length).fill(NaN);
    let prev = NaN;
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      if (!isFinite(x)) { out[i] = prev; continue; }
      prev = isFinite(prev) ? a * x + (1 - a) * prev : x;
      out[i] = prev;
    }
    return out;
  }

  function wilder(arr, n) {
    const a = 1 / n, out = new Array(arr.length).fill(NaN);
    let prev = NaN;
    for (let i = 0; i < arr.length; i++) {
      const x = arr[i];
      if (!isFinite(x)) { out[i] = prev; continue; }
      prev = isFinite(prev) ? a * x + (1 - a) * prev : x;
      out[i] = prev;
    }
    return out;
  }

  function indicators(cd) {
    const c = cd.map(k => k.c), v = cd.map(k => k.v);
    const body = cd.map(k => Math.abs(k.c - k.o));
    const e12 = ema(c, 12), e26 = ema(c, 26);
    const macd = c.map((_, i) => e12[i] - e26[i]);
    const gain = [NaN], loss = [NaN];
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1];
      gain.push(Math.max(d, 0)); loss.push(Math.max(-d, 0));
    }
    const ag = wilder(gain, 14), al = wilder(loss, 14);
    const rsi = c.map((_, i) => {
      if (!isFinite(al[i])) return NaN;
      if (al[i] === 0) return 100;
      return 100 - 100 / (1 + ag[i] / al[i]);
    });
    return {
      sma20: rollingMean(c, 20), sma50: rollingMean(c, 50), sma200: rollingMean(c, 200),
      ema9: ema(c, 9), ema21: ema(c, 21), macd, macd_signal: ema(macd, 9), rsi,
      vol_avg20: rollingMean(v, 20, true), body_avg10: rollingMean(body, 10, true),
    };
  }

  function Bars(cd, ind) {
    this.cd = cd; this.ind = ind;
    this.o = cd.map(k => k.o); this.h = cd.map(k => k.h);
    this.l = cd.map(k => k.l); this.c = cd.map(k => k.c); this.v = cd.map(k => k.v);
  }
  Bars.prototype = {
    body(i) { return Math.abs(this.c[i] - this.o[i]); },
    rng(i) { return this.h[i] - this.l[i]; },
    upper(i) { return this.h[i] - Math.max(this.o[i], this.c[i]); },
    lower(i) { return Math.min(this.o[i], this.c[i]) - this.l[i]; },
    green(i) { return this.c[i] > this.o[i]; },
    red(i) { return this.c[i] < this.o[i]; },
    mid(i) { return (this.o[i] + this.c[i]) / 2; },
    avgBody(i) { const v = this.ind.body_avg10[i]; return isFinite(v) && v > 0 ? v : Math.max(this.body(i), 1e-9); },
    priorDown(i, n = 5) { return i - 1 - n >= 0 && this.c[i - 1] < this.c[i - 1 - n]; },
    x(name, i) { return this.ind[name][i]; },
    maxHigh(a, b) { let m = -Infinity; for (let k = a; k < b; k++) m = Math.max(m, this.h[k]); return m; },
  };

  function crossedAbove(ap, an, bp, bn) {
    return [ap, an, bp, bn].every(isFinite) && ap <= bp && an > bn;
  }

  // ---- Candlestick ----
  const hammer = (b, i) => { const r = b.rng(i); return r > 0 && b.priorDown(i) && b.body(i) <= 0.35 * r && b.lower(i) >= 2 * Math.max(b.body(i), 0.05 * r) && b.upper(i) <= 0.15 * r; };
  const invertedHammer = (b, i) => { const r = b.rng(i); return r > 0 && b.priorDown(i) && b.body(i) <= 0.35 * r && b.upper(i) >= 2 * Math.max(b.body(i), 0.05 * r) && b.lower(i) <= 0.15 * r; };
  const dragonflyDoji = (b, i) => { const r = b.rng(i); return r > 0 && b.priorDown(i) && b.body(i) <= 0.1 * r && b.upper(i) <= 0.1 * r && b.lower(i) >= 0.6 * r; };
  const bullishEngulfing = (b, i) => { if (i < 1) return false; const p = i - 1; return b.red(p) && b.green(i) && b.o[i] <= b.c[p] && b.c[i] >= b.o[p] && b.body(i) > b.body(p) && b.priorDown(i); };
  const bullishHarami = (b, i) => { if (i < 1) return false; const p = i - 1; return b.red(p) && b.green(i) && b.body(p) >= b.avgBody(p) && b.o[i] >= b.c[p] && b.c[i] <= b.o[p] && b.body(i) <= 0.6 * b.body(p) && b.priorDown(i); };
  const piercingLine = (b, i) => { if (i < 1) return false; const p = i - 1; return b.red(p) && b.green(i) && b.body(p) >= b.avgBody(p) && b.o[i] < b.c[p] && b.c[i] > b.mid(p) && b.c[i] < b.o[p] && b.priorDown(i); };
  const morningStar = (b, i) => {
    if (i < 2) return false; const a = i - 2, m = i - 1;
    return b.red(a) && b.body(a) >= b.avgBody(a) && b.body(m) <= 0.4 * b.body(a) &&
      Math.max(b.o[m], b.c[m]) <= b.c[a] + 0.1 * b.body(a) && b.green(i) && b.c[i] > b.mid(a) && b.priorDown(a + 1);
  };
  const threeWhiteSoldiers = (b, i) => {
    if (i < 2) return false; const idx = [i - 2, i - 1, i];
    if (!idx.every(k => b.green(k))) return false;
    for (const k of idx) if (b.body(k) < 0.5 * b.avgBody(k) || b.upper(k) > 0.35 * Math.max(b.body(k), 1e-9)) return false;
    for (const [p, c] of [[i - 2, i - 1], [i - 1, i]]) if (!(b.c[c] > b.c[p] && b.o[p] <= b.o[c] && b.o[c] <= b.c[p])) return false;
    return true;
  };
  const tweezerBottom = (b, i) => { if (i < 1) return false; const p = i - 1; return b.red(p) && b.green(i) && Math.abs(b.l[i] - b.l[p]) <= 0.002 * b.c[i] && b.priorDown(i); };
  const bullishMarubozu = (b, i) => { const r = b.rng(i); return r > 0 && b.green(i) && b.body(i) >= 0.9 * r && b.body(i) >= 1.5 * b.avgBody(i); };

  // ---- Breakout ----
  const breakout20 = (b, i) => { if (i < 20) return false; const va = b.x("vol_avg20", i); return b.c[i] > b.maxHigh(i - 20, i) && isFinite(va) && va > 0 && b.v[i] >= 1.5 * va; };
  const high52w = (b, i) => i >= 250 && b.c[i] > b.maxHigh(i - 250, i);
  const insideBarBreakout = (b, i) => { if (i < 2) return false; const m = i - 2, n = i - 1; return b.h[n] <= b.h[m] && b.l[n] >= b.l[m] && b.c[i] > b.h[m] && b.green(i); };
  const volumeSurgeUp = (b, i) => { if (i < 1) return false; const va = b.x("vol_avg20", i); return isFinite(va) && va > 0 && b.v[i] >= 2 * va && b.green(i) && b.c[i] > b.c[i - 1]; };

  // ---- Indicator ----
  const goldenCross = (b, i) => i >= 1 && crossedAbove(b.x("sma50", i - 1), b.x("sma50", i), b.x("sma200", i - 1), b.x("sma200", i));
  const reclaim200 = (b, i) => i >= 1 && crossedAbove(b.c[i - 1], b.c[i], b.x("sma200", i - 1), b.x("sma200", i));
  const ema921 = (b, i) => i >= 1 && crossedAbove(b.x("ema9", i - 1), b.x("ema9", i), b.x("ema21", i - 1), b.x("ema21", i));
  const macdCross = (b, i) => i >= 1 && crossedAbove(b.x("macd", i - 1), b.x("macd", i), b.x("macd_signal", i - 1), b.x("macd_signal", i));
  const rsiBounce = (b, i) => { if (i < 1) return false; const p = b.x("rsi", i - 1), n = b.x("rsi", i); return isFinite(p) && isFinite(n) && p <= 30 && n > 30; };

  const PATTERNS = [
    ["Hammer", "Candlestick", 2, hammer, "Long lower wick after a decline: buyers rejected lower prices."],
    ["Inverted Hammer", "Candlestick", 1, invertedHammer, "Long upper wick after a decline: early buying attempt; needs confirmation."],
    ["Dragonfly Doji", "Candlestick", 2, dragonflyDoji, "Open ≈ close ≈ high with a long lower wick after a decline."],
    ["Bullish Engulfing", "Candlestick", 3, bullishEngulfing, "Green body fully engulfs the previous red body."],
    ["Bullish Harami", "Candlestick", 1, bullishHarami, "Small green body inside a large red body: selling losing steam."],
    ["Piercing Line", "Candlestick", 2, piercingLine, "Opens below prior close, closes above the midpoint of the prior red candle."],
    ["Morning Star", "Candlestick", 3, morningStar, "Red candle, small indecision candle, then strong green close."],
    ["Three White Soldiers", "Candlestick", 3, threeWhiteSoldiers, "Three strong green candles, each closing higher."],
    ["Tweezer Bottom", "Candlestick", 1, tweezerBottom, "Two candles with matching lows after a decline: support."],
    ["Bullish Marubozu", "Candlestick", 2, bullishMarubozu, "Large green candle with almost no wicks: strong buying."],
    ["20-Bar Breakout + Volume", "Breakout", 3, breakout20, "Close above the 20-candle high on ≥1.5× average volume."],
    ["52-Week High Breakout", "Breakout", 3, high52w, "Close above the 52-week high (daily timeframe)."],
    ["Inside Bar Breakout", "Breakout", 2, insideBarBreakout, "Breaks above a mother candle after an inside (contraction) bar."],
    ["Volume Surge Up", "Breakout", 2, volumeSurgeUp, "Green candle on ≥2× average volume, closing higher."],
    ["Golden Cross (50/200 SMA)", "Indicator", 3, goldenCross, "50 SMA crosses above 200 SMA."],
    ["Reclaimed 200 SMA", "Indicator", 2, reclaim200, "Price closes back above the 200 SMA."],
    ["EMA 9/21 Bullish Cross", "Indicator", 1, ema921, "9 EMA crosses above 21 EMA: short-term momentum turning up."],
    ["MACD Bullish Cross", "Indicator", 2, macdCross, "MACD line crosses above its signal line."],
    ["RSI Oversold Bounce", "Indicator", 2, rsiBounce, "RSI(14) crosses back above 30 from oversold."],
  ].map(([name, group, strength, fn, info]) => ({ name, group, strength, fn, info }));

  function scan(candles, selected, lookback = 1, includeForming = true) {
    if (!candles || candles.length < 30) return [];
    const cd = includeForming ? candles : candles.slice(0, -1);
    const ind = indicators(candles);
    const b = new Bars(cd, ind);
    const n = cd.length, sel = selected ? new Set(selected) : null, found = [];
    for (const p of PATTERNS) {
      if (sel && !sel.has(p.name)) continue;
      for (let ago = 0; ago < lookback; ago++) {
        const i = n - 1 - ago;
        if (i < 0) break;
        let hit = false;
        try { hit = p.fn(b, i); } catch (e) { hit = false; }
        if (hit) {
          found.push({ pattern: p.name, group: p.group, strength: p.strength, barsAgo: ago, t: cd[i].t, info: p.info });
          break;
        }
      }
    }
    return found;
  }

  const api = { PATTERNS, scan, indicators };
  if (typeof module !== "undefined") module.exports = api; else root.Patterns = api;
})(this);
