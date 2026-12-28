import {test,expect} from '@playwright/test';
import {reviewedBrief} from '../../shared/brief';
import type {SourceUpdate} from '../../shared/updates';

test('publisher AI drafts open for review with original source links',async({page})=>{
  const publishedAt=new Date().toISOString();
  const report:SourceUpdate={id:'ai-fixture',title:'A public statement about an insurgency',summary:'Fixture report',
    publishedAt,timeKind:'published',category:'world',primary:true,publisher:'Fixture publisher',publisherId:'fixture',url:'https://example.com/fixture'};
  await page.route('**/api/updates',route=>route.fulfill({json:{retrievedAt:publishedAt,sources:[],records:[report]}}));
  await page.route('**/api/ai/status',route=>route.fulfill({json:{enabled:true,keyConfigured:true}}));
  await page.route('**/api/ai/publisher-draft',route=>{
    const body=route.request().postDataJSON();
    expect(body.sources).toEqual([{id:report.id,publishedAt}]);
    const draft=reviewedBrief(body.location,'One publisher reports: An authority issued a public statement.','Fixture uncertainty.',[report],'unverified');
    return route.fulfill({json:{...draft,origin:'ai',id:'500683ba-719c-41e1-9ae7-83bc8a2538b3'}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Global Updates',exact:true}).click();
  await page.getByLabel('Global update category').selectOption('terrorism');
  await page.getByLabel('Compare evidence',{exact:true}).check();
  await page.getByRole('button',{name:'Draft with AI'}).click();
  const brief=page.getByRole('dialog',{name:'Research Briefs'});
  await expect(brief.getByLabel('Post 1 text')).toHaveValue(/https:\/\/example\.com\/fixture/);
  const copy=brief.getByRole('button',{name:'Copy post 1'});
  await expect(copy).toBeDisabled();
  const openInX=brief.getByRole('link',{name:'Open post 1 in X'});
  await expect(openInX).toHaveCount(0);
  await brief.getByLabel('I checked the original sources').check();
  await brief.getByLabel('I checked the event time and location').check();
  await brief.getByLabel('I stated uncertainty and separated inference').check();
  await expect(copy).toBeEnabled();
  const editor=brief.getByLabel('Post 1 text');
  const draftText='Public statement & response #update\n'+report.url+'?a=1&b=2';
  await editor.fill(draftText);
  await expect(openInX).toBeVisible();
  const intent=new URL((await openInX.getAttribute('href'))!);
  expect(intent.origin+intent.pathname).toBe('https://x.com/intent/tweet');
  expect(intent.searchParams.get('text')).toBe(draftText);
  await brief.getByLabel('Post character limit').fill('500');
  await editor.fill('a'.repeat(281));
  await expect(copy).toBeEnabled();
  await expect(openInX).toHaveCount(0);
});

test('world reporting filters and topic watches keep publisher provenance visible',async({page})=>{
  const publishedAt=new Date(Date.now()-60000).toISOString();
  const base={summary:'Browser fixture',publishedAt,timeKind:'published',category:'world',primary:false,publisher:'BBC News · World',publisherId:'bbc-world'};
  const conflict={...base,id:'war-fixture',title:'Ceasefire talks resume in fixture region',url:'https://www.bbc.com/news/fixture-conflict'};
  const unrest={...base,id:'protest-fixture',title:'Protesters rally in fixture region',url:'https://www.bbc.com/news/fixture-unrest'};
  let updated=false,revised=false;
  const revision={...unrest,title:'Updated report on protesters in fixture region',timeKind:'updated',publishedAt:new Date().toISOString()};
  await page.route('**/api/updates',route=>route.fulfill({json:{retrievedAt:publishedAt,sources:[],records:updated?[revised?revision:unrest,conflict]:[conflict]}}));
  await page.goto('/');
  await page.getByRole('button',{name:'Global Updates',exact:true}).click();
  await expect(page.locator('.updates-list').getByText(conflict.title,{exact:true})).toBeVisible();
  await page.getByLabel('Global update category').selectOption('unrest');
  await expect(page.getByText('No updates match these filters.')).toBeVisible();
  await page.getByLabel('Watch topics').fill('protesters');
  updated=true;
  await page.getByRole('button',{name:'Refresh global updates'}).click();
  await expect(page.locator('.updates-list').getByText(unrest.title,{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Close dialog'}).click();
  const alert=page.getByLabel('New matching source reports');
  await expect(alert.getByRole('link')).toHaveAttribute('href',unrest.url);
  await expect(alert).toContainText('Review pending');
  await alert.getByRole('button',{name:'Review source evidence'}).click();
  await expect(page.getByText('Focused report')).toBeVisible();
  await expect(page.locator('.updates-list article').first()).toContainText(unrest.title);
  await page.getByLabel('Compare evidence',{exact:true}).first().check();
  revised=true;
  await page.getByRole('button',{name:'Refresh global updates'}).click();
  await expect(page.locator('.updates-list article').first()).toContainText(revision.title);
  await expect(page.getByText('A selected report has a newer timestamp.',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Close dialog'}).click();
  await expect(alert).toContainText('Updated · Review pending');
  await expect(alert).toContainText(revision.title);
});

test('updates require evidence from independent publishers and preserve the review in investigations',async({page})=>{
  const publishedAt=new Date().toISOString();
  const incidentTime='2026-11-11 16:30 UTC';
  const record={summary:'Explicit browser fixture for the evidence workflow.',publishedAt,timeKind:'published',category:'economy',primary:false};
  await page.route('**/api/updates',route=>route.fulfill({json:{
    retrievedAt:publishedAt,sources:[],records:[
      {...record,id:'fixture1',title:'Explicit fixture report one',url:'https://www.bbc.com/news/fixture-one',publisher:'BBC News · World',publisherId:'bbc-world'},
      {...record,id:'fixture2',title:'Explicit fixture report two',url:'https://www.bbc.com/news/fixture-two',publisher:'BBC News · Business',publisherId:'bbc-business'},
      {...record,id:'fixture3',title:'Explicit fixture official release',url:'https://www.federalreserve.gov/newsevents/pressreleases/fixture.htm',publisher:'Federal Reserve',publisherId:'fed',primary:true},
    ],
  }}));
  await page.addInitScript(()=>{
    const working={title:'Existing working draft',location:{name:'Fixture viewpoint',lat:0,lon:0,source:'Fixture'},
      eventTime:'',uncertainty:'',limit:280,posts:[{text:'Keep my previous draft.',classification:'Reported observation',sources:[]}],
      checklist:{originalSources:false,timeAndPlace:false,uncertainty:false,mediaRights:false}};
    localStorage.setItem('omnis.brief.working',JSON.stringify(working));
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Global Updates',exact:true}).click();
  const save=page.getByRole('button',{name:'Save evidence review',exact:true});
  await expect(save).toBeDisabled();
  await page.getByLabel('Claim supported by the sources').fill('Explicit test claim for the review workflow.');
  const timeInput=page.getByLabel('Incident or update time');
  await expect(timeInput).toHaveValue('');
  await timeInput.fill(incidentTime);
  await page.getByLabel('Source review uncertainty').fill('Browser fixtures only. No real event is asserted.');
  const checks=page.getByLabel('Compare evidence',{exact:true});
  await checks.nth(0).check();await checks.nth(1).check();
  await expect(page.getByText('1 publisher group selected.',{exact:false})).toBeVisible();
  await expect(save).toBeDisabled();
  await checks.nth(2).check();await expect(save).toBeEnabled();
  await save.click();
  await expect(page.locator('.updates-review [role=status]')).toContainText('Saved to Investigations');
  const create=page.getByRole('button',{name:'Create X draft'});
  await timeInput.fill('2026-11-11 17:00 UTC');
  await expect(create).toHaveCount(0);
  await timeInput.fill(incidentTime);
  await create.click();
  const draft=page.getByRole('dialog',{name:'Research Briefs'});
  await expect(draft.getByLabel('Post 1 text')).toHaveValue(/Explicit test claim[\s\S]*https:\/\/www\.federalreserve\.gov/);
  await expect(draft.getByText(/Research viewpoint ·/)).toBeVisible();
  await expect(draft.getByLabel('Event date and time (include time zone)')).toHaveValue(incidentTime);
  await draft.getByText('Sources for this post (3)',{exact:true}).click();
  await expect(draft.locator('.brief-source-time').first()).toContainText('Published · '+publishedAt);
  await page.getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('button',{name:'Research Briefs',exact:true}).click();
  await expect(page.getByLabel('Post 1 text')).toHaveValue('Keep my previous draft.');
  await page.getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('button',{name:'Investigations',exact:true}).click();
  await page.getByLabel('Saved investigations').selectOption({label:'Explicit test claim for the review workflow.'});
  await expect(page.getByLabel('Research topic')).toHaveValue('Global source review');
  await expect(page.getByLabel('Analyst notes')).toHaveValue(new RegExp('Incident or update time: '+incidentTime+'\\n\\nPublisher timestamps'));
  await expect(page.getByLabel('Verification for Explicit fixture official release')).toHaveValue('reviewed');
});
