import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { annotationGeoJSON, annotationInputSchema, geometrySchema, parseAnnotationGeoJSON } from '../shared/annotations.ts';
import { backupSchema } from '../shared/backup.ts';
import { geometryMeasure } from '../shared/geo-measure.ts';
import { viewpointSchema } from '../shared/viewpoint.ts';
import { openDatabase } from '../server/database.ts';

test('GeoJSON preserves supported geometry and rejects malformed boundaries', () => {
  const input = parseAnnotationGeoJSON({
    type: 'Feature', properties: { name: 'Sample line', sourceUrl: 'https://example.com/source' },
    geometry: { type: 'LineString', coordinates: [[-4, 55], [-3, 55]] },
  });
  assert.deepEqual(parseAnnotationGeoJSON(annotationGeoJSON(input)), input);
  assert.equal(geometrySchema.safeParse({ type: 'Point', coordinates: [181, 0] }).success, false);
  assert.equal(geometrySchema.safeParse({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }).success, false);
  assert.throws(() => parseAnnotationGeoJSON({ type: 'Feature', geometry: { type: 'MultiPoint', coordinates: [[0, 0]] } }));
});

test('WGS84 area crosses the antimeridian and subtracts interior holes', () => {
  const exterior = [[179, 0], [-179, 0], [-179, 1], [179, 1], [179, 0]];
  const interior = [[179.5, .25], [-179.5, .25], [-179.5, .75], [179.5, .75], [179.5, .25]];
  const polygon = (coordinates: number[][][]) => geometryMeasure(geometrySchema.parse({ type: 'Polygon', coordinates }));
  const whole = polygon([exterior]);
  const withHole = polygon([exterior, interior]);
  assert.ok(whole.area! > 24e9 && whole.area! < 25e9);
  assert.ok(withHole.area! > 18e9 && withHole.area! < 19e9);
  assert.ok(withHole.length > whole.length);
});

test('old bookmark databases migrate and new viewpoints and annotations survive backup and restore', () => {
  const directory = mkdtempSync(join(tmpdir(), 'omnis-view-'));
  const file = join(directory, 'research.sqlite');
  const legacy = new DatabaseSync(file);
  legacy.exec("CREATE TABLE bookmarks (id TEXT PRIMARY KEY, name TEXT, lat REAL, lon REAL, source TEXT, createdAt TEXT); INSERT INTO bookmarks VALUES ('old','Old place',55,-4,'User','2026-01-01')");
  legacy.close();
  const db = openDatabase(file);
  const restored = openDatabase(':memory:');
  try {
    assert.equal(db.list()[0].id, 'old');
    assert.equal(db.list()[0].viewpoint, undefined);
    const camera = { lon: -4.25, lat: 55.87, height: 650, direction: [0, 0, -1], up: [0, 1, 0] };
    const viewpoint = viewpointSchema.parse({ camera, mode: 'Roads', terrain: true, buildings: false });
    assert.equal(viewpointSchema.safeParse({ ...viewpoint, camera: { ...camera, up: camera.direction } }).success, false);
    db.save({ name: 'Close view', lon: -4.25, lat: 55.87, source: 'User', viewpoint });
    db.saveAnnotation({ title: 'Survey point', note: 'Fixture', color: '#69d9d1', geometry: { type: 'Point', coordinates: [-4.25, 55.87] } });
    const backup = backupSchema.parse({ format: 'omnis-research-backup', version: 1, createdAt: new Date().toISOString(), bookmarks: db.list(), investigations: [], annotations: db.annotations() });
    assert.deepEqual(restored.restore(backup), { bookmarks: 2, investigations: 0, briefs: 0, annotations: 1 });
    assert.deepEqual(restored.list().find(item => item.name === 'Close view')?.viewpoint, viewpoint);
    assert.deepEqual(restored.annotations()[0].geometry, db.annotations()[0].geometry);
    assert.throws(() => db.importAnnotations(Array(100).fill(db.annotations()[0])), /100 annotations/);
    assert.equal(db.annotations().length, 1);
  } finally {
    db.close();
    restored.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('an empty polygon ring is refused without an exception',()=>{
  assert.equal(annotationInputSchema.safeParse({title:'t',geometry:{type:'Polygon',coordinates:[[]]}}).success,false);
});
