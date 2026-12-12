# Watchdog Wallet

**Live site:** https://rohitrathod013.github.io/Watchdog-Wallet/

Watchdog Wallet is a personal finance dashboard. Track your balance, spending, budgets, goals and bills; chat with friends, split bills and pay each other back; call them by voice or video; and ask **Grace**, a German Shepherd puppy assistant, about your money in plain words.

Sign up to use it with your own data, or press **Explore the demo** on the login screen to look around with sample data and no account.

## Screenshots

| Dashboard | Grace, the assistant |
| --- | --- |
| ![The dashboard overview: balance, income, expenses, net profit and savings goals](docs/screenshots/overview.png) | ![Grace answering "How am I doing this month?" with a summary of the month](docs/screenshots/grace.png) |
| **Accounts** | **Planning** |
| ![Accounts: main, savings, a credit card and cash, with the credit card's utilisation and due date](docs/screenshots/accounts.png) | ![Planning tools: emergency fund meter, pause budgets, sinking funds and savings challenges](docs/screenshots/planning.png) |

<p align="center"><img src="docs/screenshots/phone.png" alt="The dashboard on a phone, in dark mode" width="280"></p>

## Highlights

- **Your money**: transactions, accounts (checking, savings, cash, credit cards), repeating payments, bank statement import (CSV and PDF), receipt photos, reconciling, notes and tags, and CSV exports.
- **Budgets and planning**: category budgets with rollover and locking, an emergency fund meter, sinking funds, paycheque breakdown, savings challenges, a debt payoff planner and net worth.
- **Friends**: live chat with photos, videos, files and voice notes; send, request and split money; groups of up to 25 with settle-up, shared goals and trip budgets; and family accounts with an allowance.
- **Voice and video calls**: call a friend from their chat. It rings anywhere in the app (and on their phone when the app is closed), with mute, camera off, switch camera and a call history in the chat.
- **Grace, the assistant**: answers questions from your own data, finds transactions, forecasts your month-end balance, reads receipts, and takes actions like "pay the electric bill", always with a confirm step. Every figure she gives has a **How I got this** link.
- **Grace, the guard dog**: auto-lock, a large-payment check, first-payment warnings, privacy blur and a scam checker that explains its score.
- **On-device ML**: spots unusual spending, gives the month-end forecast as a range, and learns your categories. It runs in your browser, on your own data.
- **Markets**: a crypto and stock watchlist with live prices, tracked investments with gains and dividends, and exchange rates.
- **Security**: row level security on every table, two-step login, passkey unlock and a list of signed-in devices.
- **Everywhere**: seven languages (including Arabic right-to-left), light, dark and sunrise-to-sunset themes, installable as an app, works offline, push notifications, and checked against WCAG 2.1 AA.

**The full guide, [docs/FEATURES.md](docs/FEATURES.md), covers every feature and how each part works.**

## Tech stack

React 19, Vite 8 and Framer Motion 12, with plain CSS and design tokens. No UI kit and no chart library: every chart is hand-built SVG.

- **Backend:** [Supabase](https://supabase.com) for auth (with two-step login), Postgres with row level security, storage, Realtime, Edge Functions and pg_cron.
- **Calls:** WebRTC in the browser, with a [Cloudflare](https://developers.cloudflare.com/realtime/turn/) TURN relay.
- **Payments:** Stripe Checkout, for card top-ups and payment links.
- **Grace:** Google Gemini for free-form answers (Groq as backup), Fuse.js for typo matching and Tesseract.js for reading receipts.
- **Other services:** WebAuthn passkeys, Web Push, Postmark (receipts by email), the Gmail API, Brevo (statement emails) and Sentry (error tracking).

## Browser support

The latest Chrome, Edge, Safari and Firefox, on desktop and mobile. The liquid theme switch uses the View Transitions API; other browsers get a smooth colour fade instead. Calls need camera and microphone access.

## Credits

- Icons: custom SVG paths in `src/components/Icon.jsx`
- Font: [Inter](https://rsms.me/inter/) (SIL Open Font License)
- Animation: [Framer Motion](https://motion.dev) (MIT)
- Accounts and database: [Supabase](https://supabase.com)
- Typo matching: [Fuse.js](https://www.fusejs.io) (Apache 2.0)
- Receipt reading: [Tesseract.js](https://tesseract.projectnaptha.com) (Apache 2.0)
- Exchange rates: [Frankfurter](https://frankfurter.dev) (European Central Bank data)
- Crypto prices: [CoinGecko](https://www.coingecko.com)
- Stock prices: [Finnhub](https://finnhub.io)
- Public holidays: [Nager.Date](https://date.nager.at)
- Call relay: [Cloudflare Realtime TURN](https://developers.cloudflare.com/realtime/turn/)

## Copyright

© 2026 Rohit Rathod · Watchdog Wallet. All rights reserved.

