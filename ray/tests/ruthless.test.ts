import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRuthlessBatch, sourceRecord } from '../shared/ruthless.ts';
import type { SourceUpdate } from '../shared/updates.ts';

const record: SourceUpdate = {
  id:'one', title:'Monthly bulletin', publisherId:'bbc-world', publisher:'BBC News',
  category:'world', primary:false, summary:'The bulletin contains public statistics.',
  url:'https://example.org/news', timeKind:'published', publishedAt:'2026-01-02T00:00:00Z',
  publisherDate:'2026-01-02', retrievedAt:'2026-01-03T04:00:00Z',
};
const passage = {record, excerpt:record.title};

test('Ray preserves date precision, publisher groups and passage identity across refreshes', async () => {
  const [first] = (await createRuthlessBatch([passage], true)).records;
  assert.equal(first.reportedAt, record.publisherDate);
  assert.equal(first.recordedAt, '2026-01-03');
  assert.match(first.accessNote, /Date only/);
  assert.equal(first.originGroup, 'bbc');
  const refreshed = await sourceRecord({...passage, record:{...record, retrievedAt:'2026-01-04T01:00:00Z'}});
  assert.equal(first.externalRecordId, refreshed.externalRecordId);
  const quote = await sourceRecord({record, excerpt:'public statistics'});
  assert.notEqual(first.externalRecordId, quote.externalRecordId);
});

test('Export rejects missing permissions, invented quotes and unreliable provenance', async () => {
  await assert.rejects(createRuthlessBatch([passage], false), /reuse/);
  await assert.rejects(createRuthlessBatch([passage, passage], true), /duplicate/);
  await assert.rejects(sourceRecord({record, excerpt:'unknown'}), /exact/);
  await assert.rejects(sourceRecord({...passage, record:{...record, retrievedAt:undefined}}), /retrieval/);
  await assert.rejects(sourceRecord({...passage, record:{...record, url:'https://secret@example.org'}}), /credentials/);
});
