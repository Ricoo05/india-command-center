# Rising reports

Ray compares each Indian state's protest and violence reports with its own usual level. It counts distinct article links in the public GDELT daily index, compares one complete day with the 28 days before it, and lists the states that are unusually high.

A warning means that more links appeared than usual. It does not confirm an event and it does not predict an attack.

## How well it works

A warning is correct when the next three days together have at least 1.5 times the usual number of links, and at least six more than usual.

| Period in 2026 | Used to pick the rule | Warnings | Followed by a rise | Rises found | By chance |
| --- | --- | --- | --- | --- | --- |
| 18 October to 19 November | Yes | 80 | 16 (20%) | 16 of 100 | 4.5% |
| 20 November to 23 December | No | 99 | 27 (27%) | 27 of 118 (23%) | 5.1% |

About three in four warnings are false, and the rule misses about three in four rises. Use it to decide what to read first.

Two cautions apply. The later period's scores for other settings were visible when this rule was picked, although the choice used the first period only. A small statistical model was also tried and was not better.

## Limits

- GDELT tags places and topics automatically. Tags can be wrong, and many articles repeat one agency story.
- The daily index arrives the next morning, so a warning is at least several hours old.
- A state with little news coverage can have a real rise that stays invisible.

## Run it again

```powershell
node --import tsx scripts/evaluate-early-warning.ts <folder> 2026-09-27 2026-12-26
```

The first run downloads about 540 MB. The folder then holds one small count file per day.
