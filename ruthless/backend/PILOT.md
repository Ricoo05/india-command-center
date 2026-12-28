# Agency pilot server

This is the server side of [the pilot contract](../../docs/pilot-contract.md), version `pilot-1`. It runs apart from the desktop app, with its own command, address, accounts and database. It is a rehearsal tool for one computer. Use public material and test accounts only.

## Run it

You need Node 24.14 or newer. Run these from the top folder of the project.

```powershell
npm run setup
npm run pilot:setup -- --admin <username> --name "<full name>"
npm run pilot
```

`npm run setup` installs and builds Ray. `pilot:setup` creates the key, the database and the first admin, and prints that person's temporary password once. `npm run pilot` starts the pilot at `http://pilot.localhost:4291/pilot/` with its own copy of Ray on port 4273. Press Ctrl+C to stop both.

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

There is no backup schedule. The owner decides how often to run it and where copies go.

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

1. **Sign-in and sessions.** Passwords only, with no second factor or agency sign-in. Look at the password storage, the 15-minute pause after five wrong passwords, the cookie, and how sessions end.
2. **Local connection.** The pilot listens on this computer only and uses plain HTTP, which browsers accept for `localhost`. Use from other computers needs HTTPS and proper hosting, and neither exists yet.
3. **The key.** One file protects the content, the passwords and the activity record. Anyone with that file and the database can read and change everything. Decide who holds it, how it is replaced, and what happens if it is lost.
4. **What is readable without the key.** Case content, feedback and reopen reasons are encrypted. Names, usernames, roles, times, case states and activity summaries are not.
5. **The activity record.** It shows edits made without the key. It cannot show an older database put back in place of the current one, unless the last entry number and seal were kept elsewhere.
6. **Permission checks.** They run in the same database step as each change. Try to get past them, above all with two requests at once.
7. **Source text.** Reports come from outside. Check the page and the Markdown export for text that could act as code, formatting or a link.
8. **The computer itself.** Another program running under the same Windows account can read the key and the database.

## Known gaps

- A reopen reason is stored, but `pilot-1` has no field that returns it.
- `pilot-1` counts someone as having worked on a case if they wrote a revision. Someone who only sent it for review is not counted. If an admin later makes that person a reviewer, they can review it.
- Ray's "Open RUTHLESS" link uses `127.0.0.1`, and the pilot answers only at `pilot.localhost`.
