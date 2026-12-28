import {test,expect} from '@playwright/test';
test('investigation records retain manual sources, uncertainty and contradiction flags',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Investigations',exact:true}).click();await page.getByLabel('Title',{exact:true}).fill('V2 verification workflow');await page.getByLabel('Research topic',{exact:true}).fill('Environment');await page.getByLabel('Geographic and source uncertainty').fill('Position approximate; source needs corroboration.');await page.getByText('Add an original source',{exact:true}).click();await page.getByLabel('Source title',{exact:true}).fill('Explicit browser fixture');await page.getByLabel('Source HTTPS URL').fill('https://example.com/');await page.getByRole('button',{name:'Add source reference'}).click();await page.getByLabel('Verification for Explicit browser fixture').selectOption('disputed');await page.getByLabel('Contradiction',{exact:true}).check();await page.getByRole('button',{name:'Save investigation'}).click();await expect(page.locator('.investigation-editor [role=status]')).toHaveText('Saved locally.');await page.getByRole('button',{name:'Close dialog'}).click();await page.getByRole('button',{name:'Investigations',exact:true}).click();await page.getByLabel('Saved investigations').selectOption({label:'V2 verification workflow'});await expect(page.getByLabel('Geographic and source uncertainty')).toHaveValue('Position approximate; source needs corroboration.');await expect(page.getByLabel('Contradiction',{exact:true})).toBeChecked();await expect(page.getByLabel('Verification for Explicit browser fixture')).toHaveValue('disputed');
});
test('V2 default is orbital; source panels leave the original canvas and its size intact',async({page})=>{
 await page.goto('/');await expect(page.locator('.globe-canvas[data-ready=true]')).toBeVisible();await expect(page.locator('.context-inspector')).toBeVisible();await page.getByRole('button',{name:'Close inspector',exact:true}).click();await expect(page.locator('.context-inspector')).toHaveCount(0);
 await expect(page.locator('.map-telemetry')).toContainText('13,500');const canvas=await page.locator('.globe-canvas canvas').elementHandle();const before=await page.locator('.globe-stage').boundingBox();
 await page.getByRole('button',{name:'Public Cameras',exact:true}).click();await expect(page.locator('.tool-browser')).toBeVisible();expect(await canvas!.evaluate(el=>el.isConnected)).toBe(true);expect(await page.locator('.globe-stage').boundingBox()).toEqual(before);
 await page.getByRole('button',{name:'Close camera browser'}).click();await page.getByRole('button',{name:'Hide all',exact:true}).click();await expect(page.getByRole('button',{name:'Show earthquakes layer'})).toHaveAttribute('aria-pressed','false');await page.getByRole('button',{name:'Show all',exact:true}).click();await expect(page.getByRole('button',{name:'Hide earthquakes layer'})).toHaveAttribute('aria-pressed','true');
});
test('remote basemap failure has a truthful fallback and does not block Earth',async({page})=>{
 await page.route('**/services.arcgisonline.com/**',route=>route.abort());await page.goto('/');await expect(page.locator('.globe-canvas[data-ready=true]')).toBeVisible();await expect(page.locator('.map-loading')).toHaveCount(0,{timeout:18000});await expect(page.locator('.imagery-notice')).toContainText('historical basemap');await expect(page.locator('.map-source-credit')).toContainText('NATURAL EARTH II');await page.getByRole('button',{name:'Zoom in',exact:true}).click();await expect(page.locator('.map-telemetry')).not.toContainText('13,500');
});
test('automatically matched news links stay out of the published list and do not move the globe',async({page})=>{
 const lead={id:'gdelt:example',category:'attack',place:'Fixture town, India',countryCode:'IN',lat:29.18,lon:77.14,precision:'place',eventDay:'2026-11-07',indexedAt:'2026-11-07T01:30:00Z',sourceUrl:'https://example.com/article',publisher:'example.com',code:'180'};
 await page.route('**/api/incidents',route=>route.fulfill({json:{status:'OK',retrievedAt:lead.indexedAt,latestBatch:lead.indexedAt,reports:[lead],maritime:{status:'OK',retrievedAt:lead.indexedAt}}}));
 await page.goto('/');
 await page.getByRole('button',{name:'Explore incident reports'}).click();
 const desk=page.locator('.incident-desk'),label=page.locator('.map-location-label'),home=await label.innerText();
 await page.getByRole('button',{name:'Published reports',exact:true}).click();
 await expect(desk.getByText('0 published reports')).toBeVisible();
 await expect(desk.getByText('Fixture town, India')).toHaveCount(0);
 await page.getByRole('button',{name:'News review',exact:true}).click();
 await page.getByRole('button',{name:'Inspect news link from example.com'}).click();
 await expect(page.getByRole('link',{name:'Open original article'})).toHaveAttribute('href',lead.sourceUrl);
 await expect(label).toHaveText(home,{useInnerText:true});await expect(label).not.toContainText('Fixture town');
 await expect(page.getByRole('button',{name:'Use source in research brief'})).toHaveCount(0);
});
test('close-up rendering and the traffic link follow the globe viewpoint',async({page})=>{
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('/');
 const traffic=page.getByRole('link',{name:'Open Google Maps traffic for this view'});
 await expect(traffic).toHaveAttribute('href',/layer=traffic/);
 await page.getByRole('textbox',{name:'Search locations'}).fill('55.8663, -4.2639');
 await page.getByRole('button',{name:'Submit location search'}).click();
 await expect(traffic).toHaveAttribute('href',/center=55\.866\d+%2C-4\.263\d+/);
 await page.getByRole('button',{name:'Close inspector'}).click();
 await page.getByRole('button',{name:'Zoom to local detail'}).click();
 await expect.poll(async()=>{
  const value=await page.locator('[data-render-buffer]').getAttribute('data-render-buffer',{timeout:5000});
  return Number(value?.split('x')[0]);
 }).toBeGreaterThanOrEqual(3839);
 const canvas=page.locator('.globe-canvas canvas');
 const box=await canvas.boundingBox();
 await page.mouse.move(box!.x+box!.width*.48,box!.y+box!.height*.5);
 await page.mouse.down();
 await page.mouse.move(box!.x+box!.width*.58,box!.y+box!.height*.52,{steps:8});
 await expect(page.locator('.globe-canvas')).toHaveAttribute('data-render-mode','interactive');
 expect(await canvas.evaluate(element=>(element as HTMLCanvasElement).width*(element as HTMLCanvasElement).height)).toBeLessThanOrEqual(1920*1080);
 await page.mouse.up();
 await expect(page.locator('.globe-canvas')).toHaveAttribute('data-render-mode','detail');
 await expect.poll(async()=>Number((await page.locator('[data-render-buffer]').getAttribute('data-render-buffer'))?.split('x')[0])).toBeGreaterThanOrEqual(3839);
 await page.getByRole('button',{name:'4K close-up rendering'}).click();
 const stage=(await page.locator('.globe-stage').boundingBox())!;
 await expect(page.locator('[data-render-buffer]')).toHaveAttribute('data-render-buffer',Math.round(stage.width)+'x'+Math.round(stage.height));
 await expect(traffic).toHaveAttribute('href',/layer=traffic/);
});
test('research briefs save, restore, enforce counts and export actual draft references',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Research Briefs',exact:true}).click();await page.getByLabel('Brief title',{exact:true}).fill('V2 browser test brief');await page.getByLabel('Post 1 text').fill('Source reports an event. Details remain unverified.');await page.getByLabel('What is uncertain?').fill('Independent corroboration pending.');await page.getByRole('button',{name:'Add post to thread'}).click();await page.getByLabel('Post 2 text').fill('a'.repeat(281));await expect(page.getByRole('button',{name:'Copy post 2',exact:true})).toBeDisabled();await page.getByLabel('Post 2 text').fill('Follow-up research is needed.');await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.locator('.brief-footer [role=status]')).toContainText('Draft saved locally');
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export research brief'}).click();expect((await download).suggestedFilename()).toBe('omnis-research-brief.md');await page.getByRole('button',{name:'Close dialog'}).click();await page.reload();await page.getByRole('button',{name:'Research Briefs',exact:true}).click();await expect(page.getByLabel('Brief title',{exact:true})).toHaveValue('V2 browser test brief');await expect(page.getByLabel('Post 2 text')).toHaveValue('Follow-up research is needed.');await expect(page.getByRole('link',{name:'Open X manually'})).toHaveAttribute('href','https://x.com/compose/post');await page.screenshot({path:'docs/v2-brief-composer.png',animations:'disabled'});
});
test('full screen covers the whole app, keeps dialogs usable and can be left again',async({page})=>{
  await page.goto('/');const button=page.getByRole('button',{name:'Full screen',exact:true});
  await expect(button).toHaveAttribute('aria-pressed','false');await button.click();
  await expect(button).toHaveAttribute('aria-pressed','true');
  expect(await page.evaluate(()=>document.fullscreenElement===document.documentElement)).toBe(true);
  await page.getByRole('button',{name:'Settings',exact:true}).click();await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toBeHidden();
  if(await page.evaluate(()=>!!document.fullscreenElement))await button.click();
  await expect(button).toHaveAttribute('aria-pressed','false');
});
