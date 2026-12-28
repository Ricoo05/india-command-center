/* global console, process, window, document, requestAnimationFrame, WebGL2RenderingContext */
// Measure how smoothly the globe moves on this computer's own graphics chip.
//   node qa/frame-rate.mjs [http://127.0.0.1:4173]
// Run it with nothing else working. Only frames in which the globe was drawn count.
import { chromium } from '@playwright/test';

const url = process.argv[2] ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({channel:'msedge', args:['--use-angle=d3d11', '--ignore-gpu-blocklist']});
for (const [width, height] of [[1440, 900], [390, 844]]) {
  const page = await browser.newPage({viewport:{width, height}});
  await page.addInitScript(() => {
    let drawn = false, frames = [];
    for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced']) {
      const draw = WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name] = function (...args) { drawn = true; return draw.apply(this, args); };
    }
    const tick = time => { if (drawn) frames.push(time); drawn = false; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    window.takeFrames = () => { const taken = frames; frames = []; return taken; };
  });
  await page.goto(url);
  await page.locator('.globe-canvas[data-ready=true]').waitFor({timeout:30000});
  await page.waitForTimeout(6000);
  const box = await page.locator('.globe-canvas').boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2, reach = Math.min(box.width, box.height) / 4;
  const report = async (name, action) => {
    await page.evaluate(() => window.takeFrames());
    await action();
    const times = await page.evaluate(() => window.takeFrames());
    const gaps = times.slice(1).map((time, i) => time - times[i]).filter(gap => gap < 1000).sort((a, b) => a - b);
    const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
    console.log(`${width}x${height} ${name}: ${(1000 / mean).toFixed(1)} fps on average, slowest 5% ${(1000 / gaps[Math.floor(gaps.length * .95)]).toFixed(1)} fps, ${gaps.filter(gap => gap > 50).length} pauses over 50 ms, ${gaps.length} frames`);
  };
  await report('turning', async () => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    const end = Date.now() + 6000;
    for (let step = 0; Date.now() < end; step++) await page.mouse.move(x + reach * Math.sin(step / 40), y + reach / 3 * Math.sin(step / 25));
    await page.mouse.up();
  });
  await page.waitForTimeout(1500);
  await report('zooming', async () => {
    for (let step = 0; step < 60; step++) { await page.mouse.wheel(0, step < 30 ? -120 : 120); await page.waitForTimeout(80); }
  });
  if (width === 1440) console.log(await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    return 'Graphics: ' + gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  }));
  await page.close();
}
await browser.close();
