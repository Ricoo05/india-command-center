/**
 * Pure helpers, API client, label maps, and in-memory draft store
 * for the RUTHLESS × Ray Agency Pilot Console (contract: pilot-1).
 *
 * Security invariants:
 * - Zero innerHTML / inline styles / inline scripts / external requests.
 * - Zero localStorage / sessionStorage writes (unsaved drafts live in memory only).
 * - Server responses determine every permission and workflow state.
 * - Official vs. newsroom badge always reads original.originBasis, never corrected origin,
 *   and a file's own claim to be official counts only after live Ray confirmed the record.
 */

export const CONTRACT_VERSION = 'pilot-1';

export const STATE_LABELS = {
  draft: 'Draft',
  in_review: 'In review',
  changes_requested: 'Changes requested',
  approved: 'Approved',
};

export const REVIEW_STATUS_LABELS = {
  not_submitted: 'Not submitted',
  in_review: 'In review',
  withdrawn: 'Withdrawn',
  changes_requested: 'Changes requested',
  approved: 'Approved',
};

export const ACTION_LABELS = {
  'case.created': 'Case created',
  'evidence.added': 'Evidence added',
  'evidence.corrected': 'Origin corrected',
  'evidence.checked': 'File compared with Ray',
  'brief.saved': 'Brief saved',
  'case.submitted': 'Submitted for review',
  'case.withdrawn': 'Submission withdrawn',
  'review.approved': 'Approved',
  'review.changes_requested': 'Changes requested',
  'case.reopened': 'Case reopened',
  'case.exported': 'Exported',
  'member.added': 'Access granted',
  'member.removed': 'Access removed',
  'session.started': 'Signed in',
  'session.ended': 'Signed out',
  'session.failed': 'Sign-in failed',
  'access.denied': 'Access denied',
  'person.created': 'Account created',
  'person.changed': 'Account updated',
  'password.changed': 'Password changed',
  'password.reset': 'Password reset',
  'backup.created': 'Backup created',
  'backup.restored': 'Backup restored',
  'person.linked': 'Tied to agency account',
  'key.changed': 'Key changed',
  'case.deleted': 'Closed case deleted',
};

export const ROLE_LABELS = {
  analyst: 'Analyst',
  reviewer: 'Reviewer',
  admin: 'Admin',
};

export const CONFIDENCE_OPTIONS = ['Insufficient', 'Low', 'Moderate', 'High'];
export const RELATION_OPTIONS = ['Supports', 'Challenges', 'Context'];
export const ORIGIN_BASIS_OPTIONS = [
  'Not established',
  'Issuing authority',
  'Stated credit',
  'Analyst assigned',
];

export const BRIEF_FIELD_LABELS = {
  title: 'Brief title',
  question: 'Research question',
  findings: 'Findings',
  citations: 'Citations on every finding',
  judgment: 'Overall judgment',
  confidence: 'Confidence level',
  uncertainty: 'Uncertainty & limitations',
};

export const MAX_FINDINGS = 20;
export const MAX_EVIDENCE_BATCH = 50;
/**
 * The one size limit for an evidence file: 2 MB, meaning 2,000,000 bytes of UTF-8.
 * The page and the server both import it. The server also allows room for the JSON
 * around the file's batch, so that wrapper never pushes an accepted file over the limit.
 */
export const MAX_FILE_BYTES = 2_000_000;
export const UPLOAD_WRAPPER_BYTES = 1024;
export const FILE_LIMIT_TEXT = '2 MB (2,000,000 bytes)';

/** The exact request body for a file. */
export function evidenceUpload(batch) {
  return { batch, acknowledged: true };
}

/**
 * Read an evidence file. Both the file and the batch as it will be sent must fit the limit:
 * writing the batch out again can make it longer than the file was.
 */
export async function readEvidenceFile(file) {
  const tooLarge = { error: `This file is larger than ${FILE_LIMIT_TEXT}.` };
  if (file.size > MAX_FILE_BYTES) return tooLarge;
  try {
    const batch = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
    if (new TextEncoder().encode(JSON.stringify(batch)).length > MAX_FILE_BYTES) return tooLarge;
    return { batch };
  } catch {
    return { error: 'Could not read this file as JSON.' };
  }
}
export const MIN_PASSWORD_LEN = 15;
export const MAX_PASSWORD_LEN = 128;

const istDateTimeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const istTimeFmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatIst(iso, { timeOnly = false } = {}) {
  if (!iso || typeof iso !== 'string') return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${(timeOnly ? istTimeFmt : istDateTimeFmt).format(d)} IST`;
}

export function stateLabel(state) {
  return STATE_LABELS[state] || String(state || 'Unknown');
}

export function stateClass(state) {
  if (state === 'approved') return 'is-approved';
  if (state === 'in_review') return 'is-review';
  if (state === 'changes_requested') return 'is-changes';
  return 'is-draft';
}

export function reviewStatusLabel(status) {
  return REVIEW_STATUS_LABELS[status] || String(status || 'Unknown');
}

const SIGN_IN_PROBLEMS = {
  no_role: 'Your agency account has no role in this pilot. Ask the person who manages access at your agency.',
  two_roles: 'Your agency account has more than one role in this pilot, and it needs exactly one. Ask the person who manages access at your agency.',
  mfa_missing: 'Your agency sign-in did not use a second step, and this pilot needs one. Set it up with your agency, then try again.',
  account_off: 'Your account is turned off in this pilot. Ask a pilot admin.',
  account_conflict: 'Your agency username already belongs to someone else in this pilot. Ask a pilot admin.',
  expired: 'That sign-in took too long, or a newer one was started. Try again.',
  unavailable: 'The agency sign-in service is not answering. Try again in a few minutes.',
};

/** What went wrong during agency sign-in. The server adds only a short code to the address. */
export function signInProblem(code) {
  return Object.hasOwn(SIGN_IN_PROBLEMS, code) ? SIGN_IN_PROBLEMS[code] : 'The agency sign-in could not be confirmed. Try again, and tell a pilot admin if it keeps happening.';
}

export function actionLabel(code) {
  return ACTION_LABELS[code] || String(code || 'Activity');
}

export function roleLabel(role) {
  return ROLE_LABELS[role] || String(role || 'Unknown');
}

/**
 * Contract pilot-1 rule: official vs. newsroom badge always reads
 * `original.originBasis`, never the analyst-corrected `origin`.
 */
function statesOfficial(record) {
  return record?.original?.originBasis === 'Issuing authority';
}

/** The newest comparison of a file's record with live Ray, or null. */
export function latestLiveCheck(caseObj, evidenceId) {
  const checks = Array.isArray(caseObj?.liveChecks) ? caseObj.liveChecks : [];
  return checks.filter(check => check?.evidenceId === evidenceId).at(-1) || null;
}

/** A file can state any origin, so only Ray itself makes a record official. */
export function isOfficialEvidence(record, check = null) {
  return statesOfficial(record) && (record?.intake?.method === 'ray_feed' || check?.result === 'confirmed');
}

export function evidenceRoleLabel(record, check = null) {
  if (isOfficialEvidence(record, check)) return 'Official release';
  return statesOfficial(record) ? 'Official status not confirmed' : 'Newsroom / secondary';
}

export const SOURCE_FIELD_LABELS = {
  title: 'Title',
  publisher: 'Publisher',
  url: 'Source link',
  reportedAt: 'Reported date',
  language: 'Language',
  locator: 'Locator',
  accessNote: 'Access & timestamp note',
  excerpt: 'Excerpt',
  synthetic: 'Made-up label',
  originGroup: 'Source group',
  originBasis: 'Origin basis',
  originNote: 'Origin note',
  supersedesExternalRecordId: 'Earlier record',
  revisionNote: 'Revision note',
};

export function safeHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

export function buildRayUrl(port) {
  const n = Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return '';
  return `http://127.0.0.1:${n}/`;
}

export function shortHash(hex, len = 12) {
  if (!hex || typeof hex !== 'string') return 'Unavailable';
  return hex.length > len ? `${hex.slice(0, len)}…` : hex;
}

export function parseContentDisposition(header, fallback) {
  if (typeof header !== 'string' || !header) return fallback;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      const name = decodeURIComponent(star[1].trim());
      if (name && !name.includes('/') && !name.includes('\\')) return name;
    } catch { /* fall through */ }
  }
  const plain = /filename="([^"]+)"/i.exec(header) || /filename=([^;\s]+)/i.exec(header);
  if (plain && plain[1]) {
    const name = plain[1].trim().replace(/^["']|["']$/g, '');
    if (name && !name.includes('/') && !name.includes('\\')) return name;
  }
  return fallback;
}

export function allowedActionSet(caseObj) {
  const list = Array.isArray(caseObj?.allowedActions) ? caseObj.allowedActions : [];
  return new Set(list.filter(x => typeof x === 'string'));
}

export function hasAction(caseObj, action) {
  return allowedActionSet(caseObj).has(action);
}

/**
 * Pure DOM builder — never parses HTML strings.
 */
export function h(tag, attrs = null, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val === null || val === undefined || val === false) continue;
      if (key === 'className') {
        el.className = String(val);
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv !== null && dv !== undefined) el.dataset[dk] = String(dv);
        }
      } else if (key.startsWith('on') && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === 'checked' || key === 'disabled' || key === 'required' || key === 'selected' || key === 'open' || key === 'readOnly' || key === 'hidden') {
        el[key] = Boolean(val);
      } else if (key === 'value') {
        el.value = String(val);
      } else {
        el.setAttribute(key, val === true ? '' : String(val));
      }
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(parent, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function clear(el) {
  if (el) el.textContent = '';
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function normalizeBrief(brief) {
  const findings = Array.isArray(brief?.findings) ? brief.findings : [];
  return {
    title: typeof brief?.title === 'string' ? brief.title : '',
    question: typeof brief?.question === 'string' ? brief.question : '',
    findings: findings.map(f => ({
      text: typeof f?.text === 'string' ? f.text : '',
      citations: (Array.isArray(f?.citations) ? f.citations : []).map(c => ({
        evidenceId: typeof c?.evidenceId === 'string' ? c.evidenceId : '',
        relation: RELATION_OPTIONS.includes(c?.relation) ? c.relation : 'Context',
      })),
    })),
    judgment: typeof brief?.judgment === 'string' ? brief.judgment : '',
    confidence: CONFIDENCE_OPTIONS.includes(brief?.confidence) ? brief.confidence : 'Insufficient',
    uncertainty: typeof brief?.uncertainty === 'string' ? brief.uncertainty : '',
  };
}

export function briefsEqual(a, b) {
  return JSON.stringify(normalizeBrief(a)) === JSON.stringify(normalizeBrief(b));
}

/**
 * In-memory unsaved-text store.
 * Keyed strictly by person.id + case.id, recording the exact version it was based on.
 * Never persisted to browser storage. Cleared on explicit sign-out or different user sign-in.
 */
export function createDraftStore() {
  const entries = new Map();
  const keyFor = (personId, caseId, kind) => `${personId}\u0000${caseId}\u0000${kind}`;

  return {
    save(personId, caseId, kind, version, payload) {
      if (!personId || !caseId || !kind) return;
      entries.set(keyFor(personId, caseId, kind), {
        personId,
        caseId,
        kind,
        version: String(version || ''),
        payload: deepClone(payload),
        savedAt: new Date().toISOString(),
      });
    },
    get(personId, caseId, kind) {
      if (!personId || !caseId || !kind) return null;
      const entry = entries.get(keyFor(personId, caseId, kind));
      if (!entry || entry.personId !== personId || entry.caseId !== caseId) return null;
      return deepClone(entry);
    },
    remove(personId, caseId, kind) {
      if (!personId || !caseId || !kind) return;
      entries.delete(keyFor(personId, caseId, kind));
    },
    listForPerson(personId) {
      const out = [];
      for (const entry of entries.values()) {
        if (entry.personId === personId) out.push(deepClone(entry));
      }
      return out;
    },
    clearForOtherPerson(activePersonId) {
      for (const [k, entry] of entries.entries()) {
        if (entry.personId !== activePersonId) entries.delete(k);
      }
    },
    clearAll() {
      entries.clear();
    },
    isEmpty() {
      return entries.size === 0;
    },
  };
}

/**
 * The source groups a record may belong to. When live Ray names a different group from the file,
 * both count until an analyst corrects the origin, so a file cannot make a report look independent.
 */
function originGroupsOf(ev, check) {
  const names = [ev?.origin?.group || ev?.original?.originGroup];
  const reviewed = check && (ev?.corrections || []).some(fix => fix.at >= check.at);
  if (check?.result === 'different' && !reviewed) names.push(check.record?.originGroup);
  return new Set(names.map(name => String(name || '').trim().toLowerCase()).filter(Boolean));
}

/**
 * Count distinct `origin.group` groups so repeated/shared origins are clearly flagged.
 */
export function computeOriginGroups(evidence, caseObj = null) {
  const counts = new Map();
  for (const ev of Array.isArray(evidence) ? evidence : []) {
    for (const g of originGroupsOf(ev, latestLiveCheck(caseObj, ev?.id))) counts.set(g, (counts.get(g) || 0) + 1);
  }
  return counts;
}

export function sharedOriginCount(ev, groupCounts, check = null) {
  return Math.max(0, ...[...originGroupsOf(ev, check)].map(g => groupCounts.get(g) || 0));
}

export function isSharedOrigin(ev, groupCounts, check = null) {
  return sharedOriginCount(ev, groupCounts, check) > 1;
}

/**
 * API client strictly matching contract pilot-1 headers and error shapes.
 */
export async function pilotRequest(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  const isMutation = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';

  if (isMutation) {
    headers.set('Content-Type', 'application/json');
    headers.set('X-Ruthless-Pilot', '1');
  }
  if (options.ifMatch) {
    headers.set('If-Match', `"${String(options.ifMatch).replace(/^"+|"+$/g, '')}"`);
  }

  const init = {
    method,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  };
  const signals = [options.signal, options.timeoutMs && AbortSignal.timeout(options.timeoutMs)].filter(Boolean);
  if (signals.length) init.signal = AbortSignal.any(signals);
  if (isMutation) {
    init.body = JSON.stringify(options.body !== undefined ? options.body : {});
  }

  // Read the body here too: a reply can be cut off after its headers have arrived.
  let response;
  let text = '';
  let blob = null;
  try {
    response = await fetch(path, init);
    if (options.expectDownload && response.ok) blob = await response.blob();
    else text = await response.text();
  } catch {
    return {
      ok: false,
      status: 0,
      etag: '',
      error: {
        error: 'network_error',
        message: 'The pilot server is not responding. Check your connection; after a failed save, reload the case to check whether it went through before retrying.',
      },
    };
  }

  const etagRaw = response.headers.get('ETag') || '';
  const etag = etagRaw.replace(/^"+|"+$/g, '');

  if (blob) {
    const contentType = response.headers.get('Content-Type') || 'application/octet-stream';
    const disposition = response.headers.get('Content-Disposition') || '';
    return {
      ok: true,
      status: response.status,
      etag: '',
      blob,
      contentType,
      filename: parseContentDisposition(disposition, options.fallbackFilename || 'pilot-export'),
    };
  }

  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      return {
        ok: false,
        status: response.status,
        etag,
        error: {
          error: 'invalid_response',
          message: 'The pilot server sent an unreadable reply. After a failed save, reload the case to see whether it went through before retrying.',
        },
      };
    }
  }

  if (response.ok) {
    return { ok: true, status: response.status, etag, data };
  }

  return {
    ok: false,
    status: response.status,
    etag,
    error: data && typeof data === 'object'
      ? data
      : {
          error: 'request_failed',
          message: `Request failed with status ${response.status}.`,
        },
  };
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, rel: 'noopener' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Determine whether a `version_conflict` reply reflects only a membership/access
 * change (content & submission unchanged) vs. a content/submission change.
 */
export function isAccessOnlyConflict(current, openCase) {
  if (!current || !openCase) return false;
  const openSubId = openCase.submission?.id || null;
  const curSubId = current.submissionId || null;
  return (
    current.state === openCase.state &&
    current.revision === openCase.revision &&
    curSubId === openSubId &&
    (current.lastChange === 'member.added' || current.lastChange === 'member.removed')
  );
}
