/**
 * RUTHLESS × Ray — Agency Pilot Console UI (contract: pilot-1).
 * Standalone module served at /pilot/ from ruthless/dist/pilot/pilot-app.mjs.
 * Zero inline scripts/styles, zero browser storage, zero innerHTML.
 */
import {
  BRIEF_FIELD_LABELS,
  CONFIDENCE_OPTIONS,
  FILE_LIMIT_TEXT,
  MAX_EVIDENCE_BATCH,
  MAX_FINDINGS,
  MAX_PASSWORD_LEN,
  MIN_PASSWORD_LEN,
  ORIGIN_BASIS_OPTIONS,
  RELATION_OPTIONS,
  SOURCE_FIELD_LABELS,
  actionLabel,
  briefsEqual,
  buildRayUrl,
  clear,
  computeOriginGroups,
  createDraftStore,
  deepClone,
  evidenceRoleLabel,
  evidenceUpload,
  formatIst,
  h,
  hasAction,
  isAccessOnlyConflict,
  isOfficialEvidence,
  isSharedOrigin,
  latestLiveCheck,
  normalizeBrief,
  pilotRequest as sendPilotRequest,
  readEvidenceFile,
  reviewStatusLabel,
  roleLabel,
  safeHttpUrl,
  sharedOriginCount,
  shortHash,
  signInProblem,
  stateClass,
  stateLabel,
  triggerBlobDownload,
} from './pilot-core.mjs';

const root = document.getElementById('pilot-root');
const liveEl = document.getElementById('pilot-live');
const alertEl = document.getElementById('pilot-alert');
const modalHost = document.getElementById('pilot-modal-host');

const drafts = createDraftStore();
let activeQueueRefresh = null;

const SIGN_OUT_WAIT_MS = 10000;
const SESSION_CHECK_MS = 60000; // Also notices a session ended elsewhere, such as by an admin or in another tab.
const SESSION_CHECK_WAIT_MS = 5000;
const AFTER_ACTIVITY_MS = 250;
const AGENCY_SIGN_IN = '/api/pilot/sign-in';

// A refused agency sign-in comes back with a short code. Take it out of the address, so a reload does not repeat it.
let signInFailure = new URLSearchParams(window.location.search).get('sign-in');
if (signInFailure !== null) window.history.replaceState(null, '', window.location.pathname);

const app = {
  mode: 'boot', // boot | unavailable | not_offered | sign_in | must_change_password | app
  nightOps: false,
  signIn: 'password', // or 'agency', when the agency signs people in on its own page
  awaitingAgency: false, // sign-in is open in another tab, and this one kept unsaved text
  session: null, // { person, mustChangePassword, idleExpiresAt, expiresAt }
  sessionEpoch: 0,
  viewEpoch: 0,
  casesEpoch: 0,
  revEpoch: 0,
  inspectRevEpoch: 0,
  caseActivityEpoch: 0,
  peopleEpoch: 0,
  sysActEpoch: 0,
  pendingSignOut: null,
  notice: null, // { kind: 'ok'|'warn'|'error'|'info', title, message, caseId, action }
  laterNotices: [], // Results that arrived after the user moved on. Shown on the case queue.
  screen: 'cases', // cases | case | people | activity
  caseTab: 'brief', // brief | evidence | history | export
  // Queue state
  cases: [],
  casesLoading: false,
  casesError: null,
  queueFilters: { search: '', state: '', assignment: '', kind: '' },
  // Open case state
  openCaseId: null,
  openCase: null,
  openCaseLoading: false,
  openCaseError: null,
  draftBrief: null,
  briefDirty: false,
  briefFieldErrors: {},
  conflict: null, // { message, current, accessOnly, source }
  outdatedDraft: null, // saved draft entry whose version !== openCase.version
  restoredFromSession: false,
  // Review draft state
  reviewDraft: { decision: '', feedback: '', sourcesConsidered: false },
  reviewError: null,
  // Reopen draft state
  reopenReason: '',
  reopenError: null,
  // Action errors & status
  actionBusy: false,
  actionError: null, // { target, message, detail }
  // Revisions & activity
  revisions: [],
  revisionsLoadedFor: null,
  revisionsError: null,
  inspectedRevision: null,
  caseActivity: [],
  caseActivityNextBefore: null,
  caseActivityLoadedFor: null,
  caseActivityError: null,
  // Export state
  exportState: {
    revision: '',
    format: 'json',
    error: null,
    notApproved: null, // { revision, format, reviewStatus, message }
    lastDownload: null,
  },
  // Ray feed & evidence intake feedback
  rayPort: null,
  lastIntake: null, // { added, alreadyHeld, missing, method }
  offendingRecordIds: new Set(),
  // Admin state
  people: [],
  peopleLoading: false,
  peopleError: null,
  tempPasswordOnce: null, // { name, username, password }
  systemActivity: [],
  systemActivityNextBefore: null,
  systemActivityLoading: false,
  systemActivityError: null,
};

function announce(text, { urgent = false } = {}) {
  const target = urgent ? alertEl : liveEl;
  if (!target) return;
  target.textContent = '';
  const epoch = app.sessionEpoch;
  setTimeout(() => { if (app.sessionEpoch === epoch) target.textContent = text; }, 20);
}

function setNightOps(on) {
  app.nightOps = Boolean(on);
  if (app.nightOps) document.documentElement.setAttribute('data-night', '1');
  else document.documentElement.removeAttribute('data-night');
}

function setNotice(kind, title, message, { caseId = null, action = null } = {}) {
  app.notice = message || title ? { kind, title, message, caseId, action } : null;
  if (message || title) {
    announce(`${title ? title + ': ' : ''}${message || ''}`, { urgent: kind === 'error' || kind === 'warn' });
  }
}

/** Update only the message at the top, so text being typed and keyboard focus stay as they are. */
function refreshNotice() {
  const old = document.getElementById('pilot-notice');
  const next = renderNoticeBanner();
  if (old) {
    const hadFocus = old.contains(document.activeElement);
    if (next) old.replaceWith(next);
    else old.remove();
    if (hadFocus) (next?.querySelector('button') || document.getElementById('pilot-main'))?.focus();
    return;
  }
  if (!next) return;
  const mainEl = document.getElementById('pilot-main');
  const brand = mainEl?.querySelector('.pilot-auth-brand');
  if (brand) brand.after(next);
  else mainEl?.prepend(next);
}

/** Report something that finished after the user moved on. It waits for the queue, never showing over another case. */
function tellOnQueue(kind, title, message, { caseId = null } = {}) {
  app.laterNotices.push({ kind, title, message, caseId });
  if (app.mode !== 'app' || app.screen !== 'cases') return;
  showLaterNotices();
  refreshNotice();
  if (typeof activeQueueRefresh === 'function') activeQueueRefresh();
}

function showLaterNotices() {
  const keep = app.notice && (app.notice.kind === 'error' || app.notice.kind === 'warn') ? [app.notice] : [];
  const waiting = [...keep, ...app.laterNotices];
  app.laterNotices = [];
  if (waiting.length === 1) {
    const [only] = waiting;
    setNotice(only.kind, only.title, only.message, { caseId: only.caseId });
    return;
  }
  const kind = ['error', 'warn'].find(k => waiting.some(n => n.kind === k)) || 'ok';
  setNotice(kind, 'While you were elsewhere', waiting.map(n => `${n.title}. ${n.message}`).join(' '));
}

/** A failed change to a case that is no longer open would otherwise go unnoticed. */
function tellLateFailure(ctx, res, what) {
  if (res.ok) return;
  const title = app.cases.find(c => c.id === ctx.caseId)?.title || ctx.caseId;
  const unsure = !res.status || res.status >= 500 || res.error?.error === 'invalid_response';
  tellOnQueue('error', unsure ? `${what}: not confirmed` : `${what}: refused`, `${title}: ${res.error?.message || 'The server did not accept it.'}`, { caseId: ctx.caseId });
}

function captureRequestContext(caseId = null) {
  return {
    sessionEpoch: app.sessionEpoch,
    personId: app.session?.person?.id || null,
    viewEpoch: app.viewEpoch,
    caseId: caseId ?? app.openCaseId ?? app.openCase?.id ?? null,
  };
}

function isSameSession(ctx) {
  return (
    app.mode === 'app' &&
    app.sessionEpoch === ctx.sessionEpoch &&
    Boolean(ctx.personId) &&
    app.session?.person?.id === ctx.personId
  );
}

function isSameSessionAnyMode(ctx) {
  return (
    app.sessionEpoch === ctx.sessionEpoch &&
    Boolean(ctx.personId) &&
    app.session?.person?.id === ctx.personId
  );
}

function isSameCase(ctx) {
  return (
    isSameSession(ctx) &&
    app.screen === 'case' &&
    app.viewEpoch === ctx.viewEpoch &&
    Boolean(ctx.caseId) &&
    app.openCaseId === ctx.caseId
  );
}

function advanceSession() {
  void stopSessionWatch();
  watch.paused = false;
  coverScreen(false);
  if (liveEl) liveEl.textContent = '';
  if (alertEl) alertEl.textContent = '';
  app.sessionEpoch += 1;
  app.viewEpoch += 1;
  app.casesEpoch += 1;
  app.revEpoch += 1;
  app.inspectRevEpoch += 1;
  app.caseActivityEpoch += 1;
  app.peopleEpoch += 1;
  app.sysActEpoch += 1;
  return app.sessionEpoch;
}

function clearCaseMemory({ bumpView = true } = {}) {
  if (bumpView) app.viewEpoch += 1;
  app.revEpoch += 1;
  app.inspectRevEpoch += 1;
  app.caseActivityEpoch += 1;
  app.openCaseId = null;
  app.openCase = null;
  app.openCaseLoading = false;
  app.openCaseError = null;
  app.draftBrief = null;
  app.briefDirty = false;
  app.briefFieldErrors = {};
  app.conflict = null;
  app.outdatedDraft = null;
  app.restoredFromSession = false;
  app.reviewDraft = { decision: '', feedback: '', sourcesConsidered: false };
  app.reviewError = null;
  app.reopenReason = '';
  app.reopenError = null;
  app.actionBusy = false;
  app.actionError = null;
  app.revisions = [];
  app.revisionsLoadedFor = null;
  app.revisionsError = null;
  app.inspectedRevision = null;
  app.caseActivity = [];
  app.caseActivityNextBefore = null;
  app.caseActivityLoadedFor = null;
  app.caseActivityError = null;
  app.lastIntake = null;
  app.offendingRecordIds = new Set();
  app.exportState = { revision: '', format: 'json', error: null, notApproved: null, lastDownload: null };
}

function clearAllSessionData() {
  app.notice = null;
  app.cases = [];
  app.casesLoading = false;
  app.casesError = null;
  app.queueFilters = { search: '', state: '', assignment: '', kind: '' };
  app.people = [];
  app.peopleLoading = false;
  app.peopleError = null;
  app.tempPasswordOnce = null;
  app.systemActivity = [];
  app.systemActivityNextBefore = null;
  app.systemActivityLoading = false;
  app.systemActivityError = null;
  app.rayPort = null;
  app.laterNotices = [];
  clearCaseMemory();
}

/**
 * Capture any unsaved brief/review text strictly in memory keyed by person.id + case.id + version
 * before clearing case content from the screen on a 401.
 */
function stashUnsavedText() {
  const personId = app.session?.person?.id;
  const caseId = app.openCase?.id;
  if (!personId || !caseId) return false;
  let savedAny = false;
  if (app.briefDirty && app.draftBrief && hasAction(app.openCase, 'save_brief')) {
    drafts.save(personId, caseId, 'brief', app.openCase.version, app.draftBrief);
    savedAny = true;
  }
  if ((app.reviewDraft.feedback || '').trim() && hasAction(app.openCase, 'review')) {
    drafts.save(personId, caseId, 'review', app.openCase.version, {
      decision: app.reviewDraft.decision,
      feedback: app.reviewDraft.feedback,
    });
    savedAny = true;
  }
  return savedAny;
}

const signInFocus = () => app.signIn === 'agency' ? 'pilot-agency-sign-in' : 'pilot-username';

function closeActiveDialogs() {
  for (const dlg of modalHost.querySelectorAll('dialog[open]')) {
    try { dlg.close(); } catch { /* ignore */ }
  }
  clear(modalHost);
}

/** Take everything protected off the screen and out of memory. Only this person's unsaved text stays, in memory. */
function endSessionHere(title, message, { keepText = true } = {}) {
  const saved = keepText && stashUnsavedText();
  advanceSession();
  closeActiveDialogs();
  app.session = null;
  clearAllSessionData();
  app.mode = 'sign_in';
  setNotice('warn', title, message + (saved ? ' Your unsaved text is held in memory for this account only until you sign back in.' : ''));
  render({ focusId: signInFocus() });
}

/* ==========================================================================
   Session watch. The server decides when a session ends. The page asks without
   extending it: at the idle deadline, after activity, every minute, and whenever
   the tab comes back.
   ========================================================================== */
const watch = { timer: null, due: 0, running: null, again: false, paused: false, focused: null };

/** Every request goes through here, because using the server moves the idle deadline. */
async function pilotRequest(path, options) {
  const res = await sendPilotRequest(path, options);
  if (res.ok && path !== '/api/pilot/session') scheduleSessionCheck(AFTER_ACTIVITY_MS);
  return res;
}

function sessionDeadline(session) {
  const deadline = Math.min(Date.parse(session.idleExpiresAt), Date.parse(session.expiresAt));
  // A missing or malformed deadline cannot authorize showing a case.
  return Number.isFinite(deadline) ? deadline : 0;
}

function scheduleSessionCheck(delay) {
  if (!app.session || watch.paused) return;
  const due = Date.now() + delay;
  if (watch.timer !== null && watch.due <= due) return;
  clearTimeout(watch.timer);
  watch.due = due;
  watch.timer = setTimeout(() => {
    watch.timer = null;
    void checkSession();
  }, delay);
}

function startSessionWatch() {
  if (!app.session) return false;
  const left = sessionDeadline(app.session) - Date.now();
  if (left <= 0) {
    endSessionHere('Session ended', 'Your session has ended. Sign in again.');
    return false;
  }
  watch.paused = false;
  clearTimeout(watch.timer);
  watch.timer = null;
  scheduleSessionCheck(Math.min(left, SESSION_CHECK_MS));
  return true;
}

/**
 * Cancel the check and wait until it is gone. A "signed out" reply also clears the browser's cookie,
 * so an old one must never arrive after a newer session has started.
 */
async function stopSessionWatch() {
  clearTimeout(watch.timer);
  watch.timer = null;
  watch.again = false;
  const running = watch.running;
  if (!running) return;
  running.abort.abort();
  await running.done;
}

/** Hide the page while the server is asked whether a session past its deadline is still alive. */
function coverScreen(on) {
  const rootEl = document.documentElement;
  if (on === rootEl.hasAttribute('data-pilot-checking')) return;
  if (on) {
    watch.focused = document.activeElement;
    rootEl.setAttribute('data-pilot-checking', '');
  } else {
    rootEl.removeAttribute('data-pilot-checking');
    if (watch.focused?.isConnected && document.activeElement === document.body) watch.focused.focus();
    watch.focused = null;
  }
}

function checkSession() {
  if (!app.session || watch.paused) return Promise.resolve();
  // Keep the deadline armed even when a poll is still awaiting its response.
  clearTimeout(watch.timer);
  watch.timer = null;
  const left = sessionDeadline(app.session) - Date.now();
  if (left <= 0) coverScreen(true);
  else scheduleSessionCheck(left);
  if (watch.running) {
    watch.again = true;
    return watch.running.done;
  }
  const running = { abort: new AbortController(), startedBeforeDeadline: left > 0 };
  running.done = askAboutSession(running);
  watch.running = running;
  return running.done;
}

async function askAboutSession(running) {
  const { session, sessionEpoch } = app;
  const res = await sendPilotRequest('/api/pilot/session', { signal: running.abort.signal, timeoutMs: SESSION_CHECK_WAIT_MS });
  watch.running = null;
  const again = watch.again;
  watch.again = false;
  // Signed out, signed in again or changed the password meanwhile: this answer is about an older session.
  if (running.abort.signal.aborted || app.session !== session || app.sessionEpoch !== sessionEpoch) {
    return;
  }
  if (res.ok && res.data?.signedIn === true && res.data.person?.id === session.person.id) {
    // A reply sampled before expiry may arrive after it. Keep the case covered
    // while a new request checks whether another tab extended the session.
    if (running.startedBeforeDeadline && Date.now() >= sessionDeadline(session)) return checkSession();
    session.idleExpiresAt = res.data.idleExpiresAt;
    session.expiresAt = res.data.expiresAt;
    if (!startSessionWatch()) return;
    const shown = document.getElementById('pilot-idle-expiry');
    if (shown) shown.textContent = idleExpiryText();
  } else if (res.ok && res.data?.signedIn === true) {
    drafts.clearForOtherPerson(res.data.person?.id);
    endSessionHere('Signed in elsewhere', 'Another account signed in from this browser, so this session ended.', { keepText: false });
  } else if (res.ok && res.data?.signedIn === false) {
    endSessionHere('Session ended', 'Your session has ended. Sign in again.');
  } else if (Date.now() >= sessionDeadline(session)) {
    // No answer, and the last one said the session would be over by now.
    endSessionHere('Session could not be confirmed', 'The idle time ran out and the pilot server did not confirm your session. Sign in again.');
  } else {
    if (!startSessionWatch()) return;
  }
  coverScreen(false);
  if (again) scheduleSessionCheck(AFTER_ACTIVITY_MS);
}

function idleExpiryText() {
  return app.session?.idleExpiresAt ? formatIst(app.session.idleExpiresAt, { timeOnly: true }) : 'Unavailable';
}

/** Browsers pause timers in hidden tabs and while the computer sleeps, so ask again on return. */
function onReturn() {
  if (document.visibilityState !== 'visible') hideTemporaryPassword();
  else if (app.mode === 'sign_in' && app.awaitingAgency) void resumeAfterAgency();
  else void checkSession();
}
document.addEventListener('visibilitychange', onReturn);
window.addEventListener('focus', onReturn);
// A tab restored from the back/forward cache must reauthenticate before showing case content.
window.addEventListener('pagehide', event => {
  if (!event.persisted || !app.session) return;
  stashUnsavedText();
  advanceSession();
  closeActiveDialogs();
  app.session = null;
  clearAllSessionData();
  app.mode = 'boot';
  render();
});
window.addEventListener('pageshow', event => {
  if (event.persisted && app.mode === 'boot') void bootstrap();
  else onReturn();
});

/**
 * Central handler for session/permission failures returned by any endpoint.
 * Returns true if the error transitioned app state (or was from a stale session/case)
 * and caller should stop.
 */
function handleCommonErrors(res, ctx = null) {
  const code = res.error?.error;
  if (res.status === 401 || code === 'signed_out' || code === 'session_ended') {
    if (ctx && !isSameSessionAnyMode(ctx)) {
      return true;
    }
    endSessionHere(code === 'session_ended' ? 'Session ended' : 'Sign-in required', res.error?.message || 'Please sign in again.');
    return true;
  }
  if (res.status === 403 && code === 'password_change_required') {
    if (ctx && !isSameSessionAnyMode(ctx)) {
      return true;
    }
    stashUnsavedText();
    advanceSession();
    closeActiveDialogs();
    if (app.session) app.session.mustChangePassword = true;
    app.mode = 'must_change_password';
    if (!startSessionWatch()) return true;
    setNotice('warn', 'Password change required', res.error?.message || 'Change your temporary password before continuing.');
    render({ focusId: 'pilot-cur-pw' });
    return true;
  }
  if (res.status === 403 && code === 'access_removed') {
    if (ctx && !isSameCase(ctx)) {
      return true;
    }
    const personId = app.session?.person?.id;
    const caseId = app.openCase?.id;
    if (personId && caseId) {
      drafts.remove(personId, caseId, 'brief');
      drafts.remove(personId, caseId, 'review');
    }
    closeActiveDialogs();
    clearCaseMemory();
    app.screen = 'cases';
    setNotice('error', 'Access removed', res.error?.message || 'You no longer have access to this case.');
    render();
    return true;
  }
  return false;
}

function showDialog({ title, body, labelledBy = 'pilot-dlg-title', opener = null, onClose = null }) {
  closeActiveDialogs();
  const returnFocusTo = opener || document.activeElement;
  const dlg = h('dialog', { className: 'pilot-dialog', 'aria-labelledby': labelledBy },
    h('div', { className: 'pilot-dialog-head' },
      h('h2', { id: labelledBy }, title),
      h('button', {
        type: 'button',
        'aria-label': `Close ${title}`,
        onClick: () => dlg.close(),
      }, 'Close')
    ),
    h('div', { className: 'pilot-dialog-body' }, body)
  );
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (typeof onClose === 'function') onClose();
    if (returnFocusTo && returnFocusTo.isConnected && typeof returnFocusTo.focus === 'function') {
      returnFocusTo.focus();
    }
  });
  modalHost.appendChild(dlg);
  dlg.showModal();
  const firstInput = dlg.querySelector('input, select, textarea, button:not([aria-label^="Close"])');
  if (firstInput) firstInput.focus();
  return dlg;
}

/* ==========================================================================
   Session Bootstrap & Auth Actions
   ========================================================================== */
/** Agency sign-in opens the agency's own page. With unsaved text here, it opens in a new tab so the text survives. */
async function startAgencySignIn(button) {
  if (!drafts.isEmpty()) {
    app.awaitingAgency = true;
    window.open(AGENCY_SIGN_IN, '_blank', 'noopener');
    return;
  }
  button.disabled = true;
  // Leaving now could cut off a sign-out that is still on its way.
  if (app.pendingSignOut) await app.pendingSignOut;
  window.location.assign(AGENCY_SIGN_IN);
}

/** Back from the tab where the person signed in. Their unsaved text is still here if it is the same person. */
async function resumeAfterAgency() {
  const epoch = app.sessionEpoch;
  const res = await pilotRequest('/api/pilot/session');
  if (app.sessionEpoch !== epoch || app.mode !== 'sign_in' || !app.awaitingAgency || !res.ok || !res.data?.signedIn) return;
  app.notice = null;
  applySignedInSession(res.data);
  if (!app.session) return;
  announce(`Signed in as ${app.session.person.name} (${roleLabel(app.session.person.role)}).`);
  await loadCases();
  if (app.session) render({ focusId: 'pilot-main' });
}

async function bootstrap() {
  const bootEpoch = app.sessionEpoch;
  app.mode = 'boot';
  render();
  const res = await pilotRequest('/api/pilot/session');
  if (app.sessionEpoch !== bootEpoch) return;
  if (!res.ok) {
    if (res.status === 404) {
      app.mode = 'not_offered';
      render();
      return;
    }
    app.mode = 'unavailable';
    setNotice('error', 'Pilot server unavailable', res.error?.message || 'The pilot server is not responding.');
    render();
    return;
  }
  app.signIn = res.data?.signIn === 'agency' ? 'agency' : 'password';
  if (!res.data?.signedIn) {
    app.session = null;
    app.mode = 'sign_in';
    if (signInFailure) setNotice('error', 'Not signed in', signInProblem(signInFailure));
    signInFailure = null;
    render({ focusId: signInFocus() });
    return;
  }
  signInFailure = null;
  applySignedInSession(res.data);
  if (!app.session) return;
  if (!app.session.mustChangePassword) {
    await loadCases();
  }
  render();
}

function applySignedInSession(data) {
  advanceSession();
  app.awaitingAgency = false;
  const person = data.person;
  // Drop unsaved text belonging to any other person immediately.
  drafts.clearForOtherPerson(person.id);
  app.session = {
    person,
    mustChangePassword: Boolean(data.mustChangePassword),
    idleExpiresAt: data.idleExpiresAt || null,
    expiresAt: data.expiresAt || null,
  };
  if (!startSessionWatch()) return;
  if (app.session.mustChangePassword) {
    app.mode = 'must_change_password';
    return;
  }
  app.mode = 'app';
  app.screen = 'cases';
  const pending = drafts.listForPerson(person.id);
  if (pending.length) {
    const ids = [...new Set(pending.map(p => p.caseId))].join(', ');
    setNotice('info', 'Unsaved text available', `Unsaved text from your previous session is waiting in memory for: ${ids}. Open the case to review it.`);
  }
}

async function handleSignIn(username, password, formErrorEl, submitBtn) {
  submitBtn.disabled = true;
  formErrorEl.textContent = '';
  const signInEpoch = app.sessionEpoch;
  if (app.pendingSignOut) {
    await app.pendingSignOut;
    app.pendingSignOut = null;
    if (app.sessionEpoch !== signInEpoch) return;
  }
  await stopSessionWatch();
  if (app.sessionEpoch !== signInEpoch) return;
  const res = await pilotRequest('/api/pilot/session', {
    method: 'POST',
    body: { username: username.trim(), password },
  });
  submitBtn.disabled = false;
  if (app.sessionEpoch !== signInEpoch) return;
  if (!res.ok) {
    if (res.error?.error === 'too_many_attempts') {
      const secs = Number(res.error?.retryAfterSeconds || 0);
      const wait = secs >= 60 ? `${Math.ceil(secs / 60)} min` : `${secs} s`;
      formErrorEl.textContent = `${res.error.message || 'Too many attempts.'}${secs ? ` Try again in about ${wait}.` : ''}`;
    } else {
      formErrorEl.textContent = res.error?.message || 'Sign-in failed.';
    }
    announce(formErrorEl.textContent, { urgent: true });
    return;
  }
  app.notice = null;
  applySignedInSession(res.data);
  if (!app.session) return;
  if (!app.session.mustChangePassword) {
    announce(`Signed in as ${app.session.person.name} (${roleLabel(app.session.person.role)}).`);
    await loadCases();
  } else {
    announce('Signed in. You must change your temporary password before continuing.');
  }
  if (app.session) render({ focusId: app.session.mustChangePassword ? 'pilot-cur-pw' : 'pilot-main' });
}

async function handleChangePassword(currentPassword, newPassword, confirmPassword, errorEl, submitBtn) {
  errorEl.textContent = '';
  if (newPassword.length < MIN_PASSWORD_LEN || newPassword.length > MAX_PASSWORD_LEN) {
    errorEl.textContent = `New password must be ${MIN_PASSWORD_LEN} to ${MAX_PASSWORD_LEN} characters.`;
    return;
  }
  if (newPassword !== confirmPassword) {
    errorEl.textContent = 'New password confirmation does not match.';
    return;
  }
  const ctx = captureRequestContext();
  submitBtn.disabled = true;
  watch.paused = true;
  await stopSessionWatch();
  if (!isSameSessionAnyMode(ctx)) return;
  const res = await pilotRequest('/api/pilot/password', {
    method: 'POST',
    body: { currentPassword, newPassword },
  });
  submitBtn.disabled = false;
  if (!isSameSessionAnyMode(ctx)) return;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    if (!startSessionWatch()) return;
    errorEl.textContent = res.error?.message || 'Could not change password.';
    announce(errorEl.textContent, { urgent: true });
    return;
  }
  const wasForced = app.session?.mustChangePassword;
  app.session = {
    person: res.data.person,
    mustChangePassword: false,
    idleExpiresAt: res.data.idleExpiresAt || null,
    expiresAt: res.data.expiresAt || null,
  };
  if (!startSessionWatch()) return;
  app.mode = 'app';
  closeActiveDialogs();
  setNotice('ok', 'Password updated', 'Your password was changed and other sessions were signed out.');
  if (wasForced) {
    app.screen = 'cases';
    await loadCases();
  }
  render();
}

async function handleSignOut() {
  // Invalidate epochs and wipe all in-memory data immediately so held replies cannot restore anything.
  advanceSession();
  drafts.clearAll();
  closeActiveDialogs();
  app.session = null;
  clearAllSessionData();
  app.mode = 'sign_in';
  app.awaitingAgency = false;
  setNotice('info', 'Signing out', 'Case content and unsaved text were cleared from this tab. Waiting for the server to end your session.');
  render({ focusId: signInFocus() });
  await endServerSession();
}

/** Only the server can end the session, so say "Signed out" only after it has confirmed. */
function endServerSession() {
  const epoch = app.sessionEpoch;
  const req = (async () => {
    const res = await pilotRequest('/api/pilot/session', { method: 'DELETE', body: {}, timeoutMs: SIGN_OUT_WAIT_MS });
    if (app.pendingSignOut === req) app.pendingSignOut = null;
    if (app.sessionEpoch !== epoch || app.mode !== 'sign_in') return;
    if (res.ok || res.status === 401) {
      setNotice('info', 'Signed out', 'Your session ended and all case content and unsaved text were cleared from this tab.');
    } else {
      setNotice(
        'error',
        'Sign-out not confirmed',
        'Case content was cleared from this tab, but the server did not confirm that your session ended. Reloading this page may open your account again. Try again before you leave this computer.',
        {
          action: {
            label: 'Try signing out again',
            run: () => {
              if (app.pendingSignOut) return;
              setNotice('info', 'Signing out', 'Waiting for the server to end your session.');
              refreshNotice();
              void endServerSession();
            },
          },
        }
      );
    }
    refreshNotice();
  })();
  app.pendingSignOut = req;
  return req;
}

/* ==========================================================================
   Data Loaders
   ========================================================================== */
async function loadCases() {
  const ctx = captureRequestContext();
  const myCasesEpoch = ++app.casesEpoch;
  app.casesLoading = true;
  app.casesError = null;
  render();
  const res = await pilotRequest('/api/pilot/cases');
  if (!isSameSession(ctx) || app.casesEpoch !== myCasesEpoch) {
    if (!res.ok && res.status === 401) handleCommonErrors(res, ctx);
    return;
  }
  app.casesLoading = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.casesError = res.error?.message || 'Could not load cases.';
    render();
    return;
  }
  app.cases = Array.isArray(res.data?.cases) ? res.data.cases : [];
  render();
}

async function openCaseById(caseId, { preserveConflict = false, keepTab = false } = {}) {
  const prevOpen = app.openCase;
  const savedConflict = preserveConflict ? app.conflict : null;
  const savedOutdated = preserveConflict ? app.outdatedDraft : null;
  const savedRestored = preserveConflict ? app.restoredFromSession : false;
  const savedIntake = preserveConflict ? app.lastIntake : null;
  const savedOffending = preserveConflict ? app.offendingRecordIds : new Set();

  app.viewEpoch += 1;
  app.revEpoch += 1;
  app.inspectRevEpoch += 1;
  app.caseActivityEpoch += 1;
  app.screen = 'case';
  app.openCaseId = caseId;
  app.openCaseLoading = true;
  app.openCaseError = null;
  app.actionBusy = false;
  if (!keepTab) app.caseTab = 'brief';
  if (!preserveConflict || prevOpen?.id !== caseId) {
    app.openCase = null;
    app.draftBrief = null;
    app.briefDirty = false;
    app.briefFieldErrors = {};
    app.reviewDraft = { decision: '', feedback: '', sourcesConsidered: false };
    app.reviewError = null;
    app.reopenReason = '';
    app.reopenError = null;
    app.conflict = null;
    app.outdatedDraft = null;
    app.restoredFromSession = false;
    app.actionError = null;
    if (app.notice?.caseId && app.notice.caseId !== caseId) {
      app.notice = null;
    }
    app.lastIntake = null;
    app.offendingRecordIds = new Set();
    app.revisions = [];
    app.revisionsLoadedFor = null;
    app.revisionsError = null;
    app.inspectedRevision = null;
    app.caseActivity = [];
    app.caseActivityNextBefore = null;
    app.caseActivityLoadedFor = null;
    app.caseActivityError = null;
  } else {
    app.conflict = savedConflict;
    app.outdatedDraft = savedOutdated;
    app.restoredFromSession = savedRestored;
    app.lastIntake = savedIntake;
    app.offendingRecordIds = savedOffending;
  }
  const ctx = captureRequestContext(caseId);
  render();

  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(caseId)}`);
  if (!res.ok && (res.status === 401 || res.error?.error === 'signed_out' || res.error?.error === 'session_ended' || res.error?.error === 'password_change_required')) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (res.ok && res.data?.case) {
    syncCaseRowInQueue(res.data.case);
  }
  if (!isSameCase(ctx)) return;

  app.openCaseLoading = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.openCase = null;
    app.openCaseError = res.error?.message || 'Could not open this case.';
    render();
    return;
  }

  const nextCase = res.data.case;
  app.openCase = nextCase;
  if (!preserveConflict) {
    app.draftBrief = nextCase.brief ? normalizeBrief(nextCase.brief) : null;
    app.briefDirty = false;
    app.briefFieldErrors = {};
    app.reviewDraft = { decision: '', feedback: '', sourcesConsidered: false };
    app.reviewError = null;
    app.reopenReason = '';
    app.reopenError = null;
    app.exportState = {
      revision: String(nextCase.approvedRevision || nextCase.revision || ''),
      format: 'json',
      error: null,
      notApproved: null,
      lastDownload: null,
    };
    restoreOrFlagSavedDrafts(nextCase);
  }
  if (app.session?.person?.role === 'admin' && app.people.length === 0) {
    void loadPeople({ quiet: true });
  }
  if (app.caseTab === 'history') {
    await Promise.all([loadRevisions(nextCase.id), loadCaseActivity(nextCase.id)]);
  }
  if (!isSameCase(ctx)) return;
  render({ focusId: !keepTab && document.activeElement === document.body ? 'pilot-main' : null });
}

function restoreOrFlagSavedDrafts(caseObj) {
  const personId = app.session?.person?.id;
  if (!personId || !caseObj?.id) return;

  const savedBrief = drafts.get(personId, caseObj.id, 'brief');
  if (savedBrief) {
    if (savedBrief.version === caseObj.version && hasAction(caseObj, 'save_brief')) {
      app.draftBrief = normalizeBrief(savedBrief.payload);
      app.briefDirty = !briefsEqual(app.draftBrief, caseObj.brief);
      app.restoredFromSession = app.briefDirty;
      drafts.remove(personId, caseObj.id, 'brief');
      if (app.briefDirty) {
        announce('Restored your unsaved brief text.');
      }
    } else {
      app.outdatedDraft = savedBrief;
      announce('Your unsaved draft is outdated because this case changed.', { urgent: true });
    }
  }

  const savedReview = drafts.get(personId, caseObj.id, 'review');
  if (savedReview) {
    if (savedReview.version === caseObj.version && hasAction(caseObj, 'review')) {
      app.reviewDraft = {
        decision: savedReview.payload.decision === 'approve' || savedReview.payload.decision === 'request_changes'
          ? savedReview.payload.decision
          : '',
        feedback: savedReview.payload.feedback || '',
        sourcesConsidered: false,
      };
      drafts.remove(personId, caseObj.id, 'review');
    } else {
      drafts.remove(personId, caseObj.id, 'review');
      if (hasAction(caseObj, 'review')) {
        // Keep the reviewer's words, but never a decision made on an older version.
        app.reviewDraft = { decision: '', feedback: savedReview.payload.feedback || '', sourcesConsidered: false };
        setNotice('warn', 'This case changed', 'Your review note was kept. Check the latest submission and decide again.', { caseId: caseObj.id });
      } else {
        setNotice('warn', 'Review note not used', 'This case changed and is no longer waiting for your review, so your unsent note was cleared.', { caseId: caseObj.id });
      }
    }
  }
}

async function loadRevisions(caseId) {
  const ctx = captureRequestContext(caseId);
  const myRevEpoch = ++app.revEpoch;
  app.revisionsError = null;
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(caseId)}/revisions`);
  if (!res.ok && (res.status === 401 || res.error?.error === 'signed_out' || res.error?.error === 'session_ended' || res.error?.error === 'password_change_required')) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameCase(ctx) || app.revEpoch !== myRevEpoch) return;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.revisionsError = res.error?.message || 'Could not load revisions.';
    render();
    return;
  }
  app.revisions = Array.isArray(res.data?.revisions) ? res.data.revisions : [];
  app.revisionsLoadedFor = caseId;
  render();
}

async function inspectRevision(caseId, revNum) {
  const ctx = captureRequestContext(caseId);
  const myInspectEpoch = ++app.inspectRevEpoch;
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(caseId)}/revisions/${encodeURIComponent(revNum)}`);
  if (!res.ok && (res.status === 401 || res.error?.error === 'signed_out' || res.error?.error === 'session_ended' || res.error?.error === 'password_change_required')) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameCase(ctx) || app.inspectRevEpoch !== myInspectEpoch) return;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.revisionsError = res.error?.message || 'Could not open revision.';
    render();
    return;
  }
  app.inspectedRevision = res.data?.revision || null;
  render();
}

async function loadCaseActivity(caseId, { before = null } = {}) {
  const ctx = captureRequestContext(caseId);
  const myActEpoch = ++app.caseActivityEpoch;
  app.caseActivityError = null;
  const qs = before !== null ? `?before=${encodeURIComponent(before)}&limit=100` : '?limit=100';
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(caseId)}/activity${qs}`);
  if (!res.ok && (res.status === 401 || res.error?.error === 'signed_out' || res.error?.error === 'session_ended' || res.error?.error === 'password_change_required')) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameCase(ctx) || app.caseActivityEpoch !== myActEpoch) return;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.caseActivityError = res.error?.message || 'Could not load activity.';
    render();
    return;
  }
  const events = Array.isArray(res.data?.events) ? res.data.events : [];
  if (before !== null) {
    app.caseActivity = [...app.caseActivity, ...events];
  } else {
    app.caseActivity = events;
  }
  app.caseActivityNextBefore = res.data?.nextBefore ?? null;
  app.caseActivityLoadedFor = caseId;
  render();
}

async function loadPeople({ quiet = false } = {}) {
  const ctx = captureRequestContext();
  const myPeopleEpoch = ++app.peopleEpoch;
  if (!quiet) {
    app.peopleLoading = true;
    app.peopleError = null;
    render();
  }
  const res = await pilotRequest('/api/pilot/people');
  if (!res.ok && (res.status === 401 || res.error?.error === 'signed_out' || res.error?.error === 'session_ended' || res.error?.error === 'password_change_required')) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx) || app.peopleEpoch !== myPeopleEpoch) return;
  app.peopleLoading = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.peopleError = res.error?.message || 'Could not load accounts.';
    if (app.screen === 'people') render();
    return;
  }
  app.people = Array.isArray(res.data?.people) ? res.data.people : [];
  if (app.screen === 'people' || (app.screen === 'case' && app.session?.person?.role === 'admin')) {
    render();
  }
}

async function loadSystemActivity({ before = null } = {}) {
  const ctx = captureRequestContext();
  const mySysActEpoch = ++app.sysActEpoch;
  app.systemActivityLoading = true;
  app.systemActivityError = null;
  render();
  const qs = before !== null ? `?before=${encodeURIComponent(before)}&limit=50` : '?limit=50';
  const res = await pilotRequest(`/api/pilot/activity${qs}`);
  if (!res.ok && (res.status === 401 || res.error?.error === 'signed_out' || res.error?.error === 'session_ended' || res.error?.error === 'password_change_required')) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx) || app.sysActEpoch !== mySysActEpoch) return;
  app.systemActivityLoading = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.systemActivityError = res.error?.message || 'Could not load activity log.';
    if (app.screen === 'activity') render();
    return;
  }
  const events = Array.isArray(res.data?.events) ? res.data.events : [];
  app.systemActivity = before !== null ? [...app.systemActivity, ...events] : events;
  app.systemActivityNextBefore = res.data?.nextBefore ?? null;
  if (app.screen === 'activity') render();
}

/* ==========================================================================
   Case Mutations (strictly sending If-Match opaque version)
   ========================================================================== */
function captureConflict(res, source) {
  const current = res.error?.current || null;
  app.conflict = {
    code: res.error?.error || 'conflict',
    message: res.error?.message || 'The case changed after you opened it. Nothing was saved.',
    current,
    accessOnly: isAccessOnlyConflict(current, app.openCase),
    source,
  };
  announce(app.conflict.message, { urgent: true });
}

function syncCaseRowInQueue(caseObj) {
  if (!caseObj || typeof caseObj !== 'object' || !caseObj.id) return false;
  const idx = app.cases.findIndex(c => c.id === caseObj.id);
  if (idx < 0) return false;
  app.cases[idx] = {
    ...app.cases[idx],
    title: caseObj.title ?? app.cases[idx].title,
    training: caseObj.training ?? app.cases[idx].training,
    state: caseObj.state ?? app.cases[idx].state,
    version: caseObj.version ?? app.cases[idx].version,
    revision: caseObj.revision ?? app.cases[idx].revision,
    approvedRevision: caseObj.approvedRevision !== undefined ? caseObj.approvedRevision : app.cases[idx].approvedRevision,
    submission: caseObj.submission !== undefined ? caseObj.submission : app.cases[idx].submission,
    reviewBlocked: caseObj.reviewBlocked !== undefined ? caseObj.reviewBlocked : app.cases[idx].reviewBlocked,
    updatedAt: caseObj.updatedAt ?? app.cases[idx].updatedAt,
    updatedBy: caseObj.updatedBy ?? app.cases[idx].updatedBy,
    lastChange: caseObj.lastChange ?? app.cases[idx].lastChange,
    members: Array.isArray(caseObj.members) ? caseObj.members : app.cases[idx].members,
  };
  if (app.screen === 'cases' && typeof activeQueueRefresh === 'function') {
    activeQueueRefresh();
  }
  return true;
}

function isAuthInterruption(res) {
  const code = res.error?.error;
  return (
    !res.ok &&
    (res.status === 401 ||
      code === 'signed_out' ||
      code === 'session_ended' ||
      (res.status === 403 && code === 'password_change_required'))
  );
}

function updateOpenCaseFromReply(caseObj, { keepBrief = false } = {}) {
  if (!caseObj || typeof caseObj !== 'object' || !caseObj.id) {
    return false;
  }
  app.openCaseId = caseObj.id;
  app.openCase = caseObj;
  app.conflict = null;
  app.outdatedDraft = null;
  app.restoredFromSession = false;
  app.actionError = null;
  app.briefFieldErrors = {};
  app.reviewError = null;
  app.reopenError = null;
  if (!keepBrief && caseObj.brief) {
    app.draftBrief = normalizeBrief(caseObj.brief);
    app.briefDirty = false;
  }
  app.exportState.revision = String(caseObj.approvedRevision || caseObj.revision || '');
  app.exportState.notApproved = null;
  // Invalidate cached history so next visit fetches fresh rows.
  app.revisionsLoadedFor = null;
  app.caseActivityLoadedFor = null;
  syncCaseRowInQueue(caseObj);
  return true;
}

async function applyMemberChange(c, res, successTitle, successMessage, ctx) {
  if (!isSameSession(ctx)) return;
  const nextVersion = typeof res.data?.version === 'string' && res.data.version ? res.data.version : c.version;
  const nextMembers = Array.isArray(res.data?.members) ? res.data.members : c.members;
  const merged = { ...c, version: nextVersion, members: nextMembers };

  syncCaseRowInQueue(merged);
  if (isSameCase(ctx)) {
    updateOpenCaseFromReply(merged);
    setNotice('ok', successTitle, successMessage, { caseId: ctx.caseId });
    render({ focusId: 'pilot-member-add-select' });
  }

  // Reload the case so the Updated line reflects the server's new timestamp, actor, and action.
  const refetch = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(c.id)}`);
  if (isAuthInterruption(refetch)) {
    handleCommonErrors(refetch, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;

  if (!refetch.ok) {
    if (!isSameCase(ctx)) return;
    if (handleCommonErrors(refetch, ctx)) return;
    setNotice('ok', successTitle, `${successMessage} Case details could not be refreshed yet.`, { caseId: ctx.caseId });
    render({ focusId: 'pilot-member-add-select' });
    return;
  }
  if (refetch.data?.case) {
    syncCaseRowInQueue(refetch.data.case);
  }
  if (!isSameCase(ctx)) return;

  if (refetch.data?.case) {
    updateOpenCaseFromReply(refetch.data.case);
  }
  const activeMembers = new Set((app.openCase?.members || []).map(m => m.id));
  const hasEligible = app.people.some(p => p.role !== 'admin' && p.active && !activeMembers.has(p.id));
  render({ focusId: hasEligible ? 'pilot-member-add-select' : 'pilot-back-queue' });
}

/** Text kept when the user left a case mid-save is no longer unsaved once that save succeeds. */
function settleSavedBrief(ctx, sentVersion, sent, saved) {
  const kept = drafts.get(ctx.personId, ctx.caseId, 'brief');
  if (!kept || kept.version !== sentVersion) return;
  if (briefsEqual(kept.payload, sent)) drafts.remove(ctx.personId, ctx.caseId, 'brief');
  else drafts.save(ctx.personId, ctx.caseId, 'brief', saved.version, kept.payload);
}

async function saveBrief() {
  if (!app.openCase || !app.draftBrief) return;
  const ctx = captureRequestContext(app.openCase.id);
  const version = app.openCase.version;
  app.actionBusy = true;
  app.actionError = null;
  app.briefFieldErrors = {};
  render();
  const payload = normalizeBrief(app.draftBrief);
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(ctx.caseId)}/brief`, {
    method: 'PUT',
    ifMatch: version,
    body: payload,
  });
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (res.ok && res.data?.case) {
    settleSavedBrief(ctx, version, payload, res.data.case);
    syncCaseRowInQueue(res.data.case);
  }
  if (!isSameCase(ctx)) {
    tellLateFailure(ctx, res, 'Saving the draft');
    return;
  }
  app.actionBusy = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    if (res.status === 409 && (res.error?.error === 'version_conflict' || res.error?.error === 'state_conflict' || res.error?.error === 'nothing_changed')) {
      captureConflict(res, 'brief');
    } else if (res.status === 400 && res.error?.field) {
      app.briefFieldErrors[res.error.field] = res.error.message;
      app.actionError = { target: 'brief', message: res.error.message };
    } else {
      app.actionError = { target: 'brief', message: res.error?.message || 'Could not save brief.' };
    }
    renderBriefErrors();
    return;
  }
  // Typing can continue while a save is running. Keep that newer text and mark it unsaved.
  const typedMore = !briefsEqual(app.draftBrief, payload);
  updateOpenCaseFromReply(res.data.case, { keepBrief: typedMore });
  app.briefDirty = !briefsEqual(app.draftBrief, app.openCase.brief);
  setNotice(
    'ok',
    'Draft saved',
    `Saved as revision ${app.openCase.revision}.${app.briefDirty ? ' What you typed while it was saving is not saved yet.' : ''}`,
    { caseId: ctx.caseId }
  );
  render();
}

async function submitCase() {
  if (!app.openCase) return;
  if (app.briefDirty) {
    app.actionError = { target: 'submit', message: 'Save your draft changes before sending this revision for review.' };
    render();
    return;
  }
  const ctx = captureRequestContext(app.openCase.id);
  const version = app.openCase.version;
  app.actionBusy = 'submit';
  app.actionError = null;
  app.briefFieldErrors = {};
  render();
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(ctx.caseId)}/submit`, {
    method: 'POST',
    ifMatch: version,
    body: {},
  });
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (res.ok && res.data?.case) {
    syncCaseRowInQueue(res.data.case);
  }
  if (!isSameCase(ctx)) {
    tellLateFailure(ctx, res, 'Sending for review');
    return;
  }
  app.actionBusy = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    if (res.status === 400 && res.error?.error === 'brief_incomplete') {
      const missing = Array.isArray(res.error.missing) ? res.error.missing : [];
      for (const m of missing) {
        app.briefFieldErrors[m] = `Required before sending for review: ${BRIEF_FIELD_LABELS[m] || m}.`;
      }
      app.actionError = {
        target: 'submit',
        message: `${res.error.message || 'Finish the brief before sending it for review.'} Missing: ${missing.map(m => BRIEF_FIELD_LABELS[m] || m).join(', ')}.`,
      };
    } else if (res.status === 409) {
      captureConflict(res, 'submit');
    } else {
      app.actionError = { target: 'submit', message: res.error?.message || 'Could not send for review.' };
    }
    renderBriefErrors();
    return;
  }
  updateOpenCaseFromReply(res.data.case);
  setNotice('ok', 'Sent for review', `Revision ${app.openCase.revision} submitted (${app.openCase.submission?.id || ''}).`, { caseId: ctx.caseId });
  render();
}

async function withdrawCase() {
  if (!app.openCase) return;
  const ctx = captureRequestContext(app.openCase.id);
  const version = app.openCase.version;
  app.actionBusy = true;
  app.actionError = null;
  render();
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(ctx.caseId)}/withdraw`, {
    method: 'POST',
    ifMatch: version,
    body: {},
  });
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (res.ok && res.data?.case) {
    syncCaseRowInQueue(res.data.case);
  }
  if (!isSameCase(ctx)) {
    tellLateFailure(ctx, res, 'Withdrawing the submission');
    return;
  }
  app.actionBusy = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    if (res.status === 409) captureConflict(res, 'withdraw');
    else app.actionError = { target: 'withdraw', message: res.error?.message || 'Could not withdraw submission.' };
    render();
    return;
  }
  updateOpenCaseFromReply(res.data.case);
  setNotice('ok', 'Submission withdrawn', `Revision ${app.openCase.revision} is back in Draft.`, { caseId: ctx.caseId });
  render();
}

async function submitReview() {
  if (!app.openCase) return;
  app.reviewError = null;
  const subId = app.openCase.submission?.id;
  if (!subId) {
    app.reviewError = 'No active submission to review. Reload the case.';
    render();
    return;
  }
  if (app.reviewDraft.decision !== 'approve' && app.reviewDraft.decision !== 'request_changes') {
    app.reviewError = 'Choose whether to approve this revision or request changes before submitting.';
    announce(app.reviewError, { urgent: true });
    render();
    return;
  }
  if (!app.reviewDraft.sourcesConsidered) {
    app.reviewError = 'Confirm that you checked the sources before submitting a review decision.';
    announce(app.reviewError, { urgent: true });
    render();
    return;
  }
  if (app.reviewDraft.decision === 'request_changes' && !app.reviewDraft.feedback.trim()) {
    app.reviewError = 'Write feedback explaining what needs to change.';
    announce(app.reviewError, { urgent: true });
    render();
    return;
  }
  const ctx = captureRequestContext(app.openCase.id);
  const version = app.openCase.version;
  const decision = app.reviewDraft.decision;
  const feedback = app.reviewDraft.feedback.trim();
  app.actionBusy = true;
  render();
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(ctx.caseId)}/reviews`, {
    method: 'POST',
    ifMatch: version,
    body: {
      submissionId: subId,
      decision,
      feedback,
      sourcesConsidered: true,
    },
  });
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (res.ok && res.data?.case) {
    drafts.remove(ctx.personId, ctx.caseId, 'review');
    syncCaseRowInQueue(res.data.case);
  }
  if (!isSameCase(ctx)) {
    tellLateFailure(ctx, res, 'Your review decision');
    return;
  }
  app.actionBusy = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    if (res.status === 409) {
      captureConflict(res, 'review');
    } else if (res.status === 403 && res.error?.error === 'own_work') {
      app.reviewError = res.error.message || 'You worked on this case, so someone else must review it.';
    } else {
      app.reviewError = res.error?.message || 'Could not submit decision.';
    }
    render();
    return;
  }
  app.reviewDraft = { decision: '', feedback: '', sourcesConsidered: false };
  updateOpenCaseFromReply(res.data.case);
  setNotice(
    'ok',
    decision === 'approve' ? 'Revision approved' : 'Changes requested',
    decision === 'approve'
      ? `Approved revision ${app.openCase.approvedRevision} (${shortHash(app.openCase.contentSha256)}).`
      : 'Returned the case to the analyst with your written feedback.',
    { caseId: ctx.caseId }
  );
  render();
}

async function reopenCase() {
  if (!app.openCase) return;
  app.reopenError = null;
  if (!app.reopenReason.trim()) {
    app.reopenError = 'Provide a reason for reopening this approved case.';
    render();
    return;
  }
  const ctx = captureRequestContext(app.openCase.id);
  const version = app.openCase.version;
  const reason = app.reopenReason.trim();
  app.actionBusy = true;
  render();
  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(ctx.caseId)}/reopen`, {
    method: 'POST',
    ifMatch: version,
    body: { reason },
  });
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (res.ok && res.data?.case) {
    syncCaseRowInQueue(res.data.case);
  }
  if (!isSameCase(ctx)) {
    tellLateFailure(ctx, res, 'Reopening the case');
    return;
  }
  app.actionBusy = false;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    if (res.status === 409) captureConflict(res, 'reopen');
    else app.reopenError = res.error?.message || 'Could not reopen case.';
    render();
    return;
  }
  app.reopenReason = '';
  updateOpenCaseFromReply(res.data.case);
  setNotice('ok', 'Case reopened', `Case is now Draft. Approved revision ${app.openCase.approvedRevision} remains on record.`, { caseId: ctx.caseId });
  render();
}

async function reloadAfterConflict({ keepUnsavedBrief = false } = {}) {
  if (!app.openCase) return;
  const ctx = captureRequestContext(app.openCase.id);
  const savedBrief = keepUnsavedBrief ? deepClone(app.draftBrief) : null;
  const savedReviewText = app.conflict?.source === 'review' ? app.reviewDraft.feedback : '';
  const prevConflict = app.conflict;

  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(ctx.caseId)}`);
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (res.ok && res.data?.case) {
    syncCaseRowInQueue(res.data.case);
  }
  if (!isSameCase(ctx)) return;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    app.actionError = { target: 'conflict', message: res.error?.message || 'Could not reload case.' };
    render();
    return;
  }
  const latest = res.data.case;
  app.openCase = latest;
  app.conflict = null;
  app.revisionsLoadedFor = null;
  app.caseActivityLoadedFor = null;
  if (keepUnsavedBrief && savedBrief) {
    app.draftBrief = normalizeBrief(savedBrief);
    app.briefDirty = !briefsEqual(app.draftBrief, latest.brief);
    setNotice('info', 'Reloaded latest version', `Your unsaved brief text is kept on version ${latest.version} (revision ${latest.revision}). Review before saving.`, { caseId: ctx.caseId });
  } else {
    app.draftBrief = latest.brief ? normalizeBrief(latest.brief) : null;
    app.briefDirty = false;
    setNotice('info', 'Reloaded latest case', `Now viewing version ${latest.version} (revision ${latest.revision}, ${stateLabel(latest.state)}).`, { caseId: ctx.caseId });
  }
  if (prevConflict?.source === 'review') {
    // Contract rule: reviewer must confirm sources and decide again after reloading.
    app.reviewDraft = {
      decision: '',
      feedback: savedReviewText,
      sourcesConsidered: false,
    };
  }
  render();
}

async function downloadExport({ working = false } = {}) {
  if (!app.openCase) return;
  const ctx = captureRequestContext(app.openCase.id);
  const rev = app.exportState.revision || String(app.openCase.approvedRevision || app.openCase.revision);
  const fmt = app.exportState.format === 'markdown' ? 'markdown' : 'json';
  const qs = `revision=${encodeURIComponent(rev)}&format=${encodeURIComponent(fmt)}${working ? '&working=true' : ''}`;
  const ext = fmt === 'markdown' ? 'md' : 'json';
  const fallback = `${ctx.caseId}-r${rev}-${working ? 'NOT-APPROVED' : 'approved'}.${ext}`;

  app.exportState.error = null;
  if (!working) app.exportState.notApproved = null;
  render();

  const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(ctx.caseId)}/export?${qs}`, {
    expectDownload: true,
    fallbackFilename: fallback,
  });
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, ctx);
    return;
  }
  if (!isSameSession(ctx)) return;
  if (!isSameCase(ctx)) return;
  if (!res.ok) {
    if (handleCommonErrors(res, ctx)) return;
    if (res.status === 409 && res.error?.error === 'not_approved') {
      app.exportState.notApproved = {
        revision: rev,
        format: fmt,
        reviewStatus: res.error.reviewStatus || 'not_submitted',
        message: res.error.message || `Revision ${rev} is not approved. You can download it as a working copy.`,
      };
      announce(app.exportState.notApproved.message, { urgent: true });
    } else {
      app.exportState.error = res.error?.message || 'Could not download export.';
      announce(app.exportState.error, { urgent: true });
    }
    render();
    return;
  }

  triggerBlobDownload(res.blob, res.filename);
  app.exportState.notApproved = null;
  app.exportState.lastDownload = {
    filename: res.filename,
    working,
    at: new Date().toISOString(),
  };
  announce(`Downloaded ${working ? 'working copy (NOT APPROVED)' : 'approved export'}: ${res.filename}`);
  render();
}

/* ==========================================================================
   Dialogs: Create Case, Ray Import, File Import, Correct Origin, Admin
   ========================================================================== */
function showEvidenceError(dlg, errEl, message, caseId) {
  if (dlg.open) {
    errEl.textContent = message;
    return;
  }
  setNotice('error', 'Evidence not changed', message, { caseId });
  refreshNotice();
}

function openCreateCaseDialog(opener) {
  const titleInput = h('input', { id: 'pilot-new-title', type: 'text', required: true, maxlength: 180, placeholder: 'Brief descriptive case title' });
  const qInput = h('textarea', { id: 'pilot-new-question', required: true, maxlength: 600, rows: 3, placeholder: 'What specific research question should this case answer?' });
  const trainingCheck = h('input', { id: 'pilot-new-training', type: 'checkbox' });
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const submitBtn = h('button', { type: 'submit', className: 'primary' }, 'Create case');

  const form = h('form', {
    className: 'pilot-form',
    noValidate: true,
    onSubmit: async e => {
      e.preventDefault();
      errEl.textContent = '';
      if (!titleInput.value.trim() || !qInput.value.trim()) {
        errEl.textContent = 'Enter both a case title and a research question.';
        return;
      }
      const ctx = captureRequestContext();
      submitBtn.disabled = true;
      const res = await pilotRequest('/api/pilot/cases', {
        method: 'POST',
        body: {
          title: titleInput.value.trim(),
          question: qInput.value.trim(),
          training: trainingCheck.checked,
        },
      });
      submitBtn.disabled = false;
      if (isAuthInterruption(res)) {
        handleCommonErrors(res, ctx);
        return;
      }
      if (!isSameSession(ctx)) return;
      if (!res.ok || !res.data?.case?.id) {
        if (dlg.open && handleCommonErrors(res, ctx)) return;
        const message = res.ok ? 'The server did not return the created case.' : res.error?.message || 'Could not create case.';
        if (dlg.open) errEl.textContent = message;
        else tellOnQueue('error', 'Case not created', `${titleInput.value.trim()}: ${message}`);
        return;
      }
      app.cases = [res.data.case, ...app.cases.filter(x => x.id !== res.data.case.id)];
      if (!dlg.open) {
        // The dialog was closed while the server was working. Leave whatever is open now alone.
        tellOnQueue('ok', 'Case created', `${res.data.case.title} is in the case queue.`, { caseId: res.data.case.id });
        return;
      }
      dlg.close();
      clearCaseMemory();
      app.screen = 'case';
      app.caseTab = 'brief';
      updateOpenCaseFromReply(res.data.case);
      setNotice('ok', 'Case created', `Created ${res.data.case.title} (revision 1).`, { caseId: res.data.case.id });
      render();
    },
  },
    h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-new-title' }, 'Case title'), titleInput),
    h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-new-question' }, 'Research question'), qInput),
    h('label', { className: 'pilot-checkline' },
      trainingCheck,
      h('span', null, 'Training case (made-up records only; cannot mix with real Ray reports)')
    ),
    errEl,
    h('div', { className: 'pilot-row' }, submitBtn, h('button', { type: 'button', onClick: () => dlg.close() }, 'Cancel'))
  );

  const dlg = showDialog({ title: 'Create shared case', body: form, opener });
}

async function openRayImportDialog(opener) {
  if (!app.openCase) return;
  const dialogCtx = captureRequestContext(app.openCase.id);
  const dialogVersion = app.openCase.version;
  const statusBox = h('div', { className: 'pilot-banner' },
    h('div', { className: 'pilot-banner-body' }, 'Loading live India reports from Ray…')
  );
  const listHost = h('div', null);
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const ackCheck = h('input', { id: 'pilot-ray-ack', type: 'checkbox' });
  const addBtn = h('button', { type: 'submit', className: 'primary', disabled: true }, 'Add selected records');
  const selected = new Set();
  let offendingIds = new Set();
  let records = [];
  let linkById = new Map();

  const updateAddState = () => {
    addBtn.disabled = selected.size === 0 || !ackCheck.checked;
  };
  ackCheck.addEventListener('change', updateAddState);

  const switchToFileBtn = h('button', {
    type: 'button',
    onClick: () => {
      dlg.close();
      openFileImportDialog(opener);
    },
  }, 'Use exported JSON file instead');

  const form = h('form', {
    className: 'pilot-form',
    noValidate: true,
    onSubmit: async e => {
      e.preventDefault();
      errEl.textContent = '';
      if (selected.size === 0) {
        errEl.textContent = 'Select at least one record.';
        return;
      }
      if (!ackCheck.checked) {
        errEl.textContent = 'Confirm the source links and reuse conditions first.';
        return;
      }
      addBtn.disabled = true;
      const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(dialogCtx.caseId)}/evidence/ray`, {
        method: 'POST',
        ifMatch: dialogVersion,
        body: { recordIds: [...selected], acknowledged: true },
      });
      if (isAuthInterruption(res)) {
        handleCommonErrors(res, dialogCtx);
        return;
      }
      if (!isSameSession(dialogCtx)) return;
      if (res.ok && res.data?.case) {
        syncCaseRowInQueue(res.data.case);
      }
      if (!isSameCase(dialogCtx)) {
        tellLateFailure(dialogCtx, res, 'Adding evidence');
        return;
      }
      updateAddState();
      if (!res.ok) {
        if (handleCommonErrors(res, dialogCtx)) return;
        if (res.status === 409 && (res.error?.error === 'evidence_id_reused' || res.error?.error === 'wrong_case_kind')) {
          offendingIds = new Set(Array.isArray(res.error.externalRecordIds) ? res.error.externalRecordIds : []);
          app.offendingRecordIds = offendingIds;
          showEvidenceError(dlg, errEl, res.error.message || 'One or more selected records could not be added.', dialogCtx.caseId);
          drawFeedList();
        } else if (res.status === 409) {
          dlg.close();
          captureConflict(res, 'evidence');
          render();
        } else {
          showEvidenceError(dlg, errEl, res.error?.message || 'Could not add records from Ray.', dialogCtx.caseId);
        }
        return;
      }
      const intake = res.data.intake || {};
      app.lastIntake = { ...intake, method: 'ray_feed' };
      app.offendingRecordIds = new Set();
      updateOpenCaseFromReply(res.data.case, { keepBrief: app.briefDirty });
      dlg.close();
      const addedN = (intake.added || []).length;
      const heldN = (intake.alreadyHeld || []).length;
      const missN = (intake.missing || []).length;
      const differ = (intake.alreadyHeld || []).map(item => item.evidenceId)
        .filter(id => latestLiveCheck(res.data.case, id)?.result === 'different');
      setNotice(
        differ.length ? 'warn' : 'ok',
        'Ray intake finished',
        `Added ${addedN}, already held ${heldN}${missN ? `, missing ${missN}` : ''}.` +
          (differ.length ? ` Ray lists different source details for ${differ.join(', ')}, which came from a file. Review before relying on ${differ.length === 1 ? 'it' : 'them'}.` : ''),
        { caseId: dialogCtx.caseId }
      );
      render();
    },
  },
    statusBox,
    listHost,
    h('label', { className: 'pilot-checkline is-ack' },
      ackCheck,
      h('span', null, 'I reviewed the selected excerpts, publisher links, dates, and reuse conditions for this case.')
    ),
    errEl,
    h('div', { className: 'pilot-row' }, addBtn, switchToFileBtn, h('button', { type: 'button', onClick: () => dlg.close() }, 'Cancel'))
  );

  const drawFeedList = () => {
    clear(listHost);
    if (!records.length) {
      listHost.appendChild(h('p', { className: 'muted' }, 'No records returned by Ray.'));
      return;
    }
    const items = records.map(rec => {
      const id = rec.externalRecordId;
      const linkMeta = linkById.get(id);
      const isOffending = offendingIds.has(id);
      const cb = h('input', {
        type: 'checkbox',
        checked: selected.has(id),
        onChange: () => {
          if (cb.checked) {
            if (selected.size >= MAX_EVIDENCE_BATCH) {
              cb.checked = false;
              errEl.textContent = `You can add at most ${MAX_EVIDENCE_BATCH} records at a time.`;
              return;
            }
            selected.add(id);
          } else {
            selected.delete(id);
          }
          updateAddState();
        },
      });
      return h('label', { className: `pilot-feed-item${isOffending ? ' is-offending' : ''}` },
        cb,
        h('div', { className: 'pilot-feed-item-body' },
          h('div', { className: 'pilot-row' },
            h('span', { className: `pilot-badge${linkMeta?.primary ? ' is-official' : ''}` }, linkMeta?.primary ? 'Official release' : 'Newsroom'),
            rec.synthetic ? h('span', { className: 'pilot-badge is-training' }, 'Training') : null,
            isOffending ? h('span', { className: 'pilot-badge is-error' }, 'Rejected') : null,
            h('span', { className: 'pilot-mono' }, rec.publisher || 'Unknown publisher')
          ),
          h('strong', null, rec.title || rec.excerpt || id),
          h('span', { className: 'pilot-field-help pilot-break' }, rec.accessNote || `${rec.reportedAt || 'Date unknown'} · ${rec.locator || ''}`)
        )
      );
    });
    listHost.appendChild(h('div', { className: 'pilot-feed-list' }, items));
  };

  const dlg = showDialog({ title: 'Add evidence from Ray', body: form, opener });

  const res = await pilotRequest('/api/pilot/ray/feed');
  if (isAuthInterruption(res)) {
    handleCommonErrors(res, dialogCtx);
    return;
  }
  if (!isSameCase(dialogCtx) || !dlg.open) return;
  if (!res.ok) {
    if (handleCommonErrors(res, dialogCtx)) return;
    clear(statusBox);
    statusBox.className = 'pilot-banner is-warn';
    statusBox.appendChild(
      h('div', { className: 'pilot-banner-body' },
        h('strong', null, res.error?.error === 'ray_unavailable' ? 'Ray is not responding' : 'Could not load Ray feed'),
        res.error?.message || 'The case still works. Use the exported JSON file route instead.'
      )
    );
    return;
  }

  app.rayPort = res.data?.port || null;
  const rayUrl = buildRayUrl(app.rayPort);
  records = Array.isArray(res.data?.records) ? res.data.records : [];
  linkById = new Map((Array.isArray(res.data?.links) ? res.data.links : []).map(l => [l.key, l]));

  clear(statusBox);
  statusBox.className = 'pilot-banner is-ok';
  statusBox.appendChild(
    h('div', { className: 'pilot-banner-body' },
      h('strong', null, `Ray feed ready · ${records.length} record${records.length === 1 ? '' : 's'}`),
      'Selected IDs are fetched directly by the pilot server so the browser cannot alter them.'
    )
  );
  if (rayUrl) {
    statusBox.appendChild(
      h('a', { href: rayUrl, target: '_blank', rel: 'noopener noreferrer', className: 'pilot-inline-link' }, 'Open Ray globe ↗')
    );
  }
  drawFeedList();
}

function openFileImportDialog(opener) {
  if (!app.openCase) return;
  const dialogCtx = captureRequestContext(app.openCase.id);
  const dialogVersion = app.openCase.version;
  let parsedBatch = null;
  let offendingIds = new Set();

  const fileInput = h('input', { id: 'pilot-ev-file', type: 'file', accept: '.json,application/json' });
  const previewHost = h('div', null);
  const ackCheck = h('input', { id: 'pilot-file-ack', type: 'checkbox' });
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const addBtn = h('button', { type: 'submit', className: 'primary', disabled: true }, 'Add file batch');

  const updateBtn = () => {
    addBtn.disabled = !parsedBatch || !ackCheck.checked;
  };
  ackCheck.addEventListener('change', updateBtn);

  const renderPreview = () => {
    clear(previewHost);
    if (!parsedBatch) return;
    const recs = Array.isArray(parsedBatch.records) ? parsedBatch.records : [];
    previewHost.appendChild(
      h('div', { className: 'pilot-banner is-warn' },
        h('div', { className: 'pilot-banner-body' },
          h('strong', null, `File import preview · ${recs.length} record${recs.length === 1 ? '' : 's'}`),
          'The server cannot confirm that a file came from Ray. Imported records are labelled as file intake.'
        )
      )
    );
    const list = h('div', { className: 'pilot-feed-list' },
      recs.map(r => {
        const isOffending = offendingIds.has(r.externalRecordId);
        return h('div', { className: `pilot-feed-item${isOffending ? ' is-offending' : ''}` },
          h('div', { className: 'pilot-feed-item-body' },
            h('div', { className: 'pilot-row' },
              h('span', { className: 'pilot-badge' }, r.publisher || 'Unknown'),
              r.synthetic ? h('span', { className: 'pilot-badge is-training' }, 'Training') : null,
              isOffending ? h('span', { className: 'pilot-badge is-error' }, 'Rejected') : null
            ),
            h('strong', null, r.title || r.externalRecordId),
            h('span', { className: 'pilot-field-help pilot-break' }, r.accessNote || r.excerpt || '')
          )
        );
      })
    );
    previewHost.appendChild(list);
  };

  fileInput.addEventListener('change', async () => {
    errEl.textContent = '';
    parsedBatch = null;
    offendingIds = new Set();
    clear(previewHost);
    updateBtn();
    const file = fileInput.files?.[0];
    if (!file) return;
    const { batch: data, error } = await readEvidenceFile(file);
    // The dialog closed, the session ended or another file was chosen while this one was being read.
    if (!isSameCase(dialogCtx) || fileInput.files?.[0] !== file) return;
    if (error) {
      errEl.textContent = error;
      return;
    }
    if (!data || !Array.isArray(data.records) || data.records.length === 0) {
      errEl.textContent = 'Expected a Ray export JSON object containing a non-empty "records" list.';
      return;
    }
    if (data.records.length > MAX_EVIDENCE_BATCH) {
      errEl.textContent = `This batch has ${data.records.length} records. The limit is ${MAX_EVIDENCE_BATCH} at a time.`;
      return;
    }
    parsedBatch = data;
    renderPreview();
    updateBtn();
  });

  const form = h('form', {
    className: 'pilot-form',
    noValidate: true,
    onSubmit: async e => {
      e.preventDefault();
      errEl.textContent = '';
      if (!parsedBatch || !ackCheck.checked) return;
      addBtn.disabled = true;
      const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(dialogCtx.caseId)}/evidence/file`, {
        method: 'POST',
        ifMatch: dialogVersion,
        body: evidenceUpload(parsedBatch),
      });
      if (isAuthInterruption(res)) {
        handleCommonErrors(res, dialogCtx);
        return;
      }
      if (!isSameSession(dialogCtx)) return;
      if (res.ok && res.data?.case) {
        syncCaseRowInQueue(res.data.case);
      }
      if (!isSameCase(dialogCtx)) {
        tellLateFailure(dialogCtx, res, 'Adding evidence');
        return;
      }
      updateBtn();
      if (!res.ok) {
        if (handleCommonErrors(res, dialogCtx)) return;
        if (res.status === 409 && (res.error?.error === 'evidence_id_reused' || res.error?.error === 'wrong_case_kind')) {
          offendingIds = new Set(Array.isArray(res.error.externalRecordIds) ? res.error.externalRecordIds : []);
          showEvidenceError(dlg, errEl, res.error.message || 'This batch could not be added.', dialogCtx.caseId);
          renderPreview();
        } else if (res.status === 409) {
          dlg.close();
          captureConflict(res, 'evidence');
          render();
        } else {
          showEvidenceError(dlg, errEl, res.error?.message || 'Could not import file.', dialogCtx.caseId);
        }
        return;
      }
      const intake = res.data.intake || {};
      app.lastIntake = { ...intake, method: 'file' };
      updateOpenCaseFromReply(res.data.case, { keepBrief: app.briefDirty });
      dlg.close();
      setNotice('ok', 'File intake finished', `Added ${(intake.added || []).length}, already held ${(intake.alreadyHeld || []).length}.`, { caseId: dialogCtx.caseId });
      render();
    },
  },
    h('div', { className: 'pilot-field' },
      h('label', { for: 'pilot-ev-file' }, `Ray export JSON file (up to ${FILE_LIMIT_TEXT})`),
      fileInput,
      h('p', { className: 'pilot-field-help' }, 'Works offline without Ray. The server records this intake as "file".')
    ),
    previewHost,
    h('label', { className: 'pilot-checkline is-ack' },
      ackCheck,
      h('span', null, 'I reviewed the excerpts, source links, access notes, and reuse conditions for this case.')
    ),
    errEl,
    h('div', { className: 'pilot-row' }, addBtn, h('button', { type: 'button', onClick: () => dlg.close() }, 'Cancel'))
  );

  const dlg = showDialog({ title: 'Add evidence from JSON file', body: form, opener });
}

function openCorrectOriginDialog(ev, opener) {
  if (!app.openCase) return;
  const dialogCtx = captureRequestContext(app.openCase.id);
  const dialogVersion = app.openCase.version;
  const groupInput = h('input', { id: 'pilot-cor-group', type: 'text', required: true, value: ev.origin?.group || '' });
  const basisSelect = h('select', { id: 'pilot-cor-basis' },
    ORIGIN_BASIS_OPTIONS.map(opt => h('option', { value: opt, selected: (ev.origin?.basis || 'Not established') === opt }, opt))
  );
  const noteInput = h('textarea', { id: 'pilot-cor-note', rows: 3, value: ev.origin?.note || '', placeholder: 'Evidence in the report showing who originally reported this.' });
  const reasonInput = h('textarea', { id: 'pilot-cor-reason', rows: 2, required: true, placeholder: 'Why are you changing the origin assessment?' });
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const submitBtn = h('button', { type: 'submit', className: 'primary' }, 'Save origin correction');

  const form = h('form', {
    className: 'pilot-form',
    noValidate: true,
    onSubmit: async e => {
      e.preventDefault();
      errEl.textContent = '';
      if (!groupInput.value.trim() || !reasonInput.value.trim()) {
        errEl.textContent = 'Enter both an origin group and a reason for the correction.';
        return;
      }
      submitBtn.disabled = true;
      const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(dialogCtx.caseId)}/evidence/${encodeURIComponent(ev.id)}/corrections`, {
        method: 'POST',
        ifMatch: dialogVersion,
        body: {
          originGroup: groupInput.value.trim(),
          originBasis: basisSelect.value,
          originNote: noteInput.value.trim(),
          reason: reasonInput.value.trim(),
        },
      });
      if (isAuthInterruption(res)) {
        handleCommonErrors(res, dialogCtx);
        return;
      }
      if (!isSameSession(dialogCtx)) return;
      if (res.ok && res.data?.case) {
        syncCaseRowInQueue(res.data.case);
      }
      if (!isSameCase(dialogCtx)) {
        tellLateFailure(dialogCtx, res, 'Correcting the origin');
        return;
      }
      submitBtn.disabled = false;
      if (!res.ok) {
        if (handleCommonErrors(res, dialogCtx)) return;
        if (res.status === 409 && res.error?.error !== 'nothing_changed') {
          dlg.close();
          captureConflict(res, 'correction');
          render();
          return;
        }
        showEvidenceError(dlg, errEl, res.error?.message || 'Could not record correction.', dialogCtx.caseId);
        return;
      }
      updateOpenCaseFromReply(res.data.case, { keepBrief: app.briefDirty });
      dlg.close();
      setNotice('ok', 'Origin corrected', `Recorded correction for ${ev.id} (revision ${app.openCase.revision}).`, { caseId: dialogCtx.caseId });
      render();
    },
  },
    h('p', { className: 'muted' }, 'Correcting origin never alters the original imported record. The change is recorded permanently with your name and time.'),
    h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-cor-group' }, 'Origin group'), groupInput),
    h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-cor-basis' }, 'Origin basis'), basisSelect),
    h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-cor-note' }, 'Origin note'), noteInput),
    h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-cor-reason' }, 'Reason for correction'), reasonInput),
    errEl,
    h('div', { className: 'pilot-row' }, submitBtn, h('button', { type: 'button', onClick: () => dlg.close() }, 'Cancel'))
  );

  const dlg = showDialog({ title: `Correct origin · ${ev.id}`, body: form, opener });
}

function openPasswordModal(opener) {
  const curInput = h('input', { id: 'pilot-modal-cur-pw', type: 'password', autocomplete: 'current-password', required: true });
  const newInput = h('input', { id: 'pilot-modal-new-pw', type: 'password', autocomplete: 'new-password', required: true });
  const confirmInput = h('input', { id: 'pilot-modal-confirm-pw', type: 'password', autocomplete: 'new-password', required: true });
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const btn = h('button', { type: 'submit', className: 'primary' }, 'Update password');
  const dlg = showDialog({
    title: 'Change password',
    opener,
    body: h('form', {
      className: 'pilot-form',
      noValidate: true,
      onSubmit: e => {
        e.preventDefault();
        void handleChangePassword(curInput.value, newInput.value, confirmInput.value, errEl, btn);
      },
    },
      h('p', { className: 'muted' }, `Use ${MIN_PASSWORD_LEN} to ${MAX_PASSWORD_LEN} characters. Other active sessions will be signed out.`),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-modal-cur-pw' }, 'Current password'), curInput),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-modal-new-pw' }, 'New password'), newInput),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-modal-confirm-pw' }, 'Confirm new password'), confirmInput),
      errEl,
      h('div', { className: 'pilot-row' }, btn, h('button', { type: 'button', onClick: () => dlg.close() }, 'Cancel'))
    ),
  });
}

function openEditPersonDialog(person, opener) {
  const nInput = h('input', { id: 'pilot-e-name', type: 'text', required: true, value: person.name });
  const rSelect = h('select', { id: 'pilot-e-role' },
    ['analyst', 'reviewer', 'admin'].map(r => h('option', { value: r, selected: r === person.role }, roleLabel(r)))
  );
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const btn = h('button', { type: 'submit', className: 'primary' }, 'Save account');
  const dlg = showDialog({
    title: `Edit account ${person.username}`,
    opener,
    body: h('form', {
      className: 'pilot-form',
      noValidate: true,
      onSubmit: async e => {
        e.preventDefault();
        errEl.textContent = '';
        const name = nInput.value.trim();
        if (!name) { errEl.textContent = 'Enter a display name.'; return; }
        const body = {};
        if (name !== person.name) body.name = name;
        if (rSelect.value !== person.role) body.role = rSelect.value;
        if (!Object.keys(body).length) { dlg.close(); return; }
        const ctx = captureRequestContext();
        btn.disabled = true;
        const res = await pilotRequest(`/api/pilot/people/${encodeURIComponent(person.id)}`, { method: 'PATCH', body });
        btn.disabled = false;
        if (isAuthInterruption(res)) { handleCommonErrors(res, ctx); return; }
        if (!isSameSession(ctx)) return;
        if (!res.ok) {
          if (dlg.open && handleCommonErrors(res, ctx)) return;
          errEl.textContent = res.error?.message || 'Could not change the account.';
          if (!dlg.open) {
            app.peopleError = `Account ${person.username} was not changed. ${errEl.textContent}`;
            if (app.screen === 'people') render();
          }
          return;
        }
        if (dlg.open) dlg.close();
        if (res.data?.person?.id === app.session.person.id) app.session.person = { ...app.session.person, ...res.data.person };
        await loadPeople();
        announce(`Account ${person.username} updated.`);
      },
    },
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-e-name' }, 'Display name'), nInput),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-e-role' }, 'Role'), rSelect),
      h('p', { className: 'pilot-field-help' }, 'Changing the role signs this person out. Making someone an admin also removes their access to every case.'),
      errEl,
      h('div', { className: 'pilot-row' }, btn, h('button', { type: 'button', onClick: () => dlg.close() }, 'Cancel'))
    ),
  });
}

function openCreatePersonDialog(opener) {
  const uInput = h('input', { id: 'pilot-p-user', type: 'text', required: true, autocomplete: 'off' });
  const nInput = h('input', { id: 'pilot-p-name', type: 'text', required: true });
  const rSelect = h('select', { id: 'pilot-p-role' },
    ['analyst', 'reviewer', 'admin'].map(r => h('option', { value: r }, roleLabel(r)))
  );
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const btn = h('button', { type: 'submit', className: 'primary' }, 'Create account');

  const dlg = showDialog({
    title: 'Create account',
    opener,
    body: h('form', {
      className: 'pilot-form',
      noValidate: true,
      onSubmit: async e => {
        e.preventDefault();
        errEl.textContent = '';
        if (!uInput.value.trim() || !nInput.value.trim()) {
          errEl.textContent = 'Enter a username and display name.';
          return;
        }
        const ctx = captureRequestContext();
        btn.disabled = true;
        const res = await pilotRequest('/api/pilot/people', {
          method: 'POST',
          body: { username: uInput.value.trim(), name: nInput.value.trim(), role: rSelect.value },
        });
        btn.disabled = false;
        if (isAuthInterruption(res)) {
          handleCommonErrors(res, ctx);
          return;
        }
        if (!isSameSession(ctx)) return;
        if (!res.ok) {
          if (handleCommonErrors(res, ctx)) return;
          errEl.textContent = res.error?.message || 'Could not create account.';
          if (!dlg.open) {
            app.peopleError = `Account ${uInput.value.trim()} was not created. ${errEl.textContent}`;
            if (app.screen === 'people') render();
          }
          return;
        }
        receiveTemporaryPassword(ctx, res.data.person, res.data.temporaryPassword);
        dlg.close();
        await loadPeople();
      },
    },
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-p-user' }, 'Username'), uInput),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-p-name' }, 'Display name'), nInput),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-p-role' }, 'Role'), rSelect),
      errEl,
      h('div', { className: 'pilot-row' }, btn, h('button', { type: 'button', onClick: () => dlg.close() }, 'Cancel'))
    ),
  });
}

/* ==========================================================================
   Rendering
   ========================================================================== */
function render({ focusId = null } = {}) {
  const prevActive = document.activeElement;
  const activeId = focusId || (prevActive && prevActive.id ? prevActive.id : null);
  const caret = activeId && prevActive?.id === activeId && typeof prevActive.selectionStart === 'number'
    ? { value: prevActive.value, start: prevActive.selectionStart, end: prevActive.selectionEnd }
    : null;
  if (app.mode !== 'app' || app.screen !== 'cases') {
    activeQueueRefresh = null;
  }
  clear(root);

  if (app.mode === 'boot') {
    root.appendChild(
      h('div', { className: 'pilot-boot', role: 'status' },
        h('p', { className: 'eyebrow' }, 'INDIA DESK · PILOT-1'),
        h('h1', null, 'Checking pilot session…'),
        h('p', { className: 'muted' }, 'Connecting to the pilot server.')
      )
    );
    return;
  }

  if (app.mode === 'not_offered') {
    root.appendChild(
      h('div', { className: 'pilot-auth-wrap' },
        h('div', { className: 'pilot-auth-card' },
          h('div', { className: 'pilot-auth-brand' },
            h('img', { src: '/assets/ruthless-divine-sovereign-v3.png', alt: 'RUTHLESS emblem' }),
            h('div', null,
              h('p', { className: 'eyebrow' }, 'DESKTOP SERVER'),
              h('h1', null, 'Agency pilot is not enabled here')
            )
          ),
          h('p', null, 'The pilot endpoints returned 404. Open the pilot on its dedicated host and port (pilot.localhost) when started.')
        )
      )
    );
    return;
  }

  if (app.mode === 'unavailable') {
    root.appendChild(
      h('div', { className: 'pilot-auth-wrap' },
        h('div', { className: 'pilot-auth-card' },
          h('h1', null, 'Pilot server unavailable'),
          renderNoticeBanner(),
          h('button', { type: 'button', className: 'primary', onClick: () => void bootstrap() }, 'Retry connection')
        )
      )
    );
    return;
  }

  if (app.mode === 'sign_in') {
    root.appendChild(renderSignIn());
    restoreFocus(activeId);
    return;
  }

  if (app.mode === 'must_change_password') {
    root.appendChild(renderForcedPasswordChange());
    restoreFocus(activeId);
    return;
  }

  if (app.screen === 'cases' && app.laterNotices.length) showLaterNotices();
  root.appendChild(renderTopBar());
  const main = h('main', { id: 'pilot-main', className: 'pilot-main', tabIndex: -1 });
  // An open case shows its own title as the main heading. The other screens get one for screen readers.
  if (app.screen !== 'case' || !app.openCase) {
    const heading = { cases: 'Case queue', people: 'Accounts', activity: 'System activity', case: 'Case' }[app.screen];
    main.appendChild(h('h1', { className: 'pilot-sr-only' }, heading));
  }
  if (app.notice) main.appendChild(renderNoticeBanner());
  if (app.session?.person?.role === 'admin' && app.screen !== 'case') {
    main.appendChild(renderAdminTabs());
  }

  if (app.screen === 'cases') main.appendChild(renderCaseQueue());
  else {
    activeQueueRefresh = null;
    if (app.screen === 'case') main.appendChild(renderCaseScreen());
    else if (app.screen === 'people') main.appendChild(renderPeopleScreen());
    else if (app.screen === 'activity') main.appendChild(renderSystemActivityScreen());
  }

  root.appendChild(main);
  root.appendChild(
    h('footer', { className: 'pilot-footer' },
      h('span', null, 'RUTHLESS × Ray · Agency Pilot (contract pilot-1) · Public material only'),
      h('span', null, 'Times shown in India Standard Time (IST) · No browser storage used')
    )
  );
  restoreFocus(activeId, caret);
}

function renderBriefErrors() {
  render();
  document.querySelector('#pilot-panel-brief [aria-invalid="true"]')?.focus();
}

function restoreFocus(id, caret = null) {
  if (!id) return;
  const el = document.getElementById(id);
  if (!el || typeof el.focus !== 'function') return;
  el.focus();
  if (caret && el.value === caret.value && typeof el.setSelectionRange === 'function') el.setSelectionRange(caret.start, caret.end);
}

function renderNoticeBanner() {
  if (!app.notice) return null;
  const cls = app.notice.kind === 'error'
    ? 'is-error'
    : app.notice.kind === 'warn'
      ? 'is-warn'
      : app.notice.kind === 'ok'
        ? 'is-ok'
        : '';
  const { action } = app.notice;
  return h('div', {
    id: 'pilot-notice',
    className: `pilot-banner ${cls}`,
    role: app.notice.kind === 'error' || app.notice.kind === 'warn' ? 'alert' : 'status',
  },
    h('div', { className: 'pilot-banner-body' },
      app.notice.title ? h('strong', null, app.notice.title) : null,
      app.notice.message
    ),
    h('div', { className: 'pilot-banner-actions' },
      action
        ? h('button', { type: 'button', className: 'pilot-btn-warn', onClick: action.run }, action.label)
        : h('button', {
            type: 'button',
            'aria-label': 'Dismiss message',
            onClick: () => { app.notice = null; refreshNotice(); },
          }, 'Dismiss')
    )
  );
}

function renderAgencySignIn() {
  const elsewhere = !drafts.isEmpty();
  return h('div', { className: 'pilot-form' },
    h('p', { className: 'muted', id: 'pilot-agency-help' }, elsewhere
      ? 'Your agency\'s sign-in page opens in a new tab, so your unsaved text stays here. Come back to this tab after you sign in.'
      : 'Your agency\'s sign-in page asks for your password and second step. This pilot never sees them.'),
    h('button', {
      id: 'pilot-agency-sign-in', type: 'button', className: 'primary', 'aria-describedby': 'pilot-agency-help',
      onClick: event => void startAgencySignIn(event.currentTarget),
    }, elsewhere ? 'Sign in with your agency (new tab)' : 'Sign in with your agency')
  );
}

function renderSignIn() {
  const userInput = h('input', { id: 'pilot-username', type: 'text', autocomplete: 'username', required: true });
  const pwInput = h('input', { id: 'pilot-password', type: 'password', autocomplete: 'current-password', required: true });
  const errEl = h('p', { id: 'pilot-signin-error', className: 'pilot-field-error', role: 'alert' });
  const btn = h('button', { type: 'submit', className: 'primary' }, 'Sign in');

  return h('div', { className: 'pilot-auth-wrap' },
    h('main', { id: 'pilot-main', className: 'pilot-auth-card', tabIndex: -1 },
      h('div', { className: 'pilot-auth-brand' },
        h('img', { src: '/assets/ruthless-divine-sovereign-v3.png', alt: 'RUTHLESS emblem' }),
        h('div', null,
          h('p', { className: 'eyebrow' }, 'INDIA DESK · AGENCY PILOT'),
          h('h1', null, 'Sign in')
        )
      ),
      renderNoticeBanner(),
      app.signIn === 'agency' ? renderAgencySignIn() : h('form', {
        className: 'pilot-form',
        noValidate: true,
        onSubmit: e => {
          e.preventDefault();
          void handleSignIn(userInput.value, pwInput.value, errEl, btn);
        },
      },
        h('div', { className: 'pilot-field' },
          h('label', { for: 'pilot-username' }, 'Username'),
          userInput
        ),
        h('div', { className: 'pilot-field' },
          h('label', { for: 'pilot-password' }, 'Password'),
          pwInput
        ),
        errEl,
        btn
      ),
      h('div', { className: 'pilot-row-between' },
        h('span', { className: 'pilot-field-help' }, app.signIn === 'agency' ? 'Contract pilot-1 · Public material only' : 'Contract pilot-1 · Local pilot server only'),
        h('button', {
          type: 'button',
          'aria-pressed': String(app.nightOps),
          onClick: () => { setNightOps(!app.nightOps); render(); },
        }, app.nightOps ? 'Standard HUD' : 'Night Ops')
      )
    )
  );
}

function renderForcedPasswordChange() {
  const curInput = h('input', { id: 'pilot-cur-pw', type: 'password', autocomplete: 'current-password', required: true });
  const newInput = h('input', { id: 'pilot-new-pw', type: 'password', autocomplete: 'new-password', required: true });
  const confirmInput = h('input', { id: 'pilot-confirm-pw', type: 'password', autocomplete: 'new-password', required: true });
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });
  const btn = h('button', { type: 'submit', className: 'primary' }, 'Set new password');

  return h('div', { className: 'pilot-auth-wrap' },
    h('main', { id: 'pilot-main', className: 'pilot-auth-card', tabIndex: -1 },
      h('div', { className: 'pilot-auth-brand' },
        h('img', { src: '/assets/ruthless-divine-sovereign-v3.png', alt: 'RUTHLESS emblem' }),
        h('div', null,
          h('p', { className: 'eyebrow' }, `FIRST SIGN-IN · ${app.session?.person?.username || ''}`),
          h('h1', null, 'Change temporary password')
        )
      ),
      renderNoticeBanner(),
      h('p', { className: 'muted' }, `Set a new password of ${MIN_PASSWORD_LEN} to ${MAX_PASSWORD_LEN} characters before accessing cases.`),
      h('form', {
        className: 'pilot-form',
        noValidate: true,
        onSubmit: e => {
          e.preventDefault();
          void handleChangePassword(curInput.value, newInput.value, confirmInput.value, errEl, btn);
        },
      },
        h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-cur-pw' }, 'Current (temporary) password'), curInput),
        h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-new-pw' }, 'New password'), newInput),
        h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-confirm-pw' }, 'Confirm new password'), confirmInput),
        errEl,
        h('div', { className: 'pilot-row' }, btn, h('button', { type: 'button', onClick: () => void handleSignOut() }, 'Sign out'))
      )
    )
  );
}

function renderTopBar() {
  const person = app.session?.person;

  return h('header', { className: 'pilot-topbar' },
    h('div', { className: 'pilot-topbar-brand' },
      h('img', { className: 'pilot-emblem', src: '/assets/ruthless-divine-sovereign-v3.png', alt: 'RUTHLESS emblem' }),
      h('div', { className: 'pilot-brand-text' },
        h('strong', null, 'India Desk'),
        h('span', null, 'RUTHLESS × Ray · Pilot')
      )
    ),
    h('div', { className: 'pilot-topbar-cell' },
      h('span', { className: 'pilot-topbar-kicker' }, 'Signed in'),
      h('span', { className: 'pilot-topbar-val' },
        `${person?.name || 'Unknown'} `,
        h('span', { className: 'pilot-badge is-role' }, roleLabel(person?.role))
      )
    ),
    h('div', { className: 'pilot-topbar-cell is-expiry' },
      h('span', { className: 'pilot-topbar-kicker' }, 'Idle timeout'),
      h('span', { id: 'pilot-idle-expiry', className: 'pilot-topbar-val' }, idleExpiryText())
    ),
    h('div', { className: 'pilot-topbar-spacer' }),
    h('div', { className: 'pilot-topbar-actions' },
      h('button', {
        type: 'button',
        id: 'pilot-night-btn',
        'aria-pressed': String(app.nightOps),
        onClick: () => { setNightOps(!app.nightOps); render(); },
      }, 'Night Ops'),
      app.signIn === 'agency' ? null : h('button', {
        type: 'button',
        id: 'pilot-pw-btn',
        onClick: e => openPasswordModal(e.currentTarget),
      }, 'Password'),
      h('button', {
        type: 'button',
        id: 'pilot-signout-btn',
        onClick: () => void handleSignOut(),
      }, 'Sign out')
    )
  );
}

function renderAdminTabs() {
  const tabs = [
    { id: 'cases', label: 'Cases' },
    { id: 'people', label: 'People & access' },
    { id: 'activity', label: 'System activity' },
  ];
  return h('nav', { className: 'pilot-nav-tabs', 'aria-label': 'Admin workspace sections' },
    tabs.map(t => h('button', {
      type: 'button',
      'aria-current': app.screen === t.id ? 'page' : null,
      id: `pilot-admin-${t.id}`,
      onClick: async () => {
        if (app.screen === t.id) return;
        app.tempPasswordOnce = null;
        app.viewEpoch += 1;
        app.screen = t.id;
        if (t.id === 'people' && app.people.length === 0) await loadPeople();
        else if (t.id === 'activity' && app.systemActivity.length === 0) await loadSystemActivity();
        else if (t.id === 'cases') await loadCases();
        else render();
      },
    }, t.label))
  );
}

/* ==========================================================================
   Shared Case Queue
   ========================================================================== */
function filteredCases() {
  const f = app.queueFilters;
  const q = f.search.trim().toLowerCase();
  const myId = app.session?.person?.id;
  return app.cases.filter(c => {
    if (q && !`${c.title} ${c.id}`.toLowerCase().includes(q)) return false;
    if (f.state && c.state !== f.state) return false;
    if (f.kind === 'training' && !c.training) return false;
    if (f.kind === 'real' && c.training) return false;
    if (f.assignment === 'mine' && !(c.members || []).some(m => m.id === myId)) return false;
    if (f.assignment === 'awaiting_review' && !(c.state === 'in_review' && c.reviewBlocked !== 'own_work')) return false;
    if (f.assignment === 'own_work' && c.reviewBlocked !== 'own_work') return false;
    return true;
  });
}

function renderCaseQueue() {
  const wrap = h('section', { className: 'pilot-pane', 'aria-labelledby': 'pilot-queue-h' });
  const role = app.session?.person?.role;
  const head = h('div', { className: 'pilot-pane-head' },
    h('h2', { id: 'pilot-queue-h' }, `Shared case queue · ${app.cases.length}`),
    h('div', { className: 'pilot-row' },
      h('button', { type: 'button', onClick: () => void loadCases() }, 'Refresh queue'),
      role === 'analyst'
        ? h('button', { type: 'button', id: 'pilot-create-case-btn', className: 'primary', onClick: e => openCreateCaseDialog(e.currentTarget) }, 'New case')
        : null
    )
  );
  wrap.appendChild(head);

  const body = h('div', { className: 'pilot-pane-body' });

  const searchInput = h('input', {
    id: 'pilot-q-search',
    type: 'search',
    value: app.queueFilters.search,
    placeholder: 'Title or case ID',
    onInput: e => { app.queueFilters.search = e.target.value; updateQueueList(); },
  });
  const stateSelect = h('select', {
    id: 'pilot-q-state',
    onChange: e => { app.queueFilters.state = e.target.value; updateQueueList(); },
  },
    h('option', { value: '', selected: app.queueFilters.state === '' }, 'All states'),
    ['draft', 'in_review', 'changes_requested', 'approved'].map(st =>
      h('option', { value: st, selected: app.queueFilters.state === st }, stateLabel(st))
    )
  );
  const assignSelect = h('select', {
    id: 'pilot-q-assign',
    onChange: e => { app.queueFilters.assignment = e.target.value; updateQueueList(); },
  },
    h('option', { value: '', selected: app.queueFilters.assignment === '' }, 'All assignments'),
    h('option', { value: 'mine', selected: app.queueFilters.assignment === 'mine' }, 'Assigned to me'),
    h('option', { value: 'awaiting_review', selected: app.queueFilters.assignment === 'awaiting_review' }, 'In review (eligible)'),
    h('option', { value: 'own_work', selected: app.queueFilters.assignment === 'own_work' }, 'Own work (cannot review)')
  );
  const kindSelect = h('select', {
    id: 'pilot-q-kind',
    onChange: e => { app.queueFilters.kind = e.target.value; updateQueueList(); },
  },
    h('option', { value: '', selected: app.queueFilters.kind === '' }, 'Real & training'),
    h('option', { value: 'real', selected: app.queueFilters.kind === 'real' }, 'Real only'),
    h('option', { value: 'training', selected: app.queueFilters.kind === 'training' }, 'Training only')
  );

  body.appendChild(
    h('div', { className: 'pilot-toolbar' },
      h('div', { className: 'pilot-field is-grow' }, h('label', { for: 'pilot-q-search' }, 'Search'), searchInput),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-q-state' }, 'Review state'), stateSelect),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-q-assign' }, 'Assignment'), assignSelect),
      h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-q-kind' }, 'Case kind'), kindSelect)
    )
  );

  const listHost = h('div', { id: 'pilot-queue-results' });
  const updateQueueList = () => {
    clear(listHost);
    if (app.casesLoading) {
      listHost.appendChild(h('p', { className: 'muted', role: 'status' }, 'Loading cases…'));
      return;
    }
    if (app.casesError) {
      listHost.appendChild(
        h('div', { className: 'pilot-banner is-error', role: 'alert' },
          h('div', { className: 'pilot-banner-body' },
            h('strong', null, 'Could not load case queue'),
            app.casesError
          ),
          h('button', { type: 'button', onClick: () => void loadCases() }, 'Retry')
        )
      );
      return;
    }
    const items = filteredCases();
    if (!app.cases.length) {
      listHost.appendChild(
        h('div', { className: 'pilot-empty' },
          h('h3', null, 'No cases assigned yet'),
          h('p', { className: 'muted' }, role === 'analyst' ? 'Create a case to begin adding Ray evidence and drafting a brief.' : 'An admin can give you access to a case.')
        )
      );
      return;
    }
    if (!items.length) {
      listHost.appendChild(
        h('div', { className: 'pilot-empty' },
          h('h3', null, 'No cases match these filters'),
          h('button', {
            type: 'button',
            onClick: () => {
              app.queueFilters = { search: '', state: '', assignment: '', kind: '' };
              render();
            },
          }, 'Clear filters')
        )
      );
      return;
    }
    listHost.appendChild(
      h('div', { className: 'pilot-case-list' },
        items.map(c => {
          const members = (c.members || []).map(m => `${m.name} (${roleLabel(m.role)})`).join(', ') || 'None assigned';
          const hasDraftWaiting = Boolean(
            drafts.get(app.session?.person?.id, c.id, 'brief') ||
            drafts.get(app.session?.person?.id, c.id, 'review')
          );
          return h('article', { className: `pilot-case-row ${stateClass(c.state)}` },
            h('div', { className: 'pilot-case-main' },
              h('div', { className: 'pilot-row' },
                h('span', { className: `pilot-badge ${stateClass(c.state)}` }, stateLabel(c.state)),
                c.training ? h('span', { className: 'pilot-badge is-training' }, 'Training') : null,
                c.approvedRevision ? h('span', { className: 'pilot-badge is-approved' }, `Approved r${c.approvedRevision}`) : null,
                c.reviewBlocked === 'own_work' ? h('span', { className: 'pilot-badge is-changes' }, 'Own work · cannot review') : null,
                hasDraftWaiting ? h('span', { className: 'pilot-badge is-review' }, 'Unsaved text in memory') : null
              ),
              h('h3', { className: 'pilot-case-title' }, c.title),
              h('div', { className: 'pilot-case-meta' },
                h('span', null, `ID: ${c.id}`),
                h('span', null, `Rev ${c.revision}`),
                h('span', null, `Latest: ${actionLabel(c.lastChange)} · ${c.updatedBy?.name || 'Unknown'} · ${formatIst(c.updatedAt)}`),
                c.submission && c.state === 'in_review'
                  ? h('span', null, `Submission: ${c.submission.id} (${formatIst(c.submission.at)})`)
                  : null
              ),
              h('div', { className: 'pilot-field-help' }, `Assigned: ${members}`)
            ),
            h('button', {
              type: 'button',
              className: 'primary',
              onClick: () => void openCaseById(c.id),
            }, role === 'admin' ? 'Manage access' : 'Open case')
          );
        })
      )
    );
  };
  updateQueueList();
  activeQueueRefresh = updateQueueList;
  body.appendChild(listHost);
  wrap.appendChild(body);
  return wrap;
}

/* ==========================================================================
   Case Workspace (Analyst / Reviewer / Admin access-only)
   ========================================================================== */
function renderCaseScreen() {
  const container = h('div', { className: 'pilot-form' });
  const backRow = h('div', { className: 'pilot-row-between' },
    h('button', {
      type: 'button',
      id: 'pilot-back-queue',
      onClick: () => {
        stashUnsavedText();
        clearCaseMemory();
        app.screen = 'cases';
        void loadCases();
      },
    }, '← Back to case queue'),
    app.openCase
      ? h('button', {
          type: 'button',
          onClick: () => {
            stashUnsavedText();
            void openCaseById(app.openCase.id, { keepTab: true });
          },
        }, 'Refresh case')
      : null
  );
  container.appendChild(backRow);

  if (app.openCaseLoading) {
    container.appendChild(h('p', { className: 'muted', role: 'status' }, 'Loading case…'));
    return container;
  }
  if (app.openCaseError) {
    container.appendChild(
      h('div', { className: 'pilot-banner is-error', role: 'alert' },
        h('div', { className: 'pilot-banner-body' },
          h('strong', null, 'Could not open case'),
          app.openCaseError
        )
      )
    );
    return container;
  }
  if (!app.openCase) return container;

  const c = app.openCase;
  container.appendChild(renderCaseHeader(c));

  if (app.session?.person?.role === 'admin') {
    container.appendChild(renderAdminCaseAccess(c));
    return container;
  }

  if (app.conflict) container.appendChild(renderConflictBanner(app.conflict, c));
  if (app.outdatedDraft) container.appendChild(renderOutdatedDraftBanner(app.outdatedDraft, c));
  if (app.restoredFromSession) {
    container.appendChild(
      h('div', { className: 'pilot-banner is-ok', role: 'status' },
        h('div', { className: 'pilot-banner-body' },
          h('strong', null, 'Unsaved draft restored'),
          'Recovered your unsaved text. Review it and click Save draft to store it on the server.'
        ),
        h('button', {
          type: 'button',
          onClick: () => {
            app.draftBrief = normalizeBrief(c.brief);
            app.briefDirty = false;
            app.restoredFromSession = false;
            render();
          },
        }, 'Discard unsaved text')
      )
    );
  }

  const tabs = [
    { id: 'brief', label: 'Brief & review' },
    { id: 'evidence', label: `Evidence (${(c.evidence || []).length})` },
    { id: 'history', label: 'Revisions & history' },
    { id: 'export', label: 'Export' },
  ];
  const tablist = h('div', { className: 'pilot-nav-tabs', role: 'tablist', 'aria-label': 'Case views' });
  tabs.forEach((t, idx) => {
    tablist.appendChild(
      h('button', {
        type: 'button',
        role: 'tab',
        id: `pilot-tab-${t.id}`,
        'aria-selected': String(app.caseTab === t.id),
        'aria-controls': `pilot-panel-${t.id}`,
        tabIndex: app.caseTab === t.id ? 0 : -1,
        onClick: () => selectTab(t.id),
        onKeydown: e => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            let nextIdx = idx;
            if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
            if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
            if (e.key === 'Home') nextIdx = 0;
            if (e.key === 'End') nextIdx = tabs.length - 1;
            selectTab(tabs[nextIdx].id);
          }
        },
      }, t.label)
    );
  });
  function selectTab(id) {
    app.caseTab = id;
    render({ focusId: `pilot-tab-${id}` });
    if (id !== 'history') return;
    if (app.revisionsLoadedFor !== c.id) void loadRevisions(c.id);
    if (app.caseActivityLoadedFor !== c.id) void loadCaseActivity(c.id);
  }
  container.appendChild(tablist);

  const panel = h('div', {
    role: 'tabpanel',
    tabIndex: 0,
    id: `pilot-panel-${app.caseTab}`,
    'aria-labelledby': `pilot-tab-${app.caseTab}`,
  });
  if (app.caseTab === 'brief') panel.appendChild(renderBriefAndReviewTab(c));
  else if (app.caseTab === 'evidence') panel.appendChild(renderEvidenceTab(c));
  else if (app.caseTab === 'history') panel.appendChild(renderHistoryTab(c));
  else if (app.caseTab === 'export') panel.appendChild(renderExportTab(c));

  container.appendChild(panel);
  // Preserve tab-to-panel relationships without duplicating inactive case content.
  for (const tab of tabs) {
    if (tab.id !== app.caseTab) container.appendChild(h('div', {
      role: 'tabpanel', id: `pilot-panel-${tab.id}`, 'aria-labelledby': `pilot-tab-${tab.id}`, hidden: true,
    }));
  }
  return container;
}

function renderCaseHeader(c) {
  const members = (c.members || []).map(m => `${m.name} (${roleLabel(m.role)})`).join(', ') || 'None';
  return h('section', { className: 'pilot-case-head' },
    h('div', { className: 'pilot-row' },
      h('span', { className: `pilot-badge ${stateClass(c.state)}` }, stateLabel(c.state)),
      c.training ? h('span', { className: 'pilot-badge is-training' }, 'Training case · made-up records only') : null,
      c.approvedRevision ? h('span', { className: 'pilot-badge is-approved' }, `Approved revision ${c.approvedRevision}`) : null,
      c.reviewBlocked === 'own_work' ? h('span', { className: 'pilot-badge is-changes' }, 'Own work · cannot review') : null,
      h('span', { id: 'pilot-unsaved-badge', className: 'pilot-badge is-changes', hidden: !app.briefDirty }, 'Unsaved changes')
    ),
    h('h1', null, c.title),
    h('div', { className: 'pilot-kv-strip' },
      h('span', null, 'ID: ', h('strong', null, c.id)),
      h('span', null, 'Revision: ', h('strong', null, `r${c.revision}`)),
      h('span', null, 'Version: ', h('strong', null, c.version)),
      c.contentSha256 ? h('span', null, 'SHA-256: ', h('strong', { title: c.contentSha256 }, shortHash(c.contentSha256, 16))) : null,
      c.submission
        ? h('span', null, 'Submission: ', h('strong', null, `${c.submission.id} (r${c.submission.revision})`))
        : null,
      h('span', null, 'Updated: ', h('strong', null, `${formatIst(c.updatedAt)} · ${c.updatedBy?.name || 'Unknown'} (${actionLabel(c.lastChange)})`))
    ),
    h('p', { className: 'pilot-field-help' }, `Assigned: ${members}`)
  );
}

function renderConflictBanner(conflict, c) {
  const cur = conflict.current;
  return h('div', { className: 'pilot-banner is-warn', role: 'alert', id: 'pilot-conflict-banner' },
    h('div', { className: 'pilot-banner-body' },
      h('strong', null, conflict.accessOnly ? 'Case access changed — reload required' : 'Version conflict — nothing was saved'),
      h('p', null, conflict.message),
      conflict.accessOnly
        ? h('p', { className: 'pilot-field-help' }, 'The content and submission ID match what you had open. Reload to pick up the new version, then decide again.')
        : h('p', { className: 'pilot-field-help' }, 'Your unsaved text is kept on screen. Nothing is resent automatically. Reload the latest version to compare and decide again.'),
      cur ? h('div', { className: 'pilot-conflict-grid' },
        h('div', null, 'Open version: ', h('strong', null, c.version)),
        h('div', null, 'Current version: ', h('strong', null, cur.version || 'Unknown')),
        h('div', null, 'Current state: ', h('strong', null, stateLabel(cur.state))),
        h('div', null, 'Current revision: ', h('strong', null, `r${cur.revision}`)),
        h('div', null, 'Submission: ', h('strong', null, cur.submissionId || 'None')),
        h('div', null, 'Last change: ', h('strong', null, `${actionLabel(cur.lastChange)} · ${cur.updatedBy?.name || 'Unknown'} · ${formatIst(cur.updatedAt)}`))
      ) : null
    ),
    h('div', { className: 'pilot-banner-actions' },
      conflict.source === 'brief' && app.briefDirty
        ? h('button', {
            type: 'button',
            className: 'pilot-btn-warn',
            onClick: () => void reloadAfterConflict({ keepUnsavedBrief: true }),
          }, 'Reload & keep my unsaved text')
        : null,
      h('button', {
        type: 'button',
        className: 'primary',
        onClick: () => void reloadAfterConflict({ keepUnsavedBrief: false }),
      }, 'Reload latest case')
    )
  );
}

function renderOutdatedDraftBanner(entry, c) {
  return h('div', { className: 'pilot-banner is-warn', role: 'alert', id: 'pilot-outdated-draft-banner' },
    h('div', { className: 'pilot-banner-body' },
      h('strong', null, 'Outdated unsaved draft held in memory'),
      h('p', null, `Your unsaved brief text was based on version ${entry.version}, but this case is now at version ${c.version} (r${c.revision}, ${stateLabel(c.state)}, last changed by ${c.updatedBy?.name || 'Unknown'} at ${formatIst(c.updatedAt)}).`),
      h('p', { className: 'pilot-field-help' }, 'Nothing was overwritten automatically. Inspect the current case first, then choose whether to apply your unsaved text onto the current draft or discard it.')
    ),
    h('div', { className: 'pilot-banner-actions' },
      hasAction(c, 'save_brief')
        ? h('button', {
            type: 'button',
            className: 'pilot-btn-warn',
            onClick: () => {
              app.draftBrief = normalizeBrief(entry.payload);
              app.briefDirty = !briefsEqual(app.draftBrief, c.brief);
              drafts.remove(app.session.person.id, c.id, 'brief');
              app.outdatedDraft = null;
              setNotice('warn', 'Applied unsaved text to current form', 'Check against the latest revision and click Save draft when ready.');
              render();
            },
          }, 'Load unsaved text into editor')
        : null,
      h('button', {
        type: 'button',
        onClick: () => {
          drafts.remove(app.session.person.id, c.id, 'brief');
          app.outdatedDraft = null;
          render();
        },
      }, 'Discard outdated draft')
    )
  );
}

function renderBriefAndReviewTab(c) {
  const canEdit = hasAction(c, 'save_brief');
  const canSubmit = hasAction(c, 'submit');
  const canWithdraw = hasAction(c, 'withdraw');
  const canReview = hasAction(c, 'review');
  const canReopen = hasAction(c, 'reopen');

  const brief = app.draftBrief || normalizeBrief(c.brief);
  const evidence = Array.isArray(c.evidence) ? c.evidence : [];

  const leftPane = h('section', { className: 'pilot-pane' },
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, `Brief · revision ${c.revision}`),
      h('span', { className: 'pilot-mono' }, canEdit ? 'Editable draft' : 'Read-only')
    )
  );
  // A revision being sent for review cannot take more edits, so the editor pauses until the reply.
  const leftBody = h('div', { className: 'pilot-pane-body', inert: app.actionBusy === 'submit' });

  const markDirty = () => {
    app.briefDirty = !briefsEqual(brief, c.brief);
    const badge = document.getElementById('pilot-unsaved-badge');
    if (badge) badge.hidden = !app.briefDirty;
  };

  if (canEdit) {
    const titleField = h('input', {
      id: 'pilot-brief-title',
      type: 'text',
      value: brief.title,
      onInput: e => { brief.title = e.target.value; markDirty(); },
    });
    const qField = h('textarea', {
      id: 'pilot-brief-question',
      rows: 2,
      value: brief.question,
      onInput: e => { brief.question = e.target.value; markDirty(); },
    });
    leftBody.appendChild(
      h('div', { className: `pilot-field${app.briefFieldErrors.title ? ' has-error' : ''}` },
        h('label', { for: 'pilot-brief-title' }, 'Brief title'),
        titleField,
        app.briefFieldErrors.title ? h('p', { className: 'pilot-field-error', role: 'alert' }, app.briefFieldErrors.title) : null
      )
    );
    leftBody.appendChild(
      h('div', { className: `pilot-field${app.briefFieldErrors.question ? ' has-error' : ''}` },
        h('label', { for: 'pilot-brief-question' }, 'Research question'),
        qField,
        app.briefFieldErrors.question ? h('p', { className: 'pilot-field-error', role: 'alert' }, app.briefFieldErrors.question) : null
      )
    );

    const findingsHead = h('div', { className: 'pilot-row-between' },
      h('h3', { className: 'pilot-mono' }, `Findings (${brief.findings.length}/${MAX_FINDINGS})`),
      h('button', {
        type: 'button',
        disabled: brief.findings.length >= MAX_FINDINGS,
        onClick: () => {
          brief.findings.push({
            text: '',
            citations: evidence[0] ? [{ evidenceId: evidence[0].id, relation: 'Supports' }] : [],
          });
          markDirty();
          render();
        },
      }, '+ Add finding')
    );
    leftBody.appendChild(findingsHead);
    if (app.briefFieldErrors.findings) {
      leftBody.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.briefFieldErrors.findings));
    }
    if (app.briefFieldErrors.citations) {
      leftBody.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.briefFieldErrors.citations));
    }

    brief.findings.forEach((f, fIdx) => {
      const card = h('div', { className: 'pilot-finding-card' },
        h('div', { className: 'pilot-row-between' },
          h('span', { className: 'pilot-mono' }, `Finding ${fIdx + 1}`),
          h('button', {
            type: 'button',
            className: 'pilot-btn-danger',
            'aria-label': `Remove finding ${fIdx + 1}`,
            onClick: () => {
              brief.findings.splice(fIdx, 1);
              markDirty();
              render();
            },
          }, 'Remove')
        ),
        h('div', { className: 'pilot-field' },
          h('label', { for: `pilot-finding-text-${fIdx}` }, `Finding ${fIdx + 1} text`),
          h('textarea', {
            id: `pilot-finding-text-${fIdx}`,
            rows: 3,
            value: f.text,
            onInput: e => { f.text = e.target.value; markDirty(); },
          })
        ),
        h('div', { className: 'pilot-row-between' },
          h('span', { className: 'pilot-mono' }, `Citations (${f.citations.length})`),
          h('button', {
            type: 'button',
            disabled: evidence.length === 0,
            onClick: () => {
              // The server refuses the same record twice in one finding, so start with one not cited yet.
              const unused = evidence.find(ev => !f.citations.some(cit => cit.evidenceId === ev.id));
              f.citations.push({ evidenceId: (unused || evidence[0]).id, relation: 'Supports' });
              markDirty();
              render();
            },
          }, '+ Add citation')
        ),
        f.citations.length === 0
          ? h('p', { className: 'pilot-field-error' }, 'Every finding requires at least one citation before submitting.')
          : f.citations.map((cit, cIdx) =>
              h('div', { className: 'pilot-citation-row' },
                h('select', {
                  'aria-label': `Finding ${fIdx + 1} citation ${cIdx + 1} evidence`,
                  onChange: e => { cit.evidenceId = e.target.value; markDirty(); },
                },
                  evidence.map(ev =>
                    h('option', { value: ev.id, selected: cit.evidenceId === ev.id },
                      `${ev.id} · ${(ev.original?.publisher || 'Unknown')} — ${(ev.original?.title || '').slice(0, 44)}`
                    )
                  )
                ),
                h('select', {
                  'aria-label': `Finding ${fIdx + 1} citation ${cIdx + 1} relation`,
                  onChange: e => { cit.relation = e.target.value; markDirty(); },
                },
                  RELATION_OPTIONS.map(rel => h('option', { value: rel, selected: cit.relation === rel }, rel))
                ),
                h('button', {
                  type: 'button',
                  'aria-label': `Remove citation ${cIdx + 1} from finding ${fIdx + 1}`,
                  onClick: () => {
                    f.citations.splice(cIdx, 1);
                    markDirty();
                    render();
                  },
                }, '×')
              )
            )
      );
      leftBody.appendChild(card);
    });

    leftBody.appendChild(
      h('div', { className: `pilot-field${app.briefFieldErrors.judgment ? ' has-error' : ''}` },
        h('label', { for: 'pilot-brief-judgment' }, 'Overall judgment'),
        h('textarea', {
          id: 'pilot-brief-judgment',
          rows: 3,
          value: brief.judgment,
          onInput: e => { brief.judgment = e.target.value; markDirty(); },
        }),
        app.briefFieldErrors.judgment ? h('p', { className: 'pilot-field-error', role: 'alert' }, app.briefFieldErrors.judgment) : null
      )
    );
    leftBody.appendChild(
      h('div', { className: 'pilot-field' },
        h('label', { for: 'pilot-brief-confidence' }, 'Confidence level'),
        h('select', {
          id: 'pilot-brief-confidence',
          onChange: e => { brief.confidence = e.target.value; markDirty(); },
        },
          CONFIDENCE_OPTIONS.map(opt => h('option', { value: opt, selected: brief.confidence === opt }, opt))
        )
      )
    );
    leftBody.appendChild(
      h('div', { className: `pilot-field${app.briefFieldErrors.uncertainty ? ' has-error' : ''}` },
        h('label', { for: 'pilot-brief-uncertainty' }, 'Uncertainty & limitations'),
        h('textarea', {
          id: 'pilot-brief-uncertainty',
          rows: 3,
          value: brief.uncertainty,
          onInput: e => { brief.uncertainty = e.target.value; markDirty(); },
        }),
        app.briefFieldErrors.uncertainty ? h('p', { className: 'pilot-field-error', role: 'alert' }, app.briefFieldErrors.uncertainty) : null
      )
    );

    for (const group of leftBody.querySelectorAll('.pilot-field.has-error')) {
      const control = group.querySelector('input, textarea');
      const error = group.querySelector('.pilot-field-error');
      error.id = `${control.id}-error`;
      control.setAttribute('aria-invalid', 'true');
      control.setAttribute('aria-describedby', error.id);
    }
    if (app.actionError && (app.actionError.target === 'brief' || app.actionError.target === 'submit')) {
      leftBody.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.actionError.message));
    }

    leftBody.appendChild(
      h('div', { className: 'pilot-row' },
        h('button', {
          type: 'button',
          id: 'pilot-save-brief-btn',
          className: 'primary',
          disabled: app.actionBusy,
          onClick: () => void saveBrief(),
        }, app.actionBusy ? 'Saving…' : 'Save draft'),
        canSubmit
          ? h('button', {
              type: 'button',
              id: 'pilot-submit-case-btn',
              disabled: app.actionBusy,
              onClick: () => void submitCase(),
            }, 'Send for review')
          : null
      )
    );
  } else {
    leftBody.appendChild(renderReadOnlyBrief(c.brief, evidence));
    if (canWithdraw) {
      if (app.actionError && app.actionError.target === 'withdraw') {
        leftBody.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.actionError.message));
      }
      leftBody.appendChild(
        h('div', { className: 'pilot-row' },
          h('button', {
            type: 'button',
            id: 'pilot-withdraw-btn',
            className: 'pilot-btn-warn',
            disabled: app.actionBusy,
            onClick: () => void withdrawCase(),
          }, 'Withdraw submission')
        )
      );
    }
  }

  if (canReopen) {
    leftBody.appendChild(
      h('div', { className: 'pilot-finding-card' },
        h('h3', { className: 'pilot-mono' }, 'Reopen approved case'),
        h('p', { className: 'pilot-field-help' }, `Approved revision ${c.approvedRevision} stays on record. Reopening returns the case to Draft so new edits can be reviewed.`),
        h('div', { className: 'pilot-field' },
          h('label', { for: 'pilot-reopen-reason' }, 'Reason for reopening'),
          h('input', {
            id: 'pilot-reopen-reason',
            type: 'text',
            value: app.reopenReason,
            placeholder: 'New publisher correction or follow-up question',
            onInput: e => { app.reopenReason = e.target.value; },
          })
        ),
        app.reopenError ? h('p', { className: 'pilot-field-error', role: 'alert' }, app.reopenError) : null,
        h('button', {
          type: 'button',
          id: 'pilot-reopen-btn',
          className: 'pilot-btn-warn',
          disabled: app.actionBusy,
          onClick: () => void reopenCase(),
        }, 'Reopen case')
      )
    );
  }

  leftPane.appendChild(leftBody);

  // Right column: Reviewer decision panel + Review history
  const rightPane = h('div', { className: 'pilot-form' });
  if (canReview) {
    const revCard = h('section', { className: 'pilot-pane', 'aria-labelledby': 'pilot-review-h' },
      h('div', { className: 'pilot-pane-head' },
        h('h2', { id: 'pilot-review-h' }, 'Reviewer decision'),
        h('span', { className: 'pilot-badge is-review' }, `r${c.submission?.revision || c.revision}`)
      ),
      h('div', { className: 'pilot-pane-body' },
        h('p', { className: 'pilot-field-help pilot-mono pilot-break' }, `Submission ${c.submission?.id || 'Unavailable'} · SHA-256 ${shortHash(c.contentSha256, 20)}`),
        h('fieldset', { className: 'pilot-radio-group' },
          h('legend', null, 'Decision'),
          h('label', { className: 'pilot-checkline' },
            h('input', {
              type: 'radio',
              name: 'pilot-decision',
              value: 'approve',
              checked: app.reviewDraft.decision === 'approve',
              onChange: () => { app.reviewDraft.decision = 'approve'; },
            }),
            h('span', null, 'Approve this revision')
          ),
          h('label', { className: 'pilot-checkline' },
            h('input', {
              type: 'radio',
              name: 'pilot-decision',
              value: 'request_changes',
              checked: app.reviewDraft.decision === 'request_changes',
              onChange: () => { app.reviewDraft.decision = 'request_changes'; },
            }),
            h('span', null, 'Request changes (written feedback required)')
          )
        ),
        h('div', { className: 'pilot-field' },
          h('label', { for: 'pilot-review-feedback' }, 'Reviewer feedback'),
          h('textarea', {
            id: 'pilot-review-feedback',
            rows: 3,
            value: app.reviewDraft.feedback,
            placeholder: 'Note gaps, attribution checks, or why changes are requested.',
            onInput: e => { app.reviewDraft.feedback = e.target.value; },
          })
        ),
        h('label', { className: 'pilot-checkline is-ack' },
          h('input', {
            id: 'pilot-review-sources',
            type: 'checkbox',
            checked: app.reviewDraft.sourcesConsidered,
            onChange: e => { app.reviewDraft.sourcesConsidered = e.target.checked; },
          }),
          h('span', null, 'I checked the cited evidence records, original links, access notes, and uncertainty statement.')
        ),
        app.reviewError ? h('p', { className: 'pilot-field-error', role: 'alert' }, app.reviewError) : null,
        h('button', {
          type: 'button',
          id: 'pilot-review-submit-btn',
          className: 'primary',
          disabled: app.actionBusy,
          onClick: () => void submitReview(),
        }, 'Submit review decision')
      )
    );
    rightPane.appendChild(revCard);
  } else if (c.reviewBlocked === 'own_work') {
    rightPane.appendChild(
      h('div', { className: 'pilot-banner is-warn' },
        h('div', { className: 'pilot-banner-body' },
          h('strong', null, 'Cannot review your own work'),
          'You created, edited, or contributed evidence to this case. Another reviewer must approve or request changes.'
        )
      )
    );
  }

  const reviews = Array.isArray(c.reviews) ? c.reviews : [];
  rightPane.appendChild(
    h('section', { className: 'pilot-pane' },
      h('div', { className: 'pilot-pane-head' },
        h('h3', null, `Review decisions (${reviews.length})`)
      ),
      h('div', { className: 'pilot-pane-body' },
        reviews.length === 0
          ? h('p', { className: 'muted' }, 'No review decisions recorded yet.')
          : reviews.map(r =>
              h('article', { className: `pilot-review-card${r.decision === 'request_changes' ? ' is-changes' : ''}` },
                h('div', { className: 'pilot-row-between' },
                  h('span', { className: `pilot-badge ${r.decision === 'approve' ? 'is-approved' : 'is-changes'}` },
                    r.decision === 'approve' ? 'Approved' : 'Changes requested'
                  ),
                  h('span', { className: 'pilot-mono' }, `r${r.revision} · ${r.submissionId}`)
                ),
                r.feedback ? h('p', null, r.feedback) : h('p', { className: 'muted' }, 'No written note attached.'),
                h('span', { className: 'pilot-field-help' }, `${r.by?.name || 'Reviewer'} · ${formatIst(r.at)}`)
              )
            )
      )
    )
  );

  return h('div', { className: 'pilot-split' }, leftPane, rightPane);
}

function renderReadOnlyBrief(brief, evidence) {
  const b = normalizeBrief(brief);
  const evMap = new Map((evidence || []).map(ev => [ev.id, ev]));
  return h('div', { className: 'pilot-form' },
    h('div', null,
      h('span', { className: 'pilot-topbar-kicker' }, 'Title'),
      h('p', null, h('strong', null, b.title || 'Untitled'))
    ),
    h('div', null,
      h('span', { className: 'pilot-topbar-kicker' }, 'Research question'),
      h('p', null, b.question || 'Not recorded')
    ),
    h('div', null,
      h('span', { className: 'pilot-topbar-kicker' }, `Findings (${b.findings.length})`),
      b.findings.length === 0
        ? h('p', { className: 'muted' }, 'No findings recorded yet.')
        : h('div', { className: 'pilot-form' },
            b.findings.map((f, idx) =>
              h('div', { className: 'pilot-finding-card' },
                h('strong', { className: 'pilot-mono' }, `Finding ${idx + 1}`),
                h('p', null, f.text),
                h('div', { className: 'pilot-row' },
                  f.citations.map(cit => {
                    const ev = evMap.get(cit.evidenceId);
                    return h('span', { className: 'pilot-badge' },
                      `${cit.relation} · ${cit.evidenceId}${ev?.original?.publisher ? ` (${ev.original.publisher})` : ''}`
                    );
                  })
                )
              )
            )
          )
    ),
    h('div', null,
      h('span', { className: 'pilot-topbar-kicker' }, 'Overall judgment'),
      h('p', null, b.judgment || 'Not recorded')
    ),
    h('div', { className: 'pilot-row' },
      h('span', { className: 'pilot-topbar-kicker' }, 'Confidence:'),
      h('span', { className: 'pilot-badge' }, b.confidence)
    ),
    h('div', null,
      h('span', { className: 'pilot-topbar-kicker' }, 'Uncertainty & limitations'),
      h('p', null, b.uncertainty || 'Not recorded')
    )
  );
}

/** What live Ray said about a record that came from a file. The file's own details above stay as they arrived. */
function renderLiveCheck(ev, check) {
  const when = `${formatIst(check.at)} · ${check.by?.name || 'Unknown'}`;
  if (check.result === 'confirmed') {
    return h('div', { className: 'pilot-correction-item' },
      h('strong', null, `Source confirmed by live Ray · ${when}: `),
      'Ray lists this record with the same source details as the file.'
    );
  }
  const shown = value => (value === '' || value === null || value === undefined ? 'none' : String(value));
  return h('div', { className: 'pilot-banner is-error pilot-live-check' },
    h('div', { className: 'pilot-banner-body' },
      h('strong', null, `Ray lists different source details · ${when}`),
      h('p', null, 'The file’s details are kept as they arrived. Review the difference before relying on this record.'),
      h('dl', { className: 'pilot-ev-grid' },
        (check.differences || []).map(name => h('div', null,
          h('dt', null, SOURCE_FIELD_LABELS[name] || name),
          h('dd', { className: 'pilot-break' }, `File: ${shown(ev.original?.[name])}`),
          h('dd', { className: 'pilot-break' }, `Ray: ${shown(check.record?.[name])}`)
        ))
      )
    )
  );
}

function renderEvidenceTab(c) {
  const wrap = h('section', { className: 'pilot-pane' });
  const canAdd = hasAction(c, 'add_evidence');
  const canCorrect = hasAction(c, 'correct_evidence');
  const evidence = Array.isArray(c.evidence) ? c.evidence : [];
  const groupCounts = computeOriginGroups(evidence, c);
  const rayUrl = buildRayUrl(app.rayPort);

  wrap.appendChild(
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, `Evidence records (${evidence.length})`),
      h('div', { className: 'pilot-row' },
        rayUrl
          ? h('a', { href: rayUrl, target: '_blank', rel: 'noopener noreferrer', className: 'pilot-inline-link' }, 'Open Ray globe ↗')
          : null,
        canAdd
          ? h('button', { type: 'button', id: 'pilot-add-ray-btn', className: 'primary', onClick: e => void openRayImportDialog(e.currentTarget) }, 'Add from Ray')
          : null,
        canAdd
          ? h('button', { type: 'button', id: 'pilot-add-file-btn', onClick: e => openFileImportDialog(e.currentTarget) }, 'Add from JSON file')
          : null
      )
    )
  );

  const body = h('div', { className: 'pilot-pane-body' });

  if (app.lastIntake) {
    const { added = [], alreadyHeld = [], missing = [], method } = app.lastIntake;
    body.appendChild(
      h('div', { className: 'pilot-banner is-ok', role: 'status' },
        h('div', { className: 'pilot-banner-body' },
          h('strong', null, `Latest intake (${method === 'file' ? 'JSON file' : 'Ray feed'})`),
          `Added: ${added.length} · Already held (skipped): ${alreadyHeld.length}${missing.length ? ` · Missing from Ray: ${missing.join(', ')}` : ''}`
        ),
        h('button', { type: 'button', onClick: () => { app.lastIntake = null; render(); } }, 'Dismiss')
      )
    );
  }

  if (evidence.length === 0) {
    body.appendChild(
      h('div', { className: 'pilot-empty' },
        h('h3', null, 'No evidence added yet'),
        h('p', { className: 'muted' }, canAdd ? 'Add public India reports from Ray or upload a Ray export JSON file.' : 'No evidence records are held in this revision.')
      )
    );
    wrap.appendChild(body);
    return wrap;
  }

  const list = h('div', { className: 'pilot-evidence-list' });
  for (const ev of evidence) {
    const orig = ev.original || {};
    const check = latestLiveCheck(c, ev.id);
    const official = isOfficialEvidence(ev, check);
    const shared = isSharedOrigin(ev, groupCounts, check);
    const url = safeHttpUrl(orig.url);
    const intake = ev.intake || {};
    const corrections = Array.isArray(ev.corrections) ? ev.corrections : [];
    const curOrigin = ev.origin || {};

    const card = h('article', {
      className: `pilot-ev-card${official ? ' is-official' : ''}${shared ? ' is-shared' : ''}`,
    },
      h('div', { className: 'pilot-row-between' },
        h('div', { className: 'pilot-row' },
          h('span', { className: 'pilot-badge' }, ev.id),
          h('span', { className: `pilot-badge${official ? ' is-official' : ''}` }, evidenceRoleLabel(ev, check)),
          orig.synthetic ? h('span', { className: 'pilot-badge is-training' }, 'Training') : null,
          shared ? h('span', { className: 'pilot-badge is-changes' }, `Shared origin (${sharedOriginCount(ev, groupCounts, check)} records)`) : null,
          h('span', { className: `pilot-badge${intake.method !== 'file' || check?.result === 'confirmed' ? ' is-approved' : check ? ' is-error' : ' is-changes'}` },
            intake.method !== 'file' ? 'Ray feed'
              : !check ? 'File import · unverified origin'
                : check.result === 'confirmed' ? 'File import · source confirmed by Ray' : 'File import · Ray differs'
          ),
          ev.replaces ? h('span', { className: 'pilot-badge is-changes' }, `Replaces ${ev.replaces}`) : null,
          ev.replacedBy ? h('span', { className: 'pilot-badge is-changes' }, `Updated by ${ev.replacedBy}`) : null
        ),
        canCorrect
          ? h('button', { type: 'button', onClick: e => openCorrectOriginDialog(ev, e.currentTarget) }, 'Correct origin')
          : null
      ),
      h('h3', { className: 'pilot-case-title' }, orig.title || orig.externalRecordId || ev.id),
      h('blockquote', { className: 'pilot-ev-excerpt' }, orig.excerpt || 'No excerpt recorded.'),
      h('dl', { className: 'pilot-ev-grid' },
        h('div', null, h('dt', null, 'Publisher'), h('dd', null, orig.publisher || 'Unavailable')),
        h('div', null, h('dt', null, 'Original origin basis'), h('dd', null, orig.originBasis || 'Not established')),
        h('div', null, h('dt', null, 'Current origin'), h('dd', null, `${curOrigin.group || 'Unresolved'} (${curOrigin.basis || 'Not established'})`)),
        h('div', null, h('dt', null, 'Reported (date only)'), h('dd', { className: 'pilot-mono' }, orig.reportedAt || 'Unavailable')),
        h('div', null, h('dt', null, 'Recorded (date only)'), h('dd', { className: 'pilot-mono' }, orig.recordedAt || 'Unavailable')),
        h('div', null, h('dt', null, 'Captured into case'), h('dd', { className: 'pilot-mono' }, `${formatIst(intake.at)} · ${intake.by?.name || 'Unknown'} (r${intake.revision})`)),
        h('div', null, h('dt', null, 'Locator'), h('dd', null, orig.locator || 'Unavailable')),
        h('div', null, h('dt', null, 'External record ID'), h('dd', { className: 'pilot-mono' }, orig.externalRecordId || 'Unavailable')),
        h('div', null,
          h('dt', null, 'Original source link'),
          h('dd', null,
            url
              ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', className: 'pilot-break' }, `${url} ↗`)
              : 'No URL recorded'
          )
        )
      ),
      h('div', { className: 'pilot-field-help pilot-break' },
        h('strong', null, 'Access & timestamp note: '),
        orig.accessNote || 'Unavailable'
      ),
      orig.revisionNote
        ? h('div', { className: 'pilot-field-help' }, h('strong', null, 'Revision note: '), orig.revisionNote)
        : null,
      check ? renderLiveCheck(ev, check) : null,
      corrections.length > 0
        ? h('div', { className: 'pilot-form' },
            corrections.map(fix =>
              h('div', { className: 'pilot-correction-item' },
                h('strong', null, `Origin correction (r${fix.revision}) · ${fix.by?.name || 'Unknown'} · ${formatIst(fix.at)}: `),
                `${fix.reason} (${fix.from?.group || 'none'} / ${fix.from?.basis || ''} → ${fix.to?.group || 'none'} / ${fix.to?.basis || ''})`
              )
            )
          )
        : null
    );
    list.appendChild(card);
  }
  body.appendChild(list);
  wrap.appendChild(body);
  return wrap;
}

function renderHistoryTab(c) {
  const wrap = h('div', { className: 'pilot-form' });

  // Revisions table
  const revPane = h('section', { className: 'pilot-pane' },
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, `Revisions (${app.revisions.length})`),
      h('button', { type: 'button', onClick: () => void loadRevisions(c.id) }, 'Refresh')
    )
  );
  const revBody = h('div', { className: 'pilot-pane-body' });
  if (app.revisionsError) {
    revBody.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.revisionsError));
  } else if (app.revisions.length === 0) {
    revBody.appendChild(h('p', { className: 'muted' }, 'No revisions loaded yet.'));
  } else {
    revBody.appendChild(
      h('div', { className: 'pilot-table-wrap' },
        h('table', { className: 'pilot-table' },
          h('thead', null,
            h('tr', null,
              h('th', null, 'Rev'),
              h('th', null, 'Change'),
              h('th', null, 'Review status'),
              h('th', null, 'By'),
              h('th', null, 'Time (IST)'),
              h('th', null, 'SHA-256'),
              h('th', null, 'Inspect')
            )
          ),
          h('tbody', null,
            app.revisions.map(r =>
              h('tr', null,
                h('td', { className: 'pilot-mono' }, `r${r.revision}`),
                h('td', null, r.change || 'Update'),
                h('td', null,
                  h('span', { className: `pilot-badge ${r.reviewStatus === 'approved' ? 'is-approved' : r.reviewStatus === 'changes_requested' ? 'is-changes' : r.reviewStatus === 'in_review' ? 'is-review' : ''}` },
                    reviewStatusLabel(r.reviewStatus)
                  )
                ),
                h('td', null, r.by?.name || 'Unknown'),
                h('td', { className: 'pilot-mono' }, formatIst(r.at)),
                h('td', { className: 'pilot-mono', title: r.contentSha256 }, shortHash(r.contentSha256, 12)),
                h('td', null,
                  h('button', { type: 'button', onClick: () => void inspectRevision(c.id, r.revision) }, 'Inspect')
                )
              )
            )
          )
        )
      )
    );
  }
  if (app.inspectedRevision) {
    const ir = app.inspectedRevision;
    revBody.appendChild(
      h('div', { className: 'pilot-finding-card' },
        h('div', { className: 'pilot-row-between' },
          h('strong', { className: 'pilot-mono' }, `Read-only snapshot · r${ir.revision} (${reviewStatusLabel(ir.reviewStatus)}) · ${shortHash(ir.contentSha256, 16)}`),
          h('button', { type: 'button', onClick: () => { app.inspectedRevision = null; render(); } }, 'Close snapshot')
        ),
        renderReadOnlyBrief(ir.brief, ir.evidence)
      )
    );
  }
  revPane.appendChild(revBody);
  wrap.appendChild(revPane);

  // Case activity log (paginated newest 100)
  const actPane = h('section', { className: 'pilot-pane' },
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, `Case activity (${app.caseActivity.length})`),
      h('button', { type: 'button', onClick: () => void loadCaseActivity(c.id) }, 'Refresh')
    )
  );
  const actBody = h('div', { className: 'pilot-pane-body' });
  if (app.caseActivityError) {
    actBody.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.caseActivityError));
  } else if (app.caseActivity.length === 0) {
    actBody.appendChild(h('p', { className: 'muted' }, 'No activity events recorded yet.'));
  } else {
    actBody.appendChild(renderActivityTable(app.caseActivity));
    if (app.caseActivityNextBefore !== null) {
      actBody.appendChild(
        h('button', {
          type: 'button',
          onClick: () => void loadCaseActivity(c.id, { before: app.caseActivityNextBefore }),
        }, 'Load older events')
      );
    }
  }
  actPane.appendChild(actBody);
  wrap.appendChild(actPane);

  return wrap;
}

function renderActivityTable(events) {
  return h('div', { className: 'pilot-table-wrap' },
    h('table', { className: 'pilot-table' },
      h('thead', null,
        h('tr', null,
          h('th', null, '#'),
          h('th', null, 'Time (IST)'),
          h('th', null, 'Action'),
          h('th', null, 'By'),
          h('th', null, 'Rev / Sub'),
          h('th', null, 'Summary')
        )
      ),
      h('tbody', null,
        events.map(ev =>
          h('tr', null,
            h('td', { className: 'pilot-mono' }, ev.seq),
            h('td', { className: 'pilot-mono' }, formatIst(ev.at)),
            h('td', null, h('span', { className: 'pilot-badge' }, actionLabel(ev.action))),
            h('td', null, ev.by?.name || 'System / anonymous'),
            h('td', { className: 'pilot-mono' }, [ev.revision ? `r${ev.revision}` : '', ev.submissionId || ''].filter(Boolean).join(' · ') || '—'),
            h('td', null, ev.summary || '', ev.reason ? h('p', { className: 'pilot-field-help' }, `Reason: ${ev.reason}`) : null)
          )
        )
      )
    )
  );
}

function renderExportTab(c) {
  const revNums = Array.from({ length: Math.max(1, c.revision || 1) }, (_, i) => c.revision - i);
  const chosenRev = Number(app.exportState.revision || c.approvedRevision || c.revision);
  const isApprovedRev = c.approvedRevision === chosenRev;

  return h('section', { className: 'pilot-pane' },
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, 'Export brief & citations'),
      c.approvedRevision
        ? h('span', { className: 'pilot-badge is-approved' }, `Latest approved: r${c.approvedRevision}`)
        : h('span', { className: 'pilot-badge is-changes' }, 'No approved revision yet')
    ),
    h('div', { className: 'pilot-pane-body' },
      h('div', { className: 'pilot-toolbar' },
        h('div', { className: 'pilot-field' },
          h('label', { for: 'pilot-exp-rev' }, 'Revision to export'),
          h('select', {
            id: 'pilot-exp-rev',
            onChange: e => {
              app.exportState.revision = e.target.value;
              app.exportState.notApproved = null;
              app.exportState.error = null;
              render();
            },
          },
            revNums.map(n =>
              h('option', { value: n, selected: n === chosenRev },
                `Revision ${n}${n === c.approvedRevision ? ' (Approved)' : n === c.revision ? ' (Newest)' : ''}`
              )
            )
          )
        ),
        h('div', { className: 'pilot-field' },
          h('label', { for: 'pilot-exp-fmt' }, 'Format'),
          h('select', {
            id: 'pilot-exp-fmt',
            onChange: e => {
              app.exportState.format = e.target.value;
              app.exportState.notApproved = null;
              render();
            },
          },
            h('option', { value: 'json', selected: app.exportState.format === 'json' }, 'JSON (exact records unchanged)'),
            h('option', { value: 'markdown', selected: app.exportState.format === 'markdown' }, 'Markdown (readable brief)')
          )
        )
      ),
      h('div', { className: 'pilot-export-grid' },
        h('div', { className: 'pilot-export-box is-approved' },
          h('div', { className: 'pilot-row' },
            h('span', { className: 'pilot-badge is-approved' }, 'Approved brief'),
            h('span', { className: 'pilot-mono' }, `r${chosenRev}`)
          ),
          h('p', { className: 'muted' }, 'Includes approval metadata, content SHA-256, every citation, and exact source records. The server refuses unapproved revisions on this route.'),
          isApprovedRev && c.state !== 'approved'
            ? h('p', { className: 'pilot-field-help' }, `Note: this case was reopened (now ${stateLabel(c.state)}, newest r${c.revision}). The export still marks r${chosenRev} as approved and records caseAtExport.`)
            : null,
          !isApprovedRev
            ? h('p', { className: 'pilot-field-help' }, `r${chosenRev} is not currently marked approved. Clicking below checks the server and refuses unapproved downloads.`)
            : null,
          h('button', {
            type: 'button',
            id: 'pilot-export-approved-btn',
            className: 'primary',
            onClick: () => void downloadExport({ working: false }),
          }, `Download r${chosenRev} (${app.exportState.format.toUpperCase()}) · approved only`)
        ),
        h('div', { className: 'pilot-export-box is-working' },
          h('div', { className: 'pilot-row' },
            h('span', { className: 'pilot-badge is-changes' }, 'Working copy · NOT APPROVED'),
            h('span', { className: 'pilot-mono' }, `r${chosenRev}`)
          ),
          h('p', { className: 'muted' }, 'Clearly stamped "WORKING COPY, NOT APPROVED" at the top, approval: null, and -NOT-APPROVED in the filename. Never share as an approved brief.'),
          h('button', {
            type: 'button',
            id: 'pilot-export-working-btn',
            className: 'pilot-btn-warn',
            onClick: () => void downloadExport({ working: true }),
          }, `Download working copy (NOT APPROVED)`)
        )
      ),
      app.exportState.notApproved
        ? h('div', { className: 'pilot-banner is-warn', role: 'alert', id: 'pilot-export-refused' },
            h('div', { className: 'pilot-banner-body' },
              h('strong', null, `Revision ${app.exportState.notApproved.revision} is not approved (${reviewStatusLabel(app.exportState.notApproved.reviewStatus)})`),
              app.exportState.notApproved.message
            ),
            h('button', {
              type: 'button',
              className: 'pilot-btn-warn',
              onClick: () => void downloadExport({ working: true }),
            }, 'Download working copy (NOT APPROVED)')
          )
        : null,
      app.exportState.error
        ? h('p', { className: 'pilot-field-error', role: 'alert' }, app.exportState.error)
        : null,
      app.exportState.lastDownload
        ? h('div', { className: 'pilot-banner is-ok', role: 'status' },
            h('div', { className: 'pilot-banner-body' },
              h('strong', null, app.exportState.lastDownload.working ? 'Downloaded working copy (NOT APPROVED)' : 'Downloaded approved export'),
              `${app.exportState.lastDownload.filename} · ${formatIst(app.exportState.lastDownload.at)}`
            )
          )
        : null
    )
  );
}

/* ==========================================================================
   Admin Views (case access only, people, system activity)
   ========================================================================== */
function renderAdminCaseAccess(c) {
  const memberIds = new Set((c.members || []).map(m => m.id));
  const eligiblePeople = app.people.filter(p => p.role !== 'admin' && p.active && !memberIds.has(p.id));
  const addSelect = h('select', { id: 'pilot-member-add-select' },
    eligiblePeople.map(p => h('option', { value: p.id }, `${p.name} (${roleLabel(p.role)})`))
  );
  const errEl = h('p', { className: 'pilot-field-error', role: 'alert' });

  return h('section', { className: 'pilot-pane' },
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, 'Case access (admin view — content hidden)'),
      h('span', { className: 'pilot-mono' }, `${(c.members || []).length} assigned`)
    ),
    h('div', { className: 'pilot-pane-body' },
      h('p', { className: 'muted' }, 'Admins manage who can open this case. Brief text, evidence, and review feedback are never sent to admin accounts.'),
      h('div', { className: 'pilot-table-wrap' },
        h('table', { className: 'pilot-table' },
          h('thead', null, h('tr', null, h('th', null, 'Person'), h('th', null, 'Role'), h('th', null, 'Action'))),
          h('tbody', null,
            (c.members || []).map(m =>
              h('tr', null,
                h('td', null, m.name),
                h('td', null, h('span', { className: 'pilot-badge is-role' }, roleLabel(m.role))),
                h('td', null,
                  h('button', {
                    type: 'button',
                    className: 'pilot-btn-danger',
                    onClick: async () => {
                      const ctx = captureRequestContext(c.id);
                      errEl.textContent = '';
                      const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(c.id)}/members/${encodeURIComponent(m.id)}`, { method: 'DELETE', body: {} });
                      if (isAuthInterruption(res)) { handleCommonErrors(res, ctx); return; }
                      if (!isSameSession(ctx)) return;
                      if (!res.ok) {
                        if (!isSameCase(ctx)) { tellLateFailure(ctx, res, 'Removing access'); return; }
                        if (handleCommonErrors(res, ctx)) return;
                        errEl.textContent = res.error?.message || 'Could not remove access.';
                        return;
                      }
                      await applyMemberChange(c, res, 'Access removed', `Removed ${m.name} from this case.`, ctx);
                    },
                  }, 'Remove access')
                )
              )
            )
          )
        )
      ),
      eligiblePeople.length > 0
        ? h('div', { className: 'pilot-row' },
            h('div', { className: 'pilot-field' }, h('label', { for: 'pilot-member-add-select' }, 'Give access to'), addSelect),
            h('button', {
              type: 'button',
              className: 'primary',
              onClick: async () => {
                const ctx = captureRequestContext(c.id);
                errEl.textContent = '';
                const selectedPerson = eligiblePeople.find(p => p.id === addSelect.value);
                const res = await pilotRequest(`/api/pilot/cases/${encodeURIComponent(c.id)}/members/${encodeURIComponent(addSelect.value)}`, { method: 'PUT', body: {} });
                if (isAuthInterruption(res)) { handleCommonErrors(res, ctx); return; }
                if (!isSameSession(ctx)) return;
                if (!res.ok) {
                  if (!isSameCase(ctx)) { tellLateFailure(ctx, res, 'Granting access'); return; }
                  if (handleCommonErrors(res, ctx)) return;
                  errEl.textContent = res.error?.message || 'Could not grant access.';
                  return;
                }
                const who = selectedPerson ? selectedPerson.name : 'Selected user';
                await applyMemberChange(c, res, 'Access granted', `Granted ${who} access to this case.`, ctx);
              },
            }, 'Grant access')
          )
        : null,
      errEl
    )
  );
}

function receiveTemporaryPassword(ctx, person, password) {
  if (app.screen !== 'people' || app.viewEpoch !== ctx.viewEpoch) {
    setNotice('warn', 'Account updated', 'You left People & access. Reset the temporary password there to issue a new one.');
    refreshNotice();
    return;
  }
  app.tempPasswordOnce = { name: person.name, username: person.username, password };
  announce(`Temporary password ready for ${person.username}. Use Show temporary password in People & access.`);
}

function hideTemporaryPassword() {
  const field = document.getElementById('pilot-temp-password');
  if (!field) return;
  field.textContent = '';
  field.hidden = true;
  const button = document.getElementById('pilot-reveal-password');
  button.setAttribute('aria-expanded', 'false');
  button.textContent = 'Show temporary password';
}

function renderPeopleScreen() {
  const byAgency = app.signIn === 'agency';
  const wrap = h('section', { className: 'pilot-pane' },
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, `Accounts (${app.people.length})`),
      h('div', { className: 'pilot-row' },
        h('button', { type: 'button', onClick: () => void loadPeople() }, 'Refresh'),
        byAgency ? null : h('button', { type: 'button', id: 'pilot-create-person', className: 'primary', onClick: e => openCreatePersonDialog(e.currentTarget) }, 'Create account')
      )
    )
  );
  const body = h('div', { className: 'pilot-pane-body' });

  if (app.tempPasswordOnce) {
    const t = app.tempPasswordOnce;
    const field = h('div', { id: 'pilot-temp-password', className: 'pilot-temp-pw', hidden: true });
    body.appendChild(
      h('div', { className: 'pilot-banner is-warn' },
        h('div', { className: 'pilot-banner-body' },
          h('strong', null, `Temporary password for ${t.name} (${t.username})`),
          h('p', null, 'It works for 24 hours. Share securely before leaving People & access. Leaving clears the password from this page.'),
          h('button', {
            id: 'pilot-reveal-password', type: 'button', 'aria-expanded': 'false', 'aria-controls': field.id,
            onClick: event => {
              if (!field.hidden) return hideTemporaryPassword();
              field.textContent = t.password;
              field.hidden = false;
              event.currentTarget.setAttribute('aria-expanded', 'true');
              event.currentTarget.textContent = 'Hide temporary password';
            },
          }, 'Show temporary password'),
          field
        ),
        h('button', { type: 'button', onClick: () => { app.tempPasswordOnce = null; render({ focusId: 'pilot-create-person' }); } }, 'Dismiss & clear')
      )
    );
  }
  if (byAgency) {
    body.appendChild(h('p', { className: 'pilot-field-help' }, 'Your agency sets names and roles. An account appears here after the person\'s first sign-in. Disable one to end its sessions now.'));
  }
  if (app.peopleError) {
    body.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.peopleError));
  }
  if (app.peopleLoading) {
    body.appendChild(h('p', { className: 'muted' }, 'Loading accounts…'));
  } else {
    body.appendChild(
      h('div', { className: 'pilot-table-wrap' },
        h('table', { className: 'pilot-table' },
          h('thead', null,
            h('tr', null,
              h('th', null, 'Name'),
              h('th', null, 'Username'),
              h('th', null, 'Role'),
              h('th', null, 'Status'),
              h('th', null, 'Last sign-in (IST)'),
              h('th', null, 'Actions')
            )
          ),
          h('tbody', null,
            app.people.map(p =>
              h('tr', null,
                h('td', null, p.name),
                h('td', { className: 'pilot-mono' }, p.username),
                h('td', null, h('span', { className: 'pilot-badge is-role' }, roleLabel(p.role))),
                h('td', null,
                  p.active
                    ? h('span', { className: 'pilot-badge is-approved' }, p.mustChangePassword && !byAgency ? 'Active (must reset pw)' : 'Active')
                    : h('span', { className: 'pilot-badge is-error' }, p.inactiveReason === 'restored' ? 'Off (after restore)' : 'Disabled')
                ),
                h('td', { className: 'pilot-mono' }, p.lastSignInAt ? formatIst(p.lastSignInAt) : 'Never'),
                h('td', null,
                  h('div', { className: 'pilot-row' },
                    byAgency ? null : h('button', { type: 'button', onClick: e => openEditPersonDialog(p, e.currentTarget) }, 'Edit'),
                    h('button', {
                      type: 'button',
                      onClick: async () => {
                        const ctx = captureRequestContext();
                        const res = await pilotRequest(`/api/pilot/people/${encodeURIComponent(p.id)}`, {
                          method: 'PATCH',
                          body: { active: !p.active },
                        });
                        if (isAuthInterruption(res)) { handleCommonErrors(res, ctx); return; }
                        if (!isSameSession(ctx)) return;
                        if (!res.ok) {
                          if (handleCommonErrors(res, ctx)) return;
                          app.peopleError = res.error?.message || 'Could not update account.';
                          if (app.screen === 'people') render();
                          return;
                        }
                        if (res.data.temporaryPassword) {
                          receiveTemporaryPassword(ctx, p, res.data.temporaryPassword);
                        }
                        await loadPeople();
                      },
                    }, p.active ? 'Disable' : 'Enable'),
                    byAgency ? null : h('button', {
                      type: 'button',
                      onClick: async () => {
                        const ctx = captureRequestContext();
                        const res = await pilotRequest(`/api/pilot/people/${encodeURIComponent(p.id)}/password`, { method: 'POST', body: {} });
                        if (isAuthInterruption(res)) { handleCommonErrors(res, ctx); return; }
                        if (!isSameSession(ctx)) return;
                        if (!res.ok) {
                          if (handleCommonErrors(res, ctx)) return;
                          app.peopleError = res.error?.message || 'Could not reset password.';
                          if (app.screen === 'people') render();
                          return;
                        }
                        receiveTemporaryPassword(ctx, p, res.data.temporaryPassword);
                        await loadPeople();
                      },
                    }, 'Reset password')
                  )
                )
              )
            )
          )
        )
      )
    );
  }
  wrap.appendChild(body);
  return wrap;
}

function renderSystemActivityScreen() {
  const wrap = h('section', { className: 'pilot-pane' },
    h('div', { className: 'pilot-pane-head' },
      h('h2', null, `System activity (${app.systemActivity.length})`),
      h('button', { type: 'button', onClick: () => void loadSystemActivity() }, 'Refresh')
    )
  );
  const body = h('div', { className: 'pilot-pane-body' });
  if (app.systemActivityError) {
    body.appendChild(h('p', { className: 'pilot-field-error', role: 'alert' }, app.systemActivityError));
  }
  if (app.systemActivityLoading && app.systemActivity.length === 0) {
    body.appendChild(h('p', { className: 'muted' }, 'Loading activity log…'));
  } else if (app.systemActivity.length === 0) {
    body.appendChild(h('p', { className: 'muted' }, 'No activity events recorded yet.'));
  } else {
    body.appendChild(renderActivityTable(app.systemActivity));
    if (app.systemActivityNextBefore !== null) {
      body.appendChild(
        h('button', {
          type: 'button',
          onClick: () => void loadSystemActivity({ before: app.systemActivityNextBefore }),
        }, 'Load older events')
      );
    }
  }
  wrap.appendChild(body);
  return wrap;
}

void bootstrap();
