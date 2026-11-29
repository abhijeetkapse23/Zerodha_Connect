/* App logic: UI, scanning loop, results, chart. */
(function () {
  "use strict";
  const { Kite, Store, loadIndex, mergeLiveDaily, marketOpen, istNow, hasNative } = window.KiteLib;
  const BTE = window.Backtest, AN = window.Analysis;
  const money = x => "₹" + (Math.abs(x) >= 1000 ? Math.round(x).toLocaleString("en-IN") : x.toFixed(2));
  const P = window.Patterns;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const DAYS = { day: 420, "60minute": 120, "30minute": 90, "15minute": 45, "5minute": 15 };

  // Detailed explanations shown in the Guide tab
  const GUIDE = {
    "52-Week High Breakout": ["inv", "Price closes above its highest level of the past year. No past sellers are waiting above, which often starts a strong long-term move."],
    "Golden Cross (50/200 SMA)": ["inv", "The 50-day average crosses above the 200-day average. A classic sign that a long-term uptrend is starting. Slow but reliable."],
    "Reclaimed 200 SMA": ["inv", "Price closes back above the 200-day average, the line many investors use to separate healthy stocks from weak ones."],
    "20-Bar Breakout + Volume": ["inv", "Close above the highest high of the last 20 candles on at least 1.5× normal volume, showing real buying interest."],
    "Bullish Engulfing": ["", "After a fall, a green candle completely covers the previous red candle. Buyers have taken over."],
    "Morning Star": ["", "Three candles after a fall: a big red one, a small indecision candle, then a strong green one closing above the middle of the red one."],
    "Hammer": ["", "After a fall, a small body with a long lower wick. Sellers pushed the price down but buyers pushed it back up by the close."],
    "Piercing Line": ["", "After a red candle, the next opens lower but closes above the middle of the red candle."],
    "Dragonfly Doji": ["", "Open, close and high are almost the same with a long lower wick. Strong rejection of lower prices."],
    "Three White Soldiers": ["", "Three strong green candles in a row, each closing higher. Steady, sustained buying."],
    "Bullish Marubozu": ["", "A big green candle with almost no wicks. Buyers were in control from open to close."],
    "Volume Surge Up": ["", "A green candle on at least 2× normal volume, closing higher. Often big investors buying."],
    "MACD Bullish Cross": ["", "The MACD line crosses above its signal line: momentum is turning upward."],
    "RSI Oversold Bounce": ["", "RSI(14) climbs back above 30 after being oversold: the selling may be exhausted."],
    "Bullish Harami": ["", "A small green candle inside a large red one. Selling is slowing down. Wait for confirmation."],
    "Tweezer Bottom": ["", "Two candles with the same low after a fall, showing a support level. Weak on its own."],
    "Inverted Hammer": ["st", "After a fall, a long upper wick: an early buying attempt. Needs the next candle to confirm."],
    "Inside Bar Breakout": ["st", "Price breaks above a big candle after a quiet, narrow day. Better suited to short-term trading."],
    "EMA 9/21 Bullish Cross": ["st", "The 9 EMA crosses above the 21 EMA. A fast, short-term signal mostly used for trading."],
    "Momentum Breakout (Swing bot)": ["swing", "Your Swing_Trading bot's main strategy: a new 20-day high on 1.5× volume, with a strong trend (ADX > 20), price above the 200 EMA, beating NIFTY over 3 months, and NIFTY above its 200-day average."],
    "RSI-2 Dip in Leader": ["swing", "Your bot's dip-buy idea: a stock that is above its 200-day average and beating NIFTY suddenly drops hard for 1–3 days (RSI-2 below 5). Buys the panic in a leader."],
    "Cup & Handle Breakout": ["swing", "A rounded 10–35% dip over 7+ weeks (the cup), a small shallow pullback (the handle), then a close above the rim on 1.4× volume. From your AbhiSwingAlerts scanner."],
    "VCP Breakout": ["swing", "Mark Minervini's Volatility Contraction Pattern: a stock in a strong uptrend makes 2–4 pullbacks, each smaller than the last, then breaks out on volume."],
    "Bull Flag Breakout": ["swing", "A sharp rise of 12%+ (the pole), a short quiet pause that dips 7% or less (the flag), then a breakout on 1.5× volume."],
    "Ascending Triangle Breakout": ["swing", "Price keeps hitting the same ceiling while the lows keep rising, then breaks through on 1.5× volume after a prior uptrend."],
    "Double Bottom Breakout": ["swing", "A W shape: two similar lows 10+ days apart, then a close above the middle peak (neckline) on 1.4× volume."],
    "Inverted Head & Shoulders": ["swing", "Three lows with the middle one deepest, after a 20%+ fall. A close above the neckline on 1.5× volume signals a reversal."],
  };
  const SHORT_TERM = Object.keys(GUIDE).filter(k => GUIDE[k][0] === "st");
  const TF_LABEL = { day: "Daily", "60minute": "60 min", "30minute": "30 min", "15minute": "15 min", "5minute": "5 min" };

  // ======================================================================
  // UI helpers
  // ======================================================================
  function seg(id, onChange) {
    const el = $(id);
    el.addEventListener("click", e => {
      const b = e.target.closest("button[data-v]");
      if (!b) return;
      el.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
      onChange && onChange(b.dataset.v);
    });
    return {
      get: () => (el.querySelector("button.on") || {}).dataset.v,
      set: v => el.querySelectorAll("button[data-v]").forEach(x => x.classList.toggle("on", x.dataset.v === String(v))),
    };
  }

  /** "reliance, TCS.NS\nNSE:INFY" -> ["RELIANCE","TCS","INFY"] */
  function parseList(text) {
    const out = [];
    for (let t of String(text || "").toUpperCase().split(/[\s,;]+/)) {
      t = t.replace(/^NSE:/, "").replace(/\.NS$/, "").trim();
      if (t && !out.includes(t)) out.push(t);
    }
    return out;
  }

  let toastTimer;
  const UI = {
    go(tab) {
      document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.id === "tab-" + tab));
      document.querySelectorAll("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
      window.scrollTo(0, 0);
    },
    toast(msg, ms = 3500) {
      const t = $("toast"); t.textContent = msg; t.style.display = "block";
      clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.style.display = "none"), ms);
    },
    status(text, live) { const s = $("status"); s.textContent = text; s.classList.toggle("live", !!live); },
    progress(text, frac) {
      $("progressCard").style.display = text ? "block" : "none";
      if (text) { $("progressText").textContent = text; $("progressBar").style.width = Math.round((frac || 0) * 100) + "%"; }
    },

    // ---- stock picker ----
    openPicker() { $("picker").classList.add("open"); $("pickSearch").value = ""; UI.renderPicker(); },
    closePicker() { $("picker").classList.remove("open"); App.updatePickBtn(); App.saveSettings(); },
    renderPicker() {
      const q = $("pickSearch").value.trim().toUpperCase();
      const pool = App.pool().filter(s => !q || s.symbol.includes(q) || s.company.toUpperCase().includes(q));
      $("pickList").innerHTML = pool.map(s => `
        <label class="list-item"><input type="checkbox" data-s="${esc(s.symbol)}" ${App.picked.has(s.symbol) ? "checked" : ""}>
        <div><b>${esc(s.symbol)}</b><div class="muted">${esc(s.company)}</div></div></label>`).join("");
    },
    pickAll(on) {
      $("pickList").querySelectorAll("input[data-s]").forEach(i => {
        i.checked = on; on ? App.picked.add(i.dataset.s) : App.picked.delete(i.dataset.s);
      });
    },

    // ---- my list editor ----
    openListEditor() {
      $("listText").value = Store.get("custom_list", "").split(",").filter(Boolean).join(", ");
      $("listCheck").textContent = "";
      $("listEditor").classList.add("open");
    },
    closeListEditor() { $("listEditor").classList.remove("open"); },
    async importHoldings() {
      if (!App.connected) return UI.toast("Log in to Zerodha first");
      try {
        const h = await Kite.holdings();
        const cur = parseList($("listText").value);
        const merged = [...new Set(cur.concat(h.map(x => x.symbol)))];
        $("listText").value = merged.join(", ");
        $("listCheck").textContent = `Added ${h.length} holdings.`;
      } catch (e) { UI.toast("Could not load holdings: " + e.message); }
    },
    async saveList() {
      const syms = parseList($("listText").value);
      let note = `${syms.length} stocks saved.`;
      if (App.connected) {
        try {
          if (!App.tmap) App.tmap = await Kite.tokenMap();
          const bad = syms.filter(s => !App.tmap[s]);
          if (bad.length) note += ` Not found on NSE (check spelling): ${bad.join(", ")}`;
        } catch (e) { }
      }
      Store.set("custom_list", syms.join(","));
      $("listCheck").textContent = note;
      UI.toast(note, 5000);
      if (App.segs.index.get() === "My list") await App.loadUniverse("My list");
      if (!/Not found/.test(note)) UI.closeListEditor();
    },

    // ---- detail / chart ----
    openDetail(sym) {
      const r = App.lastResults.find(x => x.symbol === sym);
      const cd = App.hist.get(App.key(sym));
      if (!r || !cd) return;
      const a = r.an;
      $("dTitle").innerHTML = `${esc(sym)} <span class="vp ${a.cls}">${esc(a.verdict)} (${a.score >= 0 ? "+" : ""}${a.score})</span>`;
      $("dSub").textContent = `${r.company || ""} · ${TF_LABEL[App.cfg.interval]} · LTP ${r.ltp.toFixed(2)}` +
        (r.chg != null ? ` (${r.chg >= 0 ? "+" : ""}${r.chg.toFixed(2)}%)` : "");
      let html = "";
      if (a.action) html += `<div class="act ${a.action.tone}">💼 ${esc(a.action.text)}</div>`;
      html += `<div class="card" style="margin-top:10px"><h2>Why ${esc(a.verdict.toLowerCase())}</h2>` +
        a.reasons.map(x => `<div class="reason ${x.good ? "g" : x.bad ? "b" : "n"}">${esc(x.text)}</div>`).join("") + `</div>`;
      if (a.plan && (a.cls === "bull" || a.cls === "sbull")) {
        const pl = a.plan;
        html += `<div class="card"><h2>Swing trade plan ${r.an.setup ? "🎯" : ""}</h2>
          <div class="plan" style="margin-top:0"><div><b>${money(pl.entry)}</b><span>entry ≈</span></div><div><b class="err">${money(pl.stop)}</b><span>stop −${pl.stopPct.toFixed(1)}%</span></div>
          <div><b class="ok">${money(pl.target)}</b><span>target +${pl.targetPct.toFixed(1)}%</span></div><div><b>${pl.qty}</b><span>shares</span></div></div>
          <p class="muted" style="margin-bottom:0">Buy near the next open. Stop = 3×ATR, target = 3× risk, exit after 60 trading days if neither is hit (your Swing_Trading bot's rules).
          Risk ≈ ${money(pl.risk)} (${App.riskPct()}% of ${money(App.capital())}).${!App.regimeOk() ? " <b class='warn'>NIFTY is below its 200-day average, so your bot would skip new buys.</b>" : ""}</p></div>`;
      }
      html += r.hits.map(h => `
        <div class="card" style="padding:10px 12px;margin-bottom:8px">
          <b class="${h.side === "bear" ? "err" : h.strength ? "ok" : "muted"}">${h.side === "bear" ? "▼" : "▲"} ${esc(h.pattern)}</b> <span class="muted">· ${esc(h.group)} · ${h.strength ? `strength ${h.strength}/3` : "no tested edge"}${h.barsAgo ? ` · ${h.barsAgo} candle(s) ago` : ""}</span>
          <div class="muted" style="margin-top:3px">${esc(h.info)}</div></div>`).join("");
      $("dPatterns").innerHTML = html;
      $("detail").classList.add("open");
      requestAnimationFrame(() => drawChart($("chart"), cd, r.hits, App.cfg.interval));
    },
    closeDetail() { $("detail").classList.remove("open"); },
  };

  // ======================================================================
  // Chart (canvas candlesticks)
  // ======================================================================
  function drawChart(cv, candles, hits, interval) {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext("2d"); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
    const N = Math.min(80, candles.length), off = candles.length - N;
    const ind = P.indicators(candles), cd = candles.slice(off);
    const lines = interval === "day"
      ? [["sma20", "#f59e0b"], ["sma50", "#3b82f6"], ["sma200", "#a855f7"]]
      : [["ema9", "#f59e0b"], ["ema21", "#3b82f6"], ["sma200", "#a855f7"]];
    let lo = Infinity, hi = -Infinity;
    cd.forEach(k => { lo = Math.min(lo, k.l); hi = Math.max(hi, k.h); });
    lines.forEach(([n]) => ind[n].slice(off).forEach(v => { if (isFinite(v) && v > lo * 0.9 && v < hi * 1.1) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }));
    const pad = (hi - lo) * 0.08; lo -= pad * 1.6; hi += pad;
    const L = 6, R = 52, T = 8, B = 20, cw = (W - L - R) / N;
    const y = v => T + (hi - v) / (hi - lo) * (H - T - B);
    const x = i => L + cw * i + cw / 2;

    g.strokeStyle = "#2a303b"; g.fillStyle = "#8b94a3"; g.font = "10px system-ui"; g.lineWidth = 1;
    for (let k = 0; k <= 4; k++) {
      const v = lo + (hi - lo) * k / 4, yy = y(v);
      g.beginPath(); g.moveTo(L, yy); g.lineTo(W - R, yy); g.stroke();
      g.fillText(v.toFixed(v < 100 ? 2 : 1), W - R + 4, yy + 3);
    }
    [0, Math.floor(N / 2), N - 1].forEach(i => {
      const t = cd[i].t, lbl = interval === "day" ? t.slice(5) : t.slice(5, 16);
      g.fillText(lbl, Math.min(Math.max(x(i) - 20, L), W - R - 50), H - 5);
    });
    lines.forEach(([n, col]) => {
      g.strokeStyle = col; g.lineWidth = 1.3; g.beginPath(); let started = false;
      ind[n].slice(off).forEach((v, i) => { if (!isFinite(v)) return; started ? g.lineTo(x(i), y(v)) : g.moveTo(x(i), y(v)); started = true; });
      g.stroke();
    });
    cd.forEach((k, i) => {
      const up = k.c >= k.o, col = up ? "#22c55e" : "#ef4444";
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x(i), y(k.h)); g.lineTo(x(i), y(k.l)); g.stroke();
      const top = y(Math.max(k.o, k.c)), h = Math.max(1, Math.abs(y(k.o) - y(k.c))), bw = Math.max(1.5, cw * 0.65);
      g.fillRect(x(i) - bw / 2, top, bw, h);
    });
    const marks = new Set(hits.map(h => h.t));
    g.fillStyle = "#86efac";
    cd.forEach((k, i) => {
      if (!marks.has(k.t)) return;
      const yy = y(k.l) + 6;
      g.beginPath(); g.moveTo(x(i), yy); g.lineTo(x(i) - 5, yy + 9); g.lineTo(x(i) + 5, yy + 9); g.closePath(); g.fill();
    });
  }

  // ======================================================================
  // App
  // ======================================================================
  const App = {
    universe: [], picked: new Set(), hist: new Map(), quotes: {}, tmap: null,
    cfg: null, running: false, timer: null, seen: new Set(), lastResults: [], firstPass: true,
    segs: {},

    key(sym) { return sym + "|" + this.cfg.interval; },
    pool() { const sec = $("sector").value; return this.universe.filter(s => !sec || s.industry === sec); },

    async init() {
      this.segs.index = seg("indexSeg", v => { this.saveSettings(); this.loadUniverse(v); });
      this.segs.tf = seg("tfSeg", () => { this.updateHint(); this.saveSettings(); });
      this.segs.lb = seg("lbSeg", () => this.saveSettings());
      this.segs.filter = seg("filterSeg", () => this.render());
      $("capital").value = Store.get("capital", "100000");
      $("riskPct").value = Store.get("risk_pct", "1");
      $("capital").onchange = () => Store.set("capital", $("capital").value);
      $("riskPct").onchange = () => Store.set("risk_pct", $("riskPct").value);
      document.querySelectorAll("nav button").forEach(b => b.onclick = () => UI.go(b.dataset.tab));
      $("allStocks").onchange = () => { this.updatePickBtn(); this.saveSettings(); };
      $("sector").onchange = () => { this.updatePickBtn(); this.updateHint(); this.saveSettings(); };
      $("pickSearch").oninput = () => UI.renderPicker();
      $("pickList").onchange = e => { const i = e.target; if (i.dataset.s) i.checked ? this.picked.add(i.dataset.s) : this.picked.delete(i.dataset.s); };
      $("search").oninput = () => this.render();
      $("results").onclick = e => { const c = e.target.closest("[data-sym]"); if (c) UI.openDetail(c.dataset.sym); };
      ["forming", "live", "refresh", "notify", "screenOn"].forEach(id => $(id).onchange = () => this.saveSettings());

      $("patList").innerHTML = ["Candlestick", "Breakout", "Indicator", "Strategy", "Chart pattern", "Bearish candle", "Breakdown", "Bearish indicator"].map(gname =>
        `<div class="muted" style="margin-top:10px;font-weight:600">${gname}</div>` +
        P.PATTERNS.filter(p => p.group === gname).map(p =>
          `<label class="chk"><input type="checkbox" class="pat" value="${esc(p.name)}" checked>
           <span>${esc(p.name)} <span class="muted">(${p.strength}/3)</span></span></label>`).join("")).join("");
      $("patList").onchange = () => { this.countPatterns(); this.saveSettings(); };
      P.PATTERNS.filter(p => p.side === "bear").forEach(p => { GUIDE[p.name] = ["bear", p.info]; });
      $("guideList").innerHTML = Object.entries(GUIDE).map(([name, [kind, text]]) => {
        const p = P.PATTERNS.find(x => x.name === name) || { strength: 1, group: "" };
        const tag = kind === "inv" ? '<span class="tag inv">Investing</span>' : kind === "st" ? '<span class="tag st">Short-term</span>'
          : kind === "swing" ? '<span class="tag inv">From your Swing bot</span><span class="tag st">Daily</span>'
          : kind === "bear" ? '<span class="tag" style="background:rgba(239,68,68,.18);color:#fca5a5">Bearish warning</span>' : "";
        return `<div class="gp"><b>${esc(name)}</b>${tag}<span class="stars">${"★".repeat(p.strength)}${"☆".repeat(3 - p.strength)}</span>
          <div class="muted">${esc(p.group)}: ${esc(text)}</div></div>`;
      }).join("");

      this.loadSettings();
      Kite.load();
      $("apiKey").value = Kite.apiKey;
      $("apiSecret").value = Store.get("api_secret", "");
      this.renderAccount(false);
      if (Kite.accessToken) Kite.validate().then(ok => {
        if (!ok) Kite.logout();
        this.renderAccount(ok);
        if (ok && this.segs.index.get() === "Holdings") this.loadUniverse("Holdings");
      });
      await this.loadUniverse(this.segs.index.get());
    },

    // ---------- settings ----------
    saveSettings() {
      Store.set("settings", JSON.stringify({
        index: this.segs.index.get(), tf: this.segs.tf.get(), lb: this.segs.lb.get(),
        sector: $("sector").value, all: $("allStocks").checked, picked: [...this.picked],
        forming: $("forming").checked, live: $("live").checked, refresh: $("refresh").value,
        notify: $("notify").checked, screenOn: $("screenOn").checked,
        patterns: [...document.querySelectorAll(".pat")].filter(i => !i.checked).map(i => i.value),
      }));
    },
    loadSettings() {
      let s = {};
      try { s = JSON.parse(Store.get("settings", "{}")); } catch (e) { }
      if (s.index) this.segs.index.set(s.index);
      if (s.tf) this.segs.tf.set(s.tf);
      if (s.lb) this.segs.lb.set(s.lb);
      if (s.all === false) $("allStocks").checked = false;
      (s.picked || []).forEach(x => this.picked.add(x));
      ["forming", "live", "notify", "screenOn"].forEach(k => { if (typeof s[k] === "boolean") $(k).checked = s[k]; });
      if (s.refresh) $("refresh").value = s.refresh;
      const off = new Set(s.patterns || []);
      document.querySelectorAll(".pat").forEach(i => (i.checked = !off.has(i.value)));
      this._savedSector = s.sector || "";
      this.countPatterns();
    },
    countPatterns() { $("patCount").textContent = document.querySelectorAll(".pat:checked").length; },

    preset(kind) {
      const inv = kind === "invest", swing = kind === "swing";
      this.segs.tf.set(inv || swing ? "day" : "15minute");
      this.segs.lb.set(inv ? "3" : "1");
      $("forming").checked = !(inv || swing) || marketOpen();
      $("live").checked = !inv;
      document.querySelectorAll(".pat").forEach(i => (i.checked = inv ? !SHORT_TERM.includes(i.value) && !SHORT_TERM.includes(i.value.replace("Bearish", "Bullish")) : true));
      this.countPatterns(); this.updateHint(); this.saveSettings();
      UI.toast(swing ? "Swing settings: daily candles · all 46 patterns · verdicts & trade plans"
        : inv ? "Investing settings: daily · closed candles · last 3 days"
        : "Intraday settings: 15 min · live candle · all patterns");
    },
    capital() { return Number(Store.get("capital", "100000")) || 100000; },
    riskPct() { return Number(Store.get("risk_pct", "1")) || 1; },
    regimeOk() { return !this.mkt || this.mkt.regimeOk; },

    testedStrengths() {
      if (Store.get("use_tested", "0") !== "1") return null;
      const saved = BT.load();
      if (!saved) return null;
      const h = Number(Store.get("tested_h", "20")), reg = Store.get("tested_reg", "0") === "1";
      const map = {};
      for (const r of BTE.summarize(saved.stats, h, reg).rows) if (r.n >= 15) map[r.name] = r.tested;
      return map;
    },

    // ---------- universe ----------
    /** Any stock list: Nifty indices, your Zerodha holdings, or your own list. */
    async getList(name, force) {
      if (name !== "Holdings" && name !== "My list") return loadIndex(name, force);
      // company / sector names from the Nifty 500 list where available
      let meta = new Map();
      try { (await loadIndex("Nifty 500")).list.forEach(s => meta.set(s.symbol, s)); } catch (e) { }
      if (name === "Holdings") {
        if (!this.connected) throw new Error("Log in to Zerodha (Account tab) to load your holdings.");
        const h = await Kite.holdings();
        if (!h.length) throw new Error("No holdings found in your Zerodha account.");
        const list = h.map(x => ({ symbol: x.symbol, company: (meta.get(x.symbol) || {}).company || "",
          industry: (meta.get(x.symbol) || {}).industry || "", qty: x.qty, avg: x.avg }));
        return { list, src: "from your Zerodha holdings" };
      }
      const syms = parseList(Store.get("custom_list", ""));
      if (!syms.length) throw new Error("Your list is empty. Tap “Edit my list” to add stocks.");
      return { list: syms.map(s => ({ symbol: s, company: (meta.get(s) || {}).company || "", industry: (meta.get(s) || {}).industry || "" })), src: "your list" };
    },

    async loadUniverse(name, force) {
      $("indexInfo").textContent = "Loading " + name + "…";
      $("editListBtn").style.display = name === "My list" ? "block" : "none";
      try {
        const { list, src } = await this.getList(name, force);
        this.universe = list;
        const secs = [...new Set(list.map(s => s.industry).filter(Boolean))].sort();
        const cur = this._savedSector != null ? this._savedSector : $("sector").value;
        this._savedSector = null;
        $("sector").innerHTML = `<option value="">All sectors</option>` + secs.map(s => `<option ${s === cur ? "selected" : ""}>${esc(s)}</option>`).join("");
        $("indexInfo").textContent = `${list.length} stocks · ${src}`;
      } catch (e) {
        this.universe = [];
        $("indexInfo").innerHTML = `<span class="err">${esc(e.message)}</span>`;
      }
      this.updatePickBtn(); this.updateHint();
    },
    updatePickBtn() {
      const all = $("allStocks").checked;
      $("pickBtn").style.display = all ? "none" : "block";
      const n = this.pool().filter(s => this.picked.has(s.symbol)).length;
      $("pickBtn").textContent = `Choose stocks (${n} selected)`;
    },
    symbols() {
      const pool = this.pool();
      return $("allStocks").checked ? pool.map(s => s.symbol) : pool.filter(s => this.picked.has(s.symbol)).map(s => s.symbol);
    },
    minRefresh() {
      const n = this.symbols().length;
      return this.segs.tf.get() === "day" ? 30 : Math.max(60, Math.ceil(n * 0.36) + 20);
    },
    updateHint() {
      const m = this.minRefresh();
      $("refreshHint").textContent = this.segs.tf.get() === "day"
        ? "Daily: one quick quote call per refresh"
        : `Intraday needs 1 call per stock · min ${m}s for this list`;
      if (Number($("refresh").value) < m) $("refresh").value = m;
    },

    // ---------- account ----------
    renderAccount(ok) {
      const on = ok && Kite.accessToken;
      $("acctStatus").innerHTML = on ? `<span class="ok">● Connected as <b>${esc(Kite.userName)}</b></span>` : "Not connected";
      $("logoutBtn").style.display = on ? "block" : "none";
      $("loginNotice").style.display = on ? "none" : "block";
      $("setupGuide").open = !on;
      this.connected = !!on;
    },
    login() {
      const key = $("apiKey").value.trim(), secret = $("apiSecret").value.trim();
      if (!key || !secret) return UI.toast("Enter API key and API secret");
      Store.set("api_key", key); Store.set("api_secret", secret);
      Kite.apiKey = key;
      if (!hasNative) return UI.toast("Login works inside the Android app");
      window.Native.startLogin(Kite.loginUrl());
    },
    async onLogin(requestToken) {
      if (!requestToken) return UI.toast("Login cancelled");
      UI.toast("Creating session…");
      try {
        await Kite.createSession(requestToken, Store.get("api_secret", ""));
        this.renderAccount(true);
        if (this.segs.index.get() === "Holdings") this.loadUniverse("Holdings");
        UI.toast("Connected as " + Kite.userName);
        UI.go("scan");
      } catch (e) {
        this.renderAccount(false);
        UI.toast("Login failed: " + e.message, 6000);
      }
    },
    logout() { Kite.logout(); this.renderAccount(false); this.stop(); },
    refreshLists() { this.loadUniverse(this.segs.index.get(), true); UI.go("scan"); },
    clearCache() { this.hist.clear(); Store.writeFile("hist_day.json", ""); Store.writeFile("instruments_nse.json", ""); this.tmap = null; UI.toast("Cache cleared"); },

    // ---------- scanning ----------
    start() {
      if (!this.connected) return UI.toast("Log in to Zerodha first (Account tab)");
      const symbols = this.symbols();
      if (!symbols.length) return UI.toast("No stocks selected");
      const patterns = [...document.querySelectorAll(".pat:checked")].map(i => i.value);
      if (!patterns.length) return UI.toast("Select at least one pattern");
      this.saveSettings();
      const refresh = Math.max(this.minRefresh(), Number($("refresh").value) || 60);
      this.cfg = {
        index: this.segs.index.get(), symbols, patterns, interval: this.segs.tf.get(),
        lookback: Number(this.segs.lb.get()), forming: $("forming").checked, live: $("live").checked,
        refresh, notify: $("notify").checked, sector: $("sector").value,
      };
      this.running = true; this.firstPass = true; this.seen = new Set(); this.lastResults = [];
      $("startBtn").style.display = "none"; $("stopBtn").style.display = "block";
      if (hasNative) window.Native.keepScreenOn($("screenOn").checked);
      if (hasNative && this.cfg.notify) window.Native.requestNotifyPermission();
      $("results").innerHTML = "";
      UI.go("results");
      this.cycle();
    },
    stop() {
      this.running = false; clearTimeout(this.timer);
      $("startBtn").style.display = "block"; $("stopBtn").style.display = "none";
      UI.status("Idle"); UI.progress("");
      if (hasNative) window.Native.keepScreenOn(false);
    },

    loadDayCache() {
      try {
        const c = JSON.parse(Store.readFile("hist_day.json") || "{}");
        if (c.date !== window.KiteLib.today()) return;
        for (const s in c.data) {
          const k = s + "|day";
          if (!this.hist.has(k)) this.hist.set(k, c.data[s].map(a => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: a[5] })));
        }
      } catch (e) { }
    },
    saveDayCache() {
      const data = {};
      for (const [k, cd] of this.hist) if (k.endsWith("|day")) data[k.slice(0, -4)] = cd.map(x => [x.t, x.o, x.h, x.l, x.c, x.v]);
      Store.writeFile("hist_day.json", JSON.stringify({ date: window.KiteLib.today(), data }));
    },

    async cycle() {
      if (!this.running) return;
      const cfg = this.cfg, iv = cfg.interval;
      UI.status("Scanning…");
      try {
        if (!this.tmap) { UI.progress("Loading NSE instrument list…", 0.02); this.tmap = await Kite.tokenMap(); }
        const valid = cfg.symbols.filter(s => this.tmap[s]);
        this.skipped = cfg.symbols.filter(s => !this.tmap[s]);
        if (iv === "day") this.loadDayCache();

        const missing = valid.filter(s => !this.hist.has(this.key(s)));
        for (let n = 0; n < missing.length; n++) {
          if (!this.running) return;
          const s = missing[n];
          UI.progress(`Loading history ${n + 1}/${missing.length} · ${s}`, (n + 1) / missing.length);
          this.hist.set(this.key(s), await Kite.historical(this.tmap[s], iv, DAYS[iv]));
          if (n % 25 === 24) this.render(true); // show partial results while loading
        }
        if (iv === "day" && !this.hist.has("NIFTY 50|day") && this.tmap["NIFTY 50"]) {
          UI.progress("Loading NIFTY 50 index…", 1);
          this.hist.set("NIFTY 50|day", await Kite.historical(this.tmap["NIFTY 50"], "day", DAYS.day));
        }
        if (iv === "day" && (missing.length || this.hist.has("NIFTY 50|day"))) this.saveDayCache();

        UI.progress("Fetching live prices…", 1);
        this.quotes = await Kite.quotes(iv === "day" ? valid.concat(["NIFTY 50"]) : valid);
        if (iv === "day" && this.quotes["NIFTY 50"] && this.hist.has("NIFTY 50|day"))
          this.hist.set("NIFTY 50|day", mergeLiveDaily(this.hist.get("NIFTY 50|day"), this.quotes["NIFTY 50"]));
        if (iv === "day") {
          for (const s of valid) {
            const k = this.key(s);
            if (this.hist.has(k) && this.quotes[s]) this.hist.set(k, mergeLiveDaily(this.hist.get(k), this.quotes[s]));
          }
        } else if (!this.firstPass && marketOpen()) {
          const upd = valid.filter(s => !missing.includes(s));
          for (let n = 0; n < upd.length; n++) {
            if (!this.running) return;
            const s = upd[n], k = this.key(s), cd = this.hist.get(k) || [];
            UI.progress(`Updating candles ${n + 1}/${upd.length} · ${s}`, (n + 1) / upd.length);
            const from = cd.length ? cd[cd.length - 1].t.slice(0, 10) + " 00:00:00" : null;
            const fresh = await Kite.historical(this.tmap[s], iv, DAYS[iv], from);
            if (fresh.length) {
              const first = fresh[0].t;
              this.hist.set(k, cd.filter(x => x.t < first).concat(fresh));
            }
          }
        }
        UI.progress("");
        this.detect();
        this.lastUpdate = istNow();
        this.render();
      } catch (e) {
        UI.progress("");
        if (e.type === "TokenException") {
          this.stop(); Kite.logout(); this.renderAccount(false);
          UI.toast("Zerodha session expired. Please log in again.", 6000); UI.go("account");
          return;
        }
        if (e.type === "PermissionException") {
          this.stop(); UI.toast("Your Kite plan doesn't allow this data (historical data needed).", 7000); return;
        }
        UI.toast("Error: " + e.message + " — retrying", 5000);
      }
      this.firstPass = false;
      if (this.running && cfg.live) {
        const open = marketOpen();
        UI.status(open ? "Live" : "Market closed", open);
        this.timer = setTimeout(() => this.cycle(), cfg.refresh * 1000);
      } else if (this.running) {
        this.stop(); UI.status("Done");
      }
    },

    detect() {
      const cfg = this.cfg, meta = new Map(this.universe.map(s => [s.symbol, s]));
      const out = [], fresh = [], warn = [];
      const daily = cfg.interval === "day";
      const niftyCd = daily ? this.hist.get("NIFTY 50|day") : null;
      this.mkt = niftyCd ? AN.market(niftyCd) : null;
      const pats = daily ? cfg.patterns : cfg.patterns.filter(n => !(P.PATTERNS.find(p => p.name === n) || {}).dailyOnly);
      const strengths = this.testedStrengths();
      const opts = { capital: this.capital(), riskPct: this.riskPct(), regimeOk: this.mkt ? this.mkt.regimeOk : undefined };
      this.scanned = 0;
      for (const s of cfg.symbols) {
        const cd = this.hist.get(this.key(s));
        if (!cd || cd.length < 30) continue;
        this.scanned++;
        const nif = niftyCd ? BTE.alignNifty(cd, niftyCd) : null;
        const hits = P.scan(cd, pats, cfg.lookback, cfg.forming, nif, strengths);
        const m = meta.get(s) || {};
        const an = AN.analyze(cd, nif, hits, Object.assign({ holding: m.qty ? { qty: m.qty, avg: m.avg } : null }, opts));
        if (!an) continue;
        const q = this.quotes[s] || {}, ltp = q.last_price || cd[cd.length - 1].c, prev = (q.ohlc || {}).close;
        let isNew = false;
        for (const h of hits) {
          const k = `${s}|${h.pattern}|${h.t}`;
          if (this.seen.has(k)) continue;
          this.seen.add(k);
          if (this.firstPass) continue;
          isNew = true;
          if (h.side === "bear" && m.qty) warn.push(`${s}: ${h.pattern} (you hold it)`);
          else if (h.side !== "bear" && an.setup) fresh.push(`${s}: ${h.pattern}`);
        }
        out.push({ symbol: s, company: m.company, industry: m.industry, ltp, chg: prev ? (ltp / prev - 1) * 100 : null,
          qty: m.qty, avg: m.avg, hits, an, score: an.score, isNew });
      }
      out.sort((a, b) => b.score - a.score || b.an.bullScore - a.an.bullScore);
      this.lastResults = out;
      const msgs = warn.map(x => "⚠️ " + x).concat(fresh.map(x => "🟢 " + x));
      if (msgs.length) {
        UI.toast(msgs.slice(0, 3).join(" · ") + (msgs.length > 3 ? ` +${msgs.length - 3} more` : ""), 6000);
        if (cfg.notify && hasNative) window.Native.notify(
          warn.length ? `⚠️ ${warn.length} warning${warn.length > 1 ? "s" : ""} on your holdings` : `🎯 ${fresh.length} new swing setup${fresh.length > 1 ? "s" : ""}`,
          msgs.slice(0, 6).join("\n"));
      }
    },

    render(partial) {
      if (partial) this.detect();
      const f = this.segs.filter.get() || "all", q = $("search").value.trim().toUpperCase();
      let rows = this.lastResults.filter(r =>
        (f === "all" || (f === "setups" && r.an.setup) || (f === "bull" && (r.an.cls === "bull" || r.an.cls === "sbull")) ||
         (f === "bear" && (r.an.cls === "bear" || r.an.cls === "sbear" || (r.qty && r.an.action && r.an.action.tone === "bad")))) &&
        (!q || r.symbol.includes(q) || r.hits.some(h => h.pattern.toUpperCase().includes(q))));
      if (f === "bear") rows = rows.slice().sort((a, b) => a.score - b.score);
      $("stScanned").textContent = this.scanned || 0;
      $("stHits").textContent = this.lastResults.filter(r => r.an.cls === "bull" || r.an.cls === "sbull").length;
      $("stBear").textContent = this.lastResults.filter(r => r.an.cls === "bear" || r.an.cls === "sbear").length;
      $("stTime").textContent = this.lastUpdate ? this.lastUpdate.toISOString().slice(11, 16) : "--";
      $("stTimeLbl").textContent = this.cfg ? `${TF_LABEL[this.cfg.interval]} · IST` : "Updated";

      const mk = this.mkt, mc = $("marketCard");
      if (mk) {
        mc.style.display = "block"; mc.className = "card mkt " + mk.mood;
        mc.innerHTML = `<div class="row" style="padding:0"><b>NIFTY 50 ${mk.c.toFixed(0)}</b>
          <span class="${mk.ch20 >= 0 ? "ok" : "err"}" style="font-size:13px">${mk.ch20 >= 0 ? "+" : ""}${(mk.ch20 * 100).toFixed(1)}% in 20 days</span></div>
          <div class="muted" style="font-size:13px;margin-top:4px">${esc(mk.text)}</div>
          <div class="muted" style="font-size:12px;margin-top:4px">50-DMA ${mk.sma50.toFixed(0)} · 200-DMA ${mk.sma200.toFixed(0)} · RSI ${mk.rsi.toFixed(0)}</div>`;
      } else mc.style.display = "none";

      const LIMIT = 150;
      let html = rows.slice(0, LIMIT).map(r => {
        const a = r.an, pos = Math.max(0, Math.min(100, (a.score + 11) / 22 * 100));
        const pl = a.plan;
        const showPlan = a.setup && pl && pl.qty > 0 && !r.qty;
        const facts = [isFinite(a.rsi) ? `RSI ${a.rsi.toFixed(0)}` : "", isFinite(a.rs) ? `vs NIFTY ${a.rs >= 0 ? "+" : ""}${(a.rs * 100).toFixed(1)}%` : "",
          isFinite(a.sma200) ? (r.ltp > a.sma200 ? "above 200-DMA" : "below 200-DMA") : ""].filter(Boolean).join(" · ");
        return `<div class="res ${r.isNew ? "new" : ""}" data-sym="${esc(r.symbol)}">
          <div class="top">
            <div><span class="sym">${esc(r.symbol)}</span> <span class="vp ${a.cls}">${esc(a.verdict)}</span>${a.setup ? " 🎯" : ""}
              <div class="co">${esc(r.company || "")}</div></div>
            <div class="px">₹${r.ltp.toFixed(2)}
              ${r.chg != null ? `<div class="${r.chg >= 0 ? "ok" : "err"}" style="font-size:13px">${r.chg >= 0 ? "+" : ""}${r.chg.toFixed(2)}%</div>` : ""}</div>
          </div>
          <div class="meter"><i style="left:calc(${pos}% - 2px)"></i></div>
          <div class="muted" style="font-size:12px">${esc(facts)}</div>
          ${r.hits.length ? `<div class="chips">${r.hits.map(h => `<span class="chip ${h.side === "bear" ? "bear " : ""}s${h.strength}">${h.side === "bear" ? "▼ " : ""}${esc(h.pattern)}${h.barsAgo ? ` · ${h.barsAgo}↶` : ""}</span>`).join("")}</div>` : ""}
          ${showPlan ? `<div class="plan"><div><b>${money(pl.entry)}</b><span>entry</span></div><div><b class="err">${money(pl.stop)}</b><span>stop</span></div>
            <div><b class="ok">${money(pl.target)}</b><span>target</span></div><div><b>${pl.qty}</b><span>qty</span></div></div>` : ""}
          ${r.qty ? `<div class="muted" style="font-size:12px;margin-top:6px">💼 You hold ${r.qty} @ ₹${r.avg.toFixed(2)} · P&amp;L <span class="${r.ltp >= r.avg ? "ok" : "err"}">${r.avg ? ((r.ltp / r.avg - 1) * 100 >= 0 ? "+" : "") + ((r.ltp / r.avg - 1) * 100).toFixed(1) + "%" : "–"}</span></div>` : ""}
          ${a.action ? `<div class="act ${a.action.tone}">${esc(a.action.text)}</div>` : ""}
        </div>`;
      }).join("");
      if (rows.length > LIMIT) html += `<p class="muted">Showing top ${LIMIT} of ${rows.length}. Use the filters or search to narrow down.</p>`;
      if (!rows.length) html = `<div class="empty">${this.running && this.firstPass ? "Scanning…" : f === "setups" ? (this.regimeOk() ? "No swing setups today. That's fine: no trade is better than a bad trade." : "No setups: NIFTY is below its 200-day average, so new buys are paused.") : "Nothing matches this filter."}</div>`;
      if (this.skipped && this.skipped.length) html += `<p class="muted">Not found on NSE: ${esc(this.skipped.join(", "))}</p>`;
      $("results").innerHTML = html;
    },
  };

  // ======================================================================
  // Backtest
  // ======================================================================
  const pct = (x, d = 1) => (isFinite(x) ? (x >= 0 ? "+" : "") + (x * 100).toFixed(d) + "%" : "–");
  const BT = {
    running: false, segs: {},
    init() {
      this.segs.index = seg("btIndexSeg", () => this.eta());
      this.segs.years = seg("btYearsSeg", () => this.eta());
      this.segs.h = seg("btHSeg", v => { Store.set("tested_h", v); this.render(); });
      this.segs.h.set(Store.get("tested_h", "20"));
      $("btReg").checked = Store.get("tested_reg", "0") === "1";
      $("btReg").onchange = () => { Store.set("tested_reg", $("btReg").checked ? "1" : "0"); this.render(); };
      $("btUse").checked = Store.get("use_tested", "0") === "1";
      $("btUse").onchange = () => {
        Store.set("use_tested", $("btUse").checked ? "1" : "0");
        UI.toast($("btUse").checked ? "Scanner scores now use your backtest results" : "Scanner back to default strengths");
      };
      this.eta();
      if (this.load()) this.render();
    },
    eta() {
      const n = { "Nifty 50": 50, "Nifty 100": 100, "Nifty 500": 500 }[this.segs.index.get()] ||
        (this.segs.index.get() === "My list" ? parseList(Store.get("custom_list", "")).length || 20 : 30);
      const calls = Number(this.segs.years.get()) >= 5 ? 2 : 1;
      const sec = Math.round(n * calls * 0.4) + 10;
      $("btEta").textContent = `About ${sec < 90 ? sec + " seconds" : Math.round(sec / 60) + " minutes"} to download. Keep the app open.`;
    },
    load() {
      if (this._cache !== undefined) return this._cache;
      try { this._cache = JSON.parse(Store.readFile("backtest.json") || "null"); } catch (e) { this._cache = null; }
      return this._cache;
    },
    progress(text, frac) {
      $("btProgress").style.display = text ? "block" : "none";
      if (text) { $("btProgText").textContent = text; $("btBar").style.width = Math.round(frac * 100) + "%"; }
    },
    stop() { this.running = false; },
    async run() {
      if (!App.connected) return UI.toast("Log in to Zerodha first (Account tab)");
      if (App.running) return UI.toast("Stop the live scan first");
      const index = this.segs.index.get(), years = Number(this.segs.years.get());
      this.running = true;
      $("btRun").style.display = "none"; $("btStop").style.display = "block";
      if (hasNative) window.Native.keepScreenOn(true);
      try {
        this.progress("Loading stock list…", 0);
        const { list } = await App.getList(index);
        if (!App.tmap) App.tmap = await Kite.tokenMap();
        const tmap = App.tmap, syms = list.map(s => s.symbol).filter(s => tmap[s]);
        const days = Math.round(years * 365.25) + 420;
        const now = istNow();
        const testFrom = new Date(now.getTime() - years * 365.25 * 86400000).toISOString().slice(0, 10);
        const split = new Date(now.getTime() - years * 365.25 * 86400000 / 2).toISOString().slice(0, 10);
        this.progress("Loading NIFTY 50 history…", 0);
        const nifty = await Kite.historical(tmap["NIFTY 50"], "day", days);
        const names = P.PATTERNS.map(p => p.name);
        const stats = BTE.newStats(names);
        let done = 0;
        for (let k = 0; k < syms.length && this.running; k++) {
          this.progress(`Testing ${k + 1}/${syms.length} · ${syms[k]}`, (k + 1) / syms.length);
          const cd = await Kite.historical(tmap[syms[k]], "day", days);
          await new Promise(r => setTimeout(r, 0));
          done += BTE.addStock(stats, cd, BTE.alignNifty(cd, nifty), testFrom, split, names);
          if (k % 20 === 19) { this._cache = { partial: true, date: window.KiteLib.today(), index, years, testFrom, split, stocks: done, stats }; this.render(); }
        }
        this._cache = { date: window.KiteLib.today(), index, years, testFrom, split, stocks: done, stats, partial: !this.running };
        Store.writeFile("backtest.json", JSON.stringify(this._cache));
        this.render();
        UI.toast(this.running ? `Backtest finished: ${done} stocks` : `Stopped: results from ${done} stocks saved`);
      } catch (e) {
        UI.toast("Backtest error: " + e.message, 6000);
        if (e.type === "TokenException") { Kite.logout(); App.renderAccount(false); }
      }
      this.running = false; this.progress("");
      $("btRun").style.display = "block"; $("btStop").style.display = "none";
      if (hasNative) window.Native.keepScreenOn(false);
    },
    render() {
      const d = this.load();
      if (!d) return;
      $("btResults").style.display = "block";
      const h = Number(this.segs.h.get()), reg = $("btReg").checked;
      const sum = BTE.summarize(d.stats, h, reg);
      $("btMeta").innerHTML = `${esc(d.index)} · ${d.stocks} stocks · ${d.years} years (${esc(d.testFrom)} → ${esc(d.date)})${d.partial ? ' · <span class="warn">partial</span>' : ""}`;
      $("btBase").innerHTML = `<h2>Benchmark: buying any stock on any day</h2>
        <div class="muted">After <b>${h} days</b>: average <b>${pct(sum.base.avg, 2)}</b>, profitable <b>${pct(sum.base.win, 0).replace("+", "")}</b> of the time
        (${sum.base.n.toLocaleString("en-IN")} stock-days${reg ? ", NIFTY above 200-DMA only" : ""}). A useful pattern must beat this.</div>`;
      const list = sum.rows.map(r => {
        const p = P.PATTERNS.find(x => x.name === r.name) || {};
        const badge = r.n < 15 ? '<span class="badge few">Few signals</span>'
          : r.robust ? '<span class="badge rob">✅ Robust</span>'
          : r.edge > 0 ? '<span class="badge weak">⚠️ Weak</span>' : '<span class="badge none">❌ No edge</span>';
        return `<div class="bt">${badge}<div class="nm">${r.side === "bear" ? '<span class="err">▼</span> ' : '<span class="ok">▲</span> '}${esc(r.name)}</div><div class="grp">${esc(p.group || "")} · tested strength ${r.n >= 15 ? r.tested + "/3" : "–"}</div>
          <div class="nums">
            <div><b>${r.n}</b><span>signals</span></div>
            <div><b>${pct(r.win, 0).replace("+", "")}</b><span>${r.side === "bear" ? "fell" : "win rate"}</span></div>
            <div><b>${pct(r.avg)}</b><span>avg return</span></div>
            <div><b class="${r.edge > 0 ? "ok" : "err"}">${pct(r.edge)}</b><span>${r.side === "bear" ? "warning edge" : "edge"}</span></div>
          </div>
          <div class="muted" style="font-size:12px;margin-top:6px">1st half edge ${pct(r.e1)} (${r.n1}) · 2nd half ${pct(r.e2)} (${r.n2}) · t = ${isFinite(r.t) ? r.t.toFixed(1) : "–"}</div></div>`;
      }).join("");
      const rb = sum.rows.filter(r => r.robust && r.side !== "bear").map(r => r.name), rs = sum.rows.filter(r => r.robust && r.side === "bear").map(r => r.name);
      $("btList").innerHTML = `<div class="card"><b>${rb.length ? "✅ Robust bullish: " + esc(rb.join(", ")) : "No bullish pattern passed all robustness tests for this setting."}</b>
        <div style="margin-top:6px"><b>${rs.length ? "⚠️ Reliable bearish warnings: " + esc(rs.join(", ")) : "No bearish pattern passed all tests."}</b></div>
        <div class="muted" style="font-size:12px;margin-top:6px">For bearish patterns, a positive "warning edge" means the stock did worse than an average day after the signal: a real warning.</div></div>` + list;
    },
  };

  window.__onLogin = token => App.onLogin(token);
  // Android back button: close sheets, then return to Scan tab; false = let Android exit
  window.__back = () => {
    if ($("detail").classList.contains("open")) { UI.closeDetail(); return true; }
    if ($("picker").classList.contains("open")) { UI.closePicker(); return true; }
    if (!$("tab-scan").classList.contains("active")) { UI.go("scan"); return true; }
    return false;
  };
  window.App = App; window.UI = UI; window.BT = BT;
  document.addEventListener("DOMContentLoaded", () => { App.init(); BT.init(); });
})();
