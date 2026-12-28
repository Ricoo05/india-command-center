import { test, expect } from '@playwright/test';

test('a screen that cannot load says so and leaves the rest of Ray working',async({page})=>{
  await page.route(/\/assets\/Investigations-[^/]+\.js$/,route=>route.abort());
  await page.goto('/');await page.getByRole('button',{name:'Investigations',exact:true}).first().click();
  await expect(page.getByRole('alert').filter({hasText:'Investigations could not open'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Reload Ray'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Search locations')).toBeVisible();
  await expect(page.getByRole('button',{name:'Zoom in'})).toBeVisible();
});

test('a double click saves one viewpoint and one investigation',async({page})=>{
  const posts:string[]=[];
  for(const path of ['bookmarks','investigations'])await page.route('**/api/'+path,async route=>{
    if(route.request().method()!=='POST')return route.fulfill({json:[]});
    posts.push(path);const saved=route.request().postDataJSON() as object;
    await route.fulfill({status:201,json:{...saved,id:'00000000-0000-4000-8000-00000000000'+posts.length,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z'}});
  });
  await page.goto('/');const save=page.getByRole('button',{name:'Save viewpoint'}).first();
  await expect(page.locator('.globe-canvas')).toHaveAttribute('data-ready','true',{timeout:30000});
  await save.dblclick();await expect.poll(()=>posts.length).toBeGreaterThan(0);await page.waitForTimeout(500);
  expect(posts).toEqual(['bookmarks']);
  await page.getByRole('button',{name:'Investigations',exact:true}).first().click();
  await page.getByRole('dialog').getByRole('button',{name:/^Save/}).first().dblclick();await page.waitForTimeout(500);
  expect(posts.filter(path=>path==='investigations')).toHaveLength(1);
});

test('a place found by coordinates shows both numbers',async({page})=>{
  await page.goto('/');await page.getByLabel('Search locations').fill('28.6139, 77.2090');await page.keyboard.press('Enter');
  await expect(page.locator('.map-location-label strong')).toHaveText('28.6139, 77.2090');
});

test('the closed phone menu is out of reach, and Escape closes an open one',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto('/');
  const drawer=page.locator('.hud-left-rail'),toggle=page.getByRole('button',{name:'Toggle queue and layers'});
  await expect(drawer).toBeHidden();
  await toggle.click();await expect(drawer).toBeVisible();
  await page.getByRole('button',{name:'Close queue drawer'}).focus();await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();await expect(toggle).toBeFocused();
});

test('a phone leaves room to draw on the globe',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.goto('/');
  await expect(page.locator('.globe-canvas')).toHaveAttribute('data-ready','true',{timeout:30000});
  await page.getByRole('button',{name:'Toggle queue and layers'}).click();await page.getByRole('button',{name:'Map Tools',exact:true}).click();
  await page.getByRole('button',{name:'Draw area'}).click();
  const globe=await page.locator('.globe-canvas').boundingBox(),panel=await page.getByLabel('Map tools panel').boundingBox();
  expect(panel!.y-globe!.y).toBeGreaterThan(300);
  for(const [x,y] of [[170,320],[230,320],[200,370]])await page.mouse.click(x,y);
  await expect(page.getByText('3 / 500 points')).toBeVisible();
  await expect(page.getByRole('button',{name:'Save annotation'})).toBeEnabled();
});

test('an unfinished brief survives closing the window',async({page})=>{
  const errors:string[]=[];page.on('console',message=>{if(message.type()==='error'&&/URL|zod/i.test(message.text()))errors.push(message.text());});
  await page.goto('/');await page.getByRole('button',{name:'Research Briefs',exact:true}).first().click();
  const editor=page.getByRole('dialog');await editor.locator('.brief-post-editor textarea').first().fill('Half-written note');
  await editor.locator('.brief-post-editor details summary').first().click();
  await editor.getByRole('button',{name:'Add source'}).first().click();
  await expect(editor.locator('.brief-post-editor textarea').first()).toHaveValue('Half-written note');
  await page.reload();await page.getByRole('button',{name:'Research Briefs',exact:true}).first().click();
  await expect(page.getByRole('dialog').locator('.brief-post-editor textarea').first()).toHaveValue('Half-written note');
  expect(errors).toEqual([]);
});
