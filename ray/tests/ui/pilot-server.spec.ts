// The pilot page in Edge on the real pilot server, with throwaway databases and a made-up agency over HTTPS.
// The agency part is a local test. It does not show that a real agency service works.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test, expect, chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';

const RUTHLESS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../ruthless');
// The server is plain JavaScript without types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (file: string): Promise<any> => import(pathToFileURL(path.join(RUTHLESS, file)).href);

const cleanups: (() => Promise<void> | void)[] = [];
const scope = { after: (work: () => Promise<void> | void) => { cleanups.push(work); } };
test.afterEach(async () => { for (const work of cleanups.splice(0).reverse()) await work(); });

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && !/status of 4\d\d/.test(message.text())) errors.push(message.text()); });
  return errors;
}

async function openBrowser(args: string[] = []): Promise<{ browser: Browser; context: () => Promise<BrowserContext> }> {
  const browser = await chromium.launch({ channel: 'msedge', args });
  scope.after(() => browser.close());
  return { browser, context: () => browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, acceptDownloads: true }) };
}

const HINDI = 'कारण अज्ञात है। ';
/** A made-up file batch of an exact size in bytes. Hindi makes bytes and characters differ, and spaces fill the rest. */
function batchOf(records: Record<string, unknown>[], bytes: number) {
  const batch = { format: 'ruthless-source-batch', version: 2, sourceSystem: 'omnis-ray-v1', label: 'Ray export', permissionNote: 'Reviewed.', records: structuredClone(records) };
  const size = () => Buffer.byteLength(JSON.stringify(batch));
  for (const record of batch.records) record.excerpt = HINDI.repeat(200);
  batch.records[0].excerpt += ' '.repeat(bytes - size());
  expect(size()).toBe(bytes);
  return { name: 'batch.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(batch)) };
}

async function startAgency() {
  const { startAgencyPilot, HOST } = await load('tests/support/agency.mjs');
  const { createPilotAssets } = await load('backend/pilot-static.mjs');
  const pilot = await startAgencyPilot(scope, { clock: Date.now, serveAssets: createPilotAssets() });
  // Edge finds the made-up address on this computer, on the test server's own port.
  const { context } = await openBrowser([`--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${pilot.port}`]);
  return { pilot, context };
}

const signIn = (page: Page) => page.getByRole('button', { name: /^Sign in with your agency/ });
async function signInAs(page: Page, pilot: { service: { next: string }; origin: string }, who: string) {
  pilot.service.next = who;
  if (!page.url().startsWith(pilot.origin)) await page.goto(`${pilot.origin}/pilot/`);
  await signIn(page).click();
  await expect(page.getByRole('heading', { name: /case queue/i }).first()).toBeAttached();
}

test('an agency team signs in, uses the largest file, reviews and exports in the real page and server', async () => {
  test.setTimeout(60_000);
  const { pilot, context } = await startAgency();
  const { rayRecords } = await load('tests/support/pilot.mjs');
  const [admin, analyst, reviewer] = await Promise.all([1, 2, 3].map(async () => (await context()).newPage()));
  const errors = [admin, analyst, reviewer].map(watchErrors);
  await signInAs(admin, pilot, 'meera');
  expect(admin.url()).toBe(`${pilot.origin}/pilot/`);
  await signInAs(reviewer, pilot, 'ravi');
  await signInAs(analyst, pilot, 'asha');

  // No password controls anywhere, and no script can read the cookie.
  for (const page of [admin, analyst, reviewer]) {
    await expect(page.getByRole('button', { name: 'Password' })).toHaveCount(0);
    expect(await page.evaluate(() => document.cookie)).toBe('');
  }
  await admin.getByRole('button', { name: 'People & access' }).click();
  await expect(admin.getByText('Your agency sets names and roles.')).toBeVisible();
  await expect(admin.getByRole('row')).toHaveCount(4);
  for (const name of ['Create account', 'Reset password', 'Edit']) await expect(admin.getByRole('button', { name })).toHaveCount(0);

  await analyst.locator('#pilot-create-case-btn').click();
  const dialog = analyst.locator('dialog');
  await dialog.locator('#pilot-new-title').fill('Agency rehearsal');
  await dialog.locator('#pilot-new-question').fill('What do the reports support?');
  await dialog.getByLabel(/^Training case/).uncheck();
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await analyst.getByRole('tab', { name: /Evidence/ }).click();
  await expect(analyst.getByText('Open Ray globe')).toHaveCount(0);

  const records = Array.from({ length: 40 }, (_, index) => ({ ...rayRecords[1], externalRecordId: `ray-${String(index).padStart(40, '0')}`, title: `Fixture ${index}` }));
  const uploads: string[] = [];
  analyst.on('request', request => { if (request.url().endsWith('/evidence/file')) uploads.push(request.method()); });
  const choose = async (bytes: number) => { await analyst.locator('#pilot-add-file-btn').click(); await dialog.locator('#pilot-ev-file').setInputFiles(batchOf(records, bytes)); };
  await choose(2_000_001);
  await expect(dialog.locator('.pilot-field-error')).toHaveText('This file is larger than 2 MB (2,000,000 bytes).');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(uploads).toEqual([]);
  await choose(2_000_000);
  await dialog.locator('#pilot-file-ack').check();
  await dialog.getByRole('button', { name: 'Add file batch' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(analyst.locator('.pilot-ev-card')).toHaveCount(40);
  expect(uploads).toEqual(['POST']);

  await analyst.getByRole('tab', { name: /Brief/ }).click();
  await analyst.getByRole('button', { name: /Add finding/ }).click();
  await analyst.locator('#pilot-finding-text-0').fill('The reports agree on the date.');
  // A new finding already cites one record. The next citation starts on another, because the server refuses the same one twice.
  await analyst.getByRole('button', { name: '+ Add citation' }).click();
  await expect(analyst.getByLabel('Finding 1 citation 2 evidence')).toHaveValue('ev-2');
  await analyst.locator('#pilot-brief-judgment').fill('The cause is not established.');
  await analyst.locator('#pilot-brief-uncertainty').fill('Only one origin.');
  await analyst.locator('#pilot-save-brief-btn').click();
  await expect(analyst.locator('#pilot-unsaved-badge')).toBeHidden();
  const item = pilot.store.listCases(await tokenOf(admin)).cases[0];
  expect(item.revision).toBe(3);

  await admin.getByRole('button', { name: 'Cases', exact: true }).click();
  await admin.getByRole('button', { name: 'Manage access' }).click();
  await admin.locator('#pilot-member-add-select').selectOption({ label: 'Ravi (training reviewer) (Reviewer)' });
  await admin.getByRole('button', { name: 'Grant access' }).click();
  await expect(admin.getByText('2 assigned')).toBeVisible();
  expect(await admin.content()).not.toContain('The cause is not established.');

  await analyst.reload();
  await analyst.getByRole('button', { name: 'Open case' }).click();
  await analyst.locator('#pilot-submit-case-btn').click();
  await expect(analyst.getByText('In review').first()).toBeVisible();
  await reviewer.getByRole('button', { name: 'Refresh queue' }).click();
  await reviewer.getByRole('button', { name: 'Open case' }).click();
  await reviewer.getByLabel('Approve this revision').check();
  await reviewer.locator('#pilot-review-sources').check();
  await reviewer.locator('#pilot-review-submit-btn').click();
  await expect(reviewer.getByText('Approved').first()).toBeVisible();
  await reviewer.getByRole('tab', { name: /Export/ }).click();
  const download = reviewer.waitForEvent('download');
  await reviewer.locator('#pilot-export-approved-btn').click();
  const chunks: Buffer[] = [];
  for await (const part of await (await download).createReadStream()) chunks.push(part as Buffer);
  const file = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const { contentSha256 } = await load('backend/pilot-crypto.mjs');
  expect([file.status, file.case.id, file.evidence.length]).toEqual(['approved', item.id, 40]);
  expect(contentSha256(file)).toBe(file.contentSha256);
  pilot.store.verify();
  expect(errors.flat()).toEqual([]);
});

async function tokenOf(page: Page) {
  return (await page.context().cookies()).find(cookie => cookie.name === '__Host-ruthless_pilot')?.value;
}

test('a refused agency sign-in says why, once, and shows nothing', async () => {
  const { pilot, context } = await startAgency();
  const page = await (await context()).newPage();
  const errors = watchErrors(page);
  await page.goto(`${pilot.origin}/pilot/`);
  await expect(signIn(page)).toBeFocused();
  await expect(page.locator('input')).toHaveCount(0);
  pilot.service.people.asha.amr = ['pwd'];
  await signIn(page).press('Enter');
  await expect(page.locator('#pilot-notice')).toContainText('did not use a second step');
  expect(page.url()).toBe(`${pilot.origin}/pilot/`);
  await expect(signIn(page)).toBeFocused();
  await page.reload();
  await expect(signIn(page)).toBeVisible();
  await expect(page.locator('#pilot-notice')).toHaveCount(0);
  pilot.service.people.asha.amr = ['mfa'];
  pilot.service.down = true;
  await page.goto(`${pilot.origin}/pilot/?sign-in=__proto__`);
  await expect(page.locator('#pilot-notice')).toContainText('could not be confirmed');
  expect(errors).toEqual([]);
});

for (const same of [true, false]) test(`unsaved text survives an agency sign-in in another tab ${same ? 'for the same person' : 'only until someone else signs in'}`, async () => {
  const { pilot, context } = await startAgency();
  const shared = await context();
  const page = await shared.newPage();
  await signInAs(page, pilot, 'asha');
  const made = pilot.store.createCase(await tokenOf(page), { title: 'Expiry rehearsal', question: 'Q?', training: true }).case;
  await page.getByRole('button', { name: 'Refresh queue' }).click();
  await page.getByRole('button', { name: 'Open case' }).click();
  await page.locator('#pilot-brief-judgment').fill('Unsaved words');
  // The session ends on the server, and the page notices when it is used again.
  pilot.store.signOut(await tokenOf(page));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await page.content()).not.toContain('Expiry rehearsal');
  expect(await page.content()).not.toContain('Unsaved words');
  await expect(signIn(page)).toHaveText('Sign in with your agency (new tab)');

  pilot.service.next = same ? 'asha' : 'ravi';
  const opened = shared.waitForEvent('page');
  await signIn(page).click();
  const other = await opened;
  await expect(other.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  if (same) {
    await page.getByRole('button', { name: 'Open case' }).click();
    await expect(page.locator('#pilot-brief-judgment')).toHaveValue('Unsaved words');
    expect(pilot.store.readCase(await tokenOf(page), made.id).case.brief.judgment).toBe('');
  } else {
    await expect(page.getByText('Ravi (training reviewer)').first()).toBeVisible();
    await expect(page.getByText(/Unsaved text/)).toHaveCount(0);
  }
  // After signing out on purpose, returning to the tab must not open the account again.
  await page.getByRole('button', { name: 'Sign out' }).click();
  const message = 'Your session ended and all case content and unsaved text were cleared from this tab.';
  await expect(page.locator('.pilot-banner-body').filter({ hasText: message })).toBeVisible();
  await expect(page.locator('#pilot-live')).toHaveText('Signed out: ' + message);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(signIn(page)).toHaveText('Sign in with your agency');
});
