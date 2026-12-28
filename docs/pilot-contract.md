# Agency pilot contract

Status: **in use** since 28 December 2026. The pilot on one computer works as described here. [Hosted pilot](#hosted-pilot) lists what differs on an agency's server, which has only been tested on one computer.

- Contract version: `pilot-1`
- Agreed base: `00ba5c0c18fda18f56bdcc2a9834dec5c502e615` on `main`
- Backend, permissions, storage and review rules: Claude, branch `claude/agency-pilot-engine`
- Interface: Antigravity
- Sample replies for every case below: [pilot-examples.json](pilot-examples.json). They are made-up training data. Use them to build and test the interface without a server. Never load them into the product or show them as evidence.

## The workflow

An analyst signs in, adds public India evidence from Ray to a shared case, writes a cited brief and sends one revision for review. A different person, a reviewer, approves that revision or asks for changes. The case can be reopened, and every step stays on record.

## Kept apart from the desktop app

The pilot has its own command, server, address, sign-in and data folder. The desktop icon, `npm start`, the live handoff and the offline file path do not change.

| | Desktop app | Pilot | Claude's tests | Antigravity's tests |
| --- | --- | --- | --- | --- |
| Command | `npm start` | `npm run pilot` (proposed) | | |
| Host name | `127.0.0.1` | `pilot.localhost` | `pilot.localhost` | `pilot.localhost` |
| Ray port | 4173 | 4273 | 4373 | 4473 |
| RUTHLESS or pilot port | 4181 | 4291 | 4391 | 4491 |

The pilot opens at `http://pilot.localhost:4291/pilot/`. Browsers treat `pilot.localhost` as this computer, but as a different site from `127.0.0.1`. That is what keeps the two apart, because browsers share cookies between ports of the same host. In a test with Edge, the pilot cookie was never sent to a `127.0.0.1` server, and a page on `127.0.0.1` could not send it to the pilot. Other browsers have not been tested.

The pilot server accepts connections only from the same computer, and does not serve the desktop app's own APIs.

## Pilot page and files

Antigravity builds in `ruthless/dist/pilot/`, and [confirmed these paths](https://github.com/Ricoo05/india-command-center/pull/7#issuecomment-8147113379) in the pull request.

| File | Address |
| --- | --- |
| `ruthless/dist/pilot/index.html` | `/pilot/`. `/` and `/pilot` redirect here |
| `ruthless/dist/pilot/<name>.mjs`, `.css`, `.json` or `.html` | `/pilot/<name>.<type>` |
| `ruthless/dist/pilot/assets/<name>.png` | `/pilot/assets/<name>.png` |
| `ruthless/dist/tactical-hud.css` | `/tactical-hud.css` |
| `ruthless/dist/assets/ruthless-divine-sovereign-v3.png` | `/assets/ruthless-divine-sovereign-v3.png` |

- Names use letters, digits, `-` and `_`. Deeper folders and other file types are not served, and neither is any other file in `ruthless/dist/`. Ask in a pull request to add one.
- Claude adds these addresses to the pilot server. The desktop server keeps answering 404 for `/pilot/`.
- The page policy allows only the pilot's own scripts, styles, images and requests. It blocks inline scripts, inline styles, `data:` images and normal form posts. Handle form submits in JavaScript, and use a PNG in `/pilot/assets/` for the page icon.
- Until the server exists, answer `/api/pilot/*` from the samples inside the tests. Keep the samples out of `ruthless/dist/`.

## Roles

Each account has one role. The server checks the role, the account and case access on every request. The interface may hide buttons, but that is not what enforces the rule.

| Action | Analyst | Reviewer | Admin |
| --- | --- | --- | --- |
| Sign in, sign out, change own password | Yes | Yes | Yes |
| Create a case | Yes | No | No |
| List cases | Own cases | Own cases | All, without content |
| Open a case, its revisions and its evidence | Own cases | Own cases | No |
| Add or correct evidence, save the brief, submit, withdraw | Own cases | No | No |
| Approve or request changes | No | Own cases, if they never worked on it | No |
| Reopen an approved case | Own cases | Own cases | No |
| Export | Own cases | Own cases | No |
| Read a case's activity | Own cases | Own cases | All |
| Read all activity, including refused access | No | No | Yes |
| Create, disable or change accounts, reset passwords | No | No | Yes |
| Give or remove case access | No | No | Yes |

"Own cases" are cases the person has access to. An analyst gets access to a case they create. An admin gives access to everyone else, and only analysts and reviewers can have it.

**Nobody approves their own work.** A person who created the case, added or corrected evidence, saved any revision of it, or sent it for review can never review it. This follows the person, so changing their role does not get around it. Two accounts could still belong to one human, and only the organisation can prevent that.

**Removing access takes effect on the next request.** Role, account and case access are checked in the same database step as the change itself, so nothing can slip in between.

- Disabling an account, changing its role or resetting its password ends all its sessions. A request already on its way gets 401 `session_ended`.
- Removing case access leaves the person signed in, but every request for that case gets 403 `access_removed`.
- Turning an account back on gives it a new temporary password. It keeps its case access, so remove that first if it should not return.
- In People & access, use **Show temporary password** to reveal a newly issued password. Hiding the tab conceals it. Dismissing it or leaving that section clears it from the page. If it was lost before handoff, issue a new one with **Reset password**.
- Making someone an admin removes their case access.
- Decisions a person made while they had access stay valid and on record.

## Case states

| Value | Show as | Who can move it on |
| --- | --- | --- |
| `draft` | Draft | Analyst submits |
| `in_review` | In review | Reviewer approves or requests changes. Analyst withdraws |
| `changes_requested` | Changes requested | Analyst edits, then submits again |
| `approved` | Approved | Analyst or reviewer reopens |

```text
draft ──submit──> in_review ──approve──> approved ──reopen──> draft
  ^                 │     │
  └────withdraw─────┘     └──request changes──> changes_requested ──submit──> in_review
```

- To submit, a brief needs at least one finding, a citation on every finding, a judgment and a statement of uncertainty.
- Requesting changes needs written feedback. A case sent back must have a new revision before it is submitted again.
- A case in review cannot be edited. Withdraw it first.
- An approved case cannot be edited. Reopen it first, with a reason.

## Revisions

- A revision is a complete, permanent copy of the brief and its evidence. Creating a case makes revision 1.
- Saving the brief, adding evidence and correcting evidence each make the next revision. Submitting, reviewing, withdrawing and reopening do not.
- `contentSha256` is a fingerprint of the brief and evidence in that revision: the SHA-256 of `{"brief":…,"evidence":…}` as JSON with sorted keys and no extra spaces.
- After reopening, `state` is `draft` again and `approvedRevision` still names the approved copy. New edits need a new review.
- A revision that already has a decision cannot be submitted again. A withdrawn one can.
- Nobody can delete a case in the page. The owner can delete closed cases with a command on the server, under [an approved rule](../ruthless/backend/PILOT.md#keep-and-delete). A deleted case then answers 404 `case_not_found`.

## Case version and stale requests

The revision says what the content is. The **version** says whether anything about the case has changed, so it is what protects against late requests.

- `version` changes with every change to a case: content, submit, withdraw, review, reopen, and giving or removing access. Repeats that change nothing leave it alone.
- Treat it as opaque text. Send back exactly what you received, and never build one. It also holds a random part that a restore replaces, so a page left open from before a restore cannot match.
- Every change to a case by an analyst or reviewer must send `If-Match: "<version>"`. If it is out of date, the server answers 409 `version_conflict`, changes nothing and says what is current.
- Each submission gets its own ID that is never reused. A review must also name the `submissionId` the reviewer had open.
- The approval is stored with the submission, the exact revision and its `contentSha256`.

**A late approval.** A reviewer approves the first submission, but the request is delayed. Meanwhile the analyst withdraws the case and submits the same revision again:

| Step | Version | Revision | Submission |
| --- | --- | --- | --- |
| `case.submit` | `6-9c41d7e2` | 4 | `sub-51d0c7` |
| `case.withdraw` | `7-9c41d7e2` | 4 | none |
| `case.resubmit` | `8-9c41d7e2` | 4 | `sub-b90f26` |
| `review.stale-after-resubmit`: the first approval arrives | refused, still `8-9c41d7e2` | 4 | `sub-b90f26` |

**Access changes count too.** Giving or removing access changes the version, so an open approval or edit must be reloaded first (`review.stale-after-member-change`). If `state`, `revision` and `submissionId` in `current` still match what was open, the content and submission are the same, and reloading is enough. If the reviewer is the one who lost access, they get `access_removed` instead. Admins do not send `If-Match` for access changes: each one either applies in full or changes nothing. Disabling an account, resetting its password or switching it between analyst and reviewer does not alter the case version, because it ends that person's sessions. Making someone an admin does, on every case they lose.

**Live source checks do not count.** Comparing a file's record with live Ray (see Evidence) is kept beside the case. It changes no content, so revision, `contentSha256` and version stay the same.

**Order of checks:** host, origin, format and size; session; new password needed; role and case access, including `own_work`; the fields sent; version; state. The first failure is the reply.

## Evidence

- `original` holds the record exactly as it arrived and never changes: ID, publisher, address, dates, excerpt, origin and access note. Ray writes the publisher's exact timestamp and the retrieval time in `accessNote`, so always show it. `reportedAt` and `recordedAt` are dates only. If a publisher gives only a date, the note says so.
- `origin` is the current view of who first reported the information. It starts the same as the original. A correction changes only `origin`, needs a reason, and is kept in `corrections` with who and when.
- `replaces` and `replacedBy` link a publisher's changed headline or correction to the earlier record, if the case holds it. Both stay.
- Sending the same record again adds nothing, makes no revision or version, and keeps the first capture with its retrieval time. It appears in `alreadyHeld`. Every intake reply also has `added` and `missing`.
- For a record from Ray, `original.originBasis` is `Issuing authority` when Ray marks the source as official, and never otherwise. Use it for an official or newsroom label. Read it from `original`, because `origin` can be corrected. A file can state anything, so for `intake.method` `file` the label counts only when the newest live check is `confirmed`.
- If a known ID arrives with different content, the whole request is refused with `evidence_id_reused`. The one exception is live Ray meeting a record from a file, below.
- The same record can be held in more than one case.
- A case is either training (`training: true`) or real. Training cases accept only made-up records, and real cases accept only real ones. Always label training cases on screen.

There are two ways in:

1. **From Ray:** list the reports with `GET /api/pilot/ray/feed`, then send the chosen `externalRecordId` values. The server fetches those records from Ray itself, so the browser cannot alter them. IDs that Ray no longer lists come back in `missing`, and the rest are still added.
2. **From a file:** send the file Ray already exports, unchanged. This works without Ray. The server cannot confirm that a file came from Ray, so `intake.method` is `file`. Show that difference.

**When live Ray lists a record that the case holds from a file**, the file's `original` stays as it is and no evidence is added. The server compares title, publisher, address, report date, language, locator, access note, excerpt, `synthetic`, origin group, basis and note, earlier record and revision note. Only capture details may differ: `assessmentId`, `recordedAt`, the retrieval time, and the time an earlier headline was captured. The result is added to `liveChecks`, which the case and its JSON export carry once there is at least one:

| Field | Meaning |
| --- | --- |
| `evidenceId` | The record from the file |
| `result` | `confirmed`, or `different` |
| `differences` | The names of the fields that differ, empty when confirmed |
| `record` | The record exactly as live Ray sent it, with its publisher and retrieval times |
| `by`, `at`, `revision` | Who asked Ray, when, and the newest revision then |

- The newest check for a record is the one that counts. Asking again and getting the same answer adds nothing.
- Show `different` for an analyst to review, with both values. Until the origin is corrected, count the record under both source groups, so a file cannot make a repeated story look independent.
- Checks can only be added while the case can be edited. An export lists every check for the records it holds, including one made after its approval, which the Markdown file says.

## Requests

- Use the same origin and send JSON.
- Every `POST`, `PUT`, `PATCH` and `DELETE` needs `Content-Type: application/json`, a JSON body (`{}` if there is nothing to send) and `X-Ruthless-Pilot: 1`.
- Limits: 2 MB for an evidence file (exactly 2,000,000 bytes of UTF-8, both as a file and as the JSON `batch` that is sent; the server allows 1,024 more bytes for the JSON around it), 256 KB for a brief and 16 KB for anything else. Evidence takes 1 to 50 records at a time.
- Changes to a case return the whole updated case, so the page can redraw from the reply. `ETag` carries the version.
- Times are UTC. Show them in India time and label them.

### Session

| Request | Body | Example |
| --- | --- | --- |
| `GET /api/pilot/session` | | `session.signed-out`, `session.analyst` |
| `POST /api/pilot/session` | `username`, `password` | `session.sign-in` |
| `POST /api/pilot/password` | `currentPassword`, `newPassword` | `session.change-password` |
| `DELETE /api/pilot/session` | `{}` | `session.sign-out` |

A session ends after 30 minutes without use, or 8 hours in total. Five wrong passwords pause sign-in for that account for 15 minutes. A new account gets a temporary password that must be changed first: until then, only session and password requests work. That temporary password works for 24 hours. New passwords need 15 to 128 characters.

**Cookie.** The browser handles it, and page scripts cannot read it:

```text
Set-Cookie: ruthless_pilot_4291=<new random value>; Path=/api/pilot; HttpOnly; Secure; SameSite=Strict
```

- The name includes the port, so pilots on different ports do not overwrite each other. There is no `Domain`, so it belongs to `pilot.localhost` alone, and no expiry date, because the server decides when a session ends.
- The value is random. The database holds only a hash of it. It never appears in a reply body, address, log, activity record, export or backup.
- Signing in always makes a new session and ends the one the browser had. Changing the password makes a new one and ends all the person's others. Signing out ends it and clears the cookie.

**Where requests may come from.**

- `Host` must be exactly `pilot.localhost:<port>`.
- Changes must carry `Origin: http://pilot.localhost:<port>` and `X-Ruthless-Pilot: 1`.
- Any API request the browser marks as coming from another site or origin (`Sec-Fetch-Site` of `cross-site` or `same-site`) is refused, including reads and downloads.
- The server never sends headers that let other origins read its replies, and it cannot be shown inside another page.

**Caching.** Every `/api/pilot` reply, including errors and downloads, has `Cache-Control: no-store`. The page must also clear case content from the screen on sign-out, on 401 and when the session ends, and never save it in browser storage.

**Noticing the end.** `GET /api/pilot/session` does not extend the session. The page checks after activity, when a hidden tab returns and at the earlier of `idleExpiresAt` and `expiresAt`. At that deadline the page hides the case even if a check is still running. Only a fresh check started after the deadline can show the case again, and only for the same account with both deadlines still ahead. If the server cannot confirm the session, the page clears the case.

**Unsaved text.** After a 401, the page may keep what the person was typing, in memory only. Key it by `person.id` and case `id`, and keep the `version` it was based on. Give it back only when the same person signs in again. If the version has moved on, treat it as a conflict. Drop it when someone else signs in or the person signs out.

| Request | Reply | Example |
| --- | --- | --- |
| No session | 401 `signed_out` | `problem.signed-out`, `problem.signed-out-export` |
| Ended session: expired, signed out, revoked or unknown | 401 `session_ended`, and the cookie is cleared. It never says which | `problem.session-ended` |
| From another origin | 403 `origin_rejected` | `problem.cross-origin-write`, `problem.cross-origin-read` |
| Wrong host name | 403 `origin_rejected` | `problem.wrong-host` |

`GET /api/pilot/session` is the exception: without a working session it answers 200 with `signedIn: false`.

### Cases

`{id}` is a case ID.

| Request | Body | `If-Match` | Example |
| --- | --- | --- | --- |
| `GET /api/pilot/cases` | | | `cases.list`, `cases.list-own-work`, `cases.empty` |
| `POST /api/pilot/cases` | `title`, `question`, `training` | | `case.create` |
| `GET /api/pilot/cases/{id}` | | | `case.draft`, `case.in-review.reviewer`, `case.admin-view` |
| `PUT /api/pilot/cases/{id}/brief` | The whole brief | Yes | `brief.save` |
| `GET /api/pilot/ray/feed` | | | Same reply as today's `/api/ray/feed`, or `ray_unavailable`. Analysts only |
| `POST /api/pilot/cases/{id}/evidence/ray` | `recordIds`, `acknowledged: true` | Yes | `evidence.from-ray`, `evidence.from-ray-repeated`, `evidence.from-ray-partial`, `evidence.ray-unavailable` |
| `POST /api/pilot/cases/{id}/evidence/file` | `batch`, `acknowledged: true` | Yes | `evidence.from-file`, `evidence.repeated` |
| `POST /api/pilot/cases/{id}/evidence/{evidenceId}/corrections` | `originGroup`, `originBasis`, `originNote`, `reason` | Yes | `evidence.correct` |
| `POST /api/pilot/cases/{id}/submit` | `{}` | Yes | `case.submit`, `case.resubmit`, `case.submit-incomplete` |
| `POST /api/pilot/cases/{id}/withdraw` | `{}` | Yes | `case.withdraw` |
| `POST /api/pilot/cases/{id}/reviews` | `submissionId`, `decision`, `feedback`, `sourcesConsidered: true` | Yes | `review.approve`, `review.request-changes` |
| `POST /api/pilot/cases/{id}/reopen` | `reason` | Yes | `case.reopen` |
| `GET /api/pilot/cases/{id}/revisions` | | | `revisions.list` |
| `GET /api/pilot/cases/{id}/revisions/{number}` | | | `revisions.open` |
| `GET /api/pilot/cases/{id}/activity` | | | `activity.case` |
| `GET /api/pilot/cases/{id}/export?revision={number}&format={json or markdown}` | | | `export.approved-json`, `export.approved-markdown` |

- The case list includes `submission` and `reviewBlocked`, so a queue can show what is waiting and what this person may not review.
- In the Ray feed, `port` is the port of the Ray this pilot uses. Link to Ray at `http://127.0.0.1:<port>/`, because Ray does not accept `pilot.localhost`. Open it in a new tab with `rel="noopener noreferrer"`.
- `/revisions` always returns the full list. A case's `/activity` returns the newest 100 events and takes the same `before` and `limit` as the admin list. `nextBefore` is `null` when there are no more.
- `acknowledged: true` means the analyst confirmed the source's access and reuse conditions. `sourcesConsidered: true` means the reviewer confirmed they checked the sources. Never tick either for the person.
- `originBasis` is one of `Not established`, `Issuing authority`, `Stated credit` or `Analyst assigned`.
- `decision` is `approve` or `request_changes`.

### Exports

An export always names one revision.

| Revision | Default | With `&working=true` |
| --- | --- | --- |
| Approved, also after the case was reopened | Downloads. `status` is `approved` | The same |
| Never submitted, in review, withdrawn or sent back | 409 `not_approved` | Downloads as `working_copy` |

- `reviewStatus` is `not_submitted`, `in_review`, `withdrawn`, `changes_requested` or `approved`.
- A working copy says `WORKING COPY, NOT APPROVED` at the top, has `approval: null`, and has `NOT-APPROVED` in its file name. See `export.withdrawn-refused` and `export.withdrawn-working-copy`.
- Approval covers only the revision in the file. `caseAtExport` shows whether the case has moved on since.
- Both formats include every citation and held record with its ID, source address, dates, access note with the exact publisher and retrieval times, excerpt, original origin and corrections. The JSON file holds each `original` unchanged. The Markdown file only escapes formatting characters in text.
- Downloads have no `ETag`.
- Neither contains usernames, passwords or session details. Each download is recorded as `case.exported`.

Headers for `export.approved-markdown`:

```json
{
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Type": "text/markdown; charset=utf-8",
  "Content-Disposition": "attachment; filename=\"case-2b8d60e9f1a7-r5-approved.md\""
}
```

### People and access (admin only)

| Request | Body | Example |
| --- | --- | --- |
| `GET /api/pilot/people` | | `people.list` |
| `POST /api/pilot/people` | `username`, `name`, `role` | `people.create` |
| `PATCH /api/pilot/people/{personId}` | Any of `name`, `role`, `active` | `people.revoke`, `people.enable`, `people.last-admin` |
| `POST /api/pilot/people/{personId}/password` | `{}` | `people.reset-password` |
| `PUT /api/pilot/cases/{id}/members/{personId}` | `{}` | `members.add` |
| `DELETE /api/pilot/cases/{id}/members/{personId}` | `{}` | `members.remove` |
| `GET /api/pilot/activity?before={seq}&limit={1 to 100}` | | `activity.admin` |

Show `temporaryPassword` once and do not store it. `inactiveReason` is `disabled`, `restored` or `null`. The first admin is created with a command on the server, not in the browser. Backup and restore are also commands.

## What a case looks like

`GET /api/pilot/cases/{id}` returns `{"case": {…}}`:

| Field | Meaning |
| --- | --- |
| `id`, `title`, `training` | `training` cases must be labelled |
| `state`, `revision` | The current state and newest revision |
| `version` | Send it back in `If-Match`. It is not the revision |
| `contentSha256` | Fingerprint of this revision |
| `submission` | The submission in review or just approved: `id`, `revision`, `at`, `by`. Otherwise `null` |
| `approvedRevision` | The last approved revision, even after reopening, otherwise `null` |
| `createdAt`, `createdBy` | |
| `updatedAt`, `updatedBy`, `lastChange` | The last change of any kind. `lastChange` is an activity code |
| `members` | People with access: `id`, `name`, `role` |
| `brief` | `title`, `question`, `findings`, `judgment`, `confidence`, `uncertainty` |
| `evidence` | Every record held in this revision |
| `liveChecks` | What live Ray said about records from a file, oldest first. Left out when there are none |
| `reviews` | Every decision, oldest first, with its submission, revision and feedback |
| `allowedActions` | What this person can do now. Use it to show or enable buttons |
| `reviewBlocked` | `own_work` when a reviewer worked on the case, otherwise `null` |

`allowedActions` can hold `save_brief`, `add_evidence`, `correct_evidence`, `submit`, `withdraw`, `review`, `reopen`, `export` and `manage_members`. Ignore any value you do not know.

Each finding lists its citations. `relation` is `Supports`, `Challenges` or `Context`, and `confidence` is `Insufficient`, `Low`, `Moderate` or `High`. A brief holds up to 20 findings. Saving a brief replaces it:

```json
{
  "title": "Fictional pipeline incident",
  "question": "What do the fictional reports support about the cause?",
  "findings": [
    {
      "text": "The first account alleged deliberate damage, and its publisher later withdrew that claim.",
      "citations": [
        {
          "evidenceId": "ev-1",
          "relation": "Context"
        },
        {
          "evidenceId": "ev-3",
          "relation": "Challenges"
        }
      ]
    }
  ],
  "judgment": "The reports do not establish a cause.",
  "confidence": "Low",
  "uncertainty": "All three records trace back to one fictional desk."
}
```

One evidence record, after an analyst corrected its origin:

```json
{
  "id": "ev-2",
  "original": {
    "originBasis": "Analyst assigned",
    "originNote": "",
    "assessmentId": "public-safety-research",
    "publisher": "Fictional repost desk",
    "originGroup": "fictional-integration-original",
    "url": "",
    "reportedAt": "2026-12-28",
    "recordedAt": "2026-12-28",
    "language": "English / Hindi",
    "locator": "Paragraph 1",
    "accessNote": "Synthetic text authored for this prototype; no real publisher material.",
    "synthetic": true,
    "supersedesExternalRecordId": "",
    "revisionNote": "",
    "externalRecordId": "training-repost",
    "title": "Repost of the fictional account",
    "excerpt": "This fictional desk repeats the original account. It supplies no separate evidence."
  },
  "intake": {
    "method": "file",
    "sourceSystem": "ruthless-training-import-v1",
    "label": "Synthetic integration training batch",
    "permissionNote": "Authored fictional material; attribution and uncertainty still require analyst review.",
    "by": {
      "id": "person-asha",
      "name": "Asha (training analyst)"
    },
    "at": "2026-12-28T10:06:00.000Z",
    "revision": 2
  },
  "origin": {
    "group": "fictional-integration-original",
    "basis": "Analyst assigned",
    "note": "The repost quotes the original account word for word."
  },
  "corrections": [
    {
      "id": "fix-1",
      "by": {
        "id": "person-asha",
        "name": "Asha (training analyst)"
      },
      "at": "2026-12-28T10:09:00.000Z",
      "revision": 3,
      "reason": "Read both passages. The repost adds nothing of its own.",
      "from": {
        "group": "fictional-integration-original",
        "basis": "Analyst assigned",
        "note": ""
      },
      "to": {
        "group": "fictional-integration-original",
        "basis": "Analyst assigned",
        "note": "The repost quotes the original account word for word."
      }
    }
  ],
  "replaces": null,
  "replacedBy": null
}
```

## What the interface should show

Every error has the same shape, and `message` can be shown as it is:

```json
{
  "error": "version_conflict",
  "message": "The case changed after you opened it. Nothing was saved.",
  "current": {
    "version": "8-9c41d7e2",
    "revision": 4,
    "state": "in_review",
    "submissionId": "sub-b90f26",
    "updatedAt": "2026-12-28T10:17:00.000Z",
    "updatedBy": {
      "id": "person-asha",
      "name": "Asha (training analyst)"
    },
    "lastChange": "case.submitted"
  }
}
```

| Situation | How to tell | What to do |
| --- | --- | --- |
| Pilot not offered | `GET /session` answers 404 | Hide the pilot. This is the normal desktop server |
| Signed out | `signedIn: false`, or 401 `signed_out` or `session_ended` | Clear the case from the screen and show sign-in. Keep only the person's own unsaved text, and give it back only to the same person |
| Wrong password | 401 `sign_in_failed` | Stay on sign-in. The reply never says whether the username exists |
| Temporary password too old | 403 `temporary_password_expired`, only after the right password | Say that an admin has to give a new one |
| Must change password | `mustChangePassword: true`, or 403 `password_change_required` | Show only the new password form |
| Forbidden | 403 `forbidden`, `own_work` or `access_removed` | Say why, and do not retry. For `access_removed`, clear the case from the screen |
| Conflict | 409 | Keep the person's text, show who changed what from `current`, and offer to reload. Never resend on its own. A reviewer must decide again after reloading |
| Not approved | 409 `not_approved` on a download | Say so. Offer the working copy as a separate, labelled choice |
| Unavailable | 503, no reply, or a reply that is not JSON | Say the server is not responding. After a failed save, reload the case to see whether it went through before trying again |
| Ray unavailable | 503 `ray_unavailable` | The case still works. Offer the file route |
| Empty | 200 with an empty list | Say there is nothing here yet. Never use this for an error |

### Error codes

| Status | Codes |
| --- | --- |
| 400 | `invalid_request` (with `field`), `brief_incomplete` (with `missing`) |
| 401 | `signed_out`, `session_ended`, `sign_in_failed` |
| 403 | `forbidden`, `own_work`, `access_removed`, `password_change_required`, `temporary_password_expired`, `origin_rejected` |
| 404 | `case_not_found`, `revision_not_found`, `evidence_not_found`, `person_not_found`, `route_not_found` |
| 409 | `version_conflict`, `state_conflict`, `nothing_changed` and `not_approved` (all with `current`), `evidence_id_reused` and `wrong_case_kind` (both with `externalRecordIds`), `username_taken`, `last_admin`, `managed_by_agency` |
| 413, 415, 428 | `too_large`, `json_required`, `version_required` |
| 429 | `too_many_attempts` (with `retryAfterSeconds`) |
| 503, 507 | `ray_unavailable`, `pilot_unavailable`, `storage_full` |

`case_not_found` covers both a case that does not exist and one the person never had access to, so it reveals nothing.

## Activity record

Each event has a number, time, person, action, case, revision, submission and a short summary. Events cannot be edited or removed through the pilot, and each one is sealed to the one before it. It never contains passwords, session details, feedback or brief text. In a case's own activity, `case.reopened` also has the `reason` that was given. Only analysts and reviewers get it, because it is case content.

- **Case:** `case.created`, `evidence.added`, `evidence.corrected`, `evidence.checked`, `brief.saved`, `case.submitted`, `case.withdrawn`, `review.approved`, `review.changes_requested`, `case.reopened`, `case.exported`, `member.added`, `member.removed`
- **Admin only:** `session.started`, `session.ended`, `session.failed`, `access.denied`, `person.created`, `person.changed`, `password.changed`, `password.reset`, `backup.created`, `backup.restored`, `person.linked`, `key.changed`, `case.deleted`

## Backup and restore

These are commands for the person running the server. The names are proposed.

**The key.** Briefs, evidence and feedback are encrypted in the database, and the activity record is sealed with the same key. `npm run pilot:setup` creates the key file, outside the data folder. The key is never put in a backup, so keep a copy somewhere safe and separate. **If the key is lost, the data and every backup of it are unreadable.**

**Back up**

```text
npm run pilot:backup -- --to <folder>
```

1. Copies the database as it stands at one moment. The pilot can stay in use. (A trial copy taken while records were being written came out complete and consistent.)
2. Removes sessions and passwords from the copy.
3. Opens the copy and runs every check listed under Restore.
4. Writes `manifest.json` last. **A backup without it is incomplete and cannot be restored.** Any failure ends with an error and exit code 1.

The manifest is sealed with the key and holds the backup ID, time, contract and database versions, a key fingerprint (not the key), the file's size and SHA-256, the number of people, cases, revisions, reviews and events, and the last event's number and seal. Note that last number and seal somewhere else too: it is the only way to notice later that someone swapped in an older backup.

**Restore**

```text
npm run pilot:restore -- --from <backup> --into <new folder> --admin <username>
```

The target must be empty or not exist, so a restore never overwrites data. The named person must be an active admin in the backup. The command stops with exit code 1, and says which check failed, if:

- the manifest is missing, altered or from an unsupported version;
- the file's size or SHA-256 differs;
- the key is not the one used for the backup;
- the database reports damage, or a count differs from the manifest;
- any revision cannot be opened or does not match its `contentSha256`;
- any approval does not match a submission, a revision and its `contentSha256`;
- the activity record has a gap, a changed event or a different ending.

The target is marked incomplete until every check passes, and the server refuses to start on a folder with that mark. So a restore that was interrupted cannot be used by mistake. On success it prints the counts, the backup time, how long it took, every account with its role and cases, and a temporary password for the named admin.

**What comes back**

| Item | After a restore |
| --- | --- |
| Accounts and roles | As they were at the backup, but **everyone except the named admin is off** (`people.after-restore`) |
| Passwords | None. Each account gets a new temporary one when an admin turns it on |
| Case access | As it was at the backup. It has no effect while the account is off |
| Access or accounts removed after the backup | **The backup does not know about them.** That is why accounts start off. Check each one against the printed list before turning it on |
| Sessions | None. Everyone signs in again |
| Revisions, evidence, corrections | Identical, with the same IDs and fingerprints |
| Submissions, reviews, approvals | Identical, and still tied to the same revision |
| Case versions | New random part, so requests from before the restore are refused |
| Activity record | Everything up to the backup, then `backup.restored` with the backup's ID and time. Later events are lost, and that entry shows where the gap is |

Afterwards, the named admin signs in, removes any access that should be gone, turns accounts on one at a time, and compares one approved export's `contentSha256` with a copy saved earlier.

**Proposed schedule, for the owner to decide**

- Back up at the end of each pilot day, before any upgrade, and right after removing anyone's access.
- Keep the last 14 backups on a different drive from the live data.
- Target: lose at most one working day, and be running again within one hour. The rehearsal will measure the real time.
- Nothing is deleted until the owner approves a rule for it.

## Hosted pilot

On an agency's server, started with `npm run pilot:host`, everything above stays the same except this. [The deployment plan](agency-deployment.md) covers the setup.

- `GET /api/pilot/session` also has `"signIn": "agency"`. Without it, the page shows the password form.
- The page sends the browser to `GET /api/pilot/sign-in`, which leads to the agency's sign-in page. The way back is `GET /api/pilot/sign-in/return`. Both exist only here.
- After a good sign-in the browser is at `/pilot/`. After a refused one it is at `/pilot/?sign-in=<reason>`, where the reason is `refused`, `expired`, `unavailable`, `mfa_missing`, `no_role`, `two_roles`, `account_off` or `account_conflict`. The page explains it and removes it from the address.
- Signing in with a password, changing or resetting one, creating an account, and changing a name or role all answer 409 `managed_by_agency`. An admin can still turn an account off and on.
- The session cookie is `__Host-ruthless_pilot` with `Path=/`. A second cookie, `__Host-ruthless_pilot_sign_in`, holds the started sign-in in sealed form for up to 10 minutes. It is `SameSite=Lax`, because the way back comes from another site.
- `Host` and `Origin` must match the configured HTTPS address. Replies tell the browser to use only HTTPS for a year.
- Sessions can be set shorter than 30 minutes and 8 hours, never longer.
- `GET /api/pilot/ray/feed` does not give Ray's port.

## Ownership and order

Taken from the Codex plan. Please raise any disagreement in the pull request.

| File | Editor |
| --- | --- |
| `ruthless/dist/pilot/`, both `tactical-hud.css` files, `ruthless/dist/command-shell.mjs`, `ray/src/`, `ray/tests/ui/` | Antigravity |
| `ruthless/dist/index.html`, `threat-app.mjs`, `ray-command.mjs`, `ray/src/Workbench.tsx` | Antigravity. The backend does not need changes there |
| `ruthless/backend/`, `ruthless/collection/`, `ruthless/scripts/`, backend tests, `ray/server/`, `ray/shared/`, existing handoff tests in `ray/qa/` | Claude |
| `ruthless/package.json`, root `package.json`, `.gitignore` | Claude. Antigravity sends new file names for the check and test lists |
| `start.mjs` | Nobody. The pilot does not use it |
| `ray/qa/pilot/`, `PROJECT_STATUS.md` | Codex |

1. This contract is reviewed, with documents only.
2. Antigravity builds the pilot page against the reviewed samples while Claude builds the backend. They share no files.
3. Each hands Codex the base commit, head commit, file list and test results.
4. Codex combines both branches in a separate checkout and runs the rehearsal there, before anything is merged into `main`. Merging and deployment stay with the owner.

Changes to this contract land here before the API changes. Once it has been reviewed, a change that would break the interface makes it `pilot-2`.

## Limits

- **One computer.** People on different computers need the hosted pilot, on a server and sign-in service the agency has approved. Nobody has set one up yet.
- **The computer itself is trusted.** Anyone who controls this Windows account, or a program running in it, can reach the data and the key.
- **Old copies.** The pilot cannot tell on its own that its whole database was replaced with an older one. Entries kept elsewhere can show it.
- **Not reviewed.** An independent security review is required before an agency uses this.
- **Public material only.** No sensitive agency data. Alerts and briefs support a person's judgment and do not predict attacks.
