# Submission text (paste into the form)

**Project name:** Flagsmith DevTools

**Track:** 3 - Build on Open Source Flagsmith

**One-liner:** A Chrome extension that lets you flip Flagsmith flags for just yourself, on your own
self-hosted Flagsmith, without opening the dashboard and without touching anyone else's flags.

**Problem:** Testing a flag locally or on staging means opening the Flagsmith dashboard, finding the
flag and flipping it for the whole environment. It is slow, and it changes the experience for every
teammate and tester using that environment.

**What it does:**
- Shows the flags evaluated for your identity, side by side with the shared environment state.
- Toggle a flag or edit its value; the change is stored as a server-side **identity override** on your
  identity only. Reset one flag or all of them.
- **No app code changes**: works on any page that uses Flagsmith, because it is a browser extension.
- **Auto-reset**: overrides expire after 15 min / 1 h / 8 h so a forgotten override can't linger.
- **Auto-detect**: the DevTools tab reads the page's own Flagsmith calls and offers the API URL,
  environment key and identity.
- Because overrides live on the server, your backend and other devices see them too.

**Why it is reusable (Track 3):** MIT licensed, no build step, no dependencies, works with any
self-hosted Flagsmith (core API) by pointing it at your API URL. Includes a one-command local
Flagsmith, seed script, demo app, unit tests, a live API test and a real-Chrome end-to-end test.

**Try it in 3 commands:**
```
git clone https://github.com/NambertJones/flagsmith-devtools && cd flagsmith-devtools
docker compose up -d
node scripts/seed.mjs
```
Then load `extension/` unpacked at `chrome://extensions` and paste the values the script prints.

**Tech:** Chrome Manifest V3, vanilla JS, Flagsmith REST API (identities and identity feature states),
Docker Compose, Node test runner.

**Links:** repo `https://github.com/NambertJones/flagsmith-devtools` · demo video `<video-url>`
