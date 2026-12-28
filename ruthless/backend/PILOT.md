# Agency pilot server

This is the server side of [the pilot contract](../../docs/pilot-contract.md), version `pilot-1`. It runs apart from the desktop app, with its own command, address, accounts and database. It is a rehearsal tool for one computer. Use public material and test accounts only. For a shared server with an agency's own sign-in, see [the deployment plan](../../docs/agency-deployment.md).

## Run it

You need Node 24.14 or newer. Run these from the top folder of the project.

```powershell
npm run setup
npm run pilot:setup -- --admin <username> --name "<full name>"
npm run pilot
```

`npm run setup` installs and builds Ray. `pilot:setup` creates the key, the database and the first admin, and prints that person's temporary password once. A temporary password works for 24 hours. `npm run pilot` starts the pilot at `http://pilot.localhost:4291/pilot/` with its own copy of Ray on port 4273. Press Ctrl+C to stop both.

Without Ray, run `npm run pilot -- --no-ray` and add reports from a file that Ray exported.

| Setting | Default |
| --- | --- |
| `RUTHLESS_PILOT_DIR` | `india-command-pilot/data` in your home folder |
| `RUTHLESS_PILOT_KEY_FILE` | `india-command-pilot/pilot.key` in your home folder |
| `RUTHLESS_PILOT_PORT` | 4291 |
| `RUTHLESS_PILOT_RAY_PORT` | 4273 |

Keep a copy of the key file somewhere safe and separate. Without it, the database and every backup are unreadable. The commands refuse a key that sits inside the data or backup folder.

## Back up and restore

```powershell
npm run pilot:backup -- --to <folder>
npm run pilot:restore -- --from <backup folder> --into <new folder> --admin <username>
```

A backup can run while people work. It holds one database and one sealed manifest, without passwords or sessions. Write down the last entry number and seal it prints, and keep them somewhere else. They are the only way to notice later that someone swapped in an older copy.

A restore goes into a new folder and never touches the running pilot. If any check fails, the command names it, and the pilot refuses to start from that folder. After a restore, only the admin you named can sign in. Check the printed access list before turning anyone else back on, because access removed after the backup is back in it.

Backups do not run by themselves. The owner's [values for the rehearsal](../../docs/agency-deployment.md#approved-for-the-rehearsal) say how often to run one and where copies go.

On a made-up pilot with 150 cases (a 69 MB database), on a busy laptop, a backup took 8 seconds, a restore 6, a key change 12 and the full check 2.

**Locked out.** If no admin can sign in, run `npm run pilot:reset-admin -- --admin <username>` on the pilot's computer. It prints a new temporary password and ends that admin's sessions.

## The key

One key file protects the content, the passwords and the activity record. Name one person to hold it and one deputy. Keep the spare away from the backups, because the two together open everything.

**Replace it** on the owner's schedule, when a holder leaves, or if someone else may have seen it:

```powershell
npm run pilot:change-key -- --into <new folder> --new-key <new key file> --admin <username>
```

1. Stop the pilot, then run the command. It writes a new folder under the new key and only reads the old one. If anything fails, the old folder still works.
2. Set `RUTHLESS_PILOT_DIR` and `RUTHLESS_PILOT_KEY_FILE` to the new places, start the pilot and compare one approved export's `contentSha256` with a copy saved earlier. It stays the same.
3. Everyone needs a new password, starting with the admin you named. A hosted pilot has no passwords, so people just sign in again.
4. Make a new backup. The old key still opens the old folder and every older backup, so destroy it only after those are gone.

If someone else saw the old key, they could already have read any copy they had. A new key does not undo that.

**If the key is lost,** the database and all its backups are unreadable for good. There is no other way in.

## Notice a swapped or altered record

The activity record shows changes made without the key. It cannot show, by itself, that the whole database was replaced by an older copy. For that, something has to be kept where the pilot's computer cannot change it:

- **By hand.** Write down the last entry number and seal after each backup, and check them later with `npm run pilot:check-record -- --entry <number> --seal <seal>`.
- **On a hosted pilot.** The server prints one line for each activity entry, without names or case text. Send them to a separate log service, and check with `npm run pilot:check-record -- --log <file>`.

Entries made by commands, such as a backup or a deletion, are not printed. The next printed entry covers them, because each seal includes the one before it. After a key change, older notes are compared by their time and facts, because the seals are new.

## Keep and delete

Nothing is ever deleted on its own. Without a rule, this command only lists what is kept:

```powershell
npm run pilot:retention -- --backups <folder>
```

To delete closed cases and old backups, the owner first approves a rule and saves it as a file. There are no default values:

| Setting | Meaning |
| --- | --- |
| `approvedBy`, `approvedOn` | Who approved the rule, and the date as `YYYY-MM-DD` |
| `closedCasesDays` | Days an approved case is kept after its last change |
| `backupsDays` | Days a backup is kept |
| `newestBackupsKept` | How many of this pilot's newest intact backups to keep, at least 1 |
| `holds` | Case IDs that must not be deleted, or `[]` |

Only a backup of this pilot whose database matches its signed manifest counts toward the minimum. Damaged copies and backups of other pilots are left alone. Moving or renaming a listed backup requires a fresh preview.

1. Add `--rule <file>`. The command lists every case and backup it would delete, and a code. Nothing is deleted yet.
2. Check the list. Then repeat the command with `--delete <code>`. If anything on the list changed meanwhile, the code no longer fits and nothing is deleted.

A deleted case is gone from the database, and an entry in the activity record says which case, when and under whose rule. Cases that are open or in review, the activity record and accounts are never deleted.

**Copies this does not reach:** backups kept elsewhere or made with an older key, backups newer than the rule allows, briefs people downloaded, Ray's own database next to the data folder, and logs kept elsewhere. Restoring an older backup brings a deleted case back.

After a case has been deleted, versions before this one refuse to open the database.

## Limits

| Item | Limit |
| --- | --- |
| Case title, question | 200 and 1,000 characters |
| Findings in a brief | 20, each up to 2,000 characters and 20 citations |
| Judgment, uncertainty | 4,000 characters each |
| Review feedback, reopen reason, correction reason | 2,000, 1,000 and 1,000 characters |
| Records in one case | 200, added up to 50 at a time |
| Revisions in one case | 1,000 |

## For the independent security review

These need someone other than the authors to look at them before any agency uses the pilot.

1. **Sign-in and sessions.** On one computer there are passwords only, with no second factor. Look at the password storage, the 15-minute pause after five wrong passwords, the cookie, and how sessions end.
2. **Agency sign-in.** It was written for this project without an outside library, and tested only against a made-up service. Review `pilot-identity.mjs` line by line, and test it against the agency's real service. A session stays open after someone is removed at the agency, until it ends or an admin disables the account.
3. **The connection.** On one computer the pilot uses plain HTTP, which browsers accept for `localhost`. A hosted pilot uses HTTPS. Behind a proxy, the last step on the server itself is plain HTTP.
4. **The key.** Anyone with the key file and the database can read and change everything. The key is a plain file, not in a hardware store. Check who can open it.
5. **What is readable without the key.** Case content, feedback and reopen reasons are encrypted. Names, usernames, roles, times, case states and activity summaries are not.
6. **The activity record.** It shows edits made without the key. An older database put back in place of the current one is only noticed if entries were kept elsewhere and are compared. Opening a case is not recorded. Changes, downloads, sign-ins and refused access are.
7. **Permission checks.** They run in the same database step as each change. Try to get past them, above all with two requests at once.
8. **Source text.** Reports come from outside. Check the page and the Markdown export for text that could act as code, formatting or a link.
9. **The computer itself.** Another program running under the same account can read the key and the database.
10. **Temporary passwords.** They work for 24 hours. One given out by an earlier version has no limit until it is reset. Check how they reach the person.
11. **Two accounts, one person.** The pilot stops anyone reviewing a case they worked on, but it cannot tell that two accounts belong to the same person.
12. **Deleting.** The text of a deleted case is overwritten in the database file. The disk itself, and copies elsewhere, may still hold it.
