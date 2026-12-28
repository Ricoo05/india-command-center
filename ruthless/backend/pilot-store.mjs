import {existsSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {checkPassword, contentSha256, createVault, hashPassword, newToken, randomId, sameText, temporaryPassword} from './pilot-crypto.mjs';
import {MAX_CONTENT, MAX_REVISIONS, PilotError, addRecords, blankBrief, caseQuestion, caseTitle, checkBatch, checkBrief, checkCorrection,
  checkRecordIds, fail, fields, invalid, missingFromBrief, sourceDifferences, text} from './pilot-rules.mjs';

export const CONTRACT = 'pilot-1', SCHEMA = 1;
const MINUTE = 60_000, LOCK = 15 * MINUTE, TRIES = 5;
export const TEMPORARY_HOURS = 24;
const ROLES = ['analyst', 'reviewer', 'admin'], TEAM = ['analyst', 'reviewer'];
const CASE_EVENTS = ['case.created', 'evidence.added', 'evidence.corrected', 'brief.saved', 'case.submitted', 'case.withdrawn', 'review.approved',
  'review.changes_requested', 'case.reopened', 'case.exported', 'member.added', 'member.removed'];
// Kept beside a case. These change neither its content nor its version.
const SIDE_EVENTS = ['evidence.checked'];
const CONTENT_EVENTS = ['case.created', 'evidence.added', 'evidence.corrected', 'brief.saved'];
const SCHEMA_SQL = `
  CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE people(id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('analyst','reviewer','admin')),
    active INTEGER NOT NULL, inactive_reason TEXT, password TEXT, must_change INTEGER NOT NULL, created_at INTEGER NOT NULL, last_sign_in_at INTEGER) STRICT;
  CREATE TABLE sessions(id TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id), created_at INTEGER NOT NULL, used_at INTEGER NOT NULL) STRICT;
  CREATE TABLE attempts(id TEXT PRIMARY KEY, failed INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;
  CREATE TABLE cases(id TEXT PRIMARY KEY, training INTEGER NOT NULL, state TEXT NOT NULL CHECK(state IN ('draft','in_review','changes_requested','approved')),
    change INTEGER NOT NULL, revision INTEGER NOT NULL, approved_revision INTEGER, submission_id TEXT, created_at INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES people(id),
    updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL REFERENCES people(id), last_change TEXT NOT NULL) STRICT;
  CREATE TABLE members(case_id TEXT NOT NULL REFERENCES cases(id), person_id TEXT NOT NULL REFERENCES people(id), active INTEGER NOT NULL, PRIMARY KEY(case_id, person_id)) STRICT;
  CREATE TABLE revisions(case_id TEXT NOT NULL REFERENCES cases(id), revision INTEGER NOT NULL, at INTEGER NOT NULL, person_id TEXT NOT NULL REFERENCES people(id),
    change TEXT NOT NULL, sha256 TEXT NOT NULL, nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL, PRIMARY KEY(case_id, revision)) STRICT;
  CREATE TABLE submissions(id TEXT PRIMARY KEY, case_id TEXT NOT NULL, revision INTEGER NOT NULL, at INTEGER NOT NULL, person_id TEXT NOT NULL REFERENCES people(id),
    status TEXT NOT NULL CHECK(status IN ('in_review','withdrawn','changes_requested','approved')), FOREIGN KEY(case_id, revision) REFERENCES revisions(case_id, revision)) STRICT;
  CREATE TABLE reviews(case_id TEXT NOT NULL REFERENCES cases(id), number INTEGER NOT NULL, submission_id TEXT NOT NULL UNIQUE REFERENCES submissions(id), revision INTEGER NOT NULL,
    sha256 TEXT NOT NULL, decision TEXT NOT NULL CHECK(decision IN ('approve','request_changes')), at INTEGER NOT NULL, person_id TEXT NOT NULL REFERENCES people(id),
    nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL, PRIMARY KEY(case_id, number)) STRICT;
  CREATE TABLE activity(seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, person_id TEXT, action TEXT NOT NULL, case_id TEXT, revision INTEGER, submission_id TEXT,
    summary TEXT NOT NULL, detail TEXT NOT NULL, previous TEXT NOT NULL, seal TEXT NOT NULL) STRICT;
  CREATE TABLE reasons(seq INTEGER PRIMARY KEY REFERENCES activity(seq), nonce BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL) STRICT;
  CREATE INDEX activity_case ON activity(case_id, seq);
  CREATE INDEX submissions_case ON submissions(case_id, revision);`;

// `agency` means a hosted pilot: the agency signs people in and sets their roles, so passwords and account editing are off here.
// `onActivity` gets each new activity entry after it is saved, for a log kept on another computer.
export function openPilotStore({file, key, now = () => Date.now(), create = false, checked = false, patience = 5000, passwordCost, agency = false, onActivity, idleMinutes = 30, totalMinutes = 480}) {
  const IDLE = idleMinutes * MINUTE, ABSOLUTE = totalMinutes * MINUTE;
  if (create === existsSync(file)) throw Error(create ? 'There is already a pilot database here.' : 'There is no pilot database here. Run "npm run pilot:setup" first.');
  const vault = createVault(key), db = new DatabaseSync(file, {timeout:patience});
  const prepared = new Map(), sql = query => prepared.get(query) ?? prepared.set(query, db.prepare(query)).get(query);
  const one = (query, ...values) => sql(query).get(...values), all = (query, ...values) => sql(query).all(...values), run = (query, ...values) => sql(query).run(...values);
  const iso = value => value === null ? null : new Date(value).toISOString();
  const meta = name => one('SELECT value FROM meta WHERE key=?', name)?.value;
  const storeFacts = () => [meta('id'), meta('created'), CONTRACT, SCHEMA], metaSeal = () => vault.seal('store', storeFacts());
  let decoy;

  // One time per step, so a record and its activity entry always agree.
  let stamp, written = [];
  // The change is already saved, so a log that cannot be reached must not make it look like a failure.
  function publish() { if (onActivity) for (const entry of written) try { onActivity(entry); } catch { /* The next full check compares the log with the record. */ } }
  function transaction(work) {
    db.exec('BEGIN IMMEDIATE');
    stamp = now(); written = [];
    try {
      const result = work(); db.exec('COMMIT');
      publish();
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      if (error.errcode === 13) fail(507, 'storage_full', 'The pilot has no room left. Nothing was saved.');
      throw error;
    }
  }

  // ---- Activity record: every entry is sealed to the one before it.
  const sealed = row => [row.seq, row.at, row.person_id, row.action, row.case_id, row.revision, row.submission_id, row.summary, row.detail, row.previous], eventSeal = row => vault.seal('activity', sealed(row));
  // The end of the record is sealed as well, so nobody can quietly drop the newest entries.
  const markEnd = (seq, seal) => run("INSERT INTO meta VALUES('end',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", vault.seal('end', [seq, seal]));
  function log(action, {by = null, caseId = null, revision = null, submissionId = null, summary, detail = {}}) {
    const last = one('SELECT seq, seal FROM activity ORDER BY seq DESC LIMIT 1');
    const row = {seq:(last?.seq ?? 0) + 1, at:stamp, person_id:by, action, case_id:caseId, revision, submission_id:submissionId, summary,
      detail:JSON.stringify(detail), previous:last?.seal ?? meta('seal')}, seal = eventSeal(row);
    run('INSERT INTO activity VALUES(?,?,?,?,?,?,?,?,?,?,?)', row.seq, row.at, row.person_id, action, caseId, revision, submissionId, summary, row.detail, row.previous, seal);
    markEnd(row.seq, seal);
    written.push(entryView({...row, seal}));
    return row.seq;
  }
  // One entry without names or wording, enough to notice later that the record was replaced by an older one.
  const entryView = row => ({key:vault.keyId, seq:row.seq, at:iso(row.at), action:row.action, person:row.person_id, case:row.case_id, revision:row.revision, seal:row.seal});
  // A program that keeps trying must not be able to fill the record.
  function logRefusal(action, entry) {
    const recent = one('SELECT count(*) AS n FROM activity WHERE action=? AND at>? AND person_id IS ?', action, stamp - LOCK, entry.by ?? null).n;
    if (recent < 100) log(action, entry);
  }
  const who = id => ({id, name:one('SELECT name FROM people WHERE id=?', id).name});
  const eventView = row => ({seq:row.seq, at:iso(row.at), by:row.person_id && who(row.person_id), action:row.action, caseId:row.case_id, revision:row.revision,
    submissionId:row.submission_id, summary:row.summary});
  // A reopen reason is case content, so only the case team gets it. Admins see that the case was reopened.
  const withReason = row => row.action === 'case.reopened' ? {...eventView(row), reason:vault.decrypt(['reason', row.seq], one('SELECT * FROM reasons WHERE seq=?', row.seq))} : eventView(row);
  function events(query, view, where, ...values) {
    fields(query, [], ['before', 'limit']);
    const limit = whole(query.limit ?? '100', 'limit', 100), before = query.before === undefined ? Number.MAX_SAFE_INTEGER : whole(query.before, 'before');
    const rows = all(`SELECT * FROM activity WHERE seq<? AND ${where} ORDER BY seq DESC LIMIT ?`, before, ...values, limit + 1);
    return {events:rows.slice(0, limit).map(view), nextBefore:rows.length > limit ? rows[limit - 1].seq : null};
  }
  function whole(value, field, max = Number.MAX_SAFE_INTEGER) {
    if (!/^[1-9]\d{0,14}$/.test(String(value)) || Number(value) > max) invalid(field, `${field} must be a whole number${max < 1000 ? ` from 1 to ${max}` : ''}.`);
    return Number(value);
  }

  // ---- Sessions and sign-in
  const sessionId = token => vault.seal('session', token);
  function caller(token, {changing = false, using = true} = {}) {
    if (!token) fail(401, 'signed_out', 'Sign in to continue.');
    const session = one('SELECT * FROM sessions WHERE id=?', sessionId(token)), at = stamp;
    const person = session && at < session.created_at + ABSOLUTE && at < session.used_at + IDLE && one('SELECT * FROM people WHERE id=? AND active=1', session.person_id);
    if (!person) fail(401, 'session_ended', 'Your session has ended. Sign in again.');
    if (person.must_change && !changing) fail(403, 'password_change_required', 'Choose a new password first.');
    if (using && at - session.used_at >= 5000) run('UPDATE sessions SET used_at=? WHERE id=?', at, session.id);
    return {...person, session};
  }
  const sessionView = (person, session) => ({contract:CONTRACT, signedIn:true, person:{id:person.id, name:person.name, username:person.username, role:person.role},
    mustChangePassword:!!person.must_change, idleExpiresAt:iso(Math.min(session.used_at + IDLE, session.created_at + ABSOLUTE)), expiresAt:iso(session.created_at + ABSOLUTE)});
  function startSession(person) {
    const token = newToken(), at = stamp, session = {created_at:at, used_at:at};
    run('INSERT INTO sessions VALUES(?,?,?,?)', sessionId(token), person.id, at, at);
    return {token, view:sessionView(person, session)};
  }
  const endSessions = personId => run('DELETE FROM sessions WHERE person_id=?', personId);
  // Count the attempt before checking it, so parallel guesses cannot slip past the limit.
  // Unknown usernames are counted the same way, so a pause reveals nothing.
  function countAttempt(username) {
    const id = vault.seal('attempt', username), at = stamp;
    run('DELETE FROM attempts WHERE at<=?', at - LOCK);
    const row = one('SELECT * FROM attempts WHERE id=?', id);
    if (row?.failed >= TRIES) fail(429, 'too_many_attempts', 'Too many attempts. Try again later.', {retryAfterSeconds:Math.ceil((row.at + LOCK - at) / 1000)});
    run('INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET failed=failed+1, at=excluded.at', id, at);
  }
  const clearAttempts = username => run('DELETE FROM attempts WHERE id=?', vault.seal('attempt', username));
  const normalUsername = value => value.normalize('NFKC').trim().toLowerCase();
  function newPassword(value, field) {
    if (typeof value !== 'string' || !value.isWellFormed() || value.length < 15 || value.length > 128) invalid(field, 'Use 15 to 128 characters.');
    return value;
  }

  // ---- Permissions. They run in the same database step as the change itself.
  const refused = (error, detail) => { throw Object.assign(error, {refused:detail}); };
  const byAgency = () => { if (agency) fail(409, 'managed_by_agency', 'Your agency manages sign-in, names and roles. Change them there.'); };
  function act(token, roles, work, summary, caseId) {
    let me;
    try {
      return transaction(() => {
        me = caller(token);
        if (!roles.includes(me.role)) {
          const row = caseId && one('SELECT id, revision FROM cases WHERE id=?', caseId);
          refused(new PilotError(403, 'forbidden', 'Your role cannot do this.'), row ? {caseId:row.id, revision:row.revision} : {});
        }
        return work(me);
      });
    } catch (error) {
      if (error.refused) transaction(() => logRefusal('access.denied', {by:me.id, summary:`Tried to ${summary} without permission`, ...error.refused}));
      throw error;
    }
  }
  function openCase(me, id) {
    const row = one('SELECT * FROM cases WHERE id=?', id), access = one('SELECT active FROM members WHERE case_id=? AND person_id=?', id, me.id);
    if (row && (me.role === 'admin' || access?.active)) return row;
    const error = access ? new PilotError(403, 'access_removed', 'You no longer have access to this case.') :
      new PilotError(404, 'case_not_found', 'This case does not exist, or you do not have access.');
    if (!row) throw error;
    refused(error, {caseId:id, revision:row.revision});
  }
  const caseAct = (token, roles, id, work, summary) => act(token, roles, me => work(me, openCase(me, id)), summary, id);
  // Writing a revision and sending one for review both count, whatever the person's role is now.
  const worked = (caseId, personId) => !!one('SELECT 1 FROM revisions WHERE case_id=?1 AND person_id=?2 UNION ALL SELECT 1 FROM submissions WHERE case_id=?1 AND person_id=?2 LIMIT 1', caseId, personId);

  // ---- Cases
  const version = row => `${row.change}-${meta('epoch')}`;
  const revisionLabel = row => ['revision', row.case_id, row.revision, row.at, row.person_id, row.change, row.sha256];
  const reviewLabel = row => ['review', row.case_id, row.number, row.submission_id, row.revision, row.sha256, row.decision, row.at, row.person_id];
  const revisionRow = (caseId, number) => one('SELECT * FROM revisions WHERE case_id=? AND revision=?', caseId, number);
  const content = row => vault.decrypt(revisionLabel(row), row);
  const members = caseId => all('SELECT p.id, p.name, p.role FROM members m JOIN people p ON p.id=m.person_id WHERE m.case_id=? AND m.active=1 ORDER BY m.rowid', caseId).map(row => ({...row}));
  function submission(row) {
    const found = ['in_review', 'approved'].includes(row.state) && one('SELECT * FROM submissions WHERE id=?', row.submission_id);
    return found ? {id:found.id, revision:found.revision, at:iso(found.at), by:who(found.person_id)} : null;
  }
  const reviews = caseId => all('SELECT * FROM reviews WHERE case_id=? ORDER BY number', caseId).map(row => ({id:`review-${row.number}`, submissionId:row.submission_id,
    revision:row.revision, decision:row.decision, feedback:vault.decrypt(reviewLabel(row), row), by:who(row.person_id), at:iso(row.at)}));
  // What Ray itself said about records that came from a file, oldest first. The evidence is never edited.
  const liveChecks = caseId => all("SELECT * FROM activity WHERE case_id=? AND action='evidence.checked' ORDER BY seq", caseId).flatMap(row =>
    vault.decrypt(['checks', row.seq], one('SELECT * FROM reasons WHERE seq=?', row.seq)).map(check => ({...check, by:who(row.person_id), at:iso(row.at), revision:row.revision})));
  const withChecks = (caseId, evidence) => {
    const held = new Set(evidence.map(item => item.id)), checks = liveChecks(caseId).filter(check => held.has(check.evidenceId));
    return checks.length ? {liveChecks:checks} : {};
  };
  const reviewStatus = (caseId, number) => one('SELECT status FROM submissions WHERE case_id=? AND revision=? ORDER BY rowid DESC LIMIT 1', caseId, number)?.status ?? 'not_submitted';
  function allowedActions(me, row, own) {
    if (me.role === 'admin') return ['manage_members'];
    if (row.state === 'approved') return ['reopen', 'export'];
    if (me.role === 'reviewer') return row.state === 'in_review' && !own ? ['review', 'export'] : ['export'];
    return row.state === 'in_review' ? ['withdraw', 'export'] : ['save_brief', 'add_evidence', 'correct_evidence', 'submit', 'export'];
  }
  function summaryView(me, row, title = content(revisionRow(row.id, row.revision)).brief.title) {
    return {id:row.id, title, training:!!row.training, state:row.state, version:version(row), revision:row.revision, approvedRevision:row.approved_revision,
      submission:submission(row), reviewBlocked:me.role === 'reviewer' && worked(row.id, me.id) ? 'own_work' : null,
      updatedAt:iso(row.updated_at), updatedBy:who(row.updated_by), lastChange:row.last_change, members:members(row.id)};
  }
  function caseView(me, id) {
    const row = one('SELECT * FROM cases WHERE id=?', id);
    if (me.role === 'admin') return {...summaryView(me, row), allowedActions:allowedActions(me, row)};
    const saved = revisionRow(id, row.revision), {brief, evidence} = content(saved), summary = summaryView(me, row, brief.title);
    return {...summary, contentSha256:saved.sha256, createdAt:iso(row.created_at), createdBy:who(row.created_by), brief, evidence, ...withChecks(id, evidence), reviews:reviews(id),
      allowedActions:allowedActions(me, row, !!summary.reviewBlocked)};
  }
  const current = row => ({version:version(row), revision:row.revision, state:row.state, submissionId:submission(row)?.id ?? null, updatedAt:iso(row.updated_at),
    updatedBy:who(row.updated_by), lastChange:row.last_change});
  function matches(row, sent) {
    if (!/^"\d{1,15}-[a-f0-9]{8}"$/.test(sent ?? '')) fail(428, 'version_required', 'Reload the case and try again.');
    if (sent !== `"${version(row)}"`) fail(409, 'version_conflict', 'The case changed after you opened it. Nothing was saved.', {current:current(row)});
  }
  function inState(row, states, message) { if (!states.includes(row.state)) fail(409, 'state_conflict', message, {current:current(row)}); }
  const editable = row => inState(row, ['draft', 'changes_requested'], row.state === 'in_review' ? 'This case is in review. Withdraw it before editing.' : 'This case is approved. Reopen it before editing.');

  // Every change to a case goes through here: a new version and a sealed entry, together.
  function changeCase(me, row, action, {summary, set = {}, submissionId = null, detail}) {
    const next = {...row, ...set, change:row.change + 1, updated_at:stamp, updated_by:me.id, last_change:action};
    run('UPDATE cases SET state=?, change=?, revision=?, approved_revision=?, submission_id=?, updated_at=?, updated_by=?, last_change=? WHERE id=?',
      next.state, next.change, next.revision, next.approved_revision, next.submission_id, next.updated_at, next.updated_by, action, row.id);
    return log(action, {by:me.id, caseId:row.id, revision:next.revision, submissionId, summary, detail});
  }
  function saveRevision(me, row, change, brief, evidence) {
    if (row.revision >= MAX_REVISIONS || JSON.stringify([brief, evidence]).length > MAX_CONTENT) fail(507, 'storage_full', 'This case is full. Nothing was saved.');
    const next = {case_id:row.id, revision:row.revision + 1, at:stamp, person_id:me.id, change, sha256:contentSha256({brief, evidence})};
    const {nonce, ciphertext, tag} = vault.encrypt(revisionLabel(next), {brief, evidence});
    run('INSERT INTO revisions VALUES(?,?,?,?,?,?,?,?,?)', next.case_id, next.revision, next.at, me.id, change, next.sha256, nonce, ciphertext, tag);
    return next.revision;
  }
  const records = count => count === 1 ? '1 record' : `${count} records`;
  const today = () => new Date(stamp + 330 * MINUTE).toISOString().slice(0, 10);
  function addEvidence(me, row, list, source, missing) {
    if (list.length) {
      const wrong = list.filter(record => record.synthetic !== !!row.training).map(record => record.externalRecordId);
      if (wrong.length) wrongKind(row, wrong);
    }
    const {brief, evidence} = content(revisionRow(row.id, row.revision));
    const result = addRecords(evidence, list, {...source, by:{id:me.id, name:me.name}, at:iso(stamp), revision:row.revision + 1});
    if (result.added.length) {
      const label = records(result.added.length), revision = saveRevision(me, row, `${label} added`, brief, result.evidence);
      changeCase(me, row, 'evidence.added', {summary:`Added ${label}`, set:{revision}});
    }
    recordChecks(me, row.id, result.checks);
    return {intake:{added:result.added, alreadyHeld:result.alreadyHeld, missing}, case:caseView(me, row.id)};
  }
  // Only news is written down: asking again and getting the same answer adds nothing.
  function recordChecks(me, caseId, found) {
    if (!found.length) return;
    const last = new Map(liveChecks(caseId).map(check => [check.evidenceId, check]));
    const checks = found.filter(check => !last.has(check.evidenceId) || sourceDifferences(last.get(check.evidenceId).record, check.record).length);
    if (!checks.length) return;
    const differ = checks.filter(check => check.result === 'different').length;
    const seq = log('evidence.checked', {by:me.id, caseId, revision:one('SELECT revision FROM cases WHERE id=?', caseId).revision,
      summary:`Compared ${records(checks.length)} from a file with Ray: ${differ ? `${differ} differ${differ === 1 ? 's' : ''}` : 'no differences'}`});
    const {nonce, ciphertext, tag} = vault.encrypt(['checks', seq], checks);
    run('INSERT INTO reasons VALUES(?,?,?,?)', seq, nonce, ciphertext, tag);
  }
  const wrongKind = (row, externalRecordIds) => fail(409, 'wrong_case_kind', row.training ? 'This is a training case. It accepts only made-up records.' :
    'This case accepts only real public records.', {externalRecordIds});
  const acknowledged = body => { if (body.acknowledged !== true) invalid('acknowledged', 'Confirm the source access and reuse conditions first.'); };

  // ---- People
  const personView = row => ({id:row.id, name:row.name, username:row.username, role:row.role, active:!!row.active, inactiveReason:row.inactive_reason,
    mustChangePassword:!!row.must_change, createdAt:iso(row.created_at), lastSignInAt:iso(row.last_sign_in_at)});
  const personRow = id => one('SELECT * FROM people WHERE id=?', id) ?? fail(404, 'person_not_found', 'This person does not exist.');
  const role = value => ROLES.includes(value) ? value : invalid('role', `The role must be one of: ${ROLES.join(', ')}.`);
  const personName = value => text(value, 'name', 80, {lines:false, label:'The name'});
  const personDetail = row => ({person:row.id, username:row.username, name:row.name, role:row.role, active:!!row.active});
  function addPerson(by, body, id, password) {
    const username = typeof body.username === 'string' ? normalUsername(body.username) : '';
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) invalid('username', 'Use 3 to 32 letters, digits, dots, dashes or underscores.');
    const row = {id, username, name:personName(body.name), role:role(body.role), active:1};
    if (one('SELECT 1 FROM people WHERE username=?', username)) fail(409, 'username_taken', 'That username is already in use.');
    run('INSERT INTO people VALUES(?,?,?,?,1,NULL,?,1,?,NULL)', id, username, row.name, row.role, password, stamp);
    log('person.created', {by, summary:`Created ${row.name} as ${row.role}`, detail:personDetail(row)});
    return personRow(id);
  }
  function removeMember(me, row, person) {
    if (!run('UPDATE members SET active=0 WHERE case_id=? AND person_id=? AND active=1', row.id, person.id).changes) return;
    changeCase(me, row, 'member.removed', {summary:`Removed ${person.name}'s access`, detail:{person:person.id}});
  }
  // An admin cannot also read cases. When the agency makes the change, it is recorded as the person's own sign-in.
  function dropCases(me, person) {
    for (const item of all('SELECT c.* FROM cases c JOIN members m ON m.case_id=c.id WHERE m.person_id=? AND m.active=1', person.id)) removeMember(me ?? person, item, person);
  }
  // The deadline is kept behind the hash. Older versions of the pilot ignore it, so going back stays possible.
  const fresh = async (personId, box = vault) => { const password = temporaryPassword(); return {password, stored:`${await hashPassword(box, personId, password, passwordCost)}$${now() + TEMPORARY_HOURS * 60 * MINUTE}`}; };
  // Passwords given out before deadlines existed have none, and work until they are replaced.
  const tooLate = person => person.must_change && stamp >= Number(person.password.split('$')[6] ?? Infinity);

  // ---- Agency accounts. The first sign-in ties an account to the agency's permanent ID for the person, so a reused username opens nothing.
  const linkedPerson = ({issuer, subject}) => {
    const link = all("SELECT detail FROM activity WHERE action='person.linked' ORDER BY seq").map(row => JSON.parse(row.detail)).find(item => item.issuer === issuer && item.subject === subject);
    return link && one('SELECT * FROM people WHERE id=?', link.person);
  };
  const agencyName = (value, instead) => { try { return personName(value); } catch { return instead.slice(0, 80); } };

  // ---- Full check, used when the pilot starts and by backup and restore.
  function verify() {
    const broken = message => { throw Error(message); };
    if (one('PRAGMA integrity_check').integrity_check !== 'ok' || all('PRAGMA foreign_key_check').length) broken('The database reports damage.');
    if (!sameText(meta('seal'), metaSeal())) broken('The key does not belong to this database.');
    const people = new Map(), cases = new Map(), open = new Map();
    let previous = meta('seal'), count = 0;
    const deleted = new Set(all("SELECT case_id FROM activity WHERE action='case.deleted'").map(row => row.case_id));
    const openReason = (row, label, broke) => {
      const held = one('SELECT * FROM reasons WHERE seq=?', row.seq);
      if (deleted.has(row.case_id)) { if (held) broke(); } else vault.decrypt([label, row.seq], held ?? broke());
    };
    for (const row of sql('SELECT * FROM activity ORDER BY seq').iterate()) {
      if (row.seq !== ++count || row.previous !== previous || !sameText(row.seal, eventSeal(row))) broken(`The activity record is damaged at entry ${count}.`);
      previous = row.seal;
      // Replay the sealed record, so an edited role, access right or approval cannot pass unnoticed.
      const detail = JSON.parse(row.detail), item = cases.get(row.case_id), broke = () => broken(`Activity entry ${row.seq} does not fit the case it names.`);
      if (['person.created', 'person.changed'].includes(row.action)) people.set(detail.person, detail);
      if (row.action === 'backup.restored') for (const [id, person] of people) if (id !== detail.admin) people.set(id, {...person, active:false});
      if (row.action === 'evidence.checked') {
        if (cases.get(row.case_id)?.revision !== row.revision) broke();
        openReason(row, 'checks', broke);
      }
      if (row.action === 'case.deleted') {
        if (!cases.delete(row.case_id)) broke();
        for (const [id, item] of open) if (item.case_id === row.case_id) open.delete(id);
      }
      if (!CASE_EVENTS.includes(row.action) || row.action === 'case.exported') continue;
      if (row.action === 'case.created') cases.set(row.case_id, {state:'draft', revision:0, approved:null, submission:null, training:detail.training, creator:row.person_id, change:0, members:new Set([row.person_id]), revisions:[], reviews:[]});
      const state = cases.get(row.case_id) ?? broke();
      state.change++; state.last = [row.action, row.at, row.person_id].join(' ');
      if (CONTENT_EVENTS.includes(row.action)) { if (row.revision !== ++state.revision) broke(); state.revisions.push(`${row.at} ${row.person_id}`); }
      if (row.action === 'case.submitted') { state.state = 'in_review'; state.submission = row.submission_id; open.set(row.submission_id, {case_id:row.case_id, revision:row.revision, at:row.at, person_id:row.person_id, status:'in_review'}); }
      if (row.action === 'case.withdrawn') { state.state = 'draft'; state.submission = null; open.get(row.submission_id).status = 'withdrawn'; }
      if (row.action.startsWith('review.')) {
        const approved = row.action === 'review.approved';
        state.state = open.get(row.submission_id).status = approved ? 'approved' : 'changes_requested';
        if (approved) state.approved = row.revision; else state.submission = null;
        state.reviews.push([row.submission_id, row.revision, approved ? 'approve' : 'request_changes', row.at, row.person_id].join(' '));
      }
      if (row.action === 'case.reopened') { state.state = 'draft'; state.submission = null; openReason(row, 'reason', broke); }
      if (row.action === 'member.added') state.members.add(detail.person);
      if (row.action === 'member.removed') state.members.delete(detail.person);
    }
    if (!sameText(meta('end'), vault.seal('end', [count, previous]))) broken('The newest activity entries are missing.');
    for (const row of all('SELECT * FROM people')) {
      const known = people.get(row.id);
      if (!known || JSON.stringify(known) !== JSON.stringify(personDetail(row))) broken('An account does not match the activity record.');
    }
    if (people.size !== one('SELECT count(*) AS n FROM people').n) broken('An account is missing.');
    const stored = all('SELECT * FROM cases');
    if (stored.length !== cases.size) broken('A case is missing or was added outside the pilot.');
    for (const row of stored) {
      const known = cases.get(row.id), wrong = what => broken(`${row.id}: ${what}.`);
      if (!known || row.state !== known.state || row.revision !== known.revision || row.approved_revision !== known.approved || row.change !== known.change ||
        row.submission_id !== known.submission || !!row.training !== known.training || row.created_by !== known.creator ||
        [row.last_change, row.updated_at, row.updated_by].join(' ') !== known.last) wrong('its state does not match the activity record');
      if ([...known.members].sort().join() !== all('SELECT person_id FROM members WHERE case_id=? AND active=1', row.id).map(item => item.person_id).sort().join()) wrong('its access list does not match the activity record');
      const saved = new Map();
      for (const item of all('SELECT * FROM revisions WHERE case_id=? ORDER BY revision', row.id)) {
        let value; try { value = content(item); } catch { wrong(`revision ${item.revision} cannot be opened`); }
        if (contentSha256(value) !== item.sha256) wrong(`revision ${item.revision} does not match its fingerprint`);
        if (known.revisions[item.revision - 1] !== `${item.at} ${item.person_id}`) wrong(`revision ${item.revision} does not match the activity record`);
        saved.set(item.revision, item.sha256);
      }
      if (saved.size !== known.revision) wrong('a revision is missing');
      const decisions = all('SELECT * FROM reviews WHERE case_id=? ORDER BY number', row.id);
      for (const item of decisions) {
        try { vault.decrypt(reviewLabel(item), item); } catch { wrong(`review ${item.number} cannot be opened`); }
        if (saved.get(item.revision) !== item.sha256) wrong(`review ${item.number} does not match the revision it decided`);
      }
      if (decisions.map(item => [item.submission_id, item.revision, item.decision, item.at, item.person_id].join(' ')).join() !== known.reviews.join()) wrong('its reviews do not match the activity record');
    }
    const sent = all('SELECT * FROM submissions');
    if (sent.length !== open.size || sent.some(row => { const known = open.get(row.id); return !known || Object.entries(known).some(([name, value]) => row[name] !== value); }))
      broken('A submission does not match the activity record.');
    return {people:people.size, cases:cases.size, revisions:one('SELECT count(*) AS n FROM revisions').n, submissions:sent.length,
      reviews:one('SELECT count(*) AS n FROM reviews').n, events:count, lastSeal:previous};
  }

  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON; PRAGMA max_page_count=131072;');
    if (create) transaction(() => {
      db.exec(SCHEMA_SQL + `PRAGMA user_version=${SCHEMA};`);
      for (const [name, value] of [['id', randomId('store-')], ['created', iso(stamp)], ['epoch', randomBytes(4).toString('hex')]]) run('INSERT INTO meta VALUES(?,?)', name, value);
      run('INSERT INTO meta VALUES(?,?)', 'seal', metaSeal());
      markEnd(0, meta('seal'));
    });
    else if (one('PRAGMA user_version').user_version !== SCHEMA) throw Error('This database is from an unsupported version.');
    // One read of one moment. Another program may be saving at the same time.
    if (!checked) { db.exec('BEGIN'); verify(); db.exec('COMMIT'); }
    if (agency && one("SELECT count(*) AS n FROM people").n !== one("SELECT count(*) AS n FROM activity WHERE action='person.linked'").n)
      throw Error('This database has accounts made for a pilot on one computer. Set up a new one with "npm run pilot:setup -- --agency".');
  } catch (error) { db.close(); vault.close(); throw error; }

  return Object.freeze({
    keyId:vault.keyId, verify:() => transaction(verify),
    seal:vault.seal,
    storeId:meta('id'),
    entry:seq => { const row = one('SELECT * FROM activity WHERE seq=?', seq); return row && entryView(row); },
    close() { if (db.isOpen) { db.close(); vault.close(); } },

    // ---- Commands for the person running the server
    async createFirstAdmin({username, name}) {
      const id = randomId('person-'), {password, stored} = await fresh(id);
      return transaction(() => {
        if (one('SELECT 1 FROM people LIMIT 1')) throw Error('This pilot already has accounts.');
        return {person:personView(addPerson(null, {username, name, role:'admin'}, id, stored)), temporaryPassword:password};
      });
    },
    // For an admin who is locked out. It needs the key, so it runs on the server and not from the page.
    async resetAdmin(username) {
      const find = () => one("SELECT * FROM people WHERE username=? AND role='admin' AND active=1", normalUsername(username)) ?? (() => { throw Error(`${username} is not an active admin.`); })();
      const {password, stored} = await fresh(find().id);
      return transaction(() => {
        const person = find();
        run('UPDATE people SET password=?, must_change=1 WHERE id=?', stored, person.id);
        clearAttempts(person.username); endSessions(person.id);
        log('password.reset', {summary:`Reset the password of ${person.name} from the server`});
        return password;
      });
    },
    // Lock everything with a new key. The caller works on a copy, never on the running pilot.
    async changeKey(newKey, admin) {
      const chosen = one("SELECT * FROM people WHERE username=? AND role='admin' AND active=1", normalUsername(admin));
      if (!chosen) throw Error(`${admin} is not an active admin in this pilot.`);
      const next = createVault(newKey);
      try {
        if (next.keyId === vault.keyId) throw Error('The new key is the same as the old one.');
        const {password, stored} = await fresh(chosen.id, next);
        return transaction(() => {
          const move = (table, label, row, where, ...values) => {
            const {nonce, ciphertext, tag} = next.encrypt(label, vault.decrypt(label, row));
            run(`UPDATE ${table} SET nonce=?, ciphertext=?, tag=? WHERE ${where}`, nonce, ciphertext, tag, ...values);
          };
          for (const row of all('SELECT * FROM revisions')) move('revisions', revisionLabel(row), row, 'case_id=? AND revision=?', row.case_id, row.revision);
          for (const row of all('SELECT * FROM reviews')) move('reviews', reviewLabel(row), row, 'case_id=? AND number=?', row.case_id, row.number);
          for (const row of all('SELECT r.*, a.action FROM reasons r JOIN activity a ON a.seq=r.seq')) move('reasons', [row.action === 'case.reopened' ? 'reason' : 'checks', row.seq], row, 'seq=?', row.seq);
          // Passwords are mixed with the key, so none of them can move. Sessions end as well.
          run('DELETE FROM sessions'); run('DELETE FROM attempts'); run('UPDATE people SET password=NULL, must_change=1'); run('UPDATE people SET password=? WHERE id=?', stored, chosen.id);
          run("UPDATE meta SET value=? WHERE key='epoch'", randomBytes(4).toString('hex'));
          const last = one('SELECT seq, seal FROM activity ORDER BY seq DESC LIMIT 1');
          let previous = next.seal('store', storeFacts());
          run("UPDATE meta SET value=? WHERE key='seal'", previous);
          const seal = row => next.seal('activity', sealed(row));
          for (const {seq} of all('SELECT seq FROM activity ORDER BY seq')) {
            const row = {...one('SELECT * FROM activity WHERE seq=?', seq), previous}; previous = seal(row);
            run('UPDATE activity SET previous=?, seal=? WHERE seq=?', row.previous, previous, seq);
          }
          // The old end of the record stays on file, so a note of it made earlier can still be matched.
          const row = {seq:last.seq + 1, at:stamp, person_id:null, action:'key.changed', case_id:null, revision:null, submission_id:null, summary:'Changed the key',
            detail:JSON.stringify({from:vault.keyId, to:next.keyId, entry:last.seq, seal:last.seal}), previous};
          run('INSERT INTO activity VALUES(?,?,?,?,?,?,?,?,?,?,?)', row.seq, row.at, null, row.action, null, null, null, row.summary, row.detail, row.previous, seal(row));
          run("UPDATE meta SET value=? WHERE key='end'", next.seal('end', [row.seq, seal(row)]));
          return password;
        });
      } finally { next.close(); }
    },
    // Closed cases the retention rule covers, and their removal. Both use the same query, so what is listed is what goes.
    closedCases:before => all("SELECT * FROM cases WHERE state='approved' AND updated_at<? ORDER BY updated_at, id", before).map(row =>
      ({id:row.id, title:content(revisionRow(row.id, row.revision)).brief.title, version:version(row), closed:iso(row.updated_at)})),
    caseCounts:() => all('SELECT state, count(*) AS n, min(updated_at) AS oldest FROM cases GROUP BY state ORDER BY state').map(row => ({state:row.state, count:row.n, oldest:iso(row.oldest)})),
    hasCase:id => !!one('SELECT 1 FROM cases WHERE id=?', id),
    deleteCases(list, before, {approvedBy, approvedOn}) {
      return transaction(() => {
        for (const {id, version:seen} of list) {
          const row = one("SELECT * FROM cases WHERE id=? AND state='approved' AND updated_at<?", id, before);
          if (!row || version(row) !== seen) throw Error(`${id} changed after the list was made. Nothing was deleted.`);
          run('DELETE FROM reasons WHERE seq IN (SELECT seq FROM activity WHERE case_id=?)', id);
          // Reviews name submissions and submissions name revisions, so they go in this order.
          for (const table of ['reviews', 'submissions', 'members', 'revisions']) run(`DELETE FROM ${table} WHERE case_id=?`, id);
          run('DELETE FROM cases WHERE id=?', id);
          log('case.deleted', {caseId:id, revision:row.revision, summary:`Deleted a closed case under the retention rule approved by ${approvedBy} on ${approvedOn}`});
        }
        return list.length;
      });
    },
    backupMade(id) { transaction(() => log('backup.created', {summary:`Made backup ${id}`})); },
    // The copy leaves without sessions, passwords or sign-in counters.
    stripCredentials() {
      transaction(() => { run('DELETE FROM sessions'); run('DELETE FROM attempts'); run('UPDATE people SET password=NULL, must_change=1'); });
      db.exec('VACUUM');
    },
    async restored({backupId, madeAt, admin}) {
      const chosen = one("SELECT * FROM people WHERE username=? AND role='admin' AND active=1", normalUsername(admin));
      if (!chosen) throw Error(`${admin} is not an active admin in this backup.`);
      const {password, stored} = await fresh(chosen.id);
      return transaction(() => {
        run("UPDATE people SET active=0, inactive_reason='restored' WHERE active=1 AND id<>?", chosen.id);
        run('UPDATE people SET password=?, must_change=1 WHERE id=?', stored, chosen.id);
        run("UPDATE meta SET value=? WHERE key='epoch'", randomBytes(4).toString('hex'));
        log('backup.restored', {summary:`Restored backup ${backupId}, made ${madeAt}`, detail:{admin:chosen.id}});
        return password;
      });
    },
    accessList:() => all('SELECT * FROM people ORDER BY username').map(row => ({...personView(row), cases:all('SELECT case_id FROM members WHERE person_id=? AND active=1 ORDER BY case_id', row.id)
      .map(item => ({id:item.case_id, title:content(revisionRow(item.case_id, one('SELECT revision FROM cases WHERE id=?', item.case_id).revision)).brief.title}))})),

    // ---- Session
    // Asking about the session does not keep it alive.
    session(token) {
      return transaction(() => {
        try { const person = caller(token, {changing:true, using:false}); return sessionView(person, person.session); }
        catch (error) { if (error instanceof PilotError) return {contract:CONTRACT, signedIn:false}; throw error; }
      });
    },
    async signIn(previous, body) {
      byAgency();
      fields(body, ['username', 'password']);
      for (const name of ['username', 'password']) if (typeof body[name] !== 'string' || !body[name] || body[name].length > 256) invalid(name, `Enter your ${name}.`);
      const username = normalUsername(body.username);
      const found = transaction(() => { countAttempt(username); return one('SELECT * FROM people WHERE username=? AND active=1 AND password IS NOT NULL', username); });
      decoy ??= await hashPassword(vault, 'nobody', newToken(), passwordCost);
      const right = await checkPassword(vault, found?.id ?? 'nobody', body.password, found?.password ?? decoy);
      const result = transaction(() => {
        const person = right && found && one('SELECT * FROM people WHERE id=? AND active=1 AND password=?', found.id, found.password);
        if (!person) return logRefusal('session.failed', {summary:'Sign-in failed'});
        // Only someone who has the password learns that it ran out.
        if (tooLate(person)) { logRefusal('session.failed', {by:person.id, summary:'The temporary password had run out'}); return 'late'; }
        clearAttempts(username);
        if (previous) run('DELETE FROM sessions WHERE id=?', sessionId(previous));
        run('DELETE FROM sessions WHERE created_at<=? OR used_at<=?', stamp - ABSOLUTE, stamp - IDLE);
        run('UPDATE people SET last_sign_in_at=? WHERE id=?', stamp, person.id);
        log('session.started', {by:person.id, summary:'Signed in'});
        return startSession(person);
      });
      if (result === 'late') fail(403, 'temporary_password_expired', 'This temporary password has run out. Ask an admin for a new one.');
      return result ?? fail(401, 'sign_in_failed', 'That username and password do not match.');
    },
    // Someone the agency has just signed in, with the one role the agency gives them.
    agencySignIn(previous, who_) {
      const refuse = (reason, summary, by = null) => { logRefusal('session.failed', {by, summary}); return {refused:reason}; };
      return transaction(() => {
        let person = linkedPerson(who_);
        const username = typeof who_.username === 'string' ? normalUsername(who_.username) : '', taken = one('SELECT id FROM people WHERE username=?', username);
        const usable = /^[^\s\p{C}]{1,254}$/u.test(username);
        if (!person) {
          if (!usable) return refuse('refused', 'Agency sign-in gave no usable username');
          if (taken) return refuse('account_conflict', 'Agency sign-in gave a username that belongs to someone else');
          person = {id:randomId('person-'), username, name:agencyName(who_.name, username), role:who_.role, active:1};
          run('INSERT INTO people VALUES(?,?,?,?,1,NULL,NULL,0,?,NULL)', person.id, username, person.name, person.role, stamp);
          log('person.created', {summary:`Created ${person.name} as ${person.role} at their first agency sign-in`, detail:personDetail(person)});
          log('person.linked', {summary:`Tied ${person.name} to their agency account`, detail:{person:person.id, issuer:who_.issuer, subject:who_.subject}});
          person = personRow(person.id);
        }
        if (!person.active) return refuse('account_off', 'Agency sign-in to an account that is off here', person.id);
        const next = {...person, name:agencyName(who_.name, person.name), role:who_.role, username:usable && !taken ? username : person.username};
        if (['name', 'role', 'username'].some(key => next[key] !== person[key])) {
          run('UPDATE people SET name=?, role=?, username=? WHERE id=?', next.name, next.role, next.username, person.id);
          log('person.changed', {summary:next.role === person.role ? `The agency changed the details of ${next.name}` : `The agency changed the role to ${next.role} for ${next.name}`, detail:personDetail(next)});
          if (next.role !== person.role) endSessions(person.id);
          if (next.role === 'admin' && person.role !== 'admin') dropCases(null, next);
        }
        if (previous) run('DELETE FROM sessions WHERE id=?', sessionId(previous));
        run('DELETE FROM sessions WHERE created_at<=? OR used_at<=?', stamp - ABSOLUTE, stamp - IDLE);
        run('UPDATE people SET last_sign_in_at=?, must_change=0 WHERE id=?', stamp, person.id);
        log('session.started', {by:person.id, summary:'Signed in through the agency'});
        return startSession(personRow(person.id));
      });
    },
    // The agency says no. If it is someone known here, every session they still have ends as well.
    agencyRefused(who_, reason) {
      transaction(() => {
        const person = who_ && linkedPerson(who_);
        if (person) endSessions(person.id);
        logRefusal('session.failed', {by:person?.id ?? null, summary:`Agency sign-in refused: ${reason}`});
      });
    },
    signOut(token) {
      transaction(() => {
        const session = token && one('SELECT * FROM sessions WHERE id=?', sessionId(token));
        if (!session) return;
        run('DELETE FROM sessions WHERE id=?', session.id);
        log('session.ended', {by:session.person_id, summary:'Signed out'});
      });
      return {contract:CONTRACT, signedIn:false};
    },
    async changePassword(token, body) {
      const before = transaction(() => {
        const person = caller(token, {changing:true});
        byAgency();
        fields(body, ['currentPassword', 'newPassword']);
        if (typeof body.currentPassword !== 'string' || !body.currentPassword || body.currentPassword.length > 256) invalid('currentPassword', 'Enter your current password.');
        newPassword(body.newPassword, 'newPassword');
        if (body.newPassword.normalize('NFKC') === body.currentPassword.normalize('NFKC')) invalid('newPassword', 'Choose a password you are not using now.');
        countAttempt(person.username);
        return person;
      });
      if (!await checkPassword(vault, before.id, body.currentPassword, before.password)) invalid('currentPassword', 'Your current password is not right.');
      const stored = await hashPassword(vault, before.id, body.newPassword, passwordCost);
      return transaction(() => {
        const person = caller(token, {changing:true});
        if (person.password !== before.password) fail(401, 'session_ended', 'Your session has ended. Sign in again.');
        run('UPDATE people SET password=?, must_change=0 WHERE id=?', stored, person.id);
        clearAttempts(person.username);
        endSessions(person.id);
        log('password.changed', {by:person.id, summary:'Changed their password'});
        return startSession({...person, must_change:0});
      });
    },

    // ---- Cases
    listCases:token => act(token, ROLES, me => ({cases:(me.role === 'admin' ? all('SELECT * FROM cases ORDER BY updated_at DESC, id') :
      all('SELECT c.* FROM cases c JOIN members m ON m.case_id=c.id WHERE m.person_id=? AND m.active=1 ORDER BY c.updated_at DESC, c.id', me.id)).map(row => summaryView(me, row))}), 'list cases'),
    createCase:(token, body) => act(token, ['analyst'], me => {
      fields(body, ['title', 'question', 'training']);
      if (typeof body.training !== 'boolean') invalid('training', 'Say whether this is a training case.');
      const id = randomId('case-'), at = stamp, brief = blankBrief(caseTitle(body.title), caseQuestion(body.question));
      run("INSERT INTO cases VALUES(?,?,'draft',0,0,NULL,NULL,?,?,?,?,'case.created')", id, body.training ? 1 : 0, at, me.id, at, me.id);
      run('INSERT INTO members VALUES(?,?,1)', id, me.id);
      const row = one('SELECT * FROM cases WHERE id=?', id), revision = saveRevision(me, row, 'Case created', brief, []);
      changeCase(me, row, 'case.created', {summary:'Created the case', set:{revision}, detail:{training:body.training}});
      return {case:caseView(me, id)};
    }, 'create a case'),
    readCase:(token, id) => caseAct(token, ROLES, id, me => ({case:caseView(me, id)}), 'open a case'),
    saveBrief:(token, id, sent, body) => caseAct(token, ['analyst'], id, (me, row) => {
      const saved = content(revisionRow(id, row.revision)), brief = checkBrief(body, saved.evidence);
      matches(row, sent); editable(row);
      if (contentSha256({brief, evidence:saved.evidence}) !== contentSha256(saved)) {
        const revision = saveRevision(me, row, 'Brief saved', brief, saved.evidence);
        changeCase(me, row, 'brief.saved', {summary:`Saved revision ${revision}`, set:{revision}});
      }
      return {case:caseView(me, id)};
    }, 'save a brief'),
    addFile:(token, id, sent, body) => caseAct(token, ['analyst'], id, (me, row) => {
      fields(body, ['acknowledged', 'batch']); acknowledged(body);
      const batch = checkBatch(body.batch, today());
      matches(row, sent); editable(row);
      return addEvidence(me, row, batch.records, {method:'file', sourceSystem:batch.sourceSystem, label:batch.label, permissionNote:batch.permissionNote}, []);
    }, 'add evidence'),
    // Ray is asked between two full checks. The second one runs together with the change.
    prepareRay:(token, id, sent, body) => caseAct(token, ['analyst'], id, (me, row) => {
      fields(body, ['acknowledged', 'recordIds']); acknowledged(body); checkRecordIds(body.recordIds);
      matches(row, sent); editable(row);
      if (row.training) wrongKind(row, body.recordIds);
    }, 'add evidence'),
    addFromRay:(token, id, sent, body, feed) => caseAct(token, ['analyst'], id, (me, row) => {
      fields(body, ['acknowledged', 'recordIds']); acknowledged(body); checkRecordIds(body.recordIds);
      matches(row, sent); editable(row);
      const found = new Map(feed.map(record => [record.externalRecordId, record])), chosen = body.recordIds.filter(key => found.has(key));
      return addEvidence(me, row, chosen.map(key => found.get(key)), {method:'ray_feed', sourceSystem:'omnis-ray-v1', label:'Ray · Global Updates',
        permissionNote:'The analyst confirmed the source conditions for research review. Verify rights and underlying sources independently.'}, body.recordIds.filter(key => !found.has(key)));
    }, 'add evidence'),
    correctEvidence:(token, id, evidenceId, sent, body) => caseAct(token, ['analyst'], id, (me, row) => {
      const {to, reason} = checkCorrection(body), {brief, evidence} = content(revisionRow(id, row.revision)), item = evidence.find(entry => entry.id === evidenceId);
      if (!item) fail(404, 'evidence_not_found', 'This case does not hold that record.');
      matches(row, sent); editable(row);
      if (JSON.stringify(item.origin) === JSON.stringify(to)) invalid('originGroup', 'This is already the recorded origin.');
      const fix = {id:`fix-${item.corrections.length + 1}`, by:{id:me.id, name:me.name}, at:iso(stamp), revision:row.revision + 1, reason, from:item.origin, to};
      const next = evidence.map(entry => entry === item ? {...item, origin:to, corrections:[...item.corrections, fix]} : entry);
      const revision = saveRevision(me, row, 'Evidence corrected', brief, next);
      changeCase(me, row, 'evidence.corrected', {summary:`Corrected the origin of ${evidenceId}`, set:{revision}});
      return {case:caseView(me, id)};
    }, 'correct evidence'),
    submit:(token, id, sent, body) => caseAct(token, ['analyst'], id, (me, row) => {
      fields(body, []); matches(row, sent);
      inState(row, ['draft', 'changes_requested'], row.state === 'in_review' ? 'This case is already in review.' : 'This case is approved. Reopen it first.');
      if (one('SELECT 1 FROM reviews WHERE case_id=? AND revision=?', id, row.revision)) fail(409, 'nothing_changed', 'Change the brief or evidence before sending it back.', {current:current(row)});
      const missing = missingFromBrief(content(revisionRow(id, row.revision)).brief);
      if (missing.length) fail(400, 'brief_incomplete', 'Finish the brief before sending it for review.', {missing});
      const submissionId = randomId('sub-');
      run("INSERT INTO submissions VALUES(?,?,?,?,?,'in_review')", submissionId, id, row.revision, stamp, me.id);
      changeCase(me, row, 'case.submitted', {summary:`Sent revision ${row.revision} for review`, set:{state:'in_review', submission_id:submissionId}, submissionId});
      return {case:caseView(me, id)};
    }, 'submit a case'),
    withdraw:(token, id, sent, body) => caseAct(token, ['analyst'], id, (me, row) => {
      fields(body, []); matches(row, sent); inState(row, ['in_review'], 'This case is not in review.');
      run("UPDATE submissions SET status='withdrawn' WHERE id=?", row.submission_id);
      changeCase(me, row, 'case.withdrawn', {summary:`Withdrew revision ${row.revision}`, set:{state:'draft', submission_id:null}, submissionId:row.submission_id});
      return {case:caseView(me, id)};
    }, 'withdraw a case'),
    review:(token, id, sent, body) => caseAct(token, ['reviewer'], id, (me, row) => {
      if (worked(id, me.id)) refused(new PilotError(403, 'own_work', 'You worked on this case, so someone else must review it.'), {caseId:id, revision:row.revision, summary:'Tried to review their own work'});
      fields(body, ['submissionId', 'decision', 'feedback', 'sourcesConsidered']);
      if (typeof body.submissionId !== 'string') invalid('submissionId', 'Name the submission you reviewed.');
      if (!['approve', 'request_changes'].includes(body.decision)) invalid('decision', 'Approve the revision or request changes.');
      const approve = body.decision === 'approve';
      if (!approve && typeof body.feedback === 'string' && !body.feedback.trim()) invalid('feedback', 'Say what needs to change.');
      const feedback = text(body.feedback, 'feedback', 2000, {blank:approve, label:'The feedback'});
      if (body.sourcesConsidered !== true) invalid('sourcesConsidered', 'Confirm that you checked the sources.');
      matches(row, sent); inState(row, ['in_review'], 'This case is not in review.');
      if (body.submissionId !== row.submission_id) fail(409, 'version_conflict', 'The case changed after you opened it. Nothing was saved.', {current:current(row)});
      const submitted = one('SELECT * FROM submissions WHERE id=?', row.submission_id);
      const next = {case_id:id, number:one('SELECT count(*) AS n FROM reviews WHERE case_id=?', id).n + 1, submission_id:submitted.id, revision:submitted.revision,
        sha256:revisionRow(id, submitted.revision).sha256, decision:body.decision, at:stamp, person_id:me.id};
      const {nonce, ciphertext, tag} = vault.encrypt(reviewLabel(next), feedback), state = approve ? 'approved' : 'changes_requested';
      run('INSERT INTO reviews VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, next.number, next.submission_id, next.revision, next.sha256, next.decision, next.at, me.id, nonce, ciphertext, tag);
      run('UPDATE submissions SET status=? WHERE id=?', state, submitted.id);
      changeCase(me, row, `review.${state}`, {summary:approve ? `Approved revision ${next.revision}` : `Requested changes to revision ${next.revision}`,
        set:approve ? {state, approved_revision:next.revision} : {state, submission_id:null}, submissionId:submitted.id});
      return {case:caseView(me, id)};
    }, 'review'),
    reopen:(token, id, sent, body) => caseAct(token, TEAM, id, (me, row) => {
      fields(body, ['reason']);
      const reason = text(body.reason, 'reason', 1000, {label:'The reason'});
      matches(row, sent); inState(row, ['approved'], 'Only an approved case can be reopened.');
      const seq = changeCase(me, row, 'case.reopened', {summary:`Reopened the case after revision ${row.revision}`, set:{state:'draft', submission_id:null}});
      const {nonce, ciphertext, tag} = vault.encrypt(['reason', seq], reason);
      run('INSERT INTO reasons VALUES(?,?,?,?)', seq, nonce, ciphertext, tag);
      return {case:caseView(me, id)};
    }, 'reopen a case'),
    revisions:(token, id) => caseAct(token, TEAM, id, () => ({revisions:all('SELECT * FROM revisions WHERE case_id=? ORDER BY revision DESC', id).map(row =>
      ({revision:row.revision, at:iso(row.at), by:who(row.person_id), change:row.change, reviewStatus:reviewStatus(id, row.revision), contentSha256:row.sha256}))}), 'read revisions'),
    revision:(token, id, number) => caseAct(token, TEAM, id, () => {
      const row = /^\d{1,9}$/.test(number) && revisionRow(id, Number(number)) || fail(404, 'revision_not_found', 'This case has no such revision.');
      return {revision:{revision:row.revision, at:iso(row.at), by:who(row.person_id), change:row.change, reviewStatus:reviewStatus(id, row.revision), contentSha256:row.sha256, ...content(row)}};
    }, 'read a revision'),
    caseActivity:(token, id, query) => caseAct(token, ROLES, id, me => events(query, me.role === 'admin' ? eventView : withReason, `case_id=? AND action IN (${[...CASE_EVENTS, ...SIDE_EVENTS].map(name => `'${name}'`).join()})`, id), 'read activity'),
    exportRevision:(token, id, query) => caseAct(token, TEAM, id, (me, row) => {
      fields(query, ['revision', 'format'], ['working']);
      if (!['json', 'markdown'].includes(query.format)) invalid('format', 'The format must be json or markdown.');
      if (query.working !== undefined && query.working !== 'true') invalid('working', 'working can only be true.');
      const number = whole(query.revision, 'revision'), saved = revisionRow(id, number) ?? fail(404, 'revision_not_found', 'This case has no such revision.');
      const status = reviewStatus(id, number), approved = status === 'approved', decisions = reviews(id).filter(item => item.revision === number), approval = approved && decisions.at(-1);
      if (!approved && !query.working) fail(409, 'not_approved', `Revision ${number} is not approved. You can download it as a working copy.`, {reviewStatus:status, current:current(row)});
      const {brief, evidence} = content(saved);
      if (contentSha256({brief, evidence}) !== saved.sha256 || approval && one('SELECT sha256 FROM reviews WHERE submission_id=?', approval.submissionId).sha256 !== saved.sha256)
        throw Error('A stored revision does not match its fingerprint.');
      log('case.exported', {by:me.id, caseId:id, revision:number, submissionId:approval ? approval.submissionId : null,
        summary:`Downloaded revision ${number} as ${query.format === 'json' ? 'JSON' : 'Markdown'}${approved ? '' : ', a working copy'}`});
      return {format:'ruthless-pilot-export', formatVersion:1, contract:CONTRACT, status:approved ? 'approved' : 'working_copy',
        label:approved ? `APPROVED: revision ${number}` : `WORKING COPY, NOT APPROVED: revision ${number}`, case:{id, title:brief.title, training:!!row.training}, revision:number,
        reviewStatus:status, contentSha256:saved.sha256, approval:approval ? {reviewId:approval.id, submissionId:approval.submissionId, by:approval.by, at:approval.at} : null,
        caseAtExport:{state:row.state, newestRevision:row.revision}, exportedAt:iso(stamp), exportedBy:{id:me.id, name:me.name}, brief, evidence, ...withChecks(id, evidence), reviews:decisions};
    }, 'download a revision'),
    mayReadRay:token => act(token, ['analyst'], () => {}, 'read the Ray feed'),

    // ---- People and access
    allActivity:(token, query) => act(token, ['admin'], () => events(query, eventView, '1=1'), 'read all activity'),
    listPeople:token => act(token, ['admin'], () => ({people:all('SELECT * FROM people ORDER BY username').map(personView)}), 'list accounts'),
    async createPerson(token, body) {
      const id = randomId('person-'), check = () => { byAgency(); fields(body, ['username', 'name', 'role']); role(body.role); personName(body.name); };
      act(token, ['admin'], check, 'create an account');
      const {password, stored} = await fresh(id);
      return act(token, ['admin'], me => { check(); return {person:personView(addPerson(me.id, body, id, stored)), temporaryPassword:password}; }, 'create an account');
    },
    async changePerson(token, id, body) {
      const check = () => {
        const row = personRow(id);
        fields(body, [], ['name', 'role', 'active']);
        if (!Object.keys(body).length) invalid('body', 'Send a name, role or active.');
        if ('name' in body || 'role' in body) byAgency();
        if ('active' in body && typeof body.active !== 'boolean') invalid('active', 'active must be true or false.');
        return {row, next:{...row, name:'name' in body ? personName(body.name) : row.name, role:'role' in body ? role(body.role) : row.role, active:'active' in body ? Number(body.active) : row.active}};
      };
      act(token, ['admin'], check, 'change an account');
      const {password, stored = null} = body?.active === true && !agency ? await fresh(id) : {};
      return act(token, ['admin'], me => {
        const {row, next} = check(), turnedOn = next.active && !row.active, turnedOff = !next.active && row.active, newRole = next.role !== row.role;
        if (row.role === 'admin' && row.active && (!next.active || next.role !== 'admin') && one("SELECT count(*) AS n FROM people WHERE role='admin' AND active=1").n === 1)
          fail(409, 'last_admin', 'Make someone else an admin first.');
        if (!turnedOn && !turnedOff && !newRole && next.name === row.name) return {person:personView(row)};
        run('UPDATE people SET name=?, role=?, active=?, inactive_reason=? WHERE id=?', next.name, next.role, next.active, next.active ? null : turnedOff ? 'disabled' : row.inactive_reason, id);
        if (turnedOff) run('UPDATE people SET password=NULL WHERE id=?', id);
        if (turnedOn) run('UPDATE people SET password=?, must_change=1 WHERE id=?', stored, id);
        if (turnedOff || newRole) endSessions(id);
        const what = [turnedOn && 'Turned on', turnedOff && 'Turned off', newRole && `Changed the role to ${next.role} for`, next.name !== row.name && 'Renamed'].filter(Boolean).join(' and ');
        log('person.changed', {by:me.id, summary:`${what} ${next.name}`, detail:personDetail(next)});
        if (newRole && next.role === 'admin') dropCases(me, next);
        return {person:personView(personRow(id)), ...(turnedOn && password ? {temporaryPassword:password} : {})};
      }, 'change an account');
    },
    async resetPassword(token, id, body) {
      act(token, ['admin'], () => { byAgency(); personRow(id); fields(body, []); }, 'reset a password');
      const {password, stored} = await fresh(id);
      return act(token, ['admin'], me => {
        const row = personRow(id);
        run('UPDATE people SET password=?, must_change=1 WHERE id=?', stored, id);
        clearAttempts(row.username); endSessions(id);
        log('password.reset', {by:me.id, summary:`Reset the password of ${row.name}`});
        return {person:personView(personRow(id)), temporaryPassword:password};
      }, 'reset a password');
    },
    addMember:(token, id, personId, body) => caseAct(token, ['admin'], id, (me, row) => {
      const person = personRow(personId);
      fields(body, []);
      if (!TEAM.includes(person.role)) invalid('personId', 'Only analysts and reviewers can have case access.');
      if (run('INSERT INTO members VALUES(?,?,1) ON CONFLICT(case_id, person_id) DO UPDATE SET active=1 WHERE active=0', id, personId).changes)
        changeCase(me, row, 'member.added', {summary:`Gave ${person.name} access`, detail:{person:personId}});
      return {version:version(one('SELECT * FROM cases WHERE id=?', id)), members:members(id)};
    }, 'change case access'),
    removeMember:(token, id, personId, body) => caseAct(token, ['admin'], id, (me, row) => {
      const person = personRow(personId);
      fields(body, []); removeMember(me, row, person);
      return {version:version(one('SELECT * FROM cases WHERE id=?', id)), members:members(id)};
    }, 'change case access'),
  });
}
