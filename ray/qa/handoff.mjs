/* global console, process, fetch, setTimeout */
// Browser check of the whole evidence handoff: Ray's own export and RUTHLESS's own importer.
//
//   node --import tsx qa/handoff.mjs --ruthless <RUTHLESS folder>           fixtures, no network
//   node --import tsx qa/handoff.mjs --ruthless <RUTHLESS folder> --live    current public reports
//   node --import tsx qa/handoff.mjs --ray-url <url> --ruthless-url <url>   two running builds, live
//
// Add --viewport 390x844 for a phone-sized window, and --screenshots <folder> to keep pictures.
//
// Run `pnpm build` first. RUTHLESS is copied to a temporary folder without its environment files, journal,
// or saved work. Databases, downloads and browser profiles are temporary too. Nothing is written to either app.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { fixtureFetch, fixtures } from './fixtures.mjs';

const args = process.argv.slice(2);
const option = name => { const at = args.indexOf('--' + name); return at < 0 ? undefined : args[at + 1]; };
const external = option('ray-url') && option('ruthless-url');
const live = args.includes('--live') || !!external;
const [width, height] = (option('viewport') ?? '1440x900').split('x').map(Number), viewport = { width, height };
const shots = option('screenshots') && resolve(option('screenshots'));
if (!external && !option('ruthless')) throw Error('Pass --ruthless <folder>, or --ray-url and --ruthless-url.');

const work = await mkdtemp(join(tmpdir(), 'ray-ruthless-qa-'));
const cleanup = [];
const passed = [];
const step = async (name, run) => { const value = await run(); passed.push(name); console.log('PASS ' + name); return value; };
const freePort = () => new Promise((done, fail) => { const probe = createServer().on('error', fail).listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)); }); });
async function answers(url) {
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url)).ok) return; } catch { /* Still starting. */ } await new Promise(done => setTimeout(done, 100)); }
  throw Error('Server did not start: ' + url);
}
function launch(cwd, commandArgs, env) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(name)));
  const child = spawn(process.execPath, commandArgs, { cwd, env: { ...base, ...env }, stdio: 'ignore' });
  cleanup.push(() => new Promise(done => { if (child.exitCode !== null) return done(); child.once('exit', done); child.kill(); }));
}

async function startRay(data) {
  const port = await freePort(), database = join(work, 'ray.sqlite');
  if (live) launch(process.cwd(), ['--import', 'tsx', 'server/index.ts'], { PORT: String(port), OMNIS_DATABASE_PATH: database });
  else {
    const [{ createApp }, { createProviderKeys }, { default: express }] = await Promise.all([import('../server/app.ts'), import('../server/provider-keys.ts'), import('express')]);
    const { app, db, closeProviders } = createApp(database, fixtureFetch(data), { providerKeys: createProviderKeys(join(work, 'no-keys.json'), {}) });
    app.use(express.static(resolve('dist')));
    const server = app.listen(port, '127.0.0.1');
    cleanup.push(() => new Promise(done => { server.closeAllConnections(); server.close(() => { closeProviders(); db.close(); done(); }); }));
  }
  await answers(`http://127.0.0.1:${port}/api/health`);
  return { url: `http://127.0.0.1:${port}`, port };
}
async function startRuthless(rayPort) {
  const from = resolve(option('ruthless')), to = join(work, 'ruthless'), port = await freePort();
  await mkdir(to);
  for (const part of ['dist', 'collection', 'backend', 'scripts', 'package.json']) await cp(join(from, part), join(to, part), { recursive: true });
  const hash = createHash('sha256');
  for (const file of ['collection/ray-feed.mjs', 'collection/ray-briefing.mjs', 'dist/ray-command.mjs', 'dist/source-import.mjs', 'dist/origin.mjs', 'dist/threat-core.mjs', 'dist/threat-app.mjs']) hash.update(await readFile(join(to, file)));
  console.log('RUTHLESS intake files sha256 ' + hash.digest('hex').slice(0, 16));
  launch(to, ['scripts/serve-research.mjs'], { RUTHLESS_RESEARCH_PORT: String(port), RAY_FEED_PORT: String(rayPort) });
  await answers(`http://127.0.0.1:${port}/`);
  return { url: `http://127.0.0.1:${port}` };
}

async function run() {
  const data = fixtures();
  const ray = external ? { url: option('ray-url').replace(/\/$/, '') } : await startRay(data);
  const ruthless = external ? { url: option('ruthless-url').replace(/\/$/, '') } : await startRuthless(ray.port);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  cleanup.unshift(() => browser.close());
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  if (!live) await context.route(url => url.hostname !== '127.0.0.1' && /^https?:$/.test(url.protocol), route => route.abort());
  const errors = [];
  context.on('weberror', error => errors.push(error.error().message));
  const shot = async (page, name) => { if (shots) { await mkdir(shots, { recursive: true }); await page.screenshot({ path: join(shots, name + '.png') }); } };

  // ---- Ray: choose one official release and one newsroom report, then export with Ray's own controls.
  const updates = await (await fetch(ray.url + '/api/updates')).json();
  const feed = await (await fetch(ray.url + '/api/ruthless/feed')).json();
  const pick = primary => updates.records.find(record => record.primary === primary && feed.links.some(link => link.id === record.id));
  const official = live ? pick(true) : updates.records.find(record => record.publisherId === 'rbi');
  const newsroom = live ? pick(false) : updates.records.find(record => record.url === data.hindu.link);
  assert.ok(official && newsroom, 'Both an official release and a newsroom report must be available');
  const chosen = [official, newsroom];
  const extra = live ? null : updates.records.find(record => record.url === data.express.link);
  const inFeed = record => feed.records.find(row => row.externalRecordId === feed.links.find(link => link.id === record.id).key);
  if (!live) await step('fixtures reach the feed with their own dates, links and labels', () => {
    for (const key of ['rbi', 'hindu', 'express']) {
      const expected = data[key], row = feed.records.find(item => item.url === expected.link);
      assert.deepEqual([row.excerpt, row.originGroup, row.reportedAt], [expected.title, expected.group, expected.reportedAt]);
      assert.ok(row.accessNote.includes(expected.stamp), key);
      assert.equal(feed.links.find(link => link.key === row.externalRecordId).primary, expected.primary);
    }
    assert.deepEqual(feed.news.reports.map(lead => [lead.id, lead.sourceUrl]), [['gdelt:101', data.leads.india]]);
  });

  const page = await context.newPage();
  await page.goto(ray.url);
  // Narrow windows keep each app's menu behind a button.
  if (width < 1100) await page.getByRole('button', { name: 'Toggle queue and layers' }).click();
  await page.getByRole('button', { name: 'Global Updates', exact: true }).click();
  await page.getByLabel('Update time range').selectOption('336');
  for (const record of extra ? [...chosen, extra] : chosen) {
    await page.getByLabel('Search global updates').fill(record.title);
    await page.locator('.updates-list article').filter({ has: page.locator(`a[href="${record.url}"]`) }).getByLabel('Compare evidence').check();
  }
  const review = page.getByLabel('Compare source evidence');
  await review.getByText(/^Send to RUTHLESS/).click();
  const exportButton = review.getByRole('button', { name: 'Download RUTHLESS file' });
  const allow = review.getByLabel('I can retain these excerpts for research.');
  await step('Ray will not export before reuse is acknowledged', async () => assert.equal(await exportButton.isDisabled(), true));
  if (extra) await step('Ray refuses an excerpt that is not in the source', async () => {
    await review.getByLabel('Excerpt 3').fill(data.express.quote + ' Invented ending.');
    await allow.check();
    await exportButton.click();
    await review.getByText('Use an exact passage from the displayed headline or summary.').waitFor();
    await review.getByLabel('Excerpt 3').fill(data.express.quote);
  });
  await allow.check();
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton.click()]);
  const exportFile = join(work, 'ray-export.json');
  await download.saveAs(exportFile);
  await shot(page, 'ray-export');
  const batch = JSON.parse(await readFile(exportFile, 'utf8'));
  await step('the exported file and the live feed describe the same records', () => {
    assert.equal(batch.records.length, extra ? 3 : 2);
    for (const [index, record] of chosen.entries()) {
      const row = inFeed(record);
      for (const field of ['externalRecordId', 'url', 'excerpt', 'title', 'publisher', 'originGroup', 'originBasis', 'originNote', 'reportedAt']) assert.equal(batch.records[index][field], row[field], field);
      assert.equal(row.url, record.url);
      assert.equal(row.excerpt, record.title);
      assert.equal(row.reportedAt, record.publisherDate ?? record.publishedAt.slice(0, 10));
    }
  });
  if (!live) await step('an analyst incident time stays apart from the publication time', async () => {
    const incidentTime = '2026-01-02 03:04 IST';
    await review.getByLabel('Claim supported by the sources').fill('Test fixture claim used only by the handoff check.');
    await review.getByLabel('Incident or update time').fill(incidentTime);
    await review.getByLabel('Source review uncertainty').fill('Test fixture uncertainty.');
    await review.getByRole('button', { name: 'Save evidence review' }).click();
    await review.getByText('Saved to Investigations').waitFor();
    const [saved] = await (await fetch(ray.url + '/api/investigations')).json();
    assert.ok(saved.notes.includes('Incident or update time: ' + incidentTime));
    assert.deepEqual(saved.evidence.map(item => item.publisherTime), [data.rbi.stamp, data.hindu.stamp, data.express.stamp]);
    assert.ok(saved.evidence.every(item => item.observedAt === null));
    assert.ok(!JSON.stringify(batch).includes('03:04'));
  });

  // ---- RUTHLESS: import through its own dialog and feed view.
  const desk = await context.newPage();
  desk.on('dialog', dialog => dialog.accept());
  const view = async name => {
    if (width <= 800) await desk.locator('#command-menu').click();
    await desk.locator(`[data-view="${name}"]`).first().click();
  };
  const openDesk = async () => { await desk.goto(ruthless.url + '/#ray'); await desk.reload(); await desk.locator('#ray-list article').first().waitFor({ timeout: 30_000 }); };
  const workspace = async () => {
    await desk.locator('#preview-workspace').click();
    const raw = await desk.locator('#workspace-json-text').inputValue();
    await desk.keyboard.press('Escape');
    return raw;
  };
  const importFile = async file => { await desk.locator('#ray-import').click(); await desk.locator('#ray-file').setInputFiles(file); };
  const stage = async () => { await desk.locator('#ray-ack').check(); await desk.locator('#ray-stage').click(); };
  const closeImport = () => desk.getByRole('button', { name: 'Close Ray import' }).click();
  const says = text => desk.locator('#feedback').filter({ hasText: text }).waitFor({ timeout: 10_000 });
  await openDesk();
  const empty = await workspace();
  assert.equal(JSON.parse(empty).documents.length, 0);

  if (!live) await step('India leads show their index time and stay apart from publisher reports', async () => {
    const leads = desk.locator('#ray-news');
    if (await leads.getAttribute('open') === null) await leads.locator('summary').click();
    const text = await leads.innerText();
    assert.match(text, /Indexed/);
    assert.ok(!text.includes('overseas'));
    assert.equal(await leads.locator(`a[href="${data.leads.india}"]`).count(), 1);
    assert.equal(await desk.locator('#ray-list').getByText('news.example.org').count(), 0);
  });

  const rejected = {
    'not JSON': '{', 'another source system': { ...batch, sourceSystem: 'someone-else' }, 'an unknown field': { ...batch, records: [{ ...batch.records[0], note: 'x' }] },
    'more than six records': { ...batch, records: Array.from({ length: 7 }, (_, i) => ({ ...batch.records[0], externalRecordId: 'ray-' + String(i).repeat(40) })) },
    'a repeated record': { ...batch, records: [batch.records[0], batch.records[0]] }, 'an invalid record ID': { ...batch, records: [{ ...batch.records[0], externalRecordId: 'ray-1' }] },
    'an unsafe link': { ...batch, records: [{ ...batch.records[0], url: 'http://example.org/' }] },
  };
  await step(`${Object.keys(rejected).length} invalid files are refused and leave the workspace unchanged`, async () => {
    for (const [name, value] of Object.entries(rejected)) {
      const file = join(work, 'rejected.json');
      await writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
      await importFile(file);
      await desk.locator('#ray-error').filter({ hasText: /\S/ }).waitFor({ timeout: 5000 }).catch(() => { throw Error('No error was shown for ' + name); });
      assert.equal(await desk.locator('#ray-stage').isDisabled(), true, name);
      await closeImport();
      assert.equal(await workspace(), empty, name);
    }
  });
  await step('the file import waits for acknowledgment, then stages every record unchanged', async () => {
    await importFile(exportFile);
    await desk.locator('#ray-preview article').first().waitFor();
    await desk.locator('#ray-stage').click();
    assert.equal(await desk.locator('#ray-dialog').evaluate(dialog => dialog.open), true);
    await shot(desk, 'ruthless-preview');
    await stage();
    await says(`${batch.records.length} staged for review · 0 unchanged skipped`);
    const { documents } = JSON.parse(await workspace());
    assert.equal(documents.length, batch.records.length);
    for (const row of batch.records) {
      const saved = documents.find(item => item.externalRecordId === row.externalRecordId);
      for (const field of ['url', 'excerpt', 'title', 'publisher', 'originGroup', 'originBasis', 'originNote', 'reportedAt', 'recordedAt', 'accessNote', 'locator', 'synthetic']) assert.equal(saved[field], row[field], field);
    }
  });
  const afterFile = await workspace();
  await step('a changed excerpt under a known ID is refused without altering the workspace', async () => {
    const file = join(work, 'tampered.json');
    await writeFile(file, JSON.stringify({ ...batch, records: [{ ...batch.records[0], excerpt: 'Different text under the same ID.' }] }));
    await importFile(file);
    await stage();
    await desk.locator('#ray-error').filter({ hasText: 'Existing external record changed' }).waitFor();
    await closeImport();
    assert.equal(await workspace(), afterFile);
  });
  await step('the same headlines from the live feed are recognised as already staged', async () => {
    await openDeskView();
    for (const record of extra ? [...chosen, extra] : chosen) {
      await desk.locator('#ray-search').fill(record.title);
      await desk.locator(`#ray-list input[value="${inFeed(record).externalRecordId}"]`).check();
    }
    await desk.locator('#ray-review').click();
    await stage();
    // The third report was exported as a summary passage, so its headline is a separate record.
    await says(extra ? '1 staged for review · 2 unchanged skipped' : '0 staged for review · 2 unchanged skipped');
  });
  const documentFor = async row => JSON.parse(await workspace()).documents.find(item => item.externalRecordId === row.externalRecordId);
  const newsroomRow = inFeed(newsroom);
  await step('each report becomes evidence with its original provenance, and unknown origins are marked', async () => {
    for (const row of batch.records) {
      await view('intake');
      await desk.locator(`[data-incorporate="${(await documentFor(row)).id}"]`).click();
      await desk.locator('#intake-statement').fill(`${row.publisher} published this statement: ${row.excerpt}`);
      await desk.locator('#intake-state').selectOption('Reported');
      await desk.locator('#intake-relation').selectOption('Supports');
      await desk.locator('#intake-note').fill('Handoff check: publisher, date and wording compared with the retained excerpt.');
      await desk.locator('#intake-access-ack').check();
      await desk.locator('#intake-review-form button[type="submit"]').click();
      await says('Change applied');
    }
    const { evidence, documents } = JSON.parse(await workspace());
    assert.equal(evidence.length, batch.records.length);
    for (const row of batch.records) {
      const item = evidence.find(record => record.sourceDocumentId === documents.find(saved => saved.externalRecordId === row.externalRecordId).id);
      for (const field of ['url', 'publisher', 'originGroup', 'originBasis', 'originNote', 'reportedAt', 'recordedAt']) assert.equal(item[field], row[field], field);
    }
    assert.equal(evidence.find(item => item.url === official.url).originBasis, 'Issuing authority');
  });
  if (!live) await step('an analyst can record the origin after reading the report', async () => {
    await view('intake');
    const id = (await documentFor(newsroomRow)).id;
    await desk.locator(`[data-origin="document:${id}"]`).click();
    assert.equal(await desk.locator('#origin-basis').inputValue(), 'Not established');
    await desk.locator('#origin-basis').selectOption('Stated credit');
    await desk.locator('#origin-group').fill('pti');
    await desk.locator('#origin-note').fill('Test fixture: the article credits PTI.');
    await shot(desk, 'ruthless-origin');
    await desk.locator('#origin-form button[type="submit"]').click();
    await says('Change applied');
    assert.deepEqual(JSON.parse(await workspace()).evidence.filter(item => item.sourceDocumentId === id).map(item => item.originBasis), ['Stated credit']);
  });
  const judgment = 'These public reports were captured with their publishers, dates and links. No connection between them is assessed.';
  const cited = async () => { const { assessments, evidence } = JSON.parse(await workspace()); return { assessment: assessments[0], evidence }; };
  await step('the reports support a cited, reviewed assessment', async () => {
    await view('desk');
    await desk.locator('#review-judgment').fill(judgment);
    await desk.locator('#review-gaps').fill('The underlying events were not independently verified.');
    await desk.locator('#review-note').fill('Handoff check of the evidence workflow.');
    await desk.locator('#review-confidence').selectOption('Low');
    await desk.locator('#review-state').selectOption('Reviewed');
    for (const box of await desk.locator('input[name="citation"]').all()) await box.check();
    await desk.locator('#assessment-form button[type="submit"]').click();
    await says('Change applied');
    const { assessment, evidence } = await cited();
    assert.deepEqual([assessment.status, [...assessment.citedEvidence].sort()], ['Reviewed', evidence.map(item => item.id).sort()]);
    await shot(desk, 'ruthless-assessment');
  });
  const complete = await workspace();
  await step('saved work survives a reload, and importing the file again adds nothing', async () => {
    const [saved] = await Promise.all([desk.waitForEvent('download'), desk.locator('#save').click()]);
    const file = join(work, 'workspace.json');
    await saved.saveAs(file);
    await openDesk();
    assert.equal(JSON.parse(await workspace()).documents.length, 0, 'A reload starts from an unsaved workspace');
    await desk.locator('#workspace-file').setInputFiles(file);
    await says(/\S/);
    assert.deepEqual(JSON.parse(await workspace()), JSON.parse(complete));
    const { assessment } = await cited();
    assert.deepEqual([assessment.status, assessment.judgment, assessment.citedEvidence.length], ['Reviewed', judgment, batch.records.length]);
    await openDeskView();
    await importFile(exportFile);
    await stage();
    await says(`0 staged for review · ${batch.records.length} unchanged skipped`);
    assert.deepEqual(JSON.parse(await workspace()).documents, JSON.parse(complete).documents);
  });
  await step('the brief carries every link, record ID, date, origin and retained excerpt', async () => {
    await view('desk');
    const [brief] = await Promise.all([desk.waitForEvent('download'), desk.locator('#export-brief').click()]);
    const file = join(work, 'brief.md');
    await brief.saveAs(file);
    const text = await readFile(file, 'utf8');
    for (const row of batch.records) for (const value of [row.url, row.externalRecordId, row.reportedAt, row.publisher]) assert.ok(text.includes(value), value);
    assert.match(text, /Origin: Issuing authority/);
    if (live && newsroomRow.originBasis === 'Not established') assert.match(text, /Origin not established: ev-/);
  });
  await step('a retained report opens again in Ray', async () => {
    await view('intake');
    const link = desk.locator(`a[href="/open-in-ray?source=${encodeURIComponent(newsroomRow.url)}"]`).first();
    const [returned] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await returned.locator('.updates-list article').first().locator(`a[href="${newsroomRow.url}"]`).waitFor({ timeout: 30_000 });
    assert.ok(returned.url().startsWith(ray.url));
    await shot(returned, 'ray-return');
    await returned.close();
  });
  const comparison = desk.locator('#ray-briefing');
  let compared;
  await step('the headline comparison shows ' + (live ? 'its current result' : 'the matching pair as one agency story'), async () => {
    await openDeskView();
    await comparison.locator('summary').click();
    compared = (await comparison.innerText()).replace(/\s+/g, ' ');
    const pairs = await comparison.locator('article').count();
    assert.match(compared, pairs ? /wording overlap/ : /No cross-publisher headline matches met the threshold/);
    await comparison.scrollIntoViewIfNeeded();
    await shot(desk, pairs ? 'headline-pair' : 'headline-empty');
    if (live) return;
    assert.equal(pairs, 1);
    assert.match(compared, /Both credit pti: this is one source, not two/);
    await comparison.locator('[data-ray-pair="0"]').click();
    for (const item of data.pair) assert.equal(await desk.locator(`#ray-preview a[href="${item.link}"]`).count(), 1);
    await stage();
    await says('2 staged for review · 0 unchanged skipped');
    const added = JSON.parse(await workspace()).documents.filter(item => data.pair.some(pair => pair.link === item.url));
    assert.deepEqual(added.map(item => [item.originGroup, item.originBasis]), [['pti', 'Stated credit'], ['pti', 'Stated credit']]);
  });
  await shot(desk, 'ruthless-staged');
  async function openDeskView() {
    await view('ray');
    await desk.locator('#ray-list article').first().waitFor({ timeout: 30_000 });
  }

  await step('neither page raised a script error', () => assert.deepEqual(errors, []));
  if (live) {
    console.log(`\nLive handoff at ${new Date().toISOString()}`);
    for (const source of feed.sources) console.log(`  ${source.id}: ${source.status}, ${source.count ?? '?'} kept, ${source.skipped ?? '?'} skipped, captured ${source.retrievedAt}`);
    console.log(`  incident index: ${feed.news.status}, ${feed.news.reports.length} IN leads, batch ${feed.news.latestBatch}, captured ${feed.news.retrievedAt}${feed.news.error ? ', ' + feed.news.error : ''}`);
    console.log('  headline comparison: ' + compared.slice(0, 160));
    for (const row of batch.records) console.log(`  staged ${row.externalRecordId} · ${row.publisher} · origin ${row.originBasis} · reported ${row.reportedAt} · recorded ${row.recordedAt} · ${row.url}`);
  }
}

let failure;
try { await run(); } catch (error) { failure = error; }
for (const stop of cleanup) await stop().catch(() => {});
await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(error => console.log('Temporary folder left behind: ' + error.message));
if (failure) { console.error(`FAIL after ${passed.length} passed steps\n`, failure); process.exitCode = 1; }
else console.log(`\n${passed.length} handoff checks passed (${live ? 'live public reports' : 'fixtures'})`);
