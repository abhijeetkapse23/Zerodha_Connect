/*
 * Chart-pattern detectors ported line-for-line from the Swing_Trading repo
 * (legacy/cup_handle.py, vcp.py, bull_flag.py, asc_triangle.py, double_bottom.py, ihs.py).
 *
 * Every detector receives arrays for the last WINDOW (260) bars ending at "today"
 * (o, c, h, l, v, nif) and returns {mode: "Breakout"|"Watchlist", entry, sl, target, ...} or null.
 * Python negative slices are written out as explicit index ranges.
 */
(function (root) {
  "use strict";
  const WINDOW = 260;
  const MIN_TURNOVER = 100000000; // Rs 10 Cr average daily turnover

  // ---------- numpy-like helpers over half-open ranges [s, e) ----------
  function mean(a, s, e) { s = Math.max(0, s); let t = 0; for (let k = s; k < e; k++) t += a[k]; return t / (e - s); }
  function max(a, s, e) { s = Math.max(0, s); let m = -Infinity; for (let k = s; k < e; k++) if (a[k] > m) m = a[k]; return m; }
  function min(a, s, e) { s = Math.max(0, s); let m = Infinity; for (let k = s; k < e; k++) if (a[k] < m) m = a[k]; return m; }
  function argmax(a, s, e) { let m = -Infinity, at = 0; for (let k = s; k < e; k++) if (a[k] > m) { m = a[k]; at = k - s; } return at; }
  function argmin(a, s, e) { let m = Infinity, at = 0; for (let k = s; k < e; k++) if (a[k] < m) { m = a[k]; at = k - s; } return at; }

  function liquid(c, v) { const n = c.length; return mean(v, n - 50, n) * c[n - 1] >= MIN_TURNOVER; }

  // ---------- scipy.signal.find_peaks(x, distance, prominence) ----------
  function findPeaks(x, distance, prominence) {
    const n = x.length;
    let peaks = [];
    let i = 1;
    const iMax = n - 1;
    while (i < iMax) {
      if (x[i - 1] < x[i]) {
        let ahead = i + 1;
        while (ahead < iMax && x[ahead] === x[i]) ahead++;
        if (x[ahead] < x[i]) {
          peaks.push(Math.floor((i + ahead - 1) / 2));
          i = ahead;
        }
      }
      i++;
    }
    if (distance && peaks.length > 1) {
      const d = Math.ceil(distance), keep = peaks.map(() => true);
      const order = peaks.map((_, k) => k).sort((a, b) => x[peaks[a]] - x[peaks[b]]);
      for (let r = order.length - 1; r >= 0; r--) {
        const j = order[r];
        if (!keep[j]) continue;
        for (let k = j - 1; k >= 0 && peaks[j] - peaks[k] < d; k--) keep[k] = false;
        for (let k = j + 1; k < peaks.length && peaks[k] - peaks[j] < d; k++) keep[k] = false;
      }
      peaks = peaks.filter((_, k) => keep[k]);
    }
    if (prominence != null) {
      peaks = peaks.filter(p => {
        const xp = x[p];
        let leftMin = xp;
        for (let k = p; k >= 0 && x[k] <= xp; k--) if (x[k] < leftMin) leftMin = x[k];
        let rightMin = xp;
        for (let k = p; k < n && x[k] <= xp; k++) if (x[k] < rightMin) rightMin = x[k];
        return xp - Math.max(leftMin, rightMin) >= prominence;
      });
    }
    return peaks;
  }

  // =====================================================================
  // Cup & Handle
  // =====================================================================
  function cupHandle(o, c, h, l, v) {
    const n = c.length;
    if (n < 210) return null;
    if (c[n - 1] <= mean(c, n - 200, n)) return null;
    if (!liquid(c, v)) return null;
    const volAvg = mean(v, n - 51, n - 1);
    if (volAvg <= 0) return null;

    for (const W of [60, 90, 120, 150]) {
      const off = n - 1 - W;
      if (off < 0) continue;
      const leftIdx = off + argmax(h, off, n - 1), leftPx = h[leftIdx];
      if ((n - 1) - leftIdx < 35) continue;
      const botIdx = leftIdx + argmin(l, leftIdx, n - 1), botPx = l[botIdx];
      if ((n - 1) - botIdx < 5) continue;
      const rightIdx = botIdx + argmax(h, botIdx, n - 1), rightPx = h[rightIdx];

      if (Math.abs(leftPx - rightPx) / leftPx > 0.08) continue;
      const depth = (leftPx - botPx) / leftPx;
      if (!(0.10 <= depth && depth <= 0.35)) continue;
      const cupLen = Math.max(rightIdx - leftIdx, 1), pos = (botIdx - leftIdx) / cupLen;
      if (!(0.25 <= pos && pos <= 0.75)) continue;
      const handleLen = (n - 1) - rightIdx;
      if (!(5 <= handleLen && handleLen <= 25)) continue;
      const handleLow = min(l, rightIdx, n - 1);
      const handleDepth = (rightPx - handleLow) / rightPx;
      if (!(0 < handleDepth && handleDepth <= depth / 3.0)) continue;
      if (handleLow < botPx + 0.5 * (leftPx - botPx)) continue;

      let mode = null;
      if (c[n - 1] > rightPx && c[n - 2] <= rightPx && v[n - 1] >= 1.40 * volAvg) mode = "Breakout";
      else if (rightPx * (1 - 0.04) <= c[n - 1] && c[n - 1] <= rightPx) mode = "Watchlist";
      if (!mode) continue;
      const entry = mode === "Breakout" ? c[n - 1] : rightPx;
      if (entry > rightPx * 1.05) continue;
      const sl = handleLow * 0.995, risk = entry - sl;
      if (risk <= 0 || !(0.02 <= risk / entry && risk / entry <= 0.10)) continue;
      return { mode, entry, sl, target: entry + 2.0 * risk, resistance: rightPx };
    }
    return null;
  }

  // =====================================================================
  // VCP (Minervini volatility contraction)
  // =====================================================================
  function vcpContractions(h, l, end, lookback, minSwing) {
    const s = Math.max(0, end - lookback), len = end - s;
    if (len < 20) return null;
    const base = argmax(h, s, end);
    if (base > len - 10) return null;
    let state = -1, curLow = l[s + base], curHigh = h[s + base];
    const highs = [curHigh], lows = [];
    for (let i = base + 1; i < len; i++) {
      const H = h[s + i], L = l[s + i];
      if (state === -1) {
        if (L < curLow) curLow = L;
        else if (H > curLow * (1 + minSwing)) { lows.push(curLow); state = 1; curHigh = H; }
      } else {
        if (H > curHigh) curHigh = H;
        else if (L < curHigh * (1 - minSwing)) { highs.push(curHigh); state = -1; curLow = L; }
      }
    }
    if (state === -1) lows.push(curLow);
    const np = Math.min(highs.length, lows.length);
    if (np < 2) return null;
    const con = [];
    for (let i = 0; i < np; i++) con.push((highs[i] - lows[i]) / highs[i]);
    return [con, highs[np - 1], lows[np - 1]];
  }

  function vcp(o, c, h, l, v, nif) {
    const n = c.length;
    if (n < 260) return null;
    const sma50 = mean(c, n - 50, n), sma150 = mean(c, n - 150, n), sma200 = mean(c, n - 200, n);
    const sma200_1m = mean(c, n - 220, n - 20);
    const hi52 = max(h, n - 252, n), lo52 = min(l, n - 252, n);
    if (!(c[n - 1] > sma50 && sma50 > sma150 && sma150 > sma200)) return null;
    if (sma200 <= sma200_1m) return null;
    if (c[n - 1] < 0.75 * hi52 || c[n - 1] < 1.30 * lo52) return null;
    if (!liquid(c, v)) return null;
    if (!nif || !isFinite(nif[n - 1]) || !isFinite(nif[n - 252])) return null;
    if ((c[n - 1] - c[n - 252]) / c[n - 252] < (nif[n - 1] - nif[n - 252]) / nif[n - 252]) return null;

    const m = vcpContractions(h, l, n - 1, 150, 0.035);
    if (!m) return null;
    const [con, pivot, recentLow] = m;
    if (!(2 <= con.length && con.length <= 4)) return null;
    if (con[0] > 0.35 || con[con.length - 1] > 0.08) return null;
    for (let i = 1; i < con.length; i++) if (con[i] > con[i - 1] * 0.85) return null;

    const vol50 = mean(v, n - 51, n - 1);
    if (vol50 <= 0) return null;
    let mode = null;
    if (c[n - 1] > pivot && c[n - 2] <= pivot && v[n - 1] >= 1.40 * vol50) mode = "Breakout";
    else if (pivot * (1 - 0.04) <= c[n - 1] && c[n - 1] <= pivot && mean(v, n - 6, n - 1) < 0.85 * vol50) mode = "Watchlist";
    if (!mode) return null;
    const entry = mode === "Breakout" ? c[n - 1] : pivot;
    if (entry > pivot * 1.05) return null;
    const sl = recentLow * 0.995, risk = entry - sl;
    if (risk <= 0 || !(0.015 <= risk / entry && risk / entry <= 0.08)) return null;
    return { mode, entry, sl, target: entry + 2.5 * risk, resistance: pivot };
  }

  // =====================================================================
  // Bull Flag
  // =====================================================================
  function bullFlag(o, c, h, l, v) {
    const n = c.length;
    if (n < 210) return null;
    const sma50 = mean(c, n - 50, n), sma200 = mean(c, n - 200, n), sma50_1m = mean(c, n - 70, n - 20);
    if (c[n - 1] < sma50 || sma50 < sma200 || sma50 <= sma50_1m) return null;
    if (!liquid(c, v)) return null;
    const vol50 = mean(v, n - 51, n - 1);
    if (vol50 <= 0) return null;

    for (let flagLen = 3; flagLen <= 15; flagLen++) {
      const peak = (n - 2) - flagLen;
      if (peak < 1) continue;
      const polePeak = h[peak];
      const ps = Math.max(0, peak - 12);
      const start = ps + argmin(l, ps, peak), startPx = l[start];
      if (polePeak < max(h, start, n - 1)) continue;
      const gain = (polePeak - startPx) / startPx;
      if (gain < 0.12) continue;
      let up = 0;
      for (let j = start; j <= peak; j++) if (c[j] > o[j]) up++;
      if (up < 3) continue;
      let maxBar = -Infinity;
      for (let j = Math.max(start, 1); j <= peak; j++) {
        const b = Math.min(l[j], c[j - 1]);
        maxBar = Math.max(maxBar, (h[j] - b) / b);
      }
      if (maxBar > gain * 0.65) continue;
      if (peak + 1 >= n - 1) continue;
      const flagLow = min(l, peak + 1, n - 1), flagRes = max(h, peak + 1, n - 1);
      if ((polePeak - flagLow) / polePeak > 0.07) continue;
      const poleVol = mean(v, start, peak + 1), flagVol = mean(v, peak + 1, n - 1);
      if (flagVol >= poleVol) continue;

      let mode = null;
      if (c[n - 1] > flagRes && v[n - 1] >= 1.50 * vol50) mode = "Breakout";
      else if (flagRes * (1 - 0.03) <= c[n - 1] && c[n - 1] <= flagRes && flagVol < vol50) mode = "Watchlist";
      if (!mode) continue;
      const entry = mode === "Breakout" ? c[n - 1] : flagRes;
      if (entry > flagRes * 1.05) continue;
      const sl = flagLow * 0.99, risk = entry - sl;
      if (risk <= 0 || !(0.015 <= risk / entry && risk / entry <= 0.09)) continue;
      return { mode, entry, sl, target: entry + (polePeak - startPx), resistance: flagRes };
    }
    return null;
  }

  // =====================================================================
  // Ascending Triangle
  // =====================================================================
  function ascTriangle(o, c, h, l, v) {
    const n = c.length;
    if (n < 210) return null;
    const rng = h[n - 1] - l[n - 1];
    if (rng <= 0 || (h[n - 1] - c[n - 1]) / rng > 0.25) return null;
    const volAvg = mean(v, n - 21, n - 1);
    if (volAvg <= 0 || v[n - 1] < 1.5 * volAvg) return null;
    if (c[n - 1] <= mean(c, n - 200, n)) return null;
    if (!liquid(c, v)) return null;

    for (const W of [30, 45, 60, 90]) {
      const off = n - 1 - W;
      if (off < 0) continue;
      const sh = h.slice(off, n - 1), sl_ = l.slice(off, n - 1);
      const res = max(sh, 0, sh.length);
      const pk = findPeaks(sh, 4, res * 0.01);
      const touches = pk.filter(p => sh[p] >= res * (1 - 0.015));
      if (touches.length < 2 || touches[touches.length - 1] - touches[0] < 10) continue;
      const lw = findPeaks(sl_.map(x => -x), 4, res * 0.01);
      if (lw.length < 2) continue;
      const lv = lw.map(p => sl_[p]);
      let rising = true;
      for (let k = 0; k < lv.length - 1; k++) if (!(lv[k + 1] - lv[k] > -0.005 * lv[k])) { rising = false; break; }
      if (!rising) continue;
      if (lv[lv.length - 1] < lv[0] * (1 + 0.03)) continue;
      const startH = res - lv[0], endH = res - lv[lv.length - 1];
      if (startH < 0.04 * res || endH > 0.70 * startH) continue;
      const firstI = Math.min(touches[0], lw[0]), lastI = Math.max(touches[touches.length - 1], lw[lw.length - 1]);
      if (lastI - firstI < 15 || (W - lastI) > 15) continue;
      if (c[n - 1] <= res || c[n - 2] > res || c[n - 1] > res * (1 + 0.05)) continue;
      const ps = Math.max(0, off - 120);
      if (off - ps <= 0) continue;
      const pm = min(l, ps, off);
      if ((res - pm) / pm < 0.15) continue;
      const entry = c[n - 1], sl = lv[lv.length - 1] * 0.995, risk = entry - sl;
      if (risk <= 0 || !(0.02 <= risk / entry && risk / entry <= 0.12)) continue;
      const target = entry + 2.0 * risk;
      const past = h.slice(Math.max(0, n - 252), n - 1);
      const pk2 = findPeaks(past, 5, entry * 0.02);
      if (pk2.some(p => past[p] > entry * 1.01 && past[p] < target)) continue;
      return { mode: "Breakout", entry, sl, target, resistance: res };
    }
    return null;
  }

  // =====================================================================
  // Double Bottom
  // =====================================================================
  function doubleBottom(o, c, h, l, v) {
    const n = c.length;
    if (n < 210) return null;
    const sma200 = mean(c, n - 200, n), sma50 = mean(c, n - 50, n);
    if (!(c[n - 1] > sma200 || sma50 > sma200 * 0.98)) return null;
    if (!liquid(c, v)) return null;
    const vol50 = mean(v, n - 51, n - 1);
    if (vol50 <= 0) return null;

    const K = 5, valleys = [], peaks = [];
    for (let i = K; i < (n - 1) - K; i++) {
      if (l[i] < min(l, i - K, i) && l[i] < min(l, i + 1, i + K + 1)) {
        if (c[i] > l[i] * 1.01 && max(h, i, i + K) > l[i] * 1.02) valleys.push([i, l[i]]);
      }
    }
    for (let i = 50 + K; i < (n - 15) - K; i++) {
      if (h[i] > max(h, i - K, i) && h[i] >= max(h, i + 1, i + K + 1)) peaks.push([i, h[i]]);
    }
    if (valleys.length < 2 || !peaks.length) return null;

    const ordered = peaks.slice().sort((a, b) => b[0] - a[0]).slice(0, 10);
    for (const [pIdx, pPx] of ordered) {
      const b1c = valleys.filter(x => pIdx - 80 < x[0] && x[0] < pIdx);
      const b2c = valleys.filter(x => pIdx < x[0] && x[0] < pIdx + 60);
      if (!b1c.length || !b2c.length) continue;
      const [b1, b1Px] = b1c[b1c.length - 1], [b2, b2Px] = b2c[0];
      if (pPx < max(h, b1, b2 + 1)) continue;
      // structure
      const lb = pIdx - b1, rb = b2 - pIdx;
      if (lb < 10 || rb < 10) continue;
      if (Math.min(lb, rb) / Math.max(lb, rb) < 0.70) continue;
      const lh = (pPx - b1Px) / b1Px, rh = (pPx - b2Px) / b2Px;
      if (Math.min(lh, rh) / Math.max(lh, rh) < 0.75) continue;
      if (Math.abs(b1Px - b2Px) / Math.max(b1Px, b2Px) > 0.04) continue;

      const avgB = (b1Px + b2Px) / 2, wDepth = (pPx - avgB) / pPx;
      if (!(0.08 <= wDepth && wDepth <= 0.35)) continue;
      if (b2 + 1 < n - 1 && max(h, b2 + 1, n - 1) > pPx * 1.02) continue;

      const volRatio = v[n - 1] / vol50;
      const ce = Math.min(b2 + 10, n - 1), clen = ce - b2;
      const dryUp = clen >= 5 && mean(v, b2, ce) < vol50 * 0.85;
      let mode = null;
      if (c[n - 1] > pPx && c[n - 2] <= pPx && volRatio >= 1.40) mode = "Breakout";
      else if (pPx * (1 - 0.035) <= c[n - 1] && c[n - 1] <= pPx && dryUp) mode = "Watchlist";
      if (!mode) continue;
      const entry = mode === "Breakout" ? c[n - 1] : pPx;
      if (entry > pPx * 1.05) continue;
      const rets = [];
      for (let k = n - 21; k < n - 1; k++) rets.push((c[k + 1] - c[k]) / c[k]);
      const mu = rets.reduce((a, b) => a + b, 0) / rets.length;
      const dailyVol = Math.sqrt(rets.reduce((a, b) => a + (b - mu) * (b - mu), 0) / rets.length);
      const sl = Math.max(b2Px * (1 - 0.02 - dailyVol), min(l, n - 15, n) * 0.98), risk = entry - sl;
      if (risk <= 0 || !(0.015 <= risk / entry && risk / entry <= 0.09)) continue;
      let target = pPx + (pPx - avgB);
      if (entry > pPx) target += (entry - pPx) * 0.5;
      if ((target - entry) / risk < 1.50) continue;
      return { mode, entry, sl, target, resistance: pPx };
    }
    return null;
  }

  // =====================================================================
  // Inverted Head & Shoulders
  // =====================================================================
  function ihs(o, c, h, l, v) {
    const n = c.length;
    if (n < 252) return null;
    const rng = h[n - 1] - l[n - 1];
    if (rng <= 0 || (h[n - 1] - c[n - 1]) / rng > 0.25) return null;
    const volAvg = mean(v, n - 21, n - 1);
    if (volAvg <= 0 || v[n - 1] < 1.5 * volAvg) return null;
    if (!liquid(c, v)) return null;
    if (c[n - 1] > 0.85 * max(h, n - 252, n)) return null;

    const w = 90, off = n - w, cw = c.slice(off);
    const prom = mean(cw, 0, cw.length) * 0.02;
    const lows = findPeaks(cw.map(x => -x), 5, prom), highs = findPeaks(cw, 5, prom);
    if (lows.length < 3 || highs.length < 2) return null;

    for (let st = lows.length - 3; st > Math.max(-1, lows.length - 5); st--) {
      const L = lows[st], H = lows[st + 1], R = lows[st + 2];
      if (!(cw[H] < cw[L] && cw[H] < cw[R])) continue;
      if ((Math.min(cw[L], cw[R]) - cw[H]) / cw[H] < 0.03) continue;
      if (Math.abs(cw[L] - cw[R]) / cw[L] > 0.06) continue;
      if ((R - L) < 15 || (w - 1 - R) > 15) continue;
      const p1 = highs.filter(p => L < p && p < H), p2 = highs.filter(p => H < p && p < R);
      if (!p1.length || !p2.length) continue;
      const a = p1.reduce((best, p) => cw[p] > cw[best] ? p : best, p1[0]);
      const b = p2.reduce((best, p) => cw[p] > cw[best] ? p : best, p2[0]);
      const slope = (cw[b] - cw[a]) / (b - a);
      const neckLast = cw[a] + slope * ((w - 1) - a), neckPrev = cw[a] + slope * ((w - 2) - a);
      if (c[n - 1] <= neckLast || c[n - 2] > neckPrev * 1.01 || c[n - 1] > neckLast * (1 + 0.05)) continue;
      const Hg = H + off, Lg = L + off, Rg = R + off;
      const ps = Math.max(0, Lg - 150);
      if (Lg - ps <= 0) continue;
      const pmax = max(h, ps, Lg), decline = (pmax - c[Hg]) / pmax;
      if (decline < 0.20) continue;
      const entry = c[n - 1], sl = min(l, Math.max(0, Rg - 2), Math.min(n, Rg + 3)) * 0.995, risk = entry - sl;
      if (risk <= 0 || !(0.02 <= risk / entry && risk / entry <= 0.12)) continue;
      const target = entry + 2.0 * risk;
      const past = h.slice(Math.max(0, n - 252), n - 3);
      const pk = findPeaks(past, 5, entry * 0.02);
      if (pk.some(p => past[p] > entry * 1.01 && past[p] < target)) continue;
      return { mode: "Breakout", entry, sl, target, resistance: neckLast };
    }
    return null;
  }

  // Volume pre-checks: a breakout is impossible without them, so the backtest can skip
  // the heavy detector on quiet days (results are identical).
  function volPre(v, i, bars, mult) {
    let t = 0;
    for (let k = i - bars; k < i; k++) t += v[k];
    return v[i] >= mult * (t / bars);
  }

  const DETECTORS = {
    cup: { fn: cupHandle, pre: (b, i) => volPre(b.v, i, 50, 1.40), minBars: 210 },
    vcp: { fn: vcp, pre: (b, i) => volPre(b.v, i, 50, 1.40), minBars: 260 },
    flag: { fn: bullFlag, pre: (b, i) => volPre(b.v, i, 50, 1.50), minBars: 210 },
    asc: { fn: ascTriangle, pre: (b, i) => volPre(b.v, i, 20, 1.5), minBars: 210 },
    dbl: { fn: doubleBottom, pre: (b, i) => volPre(b.v, i, 50, 1.40), minBars: 210 },
    ihs: { fn: ihs, pre: (b, i) => volPre(b.v, i, 20, 1.5), minBars: 252 },
  };

  /** Run detector `key` on the WINDOW bars ending at bar i of a Bars object; true on a fresh breakout. */
  function breakoutAt(key, b, i) {
    const d = DETECTORS[key];
    const n = Math.min(WINDOW, i + 1);
    if (n < d.minBars || i < 51 || !d.pre(b, i)) return false;
    const s = i + 1 - n, e = i + 1;
    const r = d.fn(b.o.slice(s, e), b.c.slice(s, e), b.h.slice(s, e), b.l.slice(s, e), b.v.slice(s, e),
      b.nif ? b.nif.slice(s, e) : null);
    return !!(r && r.mode === "Breakout");
  }

  const api = { cupHandle, vcp, bullFlag, ascTriangle, doubleBottom, ihs, findPeaks, breakoutAt, DETECTORS, WINDOW };
  if (typeof module !== "undefined") module.exports = api; else root.ChartPatterns = api;
})(this);
