import { expect, test } from '@playwright/test';

test('draw and measure a globe area and import and export research annotations', async ({ page, request }) => {
  const ids: string[] = [];
  const title = 'Area browser fixture ' + Date.now();
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.locator('.globe-canvas[data-ready=true]')).toBeVisible();
    await page.getByRole('button', { name: 'Map Tools', exact: true }).click();
    const panel = page.getByLabel('Map tools panel');
    await panel.getByRole('button', { name: 'Draw area', exact: true }).click();
    const box = (await page.locator('.globe-canvas canvas').boundingBox())!;
    for (const [x, y] of [[.48, .46], [.56, .46], [.52, .55]]) {
      await page.mouse.click(box.x + x * box.width, box.y + y * box.height);
    }
    await expect(panel.locator('.annotation-measure')).toContainText('perimeter');
    await panel.getByLabel('Annotation title').fill(title);
    const save = page.waitForResponse(response => response.url().endsWith('/api/annotations') && response.request().method() === 'POST');
    await panel.getByRole('button', { name: 'Save annotation', exact: true }).click();
    const saved = await (await save).json();
    expect(saved.geometry.type).toBe('Polygon');
    ids.push(saved.id);
    await expect(panel.getByText(title, { exact: true })).toBeVisible();

    const feature = { type: 'Feature', properties: { title: title + ' point' }, geometry: { type: 'Point', coordinates: [18.42, -33.92] } };
    await panel.getByLabel('Import GeoJSON annotations').setInputFiles({ name: 'fixture.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(JSON.stringify(feature)) });
    await panel.getByRole('button', { name: 'Import 1 features' }).click();
    await expect(panel.getByText(feature.properties.title, { exact: true })).toBeVisible();
    const backup = await (await request.get('/api/backup')).json();
    const imported = backup.annotations.find((item: { title: string }) => item.title === feature.properties.title);
    ids.push(imported.id);
    expect(imported.geometry).toEqual(feature.geometry);
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Export annotations as GeoJSON' }).click();
    expect((await download).suggestedFilename()).toBe('omnis-research-annotations.geojson');
  } finally {
    await Promise.all(ids.map(id => request.delete('/api/annotations/' + id)));
  }
});

test('saved viewpoints restore camera position and tilt across reloads', async ({ page, request }) => {
  let id: string | undefined;
  const pose = () => page.evaluate(() => JSON.parse(localStorage.getItem('omnis.camera.v1') || 'null'));
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.getByRole('textbox', { name: 'Search locations' }).fill('-33.9249, 18.4241');
    await page.getByRole('button', { name: 'Submit location search' }).click();
    await page.getByRole('button', { name: 'Close inspector' }).click();
    await expect.poll(async () => (await pose())?.lat).toBeCloseTo(-33.9249, 2);
    await page.getByRole('button', { name: 'Zoom to local detail' }).click();
    await expect.poll(async () => (await pose())?.height).toBeLessThan(1500);
    await page.getByRole('button', { name: 'Tilt view' }).click();
    await expect.poll(async () => (await pose())?.lat).not.toBeCloseTo(-33.9249, 3);
    const created = page.waitForResponse(response => response.url().endsWith('/api/bookmarks') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Save viewpoint', exact: true }).click();
    const saved = await (await created).json();
    id = saved.id;
    expect(saved.viewpoint.camera.height).toBeLessThan(1500);
    await page.getByRole('button', { name: 'Home globe view', exact: true }).click();
    await expect.poll(async () => (await pose())?.height).toBeGreaterThan(1_000_000);
    await page.getByRole('button', { name: 'Saved Locations', exact: true }).click();
    await page.getByRole('button', { name: new RegExp('Saved camera view') }).click();
    await expect.poll(async () => (await pose())?.height).toBeCloseTo(saved.viewpoint.camera.height, 0);
    await expect.poll(async () => (await pose())?.direction[0]).toBeCloseTo(saved.viewpoint.camera.direction[0], 4);
    await page.reload();
    await expect(page.locator('.globe-canvas[data-ready=true]')).toBeVisible();
    await expect.poll(async () => (await pose())?.height).toBeCloseTo(saved.viewpoint.camera.height, 0);
    await expect.poll(async () => (await pose())?.direction[0]).toBeCloseTo(saved.viewpoint.camera.direction[0], 4);
  } finally {
    if (id) await request.delete('/api/bookmarks/' + id);
  }
});
