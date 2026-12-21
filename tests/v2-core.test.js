import test from 'node:test';
import assert from 'node:assert/strict';
import { BimModel } from '../src/model.js';
import { ELEVATION_VIEWS, renderElevationSvg } from '../src/elevations.js';
import { decodeTerrariumRgb, latLonToTilePixel, offsetMetersToLatLon } from '../src/dem-loader.js';

test('1. Teren: padina, visinske tačke, izohipse i CSV/XYZ uvoz', () => {
  const m = new BimModel();
  m.createTerrainGrid({ width: 20, depth: 20, step: 1, slopeX: 0.1, slopeY: 0.0, baseZ: 0 });
  assert.ok(m.getNaturalElevationAt(5, 0) > m.getNaturalElevationAt(-5, 0), 'Nagib po X mora rasti ka Istoku');

  const contours = m.computeContours(0.5);
  assert.ok(contours.length > 20, 'Teren sa nagibom mora imati izohipse');

  const zBefore = m.getNaturalElevationAt(0, 0);
  m.addTerrainPoint(0, 0, zBefore + 2.0, { radius: 4 });
  assert.ok(m.getNaturalElevationAt(0, 0) > zBefore + 1.5, 'Visinska tačka mora podići teren');

  const csv = [
    'X,Y,Z',
    '100,200,500.0',
    '110,200,501.0',
    '110,210,502.0',
    '100,210,501.0',
  ].join('\n');
  m.importCsvXyz(csv);
  assert.equal(m.terrain.source.type, 'csv');
  assert.equal(m.terrain.source.elevationZeroM, 500);
});

test('2. Iskop (plato) useca teren i računa tačnu kubaturu iskopa', () => {
  const m = new BimModel();
  m.createTerrainGrid({ width: 20, depth: 20, step: 1, slopeX: 0, slopeY: 0, baseZ: 0.2 });
  m.addExcavation({
    polygon: [
      { x: -5, y: -4 },
      { x: 5, y: -4 },
      { x: 5, y: 4 },
      { x: -5, y: 4 },
    ],
    bottomZ: -0.8,
  });

  assert.equal(m.getSurfaceZ(0, 0), -0.8, 'Unutar iskopa kota tla mora biti -0.80 m');
  assert.equal(m.getNaturalElevationAt(0, 0), 0.2, 'Prirodni teren ostaje sačuvan');

  const q = m.computeQuantities();
  // Površina iskopa ~10x8=80 m², dubina 1.0 m -> ~80 m³ (diskretizovano po 1m čvorovima)
  assert.ok(q.cutM3 >= 60 && q.cutM3 <= 105, `Očekivan iskop oko 80 m³, dobijeno ${q.cutM3}`);
});

test('3. Sve 3 vrste temelja (traka, ploča, samac) i obračun betona', () => {
  const m = new BimModel();
  m.createTerrainGrid({ width: 20, depth: 20, step: 1, slopeX: 0, slopeY: 0, baseZ: -0.8 });

  const strip = m.addStripFoundation({ x1: -4, y1: 0, x2: 4, y2: 0, width: 0.6, height: 0.8 });
  assert.equal(strip.bottomZ, -0.8);
  assert.equal(strip.topZ, 0.0);

  const slab = m.addSlabFoundation({
    polygon: [{ x: -3, y: -2 }, { x: 3, y: -2 }, { x: 3, y: 2 }, { x: -3, y: 2 }],
    thickness: 0.3,
    bottomZ: -0.3,
  });
  assert.equal(slab.topZ, 0.0);

  const pad = m.addPadFoundation({ x: 0, y: -5, width: 1.0, length: 1.0, height: 0.6, bottomZ: -0.6 });
  assert.equal(pad.topZ, 0.0);

  const q = m.computeQuantities();
  assert.ok(Math.abs(q.stripM3 - (8 * 0.6 * 0.8)) < 0.01);
  assert.ok(Math.abs(q.slabM3 - (24 * 0.3)) < 0.01);
  assert.ok(Math.abs(q.padM3 - 0.6) < 0.01);
  assert.equal(q.counts.foundations, 3);
});

test('4. Osnovni Zid i Stub automatski sedaju na nacrtane temelje', () => {
  const m = new BimModel();
  m.createTerrainGrid({ width: 20, depth: 20, step: 1, slopeX: 0, slopeY: 0, baseZ: -0.8 });

  const strip = m.addStripFoundation({ x1: -4, y1: 2, x2: 4, y2: 2, width: 0.6, height: 0.8, bottomZ: -0.8 });
  const pad = m.addPadFoundation({ x: 2.5, y: -4.0, width: 1.2, length: 1.2, height: 0.6, bottomZ: -0.6 });

  const wall = m.addWall({ x1: -4, y1: 2, x2: 4, y2: 2, thickness: 0.25, height: 2.8 });
  assert.equal(wall.hostFoundationId, strip.id, 'Zid mora prepoznati temeljnu traku ispod sebe');
  assert.equal(wall.baseZ, strip.topZ, 'Zid mora sesti tačno na vrh temeljne trake (0.00 m)');
  assert.equal(wall.topZ, 2.8);

  // Klik malo pored centra samca -> stub se centrira na samac i seda na topZ!
  const col = m.addColumn({ x: 2.65, y: -3.9, width: 0.3, depth: 0.3, height: 2.8 });
  assert.equal(col.hostFoundationId, pad.id, 'Stub mora prepoznati temelj samac');
  assert.equal(col.x, pad.x, 'Stub se automatski centrira po X na samac');
  assert.equal(col.y, pad.y, 'Stub se automatski centrira po Y na samac');
  assert.equal(col.baseZ, pad.topZ, 'Stub seda tačno na vrh samca');
});

test('5. Desni panel: 4 fasadna izgleda + Presek A-A (SVG sadržaj)', () => {
  const m = new BimModel();
  m.loadStarterHouse();

  assert.equal(ELEVATION_VIEWS.length, 5);
  for (const v of ELEVATION_VIEWS) {
    const svg = renderElevationSvg(m, v.key, { width: 420, height: 185 });
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), `${v.key} mora vratiti validan SVG`);
    assert.ok(svg.includes('data-layer="effective-terrain"'), `${v.key} mora sadržati liniju terena`);
    assert.ok(svg.includes('data-cat="foundation"'), `${v.key} mora sadržati temelje`);
    assert.ok(svg.includes('data-cat="wall"'), `${v.key} mora sadržati zidove`);
    assert.ok(svg.includes('±0.00'), `${v.key} mora sadržati visinsku kotu ±0.00`);
  }
});

test('6. JSON round-trip, Undo/Redo i IFC 4.3 izvoz', () => {
  const m = new BimModel();
  m.loadStarterHouse();
  const snap = m.toJSON();
  const m2 = new BimModel();
  m2.fromJSON(snap);
  assert.equal(m2.foundations.length, m.foundations.length);
  assert.equal(m2.walls.length, m.walls.length);
  assert.equal(m2.columns.length, m.columns.length);

  const countBefore = m2.foundations.length;
  m2.addPadFoundation({ x: 6, y: 6, width: 1, length: 1, height: 0.5 });
  assert.equal(m2.foundations.length, countBefore + 1);
  assert.equal(m2.undo(), true);
  assert.equal(m2.foundations.length, countBefore);
  assert.equal(m2.redo(), true);
  assert.equal(m2.foundations.length, countBefore + 1);

  const ifc = m2.exportIFC43();
  assert.ok(ifc.includes('IFC4X3_ADD2'));
  assert.ok(ifc.includes('IFCGEOGRAPHICELEMENT'));
  assert.ok(ifc.includes('IFCFOOTING'));
  assert.ok(ifc.includes('IFCWALL'));
  assert.ok(ifc.includes('IFCCOLUMN'));
});

test('7. DEM pomoćne formule (Terrarium RGB i Web Mercator)', () => {
  // 0 m nadmorske visine u Terrarium enkodiranju je R=128, G=0, B=0
  assert.equal(decodeTerrariumRgb(128, 0, 0), 0);
  // 512 m -> R=130, G=0, B=0
  assert.equal(decodeTerrariumRgb(130, 0, 0), 512);

  const tp = latLonToTilePixel(43.1367, 20.5122, 14);
  assert.ok(tp.tileX > 0 && tp.tileY > 0 && tp.px >= 0 && tp.px < 256 && tp.py >= 0 && tp.py < 256);

  const moved = offsetMetersToLatLon(43.1367, 20.5122, 100, 100);
  assert.ok(moved.lat > 43.1367 && moved.lon > 20.5122);
});

test('8. K2: Međuspratna ploča, vrata i prozori u modelu, SVG izgledima i IFC 4.3', () => {
  const m = new BimModel();
  m.createTerrainGrid({ width: 20, depth: 20, step: 1, slopeX: 0, slopeY: 0, baseZ: 0 });
  const wall = m.addWall({ x1: -4, y1: -3, x2: 4, y2: -3, thickness: 0.25, height: 2.8, baseZ: 0 });
  const slab = m.addFloorSlab({
    polygon: [{ x: -4, y: -3 }, { x: 4, y: -3 }, { x: 4, y: 3 }, { x: -4, y: 3 }],
    thickness: 0.2,
  });
  assert.equal(slab.baseZ, 2.8, 'Spratna ploča automatski seda na vrh zida (2.80 m)');
  assert.equal(slab.topZ, 3.0);

  const door = m.addOpening({ wallId: wall.id, kind: 'door', offset: 2.0, width: 1.0, height: 2.1 });
  const win = m.addOpening({ wallId: wall.id, kind: 'window', offset: 5.5, width: 1.4, height: 1.2, sillHeight: 0.9 });
  assert.equal(door.sillHeight, 0);
  assert.equal(win.sillHeight, 0.9);
  assert.throws(() => m.addOpening({ wallId: wall.id, kind: 'window', offset: 2.1, width: 1.0, height: 1.0 }), /preklapa/i);

  const q = m.computeQuantities();
  const grossWallArea = 8 * 2.8;
  const openArea = 1.0 * 2.1 + 1.4 * 1.2;
  assert.ok(Math.abs(q.wallAreaM2 - (grossWallArea - openArea)) < 0.01, 'Neto površina zida mora biti umanjena za otvore');
  assert.ok(Math.abs(q.floorSlabM3 - (48 * 0.2)) < 0.01);
  assert.equal(q.counts.doors, 1);
  assert.equal(q.counts.windows, 1);

  const southSvg = renderElevationSvg(m, 'south', { width: 420, height: 185 });
  assert.ok(southSvg.includes('data-cat="floor-slab"'), 'Izgled mora prikazati međuspratnu ploču');
  assert.ok(southSvg.includes('data-cat="door"'), 'Izgled mora prikazati vrata');
  assert.ok(southSvg.includes('data-cat="window"'), 'Izgled mora prikazati prozor');

  const ifc = m.exportIFC43();
  assert.ok(ifc.includes('IFCSLAB') && ifc.includes('IFCDOOR') && ifc.includes('IFCWINDOW'));
});

test('9. K3: Stepenovanje temeljne trake na kosom terenu', () => {
  const m = new BimModel();
  m.createTerrainGrid({ width: 24, depth: 20, step: 1, slopeX: 0.18, slopeY: 0, baseZ: 0 });
  const strip = m.addStripFoundation({
    x1: -5, y1: 0, x2: 5, y2: 0,
    width: 0.6, height: 0.8, stepped: true, maxStepRise: 0.4,
  });
  assert.equal(strip.stepped, true, 'Traka na kosini mora biti stepenovana');
  assert.ok(strip.steps.length >= 4, `Očekivano ≥4 stepenika na padu 1.8 m, dobijeno ${strip.steps.length}`);
  assert.ok(strip.steps[0].bottomZ < strip.steps[strip.steps.length - 1].bottomZ, 'Dno stepenika mora pratiti padinu');
  const allSameTop = strip.steps.every(st => st.topZ === strip.topZ);
  assert.equal(allSameTop, true, 'Gornji rub stepenovane trake je ravan za oslanjanje zida');

  const svg = renderElevationSvg(m, 'south', { width: 420, height: 185 });
  const foundationRects = (svg.match(/data-cat="foundation"/g) || []).length;
  assert.ok(foundationRects >= strip.steps.length, 'SVG izgled mora nacrtati sve stepenike temelja');
});

test('10. K3: Ručno pomeranje čvorova parcele bez zaostalih tragova', () => {
  const m = new BimModel();
  m.createTerrainGrid({ width: 20, depth: 20, step: 1, slopeX: 0, slopeY: 0, baseZ: 0 });
  const pt = m.addTerrainPoint(-5, 0, 2.0, { radius: 4 });
  assert.ok(m.getNaturalElevationAt(-5, 0) > 1.8);

  m.moveTerrainPoint(pt.id, { x: 5, y: 0, z: 2.5 });
  assert.ok(Math.abs(m.getNaturalElevationAt(-5, 0)) < 0.05, 'Stara pozicija čvora mora se vratiti na osnovni teren');
  assert.ok(m.getNaturalElevationAt(5, 0) > 2.2, 'Nova pozicija čvora mora imati zadatu visinu');

  const m2 = new BimModel();
  m2.fromJSON(m.toJSON());
  assert.equal(m2.terrain.controlPoints.length, 1);
  assert.equal(m2.terrain.controlPoints[0].x, 5);
});
