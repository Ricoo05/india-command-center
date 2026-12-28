import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAnalyst,type Complete} from '../server/analyst.ts';
import {openDatabase} from '../server/database.ts';
import {publisherDraft} from '../server/publisher-draft.ts';
import {briefReport} from '../shared/brief.ts';
import {matchesReportingTopic,type SourceUpdate} from '../shared/updates.ts';

const report:SourceUpdate={
  id:'fixture-report',title:'Official statement on an insurgency',summary:'An authority issued a public statement.',
  url:'https://example.com/fixture',publishedAt:'2026-11-11T12:00:00.000Z',timeKind:'published',
  publisher:'Fixture publisher',publisherId:'fixture',category:'world',primary:true,
};
const location={name:'Private research viewpoint fixture',lat:0,lon:0,source:'Test'};

test('AI publisher drafts preserve attribution and original URLs without assigning event time',async()=>{
  const db=openDatabase(':memory:');
  let text='An authority issued a public statement.';
  const complete:Complete=async request=>{
    assert.equal(request.store,false);
    assert.ok(!JSON.stringify(request.input).includes(location.name));
    assert.match(JSON.stringify(request.input),/An authority issued a public statement/);
    return {output_text:JSON.stringify({summary:'Fixture',claims:[{text,classification:'Reported fact',sourceIds:[report.id]}],limitations:[],nextSteps:[]})};
  };
  try{
    const analyst=createAnalyst(db,'test-credential',complete);
    analyst.configure({enabled:true,model:'gpt-4.1-mini',dailyLimitUsd:.1,requestLimitUsd:.02});
    const draft=await publisherDraft(analyst.analyze,location,[report]);
    assert.equal(draft.origin,'ai');
    assert.equal(draft.eventTime,'');
    assert.equal(draft.posts[0].text,'One publisher reports: '+text+'\n\n'+report.url);
    assert.equal(draft.posts[0].sources[0].verification,'unverified');
    assert.equal(draft.posts[0].sources[0].observedAt,'');
    assert.match(briefReport(draft),/AI-assisted draft/);
    assert.equal(matchesReportingTopic(report,'terrorism'),true);
    text='Read another account at https://example.org.';
    await assert.rejects(publisherDraft(analyst.analyze,location,[report]),/could not be used/);
  }finally{db.close();}
});
