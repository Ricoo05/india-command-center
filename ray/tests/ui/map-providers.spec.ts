import {test,expect} from '@playwright/test';
const providers=[
  {id:'google',name:'Google 3D imagery',configured:false,description:'Captured 3D imagery, not live video.',setupUrl:'https://developers.google.com/maps/documentation/tile/cloud-setup',billing:'Requires Google Cloud billing and the Map Tiles API.'},
  {id:'tomtom',name:'Live road traffic',configured:false,description:'Traffic-flow tiles.',setupUrl:'https://developer.tomtom.com/',billing:'Uses your provider quota.'},
  {id:'aisstream',name:'Global ship stream',configured:false,description:'Commercial vessel reports.',setupUrl:'https://aisstream.io/',billing:'Requires a provider key.'},
];
test.beforeEach(async({page})=>{
  await page.route('**/api/aviation/world',route=>route.fulfill({json:{records:[],status:'OFFLINE'}}));
});
test('missing map keys open connections without starting paid requests',async({page})=>{
  await page.route('**/api/connections',route=>route.fulfill({json:{providers}}));
  let requests=0;await page.route('**/api/google/3d/root',route=>{requests++;return route.abort();});
  await page.goto('/');await page.getByRole('button',{name:'Google 3D',exact:true}).click();
  await expect(page.getByRole('dialog',{name:'Map connections'})).toBeVisible();
  await expect(page.getByLabel('Google 3D imagery API key')).toHaveAttribute('type','password');
  await expect(page.getByText('Saving a key does not activate a map layer.',{exact:false})).toBeVisible();
  expect(requests).toBe(0);await page.getByRole('button',{name:'Close dialog'}).click();
  await page.getByRole('button',{name:'Layers',exact:true}).click();
  await page.getByLabel('TomTom traffic flow').click();
  await expect(page.getByRole('dialog',{name:'Map connections'})).toBeVisible();expect(requests).toBe(0);
});
test('public road conditions load without a key and display current station measurements',async({page})=>{
  const observedAt=new Date().toISOString();
  let requests=0,paidRequests=0;
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/api/connections',route=>route.fulfill({json:{providers}}));
  await page.route('**/api/road-traffic/tiles/**',route=>{paidRequests++;return route.abort();});
  await page.route('**/api/road-traffic/stations',route=>{
    requests++;
    return route.fulfill({json:{status:'OK',generatedAt:observedAt,retrievedAt:observedAt,stations:[
      {id:20002,name:'Finland station fixture',lat:63.05,lon:26.25,readings:[{direction:1,speedKmh:41,freeFlowPercent:54,vehiclesPerHour:600,observedAt}]},
    ]}});
  });
  await page.goto('/');
  expect(requests).toBe(0);
  await page.getByRole('button',{name:'Live traffic on globe'}).click();
  const panel=page.getByLabel('Road conditions',{exact:true});
  await expect(panel).toHaveAttribute('data-road-stations','1');
  await panel.getByRole('button',{name:'View Finnish stations'}).click();
  await panel.getByLabel('Inspect a nearby station').selectOption('20002');
  await expect(panel).toContainText('41 km/h');
  await expect(panel).toContainText('54%');
  await expect(panel).toContainText('600 vehicles');
  await expect(panel.getByRole('link',{name:'Original station data'})).toHaveAttribute('href',/\/stations\/20002\/data$/);
  await page.getByRole('button',{name:'Live traffic on globe'}).click();
  await expect(panel).toHaveCount(0);
  expect(paidRequests).toBe(0);
});
test('Google access failure leaves interactive satellite Earth',async({page})=>{
  await page.route('**/api/connections',route=>route.fulfill({json:{providers:providers.map(p=>({...p,configured:p.id==='google'}))}}));
  await page.route('**/api/google/3d/root',route=>route.fulfill({status:403,json:{error:'Explicit access-failure fixture'}}));
  await page.goto('/');await expect(page.locator('.globe-canvas[data-ready=true]')).toBeVisible();
  await page.getByRole('button',{name:'Google 3D',exact:true}).click();
  await expect(page.locator('.google-imagery-notice')).toContainText('Satellite remains visible.');
  await expect(page.locator('.globe-error')).toHaveCount(0);await page.getByRole('button',{name:'Satellite',exact:true}).click();
  await expect(page.locator('.google-imagery-notice')).toHaveCount(0);
});
test('overzoom identifies native detail and offers recovery',async({page})=>{
  const tileLevels:number[]=[];page.on('request',request=>{const match=request.url().match(/World_Imagery\/MapServer\/tile\/(\d+)\/(\d+)\/(\d+)/);if(match&&!(match[2]==='0'&&match[3]==='0'))tileLevels.push(Number(match[1]));});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.route('**/api/connections',route=>route.fulfill({json:{providers}}));
  await page.route('**/World_Imagery/MapServer/?f=json',route=>route.fulfill({json:{singleFusedMapCache:true,tileInfo:{rows:256,cols:256,origin:{x:-20037508.342787,y:20037508.342787},spatialReference:{wkid:102100},lods:Array.from({length:24},(_,level)=>({level,resolution:156543.033928/2**level,scale:591657527.591555/2**level}))}}}));
  await page.route('**/api/imagery/detail?**',route=>route.fulfill({json:{metadata:{resolution:.34,date:'2025-05-17',source:'Explicit test metadata',url:'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer'}}}));
  await page.goto('/');await page.getByRole('textbox',{name:'Search locations'}).fill('55.8663, -4.2639');await page.getByRole('button',{name:'Submit location search'}).click();
  await expect(page.getByRole('link',{name:'Open Google Maps traffic for this view'})).toHaveAttribute('href',/center=55\.866\d+%2C-4\.263\d+/);
  await page.getByRole('button',{name:'Close inspector'}).click();await page.getByRole('button',{name:'Zoom to local detail'}).click();
  for(let i=0;i<4;i++)await page.getByRole('button',{name:'Zoom in',exact:true}).click();
  await expect(page.locator('.source-quality-notice')).toContainText('34 cm per source pixel');
  await expect(page.locator('.source-quality-notice')).toContainText('cannot reveal more detail or live changes');
  const magnification=Number(await page.locator('.source-quality-notice').getAttribute('data-source-magnification'));
  await page.getByRole('button',{name:'4K close-up rendering'}).click();
  await expect.poll(async()=>Math.abs(Number(await page.locator('.source-quality-notice').getAttribute('data-source-magnification'))-magnification)).toBeLessThan(.11);
  await page.getByRole('button',{name:'Fit source detail'}).click();
  await expect(page.locator('.globe-canvas')).toHaveAttribute('data-render-mode','interactive');
  await expect(page.locator('.globe-canvas')).toHaveAttribute('data-render-mode','detail');
  await expect(page.locator('.source-quality-notice')).toHaveCount(0);
  expect(Math.max(0,...tileLevels)).toBeLessThanOrEqual(19);
});
