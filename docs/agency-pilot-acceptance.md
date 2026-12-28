# Agency pilot goals and results

This lists what the pilot had to do, how each goal was checked, and what is still open. It covers [the pilot contract](pilot-contract.md), version `pilot-1`, on 28 December 2026.

**The pilot works as a rehearsal on one computer. It is not cleared for agency use.** That needs the independent reviews and owner decisions listed under goal 9.

| # | Goal | Result |
| --- | --- | --- |
| 1 | Accounts, sessions and permissions | Met |
| 2 | Review by a second person, and safe editing by several people | Met |
| 3 | Real India reports arrive intact | Met |
| 4 | Approved brief and a traceable record | Met |
| 5 | Backup and restore | Works. The schedule and targets need the owner's decision |
| 6 | Failures are handled and explained | Met |
| 7 | Usable by keyboard, on a phone and at 200% zoom | Met in the authors' own check |
| 8 | Everything tested together | Met |
| 9 | Approval to use it | **Open** |

## How each goal was checked

1. **Accounts.** Every request needs a session, the right role and access to the case. Turning off an account, changing a role or resetting a password stops a request already on its way.
2. **Review.** An analyst cannot approve. Nobody can review a case they created, edited, added evidence to or sent for review, even after their role changes. When two people save at once, one save is kept and the other person is told. An approval of an old copy is refused.
3. **Real reports.** Public reports from the Reserve Bank of India, SEBI, The Hindu and The Indian Express were read live. Links, dates, record IDs and excerpts matched what Ray sent. Sending a report twice, by feed or by file, added nothing. Two reports from one origin are shown as one origin.
4. **Brief and record.** The export holds the exact approved revision, and every citation leads to its source link. Later edits need a new approval. The case history shows who did what, and why a case was reopened.
5. **Backup.** A backup finished in about 1 second while someone kept saving, and a restore took under 1 second. That was a small test database. The restored export was identical, old sessions and passwords did not work, and a damaged backup was refused.
6. **Failures.** Lost connections, cut-off replies, a stopped Ray, expired sessions and conflicting edits each show a plain message. Unsaved text stays on the page.
7. **Use.** The whole workflow was completed with the keyboard alone. 20 screens were checked in both themes at 1440 pixels, 390 pixels and 200% zoom for contrast, labels, focus, headings, target size and sideways scrolling. No problems were left. Nobody has checked it with a screen reader or with analysts yet.
8. **Together.** All parts ran as one build, with these results:

| Check | Result |
| --- | --- |
| Ray unit tests | 134 of 134 |
| RUTHLESS unit tests, including the pilot server | 471 of 471 |
| Pilot browser tests in Edge | 14 of 14 |
| Ray browser tests in Edge | 44 of 45. The aircraft test needs live data, and that provider was refusing requests |
| Live handoff from Ray to RUTHLESS, desktop and phone size | 13 of 13 on each |
| Full workflow through the server, with live reports, backup and restore | 34 of 34 |
| Full workflow in the browser with an admin, an analyst and a reviewer | 30 of 30 |
| Late and lost replies in the browser | 20 of 20 |
| Search for leaked keys | Nothing found |

GitHub runs the unit tests on every change. The browser and live checks were run by hand on Windows with Edge. [Ray's README](../ray/README.md) lists the ones that are part of this project.

## Security and accessibility review of the local pilot

Reviewed the pilot from `e05da40` with disposable accounts, cases and databases. The changes below apply to the review branch. Independent agency acceptance is still open.

| Area | Evidence and changes |
| --- | --- |
| Session and case privacy | Reviewed expiry, cookie settings, role and membership checks, concurrent writes and approval rules. Added a check for browser history restoration. A simulated persisted page now clears case content and checks the session again on return. API responses also restrict framing and referrers. |
| Credentials and evidence | Temporary passwords now require explicit reveal outside live announcements. Hiding the tab conceals them, and leaving People & access clears them. The evidence page uses the same HTTPS and credential restrictions as import validation. |
| Data recovery | The local server suite covers approved revision fingerprints, audit integrity, restore during concurrent work, incomplete backups and omission of passwords, sessions and keys from backup copies. Agency recovery times and off-device custody still need a rehearsal. |
| Keyboard and screen layout | Fixed admin navigation semantics, returning to loaded history, tab relationships, hidden controls under the header, brief error descriptions and badge overflow. In Edge, a keyboard-only reviewer exercised sign-in, case navigation, tabs, password dialog, focus return and sign-out at 640 × 400 with forced colors and reduced motion. |
| Automated checks | axe-core 4.14.1 reported zero violations for the selected WCAG A and AA rules across 18 pilot screens and dialogs in two themes. At 320 CSS pixels the same 18 views had no page-level horizontal overflow. Screen reader speech, analyst usability and full WCAG conformance remain unverified. |

Review references include [OWASP session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [WCAG 2.2](https://www.w3.org/TR/WCAG22/), the [WAI tabs pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) and [WAI evaluation guidance](https://www.w3.org/WAI/test-evaluate/).

## Still open before agency use

These cannot be settled by the people who built it.

1. **Independent security sign-off.** Review the deployed configuration, account ownership, temporary password lifetime, readable metadata and off-device audit records. The desktop app has no sign-in. Keep it outside the agency service. [Server review scope](../ruthless/backend/PILOT.md#for-the-independent-security-review)
2. **Independent accessibility sign-off.** Have analysts and reviewers use an agency-supported screen reader for evidence comparison, citations, errors, expiry and draft recovery, approval and export. Record barriers and retest fixes.
3. **Hosting.** The pilot runs on one computer. Shared use needs HTTPS, a proper host and the agency's own sign-in with a second factor.
4. **The key.** Someone must be named to hold it, with a plan for replacing it.
5. **Keeping and deleting records.** See the proposal below.
6. **The owner's approval to go ahead.**

### Proposal for the owner to decide

Nothing here is switched on or agreed. It is a starting point.

| Item | Proposal |
| --- | --- |
| Backups | Once a day, and before every update |
| Copies | One on this computer, one encrypted copy elsewhere, with the key stored apart from both |
| Most work that could be lost | One day |
| Time to be running again | One hour, including checking who has access |
| How long backups are kept | 30 days |
| Restore practice | Once a month, into an empty folder |
| Cases and activity record | Kept until the agency sets its own rule. The pilot has no delete button |

## Going back

The last version before the pilot is commit `00ba5c0`. The pilot has its own command, address, accounts and database, so the desktop app works the same with or without it. To stop using the pilot, close it. To remove it from the project, revert the three pull requests that added it (numbers 7, 8 and 9).
