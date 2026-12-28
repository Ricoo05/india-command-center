import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {rayFeed} from '../collection/ray-feed.mjs';
import {demoWorkspace,stageDocument,incorporateDocument,exportAssessment} from '../dist/threat-core.mjs';
import {linkReviewPair,retainLinkReview} from '../dist/link-review-core.mjs';
import {feedVerification,verificationIndex,verificationLine} from '../dist/verification.mjs';
import {possibleSameEvents} from '../dist/event-match.mjs';

const at='2026-10-05',excerpt=name=>`${name} account: routine smoke check at Cedar depot on 3 October 2026.`;
const origins={authority:'Issuing authority',agencyA:'Stated credit',agencyB:'Stated credit',unknown:'Not established',unknown2:'Not established'};
function workspace(...names){return names.reduce((w,name)=>stageDocument(w,{id:name,assessmentId:'training-domestic',title:`Authored ${name}`,publisher:`Authored ${name}`,originGroup:name.replace(/\d$/,''),originBasis:origins[name.split('-')[0]],originNote:'',url:'',reportedAt:'2026-10-03',recordedAt:'2026-10-03',language:'English',locator:'Paragraph 1',accessNote:'Authored test source.',synthetic:true,excerpt:excerpt(name),accessAcknowledged:true},at),demoWorkspace());}
function link(w,left,right,extra={}){return retainLinkReview(w,{id:`${left}-${right}`,asOf:at,snapshot:linkReviewPair(w,`source_excerpt:${left}`,`source_excerpt:${right}`,at),reviewer:'Analyst label',note:'Authored comparison.',placeRelation:'Matches',timeRelation:'Matches',conclusion:'Same event proposed',reportRelationship:'Other related account',leftPlaceQuote:'Cedar depot',rightPlaceQuote:'Cedar depot',leftTimeQuote:'3 October 2026',rightTimeQuote:'3 October 2026',...extra},at);}
const code=(w,id)=>verificationIndex(w).get(`source_excerpt:${id}`)?.code;

test('a report stays on one source until an analyst matches it, and only an authority release is official',()=>{
  const w=workspace('authority','agencyA','agencyB');
  assert.deepEqual(['authority','agencyA','agencyB'].map(id=>code(w,id)),['official','single','single']);
  const unrelated=link(w,'agencyA','agencyB',{placeRelation:'Unknown',timeRelation:'Unknown',conclusion:'Insufficient context',reportRelationship:'Unknown'});
  assert.equal(code(unrelated,'agencyA'),'single');
});
test('different stated origins count as separate, while reposts and unknown origins count as repetition',()=>{
  const w=workspace('agencyA','agencyB','unknown','unknown2');
  assert.equal(code(link(w,'agencyA','agencyB'),'agencyB'),'separate');
  assert.equal(code(link(w,'agencyA','agencyB',{reportRelationship:'Repost'}),'agencyA'),'repeated');
  assert.equal(code(link(w,'agencyA','unknown'),'agencyA'),'repeated');
  assert.equal(code(link(w,'unknown','unknown2'),'unknown'),'repeated');
});
test('matches carry through a chain, an official release confirms, and a contradiction outranks both',()=>{
  const chain=link(link(workspace('authority','agencyA','unknown'),'authority','agencyA'),'agencyA','unknown');
  assert.deepEqual(['authority','agencyA','unknown'].map(id=>code(chain,id)),['official','confirmed','confirmed']);
  assert.equal(verificationIndex(chain).get('source_excerpt:unknown').matched.length,2);
  const disputed=link(chain,'authority','unknown',{reportRelationship:'Contradictory account'});
  assert.deepEqual(['authority','agencyA','unknown'].map(id=>code(disputed,id)),['conflict','conflict','conflict']);
});
test('a corrected source ends the match made on its earlier wording',()=>{
  const w=link(workspace('authority','agencyA'),'authority','agencyA');
  const corrected=stageDocument(w,{...w.documents.find(d=>d.id==='agencyA'),id:'agencyA-new',excerpt:'Authored correction: no check took place.',supersedesDocumentId:'agencyA',revisionNote:'Authored correction.',recordedAt:at,reviewNote:'',accessAcknowledged:true},at);
  assert.equal(code(corrected,'agencyA'),undefined);assert.equal(code(corrected,'agencyA-new'),'single');assert.equal(code(corrected,'authority'),'official');
});
test('the brief states verification for each record, and no status claims that a report is true',()=>{
  const w=incorporateDocument(workspace('agencyA'),'agencyA',{id:'ev-a',statement:'Authored statement.',claimState:'Reported',relation:'Supports',reviewNote:'Read the authored source.',accessAcknowledged:true},at);
  const brief=exportAssessment(w,'training-domestic');
  assert.match(brief,/One source only: .*ev-a/);assert.match(brief,/Verification: One source only\./);
  for(const status of verificationIndex(w).values())assert.doesNotMatch(verificationLine(status),/\b(?:true|proven|proved|fact)\b/i);
  assert.equal(feedVerification({originBasis:'Issuing authority'}).code,'official');assert.equal(feedVerification({originBasis:'Stated credit'}).code,'single');
});
test('event matching joins different wording for one event and rejects other places, one publisher and distant dates',()=>{
  const row=(id,publisher,text,date='2026-10-03')=>({id,publisher,text,date});
  const filler=['Budget talks open','River festival begins','School term dates set','New stamp issued','Library hours change'].map((text,i)=>row('f'+i,'C',text));
  const match=(...rows)=>possibleSameEvents([...rows,...filler],{minimumScore:4});
  const a=row('a','A','Six cricketers killed in road accident in Kurnool district');
  const [pair]=match(a,row('b','B','Returning with trophy, 6 Andhra cricketers die in highway crash'));
  assert.deepEqual([pair.left.id,pair.right.id],['a','b']);assert.deepEqual(pair.reasons.places,['andhra']);assert.deepEqual(pair.reasons.numbers,['6']);
  assert.equal(match(a,row('b','B','Six cricketers killed in road accident in Punjab')).length,0);
  assert.equal(match(a,row('b','A','6 Andhra cricketers die in highway crash')).length,0);
  assert.equal(match(a,row('b','B','6 Andhra cricketers die in highway crash','2026-10-09')).length,0);
  assert.equal(match(row('c','A','Cricketers road opening ceremony today'),row('d','B','Cricketers road race')).length,0);
});
test('the relay passes Ray’s rising reports to the browser',async t=>{
  const earlyWarning={status:'READY',day:'2026-10-02',warnings:[],evaluation:'Authored fixture.'},before=process.env.RAY_FEED_PORT;
  const ray=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({format:'omnis-ray-feed-v2',scope:'india',records:[],links:[],sources:[],omitted:0,retrievedAt:null,news:{status:'OK',reports:[]},earlyWarning}));});
  await new Promise(done=>ray.listen(0,'127.0.0.1',done));process.env.RAY_FEED_PORT=String(ray.address().port);
  t.after(()=>{ray.close();if(before===undefined)delete process.env.RAY_FEED_PORT;else process.env.RAY_FEED_PORT=before;});
  let status,body;await rayFeed({method:'GET',url:'/api/ray/feed',headers:{'x-ray-feed':'1'}},{writeHead(code){status=code;},end(text){body=JSON.parse(text);}},'');
  assert.equal(status,200);assert.deepEqual(body.earlyWarning,earlyWarning);
});
