/* Zerodha Kite Connect client over the native HTTP bridge (no CORS issues). */
(function () {
  "use strict";
  const ROOT = "https://api.kite.trade";
  const hasNative = typeof window.Native !== "undefined";

  // ---------------- native bridge ----------------
  let seq = 0;
  const pending = {};
  window.__nativeDone = function (id) {
    const raw = window.Native.take(id);
    const cb = pending[id];
    delete pending[id];
    if (cb) cb(JSON.parse(raw));
  };

  function http(method, url, headers, body) {
    if (!hasNative) {
      return fetch(url, { method, headers, body: body || undefined })
        .then(async r => ({ status: r.status, body: await r.text() }))
        .catch(e => ({ status: 0, body: String(e) }));
    }
    return new Promise(resolve => {
      const id = String(++seq);
      pending[id] = resolve;
      window.Native.http(id, method, url, JSON.stringify(headers || {}), body || "");
    });
  }

  const Store = {
    get(k, d) { const v = hasNative ? window.Native.getPref(k) : localStorage.getItem(k); return v == null || v === "" ? d : v; },
    set(k, v) { hasNative ? window.Native.setPref(k, v == null ? "" : String(v)) : localStorage.setItem(k, v); },
    readFile(n) { return hasNative ? window.Native.readFile(n) : localStorage.getItem("f_" + n) || ""; },
    writeFile(n, t) { hasNative ? window.Native.writeFile(n, t) : null; },
    readAsset(n) { return hasNative ? window.Native.readAsset(n) : ""; },
  };

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const today = () => istNow().toISOString().slice(0, 10);

  function istNow() { // Date object whose UTC fields show IST wall-clock time
    return new Date(Date.now() + 5.5 * 3600 * 1000);
  }
  function fmt(d) { return d.toISOString().slice(0, 19).replace("T", " "); }

  // CSV line parser that handles quoted fields
  function parseCSV(text) {
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const out = []; let cur = "", q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) {
          if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
          else if (ch === '"') q = false;
          else cur += ch;
        } else if (ch === '"') q = true;
        else if (ch === ",") { out.push(cur); cur = ""; }
        else cur += ch;
      }
      out.push(cur);
      rows.push(out.map(s => s.trim()));
    }
    return rows;
  }

  // ---------------- throttles ----------------
  function throttle(gapMs) {
    let last = 0, chain = Promise.resolve();
    return () => (chain = chain.then(async () => {
      const wait = last + gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
    }));
  }
  const histGate = throttle(360);   // historical: max 3/sec
  const quoteGate = throttle(1050); // quote: max 1/sec

  class KiteError extends Error {
    constructor(msg, type) { super(msg); this.type = type; }
  }

  // ---------------- Kite API ----------------
  const Kite = {
    apiKey: "", accessToken: "", userName: "",

    load() {
      this.apiKey = Store.get("api_key", "");
      this.accessToken = Store.get("access_token", "");
      this.userName = Store.get("user_name", "");
    },

    loginUrl() { return `https://kite.zerodha.com/connect/login?v=3&api_key=${encodeURIComponent(this.apiKey)}`; },

    async request(method, path, form) {
      const headers = { "X-Kite-Version": "3" };
      if (this.accessToken) headers["Authorization"] = `token ${this.apiKey}:${this.accessToken}`;
      let body = "";
      if (form) {
        headers["Content-Type"] = "application/x-www-form-urlencoded";
        body = Object.entries(form).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
      }
      const r = await http(method, ROOT + path, headers, body);
      if (r.status === 0) throw new KiteError("Network error: " + r.body, "NetworkException");
      const ct = (r.body || "").trim();
      if (!ct.startsWith("{")) {
        if (r.status >= 400) throw new KiteError(`HTTP ${r.status}`, r.status === 429 ? "NetworkException" : "GeneralException");
        return ct; // CSV endpoints
      }
      const j = JSON.parse(ct);
      if (j.status === "error" || r.status >= 400) {
        throw new KiteError(j.message || `HTTP ${r.status}`, j.error_type || (r.status === 429 ? "NetworkException" : "GeneralException"));
      }
      return j.data;
    },

    async createSession(requestToken, apiSecret) {
      const checksum = window.Native ? window.Native.sha256(this.apiKey + requestToken + apiSecret) : "";
      this.accessToken = "";
      const d = await this.request("POST", "/session/token", { api_key: this.apiKey, request_token: requestToken, checksum });
      this.accessToken = d.access_token;
      this.userName = d.user_name || d.user_id || "";
      Store.set("access_token", this.accessToken);
      Store.set("user_name", this.userName);
      Store.set("session_date", today());
      return d;
    },

    async validate() {
      if (!this.apiKey || !this.accessToken) return false;
      try {
        const p = await this.request("GET", "/user/profile");
        this.userName = p.user_name || p.user_id || this.userName;
        return true;
      } catch (e) { return false; }
    },

    logout() {
      this.accessToken = ""; this.userName = "";
      Store.set("access_token", ""); Store.set("user_name", "");
    },

    async tokenMap() {
      const cacheName = "instruments_nse_v2.json";
      try {
        const c = JSON.parse(Store.readFile(cacheName) || "{}");
        if (c.date === today() && c.map) return c.map;
      } catch (e) { }
      const csv = await this.request("GET", "/instruments/NSE");
      const rows = parseCSV(csv);
      const hdr = rows[0], ix = n => hdr.indexOf(n);
      const iTok = ix("instrument_token"), iSym = ix("tradingsymbol"), iType = ix("instrument_type"), iSeg = ix("segment");
      const map = {};
      for (let k = 1; k < rows.length; k++) {
        const r = rows[k];
        if (r[iSeg] === "NSE" && r[iType] === "EQ") map[r[iSym]] = Number(r[iTok]);
        else if (r[iSeg] === "INDICES") map[r[iSym]] = Number(r[iTok]);   // e.g. "NIFTY 50"
      }
      if (!map["NIFTY 50"]) map["NIFTY 50"] = 256265;
      Store.writeFile(cacheName, JSON.stringify({ date: today(), map }));
      return map;
    },

    async historical(token, kiteInterval, days, fromStr) {
      // Kite allows up to ~2000 days of daily candles per request: split longer ranges.
      const MAXD = { day: 1900, "60minute": 380, "30minute": 190, "15minute": 190, "5minute": 95 }[kiteInterval] || 1900;
      const now = istNow();
      const start = fromStr ? new Date(fromStr.replace(" ", "T") + "Z") : new Date(now.getTime() - days * 86400000);
      let out = [];
      for (let a = start; a < now; a = new Date(a.getTime() + (MAXD + 1) * 86400000)) {
        const b = new Date(Math.min(now.getTime(), a.getTime() + MAXD * 86400000));
        const part = await this._historical(token, kiteInterval, fmt(a), fmt(b));
        out = out.concat(part);
      }
      const seen = new Set();
      return out.filter(k => (seen.has(k.t) ? false : (seen.add(k.t), true)));
    },

    async _historical(token, kiteInterval, from, to) {
      const path = `/instruments/historical/${token}/${kiteInterval}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
      for (let attempt = 0; attempt < 4; attempt++) {
        await histGate();
        try {
          const d = await this.request("GET", path);
          const daily = kiteInterval === "day";
          return (d.candles || []).map(k => ({
            t: daily ? k[0].slice(0, 10) : k[0].slice(0, 16).replace("T", " "),
            o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +(k[5] || 0),
          }));
        } catch (e) {
          if (e.type === "TokenException" || e.type === "PermissionException") throw e;
          if (e.type === "InputException") return [];
          await sleep(1000 * (attempt + 1));
        }
      }
      return [];
    },

    /** Your Zerodha demat holdings: [{symbol, qty, avg, ltp, exchange}] */
    async holdings() {
      const d = await this.request("GET", "/portfolio/holdings");
      return (d || []).map(x => ({
        symbol: String(x.tradingsymbol || "").toUpperCase(),
        exchange: x.exchange,
        qty: Number(x.quantity || 0) + Number(x.t1_quantity || 0),
        avg: Number(x.average_price || 0),
        ltp: Number(x.last_price || 0),
      })).filter(x => x.symbol && x.qty > 0);
    },

    async quotes(symbols) {
      const out = {};
      for (let k = 0; k < symbols.length; k += 400) {
        const chunk = symbols.slice(k, k + 400);
        const qs = chunk.map(s => "i=" + encodeURIComponent("NSE:" + s)).join("&");
        for (let attempt = 0; attempt < 3; attempt++) {
          await quoteGate();
          try {
            const d = await this.request("GET", "/quote?" + qs);
            for (const key in d) out[key.split(":")[1]] = d[key];
            break;
          } catch (e) {
            if (e.type === "TokenException") throw e;
            await sleep(1000 * (attempt + 1));
          }
        }
      }
      return out;
    },
  };

  // ---------------- Nifty constituent lists ----------------
  const INDEX_FILES = { "Nifty 50": "ind_nifty50list.csv", "Nifty 100": "ind_nifty100list.csv", "Nifty 500": "ind_nifty500list.csv" };
  const INDEX_SOURCES = [
    "https://nsearchives.nseindia.com/content/indices/",
    "https://archives.nseindia.com/content/indices/",
    "https://www.niftyindices.com/IndexConstituent/",
  ];
  const UA = { "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36", "Accept": "text/csv,*/*" };

  function parseIndex(text) {
    const rows = parseCSV(text);
    if (!rows.length) return [];
    const hdr = rows[0].map(h => h.toLowerCase());
    const iS = hdr.indexOf("symbol"), iC = hdr.indexOf("company name"), iI = hdr.indexOf("industry");
    if (iS < 0) return [];
    const seen = new Set(), out = [];
    for (let k = 1; k < rows.length; k++) {
      const s = (rows[k][iS] || "").toUpperCase();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push({ symbol: s, company: iC >= 0 ? rows[k][iC] : "", industry: iI >= 0 ? rows[k][iI] : "" });
    }
    return out;
  }

  async function loadIndex(name, force) {
    const f = INDEX_FILES[name], cacheName = "index_" + f;
    const cached = Store.readFile(cacheName);
    const cachedAt = Number(Store.get("index_time_" + f, "0"));
    if (cached && !force && Date.now() - cachedAt < 7 * 86400000) {
      const l = parseIndex(cached); if (l.length > 40) return { list: l, src: "saved list" };
    }
    for (const base of INDEX_SOURCES) {
      const r = await http("GET", base + f, UA, "");
      if (r.status === 200) {
        const l = parseIndex(r.body);
        if (l.length > 40) {
          Store.writeFile(cacheName, r.body); Store.set("index_time_" + f, Date.now());
          return { list: l, src: "downloaded from " + base.split("/")[2] };
        }
      }
    }
    if (cached) { const l = parseIndex(cached); if (l.length) return { list: l, src: "saved list (download failed)" }; }
    const bundled = Store.readAsset("lists/" + f);
    const l = parseIndex(bundled || "");
    if (l.length) return { list: l, src: "built-in list" };
    throw new Error("Could not download the " + name + " list. Check your internet and try again.");
  }

  // ---------------- live daily candle ----------------
  function mergeLiveDaily(candles, q) {
    if (!candles || !candles.length || !q) return candles;
    const o = q.ohlc || {}, ltp = q.last_price;
    if (!ltp || !o.open) return candles;
    const day = String(q.last_trade_time || q.timestamp || today()).slice(0, 10);
    const last = candles[candles.length - 1].t;
    if (day < last) return candles;
    const row = { t: day, o: +o.open, h: Math.max(+o.high || ltp, ltp), l: Math.min(+o.low || ltp, ltp), c: +ltp, v: +(q.volume || q.volume_traded || 0) };
    const base = candles.filter(k => k.t < day);
    base.push(row);
    return base;
  }

  function marketOpen() {
    const d = istNow(), wd = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes();
    return wd >= 1 && wd <= 5 && m >= 9 * 60 + 15 && m <= 15 * 60 + 30;
  }

  window.KiteLib = { Kite, Store, loadIndex, mergeLiveDaily, marketOpen, today, istNow, fmt, INDEX_FILES, parseCSV, hasNative };
})();
