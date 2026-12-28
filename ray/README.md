# Ray (OMNIS)

The globe and news desk of the India Command Center. It runs on your own computer and
reads public sources directly.

- A Cesium globe with real satellite imagery, relief rendered in Blender, terrain and
  building shapes at close range. NASA daily imagery can be compared by date.
- Reports from the Reserve Bank of India, SEBI, The Hindu and The Indian Express, with
  their own links, times and stable IDs.
- Unverified India news links from GDELT, and [rising reports](docs/early-warning.md) by state.
- Earthquakes, natural events, sampled airline traffic and a few regional ship feeds.
- Export of chosen reports to RUTHLESS, and manual research briefs. Nothing is posted
  automatically.

## Run

The command at the top of the repository starts Ray and RUTHLESS together. For Ray alone:

```sh
npx pnpm@11.25.0 install --frozen-lockfile
npx pnpm@11.25.0 build
npx pnpm@11.25.0 start
```

Open http://127.0.0.1:4173. No account or paid key is needed. Optional keys go in
`.env.local`, which Git ignores.

## Check

```sh
npx pnpm@11.25.0 check
npx pnpm@11.25.0 test:ui
node --import tsx qa/handoff.mjs --ruthless ../ruthless
node qa/frame-rate.mjs
```

The last three use Microsoft Edge. `test:ui` needs the internet and serves the
production build from `check`. Stop any server on port 4173 first or set `PORT`
and `OMNIS_TEST_BASE_URL` to use the same free port.

## Privacy

The server accepts connections from this computer only. A place search goes to
OpenStreetMap's Nominatim, and map tiles come from the providers listed in
[third-party notices](THIRD_PARTY_NOTICES.md). Research data stays in `data/omnis.sqlite`.
