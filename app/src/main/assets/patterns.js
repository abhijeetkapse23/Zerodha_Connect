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

  function indicators(cd, nifty) {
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
    // --- from Swing_Trading bot/indicators.py ---
    const n = c.length, h = cd.map(k => k.h), l = cd.map(k => k.l);
    const mask = (arr, m) => arr.map((x, i) => (i < m - 1 ? NaN : x));
    const tr = c.map((_, i) => i === 0 ? h[0] - l[0] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
    const pdm = [0], mdm = [0];
    for (let i = 1; i < n; i++) {
      const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
      pdm.push(up > dn && up > 0 ? up : 0); mdm.push(dn > up && dn > 0 ? dn : 0);
    }
    const atr = mask(wilder(tr, 14), 14), pS = mask(wilder(pdm, 14), 14), mS = mask(wilder(mdm, 14), 14);
    const dx = c.map((_, i) => {
      const pdi = 100 * pS[i] / atr[i], mdi = 100 * mS[i] / atr[i];
      return pdi + mdi === 0 ? NaN : 100 * Math.abs(pdi - mdi) / (pdi + mdi);
    });
    let firstDx = dx.findIndex(isFinite);
    const adx = new Array(n).fill(NaN);
    if (firstDx >= 0) {
      const sm = wilder(dx.slice(firstDx), 14);
      for (let i = 0; i < sm.length; i++) if (i >= 13) adx[firstDx + i] = sm[i];
    }
    const ag2 = mask(wilder(gain, 2), 3), al2 = mask(wilder(loss, 2), 3);
    const rsi2 = c.map((_, i) => !isFinite(al2[i]) ? NaN : al2[i] === 0 ? 100 : 100 - 100 / (1 + ag2[i] / al2[i]));
    const hh20 = c.map((_, i) => { if (i < 20) return NaN; let m = -Infinity; for (let k = i - 20; k < i; k++) m = Math.max(m, h[k]); return m; });
    const nif = nifty || null;
    const rs63 = c.map((_, i) => {
      if (!nif || i < 63 || !isFinite(nif[i]) || !isFinite(nif[i - 63])) return NaN;
      return (c[i] / c[i - 63] - 1) - (nif[i] / nif[i - 63] - 1);
    });
    const nsma200 = nif ? rollingMean(nif.map(x => (isFinite(x) ? x : NaN)), 200) : null;
    const regime = c.map((_, i) => !!(nif && isFinite(nsma200[i]) && nif[i] > nsma200[i]));
    return {
      atr14: atr, adx14: adx, ema200: mask(ema(c, 200), 200), rsi2, hh20_prev: hh20,
      vol20: rollingMean(v, 20), rs63, regime,
      sma20: rollingMean(c, 20), sma50: rollingMean(c, 50), sma200: rollingMean(c, 200),
      ema9: ema(c, 9), ema21: ema(c, 21), macd, macd_signal: ema(macd, 9), rsi,
      vol_avg20: rollingMean(v, 20, true), body_avg10: rollingMean(body, 10, true),
    };
  }

  function Bars(cd, ind, nif) {
    this.cd = cd; this.ind = ind; this.nif = nif || null;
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
    priorUp(i, n = 5) { return i - 1 - n >= 0 && this.c[i - 1] > this.c[i - 1 - n]; },
    minLow(a, b) { let m = Infinity; for (let k = a; k < b; k++) m = Math.min(m, this.l[k]); return m; },
    x(name, i) { return this.ind[name][i]; },
    maxHigh(a, b) { let m = -Infinity; for (let k = a; k < b; k++) m = Math.max(m, this.h[k]); return m; },
  };

  function crossedAbove(ap, an, bp, bn) {
    return [ap, an, bp, bn].every(isFinite) && ap <= bp && an > bn;
  }
  function crossedBelow(ap, an, bp, bn) {
    return [ap, an, bp, bn].every(isFinite) && ap >= bp && an < bn;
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

  // ---- Bearish mirrors (warnings / exit signals) ----
  const shootingStar = (b, i) => { const r = b.rng(i); return r > 0 && b.priorUp(i) && b.body(i) <= 0.35 * r && b.upper(i) >= 2 * Math.max(b.body(i), 0.05 * r) && b.lower(i) <= 0.15 * r; };
  const hangingMan = (b, i) => { const r = b.rng(i); return r > 0 && b.priorUp(i) && b.body(i) <= 0.35 * r && b.lower(i) >= 2 * Math.max(b.body(i), 0.05 * r) && b.upper(i) <= 0.15 * r; };
  const gravestoneDoji = (b, i) => { const r = b.rng(i); return r > 0 && b.priorUp(i) && b.body(i) <= 0.1 * r && b.lower(i) <= 0.1 * r && b.upper(i) >= 0.6 * r; };
  const bearishEngulfing = (b, i) => { if (i < 1) return false; const p = i - 1; return b.green(p) && b.red(i) && b.o[i] >= b.c[p] && b.c[i] <= b.o[p] && b.body(i) > b.body(p) && b.priorUp(i); };
  const bearishHarami = (b, i) => { if (i < 1) return false; const p = i - 1; return b.green(p) && b.red(i) && b.body(p) >= b.avgBody(p) && b.o[i] <= b.c[p] && b.c[i] >= b.o[p] && b.body(i) <= 0.6 * b.body(p) && b.priorUp(i); };
  const darkCloud = (b, i) => { if (i < 1) return false; const p = i - 1; return b.green(p) && b.red(i) && b.body(p) >= b.avgBody(p) && b.o[i] > b.c[p] && b.c[i] < b.mid(p) && b.c[i] > b.o[p] && b.priorUp(i); };
  const eveningStar = (b, i) => {
    if (i < 2) return false; const a = i - 2, m = i - 1;
    return b.green(a) && b.body(a) >= b.avgBody(a) && b.body(m) <= 0.4 * b.body(a) &&
      Math.min(b.o[m], b.c[m]) >= b.c[a] - 0.1 * b.body(a) && b.red(i) && b.c[i] < b.mid(a) && b.priorUp(a + 1);
  };
  const threeBlackCrows = (b, i) => {
    if (i < 2) return false; const idx = [i - 2, i - 1, i];
    if (!idx.every(k => b.red(k))) return false;
    for (const k of idx) if (b.body(k) < 0.5 * b.avgBody(k) || b.lower(k) > 0.35 * Math.max(b.body(k), 1e-9)) return false;
    for (const [p, c] of [[i - 2, i - 1], [i - 1, i]]) if (!(b.c[c] < b.c[p] && b.o[p] >= b.o[c] && b.o[c] >= b.c[p])) return false;
    return true;
  };
  const tweezerTop = (b, i) => { if (i < 1) return false; const p = i - 1; return b.green(p) && b.red(i) && Math.abs(b.h[i] - b.h[p]) <= 0.002 * b.c[i] && b.priorUp(i); };
  const bearishMarubozu = (b, i) => { const r = b.rng(i); return r > 0 && b.red(i) && b.body(i) >= 0.9 * r && b.body(i) >= 1.5 * b.avgBody(i); };
  const breakdown20 = (b, i) => { if (i < 20) return false; const va = b.x("vol_avg20", i); return b.c[i] < b.minLow(i - 20, i) && isFinite(va) && va > 0 && b.v[i] >= 1.5 * va; };
  const low52w = (b, i) => i >= 250 && b.c[i] < b.minLow(i - 250, i);
  const insideBarBreakdown = (b, i) => { if (i < 2) return false; const m = i - 2, n = i - 1; return b.h[n] <= b.h[m] && b.l[n] >= b.l[m] && b.c[i] < b.l[m] && b.red(i); };
  const volumeSurgeDown = (b, i) => { if (i < 1) return false; const va = b.x("vol_avg20", i); return isFinite(va) && va > 0 && b.v[i] >= 2 * va && b.red(i) && b.c[i] < b.c[i - 1]; };
  const deathCross = (b, i) => i >= 1 && crossedBelow(b.x("sma50", i - 1), b.x("sma50", i), b.x("sma200", i - 1), b.x("sma200", i));
  const lost200 = (b, i) => i >= 1 && crossedBelow(b.c[i - 1], b.c[i], b.x("sma200", i - 1), b.x("sma200", i));
  const ema921Bear = (b, i) => i >= 1 && crossedBelow(b.x("ema9", i - 1), b.x("ema9", i), b.x("ema21", i - 1), b.x("ema21", i));
  const macdBear = (b, i) => i >= 1 && crossedBelow(b.x("macd", i - 1), b.x("macd", i), b.x("macd_signal", i - 1), b.x("macd_signal", i));
  const rsiOverboughtDrop = (b, i) => { if (i < 1) return false; const p = b.x("rsi", i - 1), n = b.x("rsi", i); return isFinite(p) && isFinite(n) && p >= 70 && n < 70; };

  // ---- Strategies from Swing_Trading bot/strategies.py ----
  const momentumBreakout = (b, i) => {
    const x = k => b.x(k, i);
    return isFinite(x("hh20_prev")) && b.c[i] > x("hh20_prev") && b.v[i] > 1.5 * x("vol20") &&
      x("adx14") > 20 && b.c[i] > x("ema200") && x("rs63") > 0 && x("regime");
  };
  const rsi2Dip = (b, i) => b.c[i] > b.x("sma200", i) && b.x("rsi2", i) < 5 && b.x("rs63", i) > 0 && b.x("regime", i);

  // ---- Chart patterns from Swing_Trading legacy/ scanners ----
  const CP = typeof module !== "undefined" ? require("./chartpatterns.js") : root.ChartPatterns;
  const chart = key => (b, i) => CP.breakoutAt(key, b, i);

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
    ["Momentum Breakout (Swing bot)", "Strategy", 3, momentumBreakout, "New 20-day high on 1.5× volume, ADX > 20, above 200 EMA, beating NIFTY over 3 months, NIFTY above its 200-DMA.", true],
    ["RSI-2 Dip in Leader", "Strategy", 2, rsi2Dip, "Stock above 200-DMA and beating NIFTY has an extreme 1–3 day dip (RSI-2 < 5), NIFTY above its 200-DMA.", true],
    ["Cup & Handle Breakout", "Chart pattern", 2, chart("cup"), "Close above the cup rim on ≥1.4× volume after a 10–35% cup and a shallow handle.", true],
    ["VCP Breakout", "Chart pattern", 2, chart("vcp"), "Minervini volatility contraction: 2–4 shrinking pullbacks, then a pivot breakout on volume.", true],
    ["Bull Flag Breakout", "Chart pattern", 2, chart("flag"), "≥12% pole, tight quiet flag (≤7% dip), then a breakout on ≥1.5× volume.", true],
    ["Ascending Triangle Breakout", "Chart pattern", 2, chart("asc"), "Flat resistance with rising lows, broken on ≥1.5× volume after a prior uptrend.", true],
    ["Double Bottom Breakout", "Chart pattern", 2, chart("dbl"), "Two similar lows (W shape), close above the neckline on ≥1.4× volume.", true],
    ["Inverted Head & Shoulders", "Chart pattern", 2, chart("ihs"), "Three lows with the middle deepest, close above the neckline on ≥1.5× volume.", true],
  ].map(([name, group, strength, fn, info, dailyOnly]) => ({ name, group, strength, fn, info, dailyOnly: !!dailyOnly, side: "bull" }));

  const BEARISH = [
    ["Shooting Star", "Bearish candle", 2, shootingStar, "After a rise, a long upper wick: buyers pushed up but sellers drove it back down."],
    ["Hanging Man", "Bearish candle", 1, hangingMan, "Hammer shape after a rise: selling pressure appearing. Needs confirmation."],
    ["Gravestone Doji", "Bearish candle", 2, gravestoneDoji, "Open ≈ close ≈ low with a long upper wick after a rise: rejection of higher prices."],
    ["Bearish Engulfing", "Bearish candle", 3, bearishEngulfing, "After a rise, a red body fully covers the previous green body. Sellers took over."],
    ["Bearish Harami", "Bearish candle", 1, bearishHarami, "Small red body inside a large green one: buying is losing steam."],
    ["Dark Cloud Cover", "Bearish candle", 2, darkCloud, "Opens above the prior close, then closes below the middle of the prior green candle."],
    ["Evening Star", "Bearish candle", 3, eveningStar, "Big green candle, small indecision candle, then a strong red close: 3-bar top."],
    ["Three Black Crows", "Bearish candle", 3, threeBlackCrows, "Three strong red candles in a row, each closing lower."],
    ["Tweezer Top", "Bearish candle", 1, tweezerTop, "Two candles with matching highs after a rise: resistance."],
    ["Bearish Marubozu", "Bearish candle", 2, bearishMarubozu, "Large red candle with almost no wicks: sellers in control all day."],
    ["20-Bar Breakdown + Volume", "Breakdown", 3, breakdown20, "Close below the 20-candle low on ≥1.5× average volume."],
    ["52-Week Low Breakdown", "Breakdown", 3, low52w, "Close below the 52-week low (daily timeframe)."],
    ["Inside Bar Breakdown", "Breakdown", 2, insideBarBreakdown, "Breaks below a mother candle after an inside bar."],
    ["Volume Surge Down", "Breakdown", 2, volumeSurgeDown, "Red candle on ≥2× average volume, closing lower. Often big holders selling."],
    ["Death Cross (50/200 SMA)", "Bearish indicator", 3, deathCross, "50 SMA crosses below 200 SMA: long-term trend turning down."],
    ["Lost 200 SMA", "Bearish indicator", 2, lost200, "Price closes below the 200 SMA."],
    ["EMA 9/21 Bearish Cross", "Bearish indicator", 1, ema921Bear, "9 EMA crosses below 21 EMA: short-term momentum turning down."],
    ["MACD Bearish Cross", "Bearish indicator", 2, macdBear, "MACD line crosses below its signal line."],
    ["RSI Overbought Drop", "Bearish indicator", 2, rsiOverboughtDrop, "RSI(14) falls back below 70 from overbought."],
  ].map(([name, group, strength, fn, info]) => ({ name, group, strength, fn, info, dailyOnly: name.startsWith("52-Week"), side: "bear" }));
  PATTERNS.push(...BEARISH);

  function scan(candles, selected, lookback = 1, includeForming = true, nifty = null, strengths = null) {
    if (!candles || candles.length < 30) return [];
    const cd = includeForming ? candles : candles.slice(0, -1);
    const ind = indicators(candles, nifty);
    const b = new Bars(cd, ind, nifty);
    const n = cd.length, sel = selected ? new Set(selected) : null, found = [];
    for (const p of PATTERNS) {
      if (sel && !sel.has(p.name)) continue;
      for (let ago = 0; ago < lookback; ago++) {
        const i = n - 1 - ago;
        if (i < 0) break;
        let hit = false;
        try { hit = p.fn(b, i); } catch (e) { hit = false; }
        if (hit) {
          const st = strengths && strengths[p.name] != null ? strengths[p.name] : p.strength;
          found.push({ pattern: p.name, group: p.group, strength: st, barsAgo: ago, t: cd[i].t, info: p.info, side: p.side });
          break;
        }
      }
    }
    return found;
  }

  /**
   * Every bar where each pattern fired (for backtesting). Uses only data up to each bar.
   * cooldown: ignore repeat signals of the same pattern within N bars.
   */
  function signals(candles, nifty, fromIndex, cooldown = 5, selected = null) {
    const ind = indicators(candles, nifty), b = new Bars(candles, ind, nifty);
    const out = {}, last = {};
    const pats = PATTERNS.filter(p => !selected || selected.includes(p.name));
    for (const p of pats) { out[p.name] = []; last[p.name] = -1e9; }
    for (let i = Math.max(fromIndex, 1); i < candles.length; i++) {
      for (const p of pats) {
        if (i - last[p.name] <= cooldown) continue;
        let hit = false;
        try { hit = p.fn(b, i); } catch (e) { hit = false; }
        if (hit) { out[p.name].push(i); last[p.name] = i; }
      }
    }
    return { signals: out, regime: ind.regime };
  }

  const api = { PATTERNS, scan, indicators, signals };
  if (typeof module !== "undefined") module.exports = api; else root.Patterns = api;
})(this);
