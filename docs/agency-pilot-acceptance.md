# Agency pilot goals and results

This lists what the pilot had to do, how each goal was checked, and what is still open. It covers [the pilot contract](pilot-contract.md), version `pilot-1`, on 28 December 2026.

**The pilot works as a rehearsal on one computer. It is not cleared for agency use.** That needs the independent reviews and decisions listed under [Still open](#still-open-before-agency-use).

| # | Goal | Result |
| --- | --- | --- |
| 1 | Accounts, sessions and permissions | Met |
| 2 | Review by a second person, and safe editing by several people | Met |
| 3 | Real India reports arrive intact | Met |
| 4 | Approved brief and a traceable record | Met |
| 5 | Backup, restore, key replacement and deletion | Works. The schedule, key holder and retention rule need the owner's decision |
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

## Release candidate, 28 December 2026

This adds what an agency server needs, as far as it can be built and tested without one. All tests used made-up people, cases, keys and databases. **The sign-in service was a made-up one on the same computer, so this is a local test and not an agency approval.**

| Area | What was added | What was checked |
| --- | --- | --- |
| Agency sign-in | HTTPS, OpenID Connect sign-in, a required second factor, one role from the agency's groups, shorter sessions, and accounts tied to a fixed agency ID. Pilot passwords are off there | About 40 forged, altered, late or weak answers were refused. In Edge, an analyst, a reviewer and an admin completed a case over HTTPS, with a file of exactly 2,000,000 bytes, and one byte more was refused before sending |
| Leaving | A role change or a refused sign-in ends every open session. Disabling an account works at once | A session stays open after someone is removed at the agency, until it ends or an admin disables the account |
| Temporary passwords | They stop working after 24 hours. An admin who is locked out can be let back in from the pilot's computer | Tested at the limit. The reply says so only after the right password |
| Key replacement | A command that writes the whole pilot under a new key | Cases, approvals, exports and `contentSha256` stayed the same. Nothing sealed with the old key was left in the new file. A failed change left the old pilot working |
| Swapped database | Activity entries can be kept on another computer and compared later | An older copy passed its own checks and was found by the comparison |
| Keeping and deleting | A list first, then deletion of exactly that list. It needs the owner's approved rule, and there are no default values | Holds, incomplete rules, changed cases and wrong codes delete nothing. The text of a deleted case was gone from the database file |
| Older databases | No change to the database format | Databases opened both ways between `3a53fc1` and this version, with the same exports and fingerprints |

Further test runs, all on throwaway data:

| Run | Result |
| --- | --- |
| Random actions by seven people in every role | 4,620 requests. No rule was broken, and no refused request changed anything |
| Broken, hostile and oversized requests | 2,453 requests. No server error and no internal detail in a reply |
| Many people pressing the same button at once | 71 rounds. One save, one decision and one account won each time |
| Program killed at a random moment | 60 runs of saves, backups, restores and key changes. 49 were cut off before they finished. All 996 confirmed saves were still there |
| Damaged, shortened or mixed-up backups | 2,507 backups, all refused |
| Safety checks removed one at a time | 75 checks. The tests noticed 73. The other two are covered by a second check |
| Pilot with 150 cases, 69 MB | Backup 8 seconds, restore 6, key change 12, full check 2 |

**Accessibility.** 72 views were checked in Edge, for all three roles. Screens were checked in both looks, and dialogs in the normal one. They cover evidence, citations, review, export, errors, session expiry, returning drafts and agency sign-in. The check read the same information Edge gives a screen reader, and measured contrast, focus, Tab order, target size, 320-pixel width and wider text spacing. No problems were left. It is this project's own check, not a conformance test. No supported screen reader was installed, so nobody has listened to it.

**Found and fixed here.** *Add citation* started on a record that the finding already cited, so the save was refused. A visitor who left halfway was reported as a server problem.

| Check | Result |
| --- | --- |
| Ray unit tests | 135 of 135 |
| RUTHLESS unit tests, including the pilot server | 497 of 497 |
| Pilot browser tests in Edge | 31 of 31. 4 of them use the real server |
| Real desktop start in Edge, with live public reports, review, export, backup and key change | 9 of 9 steps |
| Type checks, lint, production build and search for leaked keys | Passed |

Not run: the rest of Ray's browser tests, because nothing in Ray's own code changed.

## Still open before agency use

These cannot be settled by the people who built it. [The deployment plan](agency-deployment.md) lists each decision in detail.

| What is needed | Who |
| --- | --- |
| **Server and certificate.** An approved server, its address, and who runs it | Agency IT |
| **Sign-in service.** Issuer, client, second-factor claim and three groups, then a test against the real service | Agency identity team |
| **Key.** A holder, a deputy and a replacement schedule | Owner |
| **Activity log.** A log service the pilot server cannot change | Agency security |
| **Backups.** Schedule, places and targets. A restore on the agency's own server | Owner and agency IT |
| **Retention rule.** `approvedBy`, `approvedOn`, `closedCasesDays`, `backupsDays`, `newestBackupsKept` and `holds` | Owner and records officer |
| **Independent security sign-off** on the deployed system. [Review scope](../ruthless/backend/PILOT.md#for-the-independent-security-review) | Agency security |
| **Independent accessibility sign-off.** Analysts, reviewers and admins use the agency's screen reader for evidence comparison, citations, errors, approval, export, expiry and draft recovery | Agency accessibility lead and staff |
| **Approval to go live** with agency data | Owner |

### Proposal for the owner to decide

Nothing here is switched on or agreed. It is a starting point.

| Item | Proposal |
| --- | --- |
| Backups | Once a day, and before every update |
| Copies | One on the pilot's computer, one encrypted copy elsewhere, with the key stored apart from both |
| Most work that could be lost | One day |
| Time to be running again | One hour, including checking who has access |
| How long backups are kept | 30 days |
| Restore practice | Once a month, into an empty folder |
| Key replacement | Once a year, and whenever a holder leaves |
| Cases and activity record | Kept until the agency sets its own rule |

## Going back

**From this release to the one before it.** Close the pilot, make a backup, and go back to commit `3a53fc1`. The same database opens there, unless closed cases have been deleted. Then only a newer version opens it. A hosted pilot cannot go back, because the earlier version has no agency sign-in.

**From the pilot to none.** The last version before the pilot is commit `00ba5c0`. The pilot has its own command, address, accounts and database, so the desktop app works the same with or without it. To stop using the pilot, close it. To remove it from the project, revert the pull requests that added it, newest first. The first ones were numbers 7, 8 and 9.
