import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// PILOT_UI_TEST_DIST lets a new test be run against an older build, to show that it fails there.
const RUTHLESS_DIST = process.env.PILOT_UI_TEST_DIST || path.resolve(__dirname, '../../../ruthless/dist');
const PILOT_PORT = Number(process.env.PILOT_UI_TEST_PORT || 4491);
const PILOT_ORIGIN = `http://pilot.localhost:${PILOT_PORT}`;
const RAY_PORT = 4473;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'none'; base-uri 'self';";

interface Person {
  id: string;
  name: string;
  username: string;
  role: 'analyst' | 'reviewer' | 'admin';
  active?: boolean;
  inactiveReason?: 'disabled' | 'restored' | null;
  mustChangePassword?: boolean;
  createdAt?: string;
  lastSignInAt?: string | null;
}

interface Citation {
  evidenceId: string;
  relation: 'Supports' | 'Challenges' | 'Context';
}

interface Brief {
  title: string;
  question: string;
  findings: { text: string; citations: Citation[] }[];
  judgment: string;
  confidence: 'Insufficient' | 'Low' | 'Moderate' | 'High';
  uncertainty: string;
}

interface EvidenceRecord {
  id: string;
  original: {
    externalRecordId: string;
    assessmentId: string;
    title: string;
    publisher: string;
    originGroup: string;
    originBasis: string;
    originNote: string;
    url: string;
    reportedAt: string;
    recordedAt: string;
    language: string;
    locator: string;
    accessNote: string;
    excerpt: string;
    synthetic: boolean;
    supersedesExternalRecordId: string;
    revisionNote: string;
  };
  intake: {
    method: 'ray_feed' | 'file';
    sourceSystem: string;
    label: string;
    permissionNote: string;
    by: { id: string; name: string };
    at: string;
    revision: number;
  };
  origin: { group: string; basis: string; note: string };
  corrections: {
    id: string;
    by: { id: string; name: string };
    at: string;
    revision: number;
    reason: string;
    from: { group: string; basis: string; note: string };
    to: { group: string; basis: string; note: string };
  }[];
  replaces: string | null;
  replacedBy: string | null;
}

interface CaseState {
  id: string;
  title: string;
  training: boolean;
  state: 'draft' | 'in_review' | 'changes_requested' | 'approved';
  version: string;
  revision: number;
  contentSha256: string;
  submission: { id: string; revision: number; at: string; by: { id: string; name: string } } | null;
  approvedRevision: number | null;
  createdAt: string;
  createdBy: { id: string; name: string };
  updatedAt: string;
  updatedBy: { id: string; name: string };
  lastChange: string;
  members: { id: string; name: string; role: 'analyst' | 'reviewer' | 'admin' }[];
  brief: Brief;
  evidence: EvidenceRecord[];
  reviews: {
    id: string;
    submissionId: string;
    revision: number;
    decision: 'approve' | 'request_changes';
    feedback: string;
    by: { id: string; name: string };
    at: string;
  }[];
  reviewBlocked: 'own_work' | null;
}

interface Gate {
  entered: Promise<void>;
  release: () => void;
  wait: () => Promise<void>;
}

function createGate(): Gate {
  let markEntered!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(r => { markEntered = r; });
  const gate = new Promise<void>(r => { release = r; });
  return { entered, release, wait: () => { markEntered(); return gate; } };
}

interface MockServerState {
  notOffered: boolean;
  signedInAs: Person | null;
  mustChangePassword: boolean;
  nextSaveStatus: number | null;
  nextSaveError: Record<string, unknown> | null;
  nextReviewError: Record<string, unknown> | null;
  nextMembersError: { status: number; body: Record<string, unknown> } | null;
  nextCaseGetError: { status: number; body: Record<string, unknown> } | null;
  heldCaseGets: Map<string, Gate[]>;
  heldBriefPuts: Map<string, Gate[]>;
  heldSignOut?: Gate | null;
  dropSignOuts?: number;
  heldCreate?: Gate | null;
  heldSubmit?: Gate | null;
  nextSubmitError?: Record<string, unknown> | null;
  cutNextSave?: boolean;
  lastPersonPatch?: Record<string, unknown> | null;
  rayUnavailable: boolean;
  rayIntakeError: { status: number; body: Record<string, unknown> } | null;
  exportApproved: boolean;
  cases: Record<string, CaseState>;
  people: Person[];
  lastIfMatch: string;
  lastExportQuery: string;
  lastReviewBody: Record<string, unknown> | null;
  /** When set, sessions really expire: 30 minutes after the last request that is not a session check. */
  clock?: { now: number; used: number };
  sessionChecks?: number;
  heldSessionGets?: Gate[];
  /** Bytes of each evidence file request, as received. */
  fileUploads?: number[];
}

const PEOPLE: Record<string, Person> = {
  asha: { id: 'person-asha', name: 'Asha (training analyst)', username: 'asha', role: 'analyst', active: true, inactiveReason: null, mustChangePassword: false, createdAt: '2026-12-28T10:00:00.000Z', lastSignInAt: '2026-12-28T10:04:00.000Z' },
  ravi: { id: 'person-ravi', name: 'Ravi (training reviewer)', username: 'ravi', role: 'reviewer', active: true, inactiveReason: null, mustChangePassword: false, createdAt: '2026-12-28T10:00:00.000Z', lastSignInAt: '2026-12-28T10:04:00.000Z' },
  meera: { id: 'person-meera', name: 'Meera (training admin)', username: 'meera', role: 'admin', active: true, inactiveReason: null, mustChangePassword: false, createdAt: '2026-12-28T10:00:00.000Z', lastSignInAt: '2026-12-28T10:04:00.000Z' },
};

function makeInitialState(): MockServerState {
  const ev1: EvidenceRecord = {
    id: 'ev-1',
    original: {
      externalRecordId: 'training-original',
      assessmentId: 'public-safety-research',
      publisher: 'Fictional integration desk',
      originGroup: 'fictional-integration-original',
      originBasis: 'Issuing authority',
      originNote: 'Official fictional notice.',
      url: 'https://example.org/fixture/notice',
      reportedAt: '2026-12-28',
      recordedAt: '2026-12-28',
      language: 'English / Hindi',
      locator: 'Paragraph 1',
      accessNote: 'Synthetic text authored for this prototype; date only. Retrieved 2026-12-28T10:05:00.000Z.',
      synthetic: true,
      supersedesExternalRecordId: '',
      revisionNote: '',
      title: 'Initial fictional account',
      excerpt: 'A preliminary fictional account alleges deliberate damage. The cause remains unconfirmed.',
    },
    intake: { method: 'ray_feed', sourceSystem: 'omnis-ray-v1', label: 'Ray · Global Updates', permissionNote: 'Analyst confirmed.', by: { id: PEOPLE.asha.id, name: PEOPLE.asha.name }, at: '2026-12-28T10:06:00.000Z', revision: 2 },
    origin: { group: 'fictional-integration-original', basis: 'Issuing authority', note: '' },
    corrections: [],
    replaces: null,
    replacedBy: 'ev-3',
  };
  const ev2: EvidenceRecord = {
    id: 'ev-2',
    original: {
      externalRecordId: 'training-repost',
      assessmentId: 'public-safety-research',
      publisher: 'Fictional repost desk',
      originGroup: 'fictional-integration-original',
      originBasis: 'Not established',
      originNote: '',
      url: '',
      reportedAt: '2026-12-28',
      recordedAt: '2026-12-28',
      language: 'English / Hindi',
      locator: 'Paragraph 1',
      accessNote: 'Synthetic text authored for this prototype; no real publisher material.',
      synthetic: true,
      supersedesExternalRecordId: '',
      revisionNote: '',
      title: 'Repost of the fictional account',
      excerpt: 'This fictional desk repeats the original account. It supplies no separate evidence.',
    },
    intake: { method: 'file', sourceSystem: 'ruthless-training-import-v1', label: 'Synthetic training batch', permissionNote: 'File intake.', by: { id: PEOPLE.asha.id, name: PEOPLE.asha.name }, at: '2026-12-28T10:06:00.000Z', revision: 2 },
    origin: { group: 'fictional-integration-original', basis: 'Analyst assigned', note: 'Quotes the original word for word.' },
    corrections: [{
      id: 'fix-1',
      by: { id: PEOPLE.asha.id, name: PEOPLE.asha.name },
      at: '2026-12-28T10:09:00.000Z',
      revision: 3,
      reason: 'Read both passages. The repost adds nothing of its own.',
      from: { group: 'fictional-integration-original', basis: 'Not established', note: '' },
      to: { group: 'fictional-integration-original', basis: 'Analyst assigned', note: 'Quotes the original word for word.' },
    }],
    replaces: null,
    replacedBy: null,
  };
  const ev3: EvidenceRecord = {
    id: 'ev-3',
    original: {
      externalRecordId: 'training-correction',
      assessmentId: 'public-safety-research',
      publisher: 'Fictional integration desk',
      originGroup: 'fictional-integration-original',
      originBasis: 'Issuing authority',
      originNote: '',
      url: '',
      reportedAt: '2026-12-28',
      recordedAt: '2026-12-28',
      language: 'English / Hindi',
      locator: 'Paragraph 1',
      accessNote: 'Synthetic correction authored for this prototype.',
      synthetic: true,
      supersedesExternalRecordId: 'training-original',
      revisionNote: 'Publisher withdraws the earlier allegation; earlier excerpt retained.',
      title: 'Correction to the fictional account',
      excerpt: 'Correction: the allegation of deliberate damage is withdrawn.',
    },
    intake: { method: 'file', sourceSystem: 'ruthless-training-import-v1', label: 'Synthetic training batch', permissionNote: 'File intake.', by: { id: PEOPLE.asha.id, name: PEOPLE.asha.name }, at: '2026-12-28T10:06:00.000Z', revision: 2 },
    origin: { group: 'fictional-integration-original', basis: 'Issuing authority', note: '' },
    corrections: [],
    replaces: 'ev-1',
    replacedBy: null,
  };

  return {
    notOffered: false,
    signedInAs: null,
    mustChangePassword: false,
    nextSaveStatus: null,
    nextSaveError: null,
    nextReviewError: null,
    nextMembersError: null,
    nextCaseGetError: null,
    heldCaseGets: new Map(),
    heldBriefPuts: new Map(),
    rayUnavailable: false,
    rayIntakeError: null,
    exportApproved: false,
    lastIfMatch: '',
    lastExportQuery: '',
    lastReviewBody: null,
    people: [PEOPLE.asha, PEOPLE.ravi, PEOPLE.meera],
    cases: {
      'case-7f3a91c2d4e5': {
        id: 'case-7f3a91c2d4e5',
        title: 'Fictional pipeline incident',
        training: true,
        state: 'draft',
        version: '4-9c41d7e2',
        revision: 4,
        contentSha256: 'b2a6937db01d46c92b72b6387a767d34d044fc8c29c7dfba3b2f6332115ce0b8',
        submission: null,
        approvedRevision: null,
        createdAt: '2026-12-28T10:05:00.000Z',
        createdBy: { id: PEOPLE.asha.id, name: PEOPLE.asha.name },
        updatedAt: '2026-12-28T10:14:00.000Z',
        updatedBy: { id: PEOPLE.asha.id, name: PEOPLE.asha.name },
        lastChange: 'brief.saved',
        members: [
          { id: PEOPLE.asha.id, name: PEOPLE.asha.name, role: 'analyst' },
          { id: PEOPLE.ravi.id, name: PEOPLE.ravi.name, role: 'reviewer' },
        ],
        brief: {
          title: 'Fictional pipeline incident',
          question: 'What do the fictional reports support about the cause?',
          findings: [{ text: 'First account alleged deliberate damage, later withdrawn.', citations: [{ evidenceId: 'ev-1', relation: 'Context' }, { evidenceId: 'ev-3', relation: 'Challenges' }] }],
          judgment: 'The reports do not establish a cause.',
          confidence: 'Low',
          uncertainty: 'All three records trace back to one fictional desk.',
        },
        evidence: [ev1, ev2, ev3],
        reviews: [],
        reviewBlocked: null,
      },
    },
  };
}

function allowedActionsFor(c: CaseState, person: Person): string[] {
  if (person.role === 'admin') return ['manage_members'];
  if (person.role === 'reviewer') {
    if (c.reviewBlocked === 'own_work') return ['export'];
    if (c.state === 'in_review') return ['review', 'export'];
    if (c.state === 'approved') return ['reopen', 'export'];
    return ['export'];
  }
  if (c.state === 'draft' || c.state === 'changes_requested') return ['save_brief', 'add_evidence', 'correct_evidence', 'submit', 'export'];
  if (c.state === 'in_review') return ['withdraw', 'export'];
  if (c.state === 'approved') return ['reopen', 'export'];
  return ['export'];
}

function projectCase(c: CaseState, person: Person) {
  if (person.role === 'admin') {
    return {
      id: c.id,
      title: c.title,
      training: c.training,
      state: c.state,
      version: c.version,
      revision: c.revision,
      approvedRevision: c.approvedRevision,
      updatedAt: c.updatedAt,
      updatedBy: c.updatedBy,
      lastChange: c.lastChange,
      members: c.members,
      allowedActions: ['manage_members'],
    };
  }
  return { ...c, allowedActions: allowedActionsFor(c, person) };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function mimeFor(file: string): string {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.json')) return 'application/json; charset=utf-8';
  if (file.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

/**
 * Serves ONLY the exact pilot-1 static allowlist with the strict CSP header.
 */
async function startMockPilotServer(state: MockServerState): Promise<http.Server> {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', PILOT_ORIGIN);
    const p = url.pathname;
    const method = (req.method || 'GET').toUpperCase();

    if (p === '/' || p === '/pilot') {
      res.writeHead(302, { Location: '/pilot/' });
      res.end();
      return;
    }

    // Strict pilot-1 static allowlist
    let diskFile = '';
    if (p === '/pilot/') diskFile = path.join(RUTHLESS_DIST, 'pilot/index.html');
    else if (p === '/tactical-hud.css') diskFile = path.join(RUTHLESS_DIST, 'tactical-hud.css');
    else if (p === '/assets/ruthless-divine-sovereign-v3.png') diskFile = path.join(RUTHLESS_DIST, 'assets/ruthless-divine-sovereign-v3.png');
    else if (/^\/pilot\/[A-Za-z0-9_-]+\.(mjs|css|json|html)$/.test(p)) diskFile = path.join(RUTHLESS_DIST, p.slice(1));
    else if (/^\/pilot\/assets\/[A-Za-z0-9_-]+\.png$/.test(p)) diskFile = path.join(RUTHLESS_DIST, p.slice(1));

    if (diskFile && fs.existsSync(diskFile)) {
      res.writeHead(200, {
        'Content-Type': mimeFor(diskFile),
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(diskFile).pipe(res);
      return;
    }

    // API routes (/api/pilot/*)
    if (!p.startsWith('/api/pilot/')) {
      sendJson(res, 404, { error: 'route_not_found', message: 'Not found.' });
      return;
    }

    const IDLE = 30 * 60_000;
    if (state.clock && state.signedInAs && state.clock.now >= state.clock.used + IDLE) state.signedInAs = null;
    if (state.clock && !(p === '/api/pilot/session' && method === 'GET')) state.clock.used = state.clock.now;
    const deadlines = {
      idleExpiresAt: new Date((state.clock?.used ?? Date.now()) + IDLE).toISOString(),
      expiresAt: new Date((state.clock ? START : Date.now()) + 8 * 60 * MINUTE).toISOString(),
    };

    if (p === '/api/pilot/session' && method === 'GET') {
      state.sessionChecks = (state.sessionChecks || 0) + 1;
      const held = state.heldSessionGets?.shift();
      if (held) {
        const answer = state.signedInAs
          ? { contract: 'pilot-1', signedIn: true, person: state.signedInAs, mustChangePassword: false, ...deadlines }
          : { contract: 'pilot-1', signedIn: false };
        await held.wait();
        sendJson(res, 200, answer);
        return;
      }
      if (state.notOffered) {
        sendJson(res, 404, { error: 'route_not_found', message: 'Pilot not enabled.' });
        return;
      }
      if (!state.signedInAs) {
        sendJson(res, 200, { contract: 'pilot-1', signedIn: false });
        return;
      }
      sendJson(res, 200, {
        contract: 'pilot-1',
        signedIn: true,
        person: state.signedInAs,
        mustChangePassword: state.mustChangePassword,
        ...deadlines,
      });
      return;
    }

    if (p === '/api/pilot/session' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}') as { username?: string; password?: string };
      const person = PEOPLE[String(body.username || '').trim()];
      if (!person || !body.password) {
        sendJson(res, 401, { error: 'sign_in_failed', message: 'Check your username and password.' });
        return;
      }
      state.signedInAs = person;
      sendJson(res, 200, {
        contract: 'pilot-1',
        signedIn: true,
        person,
        mustChangePassword: state.mustChangePassword,
        ...deadlines,
      });
      return;
    }

    if (p === '/api/pilot/session' && method === 'DELETE') {
      if (state.dropSignOuts) {
        state.dropSignOuts -= 1;
        req.socket.destroy();
        return;
      }
      if (state.heldSignOut) {
        const g = state.heldSignOut;
        state.heldSignOut = null;
        await g.wait();
      }
      state.signedInAs = null;
      sendJson(res, 200, { signedOut: true });
      return;
    }

    if (!state.signedInAs) {
      sendJson(res, 401, { error: 'signed_out', message: 'Sign in first.' });
      return;
    }

    if (p === '/api/pilot/password' && method === 'POST') {
      state.mustChangePassword = false;
      sendJson(res, 200, { contract: 'pilot-1', signedIn: true, person: state.signedInAs, mustChangePassword: false, ...deadlines });
      return;
    }

    if (p === '/api/pilot/cases' && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}') as { title?: string; question?: string; training?: boolean };
      if (state.heldCreate) {
        const g = state.heldCreate;
        state.heldCreate = null;
        await g.wait();
      }
      const id = `case-created-${Object.keys(state.cases).length + 1}`;
      const created: CaseState = {
        id,
        title: String(body.title || 'New case'),
        training: Boolean(body.training),
        state: 'draft',
        version: '1-created',
        revision: 1,
        contentSha256: 'a'.repeat(64),
        submission: null,
        approvedRevision: null,
        createdAt: '2026-12-28T10:40:00.000Z',
        createdBy: { id: state.signedInAs.id, name: state.signedInAs.name },
        updatedAt: '2026-12-28T10:40:00.000Z',
        updatedBy: { id: state.signedInAs.id, name: state.signedInAs.name },
        lastChange: 'case.created',
        members: [{ id: state.signedInAs.id, name: state.signedInAs.name, role: state.signedInAs.role }],
        brief: {
          title: String(body.title || 'New case'),
          question: String(body.question || ''),
          findings: [],
          judgment: '',
          confidence: 'Insufficient',
          uncertainty: '',
        },
        evidence: [],
        reviews: [],
        reviewBlocked: null,
      };
      state.cases[id] = created;
      sendJson(res, 201, { case: projectCase(created, state.signedInAs) }, { ETag: `"${created.version}"` });
      return;
    }

    if (p === '/api/pilot/cases' && method === 'GET') {
      const list = Object.values(state.cases).map(c => ({
        id: c.id,
        title: c.title,
        training: c.training,
        state: c.state,
        version: c.version,
        revision: c.revision,
        approvedRevision: c.approvedRevision,
        submission: c.submission,
        reviewBlocked: c.reviewBlocked,
        updatedAt: c.updatedAt,
        updatedBy: c.updatedBy,
        lastChange: c.lastChange,
        members: c.members,
      }));
      sendJson(res, 200, { cases: list });
      return;
    }

    if (p === '/api/pilot/ray/feed' && method === 'GET') {
      if (state.rayUnavailable) {
        sendJson(res, 503, { error: 'ray_unavailable', message: 'Ray is not responding. Start Ray, or add a file downloaded from Ray.' });
        return;
      }
      sendJson(res, 200, {
        port: RAY_PORT,
        omitted: 0,
        sources: [{ id: 'rbi', name: 'Reserve Bank of India', url: 'https://www.rbi.org.in/', status: 'OK', retrievedAt: '2026-12-28T10:00:00.000Z' }],
        links: [{ key: 'ray-1111', id: '1', primary: true }, { key: 'ray-2222', id: '2', primary: false }],
        records: [
          { externalRecordId: 'ray-1111', assessmentId: 'public-safety-research', synthetic: false, title: 'Fixture: RBI circular', excerpt: 'Official fixture.', publisher: 'Reserve Bank of India', originGroup: 'rbi', url: 'https://example.org/rbi', reportedAt: '2026-12-28', recordedAt: '2026-12-28', language: 'English', locator: 'Date only', accessNote: '2026-12-28 · Date only. Retrieved 2026-12-28T10:00:00.000Z.', supersedesExternalRecordId: '', revisionNote: '' },
          { externalRecordId: 'ray-2222', assessmentId: 'public-safety-research', synthetic: false, title: 'Fixture: Newsroom notice', excerpt: 'Newsroom fixture.', publisher: 'Example Daily', originGroup: 'daily', url: 'https://example.org/daily', reportedAt: '2026-12-28', recordedAt: '2026-12-28', language: 'English', locator: 'Published', accessNote: 'Published 2026-12-28T09:00:00.000Z. Retrieved 2026-12-28T10:00:00.000Z.', supersedesExternalRecordId: '', revisionNote: '' },
        ],
      });
      return;
    }

    const caseMatch = /^\/api\/pilot\/cases\/([^/]+)$/.exec(p);
    if (caseMatch && method === 'GET') {
      const caller = state.signedInAs;
      const gates = state.heldCaseGets.get(caseMatch[1]);
      if (gates && gates.length > 0) {
        const g = gates.shift()!;
        await g.wait();
      }
      if (state.nextCaseGetError) {
        const err = state.nextCaseGetError;
        state.nextCaseGetError = null;
        sendJson(res, err.status, err.body);
        return;
      }
      const c = state.cases[caseMatch[1]];
      if (!c) { sendJson(res, 404, { error: 'case_not_found', message: 'Case not found.' }); return; }
      sendJson(res, 200, { case: projectCase(c, caller) }, { ETag: `"${c.version}"` });
      return;
    }

    const briefMatch = /^\/api\/pilot\/cases\/([^/]+)\/brief$/.exec(p);
    if (briefMatch && method === 'PUT') {
      const caller = state.signedInAs;
      state.lastIfMatch = String(req.headers['if-match'] || '');
      const bodyText = await readBody(req);
      const gates = state.heldBriefPuts.get(briefMatch[1]);
      if (gates && gates.length > 0) {
        const g = gates.shift()!;
        await g.wait();
      }
      if (state.nextSaveStatus) {
        const st = state.nextSaveStatus;
        const body = state.nextSaveError || { error: 'session_ended', message: 'Your session ended. Sign in again.' };
        state.nextSaveStatus = null;
        state.nextSaveError = null;
        sendJson(res, st, body);
        return;
      }
      const c = state.cases[briefMatch[1]];
      if (state.cutNextSave) {
        state.cutNextSave = false;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '5000' });
        res.write('{"case":');
        setTimeout(() => res.destroy(), 20);
        return;
      }
      c.brief = JSON.parse(bodyText) as Brief;
      c.revision += 1;
      c.version = `${c.revision + 1}-9c41d7e2`;
      c.lastChange = 'brief.saved';
      c.updatedAt = '2026-12-28T10:28:00.000Z';
      c.updatedBy = { id: caller.id, name: caller.name };
      sendJson(res, 200, { case: projectCase(c, caller) }, { ETag: `"${c.version}"` });
      return;
    }

    const fileIntakeMatch = /^\/api\/pilot\/cases\/([^/]+)\/evidence\/file$/.exec(p);
    if (fileIntakeMatch && method === 'POST') {
      const size = Buffer.byteLength(await readBody(req));
      (state.fileUploads ??= []).push(size);
      // The same bound as the real server: 2,000,000 bytes for the batch and 1,024 for what surrounds it.
      if (size > 2_000_000 + 1024) { sendJson(res, 413, { error: 'too_large', message: 'This is too large to send.' }); return; }
      const c = state.cases[fileIntakeMatch[1]];
      sendJson(res, 200, { intake: { added: [{ externalRecordId: 'fixture', evidenceId: 'ev-4' }], alreadyHeld: [], missing: [] }, case: projectCase(c, state.signedInAs) }, { ETag: `"${c.version}"` });
      return;
    }

    const rayIntakeMatch = /^\/api\/pilot\/cases\/([^/]+)\/evidence\/ray$/.exec(p);
    if (rayIntakeMatch && method === 'POST') {
      if (state.rayIntakeError) {
        const err = state.rayIntakeError;
        state.rayIntakeError = null;
        sendJson(res, err.status, err.body);
        return;
      }
      const c = state.cases[rayIntakeMatch[1]];
      sendJson(res, 200, {
        intake: { added: [{ externalRecordId: 'ray-1111', evidenceId: 'ev-4' }], alreadyHeld: [], missing: ['ray-2222'] },
        case: projectCase(c, state.signedInAs),
      }, { ETag: `"${c.version}"` });
      return;
    }

    const submitMatch = /^\/api\/pilot\/cases\/([^/]+)\/submit$/.exec(p);
    if (submitMatch && method === 'POST') {
      if (state.heldSubmit) {
        const g = state.heldSubmit;
        state.heldSubmit = null;
        await g.wait();
      }
      if (state.nextSubmitError) {
        const err = state.nextSubmitError;
        state.nextSubmitError = null;
        sendJson(res, 409, err);
        return;
      }
      const c = state.cases[submitMatch[1]];
      c.state = 'in_review';
      c.version = '6-9c41d7e2';
      c.submission = { id: 'sub-51d0c7', revision: c.revision, at: '2026-12-28T10:29:00.000Z', by: { id: state.signedInAs.id, name: state.signedInAs.name } };
      c.lastChange = 'case.submitted';
      sendJson(res, 200, { case: projectCase(c, state.signedInAs) }, { ETag: `"${c.version}"` });
      return;
    }

    const reviewMatch = /^\/api\/pilot\/cases\/([^/]+)\/reviews$/.exec(p);
    if (reviewMatch && method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}') as Record<string, unknown>;
      state.lastReviewBody = body;
      if (state.nextReviewError) {
        const err = state.nextReviewError;
        state.nextReviewError = null;
        sendJson(res, 409, err);
        return;
      }
      const c = state.cases[reviewMatch[1]];
      const decision = body.decision === 'request_changes' ? 'request_changes' : 'approve';
      c.state = decision === 'approve' ? 'approved' : 'changes_requested';
      if (decision === 'approve') c.approvedRevision = c.revision;
      c.version = '10-9c41d7e2';
      c.reviews.push({
        id: `review-${c.reviews.length + 1}`,
        submissionId: String(body.submissionId || ''),
        revision: c.revision,
        decision,
        feedback: String(body.feedback || ''),
        by: { id: state.signedInAs.id, name: state.signedInAs.name },
        at: '2026-12-28T10:31:00.000Z',
      });
      c.lastChange = decision === 'approve' ? 'review.approved' : 'review.changes_requested';
      sendJson(res, 200, { case: projectCase(c, state.signedInAs) }, { ETag: `"${c.version}"` });
      return;
    }

    const revMatch = /^\/api\/pilot\/cases\/([^/]+)\/revisions$/.exec(p);
    if (revMatch && method === 'GET') {
      const c = state.cases[revMatch[1]];
      sendJson(res, 200, {
        revisions: [{ revision: c.revision, at: c.updatedAt, by: c.updatedBy, change: 'Brief saved', reviewStatus: c.state === 'approved' ? 'approved' : 'not_submitted', contentSha256: c.contentSha256 }],
      });
      return;
    }

    const actMatch = /^\/api\/pilot\/cases\/([^/]+)\/activity$/.exec(p);
    if (actMatch && method === 'GET') {
      const c = state.cases[actMatch[1]];
      sendJson(res, 200, {
        events: [{ seq: 1, at: c.updatedAt, by: c.updatedBy, action: c.lastChange, caseId: c.id, revision: c.revision, submissionId: c.submission?.id || null, summary: 'Latest recorded step' }],
        nextBefore: null,
      });
      return;
    }

    const expMatch = /^\/api\/pilot\/cases\/([^/]+)\/export$/.exec(p);
    if (expMatch && method === 'GET') {
      state.lastExportQuery = url.search;
      const working = url.searchParams.get('working') === 'true';
      const fmt = url.searchParams.get('format') === 'markdown' ? 'markdown' : 'json';
      const rev = url.searchParams.get('revision') || '4';
      const c = state.cases[expMatch[1]];
      if (!working && !state.exportApproved && c.approvedRevision !== Number(rev)) {
        sendJson(res, 409, {
          error: 'not_approved',
          message: `Revision ${rev} is not approved. You can download it as a working copy.`,
          reviewStatus: 'withdrawn',
          current: { version: c.version, revision: c.revision, state: c.state, submissionId: null, updatedAt: c.updatedAt, updatedBy: c.updatedBy, lastChange: c.lastChange },
        });
        return;
      }
      const ext = fmt === 'markdown' ? 'md' : 'json';
      const label = working ? 'NOT-APPROVED' : 'approved';
      res.writeHead(200, {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Type': fmt === 'markdown' ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="${c.id}-r${rev}-${label}.${ext}"`,
      });
      res.end(fmt === 'markdown'
        ? `# ${c.title}\n\n**${working ? 'WORKING COPY, NOT APPROVED' : 'APPROVED'}**\n`
        : JSON.stringify({ status: working ? 'working_copy' : 'approved', approval: working ? null : { reviewId: 'review-1' }, revision: Number(rev) }));
      return;
    }

    const memberMatch = /^\/api\/pilot\/cases\/([^/]+)\/members\/([^/]+)$/.exec(p);
    if (memberMatch && (method === 'PUT' || method === 'DELETE')) {
      if (state.signedInAs.role !== 'admin') {
        sendJson(res, 403, { error: 'forbidden', message: 'Admin access required.' });
        return;
      }
      if (state.nextMembersError) {
        const err = state.nextMembersError;
        state.nextMembersError = null;
        sendJson(res, err.status, err.body);
        return;
      }
      const c = state.cases[memberMatch[1]];
      if (!c) {
        sendJson(res, 404, { error: 'case_not_found', message: 'Case not found.' });
        return;
      }
      const personId = memberMatch[2];
      const target = state.people.find(x => x.id === personId);
      if (!target) {
        sendJson(res, 404, { error: 'person_not_found', message: 'Person not found.' });
        return;
      }
      const curNum = Number(c.version.split('-')[0]) || 1;
      if (method === 'PUT') {
        if (!c.members.some(m => m.id === target.id)) {
          c.members = [...c.members, { id: target.id, name: target.name, role: target.role }];
          c.version = `${curNum + 1}-9c41d7e2`;
          c.lastChange = 'member.added';
          c.updatedAt = '2026-12-28T10:18:00.000Z';
          c.updatedBy = { id: state.signedInAs.id, name: state.signedInAs.name };
        }
      } else {
        const nextMembers = c.members.filter(m => m.id !== target.id);
        if (nextMembers.length !== c.members.length) {
          c.members = nextMembers;
          c.version = `${curNum + 1}-9c41d7e2`;
          c.lastChange = 'member.removed';
          c.updatedAt = '2026-12-28T10:19:00.000Z';
          c.updatedBy = { id: state.signedInAs.id, name: state.signedInAs.name };
        }
      }
      // Exact contract shape for members.add and members.remove (no `case` property)
      sendJson(res, 200, { version: c.version, members: c.members }, { ETag: `"${c.version}"` });
      return;
    }

    const personMatch = /^\/api\/pilot\/people\/([^/]+)$/.exec(p);
    if (personMatch && method === 'PATCH') {
      const body = JSON.parse((await readBody(req)) || '{}') as Partial<Person>;
      state.lastPersonPatch = body as Record<string, unknown>;
      const idx = state.people.findIndex(x => x.id === personMatch[1]);
      state.people[idx] = { ...state.people[idx], ...body };
      sendJson(res, 200, { person: state.people[idx] });
      return;
    }

    if (p === '/api/pilot/people' && method === 'GET') {
      sendJson(res, 200, { people: state.people });
      return;
    }

    if (p === '/api/pilot/activity' && method === 'GET') {
      sendJson(res, 200, { events: [{ seq: 14, at: '2026-12-28T10:35:00.000Z', by: PEOPLE.asha, action: 'access.denied', caseId: 'case-7f3a91c2d4e5', revision: 4, submissionId: null, summary: 'Tried to review without permission' }], nextBefore: null });
      return;
    }

    sendJson(res, 404, { error: 'route_not_found', message: 'Not found.' });
  });

  await new Promise<void>(resolve => server.listen(PILOT_PORT, '127.0.0.1', resolve));
  return server;
}

async function signInUi(page: Page, username: string, password = 'fixture-password-15-chars') {
  await page.locator('#pilot-username').fill(username);
  await page.locator('#pilot-password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('pilot end-to-end keyboard flow, CSP, approval, and export', async ({ page }) => {
  const state = makeInitialState();
  const server = await startMockPilotServer(state);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  try {
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

    // Keyboard-only sign-in
    await page.locator('#pilot-username').focus();
    await page.keyboard.type('asha');
    await page.keyboard.press('Tab');
    await page.keyboard.type('fixture-password-15-chars');
    await page.keyboard.press('Enter');

    await expect(page.getByRole('heading', { name: /Shared case queue/ })).toBeVisible();
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.getByText('Training case · made-up records only')).toBeVisible();

    // Evidence labels: official vs newsroom read from original.originBasis, plus shared origin & file badge
    await page.getByRole('tab', { name: /Evidence/ }).click();
    await expect(page.getByText('Official release').first()).toBeVisible();
    await expect(page.getByText('Newsroom / secondary')).toBeVisible();
    await expect(page.getByText('File import · unverified origin').first()).toBeVisible();
    await expect(page.getByText(/Shared origin \(3 records\)/).first()).toBeVisible();

    // Edit brief and submit for review
    await page.getByRole('tab', { name: 'Brief & review' }).click();
    await page.locator('#pilot-brief-judgment').fill('Updated judgment after reading the correction.');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Saved as revision 5/ })).toBeVisible();
    expect(state.lastIfMatch).toBe('"4-9c41d7e2"');
    await page.getByRole('button', { name: 'Send for review' }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Sent for review/ })).toBeVisible();

    // Reviewer decision starts unselected and requires choosing one before approving
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInUi(page, 'ravi');
    await page.getByRole('button', { name: 'Open case' }).click();
    const approveRadio = page.locator('input[name="pilot-decision"][value="approve"]');
    const changesRadio = page.locator('input[name="pilot-decision"][value="request_changes"]');
    await expect(approveRadio).not.toBeChecked();
    await expect(changesRadio).not.toBeChecked();
    const sourcesCheck = page.locator('#pilot-review-sources');
    await expect(sourcesCheck).not.toBeChecked();
    await sourcesCheck.check();
    await page.getByRole('button', { name: 'Submit review decision' }).click();
    await expect(page.locator('#pilot-main .pilot-field-error')).toContainText(/choose/i);
    expect(state.lastReviewBody).toBeNull();
    await approveRadio.check();
    await page.getByRole('button', { name: 'Submit review decision' }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Revision approved/ })).toBeVisible();
    expect(state.lastReviewBody?.sourcesConsidered).toBe(true);
    expect(state.lastReviewBody?.submissionId).toBe('sub-51d0c7');

    // Verify approved export route omits working=true
    await page.getByRole('tab', { name: 'Export' }).click();
    await page.locator('#pilot-export-approved-btn').click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Downloaded approved export/ })).toBeVisible();
    expect(state.lastExportQuery).not.toContain('working=true');

    // Zero browser storage writes
    const storageLen = await page.evaluate(() => localStorage.length + sessionStorage.length);
    expect(storageLen).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

test('401 session expiry restores unsaved text only to same user and flags outdated drafts', async ({ page }) => {
  const state = makeInitialState();
  const server = await startMockPilotServer(state);
  try {
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, 'asha');
    await page.getByRole('button', { name: 'Open case' }).click();

    await page.locator('#pilot-brief-judgment').fill('Asha private unsaved note');
    state.nextSaveStatus = 401;
    state.nextSaveError = { error: 'session_ended', message: 'Your session ended. Sign in again.' };
    await page.getByRole('button', { name: 'Save draft' }).click();

    // Case content cleared from screen immediately
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByText('Asha private unsaved note')).toHaveCount(0);

    // Same user signs in after case version moved on -> outdated draft conflict banner!
    state.cases['case-7f3a91c2d4e5'].version = '9-newtoken';
    state.cases['case-7f3a91c2d4e5'].revision = 6;
    await signInUi(page, 'asha');
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-outdated-draft-banner')).toBeVisible();
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue('The reports do not establish a cause.');

    // Different user signs in after a 401 -> sees ZERO unsaved text from Asha
    await page.locator('#pilot-brief-judgment').fill('Second unsaved note');
    state.nextSaveStatus = 401;
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

    await signInUi(page, 'ravi');
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-outdated-draft-banner')).toHaveCount(0);
    await expect(page.getByText('Second unsaved note')).toHaveCount(0);
  } finally {
    server.close();
  }
});

test('conflicts, 503 ray unavailable, 409 not_approved export, and responsive viewports', async ({ page }) => {
  const state = makeInitialState();
  state.cases['case-7f3a91c2d4e5'].state = 'in_review';
  state.cases['case-7f3a91c2d4e5'].submission = { id: 'sub-51d0c7', revision: 4, at: '2026-12-28T10:15:00.000Z', by: PEOPLE.asha };
  state.rayUnavailable = true;
  const server = await startMockPilotServer(state);
  try {
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, 'ravi');
    await page.getByRole('button', { name: 'Open case' }).click();

    // Conflict after member change preserves reviewer feedback and requires reload
    state.nextReviewError = {
      error: 'version_conflict',
      message: 'The case changed after you opened it. Nothing was saved.',
      current: { version: '7-9c41d7e2', revision: 4, state: 'in_review', submissionId: 'sub-51d0c7', updatedAt: '2026-12-28T10:18:00.000Z', updatedBy: PEOPLE.meera, lastChange: 'member.added' },
    };
    await page.locator('input[name="pilot-decision"][value="approve"]').check();
    await page.locator('#pilot-review-feedback').fill('Keep this note during conflict');
    await page.locator('#pilot-review-sources').check();
    await page.getByRole('button', { name: 'Submit review decision' }).click();
    await expect(page.locator('#pilot-conflict-banner')).toContainText('Case access changed');
    await expect(page.locator('#pilot-review-feedback')).toHaveValue('Keep this note during conflict');
    await page.getByRole('button', { name: 'Reload latest case' }).click();
    await expect(page.locator('input[name="pilot-decision"][value="approve"]')).not.toBeChecked();
    await expect(page.locator('input[name="pilot-decision"][value="request_changes"]')).not.toBeChecked();
    await expect(page.locator('#pilot-review-sources')).not.toBeChecked();

    // Export 409 not_approved offers separate working copy
    await page.getByRole('tab', { name: 'Export' }).click();
    await page.locator('#pilot-export-approved-btn').click();
    await expect(page.locator('#pilot-export-refused')).toContainText('not approved');
    await page.locator('#pilot-export-refused').getByRole('button', { name: /working copy/i }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Downloaded working copy \(NOT APPROVED\)/ })).toBeVisible();

    // Check 1280px, 390px, and 200% zoom have zero horizontal overflow
    for (const vp of [{ w: 1280, h: 720, dpr: 1 }, { w: 390, h: 844, dpr: 1 }, { w: 720, h: 450, dpr: 2 }]) {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      await page.waitForTimeout(100);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw).toBeLessThanOrEqual(vp.w + 2);
    }

    // Admin sees access only, never brief/evidence content
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInUi(page, 'meera');
    await page.getByRole('button', { name: 'Manage access' }).click();
    await expect(page.getByText('Case access (admin view — content hidden)')).toBeVisible();
    await expect(page.getByText('All three records trace back to one fictional desk.')).toHaveCount(0);

    // 403 access_removed clears case content immediately
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInUi(page, 'asha');
    state.nextCaseGetError = { status: 403, body: { error: 'access_removed', message: 'You no longer have access to this case.' } };
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: 'You no longer have access to this case.' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Shared case queue/ })).toBeVisible();

    // 503 ray_unavailable offers JSON file route
    state.cases['case-7f3a91c2d4e5'].state = 'draft';
    await page.getByRole('button', { name: 'Open case' }).click();
    await page.getByRole('tab', { name: /Evidence/ }).click();
    await page.locator('#pilot-add-ray-btn').click();
    await expect(page.getByText('Ray is not responding')).toBeVisible();
    await page.getByRole('button', { name: 'Use exported JSON file instead' }).click();
    await expect(page.getByRole('heading', { name: 'Add evidence from JSON file' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  } finally {
    server.close();
  }
});

test('admin grants and removes case access without reload, updates queue, and handles errors', async ({ page }) => {
  const state = makeInitialState();
  // Start with only Asha assigned so Admin can grant Ravi access, then remove it.
  state.cases['case-7f3a91c2d4e5'].members = [
    { id: PEOPLE.asha.id, name: PEOPLE.asha.name, role: 'analyst' },
  ];
  const initialVersion = state.cases['case-7f3a91c2d4e5'].version;
  const server = await startMockPilotServer(state);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));

  try {
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, 'meera');
    await page.getByRole('button', { name: 'Manage access' }).click();
    await expect(page.getByText('Case access (admin view — content hidden)')).toBeVisible();
    await expect(page.getByText('1 assigned')).toBeVisible();
    await expect(page.getByText('All three records trace back to one fictional desk.')).toHaveCount(0);

    // 403 error on Grant leaves list and count unchanged
    state.nextMembersError = { status: 403, body: { error: 'forbidden', message: 'You cannot change access for this case.' } };
    await page.locator('#pilot-member-add-select').selectOption(PEOPLE.ravi.id);
    await page.getByRole('button', { name: 'Grant access' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'You cannot change access for this case.' })).toBeVisible();
    await expect(page.getByText('1 assigned')).toBeVisible();
    await expect(page.locator('table.pilot-table tbody tr')).toHaveCount(1);

    // Grant Ravi access using exact { version, members } contract reply
    await page.locator('#pilot-member-add-select').selectOption(PEOPLE.ravi.id);
    await page.getByRole('button', { name: 'Grant access' }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Access granted/ })).toBeVisible();
    await expect(page.getByText('2 assigned')).toBeVisible();
    await expect(page.locator('table.pilot-table tbody')).toContainText(PEOPLE.ravi.name);
    expect(state.cases['case-7f3a91c2d4e5'].version).not.toBe(initialVersion);
    await expect(page.locator('.pilot-kv-strip')).toContainText(state.cases['case-7f3a91c2d4e5'].version);
    await expect(page.locator('.pilot-kv-strip')).toContainText('Access granted');
    const focusAfterGrant = await page.evaluate(() => Boolean(document.activeElement && document.activeElement !== document.body));
    expect(focusAfterGrant).toBe(true);

    // 409 error on Remove leaves list and count unchanged
    state.nextMembersError = { status: 409, body: { error: 'version_conflict', message: 'Case changed while removing access.' } };
    await page.locator('table.pilot-table tbody tr', { hasText: PEOPLE.ravi.name }).getByRole('button', { name: 'Remove access' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Case changed while removing access.' })).toBeVisible();
    await expect(page.getByText('2 assigned')).toBeVisible();
    await expect(page.locator('table.pilot-table tbody tr')).toHaveCount(2);

    // Remove Ravi access without reload
    await page.locator('table.pilot-table tbody tr', { hasText: PEOPLE.ravi.name }).getByRole('button', { name: 'Remove access' }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Access removed/ })).toBeVisible();
    await expect(page.getByText('1 assigned')).toBeVisible();
    await expect(page.locator('table.pilot-table tbody')).not.toContainText(PEOPLE.ravi.name);
    await expect(page.locator('.pilot-kv-strip')).toContainText('Access removed');

    // Back to queue shows updated members (only Asha, no Ravi) without full page reload
    await page.locator('#pilot-back-queue').click();
    await expect(page.locator('.pilot-case-row')).toContainText(PEOPLE.asha.name);
    await expect(page.locator('.pilot-case-row')).not.toContainText(PEOPLE.ravi.name);

    // Admin never sees brief, evidence, or review feedback
    await expect(page.getByText('All three records trace back to one fictional desk.')).toHaveCount(0);
    await expect(page.getByText('Initial fictional account')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

function addSecondCase(state: MockServerState): CaseState {
  const caseB: CaseState = {
    id: 'case-b22222222222',
    title: 'Case B secondary check',
    training: true,
    state: 'draft',
    version: '1-bbbbbbbb',
    revision: 1,
    contentSha256: 'b'.repeat(64),
    submission: null,
    approvedRevision: null,
    createdAt: '2026-12-28T10:05:00.000Z',
    createdBy: { id: PEOPLE.asha.id, name: PEOPLE.asha.name },
    updatedAt: '2026-12-28T10:06:00.000Z',
    updatedBy: { id: PEOPLE.asha.id, name: PEOPLE.asha.name },
    lastChange: 'case.created',
    members: [{ id: PEOPLE.asha.id, name: PEOPLE.asha.name, role: 'analyst' }],
    brief: {
      title: 'Case B secondary check',
      question: 'Second case question?',
      findings: [],
      judgment: 'Initial Case B judgment.',
      confidence: 'Insufficient',
      uncertainty: '',
    },
    evidence: [],
    reviews: [],
    reviewBlocked: null,
  };
  state.cases[caseB.id] = caseB;
  return caseB;
}

test('late replies never replace the open case, clobber drafts, leak errors, or restore data after sign-out', async ({ page }) => {
  const state = makeInitialState();
  const caseA = state.cases['case-7f3a91c2d4e5'];
  caseA.members = [{ id: PEOPLE.asha.id, name: PEOPLE.asha.name, role: 'analyst' }];
  const caseB = addSecondCase(state);
  const server = await startMockPilotServer(state);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));

  try {
    // 1. Access change on A, then open B while follow-up GET /cases/A is held
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, 'meera');
    await page.locator('.pilot-case-row', { hasText: caseA.title }).getByRole('button', { name: 'Manage access' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseA.title);

    const memberRefetchGate = createGate();
    state.heldCaseGets.set(caseA.id, [memberRefetchGate]);
    await page.locator('#pilot-member-add-select').selectOption(PEOPLE.ravi.id);
    await page.getByRole('button', { name: 'Grant access' }).click();
    await memberRefetchGate.entered;

    await page.locator('#pilot-back-queue').click();
    await page.locator('.pilot-case-row', { hasText: caseB.title }).getByRole('button', { name: 'Manage access' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);
    await page.locator('#pilot-back-queue').focus();

    const refetchResp = page.waitForResponse(r => r.url().endsWith(`/api/pilot/cases/${caseA.id}`) && r.request().method() === 'GET');
    memberRefetchGate.release();
    await refetchResp;
    // Allow microtasks/render to run if buggy
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Access granted/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('pilot-back-queue');
    // Returning to queue reflects updated members on case A
    await page.locator('#pilot-back-queue').click();
    await expect(page.locator('.pilot-case-row', { hasText: caseA.title })).toContainText(PEOPLE.ravi.name);
    await expect(page.locator('.pilot-case-row', { hasText: caseA.title })).toContainText('Access granted');

    // 2. Open A, then B, with A's GET arriving last -> B stays open
    const openAGate = createGate();
    state.heldCaseGets.set(caseA.id, [openAGate]);
    await page.locator('.pilot-case-row', { hasText: caseA.title }).getByRole('button', { name: 'Manage access' }).click();
    await openAGate.entered;
    await page.locator('#pilot-back-queue').click();
    await page.locator('.pilot-case-row', { hasText: caseB.title }).getByRole('button', { name: 'Manage access' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);

    const openAResp = page.waitForResponse(r => r.url().endsWith(`/api/pilot/cases/${caseA.id}`) && r.request().method() === 'GET');
    openAGate.release();
    await openAResp;
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);

    // 3. Save brief in A, open B and type in it, then release A's reply -> B's text stays intact
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signInUi(page, 'asha');
    await page.locator('.pilot-case-row', { hasText: caseA.title }).getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseA.title);

    const saveAGate = createGate();
    state.heldBriefPuts.set(caseA.id, [saveAGate]);
    await page.locator('#pilot-brief-judgment').fill('Case A saved judgment');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await saveAGate.entered;

    await page.locator('#pilot-back-queue').click();
    await page.locator('.pilot-case-row', { hasText: caseB.title }).getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);
    await page.locator('#pilot-brief-judgment').fill('Unsaved work inside Case B');

    const saveAResp = page.waitForResponse(r => r.url().endsWith(`/api/pilot/cases/${caseA.id}/brief`) && r.request().method() === 'PUT');
    saveAGate.release();
    await saveAResp;
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue('Unsaved work inside Case B');
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Draft saved/ })).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('pilot-brief-judgment');

    // Late error on A must not appear on B
    await page.locator('#pilot-back-queue').click();
    await page.locator('.pilot-case-row', { hasText: caseA.title }).getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseA.title);
    const errAGate = createGate();
    state.heldBriefPuts.set(caseA.id, [errAGate]);
    state.nextSaveStatus = 500;
    state.nextSaveError = { error: 'pilot_unavailable', message: 'Late error from Case A only' };
    await page.getByRole('button', { name: 'Save draft' }).click();
    await errAGate.entered;
    await page.locator('#pilot-back-queue').click();
    await page.locator('.pilot-case-row', { hasText: caseB.title }).getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);
    const errAResp = page.waitForResponse(r => r.url().endsWith(`/api/pilot/cases/${caseA.id}/brief`) && r.request().method() === 'PUT');
    errAGate.release();
    await errAResp;
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(page.getByText('Late error from Case A only')).toHaveCount(0);

    // Late 401 from A while B is open MUST still end the session
    await page.locator('#pilot-back-queue').click();
    await page.locator('.pilot-case-row', { hasText: caseA.title }).getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseA.title);
    const unauthAGate = createGate();
    state.heldBriefPuts.set(caseA.id, [unauthAGate]);
    state.nextSaveStatus = 401;
    state.nextSaveError = { error: 'session_ended', message: 'Your session ended. Sign in again.' };
    await page.getByRole('button', { name: 'Save draft' }).click();
    await unauthAGate.entered;
    await page.locator('#pilot-back-queue').click();
    await page.locator('.pilot-case-row', { hasText: caseB.title }).getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText(caseB.title);
    const unauthResp = page.waitForResponse(r => r.url().endsWith(`/api/pilot/cases/${caseA.id}/brief`) && r.request().method() === 'PUT');
    unauthAGate.release();
    await unauthResp;
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: 'Session ended' })).toBeVisible();
    await signInUi(page, 'asha');
    await expect(page.getByRole('heading', { name: /Shared case queue/ })).toBeVisible();

    // 4. Sign out while a reply is held -> nothing comes back into view or memory
    const signOutGate = createGate();
    state.heldCaseGets.set(caseA.id, [signOutGate]);
    await page.locator('.pilot-case-row', { hasText: caseA.title }).getByRole('button', { name: 'Open case' }).click();
    await signOutGate.entered;
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    const lateResp = page.waitForResponse(r => r.url().endsWith(`/api/pilot/cases/${caseA.id}`) && r.request().method() === 'GET');
    signOutGate.release();
    await lateResp;
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByText(caseA.title)).toHaveCount(0);

    // 5. Creating a case still opens the new case
    await signInUi(page, 'asha');
    await page.locator('#pilot-create-case-btn').click();
    await page.locator('#pilot-new-title').fill('Newly created check case');
    await page.locator('#pilot-new-question').fill('Does create still open the new case?');
    await page.locator('dialog').getByRole('button', { name: 'Create case', exact: true }).click();
    await expect(page.locator('.pilot-case-head h1')).toHaveText('Newly created check case');
    expect(errors).toEqual([]);
  } finally {
    server.close();
  }
});

const CASE_A = 'case-7f3a91c2d4e5';
const banner = (page: Page, text: string | RegExp) => page.locator('#pilot-main .pilot-banner', { hasText: text });
const openCase = async (page: Page, title: string) => {
  await page.locator('.pilot-case-row', { hasText: title }).getByRole('button', { name: 'Open case' }).click();
  await expect(page.locator('.pilot-case-head h1')).toHaveText(title);
};
const settled = (page: Page) => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Start a pilot page with two cases, sign in, and fail on any page error. */
async function withPilot(page: Page, username: string, prepare: (state: MockServerState) => void, run: (state: MockServerState, titles: { a: string; b: string }) => Promise<void>) {
  const state = makeInitialState();
  const a = state.cases[CASE_A];
  a.members = [{ id: PEOPLE.asha.id, name: PEOPLE.asha.name, role: 'analyst' }];
  const b = addSecondCase(state);
  prepare(state);
  const server = await startMockPilotServer(state);
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, username);
    await run(state, { a: a.title, b: b.title });
    expect(errors).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test('sign-out is reported as done only after the server confirms it', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async state => {
    // Browsers may retry a dropped request themselves, so drop more than one.
    state.dropSignOuts = 5;
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(banner(page, 'Sign-out not confirmed')).toBeVisible();
    await expect(banner(page, 'Signed out')).toHaveCount(0);
    expect(state.signedInAs).not.toBeNull();

    // The retry must not disturb someone who has started to type.
    state.dropSignOuts = 0;
    const gate = createGate();
    state.heldSignOut = gate;
    await page.getByRole('button', { name: 'Try signing out again' }).click();
    await gate.entered;
    await expect(banner(page, 'Signing out')).toBeVisible();
    await page.locator('#pilot-username').fill('ravi');
    gate.release();
    await expect(banner(page, 'Signed out')).toBeVisible();
    await expect(page.locator('#pilot-username')).toHaveValue('ravi');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('pilot-username');
    expect(state.signedInAs).toBeNull();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });
});

test('a case created after its dialog was closed is listed without replacing the open case', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async (state, { b }) => {
    const gate = createGate();
    state.heldCreate = gate;
    await page.locator('#pilot-create-case-btn').click();
    await page.locator('#pilot-new-title').fill('Created while away');
    await page.locator('#pilot-new-question').fill('Does this stay in the queue?');
    await page.locator('dialog').getByRole('button', { name: 'Create case', exact: true }).click();
    await gate.entered;
    await page.keyboard.press('Escape');
    await openCase(page, b);
    await page.locator('#pilot-brief-judgment').fill('Typing in Case B');
    const reply = page.waitForResponse(x => x.url().endsWith('/api/pilot/cases') && x.request().method() === 'POST');
    gate.release();
    await reply;
    await settled(page);
    await expect(page.locator('.pilot-case-head h1')).toHaveText(b);
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue('Typing in Case B');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('pilot-brief-judgment');
    await page.locator('#pilot-back-queue').click();
    await expect(banner(page, 'Case created')).toContainText('Created while away');
    await expect(page.locator('.pilot-case-row', { hasText: 'Created while away' })).toBeVisible();
  });
});

test('a change refused after the user moved on is reported on the queue only', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async (state, { a, b }) => {
    const gate = createGate();
    state.heldSubmit = gate;
    state.nextSubmitError = { error: 'version_conflict', message: 'The case changed after you opened it. Nothing was saved.' };
    await openCase(page, a);
    await page.locator('#pilot-submit-case-btn').click();
    await gate.entered;
    await page.locator('#pilot-back-queue').click();
    await openCase(page, b);
    const reply = page.waitForResponse(x => x.url().endsWith('/submit'));
    gate.release();
    await reply;
    await settled(page);
    await expect(page.getByText(/Sending for review: refused/)).toHaveCount(0);
    await page.locator('#pilot-back-queue').click();
    await expect(banner(page, 'Sending for review: refused')).toContainText(a);
    // It belongs to Case A, so it goes away when another case is opened.
    await openCase(page, b);
    await expect(banner(page, 'Sending for review: refused')).toHaveCount(0);
  });
});

test('unsaved brief text survives a refresh, leaving the case, and typing during a save', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async (state, { a }) => {
    const judgment = page.locator('#pilot-brief-judgment');
    const unsaved = page.locator('.pilot-case-head').getByText('Unsaved changes');
    await openCase(page, a);
    await expect(unsaved).toBeHidden();
    await judgment.fill('Typed before a refresh');
    await expect(unsaved).toBeVisible();
    await page.getByRole('button', { name: 'Refresh case' }).click();
    await expect(judgment).toHaveValue('Typed before a refresh');
    await expect(unsaved).toBeVisible();

    const saving = createGate();
    state.heldBriefPuts.set(CASE_A, [saving]);
    await page.locator('#pilot-save-brief-btn').click();
    await saving.entered;
    await judgment.fill('Typed before a refresh, and more during the save');
    saving.release();
    await expect(banner(page, 'Draft saved')).toContainText('not saved yet');
    await expect(judgment).toHaveValue('Typed before a refresh, and more during the save');
    await expect(unsaved).toBeVisible();

    // A save that finishes after leaving is saved: no warning about outdated text.
    const leaving = createGate();
    state.heldBriefPuts.set(CASE_A, [leaving]);
    await page.locator('#pilot-save-brief-btn').click();
    await leaving.entered;
    await page.locator('#pilot-back-queue').click();
    const reply = page.waitForResponse(x => x.url().endsWith('/brief'));
    leaving.release();
    await reply;
    await settled(page);
    await expect(page.locator('.pilot-case-row', { hasText: a }).getByText('Unsaved text in memory')).toHaveCount(0);
    await openCase(page, a);
    await expect(page.locator('#pilot-outdated-draft-banner')).toHaveCount(0);
    await expect(judgment).toHaveValue('Typed before a refresh, and more during the save');
    await expect(unsaved).toBeHidden();
  });
});

test('a reviewer keeps the note but not the decision when the case changes', async ({ page }) => {
  const inReview = (state: MockServerState) => {
    const c = state.cases[CASE_A];
    c.state = 'in_review';
    c.members.push({ id: PEOPLE.ravi.id, name: PEOPLE.ravi.name, role: 'reviewer' });
    c.submission = { id: 'sub-51d0c7', revision: c.revision, at: '2026-12-28T10:29:00.000Z', by: { id: PEOPLE.asha.id, name: PEOPLE.asha.name } };
  };
  await withPilot(page, 'ravi', inReview, async (state, { a }) => {
    const note = page.locator('#pilot-review-feedback');
    await openCase(page, a);
    await note.fill('Check the second source.');
    await page.getByRole('radio', { name: 'Approve this revision' }).check();
    await page.locator('#pilot-review-sources').check();
    await page.locator('#pilot-back-queue').click();
    state.cases[CASE_A].version = '9-9c41d7e2';
    await openCase(page, a);
    await expect(note).toHaveValue('Check the second source.');
    await expect(page.locator('input[name=pilot-decision]:checked')).toHaveCount(0);
    await expect(page.locator('#pilot-review-sources')).not.toBeChecked();
    await expect(banner(page, 'This case changed')).toBeVisible();
  });
});

test('a save reply cut off midway leaves the text in place and the editor usable', async ({ page }) => {
  await withPilot(page, 'asha', state => { state.cutNextSave = true; }, async (_state, { a }) => {
    await openCase(page, a);
    await page.locator('#pilot-brief-judgment').fill('Kept after a cut reply');
    await page.locator('#pilot-save-brief-btn').click();
    await expect(page.locator('#pilot-panel-brief').getByText(/not responding/)).toBeVisible();
    await expect(page.locator('#pilot-save-brief-btn')).toBeEnabled();
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue('Kept after a cut reply');
  });
});

test('temporary passwords require deliberate disclosure and stay out of announcements', async ({ page }) => {
  await withPilot(page, 'meera', () => {}, async () => {
    const password = 'test-only temporary value';
    await page.route('**/api/pilot/people/person-ravi/password', route => route.fulfill({ json: { temporaryPassword: password } }));
    const people = page.getByRole('button', { name: 'People & access' });
    await people.click();
    await expect(people).toHaveAttribute('aria-current', 'page');
    await expect(people).not.toHaveAttribute('aria-selected');
    const row = page.getByRole('row', { name: /ravi/ });
    await row.getByRole('button', { name: 'Reset password' }).click();
    const reveal = page.getByRole('button', { name: 'Show temporary password' });
    await expect(reveal).toBeVisible();
    expect(await page.content()).not.toContain(password);
    await reveal.press('Enter');
    await expect(page.locator('#pilot-temp-password')).toHaveText(password);
    expect(await page.locator('[role="alert"], [role="status"], [aria-live]').allTextContents()).not.toContainEqual(expect.stringContaining(password));
    await page.getByRole('button', { name: 'Hide temporary password' }).press('Enter');
    expect(await page.content()).not.toContain(password);
    await reveal.click();
    await page.getByRole('button', { name: 'Cases', exact: true }).click();
    await people.click();
    await expect(row).toBeVisible();
    await expect(page.locator('#pilot-temp-password')).toHaveCount(0);
  });
});

test('a rejected brief links the error to the field and moves keyboard focus there', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async () => {
    await page.getByRole('button', { name: 'Open case' }).first().click();
    const title = page.locator('#pilot-brief-title');
    await title.fill('');
    const message = 'Enter a brief title.';
    await page.route('**/api/pilot/cases/*/brief', route => route.fulfill({
      status: 400, json: { error: 'invalid_request', field: 'title', message },
    }));
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(title).toBeFocused();
    await expect(title).toHaveAttribute('aria-invalid', 'true');
    await expect(title).toHaveAccessibleDescription(message);
  });
});

test('case tabs work on return to loaded history and the brief reflows at 320 pixels', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async () => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.getByRole('button', { name: 'Open case' }).first().press('Enter');
    await expect(page.locator('#pilot-tab-brief')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    const history = page.getByRole('tab', { name: 'Revisions & history' });
    const loaded = page.waitForResponse(response => response.url().includes('/revisions'));
    await history.click();
    await loaded;
    await expect(history).toBeFocused();
    await history.press('End');
    await expect(page.locator('#pilot-tab-export')).toBeFocused();
    await history.click();
    await expect(page.getByRole('tabpanel', { name: 'Revisions & history' })).toBeVisible();
    await history.press('Tab');
    await expect(page.locator('#pilot-panel-history')).toBeFocused();
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
  });
});

test('restoring a cached page rechecks the session before displaying case content', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async (state, titles) => {
    await page.getByRole('button', { name: 'Open case' }).first().click();
    await expect(page.locator('#pilot-brief-judgment')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    await expect(page.locator('#pilot-brief-judgment')).toHaveCount(0);
    expect(await page.content()).not.toContain(titles.a);
    state.signedInAs = null;
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(await page.content()).not.toContain(titles.a);
  });
});

test('an admin can change a name and role, sending only what changed', async ({ page }) => {
  await withPilot(page, 'meera', () => {}, async state => {
    await page.getByRole('button', { name: 'People & access' }).click();
    const row = page.getByRole('row', { name: /ravi/ });
    await row.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByRole('dialog')).toContainText('signs this person out');
    await page.locator('#pilot-e-role').selectOption('analyst');
    await page.getByRole('button', { name: 'Save account' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(row).toContainText('Analyst');
    expect(state.lastPersonPatch).toEqual({ role: 'analyst' });
  });
});

/** Lowest contrast between each visible field's edge or hint text and what is behind it. */
const fieldContrast = (page: Page) => page.evaluate(() => {
  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (color: string) => {
    pixel.clearRect(0, 0, 1, 1); pixel.fillStyle = color; pixel.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top: number[], under: number[]) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const behind = (el: Element | null): number[] => {
    if (!el) return [0, 0, 0, 1];
    const color = rgba(getComputedStyle(el).backgroundColor);
    return color[3] === 1 ? color : over(color, behind(el.parentElement));
  };
  const light = (c: number[]) => [0, 1, 2].map(i => c[i] / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a: number[], b: number[]) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  const scope = document.querySelector('dialog[open]') ?? document.body;
  const fields = [...scope.querySelectorAll('input:not([type=checkbox]):not([type=radio]),select,textarea')].filter(el => el.getClientRects().length);
  return {
    count: fields.length,
    edge: Math.min(...fields.map(el => { const back = behind(el.parentElement); return ratio(over(rgba(getComputedStyle(el).borderTopColor), back), back); })),
    hint: Math.min(...fields.map(el => { const back = behind(el), color = rgba(getComputedStyle(el, '::placeholder').color); color[3] *= Number(getComputedStyle(el, '::placeholder').opacity); return ratio(over(color, back), back); })),
  };
});

test('field edges and hint text stay readable in both themes, and every screen has a main heading', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async (_state, { a }) => {
    const readable = async () => {
      // Field colours fade in, so read them once they have settled.
      await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished.catch(() => {}))));
      const seen = await fieldContrast(page);
      expect(seen.count).toBeGreaterThan(0);
      expect(seen.edge).toBeGreaterThanOrEqual(3);
      expect(seen.hint).toBeGreaterThanOrEqual(4.5);
    };
    for (const theme of ['standard', 'night']) {
      if (theme === 'night') await page.getByRole('button', { name: 'Night Ops' }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Case queue');
      await readable();
      await page.locator('#pilot-create-case-btn').click();
      await readable();
      await page.keyboard.press('Escape');
      await openCase(page, a);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await readable();
      await page.locator('#pilot-back-queue').click();
    }
  });
});

test('the history shows why a case was reopened', async ({ page }) => {
  await withPilot(page, 'asha', () => {}, async (_state, { a }) => {
    await page.route('**/api/pilot/cases/*/activity*', route => route.fulfill({ json: { nextBefore: null, events: [{
      seq: 9, at: '2026-12-28T10:40:00.000Z', by: { id: PEOPLE.asha.id, name: PEOPLE.asha.name }, action: 'case.reopened',
      caseId: CASE_A, revision: 4, submissionId: null, summary: 'Reopened', reason: 'The publisher <b>issued</b> a correction.',
    }] } }));
    await openCase(page, a);
    await page.getByRole('tab', { name: /history/i }).click();
    await expect(page.getByText('Reason: The publisher <b>issued</b> a correction.')).toBeVisible();
  });
});

const START = Date.parse('2026-12-28T10:00:00.000Z');
const MINUTE = 60_000;
const UNSAVED = 'Unsaved words for this account only';

/** A page and a server that share a controlled clock. Nothing here waits for real time. */
async function withClock(page: Page, run: (state: MockServerState, pass: (minutes: number) => Promise<void>) => Promise<void>) {
  const state = makeInitialState();
  state.clock = { now: START, used: START };
  const server = await startMockPilotServer(state);
  try {
    await page.clock.install({ time: START });
    await page.addInitScript(() => {
      let hidden = false;
      Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') });
      (window as unknown as { setHidden: (on: boolean) => void }).setHidden = on => {
        hidden = on;
        document.dispatchEvent(new Event('visibilitychange'));
      };
    });
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, 'asha');
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-brief-judgment')).toBeVisible();
    await run(state, async minutes => {
      state.clock!.now += minutes * MINUTE;
      await page.clock.runFor(minutes * MINUTE);
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const setHidden = (page: Page, on: boolean) => page.evaluate(value => (window as unknown as { setHidden: (on: boolean) => void }).setHidden(value), on);
async function expectCleared(page: Page) {
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('#pilot-username')).toBeFocused();
  const left = await page.evaluate(() => document.documentElement.outerHTML);
  for (const text of ['Fictional pipeline incident', 'do not establish a cause', 'Fictional integration desk', 'Asha', UNSAVED]) expect(left).not.toContain(text);
}

test('an idle session clears the case at its deadline with nobody touching the page', async ({ page }) => {
  await withClock(page, async (state, pass) => {
    await page.locator('#pilot-brief-judgment').fill(UNSAVED);
    await pass(29);
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue(UNSAVED);
    expect(state.clock!.used, 'checking the session does not extend it').toBe(START);
    await pass(2);
    await expectCleared(page);

    // The same account gets its unsaved words back, from memory.
    await signInUi(page, 'asha');
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue(UNSAVED);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  });
});

test('a background tab shows nothing when it comes back after the session ended', async ({ page }) => {
  await withClock(page, async state => {
    await page.getByRole('button', { name: 'Correct origin' }).first().waitFor({ state: 'detached' });
    await page.getByRole('tab', { name: /Evidence/ }).click();
    await page.getByRole('button', { name: 'Correct origin' }).first().click();
    await expect(page.locator('dialog')).toBeVisible();
    await setHidden(page, true);
    // The computer slept: time moved on, and no timer ran.
    state.clock!.now += 45 * MINUTE;
    await page.clock.setSystemTime(START + 45 * MINUTE);
    const gate = createGate();
    state.heldSessionGets = [gate];
    await setHidden(page, false);
    // Covered at once, before the server has even answered.
    await expect(page.locator('.pilot-case-head h1')).toBeHidden();
    await expect(page.locator('dialog')).toBeHidden();
    await gate.entered;
    gate.release();
    await expectCleared(page);
    await expect(page.locator('dialog')).toHaveCount(0);
  });
});

for (const extended of [false, true]) {
  const outcome = extended ? 'another tab extended the session' : 'the session expired';
  test(`a stale signed-in reply cannot uncover the case when ${outcome}`, async ({ page }) => {
    await withClock(page, async state => {
      await page.clock.pauseAt(START + 10_000);
      const stale = createGate();
      const fresh = createGate();
      const deadline = START + 30 * MINUTE;
      const judgment = page.locator('#pilot-brief-judgment');
      state.clock!.now = deadline - 1000;
      await page.clock.setSystemTime(state.clock!.now);
      state.heldSessionGets = [stale, fresh];
      try {
        await setHidden(page, false);
        await stale.entered;
        if (extended) state.clock!.used = deadline - 500;
        state.clock!.now = deadline + 1000;
        if (extended) {
          // The visible tab must cover itself even with a check already in flight.
          await page.clock.runFor(2000);
        } else {
          await setHidden(page, true);
          await page.clock.setSystemTime(state.clock!.now);
          await setHidden(page, false);
        }
        await expect(judgment).toBeHidden();
        const reply = page.waitForResponse(response => response.url().endsWith('/api/pilot/session'));
        stale.release();
        expect(await (await reply).json()).toMatchObject({ signedIn: true, idleExpiresAt: new Date(deadline).toISOString() });
        await page.clock.runFor(1000);
        await fresh.entered;
        await expect(judgment).toBeHidden();
        fresh.release();
        if (extended) await expect(judgment).toBeVisible();
        else await expectCleared(page);
      } finally {
        stale.release();
        fresh.release();
      }
    });
  });
}

test('ordinary activity moves the shown deadline, and the case stays open until the new one', async ({ page }) => {
  await withClock(page, async (state, pass) => {
    const shown = page.locator('#pilot-idle-expiry, .is-expiry .pilot-topbar-val').first();
    await expect(shown).toHaveText('16:00 IST');
    await pass(20);
    await page.locator('#pilot-brief-judgment').fill('Saved at twenty minutes');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.locator('#pilot-main .pilot-banner', { hasText: /Saved as revision 5/ })).toBeVisible();
    await page.locator('#pilot-brief-judgment').fill(UNSAVED);
    await page.locator('#pilot-brief-judgment').focus();
    await page.clock.runFor(1000);
    await expect(shown).toHaveText('16:20 IST');
    await expect(page.locator('#pilot-brief-judgment')).toBeFocused();
    await pass(20);
    await expect(page.locator('#pilot-brief-judgment'), 'past the first deadline, before the second').toHaveValue(UNSAVED);
    await pass(11);
    await expectCleared(page);
  });
});

test('an old session answer cannot end a newer session, and another account gets none of the text', async ({ page }) => {
  await withClock(page, async state => {
    // The check is answered "signed out", but the answer is still on its way.
    const gate = createGate();
    state.heldSessionGets = [gate];
    await page.locator('#pilot-brief-judgment').fill(UNSAVED);
    state.signedInAs = null;
    await setHidden(page, false);
    await gate.entered;
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expectCleared(page);
    await signInUi(page, 'asha');
    await expect(page.getByRole('heading', { name: /Shared case queue/ })).toBeVisible();
    gate.release();
    await page.clock.runFor(1000);
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue(UNSAVED);

    // Someone else signs in from another tab of this browser.
    state.signedInAs = PEOPLE.ravi;
    await setHidden(page, false);
    await expectCleared(page);
    await signInUi(page, 'asha');
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue('The reports do not establish a cause.');
  });
});

test('a silent server cannot keep a case on screen past the deadline', async ({ page }) => {
  await withClock(page, async (state, pass) => {
    await page.route('**/api/pilot/session', route => route.abort());
    await pass(10);
    await expect(page.locator('#pilot-brief-judgment'), 'one missed check is not the end of a session').toBeVisible();
    await pass(21);
    await expectCleared(page);
    await expect(page.locator('#pilot-notice')).toContainText('Session could not be confirmed');
  });
});

test('a file cannot make itself official or independent, and what live Ray says is shown', async ({ page }) => {
  const state = makeInitialState();
  const item = state.cases['case-7f3a91c2d4e5'] as CaseState & { liveChecks?: unknown[] };
  const held = item.evidence[2];
  held.origin = { ...held.origin, group: 'a-made-up-group' };
  held.original = { ...held.original, originGroup: 'a-made-up-group' };
  const server = await startMockPilotServer(state);
  const by = { id: PEOPLE.asha.id, name: PEOPLE.asha.name };
  const card = page.locator('.pilot-ev-card').nth(2);
  const reopen = async () => {
    await page.getByRole('button', { name: /queue/i }).first().click();
    await page.getByRole('button', { name: 'Open case' }).click();
    await page.getByRole('tab', { name: /Evidence/ }).click();
  };
  try {
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, 'asha');
    await page.getByRole('button', { name: 'Open case' }).click();
    await page.getByRole('tab', { name: /Evidence/ }).click();
    await expect(card).toBeVisible();
    await expect(card.getByText('Official release')).toHaveCount(0);
    await expect(card.getByText('Official status not confirmed')).toBeVisible();

    item.liveChecks = [{ evidenceId: 'ev-3', result: 'different', differences: ['originGroup', 'originBasis'], record: { ...held.original, originGroup: 'fictional-integration-original', originBasis: 'Not established' }, by, at: '2026-12-28T11:00:00.000Z', revision: 4 }];
    await reopen();
    await expect(card.getByText('File import · Ray differs')).toBeVisible();
    await expect(card.getByText('Official release')).toHaveCount(0);
    await expect(card.getByText('File: a-made-up-group')).toBeVisible();
    await expect(card.getByText('Ray: fictional-integration-original')).toBeVisible();
    await expect(card.getByText('Shared origin (3 records)'), 'the source group Ray names still counts').toBeVisible();

    item.liveChecks.push({ evidenceId: 'ev-3', result: 'confirmed', differences: [], record: held.original, by, at: '2026-12-28T11:05:00.000Z', revision: 4 });
    await reopen();
    await expect(card.getByText('Official release')).toBeVisible();
    await expect(card.getByText('File import · source confirmed by Ray')).toBeVisible();
  } finally {
    server.close();
  }
});

test('the page accepts evidence files up to exactly the size the server accepts', async ({ page }) => {
  const state = makeInitialState();
  const server = await startMockPilotServer(state);
  const LIMIT = 2_000_000;
  // Made-up text in Hindi, where one letter takes three bytes, padded to an exact number of bytes.
  const fileOf = (bytes: number) => {
    const text = (pad: string) => JSON.stringify({ records: [{ externalRecordId: 'fixture', title: 'Size fixture', accessNote: 'Test only.', excerpt: 'कारण अज्ञात है। '.repeat(20_000) + pad }] });
    const buffer = Buffer.from(text('x'.repeat(bytes - Buffer.byteLength(text('')))));
    expect(buffer.length).toBe(bytes);
    return { name: 'fixture.json', mimeType: 'application/json', buffer };
  };
  try {
    await page.goto(`${PILOT_ORIGIN}/pilot/`);
    await signInUi(page, 'asha');
    await page.getByRole('button', { name: 'Open case' }).click();
    await page.getByRole('tab', { name: /Evidence/ }).click();
    const dialog = page.locator('dialog');
    const add = dialog.getByRole('button', { name: 'Add file batch' });
    for (const bytes of [LIMIT - 1, LIMIT]) {
      await page.locator('#pilot-add-file-btn').click();
      await dialog.locator('#pilot-ev-file').setInputFiles(fileOf(bytes));
      await expect(dialog.getByText('File import preview · 1 record')).toBeVisible();
      await dialog.locator('#pilot-file-ack').check();
      await add.click();
      await expect(dialog).toHaveCount(0);
    }
    expect(state.fileUploads, 'the wrapper adds 30 bytes and is not counted against the file').toEqual([LIMIT - 1 + 30, LIMIT + 30]);

    await page.locator('#pilot-add-file-btn').click();
    await dialog.locator('#pilot-file-ack').check();
    for (const bytes of [LIMIT + 1, 2 * 1024 * 1024]) {
      await dialog.locator('#pilot-ev-file').setInputFiles(fileOf(bytes));
      await expect(dialog.locator('.pilot-field-error')).toHaveText('This file is larger than 2 MB (2,000,000 bytes).');
      await expect(add).toBeDisabled();
    }
    // Fits as a file, but would be longer once written out again for sending.
    const growing = '{"records":[' + Array.from({ length: 90_000 }, () => '1e20').join(',') + '],"pad":"' + 'x'.repeat(1_000_000) + '"}';
    await dialog.locator('#pilot-ev-file').setInputFiles({ name: 'growing.json', mimeType: 'application/json', buffer: Buffer.from(growing) });
    await expect(dialog.locator('.pilot-field-error')).toHaveText('This file is larger than 2 MB (2,000,000 bytes).');
    expect(state.fileUploads).toHaveLength(2);
    await expect(dialog.getByText('up to 2 MB (2,000,000 bytes)')).toBeVisible();
  } finally {
    server.close();
  }
});
