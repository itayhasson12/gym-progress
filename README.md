# Gym Progress

Personal workout tracker for iPhone, built as an installable PWA. All data stays
on the device in IndexedDB. There is no server.

- Spec and data model: [docs/spec.md](docs/spec.md)
- Project rules: [CLAUDE.md](CLAUDE.md)

## Develop

```sh
npm install
npm run dev        # dev server at http://localhost:5173
npm test           # database tests (fake-indexeddb)
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/ locally
npm run icons      # regenerate the placeholder icons in public/
```

Service workers and `crypto.randomUUID` need HTTPS or localhost. To try the app
on the phone, use the deployed site, not the dev server over Wi-Fi.

## Deploy (GitHub Pages)

Every push to `main` runs [.github/workflows/deploy.yml](.github/workflows/deploy.yml):
type-check, tests, build, deploy. A failing test blocks the deploy.

One-time setup:

1. Create an empty GitHub repo and push this project to `main`. On a free account
   the repo must be public for Pages. Only the code is public; the data never
   leaves the phone.
2. In the repo, go to Settings → Pages and set Source to **GitHub Actions**.

The base path comes from the Pages settings, so the repo name isn't hard-coded.
Keep the URL stable anyway: the installed app's data is tied to it.

## Install on iPhone

Open the site in Safari, then Share → Add to Home Screen, and always use the
Home Screen app:

- it keeps its own data, separate from Safari tabs
- removing it from the Home Screen can delete that data

Progress → gear icon shows the install status: Home Screen app or browser,
offline support, persistent storage, storage used, and Screen Wake Lock.

## Database

Dexie schema and version history: [src/db/db.ts](src/db/db.ts). Released
versions are frozen. To change the schema, add the next version with an upgrade
function and a test that seeds the old version and checks that nothing was lost.
