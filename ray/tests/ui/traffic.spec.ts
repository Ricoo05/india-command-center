import { test, expect } from '@playwright/test';
test('ship overview shows regional public reports without a stream connection',async({page})=>{
 const now=new Date().toISOString();
 await page.route('**/api/maritime/world',route=>route.fulfill({json:{
  status:'OK',retrievedAt:now,refreshSeconds:60,coverage:'Public ship reports from Finnish, Baltic and Norwegian waters.',
  sources:[{provider:'Norwegian Coastal Administration',licenseUrl:'https://data.norge.no/nlod/en/2.0',status:'OK',reportCount:1},{provider:'AISStream',licenseUrl:'https://aisstream.io/documentation',status:'NOT_CONNECTED',reportCount:0}],
  records:[{id:'vessel:258123456',kind:'vessel',name:'PUBLIC AIS FIXTURE',lat:63.2,lon:7.2,observedAt:now,provider:'Norwegian Coastal Administration',sourceUrl:'https://kystdatahuset.kystverket.no/ws/swagger/index.html',speedKnots:8,heading:90,altitudeFeet:null,type:'Cargo',details:{'Reported destination':'Fixture port'}}],
 }}));
 await page.goto('/');
 await page.getByRole('button',{name:'Maritime',exact:true}).click();
 await expect(page.getByRole('button',{name:'Ship overview'})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByRole('link',{name:'Norwegian Coastal Administration'})).toBeVisible();
 await expect(page.getByText('Optional connection')).toBeVisible();
 await page.getByRole('button',{name:/PUBLIC AIS FIXTURE/}).click();
 await expect(page.getByRole('heading',{name:'Vessel report',exact:true})).toBeVisible();
 await expect(page.locator('.context-inspector')).toContainText('Norwegian Coastal Administration');
 await expect(page.locator('.context-inspector')).toContainText('Fixture port');
});
test('aircraft sample coverage shows failures and opens a successful sample as a nearby search',async({page})=>{
 const now=new Date().toISOString();
 await page.route('**/api/aviation/world',route=>route.fulfill({json:{status:'PARTIAL',retrievedAt:now,records:[],areas:[
  {name:'Tokyo',lat:35.55,lon:139.78,radius:250,status:'OK',reportCount:0,retrievedAt:now},
  {name:'Dubai',lat:25.25,lon:55.36,radius:250,status:'OFFLINE',reportCount:0,retrievedAt:null},
 ]}}));
 await page.route('**/api/aviation?*',route=>route.fulfill({json:{status:'OK',retrievedAt:now,records:[]}}));
 await page.goto('/');
 await page.getByRole('button',{name:'Aviation',exact:true}).click();
 await page.getByText('1 / 2 sample areas responding',{exact:true}).click();
 await expect(page.getByRole('button',{name:'Dubai Unavailable'})).toBeVisible();
 const nearby=page.waitForRequest(request=>request.url().includes('/api/aviation?lat=35.55&lon=139.78&radius=250'));
 await page.getByRole('button',{name:/Tokyo 0 reports/}).click();
 await nearby;
 await expect(page.getByRole('button',{name:'Nearby',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(page.getByLabel('Traffic search radius')).toHaveValue('250');
});
test('aircraft outage shows historical reports and still allows source review',async({page})=>{
 const observedAt=new Date(Date.now()-180_000).toISOString();
 const record={id:'aircraft:abcdef',kind:'aircraft',name:'BAW123',lat:51.47,lon:-.45,
  provider:'adsb.lol',sourceUrl:'https://api.adsb.lol/v2/point/51.4700/-0.4500/100',
  observedAt,altitudeFeet:9000,speedKnots:250,heading:90,type:'A320',details:{}};
 await page.route('**/api/aviation/world',route=>route.fulfill({json:{status:'OFFLINE',records:[]}}));
 await page.route('**/api/aviation?*',route=>{
  const radius=new URL(route.request().url()).searchParams.get('radius');
  const lastAircraftSnapshot=radius==='100'?{capturedAt:observedAt,records:[record]}:undefined;
  return route.fulfill({json:{status:'OFFLINE',provider:record.provider,sourceUrl:record.sourceUrl,
   licenseUrl:'https://www.adsb.lol/docs/privacy-license',retrievedAt:null,records:[],error:'Provider request timed out',lastAircraftSnapshot}});
 });
 await page.goto('/');
 await page.getByRole('button',{name:'Aviation',exact:true}).click();
 await page.getByRole('button',{name:'Explore Heathrow airspace'}).click();
 await expect(page.getByRole('status').filter({hasText:'Source unavailable'})).toBeVisible();
 await expect(page.getByRole('note').filter({hasText:'last aircraft snapshot'})).toBeVisible();
 await page.getByRole('button',{name:/BAW123.*Historical/}).click();
 const inspector=page.locator('.context-inspector');
 await expect(inspector.getByRole('heading',{name:'Aircraft report',exact:true})).toBeVisible();
 await expect(inspector).toContainText('Report time');
 await expect(inspector).toContainText('9,000 feet');
 await page.getByLabel('Traffic search radius').selectOption('50');
 await expect(page.getByRole('heading',{name:'Aircraft reports unavailable'})).toBeVisible();
 await expect(page.locator('.traffic-record')).toHaveCount(0);
 await page.getByRole('button',{name:'Global Updates',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Global Updates',exact:true})).toBeVisible();
});
test('real airline reports open with source time and altitude',async({page})=>{await page.setViewportSize({width:1920,height:1080});await page.goto('/');await page.getByRole('button',{name:'Aviation',exact:true}).click();await page.getByRole('button',{name:'Explore Heathrow airspace'}).click();await expect(page.locator('.traffic-record').first()).toBeVisible({timeout:30000});await page.locator('.traffic-record').first().click();await expect(page.getByRole('heading',{name:'Aircraft report',exact:true})).toBeVisible();await expect(page.locator('.context-inspector')).toContainText('Report time');await expect(page.locator('.context-inspector')).toContainText('adsb.lol');await page.screenshot({path:'docs/aviation-reports.png',fullPage:true});});
test('real Fintraffic vessel reports open with source attribution and reported destination',async({page})=>{await page.setViewportSize({width:1920,height:1080});await page.goto('/');await page.getByRole('button',{name:'Maritime',exact:true}).click();await page.getByRole('button',{name:'Explore Helsinki waters'}).click();await expect(page.locator('.traffic-record').first()).toBeVisible({timeout:30000});await page.locator('.traffic-record').first().click();await expect(page.getByRole('heading',{name:'Vessel report',exact:true})).toBeVisible();await expect(page.locator('.context-inspector')).toContainText('Fintraffic Digitraffic');await expect(page.locator('.context-inspector')).toContainText('Reported destination');await page.screenshot({path:'docs/maritime-reports.png',fullPage:true});});
test('AI controls show the actual missing key state and cannot submit a request',async({page})=>{await page.goto('/');await page.getByRole('button',{name:'AI Analyst',exact:true}).click();await expect(page.getByText('No API key configured',{exact:false})).toBeVisible();await expect(page.getByRole('button',{name:'Analyze selected evidence'})).toBeDisabled();await expect(page.getByLabel('AI model')).toHaveValue('gpt-4.1-mini');await page.screenshot({path:'docs/ai-usage-controls.png',fullPage:true});});
test('airline profiles filter recent reports and link from a selected aircraft',async({page})=>{
 const observedAt=new Date().toISOString();
 const aircraft={kind:'aircraft',lat:55.87,lon:-4.3,observedAt,provider:'adsb.lol',sourceUrl:'https://api.adsb.lol/v2/point/55.87/-4.3/250',speedKnots:230,heading:90,altitudeFeet:9000,type:'A320',details:{}};
 await page.route('**/api/aviation/world',route=>route.fulfill({json:{status:'OK',retrievedAt:observedAt,records:[
  {...aircraft,id:'aircraft:abcdef',name:'BAW117'},
  {...aircraft,id:'aircraft:abcded',name:'AIC101'},
 ]}}));
 await page.goto('/');
 await page.getByRole('button',{name:'Explore aviation'}).click();
 await expect(page.locator('.traffic-record')).toHaveCount(2);
 await page.locator('.traffic-record').filter({hasText:'AIC101'}).click();
 await page.getByRole('button',{name:'View airline · Air India',exact:true}).click();
 await expect(page.getByLabel('Select airline')).toHaveValue('AIC');
 await expect(page.getByRole('heading',{name:'Air India',exact:true})).toBeVisible();
 await expect(page.locator('.traffic-record')).toHaveCount(1);
 await expect(page.getByRole('link',{name:'Air India profile and fleet'})).toHaveAttribute('href','https://www.airindia.com/in/en/about-us.html');
 await page.getByLabel('Show only this airline on the globe').check();
 await expect(page.locator('.category-rail')).toContainText('Globe filter · AIC');
 await page.getByLabel('Select airline').selectOption('');
 await expect(page.locator('.traffic-record')).toHaveCount(2);
 await expect(page.locator('.category-rail')).not.toContainText('Globe filter · AIC');
});
