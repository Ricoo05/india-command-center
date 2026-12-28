# Moving the pilot to an agency server

This is the plan for running [the pilot](../ruthless/backend/PILOT.md) on an agency's own server, with the agency's own sign-in.

**Nothing has been deployed.** The sign-in and HTTPS parts were tested on one computer against a made-up sign-in service. That shows the pilot follows the rules below. It does not show that a real agency service or server works. The agency has to choose the services, test them and approve the result.

## Decisions needed first

| # | Decision | What to provide | Who |
| --- | --- | --- | --- |
| 1 | **Server** | An approved server with Node 24.14 or newer, an encrypted disk, its public address, and who runs it | Agency IT |
| 2 | **Certificate** | A certificate and private key for that address, or an HTTPS proxy on the same server | Agency IT |
| 3 | **Sign-in service** | An OpenID Connect service: its issuer address, a client ID and a client secret for the pilot | Agency identity team |
| 4 | **Second step** | The claim that proves a second factor was used, and its accepted values. Often `amr` with `mfa`, or `acr` | Agency identity team |
| 5 | **Roles** | One group each for analysts, reviewers and admins. Nobody may be in two | Agency identity team and owner |
| 6 | **Session length** | 5 to 30 minutes without use, and 15 minutes to 8 hours in total | Agency security |
| 7 | **Key holder** | A named person and a deputy, where the key and its spare are kept, and how often it is replaced | Owner |
| 8 | **Activity log** | A log service that the pilot server can add to but not change | Agency security |
| 9 | **Backups** | How often, where the copies go, how long until the pilot must run again, and how much work may be lost | Owner |
| 10 | **Keeping and deleting** | `approvedBy`, `approvedOn`, `closedCasesDays`, `backupsDays`, `newestBackupsKept`, `holds`, and how long logs and downloaded briefs are kept | Owner and records officer |
| 11 | **Security review** | A written result from an independent reviewer, on the deployed system | Agency security |
| 12 | **Accessibility review** | A written result from staff who use the agency's screen reader | Agency accessibility lead |
| 13 | **Go-live** | Written approval to use it with agency data | Owner |

Until decision 13, use public material and test accounts only.

### Approved for the rehearsal

The owner approved these values on 28 December 2026, for the rehearsal on one computer. They do not settle decisions 7, 9 and 10 for agency data. The agency and its records officer have to set those, and the law may require records to be kept longer.

| Item | Value |
| --- | --- |
| Key holder | The owner. A deputy is still to be named |
| Replace the key | Every 12 months, and at once if a holder leaves or someone else may have seen it |
| Back up | Every day the pilot is used, and before every update |
| Copies | One on the pilot's computer and one on an encrypted external drive. The drive is still to be chosen |
| `closedCasesDays` | 365 |
| `backupsDays` | 30 |
| `newestBackupsKept` | 7 |
| `holds` | None |

Nothing runs by itself. Someone has to run each backup and each deletion, and a deletion shows its list first.

## How sign-in works

- The pilot sends people to the agency's sign-in page and never sees their password. It asks for a fresh sign-in each time.
- It accepts an answer only if the signature, service, program, time and one-time codes are right, a second factor was used, and the person is in exactly one pilot group. Anything else is refused with a plain message.
- An account is made at the first sign-in and tied to the person's fixed ID at the agency, not to their name or email address.
- Names and roles follow the agency at every sign-in. The pilot's own passwords, account forms and password resets are off.
- The address the sign-in service sends people back to is `https://<address>/api/pilot/sign-in/return`. Register exactly that one.

**When someone leaves.** Removing them at the agency stops the next sign-in. A session that is already open keeps working until it ends, at most 8 hours. To stop it at once, an admin selects **Disable** in People & access. The pilot does not receive sign-out messages from the agency's service.

## Set it up

Do this on the approved server, under an account that nobody uses for anything else. That account needs to read the key and secrets and write to the data folder. No other account does.

1. Get the approved commit. The hosted pilot needs no other packages. `npm run setup` is only for a Ray on this server.
2. Set `RUTHLESS_PILOT_DIR` and `RUTHLESS_PILOT_KEY_FILE` to places on the encrypted disk, apart from each other.
3. Run `npm run pilot:setup -- --agency`. It makes the key and an empty database. A database with local accounts is refused, so training data cannot be carried over.
4. Put the client secret in a file of its own, and write the settings file:

```json
{
  "origin": "https://pilot.agency.example",
  "listen": {"host": "0.0.0.0", "port": 443, "certificateFile": "server.pem", "privateKeyFile": "server.key"},
  "signIn": {
    "issuer": "https://login.agency.example",
    "clientId": "india-pilot",
    "clientSecretFile": "client-secret.txt",
    "rolesClaim": "groups",
    "roles": {"analyst": ["india-analysts"], "reviewer": ["india-reviewers"], "admin": ["india-admins"]},
    "mfa": {"claim": "amr", "values": ["mfa"]}
  },
  "session": {"idleMinutes": 30, "totalMinutes": 480}
}
```

5. Start it with `npm run pilot:host -- --config <file>`, using the server's own service manager. Send its output to the log from decision 8.

| Setting | Use |
| --- | --- |
| `listen` without certificate files | Only for an HTTPS proxy on the same server. `host` must then be `127.0.0.1`, and the proxy must pass on the original `Host` |
| `signIn.caFile` | The agency's own certificate authority, if its sign-in service uses one |
| `signIn.scopes`, `usernameClaim`, `nameClaim` | Defaults are `openid profile`, `preferred_username` and `name` |
| `rayPort` | A Ray that already runs on this server, for reading reports only. Without it, analysts add files that Ray exported |

A missing, unknown or unsafe setting stops the start and is named. Restart the pilot after changing the settings, the certificate or the secret.

**Keep the desktop app off this server.** It has no sign-in. The hosted pilot serves only its own page and does not start Ray.

## Check it before anyone relies on it

Use made-up cases and test people from the agency's sign-in service.

- [ ] Sign-in works for each role. It is refused without a second factor, with no pilot group and with two.
- [ ] A person removed at the agency cannot sign in again. **Disable** ends an open session at once.
- [ ] Only the HTTPS address answers, and the desktop app's pages are not there.
- [ ] An analyst, a reviewer and an admin complete a case, from evidence to the approved export.
- [ ] A backup is made, copied away and restored into an empty folder, within the time from decision 9.
- [ ] `pilot:check-record -- --log <file>` passes with the log taken from the log service.
- [ ] The key holder replaces the key once, following [the guide](../ruthless/backend/PILOT.md#the-key).
- [ ] The independent security and accessibility reviews are finished, and what they found is fixed.

## Update and go back

1. Stop the pilot and make a backup. Note the commit that is running.
2. Get the approved commit and start the pilot. It checks the whole database first.
3. To go back, stop it, get the earlier commit and start again.

Commits before this one have no `pilot:host`, so a hosted pilot cannot go back past it.
