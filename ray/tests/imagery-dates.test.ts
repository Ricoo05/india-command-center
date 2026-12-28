import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completedDataDate, latestDataDate } from '../shared/imagery.ts';
test('imagery defaults to a completed UTC day even when the provider advertises a future placeholder',()=>{
 const now=new Date('2026-11-03T18:00:00Z');
 assert.equal(completedDataDate('2026-11-05',now),'2026-11-02');
 assert.equal(completedDataDate('2026-11-03',now),'2026-11-02');
 assert.equal(completedDataDate('2026-11-01',now),'2026-11-01');
});
test('completed imagery dates handle leap days and UTC year boundaries',()=>{
 assert.equal(completedDataDate('2024-03-02',new Date('2024-03-01T00:10:00Z')),'2024-02-29');
 assert.equal(completedDataDate('2026-01-02',new Date('2026-01-01T23:59:00Z')),'2025-12-31');
});

test('the automatic imagery date can step back over days without pictures',()=>{
  const now=new Date('2026-12-28T06:00:00Z');
  assert.equal(latestDataDate('2026-12-02',0,now),'2026-12-02');
  assert.equal(latestDataDate('2026-12-02',2,now),'2026-11-30');
  assert.equal(latestDataDate('2026-12-28',1,now),'2026-12-26');
  assert.equal(latestDataDate('',1,now),'');
});
