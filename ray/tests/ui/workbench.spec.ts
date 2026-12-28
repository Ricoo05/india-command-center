import { test, expect } from '@playwright/test';
test('globe stays dominant and navigation, layout resizing and restoration work',async({page})=>{
 const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));await page.goto('/');await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeVisible();await expect(page.locator('.globe-canvas canvas')).toBeVisible();
 const area=await page.locator('.work-area').boundingBox(),map=await page.locator('.globe-stage').boundingBox();expect(map!.width/area!.width).toBeGreaterThan(.65);
 await page.getByRole('button',{name:'Toggle navigation',exact:true}).click();await expect(page.locator('.workbench')).toHaveClass(/rail-expanded/);
 const separator=page.getByRole('separator',{name:'Resize inspector'});await separator.focus();await page.keyboard.press('ArrowLeft');await expect(separator).toHaveAttribute('aria-valuenow','296');
 await page.reload();await expect(page.getByRole('separator',{name:'Resize inspector'})).toHaveAttribute('aria-valuenow','296');await expect(page.locator('.workbench')).toHaveClass(/rail-expanded/);
 await page.getByRole('button',{name:'Close inspector',exact:true}).click();await expect(page.locator('.context-inspector')).toHaveCount(0);await page.getByRole('button',{name:'Toggle inspector',exact:true}).click();await expect(page.locator('.context-inspector')).toBeVisible();
 await page.keyboard.press('Control+k');await expect(page.getByRole('dialog',{name:'Command palette',exact:true})).toBeVisible();await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);expect(errors).toEqual([]);
});
test('coordinate search, source browser, imagery controls, timeline and settings remain functional',async({page})=>{
 await page.goto('/');await page.getByRole('textbox',{name:'Search locations'}).fill('35.6892, 51.3890');await page.getByRole('button',{name:'Submit location search'}).click();await expect(page.locator('.selected-location')).toContainText('35.6892');
 await page.getByRole('button',{name:'Public Cameras',exact:true}).click();await expect(page.getByRole('heading',{name:'No verified coverage here'})).toBeVisible();await expect(page.locator('.camera-result')).toHaveCount(0);await page.getByLabel('Camera search radius').selectOption('250');await expect(page.getByLabel('Camera search radius')).toHaveValue('250');
 await page.getByRole('button',{name:'Close camera browser'}).click();await page.getByRole('button',{name:'Satellite Imagery',exact:true}).click();await expect(page.locator('.imagery-workspace')).toBeVisible();await expect(page.getByLabel('Imagery comparison mode')).toBeVisible({timeout:25000});await page.getByRole('button',{name:'Zoom imagery in',exact:true}).click();await expect(page.locator('.comparison-tools')).toContainText('1.5×');await page.getByLabel('Imagery comparison mode').selectOption('Blend');await expect(page.getByLabel('Imagery comparison mode')).toHaveValue('Blend');await page.getByRole('button',{name:'Close imagery workspace'}).click();
 await page.getByRole('button',{name:'Toggle timeline',exact:true}).click();await expect(page.locator('.observation-timeline')).toBeVisible();await page.getByRole('button',{name:'6h',exact:true}).click();await page.getByRole('button',{name:'Show event explorer',exact:true}).click();await expect(page.getByLabel('Search event observations')).toBeVisible();await page.getByLabel('Search event observations').fill('NO_MATCH_TEST');await expect(page.getByRole('heading',{name:'No matching observations'})).toBeVisible();
 await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByLabel('Earthquake map markers',{exact:true}).uncheck();await page.getByRole('button',{name:'Close dialog',exact:true}).click();await page.reload();await page.getByRole('button',{name:'Settings',exact:true}).click();await expect(page.getByLabel('Earthquake map markers',{exact:true})).not.toBeChecked();
});
test('actual provider cameras open and multi-source selection is bounded',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Public Cameras',exact:true}).click();await page.getByLabel('Explore camera coverage').selectOption({label:'Los Angeles, California'});await expect(page.locator('.camera-result').first()).toBeVisible({timeout:30000});
 const checks=page.locator('.camera-result input[type=checkbox]');await checks.nth(0).check();await checks.nth(1).check();await page.getByRole('button',{name:'Open comparison',exact:true}).click();await expect(page.getByRole('dialog',{name:'Public camera inspection'})).toBeVisible();await expect(page.locator('.camera-focus-grid figure')).toHaveCount(2);await page.getByRole('button',{name:'Close camera inspection'}).click();
});
for(const size of [{width:1920,height:1080},{width:2560,height:1440},{width:1440,height:900}])test(`layout inspection ${size.width}x${size.height}`,async({page})=>{
 await page.setViewportSize(size);await page.goto('/');await expect(page.locator('.globe-canvas canvas')).toBeVisible();await expect.poll(()=>page.locator('.command-source').innerText()).toContain('USGS connected');await expect(page.locator('.map-loading')).toHaveCount(0,{timeout:45000});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:`docs/v2-default-${size.width}x${size.height}.png`,animations:'disabled'});const box=await page.locator('.context-inspector').boundingBox();expect(box!.x+box!.width).toBeLessThanOrEqual(size.width);await page.screenshot({path:`docs/workbench-${size.width}x${size.height}.png`,fullPage:true,animations:'disabled'});
});

test('map tools change the rendered view and preserve the renderer across workspaces',async({page})=>{
 await page.goto('/');await expect(page.locator('.map-loading')).toHaveCount(0,{timeout:45000});
 const canvas=await page.locator('.globe-canvas canvas').elementHandle();
 const height=page.locator('.map-telemetry');const before=await height.innerText();
 await page.getByRole('button',{name:'Zoom in',exact:true}).click();await expect(height).not.toHaveText(before);
 await page.getByRole('button',{name:'Map',exact:true}).click();await expect(page.getByRole('button',{name:'Map',exact:true})).toHaveAttribute('aria-pressed','true');await expect(page.locator('.map-source-credit')).toContainText('NATURAL EARTH');
 await page.getByRole('button',{name:'Satellite',exact:true}).click();await page.getByRole('button',{name:'Measure distance',exact:true}).click();await expect(page.locator('.measurement-readout')).toContainText('Select two points');await page.getByRole('button',{name:'Close measurement'}).click();
 await page.getByRole('button',{name:'Satellite Imagery',exact:true}).click();await page.getByRole('button',{name:'Close imagery workspace'}).click();expect(await canvas!.evaluate(el=>el.isConnected)).toBe(true);
 await page.keyboard.press('Control+k');await page.getByRole('textbox',{name:'Search commands'}).fill('camera');await expect(page.getByRole('dialog').getByRole('button',{name:'Public Cameras',exact:true})).toBeVisible();await expect(page.getByRole('dialog').getByRole('button',{name:'Satellite Imagery',exact:true})).toHaveCount(0);await page.keyboard.press('Escape');
});

test('imagery pixels load and the divider can be dragged and controlled by keyboard',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Satellite Imagery',exact:true}).click();
 await expect(page.getByRole('slider',{name:'Swipe imagery divider'})).toBeVisible({timeout:25000});
 await expect(page.locator('.imagery-tile-canvas[data-state=ready]')).toHaveCount(2,{timeout:30000});
 const divider=page.getByRole('slider',{name:'Swipe imagery divider'});await divider.focus();await page.keyboard.press('ArrowRight');await expect(divider).toHaveAttribute('aria-valuenow','52');
 const box=await page.locator('.comparison-image').boundingBox(),handle=await divider.boundingBox();await page.mouse.move(handle!.x+1,handle!.y+handle!.height/2);await page.mouse.down();await page.mouse.move(box!.x+box!.width*.7,handle!.y+handle!.height/2,{steps:8});await page.mouse.up();expect(Number(await divider.getAttribute('aria-valuenow'))).toBeGreaterThan(65);
 await page.screenshot({path:'docs/imagery-workspace.png',fullPage:true});
});

test('camera inspection shows real image receipt and supports four sources, moving and Escape',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Public Cameras',exact:true}).click();await page.getByLabel('Explore camera coverage').selectOption({label:'Los Angeles, California'});await expect(page.locator('.camera-result').first()).toBeVisible({timeout:30000});
 const checks=page.locator('.camera-result input[type=checkbox]');for(let i=0;i<4;i++)await checks.nth(i).check();await expect(checks.nth(4)).toBeDisabled();await page.getByRole('button',{name:'Open comparison',exact:true}).click();
 const camera=page.getByRole('dialog',{name:'Public camera inspection'});await page.getByLabel('Camera media mode').selectOption('snapshot');await expect(page.locator('.camera-focus-grid figure')).toHaveCount(4);
 await expect.poll(()=>page.locator('.camera-focus-grid img').evaluateAll(images=>images.some(img=>(img as HTMLImageElement).complete&&(img as HTMLImageElement).naturalWidth>0)),{timeout:30000}).toBe(true);await expect(camera).toContainText('Received');
 const initial=await camera.boundingBox();await camera.focus();await page.keyboard.press('Alt+ArrowRight');const moved=await camera.boundingBox();expect(moved!.x).toBe(initial!.x+16);
 const header=await camera.locator('header').boundingBox();await page.mouse.move(header!.x+120,header!.y+20);await page.mouse.down();await page.mouse.move(20,80,{steps:6});await page.mouse.up();const bounded=await camera.boundingBox();expect(bounded!.x).toBeGreaterThanOrEqual(0);expect(bounded!.y).toBeGreaterThanOrEqual(60);
 await expect(page.locator('.map-loading')).toHaveCount(0,{timeout:45000});await page.screenshot({path:'docs/camera-inspection.png',fullPage:true});await page.keyboard.press('Escape');await expect(camera).toHaveCount(0);
});

test('an open source browser leaves the map controls, imagery credit and ledger readable',async({page})=>{
 await page.goto('/');await page.getByRole('button',{name:'Public Cameras',exact:true}).click();
 const panel=(await page.locator('.tool-browser').boundingBox())!;
 for(const selector of ['.map-toolbar','.map-source-credit','.floating-layer-control','.hud-ledger']){
  await expect(page.locator(selector)).toBeVisible();
  expect((await page.locator(selector).boundingBox())!.x,selector).toBeGreaterThanOrEqual(panel.x+panel.width-1);
 }
});

test('a phone-sized window reaches the queue, a report and the inspector, and Escape closes the drawer',async({page})=>{
 const at=new Date().toISOString();
 await page.route('**/api/updates',route=>route.fulfill({json:{retrievedAt:at,sources:[],records:[{id:'phone-fixture',title:'Fixture report for a small screen',summary:'Browser fixture',publishedAt:at,timeKind:'published',category:'india',primary:false,publisher:'Fixture publisher',publisherId:'the-hindu',url:'https://www.thehindu.com/fixture'}]}}));
 await page.setViewportSize({width:390,height:844});await page.goto('/');await expect(page.locator('.globe-canvas[data-ready=true]')).toBeVisible();
 const toggle=page.getByRole('button',{name:'Toggle queue and layers'}),drawer=page.locator('.hud-left-rail');
 await toggle.focus();await page.keyboard.press('Enter');await expect(toggle).toHaveAttribute('aria-expanded','true');await expect(drawer).toBeInViewport({ratio:.9});
 await page.keyboard.press('Escape');await expect(toggle).toHaveAttribute('aria-expanded','false');await expect(drawer).not.toBeInViewport();
 await toggle.click();await drawer.getByRole('button',{name:/Fixture report for a small screen/}).click();
 const inspector=page.locator('.context-inspector');await expect(inspector).toBeInViewport({ratio:.9});await expect(inspector).toContainText('Fixture report for a small screen');
 await inspector.getByRole('tab',{name:'Provenance'}).click();await expect(inspector.getByRole('tab',{name:'Provenance'})).toHaveAttribute('aria-selected','true');
 await page.getByRole('button',{name:'Close inspector'}).click();await expect(inspector).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('the activity bar keeps its buttons in reach at laptop widths',async({page})=>{
 await page.goto('/');const bar=page.locator('.hud-activity-head');await expect(bar).toBeVisible();
 for(const width of [1100,1280,1321,1366,1440,1920]){
  await page.setViewportSize({width,height:768});
  await expect(bar.getByRole('button',{name:'Collapse activity ledger'})).toBeInViewport({ratio:1});
  await expect(bar.getByRole('button',{name:'Show event explorer'})).toBeInViewport({ratio:1});
 }
});
