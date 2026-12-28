import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../server/database.ts';
import { createWeatherImagery } from '../server/weather-imagery.ts';

test('weather imagery uses the latest published scene, rejects future times, and coalesces refreshes', async () => {
  const db = openDatabase(':memory:');
  const time = (offset: number) => new Date(Date.now() + offset * 60000).toISOString().slice(0,19) + 'Z';
  const [oldest, older, newest, future] = [-60,-50,-30,15].map(time);
  let requests = 0;
  const latest = createWeatherImagery(db, async (url, options) => {
    requests++;
    assert.match(String(url), /^https:\/\/gibs\.earthdata\.nasa\.gov\/.+\/Himawari_AHI_Band13_Clean_Infrared\//);
    assert.equal(options?.redirect, 'error');
    return new Response(`<Domains><DimensionDomain><Domain>${oldest}/${older}/PT10M,${newest},${future}</Domain></DimensionDomain></Domains>`);
  });
  try {
    const [first, second] = await Promise.all([latest('himawari'),latest('himawari')]);
    assert.deepEqual(first,second);
    assert.ok('scene' in first);
    assert.equal(first.scene.observedAt,newest);
    assert.deepEqual(await latest('himawari'),first);
    assert.equal(requests,1);
  } finally { db.close(); }
});
