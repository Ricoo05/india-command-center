import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageryTiles } from '../shared/imagery';
test('NASA imagery tiles cover the selected extent at native matrix resolution with bounded requests',()=>{
 const tiles=imageryTiles({name:'Tehran',lat:35.6892,lon:51.389,source:'test'},'2025-06-20');
 assert.equal(tiles.length,16);assert.ok(tiles.some(tile=>tile.url.endsWith('/8/47/205.jpg')));
 assert.ok(Math.min(...tiles.map(tile=>tile.x))<=0);assert.ok(Math.max(...tiles.map(tile=>tile.x+tile.width))>=1600);
 assert.ok(Math.min(...tiles.map(tile=>tile.y))<=0);assert.ok(Math.max(...tiles.map(tile=>tile.y+tile.height))>=1600);
});
test('NASA tile columns wrap across the date line and rows remain inside the polar matrix',()=>{
 for(const lat of [-90,0,90])for(const lon of [-180,180]) {
  const tiles=imageryTiles({name:'Edge',lat,lon,source:'test'},'2025-06-20');assert.ok(tiles.length>0&&tiles.length<=25);
  for(const tile of tiles){const match=tile.url.match(/\/8\/(\d+)\/(\d+)\.jpg$/)!;assert.ok(Number(match[1])<160);assert.ok(Number(match[2])<320);assert.ok(Number.isFinite(tile.height)&&tile.height>0);}
 }
});
