# India Command Center

A local workspace for following public reports about India and turning them into cited assessments. It joins two apps that run on your own computer:

- **Ray** (`ray/`) shows the globe, the news desk and the map layers.
- **RUTHLESS** (`ruthless/`) keeps each report's source, checks what supports it, and helps you write the brief.

![Ray's globe and India news queue on 28 December 2026](docs/ray.jpg)

## Start

You need [Node.js 24.14 or later](https://nodejs.org/) and an internet connection. No account or paid key is needed.

```sh
git clone https://github.com/Ricoo05/india-command-center.git
cd india-command-center
npm run setup
npm start
```

Ray opens at http://127.0.0.1:4173 and RUTHLESS at http://127.0.0.1:4181/#ray. Press Ctrl+C to stop both. Set `RAY_PORT` or `RUTHLESS_PORT` to use other ports.

### Desktop icon on Windows

```sh
npm run desktop
```

This puts an **India Command Center** icon on your desktop. It opens Ray in its own window, without a terminal, and closing the window stops both apps. For full screen, use the button in the top bar or press F11. It uses the Edge or Chrome already on your computer, with a separate browser profile in `.app/`. Run it again if you move the folder.

## What it does

1. Ray collects reports from the Reserve Bank of India, SEBI, The Hindu and The Indian Express. It also lists unverified India news links from GDELT.
2. You send reports to RUTHLESS through the local feed, or as a file when you are offline. Source links, times, excerpts and record IDs stay the same, and sending a report twice adds nothing.
3. RUTHLESS shows what supports each report: one source, an official release, separate origins that agree, repeats of one origin, or accounts that conflict.
4. You compare reports, record a judgment, and save an assessment that cites its sources.

Rising reports list the Indian states with far more protest or violence news links than usual.

## Agency pilot

The pilot adds accounts and a second person's approval to the same evidence workflow. An analyst adds reports and writes a cited brief, and a different person approves that exact version or asks for changes. Every step is recorded.

```sh
npm run pilot:setup -- --admin <username> --name "<full name>"
npm run pilot
```

After the setup, the desktop app starts the pilot too, and **Open agency pilot** at the bottom left of Ray opens it. You only need `npm run pilot` to use the pilot by itself.

It opens at http://pilot.localhost:4291/pilot/ and keeps its accounts and database apart from the desktop app. It is a rehearsal for one computer, with public material and test accounts only. It has not had an independent security or accessibility review. See [the guide](ruthless/backend/PILOT.md), [the goals and results](docs/agency-pilot-acceptance.md) and [the plan for an agency server](docs/agency-deployment.md).

## What it does not do

- **It does not decide that a report is true.** It shows the recorded support, and a person decides.
- **It does not predict attacks.** On 34 later days, 27% of rising-report warnings were followed by a rise in news links, against 5% by chance. The rule found 23% of the rises. See [how it was tested](ray/docs/early-warning.md).
- It does not track people, post to social media, or act on its own.
- The desktop app has no sign-in and supports one person on one computer. The pilot has accounts, and can be set up on an agency's server with its own sign-in, but nobody has done that or reviewed it yet. Do not use either for sensitive work without a security review.

Map coverage varies. Aircraft positions are samples, and ship positions near India need an optional AISStream key. Satellite pictures are not live.

## Check it

```sh
npm run check
```

This runs type checks, lint, a production build, both test suites and a search for leaked keys. [Ray's README](ray/README.md) lists the browser tests.

## Data and credits

Your work stays in local databases that Git ignores. Tests use made-up reports that are labelled as fixtures. Live reports come from their publishers.

The Earth relief was rendered in Blender from public elevation data. See [Ray's notices](ray/THIRD_PARTY_NOTICES.md) and [RUTHLESS's rights and attribution](ruthless/RIGHTS_AND_ATTRIBUTION.md) for every source.

No open-source licence has been chosen, so normal copyright applies.
