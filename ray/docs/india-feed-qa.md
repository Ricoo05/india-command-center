# India feed QA report for Codex

- Baseline: `b2686b8ba0b575dc82551bb047f84458c73bca67`
- Branch: `claude/india-feed-qa`
- RUTHLESS reference: `fe6af5a068cd6e6f87e5b3fe62a5f917551f5a1a`, read only
- Date: 2026-12-28. All times are UTC unless marked otherwise.

## Summary

**Status on `claude/india-engine`: QA-01 to QA-16 are fixed and guarded by tests named after each finding in `tests/india-command.test.ts` and `tests/incidents.test.ts`.** The findings below are the original 28 December review and describe the code before those fixes. QA-05 now uses batch version 2: Ray states an origin only when the feed does (an issuing authority or an agency byline) and otherwise marks it "Not established".

The India scope filter, official and newsroom labels, cached-age handling, and v1 export shape work as intended and now have regression tests. No production code was changed.

The main risk is silent loss. In several cases Ray drops or erases India records while still reporting `OK`. Fix QA-01, QA-02 and QA-03 before the live demonstration. QA-05 needs a contract decision.

| ID | Priority | Finding | Test |
| --- | --- | --- | --- |
| QA-01 | High | World volume pushes India leads out of the feed | todo |
| QA-02 | High | A block page with HTTP 200 erases cached reports and shows `OK` | todo |
| QA-03 | High | A publisher date-format change shows `OK` with zero reports | todo |
| QA-05 | High | The same wire story counts as two independent sources in RUTHLESS | report only |
| QA-04 | Medium | A GDELT outage is labelled `PARTIAL` when no India data is possible | todo |
| QA-06 | Medium | Official releases dated today vanish from 00:00 to 05:25 IST | todo |
| QA-07 | Medium | RUTHLESS never receives the failure reason | todo |
| QA-08 | Medium | A whole-country tag looks the same as a city match in RUTHLESS | todo |
| QA-09 | Medium | A GDELT outage discards leads already captured | todo |
| QA-10 | Medium | Text between `<` and `>` is deleted from quoted headlines | todo |
| QA-11 to QA-16 | Low | See the end of the findings | report only |

"todo" means `tests/india-command.test.ts` contains a runnable reproducer that **currently fails**. Node lists it as `todo`, so it does not fail the suite. These are open defects, not passes. Remove the `todo` option as each fix lands.

## Results

| Command | Result |
| --- | --- |
| `node --import tsx --test tests/india-command.test.ts` | 26 tests: 17 pass, 0 fail, 9 todo. Same on Node 24.22.1 and 26.15.1. |
| `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` | All exit 0 on Node 24.22.1, finished 04:18. 101 tests: 92 pass (75 existing, 17 new), 0 fail, 9 todo. |

The second row is every stage of `pnpm check`. The stages were run once each, at the same time, instead of through the chained command. The build prints its large-chunk warning. pnpm 11.25.0 came from the Codex runtime because pnpm is not on PATH. Dependencies were installed with `--frozen-lockfile` and the lockfile is unchanged.

Two extra checks ran in disposable copies outside the repository:

- **Do the tests catch breakage?** 16 deliberate faults were introduced one at a time, such as removing the IN filter, refreshing a stale age, or allowing seven records. The new tests caught all 16.
- **Do the recommended fixes work?** Applied together, they made all 9 todo tests pass with no failure in the full suite. That trial code is not in this patch.

## Coverage added

- **Scope:** exact `IN` tags on both endpoints. `PK`, `UK`, `IND`, `in` and blank tags are excluded, including when the publisher or place name is Indian. An untagged maritime report off Mumbai stays excluded.
- **Labels:** publisher name and official or newsroom type are checked separately, and each link must point to its own record.
- **Leads:** GDELT leads never enter publisher records, carry no confirmation field, and keep index time apart from GDELT's event day.
- **Freshness:** stale cache keeps its content, age and error, also after a restart. Timeout, truncated XML, DOCTYPE, oversized and interrupted responses are covered. Unreadable dates are never replaced with the capture time.
- **Export:** exact Unicode excerpt, canonical link, stable ID on re-fetch, new ID on real changes, acknowledgment, duplicates, the one-to-six limit, exact v1 fields, and a visible omitted count.

All fixtures are labelled as test-only. The clock is mocked, storage is in memory, and any request to an unlisted host fails the test.

## Findings

### QA-01 High: world volume pushes India leads out of the feed

- **Location:** `server/incidents.ts:137`; the filters at `server/app.ts:135` and `server/app.ts:145` run later.
- **Reproduction:** 400 newer non-Indian leads plus one older `IN` lead.
- **Expected:** the India lead is returned, or the feed says it is incomplete.
- **Actual:** zero India leads with status `OK`.
- **Impact:** confirmed on real GDELT archives. The loss is worst when world news is busy.

| Four-batch window ending | Unique leads, world | Unique `IN` | `IN` returned |
| --- | --- | --- | --- |
| 2026-12-22 15:00 | 567 | 46 | **36** |
| 2026-12-17 17:00 | 480 | 14 | 14 |
| 2026-12-27 15:00 | 399 | 16 | 16 |
| 2026-12-24 08:00 | 332 | 22 | 22 |
| 2026-12-28 04:15, live | 226 | 15 | 15 |

- **Fix:** give `createIncidentProvider` an optional country code and filter before the sort and `slice(0,400)`. If the cap is still reached, report how many were left out.

### QA-02 High: a block page with HTTP 200 erases cached reports

- **Location:** `server/updates.ts:55` accepts any well-formed XML, then line 138 overwrites the cache.
- **Reproduction:** one good RBI fetch, then a well-formed `<html>` "Access denied" page with status 200.
- **Expected:** `STALE`, the earlier report kept with its age, and an error.
- **Actual:** `OK`, zero reports, a new capture time, and the good copy is gone.
- **Impact:** an outage looks like a quiet news day.
- **Fix:** throw unless the root element is `rss`, `feed` or `RDF`. A valid empty feed can stay `OK`.

### QA-03 High: a date-format change shows `OK` with zero reports

- **Location:** `server/updates.ts:46` and `:90`.
- **Reproduction:** the same RBI item, with its date changed to `28/12/2026 14:30`.
- **Expected:** a visible warning and the cached reports kept.
- **Actual:** `{"status":"OK","count":0}` and the cache is overwritten.
- **Impact:** partial rejection is invisible too. In the live check SEBI sent 30 items and Ray kept 3. Many are excluded by design, but nothing says 27 were skipped.
- **Fix:** throw when every item has an unreadable date. Also add a `skipped` count to the source status.

### QA-05 High: one wire story counts as two sources (contract request)

- **Location:** `shared/ruthless.ts:3`. `originGroup` is always the publisher ID.
- **Reproduction:** export the same agency headline from The Hindu and The Indian Express, stage it with RUTHLESS `stageRay`, then run `scanSignals` with `minGroups: 2`.
- **Expected:** two copies of one wire story do not meet a two-source threshold unnoticed.
- **Actual:** `sourceGroupCount: 2, thresholdMet: true`.
- **Impact:** RUTHLESS labels the field "Underlying source group" and counts distinct values. Ray fills it with the outlet, so repetition can look like corroboration. RUTHLESS does warn that groups do not prove independence, but the number still crosses the threshold.
- **Limits:** this used a fixture. The live check found no identical headlines across the two newsrooms and no PTI, ANI or IANS byline in the feed text. Feed text alone will not reliably reveal syndication.
- **Request:** decide how Ray marks an unknown origin. The smallest v1-compatible step is a sentence in `accessNote`, such as "Original reporting source not established", plus a warning when selected newsroom passages match. A later contract version could separate publisher from origin and add an "origin confirmed by analyst" flag. The batch file also has no official or newsroom field, so that label is lost on the offline route.

### QA-04 Medium: a GDELT outage is labelled `PARTIAL`

- **Location:** `server/app.ts:146`.
- **Reproduction:** GDELT returns 503 while the maritime relay answers.
- **Expected:** `OFFLINE`, as `/api/ruthless/feed` reports at the same moment.
- **Actual:** `/api/incidents` says `PARTIAL` with zero reports.
- **Impact:** maritime items never carry a country tag, so they cannot supply India reports. The error text is still present, which limits the harm.
- **Fix:** return `news.status` unchanged. Consider a count of untagged maritime reports left out.

### QA-06 Medium: today's official releases vanish until 05:25 IST

- **Location:** `server/updates.ts:46` and `shared/ruthless.ts:14`.
- **Reproduction:** at 01:30 IST on 29 December, RBI and SEBI items dated 29 December.
- **Expected:** both are listed with their date.
- **Actual:** both are dropped with no count. From 05:25 to 05:30 IST they reach Ray, but the exporter refuses them and counts them as omitted.
- **Fix:** compare `publisherDate` with the calendar date in India, and derive `recordedAt` in the same zone for RBI and SEBI. RUTHLESS refuses a `recordedAt` later than its own local date, so check this on a computer that is not set to Indian time.

### QA-07 Medium: RUTHLESS never receives the failure reason

- **Location:** `server/app.ts:134` and `:139`.
- **Actual:** `error` and `count` are dropped for publishers, and `error` is dropped for the index.
- **Fix:** pass them through. The RUTHLESS proxy forwards both objects without checking their fields.

### QA-08 Medium: country-level and city-level tags look the same

- **Location:** `server/app.ts:136`.
- **Actual:** `/api/incidents` has `precision` (`area` or `place`). The RUTHLESS feed drops it, so "India" as a whole looks as specific as "Mumbai".
- **Fix:** include `precision`.

### QA-09 Medium: an outage discards captured leads

- **Location:** `server/incidents.ts:151`.
- **Reproduction:** one good fetch, then GDELT is down ten minutes later.
- **Expected:** the earlier leads stay, with their original batch time and an error.
- **Actual:** an empty list and no batch time. Publishers keep their cache in the same situation.
- **Fix:** on `OFFLINE`, keep the previous result, its times and the error. Do not label it `OK`.

### QA-10 Medium: comparison signs are deleted from headlines

- **Location:** `server/updates.ts:25`.
- **Reproduction:** `CPI <4% while growth >6%`.
- **Actual:** `CPI 6%`, which is then exported as an exact excerpt. The meaning changes.
- **Limits:** no live title contained this pattern on 28 December.
- **Fix:** only strip `<` when a letter, `/` or `!--` follows.

### Low priority, all reproduced

- **QA-11:** double-encoded entities stay in the text. 9 of 10 live RBI summaries contained some, such as a literal `&nbsp;`.
- **QA-12:** the 75-item cap at `server/updates.ts:99` is silent. The live Indian Express feed had 200 items, Ray kept 75, and `omitted` was 0. How many of the other 125 were inside the 14-day window was not measured.
- **QA-13:** for 60 seconds after a failure, "Publisher refresh is in cooldown." replaces the real cause, such as HTTP 503.
- **QA-14:** cached reports expire after 24 hours. The source then shows `OFFLINE` with no last capture time, as if it had never worked.
- **QA-15:** a newsroom time without a zone is read in the computer's own time zone, with no uncertainty note. `09:00:00` became 09:00 UTC on one host and 03:30 UTC on another. Live feeds currently include a zone.
- **QA-16:** a corrected headline gets a new ID, but `supersedesExternalRecordId` is always blank, and RUTHLESS `parseRayBatch` accepts only blank. Both versions stay current in RUTHLESS.

## For Antigravity, UI only

- The India "Published reports" view can only show maritime items, and those are always filtered out. It will always be empty while still showing a ReCAAP relay time. Explain this or hide the view.
- When QA-07 and QA-08 land, RUTHLESS `#ray` needs somewhere to show the failure reason and "whole country" against "place".

## What an `IN` tag means

It is GDELT's automated guess at where the action in an article happened. It does not confirm the event, its place or its date. The publisher's nationality plays no part. An `IN` tag with `area` precision may mean only "somewhere in India". An untagged report is unknown, not foreign.

## Live observations

These are single observations and must not become test constants.

| Time | Check | Result |
| --- | --- | --- |
| 04:16 | Smoke script on the running preview, port 4733 | Contract OK, upstream OK. RBI 10, SEBI 3, The Hindu 60, Indian Express 75, 15 IN-tagged leads, 0 omitted. |
| 04:17 | One direct read of the four publisher feeds | Items sent: RBI 10, SEBI 30, The Hindu 60, Indian Express 200. |
| 04:15 to 04:17 | GDELT windows | See QA-01. |

The preview was only read. It was not confirmed that it runs the same code as the baseline.

## Smoke script

```powershell
node scripts/check-india-feeds.mjs --live --port 4173
```

Without `--live` and a port it contacts nothing. It sends one GET to `127.0.0.1`, never follows redirects, stops after 25 seconds, and prints no headlines. Ray may refresh a publisher whose normal interval has passed. Exit codes: 0 healthy, 1 contract failure, 2 upstream degraded, 3 Ray unreachable, 64 usage. It was also tested against nine faulty or degraded local test servers.

## Not tested

- Playwright UI tests, browser staging and the RUTHLESS test suite.
- A real publisher outage. Failures were simulated.
- Whether individual GDELT locations are correct.
- OpenAI, paid providers, aircraft and vessel tracking.
