import {CONFIDENCE, RELATIONS, normalizeSourceDocument} from '../dist/threat-core.mjs';
import {ORIGIN_BASES, RAY_SYSTEM} from '../dist/origin.mjs';
import {validateSourceBatch} from '../dist/source-import.mjs';
import {validRevision} from '../dist/ray-command.mjs';

export class PilotError extends Error {
  constructor(status, code, message, more = {}) { super(message); this.status = status; this.code = code; this.more = more; }
}
export const fail = (status, code, message, more) => { throw new PilotError(status, code, message, more); };
export const invalid = (field, message) => fail(400, 'invalid_request', message, {field});

export const MAX_EVIDENCE = 200, MAX_REVISIONS = 1000, MAX_CONTENT = 4_000_000;
const rayId = /^ray-[a-f0-9]{40}$/;

export function fields(body, required, optional = []) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('body', 'Send a JSON object.');
  for (const name of required) if (!Object.hasOwn(body, name)) invalid(name, `Send ${name}.`);
  for (const name of Object.keys(body)) if (!required.includes(name) && !optional.includes(name)) invalid(name, 'This field is not used here.');
  return body;
}
export function text(value, field, max, {blank = false, lines = true, label = field} = {}) {
  if (typeof value !== 'string') invalid(field, `${label} must be text.`);
  if (!blank && !value.trim()) invalid(field, `${label} cannot be empty.`);
  if (value.length > max) invalid(field, `${label} can have at most ${max} characters.`);
  if (!value.isWellFormed() || (lines ? /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\0-\x1f\x7f]/).test(value))
    invalid(field, `${label} contains characters that cannot be saved.`);
  return value;
}

export const blankBrief = (title, question) => ({title, question, findings:[], judgment:'', confidence:'Insufficient', uncertainty:''});
export const caseTitle = value => text(value, 'title', 200, {lines:false, label:'The title'});
export const caseQuestion = value => text(value, 'question', 1000, {label:'The question'});

export function checkBrief(body, evidence) {
  fields(body, ['title', 'question', 'findings', 'judgment', 'confidence', 'uncertainty']);
  if (!Array.isArray(body.findings) || body.findings.length > 20) invalid('findings', 'A brief holds up to 20 findings.');
  if (!CONFIDENCE.includes(body.confidence)) invalid('confidence', `Confidence must be one of: ${CONFIDENCE.join(', ')}.`);
  const held = new Set(evidence.map(item => item.id));
  const findings = body.findings.map((finding, index) => {
    const label = `Finding ${index + 1}`, seen = new Set();
    if (!finding || typeof finding !== 'object' || Object.keys(finding).sort().join() !== 'citations,text') invalid('findings', `${label} needs text and citations.`);
    text(finding.text, 'findings', 2000, {blank:true, label});
    if (!Array.isArray(finding.citations) || finding.citations.length > 20) invalid('findings', `${label} can have up to 20 citations.`);
    return {text:finding.text, citations:finding.citations.map(citation => {
      if (!citation || typeof citation !== 'object' || Object.keys(citation).sort().join() !== 'evidenceId,relation' || !RELATIONS.includes(citation.relation))
        invalid('findings', `${label} has a citation that is not valid.`);
      if (!held.has(citation.evidenceId)) invalid('findings', `${label} cites evidence that this case does not hold.`);
      if (seen.has(citation.evidenceId)) invalid('findings', `${label} cites the same record twice.`);
      seen.add(citation.evidenceId);
      return {evidenceId:citation.evidenceId, relation:citation.relation};
    })};
  });
  return {
    title:caseTitle(body.title), question:caseQuestion(body.question), findings,
    judgment:text(body.judgment, 'judgment', 4000, {blank:true, label:'The judgment'}), confidence:body.confidence,
    uncertainty:text(body.uncertainty, 'uncertainty', 4000, {blank:true, label:'The uncertainty statement'}),
  };
}
export function missingFromBrief(brief) {
  const missing = [];
  if (!brief.findings.length || brief.findings.some(finding => !finding.text.trim() || !finding.citations.length)) missing.push('findings');
  if (!brief.judgment.trim()) missing.push('judgment');
  if (!brief.uncertainty.trim()) missing.push('uncertainty');
  return missing;
}

export const originOf = record => ({group:record.originGroup, basis:record.originBasis, note:record.originNote});
export function checkCorrection(body) {
  fields(body, ['originGroup', 'originBasis', 'originNote', 'reason']);
  if (!ORIGIN_BASES.includes(body.originBasis)) invalid('originBasis', `The basis must be one of: ${ORIGIN_BASES.join(', ')}.`);
  return {
    to:{group:text(body.originGroup, 'originGroup', 150, {lines:false, label:'The source group'}), basis:body.originBasis,
      note:text(body.originNote, 'originNote', 500, {blank:true, label:'The origin note'})},
    reason:text(body.reason, 'reason', 1000, {label:'The reason'}),
  };
}

// Records stay exactly as they arrived. The app's own import rules decide whether they are usable.
export function checkBatch(input, today) {
  let batch;
  try {
    batch = validateSourceBatch(input);
    for (const record of batch.records) {
      if (batch.sourceSystem === RAY_SYSTEM && (!rayId.test(record.externalRecordId) || !validRevision(record))) throw Error(`${record.externalRecordId} is not a valid Ray record.`);
      const checked = normalizeSourceDocument({...record, id:'check', supersedesDocumentId:'', reviewNote:'', importBatchId:'', externalRecordId:''});
      if (checked.recordedAt > today) throw Error(`${record.externalRecordId} has a recorded date in the future.`);
    }
  } catch (error) { invalid('batch', error.message); }
  return batch;
}
export function checkRecordIds(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || new Set(ids).size !== ids.length || !ids.every(id => typeof id === 'string' && rayId.test(id)))
    invalid('recordIds', 'Choose 1 to 50 different Ray reports.');
  return ids;
}

// Ray stamps every capture with a new retrieval time, and an analyst may already
// have reviewed the origin. Neither makes a known report a different report.
const withoutRetrieval = note => note.replace(/ Retrieved [^ ]+\.$/, '');
function identity(record, sourceSystem) {
  const {assessmentId, recordedAt, originGroup, originBasis, originNote, supersedesExternalRecordId, revisionNote, ...same} = record;
  if (sourceSystem === RAY_SYSTEM) return JSON.stringify([same.title, same.publisher, same.url, same.reportedAt, same.language, same.locator,
    withoutRetrieval(same.accessNote), same.excerpt, same.synthetic]);
  return JSON.stringify(Object.entries({...same, recordedAt, originGroup, originBasis, originNote, supersedesExternalRecordId, revisionNote}).sort());
}

// A file only claims to come from Ray. When Ray itself lists the same record, every field that
// says what the report is and where it came from is compared. Only capture details may differ.
const SOURCE_FIELDS = ['title', 'publisher', 'url', 'reportedAt', 'language', 'locator', 'accessNote', 'excerpt', 'synthetic',
  'originGroup', 'originBasis', 'originNote', 'supersedesExternalRecordId', 'revisionNote'];
const sourceValue = (record, name) => name === 'accessNote' ? withoutRetrieval(record.accessNote) :
  name === 'revisionNote' ? record.revisionNote.replace(/ Earlier wording captured [^ ]+\.$/, '') : record[name];
export const sourceDifferences = (held, live) => SOURCE_FIELDS.filter(name => sourceValue(held, name) !== sourceValue(live, name));

// A link is drawn only between records this case holds, and never in a circle.
function linkReplacements(evidence) {
  const items = evidence.map(item => ({...item, replaces:null, replacedBy:null}));
  const find = item => items.find(other => other !== item && other.intake.sourceSystem === item.intake.sourceSystem &&
    other.original.externalRecordId === item.original.supersedesExternalRecordId);
  for (const item of items) {
    const earlier = item.original.supersedesExternalRecordId && find(item);
    if (!earlier || earlier.replacedBy) continue;
    let step = earlier;
    while (step && step !== item) step = items.find(other => other.id === step.replaces);
    if (!step) { item.replaces = earlier.id; earlier.replacedBy = item.id; }
  }
  return items;
}

export function addRecords(evidence, records, intake) {
  const held = new Map(evidence.filter(item => item.intake.sourceSystem === intake.sourceSystem).map(item => [item.original.externalRecordId, item]));
  const added = [], alreadyHeld = [], reused = [], checks = [], items = [...evidence];
  for (const record of records) {
    const externalRecordId = record.externalRecordId, known = held.get(externalRecordId);
    if (known && known.intake.method === 'file' && intake.method === 'ray_feed') {
      const differences = sourceDifferences(known.original, record);
      checks.push({evidenceId:known.id, result:differences.length ? 'different' : 'confirmed', differences, record});
      alreadyHeld.push({externalRecordId, evidenceId:known.id});
      continue;
    }
    if (known) {
      if (identity(known.original, intake.sourceSystem) !== identity(record, intake.sourceSystem)) reused.push(externalRecordId);
      else alreadyHeld.push({externalRecordId, evidenceId:known.id});
      continue;
    }
    const id = `ev-${items.length + 1}`;
    items.push({id, original:record, intake, origin:originOf(record), corrections:[], replaces:null, replacedBy:null});
    added.push({externalRecordId, evidenceId:id});
  }
  if (reused.length) fail(409, 'evidence_id_reused', 'A record with this ID is already held with different content. Nothing was added.', {externalRecordIds:reused});
  if (items.length > MAX_EVIDENCE) fail(507, 'storage_full', `A case holds up to ${MAX_EVIDENCE} records. Nothing was added.`);
  return {evidence:added.length ? linkReplacements(items) : evidence, added, alreadyHeld, checks};
}
