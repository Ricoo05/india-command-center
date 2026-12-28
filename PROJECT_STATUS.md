# Project status

- The desktop app and the agency pilot are both on `main`. The pilot covers accounts, evidence intake from Ray, cited briefs, review by a second person, export, history, backup and restore.
- [Goals and results](docs/agency-pilot-acceptance.md) lists what was checked. The pilot is a rehearsal on one computer and is not cleared for agency use.
- Ray keeps the latest aircraft snapshot for up to ten minutes after a timeout and labels those positions as historical. They stay off the live map.
- PR #12 adds live Ray comparisons for file evidence and enforces the 2,000,000-byte batch limit.
- Commit `522e27d` keeps expired cases hidden until a fresh server check confirms the session. Edge verified this against a disposable pilot server.
- Verified with 135 Ray tests, 474 RUTHLESS tests and 23 pilot browser tests.
- Live aircraft details still need a check when the public provider answers. On 28 December 2026 it was refusing requests.
- Next, complete independent security and accessibility reviews and decide retention, hosting, key custody, backups and deployment approval.
