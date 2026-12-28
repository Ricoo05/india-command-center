# Early-warning headline evaluation

The Ray view lists recent publisher headlines to read first. The rules look for words that state an event, show the exact match and link to the original. They do not predict attacks or confirm that a report is true.

## Why the rules changed

The older passage rules (`detection-core.mjs`) need wording such as "reported" near a signal. On 28 December 2026 they flagged none of 180 real Indian headlines, and 1 of the next 93, although 40 of those 273 stated an event worth reviewing. They had only been tested on authored passages. `headline-signals.mjs` now reads Ray headlines. The older rules still read longer passages.

## Results

One capture of Ray's India feed, taken at 05:18 UTC on 28 December 2026. Labels were made from headline text only.

| Rules | Headlines | Used for tuning | Needed review and found | False alerts |
| --- | --- | --- | --- | --- |
| Older passage rules | 93 later | No | 1 of 17 | 0 of 1 |
| Headline rules, version 1 | 93 later | No | 9 of 17 (31% to 74%) | 4 of 13 (13% to 58%) |
| Headline rules, version 2 | same 93 | Yes | 15 of 17 | 0 of 15 |

Ranges are 95% Wilson intervals. Only the rows marked "No" estimate how the rules behave on new headlines. Version 2 needs its own check on headlines published after it was written. The first ten later headlines are too few to judge: it found one of the two that needed review, missed a fatal road accident, and raised one false alert.

## Limits

- One reviewer, an AI, wrote the rules and the labels. An independent person should relabel them.
- One week, two newsrooms and two regulators, English headlines only. RBI and SEBI rarely publish safety events.
- A headline that is not listed is not evidence of safety.
- Lead time was not measured. Headlines mostly state events that already happened.

## Run it again

```powershell
node scripts/evaluate-headlines.mjs --feed http://127.0.0.1:4173/api/ruthless/feed --sheet labels.json --after 2026-12-28T05:20:00Z
```

Fill `needsReview` with true or false for each headline. The sheet does not show what the rules say. Then:

```powershell
node scripts/evaluate-headlines.mjs --feed http://127.0.0.1:4173/api/ruthless/feed --labels labels.json --errors
```

`evaluation/india-headlines.json` holds the definition and the labels by record ID, without publisher text.
