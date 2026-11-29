# Flagsmith DevTools

A Chrome extension for **self-hosted Flagsmith**. See the flags for the current user and flip them
**for just yourself**, without opening the dashboard and without touching anyone else's flags.

It works through Flagsmith's identity overrides: every change is stored as a feature state on
*your identity*, never on the environment, so the rest of your team is unaffected. "Reset" deletes
the override and you fall back to the shared state.

![Panel with an override](docs/panel-override.png)

*Alice flips `dark_mode` for herself. Bob, and everyone else, still see the shared value.*

| Alice (overridden) | Bob (unchanged) |
| --- | --- |
| ![Alice](docs/demo-alice.png) | ![Bob](docs/demo-bob.png) |

## Try it in 3 commands

Requires Docker and Node 18+.

```bash
git clone https://github.com/NambertJones/flagsmith-devtools && cd flagsmith-devtools
docker compose up -d          # Flagsmith on :8000, demo app on :8080
node scripts/seed.mjs         # creates admin, project and demo flags, prints your keys
```

Then load the extension:

1. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, pick `extension/`.
2. Click the toolbar icon (or open DevTools → **Flagsmith** tab) and paste the four values the seed
   script printed (also saved in `devtools.config.json`). Approve the host permission prompt.
3. Open the demo URL printed by the seed script, flip `dark_mode` in the panel, and the page
   reloads with your override. Open the demo with `&identity=bob` to see that Bob is unaffected.

Dashboard login: `admin@example.com` / `DevTools-demo-1234` (demo values, change for real use).

## Why this one

Other Flagsmith dev tools are libraries you add to *your app's code* and keep overrides local to one
browser. This is a browser extension: **no app changes**, and the override is a real server-side
identity override.

| | In-app toolbars | Flagsmith DevTools |
| --- | --- | --- |
| Needs code changes in the app | Yes | **No** |
| Works on any site using Flagsmith (staging, a teammate's branch) | No | **Yes** |
| Override visible to your backend, mobile app and other browsers | No (local only) | **Yes** (stored on your identity) |
| Affects other users | No | **No** |
| Finds API URL, key and identity from the page's own traffic | No | **Yes** (DevTools tab) |
| Overrides auto-expire so you never forget one | No | **Yes** (default 1 hour) |

## How it works

| Action | Endpoint |
| --- | --- |
| Evaluated flags for you | `GET /api/v1/identities/?identifier=` (client env key) |
| Shared baseline | `GET /api/v1/flags/` (client env key) |
| Find or create your identity | `GET/POST /api/v1/environments/{key}/identities/` (admin token) |
| List / set / update / delete overrides | `…/identities/{id}/featurestates/` (admin token) |

Writes only ever target `…/identities/{id}/featurestates/`. A test asserts this.

## Notes and limits

- Auto-reset removes the override on the server when its timer fires (the browser must be running).
- Auto-detect needs the DevTools **Flagsmith** tab open while the page makes its Flagsmith calls.
- Targets the default (core/Postgres) Flagsmith API. Edge-API deployments use different override
  endpoints and are not supported yet.
- The admin token is stored in `chrome.storage.local` of your browser profile. Use a token for a
  user with access to the dev/staging environment only.
- The extension asks for host access only to the API origin you configure.
- Your identity must match the identifier your app passes to the Flagsmith SDK.

## Development

```bash
npm test            # unit tests (API client, detection, expiry) against an in-memory fake Flagsmith
npm run test:live   # API client against your running local Flagsmith
npm run test:e2e    # loads the real extension in Chrome and drives it against live Flagsmith
npm run icons       # regenerate extension icons
```

No build step: edit `extension/` and hit reload on `chrome://extensions`.

## License

MIT
