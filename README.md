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
2. **Scan tab**: choose Nifty 50, 100 or 500, a sector (optional), a timeframe and patterns, then tap **Start scan**.
3. **Results tab**: stocks are ranked by score. Tap a stock to see its chart with the pattern marked.

Zerodha expires sessions every morning, so you log in once a day. Your Kite plan must include historical data.

## Patterns (19)
- **Candlestick:** Hammer, Inverted Hammer, Dragonfly Doji, Bullish Engulfing, Bullish Harami, Piercing Line, Morning Star, Three White Soldiers, Tweezer Bottom, Bullish Marubozu
- **Breakout:** 20-bar breakout with volume, 52-week high, Inside bar breakout, Volume surge
- **Indicator:** Golden Cross, Reclaimed 200 SMA, EMA 9/21 cross, MACD cross, RSI oversold bounce

## Notes
- **First scan speed:** Kite allows about 3 history requests per second, so the first scan takes about 20 s for Nifty 50 and about 3 min for Nifty 500. Daily candles are then cached for the day.
- **Live refresh:** refreshing runs while the app is open. "Keep screen on" helps during market hours. Android may pause the app when it is in the background.
- **Signing key:** `app/release.keystore` is a signing key for this personal app, kept in the repo so updates install over each other.

*Technical signals only, not investment advice.*

## Code
- `app/src/main/assets/`: the app itself (HTML/JS). `patterns.js` holds the pattern rules.
- `app/src/main/java/.../MainActivity.java`: Android shell. It handles HTTP without browser CORS limits, storage and notifications.
- `LoginActivity.java`: the Zerodha login screen, which captures `request_token`.
