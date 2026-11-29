# Nifty Pattern Scanner (Android)

An Android app that connects to your Zerodha Kite Connect account, lets you pick Nifty 50 / 100 / 500 stocks, and scans live candles for bullish patterns.

## Install
1. Open the repo's **Releases** page (or the **Actions** tab) on your phone.
2. Download the latest `NiftyScanner-v1.0.x.apk` and open it.
3. If Android asks, allow "Install unknown apps" for your browser or Files app.

Every push to `main` builds a new APK automatically. New versions install over the old one and keep your login and settings.

## First use
1. **Account tab**: enter your Kite Connect API key and secret, then tap **Log in with Zerodha**.
   The app catches Zerodha's redirect by itself, so any Redirect URL in your Kite app works.
2. **Scan tab**: choose a stock list, a sector (optional), a timeframe and patterns, then tap **Start scan**. The stock lists are:
   - Nifty 50, Nifty 100 or Nifty 500
   - **💼 Holdings**: loaded live from your Zerodha account
   - **⭐ My list**: symbols you type or paste in, such as `RELIANCE, TCS`. Yahoo-style `TCS.NS` also works.
3. **Results tab**: stocks are ranked by score. Tap a stock to see its chart with the pattern marked.

Zerodha expires sessions every morning, so you log in once a day. Your Kite plan must include historical data.

## Daily swing report
Every scan gives **every stock** in your list:
- **Verdict:** Strong Bullish, Bullish, Neutral, Bearish or Strong Bearish, with the reasons. It scores trend (50/200-DMA), momentum (RSI, MACD), strength vs NIFTY, distance from the 52-week high, and bullish/bearish patterns.
- **🎯 Setup flag and trade plan:** entry, a stop at 3×ATR, a target at 9×ATR (3R), and quantity sized to your capital and risk %. These are the Swing_Trading bot's rules. A setup needs:
  - a bullish verdict
  - a bullish pattern today
  - RSI below 80
  - beating NIFTY over 3 months
  - NIFTY above its 200-DMA
- **Action for each holding:** hold, trail the stop, or consider exiting. Exits trigger on a 3×ATR trailing stop, a strong bearish verdict, or a weekly close below the 10-week average.
- **Market card:** shows NIFTY's trend against its 50 and 200-DMA.

There are 19 bearish patterns (Shooting Star, Bearish Engulfing, Evening Star, Death Cross, 20-bar breakdown and more). They act as warnings and are backtested too.

## Backtest tab
Tests all 27 patterns on 2, 3 or 5 years of daily data from your Kite account, using the same rules as the Swing_Trading bot:
- **Entry and exit:** buy at the next day's open, sell after 5, 20 or 60 trading days.
- **Costs:** 0.30% per trade.
- **Edge:** the pattern's average return minus the return of buying any stock on any day.
- **Robust:** at least 30 signals (10+ in each half), positive edge in both halves of the period, and t-stat ≥ 2.
- **Market filter:** optional view of days when NIFTY is above its 200-day average only.

You can then switch on **"Use these results for scoring"**. Scanner scores will then come from tested edge instead of fixed star ratings.

## Patterns (46: 27 bullish, 19 bearish)
- **Candlestick:** Hammer, Inverted Hammer, Dragonfly Doji, Bullish Engulfing, Bullish Harami, Piercing Line, Morning Star, Three White Soldiers, Tweezer Bottom, Bullish Marubozu
- **Breakout:** 20-bar breakout with volume, 52-week high, Inside bar breakout, Volume surge
- **Indicator:** Golden Cross, Reclaimed 200 SMA, EMA 9/21 cross, MACD cross, RSI oversold bounce
- **Strategy** (ported from `Swing_Trading/bot/strategies.py`): Momentum Breakout, RSI-2 Dip in Leader
- **Chart pattern** (ported from `Swing_Trading/legacy/`): Cup & Handle, VCP, Bull Flag, Ascending Triangle, Double Bottom, Inverted H&S

The ported detectors were checked against the original Python code:
- 30,000 chart-pattern cases matched exactly.
- Every momentum and RSI-2 signal matched exactly.

## Notes
- **First scan speed:** Kite allows about 3 history requests per second, so the first scan takes about 20 s for Nifty 50 and about 3 min for Nifty 500. Daily candles are then cached for the day.
- **Live refresh:** refreshing runs while the app is open. "Keep screen on" helps during market hours. Android may pause the app when it is in the background.
- **Signing key:** `app/release.keystore` is a signing key for this personal app, kept in the repo so updates install over each other.

*Technical signals only, not investment advice.*

## Code
- `app/src/main/assets/`: the app itself (HTML/JS).
  - `patterns.js`: candlestick, indicator and strategy rules
  - `chartpatterns.js`: chart-pattern detectors
  - `backtest.js`: the backtest engine
- `app/src/main/java/.../MainActivity.java`: Android shell. It handles HTTP without browser CORS limits, storage and notifications.
- `LoginActivity.java`: the Zerodha login screen, which captures `request_token`.
