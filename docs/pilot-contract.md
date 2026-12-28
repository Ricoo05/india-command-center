# Agency pilot contract

Status: **draft for review**. No pilot server exists yet, and API work starts after this contract and its examples have been reviewed.

- Contract version: `pilot-1`
- Agreed base: `00ba5c0c18fda18f56bdcc2a9834dec5c502e615` on `main`
- Backend, permissions, storage and review rules: Claude, branch `claude/agency-pilot-engine`
- Interface: Antigravity
- Sample replies for every case below: [pilot-examples.json](pilot-examples.json). They are made-up training data. Use them to build and test the interface without a server. Never load them into the product or show them as evidence.

## The workflow

An analyst signs in, adds public India evidence from Ray to a shared case, writes a cited brief and sends one revision for review. A different person, a reviewer, approves that revision or asks for changes. The case can be reopened, and every step stays on record.

## Kept apart from the desktop app

The pilot has its own command, server, port, sign-in and data folder. The desktop icon, `npm start`, the live handoff and the offline file path do not change.

| | Desktop app | Pilot | Claude's tests | Antigravity's tests |
| --- | --- | --- | --- | --- |
| Command | `npm start` | `npm run pilot` (proposed) | | |
| Ray | 4173 | 4273 | 4373 | 4473 |
| RUTHLESS or pilot server | 4181 | 4291 | 4391 | 4491 |

- The pilot server serves the files in `ruthless/dist/` and the API under `/api/pilot/`. It does not serve the desktop app's other APIs.
- Opening `/` on the pilot server goes to `/pilot.html`. I propose that the interface lives in new files: `pilot.html`, `pilot-app.mjs` and `pilot.css` in `ruthless/dist/`. The first version then needs no edits to `index.html`, `threat-app.mjs` or `ray-command.mjs`.
- The static server accepts only `.html`, `.css`, `.mjs` and `.json` files directly in `dist/`, or PNG files in `dist/assets/`.
- The page's content policy blocks inline scripts, inline styles and normal form posts. Handle form submits in JavaScript.
- It accepts connections only from the same computer.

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

**Nobody approves their own work.** A person who created the case, added or corrected evidence, or saved any revision of it can never review it. This follows the person, so changing their role does not get around it. Two accounts could still belong to one human, and only the organisation can prevent that.

**Removing access takes effect on the next request.** Disabling an account, changing its role or resetting its password ends all its sessions.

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
- Every change to a case must send `If-Match: "<revision>"` with the revision the person was looking at. If it is out of date, the server answers 409, changes nothing and says what is current.
- Approval belongs to one revision. After reopening, `state` is `draft` again and `approvedRevision` still names the approved copy. New edits need a new review.
- There is no delete.

## Evidence

- `original` holds the record exactly as it arrived and never changes: ID, publisher, address, dates, excerpt, origin and access note. Ray writes the publisher's exact timestamp and the retrieval time in `accessNote`, so always show it. `reportedAt` and `recordedAt` are dates only.
- `origin` is the current view of who first reported the information. It starts the same as the original. A correction changes only `origin`, needs a reason, and is kept in `corrections` with who and when.
- `replaces` and `replacedBy` link a publisher's changed headline or correction to the earlier record. Both stay.
- Sending the same record again adds nothing, makes no revision and keeps the first capture. It appears in `alreadyHeld`.
- If a known ID arrives with different content, the whole request is refused with `evidence_id_reused`.
- The same record can be held in more than one case.
- A case is either training (`training: true`) or real. Training cases accept only made-up records, and real cases accept only real ones. Always label training cases on screen.

There are two ways in:

1. **From Ray:** list the reports with `GET /api/pilot/ray/feed`, then send the chosen `externalRecordId` values. The server fetches those records from Ray itself, so the browser cannot alter them.
2. **From a file:** send the file Ray already exports, unchanged. This works without Ray. The server cannot confirm that a file came from Ray, so `intake.method` is `file`. Show that difference.

## Requests

- Use the same origin and send JSON. The sign-in cookie is handled by the browser, and page scripts cannot read it.
- Every `POST`, `PUT`, `PATCH` and `DELETE` needs `Content-Type: application/json`, a JSON body (`{}` if there is nothing to send) and `X-Ruthless-Pilot: 1`.
- Limits: 2 MB for an evidence file, 256 KB for a brief and 16 KB for anything else. Evidence takes 1 to 50 records at a time.
- Changes to a case return the whole updated case, so the page can redraw from the reply. `ETag` carries the revision.
- Times are UTC. Show them in India time and label them.

### Session

| Request | Body | Example |
| --- | --- | --- |
| `GET /api/pilot/session` | | `session.signed-out`, `session.analyst` |
| `POST /api/pilot/session` | `username`, `password` | `session.sign-in` |
| `POST /api/pilot/password` | `currentPassword`, `newPassword` | `session.change-password` |
| `DELETE /api/pilot/session` | `{}` | `session.sign-out` |

A session ends after 30 minutes without use, or 8 hours in total. Five wrong passwords pause sign-in for that account for 15 minutes. A new account gets a temporary password that must be changed first: until then, only session and password requests work. New passwords need 15 to 128 characters.

### Cases

`{id}` is a case ID.

| Request | Body | `If-Match` | Example |
| --- | --- | --- | --- |
| `GET /api/pilot/cases` | | | `cases.list`, `cases.empty` |
| `POST /api/pilot/cases` | `title`, `question`, `training` | | `case.create` |
| `GET /api/pilot/cases/{id}` | | | `case.draft`, `case.in-review.reviewer`, `case.admin-view` |
| `PUT /api/pilot/cases/{id}/brief` | The whole brief | Yes | `brief.save` |
| `GET /api/pilot/ray/feed` | | | Same reply as today's `/api/ray/feed`. Analysts only |
| `POST /api/pilot/cases/{id}/evidence/ray` | `recordIds`, `acknowledged: true` | Yes | `evidence.from-ray`, `evidence.ray-unavailable` |
| `POST /api/pilot/cases/{id}/evidence/file` | `batch`, `acknowledged: true` | Yes | `evidence.from-file`, `evidence.repeated` |
| `POST /api/pilot/cases/{id}/evidence/{evidenceId}/corrections` | `originGroup`, `originBasis`, `originNote`, `reason` | Yes | `evidence.correct` |
| `POST /api/pilot/cases/{id}/submit` | `{}` | Yes | `case.submit`, `case.submit-incomplete` |
| `POST /api/pilot/cases/{id}/withdraw` | `{}` | Yes | `case.withdraw` |
| `POST /api/pilot/cases/{id}/reviews` | `decision`, `feedback`, `sourcesConsidered: true` | Yes | `review.approve`, `review.request-changes` |
| `POST /api/pilot/cases/{id}/reopen` | `reason` | Yes | `case.reopen` |
| `GET /api/pilot/cases/{id}/revisions` | | | `revisions.list` |
| `GET /api/pilot/cases/{id}/revisions/{number}` | | | `revisions.open` |
| `GET /api/pilot/cases/{id}/activity` | | | `activity.case` |
| `GET /api/pilot/cases/{id}/export?revision={number}&format=markdown` | | | A file download. `format` can also be `json` |

- `acknowledged: true` means the analyst confirmed the source's access and reuse conditions. `sourcesConsidered: true` means the reviewer confirmed they checked the sources. Never tick either for the person.
- `POST …/evidence/ray` also returns `missing`: the IDs Ray no longer lists. The rest are still added.
- `originBasis` is one of `Not established`, `Issuing authority`, `Stated credit` or `Analyst assigned`.
- `decision` is `approve` or `request_changes`.
- An export names its revision and includes the citations, source addresses, excerpts, original and corrected origins, uncertainty and review decision. Anything not approved says so at the top. It contains no passwords or session details.

### People and access (admin only)

| Request | Body | Example |
| --- | --- | --- |
| `GET /api/pilot/people` | | `people.list` |
| `POST /api/pilot/people` | `username`, `name`, `role` | `people.create` |
| `PATCH /api/pilot/people/{personId}` | Any of `name`, `role`, `active` | `people.revoke`, `people.last-admin` |
| `POST /api/pilot/people/{personId}/password` | `{}` | `people.reset-password` |
| `PUT /api/pilot/cases/{id}/members/{personId}` | `{}` | `members.add` |
| `DELETE /api/pilot/cases/{id}/members/{personId}` | `{}` | `members.remove` |
| `GET /api/pilot/activity?before={seq}&limit={1 to 100}` | | `activity.admin` |

Show `temporaryPassword` once and do not store it. The first admin is created with a command on the server, not in the browser. Backup and restore are also commands.

## What a case looks like

`GET /api/pilot/cases/{id}` returns `{"case": {…}}`:

| Field | Meaning |
| --- | --- |
| `id`, `title`, `training` | `training` cases must be labelled |
| `state`, `revision` | The current state and newest revision |
| `submittedRevision` | The revision in review or just approved, otherwise `null` |
| `approvedRevision` | The last approved revision, even after reopening, otherwise `null` |
| `createdAt`, `createdBy`, `updatedAt`, `updatedBy` | |
| `members` | People with access: `id`, `name`, `role` |
| `brief` | `title`, `question`, `findings`, `judgment`, `confidence`, `uncertainty` |
| `evidence` | Every record held in this revision |
| `reviews` | Every decision, oldest first, with its revision and feedback |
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
  "error": "revision_conflict",
  "message": "Someone saved a newer version. Your text has not been saved.",
  "current": {
    "revision": 4,
    "state": "draft",
    "updatedAt": "2026-12-28T10:14:00.000Z",
    "updatedBy": {
      "id": "person-asha",
      "name": "Asha (training analyst)"
    }
  }
}
```

| Situation | How to tell | What to do |
| --- | --- | --- |
| Pilot not offered | `GET /session` answers 404 | Hide the pilot. This is the normal desktop server |
| Signed out | `signedIn: false`, or 401 `signed_out` on any request | Show sign-in and keep unsaved text on the page |
| Wrong password | 401 `sign_in_failed` | Stay on sign-in. The reply never says whether the username exists |
| Must change password | `mustChangePassword: true`, or 403 `password_change_required` | Show only the new password form |
| Forbidden | 403 `forbidden`, `own_work` or `access_removed` | Say why, and do not retry. For `access_removed`, clear the case from the screen |
| Conflict | 409 | Keep the person's text, show who changed what from `current`, and offer to reload. Never resend on its own |
| Unavailable | 503, no reply, or a reply that is not JSON | Say the server is not responding. After a failed save, reload the case to see whether it went through before trying again |
| Ray unavailable | 503 `ray_unavailable` | The case still works. Offer the file route |
| Empty | 200 with an empty list | Say there is nothing here yet. Never use this for an error |

### Error codes

| Status | Codes |
| --- | --- |
| 400 | `invalid_request` (with `field`), `brief_incomplete` (with `missing`) |
| 401 | `signed_out`, `sign_in_failed` |
| 403 | `forbidden`, `own_work`, `access_removed`, `password_change_required`, `origin_rejected` |
| 404 | `case_not_found`, `revision_not_found`, `evidence_not_found`, `person_not_found`, `route_not_found` |
| 409 | `revision_conflict`, `state_conflict` and `nothing_changed` (all with `current`), `evidence_id_reused`, `wrong_case_kind`, `username_taken`, `last_admin` |
| 413, 415, 428 | `too_large`, `json_required`, `revision_required` |
| 429 | `too_many_attempts` (with `retryAfterSeconds`) |
| 503, 507 | `ray_unavailable`, `pilot_unavailable`, `storage_full` |

`case_not_found` covers both a case that does not exist and one the person never had access to, so it reveals nothing.

## Activity record

Each event has a number, time, person, action, case, revision and a short summary. It never contains passwords, session details, feedback or brief text.

- **Case:** `case.created`, `evidence.added`, `evidence.corrected`, `brief.saved`, `case.submitted`, `case.withdrawn`, `review.approved`, `review.changes_requested`, `case.reopened`, `case.exported`, `member.added`, `member.removed`
- **Admin only:** `session.started`, `session.ended`, `session.failed`, `access.denied`, `person.created`, `person.changed`, `password.changed`, `password.reset`, `backup.created`

## Proposed ownership and order

Please confirm or change these in the pull request.

| File | Editor |
| --- | --- |
| `ruthless/dist/index.html`, `threat-app.mjs`, `ray-command.mjs`, `ray/src/Workbench.tsx` | Antigravity. The pilot backend does not need changes there |
| New `ruthless/dist/pilot*` files | Antigravity |
| `ruthless/backend/`, `ruthless/collection/`, `ruthless/scripts/`, `ray/server/`, `ray/shared/`, `ray/qa/`, backend tests | Claude |
| `ruthless/package.json`, root `package.json`, `.gitignore` | Claude. Antigravity sends new file names for the check and test lists |
| `start.mjs` | Nobody. The pilot does not use it |
| `PROJECT_STATUS.md` | Codex |

1. This contract, with documents only.
2. Antigravity's readability pass and Claude's backend, in either order. They share no files.
3. Antigravity's pilot interface, after the backend is merged.

Changes to this contract land here before the API changes. If a change would break the interface, the version becomes `pilot-2`.

## Questions for Antigravity

1. Does a separate pilot page work for you, or do you need it inside the existing RUTHLESS shell?
2. Is anything missing that your screens need?
3. Do you agree with the file owners, the order and the ports?

## Limits

- **One computer.** People on different computers need secure hosting and encrypted connections, which this pilot does not include.
- **Local accounts.** An agency would connect its own sign-in later.
- **Not reviewed.** An independent security review is required before an agency uses this.
- **Public material only.** No sensitive agency data. Alerts and briefs support a person's judgment and do not predict attacks.
