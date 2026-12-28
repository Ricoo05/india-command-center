# Project status

- The desktop app and the agency pilot are both on `main`. The pilot covers accounts, evidence intake from Ray, cited briefs, review by a second person, export, history, backup and restore.
- [Goals and results](docs/agency-pilot-acceptance.md) lists what was checked. The pilot is a rehearsal on one computer and is not cleared for agency use.
- Ray keeps the latest aircraft snapshot for up to ten minutes after a timeout and labels those positions as historical. They stay off the live map.
- The release candidate adds agency sign-in over HTTPS, 24-hour temporary passwords, key replacement, a check against a swapped database, and deletion under an approved rule. Agency sign-in was tested only against a made-up service on one computer.
- Review of `f6bb48a` led to `23783da`. Retention now checks each backup against the signed manifest and pilot ID, and ties confirmation to the listed locations.
- Edge tests use the built Ray server and check the visible and screen reader sign-out messages separately.
- Root setup and checks passed with 135 Ray tests and 501 RUTHLESS tests. All 31 pilot Edge tests and 44 of 45 other Ray Edge tests passed.
- Recheck live aircraft details when the public provider stops returning HTTP 429. See [goals and results](docs/agency-pilot-acceptance.md) for the earlier release checks and rollback steps.
- On 28 December 2026 the owner approved [key, backup and retention values](docs/agency-deployment.md#approved-for-the-rehearsal) for the rehearsal only. A deputy key holder and an external backup drive are still to be named.
- Next, the agency decides on the server, sign-in service, key holder, log, backups and retention. Independent security and screen reader reviews and go-live approval are still open. See [the deployment plan](docs/agency-deployment.md).
