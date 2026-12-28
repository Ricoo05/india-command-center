import test from 'node:test';import assert from 'node:assert/strict';import {readFile,readdir} from 'node:fs/promises';import {createServer} from 'node:http';import {aiOffStatus} from '../scripts/ai-off.mjs';
const dist=new URL('../dist/',import.meta.url),read=name=>readFile(new URL(name,dist),'utf8');
test('every page has an icon, so browsers do not ask for a missing one',async()=>{
  for(const name of (await readdir(dist)).filter(name=>name.endsWith('.html')))assert.match(await read(name),/<link rel="icon"[^>]*href="data:image\/svg/,name);
});
test('no page or script writes inline styles, which the content policy blocks',async()=>{
  for(const name of (await readdir(dist)).filter(name=>/\.(html|mjs)$/.test(name)))assert.doesNotMatch(await read(name),/\sstyle=\\?["']/,name);
});
test('the AI status reply says AI is off, and leaves other requests alone',async t=>{
  const server=createServer((req,res)=>{if(!aiOffStatus(req,res)){res.writeHead(404);res.end();}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());const origin='http://127.0.0.1:'+server.address().port;
  const response=await fetch(origin+'/api/ai/status'),status=await response.json();
  assert.equal(response.status,200);assert.equal(status.enabled,false);assert.equal(status.model,'');assert.equal(status.remaining,0);
  assert.equal((await fetch(origin+'/api/ai/status',{method:'POST'})).status,404);assert.equal((await fetch(origin+'/api/ai/draft')).status,404);
});
