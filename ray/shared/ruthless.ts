import { indiaDay, publisherTimestampLabel, type SourceUpdate } from './updates.ts';

export const publisherGroup = (record: SourceUpdate) =>
  record.publisherId.startsWith('bbc-') ? 'bbc' : record.publisherId;

export type SourceOrigin = {
  basis: 'Issuing authority' | 'Stated credit' | 'Not established';
  group: string; note: string;
};
const agencies: [RegExp, string][] = [
  [/^(?:pti|press trust of india)$/i, 'pti'], [/^(?:ani|asian news international)$/i, 'ani'],
  [/^(?:ians|indo-asian news service)$/i, 'ians'], [/^(?:uni|united news of india)$/i, 'uni'],
  [/^reuters$/i, 'reuters'], [/^(?:afp|agence france-presse)$/i, 'afp'], [/^(?:ap|associated press)$/i, 'ap'],
];
// Where the information came from, using only what the publisher's feed states.
// Two newsrooms can carry one agency story, so a publisher's name proves nothing by itself.
export function sourceOrigin(record: SourceUpdate): SourceOrigin {
  if (record.primary) return { basis: 'Issuing authority', group: publisherGroup(record), note: record.publisher + ' issued this statement.' };
  const byline = record.byline?.trim();
  const agency = byline && agencies.find(([name]) => byline.split(/\s*(?:,|\/|&|\band\b)\s*/i).some(part => name.test(part)))?.[1];
  if (agency) return { basis: 'Stated credit', group: agency, note: 'The publisher credits ' + byline + '.' };
  return { basis: 'Not established', group: publisherGroup(record),
    note: byline ? 'Publisher byline: ' + byline + '. Check the original for agency credits.' : 'The feed names no author or agency.' };
}

export type Passage = { record: SourceUpdate; excerpt: string };

export async function sourceRecord({record, excerpt}: Passage) {
    const url = new URL(record.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2000)
      throw Error('Select a public HTTPS source without embedded credentials.');
    if (!record.retrievedAt || !Number.isFinite(Date.parse(record.retrievedAt)))
      throw Error('Missing retrieval time. Refresh and reselect the report.');
    const captured = new Date(record.retrievedAt).toISOString().slice(0, 10);
    const reportedAt = record.publisherDate ?? new Date(record.publishedAt).toISOString().slice(0, 10);
    if (reportedAt > captured && !(record.publisherDate && reportedAt <= indiaDay(Date.parse(record.retrievedAt))))
      throw Error('The report date is later than its retrieval date.');
    // A date-only release can already carry the next day's date in India.
    const recordedAt = reportedAt > captured ? reportedAt : captured;
    const quote = excerpt.trim();
    const field = record.title.includes(quote) ? 'headline' : 'summary';
    if (!quote || (field === 'summary' && !record.summary.includes(quote)))
      throw Error('Use an exact passage from the displayed headline or summary.');
    const stamp = publisherTimestampLabel(record);
    const origin = sourceOrigin(record);
    // A later refresh of the same passage should retain its first capture in intake.
    const identity = JSON.stringify([publisherGroup(record), url.href, stamp, record.title, field, quote]);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
    const key = Array.from(new Uint8Array(digest).slice(0, 20), n => n.toString(16).padStart(2,'0')).join('');
    return {
      externalRecordId: 'ray-' + key, assessmentId: 'public-safety-research',
      title: record.title.slice(0, 200).replace(/[\uD800-\uDBFF]$/, ''),
      publisher: record.publisher, originGroup: origin.group, originBasis: origin.basis, originNote: origin.note,
      url: url.href, reportedAt, recordedAt,
      language: 'Unconfirmed', locator: 'Ray · normalized publisher feed ' + field,
      accessNote: 'Public feed. Check publisher terms before redistribution. ' + stamp +
        '. Retrieved ' + record.retrievedAt + '.',
      excerpt: quote, synthetic: false, supersedesExternalRecordId: '', revisionNote: '',
    };
}

// Link a changed headline to the wording captured before it.
export async function headlineRecord(record: SourceUpdate) {
  const row = await sourceRecord({ record, excerpt: record.title });
  if (!record.revises) return row;
  const earlier = await sourceRecord({ record: record.revises, excerpt: record.revises.title });
  return { ...row, supersedesExternalRecordId: earlier.externalRecordId,
    revisionNote: 'The publisher changed this headline. Earlier wording captured ' + record.revises.retrievedAt + '.' };
}

export async function createRuthlessBatch(passages: Passage[], acknowledged: boolean) {
  if (!acknowledged) throw Error('Review source reuse conditions first.');
  if (!passages.length || passages.length > 6) throw Error('Select one to six reports.');
  const records = await Promise.all(passages.map(passage =>
    passage.excerpt.trim() === passage.record.title ? headlineRecord(passage.record) : sourceRecord(passage)));
  if (new Set(records.map(row => row.externalRecordId)).size !== records.length)
    throw Error('Remove duplicate passages.');
  return {
    format: 'ruthless-source-batch', version: 2, sourceSystem: 'omnis-ray-v1',
    label: 'Ray · Global Updates',
    permissionNote: 'Exporter acknowledged source conditions for research review. Verify rights and underlying sources independently.',
    records,
  };
}
