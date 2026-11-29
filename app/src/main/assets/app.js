/* App logic: UI, scanning loop, results, chart. */
(function () {
  "use strict";
  const { Kite, Store, loadIndex, mergeLiveDaily, marketOpen, istNow, hasNative } = window.KiteLib;
  const P = window.Patterns;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const DAYS = { day: 420, "60minute": 120, "30minute": 90, "15minute": 45, "5minute": 15 };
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

    // ---- detail / chart ----
    openDetail(sym) {
      const r = App.lastResults.find(x => x.symbol === sym);
      const cd = App.hist.get(App.key(sym));
      if (!r || !cd) return;
      $("dTitle").innerHTML = `${esc(sym)} <span class="score">score ${r.score}</span>`;
      $("dSub").textContent = `${r.company || ""} · ${TF_LABEL[App.cfg.interval]} · LTP ${r.ltp.toFixed(2)}` +
        (r.chg != null ? ` (${r.chg >= 0 ? "+" : ""}${r.chg.toFixed(2)}%)` : "");
      $("dPatterns").innerHTML = r.hits.map(h => `
        <div class="card" style="padding:10px 12px;margin-bottom:8px">
          <b class="ok">▲ ${esc(h.pattern)}</b> <span class="muted">· ${esc(h.group)} · strength ${h.strength}/3${h.barsAgo ? ` · ${h.barsAgo} candle(s) ago` : ""}</span>
          <div class="muted" style="margin-top:3px">${esc(h.info)}</div></div>`).join("");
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
      this.segs.min = seg("minSeg", () => this.render());
      document.querySelectorAll("nav button").forEach(b => b.onclick = () => UI.go(b.dataset.tab));
      $("allStocks").onchange = () => { this.updatePickBtn(); this.saveSettings(); };
      $("sector").onchange = () => { this.updatePickBtn(); this.updateHint(); this.saveSettings(); };
      $("pickSearch").oninput = () => UI.renderPicker();
      $("pickList").onchange = e => { const i = e.target; if (i.dataset.s) i.checked ? this.picked.add(i.dataset.s) : this.picked.delete(i.dataset.s); };
      $("search").oninput = () => this.render();
      $("results").onclick = e => { const c = e.target.closest("[data-sym]"); if (c) UI.openDetail(c.dataset.sym); };
      ["forming", "live", "refresh", "notify", "screenOn"].forEach(id => $(id).onchange = () => this.saveSettings());

      $("patList").innerHTML = ["Candlestick", "Breakout", "Indicator"].map(gname =>
        `<div class="muted" style="margin-top:10px;font-weight:600">${gname}</div>` +
        P.PATTERNS.filter(p => p.group === gname).map(p =>
          `<label class="chk"><input type="checkbox" class="pat" value="${esc(p.name)}" checked>
           <span>${esc(p.name)} <span class="muted">(${p.strength}/3)</span></span></label>`).join("")).join("");
      $("patList").onchange = () => { this.countPatterns(); this.saveSettings(); };

      this.loadSettings();
      Kite.load();
      $("apiKey").value = Kite.apiKey;
      $("apiSecret").value = Store.get("api_secret", "");
      this.renderAccount(false);
      if (Kite.accessToken) Kite.validate().then(ok => { if (!ok) Kite.logout(); this.renderAccount(ok); });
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

    // ---------- universe ----------
    async loadUniverse(name, force) {
      $("indexInfo").textContent = "Loading " + name + " list…";
      try {
        const { list, src } = await loadIndex(name, force);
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
        if (iv === "day" && missing.length) this.saveDayCache();

        UI.progress("Fetching live prices…", 1);
        this.quotes = await Kite.quotes(valid);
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
      const out = [], fresh = [];
      this.scanned = 0;
      for (const s of cfg.symbols) {
        const cd = this.hist.get(this.key(s));
        if (!cd || !cd.length) continue;
        this.scanned++;
        const hits = P.scan(cd, cfg.patterns, cfg.lookback, cfg.forming);
        if (!hits.length) continue;
        const q = this.quotes[s] || {}, ltp = q.last_price || cd[cd.length - 1].c, prev = (q.ohlc || {}).close;
        let isNew = false;
        for (const h of hits) {
          const k = `${s}|${h.pattern}|${h.t}`;
          if (!this.seen.has(k)) { this.seen.add(k); if (!this.firstPass) { isNew = true; fresh.push(`${s}: ${h.pattern}`); } }
        }
        const m = meta.get(s) || {};
        out.push({ symbol: s, company: m.company, industry: m.industry, ltp, chg: prev ? (ltp / prev - 1) * 100 : null,
          hits, score: hits.reduce((a, h) => a + h.strength, 0), isNew });
      }
      out.sort((a, b) => b.score - a.score || b.hits.length - a.hits.length);
      this.lastResults = out;
      if (fresh.length) {
        UI.toast("🟢 New: " + fresh.slice(0, 3).join(", ") + (fresh.length > 3 ? ` +${fresh.length - 3} more` : ""), 6000);
        if (cfg.notify && hasNative) window.Native.notify(`${fresh.length} new bullish signal${fresh.length > 1 ? "s" : ""}`, fresh.slice(0, 6).join("\n"));
      }
    },

    render(partial) {
      if (partial) this.detect();
      const min = Number(this.segs.min.get() || 1), q = $("search").value.trim().toUpperCase();
      const rows = this.lastResults.filter(r => r.score >= min &&
        (!q || r.symbol.includes(q) || r.hits.some(h => h.pattern.toUpperCase().includes(q))));
      $("stScanned").textContent = this.scanned || 0;
      $("stHits").textContent = this.lastResults.length;
      $("stTime").textContent = this.lastUpdate ? this.lastUpdate.toISOString().slice(11, 16) : "--";
      $("stTimeLbl").textContent = this.cfg ? `${TF_LABEL[this.cfg.interval]} · IST` : "Updated";
      let html = rows.map(r => `
        <div class="res ${r.isNew ? "new" : ""}" data-sym="${esc(r.symbol)}">
          <div class="top">
            <div><span class="sym">${esc(r.symbol)}</span><span class="score">${r.score}</span>
              <div class="co">${esc(r.company || "")}</div></div>
            <div class="px">₹${r.ltp.toFixed(2)}
              ${r.chg != null ? `<div class="${r.chg >= 0 ? "ok" : "err"}" style="font-size:13px">${r.chg >= 0 ? "+" : ""}${r.chg.toFixed(2)}%</div>` : ""}</div>
          </div>
          <div class="chips">${r.hits.map(h => `<span class="chip s${h.strength}">${esc(h.pattern)}${h.barsAgo ? ` · ${h.barsAgo}↶` : ""}</span>`).join("")}</div>
        </div>`).join("");
      if (!rows.length) html = `<div class="empty">${this.running && this.firstPass ? "Scanning…" : "No bullish patterns match right now."}</div>`;
      if (this.skipped && this.skipped.length) html += `<p class="muted">Not found on NSE: ${esc(this.skipped.join(", "))}</p>`;
      $("results").innerHTML = html;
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
  window.App = App; window.UI = UI;
  document.addEventListener("DOMContentLoaded", () => App.init());
})();
