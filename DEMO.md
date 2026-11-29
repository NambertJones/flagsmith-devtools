# 2-minute demo script

**Setup (do before recording):** `docker compose up -d`, `node scripts/seed.mjs`, load `extension/` at
`chrome://extensions`, paste the four values into the panel once.

1. **The problem (15s).** "To test a flag on staging I normally open the Flagsmith dashboard and flip it
   for the whole environment. That is slow, and everyone else sees my experiment."
2. **Two users side by side (15s).** Open `http://localhost:8080/?env=<key>&identity=alice` and, in a
   second window, the same URL with `identity=bob`. Both show light mode.
3. **Flip it for yourself (30s).** In Alice's window open the extension, tick `dark_mode`. The page
   reloads in dark mode. Point at the **overridden** badge.
4. **Prove nobody else is affected (20s).** Reload Bob's window: still light. Open the Flagsmith dashboard
   (`localhost:8000`) and show the environment's `dark_mode` is still off, with an identity override on
   `alice`.
5. **Safety net (15s).** Show the "auto-reset after 1 hour" selector: forgotten overrides clean
   themselves up. Click **Reset** to remove it now.
6. **Zero setup (15s).** Open DevTools → Flagsmith tab on any site that uses Flagsmith: the panel offers
   the API URL, environment key and identity it saw in the page's own requests.
7. **Close (10s).** "Self-hosted, MIT, no code changes in your app, three commands to try."
