import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseUpdates} from '../server/updates.ts';
import {watchTerms,matchesWatch} from '../shared/update-watches.ts';
const base={name:'Official source',url:'https://example.org/feed',hosts:['example.org'],category:'economy' as const,primary:true};
test('RBI unzoned feed times remain explicit unknown UTC times',()=>{
  const date='Mon, 09 Nov 2026 18:55:00';
  const [row]=parseUpdates(`<rss><channel><item><title>Policy notice</title><link>https://example.org/release</link><pubDate>${date}</pubDate></item></channel></rss>`,{...base,id:'rbi'},Date.parse('2026-11-09T12:00:00Z'));
  assert.equal(row.publisherDate,'2026-11-09');assert.equal(row.publisherTimestamp,date);assert.match(row.timestampNote??'',/time zone is not supplied/);
});
test('SEBI date-only releases keep their source date and omit individual recovery cases',()=>{
  const item=(path:string)=>`<item><title>Published notice</title><link>https://example.org/${path}</link><pubDate>06 Nov, 2026 +0530</pubDate></item>`;
  const records=parseUpdates('<rss><channel>'+item('legal/circulars/notice.html')+item('enforcement/recovery-proceedings/private.html')+'</channel></rss>',{...base,id:'sebi'},Date.parse('2026-11-09T00:00:00Z'));
  assert.equal(records.length,1);assert.equal(records[0].publisherDate,'2026-11-06');assert.match(records[0].timestampNote??'',/without a publication time/);
});
test('watch topics match whole normalized words and phrases without treating awards as war',()=>{
  const terms=watchTerms('war, Oil, oil, Glasgow school of art');assert.equal(terms.length,3);
  assert.equal(matchesWatch({title:'Award ceremony',summary:'Local toil'},terms),false);
  assert.equal(matchesWatch({title:'Oil: supply update',summary:''},terms),true);
  assert.equal(matchesWatch({title:'Glasgow School-of-Art notice',summary:''},terms),true);
});
