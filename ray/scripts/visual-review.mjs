/* global console, document, performance */
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1920,height:1080}});
const errors=[],failures=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('requestfailed',r=>failures.push({url:r.url(),error:r.failure()?.errorText}));
await page.goto('http://127.0.0.1:4173/');
await page.locator('.globe-canvas canvas').waitFor();
try{await page.locator('.map-loading').waitFor({state:'hidden',timeout:90000});}catch{console.log('Globe imagery is still loading after 90 seconds.');}
const report={errors,failures,alerts:await page.locator('[role=alert]').allTextContents(),canvas:await page.locator('.globe-canvas canvas').evaluate(el=>({width:el.width,height:el.height,cssWidth:el.clientWidth,cssHeight:el.clientHeight})),metrics:await page.evaluate(()=>({nodes:document.querySelectorAll('*').length,resources:performance.getEntriesByType('resource').length,heap:performance.memory?.usedJSHeapSize}))};
await mkdir('docs',{recursive:true});
await page.screenshot({path:'docs/refined-workbench-1920x1080.png',fullPage:true});
await writeFile('docs/browser-review.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
await browser.close();
