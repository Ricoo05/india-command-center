import { test, expect } from '@playwright/test';
test('Singapore coverage opens a real high-resolution image with provider time and map markers',async({page})=>{
 await page.setViewportSize({width:1920,height:1080});await page.goto('/');await page.getByRole('button',{name:'Public Cameras',exact:true}).click();
 await page.getByLabel('Video streams only').uncheck();await page.getByLabel('Explore camera coverage').selectOption('5');await expect(page.locator('.camera-result').first()).toBeVisible({timeout:30000});await expect(page.locator('.source-note').first()).toContainText('source records');
 await page.locator('.camera-thumbnail').first().click();const viewer=page.getByRole('dialog',{name:'Public camera inspection'});await expect(viewer).toContainText('Singapore LTA / data.gov.sg');
 await expect.poll(()=>page.locator('.camera-focus-grid img').first().evaluate(image=>(image as HTMLImageElement).complete&&(image as HTMLImageElement).naturalWidth>=1920),{timeout:30000}).toBe(true);
 await expect(viewer).toContainText('Provider image time:');await expect(viewer).toContainText('Singapore Open Data Licence v1.0');await expect(page.locator('.map-marker-legend')).toContainText('Cameras');
 await expect(page.locator('.map-loading')).toHaveCount(0,{timeout:45000});await page.screenshot({path:'docs/singapore-cameras.png',fullPage:true});await page.getByRole('button',{name:'Close camera inspection'}).click();
 await page.getByRole('button',{name:'Layers',exact:true}).click();const marker=page.getByLabel(/Public cameras \(/);await marker.uncheck();await expect(page.locator('.map-marker-legend')).not.toContainText('Cameras');
});
test('Environment opens NASA events and synchronizes selection with the inspector',async({page})=>{
 await page.setViewportSize({width:1920,height:1080});await page.goto('/');await page.getByRole('button',{name:'Environment',exact:true}).click();await expect(page.getByLabel('Event source filter')).toHaveValue('environment');
 await expect(page.locator('.observation-row').first()).toBeVisible({timeout:30000});await expect(page.getByLabel('Earthquake magnitude filter')).toBeDisabled();await expect(page.locator('.observation-row').first()).toContainText('NASA EONET');
 await page.locator('.observation-row>button').first().click();await expect(page.getByRole('heading',{name:'Natural event',exact:true})).toBeVisible();await expect(page.locator('.context-inspector')).toContainText('NASA catalog locations and times are approximate');await expect(page.locator('.context-inspector')).toContainText('Inspect original NASA EONET record');
 await expect(page.locator('.map-loading')).toHaveCount(0,{timeout:45000});await page.screenshot({path:'docs/natural-events.png',fullPage:true});
 await page.getByLabel('Event source filter').selectOption('earthquake');await expect(page.getByLabel('Earthquake magnitude filter')).toBeEnabled();await expect(page.locator('.explorer-count')).toContainText('USGS');
});
test('a NASA outage shows a source error and leaves earthquake observations selectable',async({page})=>{
 await page.route('**/api/environment',route=>route.fulfill({json:{status:'OFFLINE',source:'NASA EONET',retrievedAt:null,generatedAt:null,cached:false,observations:[],error:'Test fixture: NASA temporarily unavailable'}}));
 await page.goto('/');await page.getByRole('button',{name:'Environment',exact:true}).click();await expect(page.locator('.event-source-error')).toContainText('NASA temporarily unavailable');await expect(page.getByRole('heading',{name:'No matching observations'})).toBeVisible();
 await page.getByLabel('Event source filter').selectOption('earthquake');await expect(page.locator('.observation-row').first()).toBeVisible({timeout:20000});await expect(page.locator('.event-source-error')).toHaveCount(0);
});
