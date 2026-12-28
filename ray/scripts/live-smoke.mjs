/* global console, document, process */
import { chromium } from '@playwright/test';
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1920,height:1080}});
const errors=[];page.on('pageerror',error=>errors.push(error.message));
await page.goto(process.env.OMNIS_TEST_BASE_URL||'http://127.0.0.1:4184/');
await page.getByRole('button',{name:'Public Cameras',exact:true}).click();
await page.getByLabel('Explore camera coverage').selectOption('2');
await page.locator('.camera-result').first().waitFor({timeout:45000});
const buttons=page.locator('.camera-thumbnail');let played=false;
for(let i=0;i<Math.min(8,await buttons.count());i++){
 await buttons.nth(i).click();
 const video=page.locator('.camera-focus-grid video');
 try{await page.waitForFunction(()=>{const v=document.querySelector('.camera-focus-grid video');return v&&v.readyState>=2&&v.currentTime>1;},{},{timeout:20000});const before=await video.evaluate(v=>v.currentTime);await page.waitForFunction(t=>document.querySelector('.camera-focus-grid video')?.currentTime>t+1,before,{timeout:10000});console.log(JSON.stringify({camera:await page.locator('.camera-focus-grid figcaption').innerText(),video:await video.evaluate(v=>({time:v.currentTime,width:v.videoWidth,height:v.videoHeight,paused:v.paused,readyState:v.readyState})),errors}));await page.screenshot({path:'docs/live-camera-playing.png',fullPage:true});played=true;break;}catch{console.log('Source unavailable:',i,await page.locator('.camera-focus-grid figcaption').innerText());await page.getByRole('button',{name:'Close camera inspection'}).click();}
}
await browser.close();if(!played)throw Error('No playable live camera found among the first eight published sources');
