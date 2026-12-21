/**
 * BIMLab v2 — Čisto jezgro modela: Teren, Iskop, Temelji (traka, ploča, samac),
 * osnovni Zid i Stub sa automatskim oslanjanjem na temelje, obračun količina i IFC 4.3 izvoz.
 *
 * Koordinatni sistem (građevinski, metri):
 *   X = Istok (+desno), Y = Sever (+gore u osnovi), Z = Visina (+naviše, ±0.00 referentna kota).
 */

export const MODEL_VERSION = '2.0.0';

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function dist2D(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Tačka u 2D poligonu (ray-casting).
 */
export function pointInPolygon(px, py, polygon) {
  if (!polygon || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Površina prostog 2D poligona (shoelace).
 */
export function polygonArea(polygon) {
  if (!polygon || polygon.length < 3) return 0;
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    sum += (polygon[j].x * polygon[i].y) - (polygon[i].x * polygon[j].y);
  }
  return Math.abs(sum) * 0.5;
}

/**
 * Najkraće rastojanje tačke (px, py) do duži (x1, y1)-(x2, y2).
 */
export function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Minimalni 22-znakovi IFC GlobalId (base64 IFC abeceda).
 */
const IFC_B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
export function makeIfcGuid(seedStr = '') {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const src = seedStr || `${Date.now()}-${Math.random()}`;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  let out = '';
  for (let i = 0; i < 22; i++) {
    const mix = (Math.imul(h1 ^ (i * 2654435761), 0x27d4eb2d) ^ (h2 >>> (i % 16))) >>> 0;
    out += IFC_B64[mix & 63];
    h1 = ((h1 << 5) | (h1 >>> 27)) ^ mix;
  }
  return out;
}

export class BimModel {
  constructor() {
    this._seq = 1;
    this._listeners = new Set();
    this._undoStack = [];
    this._redoStack = [];
    this.meta = {
      name: 'Novi projekat',
      version: MODEL_VERSION,
      sectionY: 0,
      contourStep: 0.5,
    };
    this.terrain = null;
    this.excavations = [];
    this.foundations = []; // { id, kind: 'strip'|'slab'|'pad', ..., steps? }
    this.walls = [];       // { id, kind: 'wall', x1, y1, x2, y2, thickness, height, baseZ, topZ, hostFoundationId }
    this.columns = [];     // { id, kind: 'column', x, y, width, depth, height, baseZ, topZ, hostFoundationId }
    this.floorSlabs = [];  // { id, kind: 'floor-slab', polygon, thickness, baseZ, topZ }
    this.openings = [];    // { id, kind: 'door'|'window', wallId, offset, width, height, sillHeight }

    // Podrazumevani početni teren: blaga padina 24 x 20 m da se 3D reljef i izohipse odmah vide
    this.createTerrainGrid({
      width: 24,
      depth: 20,
      step: 1,
      slopeX: 0.04,
      slopeY: 0.02,
      baseZ: 0.0,
      source: { type: 'slope', label: 'Nacrtani teren (pad 4% / 2%)', resolutionM: 1.0 },
    }, { silent: true, recordUndo: false });
  }

  _nextId(prefix) {
    return `${prefix}-${this._seq++}`;
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit(reason = 'update') {
    for (const fn of this._listeners) fn(reason, this);
  }

  _pushUndo() {
    this._undoStack.push(JSON.stringify(this.toJSON()));
    if (this._undoStack.length > 60) this._undoStack.shift();
    this._redoStack.length = 0;
  }

  canUndo() { return this._undoStack.length > 0; }
  canRedo() { return this._redoStack.length > 0; }

  undo() {
    if (!this._undoStack.length) return false;
    this._redoStack.push(JSON.stringify(this.toJSON()));
    const snap = JSON.parse(this._undoStack.pop());
    this._applyJSON(snap);
    this._emit('undo');
    return true;
  }

  redo() {
    if (!this._redoStack.length) return false;
    this._undoStack.push(JSON.stringify(this.toJSON()));
    const snap = JSON.parse(this._redoStack.pop());
    this._applyJSON(snap);
    this._emit('redo');
    return true;
  }

  // =========================================================================
  // 1. TEREN (crtanje, visinske tačke, CSV/XYZ, DEM mreža, izohipse, iskop)
  // =========================================================================

  createTerrainGrid({
    width = 24,
    depth = 20,
    step = 1,
    slopeX = 0,
    slopeY = 0,
    baseZ = 0,
    elevations = null,
    controlPoints = [],
    baseDepth = 2.5,
    source = { type: 'flat', label: 'Ravan teren', resolutionM: step },
  } = {}, { silent = false, recordUndo = true } = {}) {
    if (recordUndo && this.terrain) this._pushUndo();
    const cols = Math.max(4, Math.round(width / step) + 1);
    const rows = Math.max(4, Math.round(depth / step) + 1);
    const actualStepX = width / (cols - 1);
    const actualStepY = depth / (rows - 1);
    const originX = -width / 2;
    const originY = -depth / 2;

    const natural = new Array(cols * rows);
    if (Array.isArray(elevations) && elevations.length === cols * rows) {
      for (let i = 0; i < natural.length; i++) natural[i] = round3(Number(elevations[i]) || 0);
    } else {
      for (let r = 0; r < rows; r++) {
        const y = originY + r * actualStepY;
        for (let c = 0; c < cols; c++) {
          const x = originX + c * actualStepX;
          natural[r * cols + c] = round3(baseZ + x * slopeX + y * slopeY);
        }
      }
    }

    this.terrain = {
      width,
      depth,
      cols,
      rows,
      stepX: actualStepX,
      stepY: actualStepY,
      originX,
      originY,
      baseDepth,
      source: { ...source },
      controlPoints: controlPoints.map((p) => ({
        id: p.id || this._nextId('tp'),
        x: round3(p.x),
        y: round3(p.y),
        z: round3(p.z),
        radius: round3(Number(p.radius) || 5.0),
      })),
      baseNatural: [...natural], // izvorna mreža pre lokalnih kontrolnih čvorova (za čisto pomeranje čvorova)
      natural,                   // prirodna (neiskopana) površ terena sa kontrolnim čvorovima
      effective: [...natural],   // površ posle primene iskopa/platoa
    };

    if (this.terrain.controlPoints.length > 0 && !elevations) {
      this._interpolateFromControlPoints();
      this.terrain.baseNatural = [...this.terrain.natural];
    }
    this._recomputeEffectiveTerrain();
    if (!silent) this._emit('terrain');
    return this.terrain;
  }

  /**
   * Preračunava prirodni teren iz baseNatural + svih kontrolnih čvorova (bez zaostalih tragova pri pomeranju čvora).
   */
  _recomputeNaturalFromPoints() {
    const t = this.terrain;
    if (!t) return;
    if (!Array.isArray(t.baseNatural) || t.baseNatural.length !== t.natural.length) {
      t.baseNatural = [...t.natural];
    }
    t.natural = [...t.baseNatural];
    if (!t.controlPoints || !t.controlPoints.length) return;

    for (const pt of t.controlPoints) {
      const currentZ = this._sampleGrid(t.natural, pt.x, pt.y);
      const delta = pt.z - currentZ;
      const r2 = Math.max(1.0, Number(pt.radius) || 5.0) ** 2;
      for (let r = 0; r < t.rows; r++) {
        const gy = t.originY + r * t.stepY;
        for (let c = 0; c < t.cols; c++) {
          const gx = t.originX + c * t.stepX;
          const d2 = (gx - pt.x) ** 2 + (gy - pt.y) ** 2;
          const w = Math.exp(-d2 / (0.45 * r2));
          if (w > 0.002) {
            t.natural[r * t.cols + c] = round3(t.natural[r * t.cols + c] + delta * w);
          }
        }
      }
    }
  }

  /**
   * Dodaje visinsku tačku (čvor) na terenu i glatko menja prirodni teren u okolini.
   */
  addTerrainPoint(x, y, z, { radius = 5.0 } = {}) {
    if (!this.terrain) return null;
    this._pushUndo();
    const pt = { id: this._nextId('tp'), x: round3(x), y: round3(y), z: round3(z), radius: round3(radius) };
    this.terrain.controlPoints.push(pt);
    this._recomputeNaturalFromPoints();
    const t = this.terrain;
    t.source = {
      ...t.source,
      type: t.source.type === 'dem' ? 'dem' : 'points',
      label: t.source.type === 'dem'
        ? `${t.source.label.split(' + ')[0]} + ${t.controlPoints.length} lok. tač.`
        : `Teren sa visinskim tačkama (${t.controlPoints.length})`,
    };
    this._recomputeEffectiveTerrain();
    this._emit('terrain');
    return pt;
  }

  /**
   * Ručno pomeranje postojećeg kontrolnog čvora parcele (X, Y i/ili Z).
   */
  moveTerrainPoint(pointId, { x, y, z, radius } = {}, { recordUndo = true } = {}) {
    if (!this.terrain) return null;
    const pt = this.terrain.controlPoints.find(p => p.id === pointId);
    if (!pt) return null;
    if (recordUndo) this._pushUndo();
    if (Number.isFinite(x)) pt.x = round3(clamp(x, this.terrain.originX, this.terrain.originX + this.terrain.width));
    if (Number.isFinite(y)) pt.y = round3(clamp(y, this.terrain.originY, this.terrain.originY + this.terrain.depth));
    if (Number.isFinite(z)) pt.z = round3(z);
    if (Number.isFinite(radius) && radius >= 1) pt.radius = round3(radius);
    this._recomputeNaturalFromPoints();
    this._recomputeEffectiveTerrain();
    this._emit('terrain');
    return pt;
  }

  deleteTerrainPoint(pointId) {
    if (!this.terrain) return false;
    const before = this.terrain.controlPoints.length;
    if (!this.terrain.controlPoints.some(p => p.id === pointId)) return false;
    this._pushUndo();
    this.terrain.controlPoints = this.terrain.controlPoints.filter(p => p.id !== pointId);
    if (this.terrain.controlPoints.length !== before) {
      this._recomputeNaturalFromPoints();
      this._recomputeEffectiveTerrain();
      this._emit('terrain');
      return true;
    }
    return false;
  }

  _interpolateFromControlPoints() {
    const t = this.terrain;
    const pts = t.controlPoints;
    if (!pts.length) return;
    for (let r = 0; r < t.rows; r++) {
      const gy = t.originY + r * t.stepY;
      for (let c = 0; c < t.cols; c++) {
        const gx = t.originX + c * t.stepX;
        let num = 0;
        let den = 0;
        let exact = null;
        for (const p of pts) {
          const d2 = (gx - p.x) ** 2 + (gy - p.y) ** 2;
          if (d2 < 1e-6) { exact = p.z; break; }
          const w = 1 / (d2 + 0.05);
          num += w * p.z;
          den += w;
        }
        t.natural[r * t.cols + c] = round3(exact !== null ? exact : (num / (den || 1)));
      }
    }
  }

  /**
   * Uvoz geodetskih tačaka iz CSV/XYZ teksta (kolone x, y, z odvojene zarezom, tačka-zarezom ili razmakom).
   * Automatski centrira u lokalni koordinatni sistem oko (0, 0) i čuva geodetsko sidro.
   */
  importCsvXyz(csvText, { gridStep = 1.0 } = {}) {
    const lines = String(csvText || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const raw = [];
    for (const line of lines) {
      if (line.startsWith('#') || line.startsWith('//')) continue;
      const parts = line.split(/[;,\t\s]+/).map(Number).filter(n => Number.isFinite(n));
      if (parts.length >= 3) {
        raw.push({ x: parts[0], y: parts[1], z: parts[2] });
      }
    }
    if (raw.length < 3) {
      throw new Error('CSV/XYZ mora imati najmanje 3 validne tačke (X, Y, Z).');
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity;
    for (const p of raw) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z < minZ) minZ = p.z;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const width = Math.max(10, Math.ceil((maxX - minX) + 4));
    const depth = Math.max(10, Math.ceil((maxY - minY) + 4));
    const step = Math.max(gridStep, Math.max(width, depth) / 48);

    const localPoints = raw.map(p => ({
      x: round3(p.x - cx),
      y: round3(p.y - cy),
      z: round3(p.z - minZ),
    }));

    return this.createTerrainGrid({
      width,
      depth,
      step,
      controlPoints: localPoints,
      source: {
        type: 'csv',
        label: `Geodetski CSV (${raw.length} tačaka)`,
        resolutionM: round3(step),
        originE: round3(cx),
        originN: round3(cy),
        elevationZeroM: round3(minZ),
      },
    });
  }

  /**
   * Učitavanje DEM mreže (npr. iz Mapterhorn / AWS Terrarium / Open-Meteo).
   */
  applyDemGrid({ width, depth, cols, rows, elevations, source }) {
    this._pushUndo();
    const stepX = width / (cols - 1);
    const stepY = depth / (rows - 1);
    const natural = elevations.map(v => round3(v));
    this.terrain = {
      width,
      depth,
      cols,
      rows,
      stepX,
      stepY,
      originX: -width / 2,
      originY: -depth / 2,
      baseDepth: 3.0,
      source: { type: 'dem', ...source },
      controlPoints: [],
      baseNatural: [...natural],
      natural,
      effective: [...natural],
    };
    this._recomputeEffectiveTerrain();
    this._emit('terrain');
    return this.terrain;
  }

  /**
   * Dodaje građevinski iskop / plato (Building Pad) na zadatoj koti bottomZ.
   */
  addExcavation({ polygon, bottomZ = -0.8, name = '' }) {
    if (!polygon || polygon.length < 3) {
      throw new Error('Iskop zahteva poligon od najmanje 3 tačke.');
    }
    this._pushUndo();
    const exc = {
      id: this._nextId('iskop'),
      name: name || `Iskop ${this.excavations.length + 1}`,
      polygon: polygon.map(p => ({ x: round3(p.x), y: round3(p.y) })),
      bottomZ: round3(bottomZ),
    };
    this.excavations.push(exc);
    this._recomputeEffectiveTerrain();
    this._emit('excavation');
    return exc;
  }

  _recomputeEffectiveTerrain() {
    const t = this.terrain;
    if (!t) return;
    t.effective = [...t.natural];
    if (!this.excavations.length) return;

    for (let r = 0; r < t.rows; r++) {
      const y = t.originY + r * t.stepY;
      for (let c = 0; c < t.cols; c++) {
        const x = t.originX + c * t.stepX;
        const idx = r * t.cols + c;
        for (const exc of this.excavations) {
          if (pointInPolygon(x, y, exc.polygon)) {
            t.effective[idx] = exc.bottomZ;
          }
        }
      }
    }
  }

  _sampleGrid(arr, x, y) {
    const t = this.terrain;
    if (!t) return 0;
    const fx = clamp((x - t.originX) / t.stepX, 0, t.cols - 1);
    const fy = clamp((y - t.originY) / t.stepY, 0, t.rows - 1);
    const c0 = Math.floor(fx);
    const r0 = Math.floor(fy);
    const c1 = Math.min(t.cols - 1, c0 + 1);
    const r1 = Math.min(t.rows - 1, r0 + 1);
    const tx = fx - c0;
    const ty = fy - r0;

    const z00 = arr[r0 * t.cols + c0];
    const z10 = arr[r0 * t.cols + c1];
    const z01 = arr[r1 * t.cols + c0];
    const z11 = arr[r1 * t.cols + c1];

    const z0 = z00 * (1 - tx) + z10 * tx;
    const z1 = z01 * (1 - tx) + z11 * tx;
    return round3(z0 * (1 - ty) + z1 * ty);
  }

  getNaturalElevationAt(x, y) {
    return this.terrain ? this._sampleGrid(this.terrain.natural, x, y) : 0;
  }

  getSurfaceZ(x, y) {
    // Ako je tačka unutar iskopa, vraća tačnu kotu iskopa (bez zaobljenja na ivici mreže)
    for (let i = this.excavations.length - 1; i >= 0; i--) {
      if (pointInPolygon(x, y, this.excavations[i].polygon)) {
        return this.excavations[i].bottomZ;
      }
    }
    return this.terrain ? this._sampleGrid(this.terrain.effective, x, y) : 0;
  }

  /**
   * Računa izohipse (marching squares) po trenutnom efektivnom terenu.
   * Vraća niz segmenata: [{ z, major, x1, y1, x2, y2 }]
   */
  computeContours(step = this.meta.contourStep || 0.5) {
    const t = this.terrain;
    if (!t || step <= 0) return [];
    let minZ = Infinity, maxZ = -Infinity;
    for (const z of t.effective) {
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const startLevel = Math.ceil(minZ / step) * step;
    const segments = [];

    for (let level = startLevel; level <= maxZ + 1e-6; level += step) {
      const zLvl = round3(level);
      const major = Math.abs(Math.round(zLvl) - zLvl) < 0.01;
      for (let r = 0; r < t.rows - 1; r++) {
        const y0 = t.originY + r * t.stepY;
        const y1 = y0 + t.stepY;
        for (let c = 0; c < t.cols - 1; c++) {
          const x0 = t.originX + c * t.stepX;
          const x1 = x0 + t.stepX;
          const z00 = t.effective[r * t.cols + c];
          const z10 = t.effective[r * t.cols + c + 1];
          const z11 = t.effective[(r + 1) * t.cols + c + 1];
          const z01 = t.effective[(r + 1) * t.cols + c];

          const pts = [];
          const interp = (xa, ya, za, xb, yb, zb) => {
            if ((za < zLvl && zb >= zLvl) || (zb < zLvl && za >= zLvl)) {
              const frac = (zLvl - za) / ((zb - za) || 1e-12);
              pts.push({ x: xa + frac * (xb - xa), y: ya + frac * (yb - ya) });
            }
          };
          interp(x0, y0, z00, x1, y0, z10);
          interp(x1, y0, z10, x1, y1, z11);
          interp(x1, y1, z11, x0, y1, z01);
          interp(x0, y1, z01, x0, y0, z00);

          if (pts.length === 2) {
            segments.push({ z: zLvl, major, x1: pts[0].x, y1: pts[0].y, x2: pts[1].x, y2: pts[1].y });
          } else if (pts.length === 4) {
            segments.push({ z: zLvl, major, x1: pts[0].x, y1: pts[0].y, x2: pts[1].x, y2: pts[1].y });
            segments.push({ z: zLvl, major, x1: pts[2].x, y1: pts[2].y, x2: pts[3].x, y2: pts[3].y });
          }
        }
      }
    }
    return segments;
  }

  // =========================================================================
  // 2. TEMELJI (Temeljna traka, Temeljna ploča, Temelj samac)
  // =========================================================================

  /**
   * Temeljna traka (Strip Footing).
   * Ako je stepped=true na kosom terenu, automatski stepenuje dno temelja po padini
   * sa korakom maxStepRise (podrazumevano 0.40 m) i ravnim vrhom za naleganje zida.
   */
  addStripFoundation({
    x1, y1, x2, y2,
    width = 0.6,
    height = 0.8,
    bottomZ = null,
    embedDepth = 0.0,
    stepped = false,
    maxStepRise = 0.4,
  }) {
    const len = dist2D(x1, y1, x2, y2);
    if (len < 0.1) throw new Error('Temeljna traka je prekratka (< 0.10 m).');
    this._pushUndo();
    const z1 = this.getSurfaceZ(x1, y1);
    const z2 = this.getSurfaceZ(x2, y2);

    let steps = null;
    let bz;
    let tz;

    if (stepped && Math.abs(z2 - z1) > 0.15 && len >= 1.2) {
      const stepCount = clamp(Math.ceil(Math.abs(z2 - z1) / Math.max(0.2, maxStepRise)), 2, 12);
      const rawSteps = [];
      let minStepBot = Infinity;
      let maxStepTop = -Infinity;
      for (let i = 0; i < stepCount; i++) {
        const t0 = i / stepCount;
        const t1 = (i + 1) / stepCount;
        const sx1 = round3(x1 + (x2 - x1) * t0);
        const sy1 = round3(y1 + (y2 - y1) * t0);
        const sx2 = round3(x1 + (x2 - x1) * t1);
        const sy2 = round3(y1 + (y2 - y1) * t1);
        const sz1 = this.getSurfaceZ(sx1, sy1);
        const sz2 = this.getSurfaceZ(sx2, sy2);
        const sbz = round3(Math.min(sz1, sz2) - embedDepth);
        const stz = round3(sbz + height);
        if (sbz < minStepBot) minStepBot = sbz;
        if (stz > maxStepTop) maxStepTop = stz;
        rawSteps.push({ x1: sx1, y1: sy1, x2: sx2, y2: sy2, bottomZ: sbz, topZ: stz });
      }
      steps = rawSteps.map(st => ({ ...st, topZ: round3(maxStepTop) }));
      bz = round3(minStepBot);
      tz = round3(maxStepTop);
    } else {
      bz = bottomZ !== null && Number.isFinite(bottomZ)
        ? round3(bottomZ)
        : round3(Math.min(z1, z2) - embedDepth);
      tz = round3(bz + height);
    }

    const f = {
      id: this._nextId('traka'),
      kind: 'strip',
      x1: round3(x1),
      y1: round3(y1),
      x2: round3(x2),
      y2: round3(y2),
      width: round3(width),
      height: round3(height),
      bottomZ: bz,
      topZ: tz,
      stepped: Boolean(steps && steps.length > 1),
      steps: steps || null,
    };
    this.foundations.push(f);
    this._emit('foundation');
    return f;
  }

  /**
   * Temeljna ploča (Foundation Slab / Mat).
   */
  addSlabFoundation({ polygon, thickness = 0.3, bottomZ = null }) {
    if (!polygon || polygon.length < 3) throw new Error('Temeljna ploča zahteva najmanje 3 tačke.');
    if (polygonArea(polygon) < 0.05) throw new Error('Površina temeljne ploče je premala.');
    this._pushUndo();
    let avgZ = 0;
    for (const p of polygon) avgZ += this.getSurfaceZ(p.x, p.y);
    avgZ /= polygon.length;
    const bz = bottomZ !== null && Number.isFinite(bottomZ) ? round3(bottomZ) : round3(avgZ);
    const f = {
      id: this._nextId('ploca'),
      kind: 'slab',
      polygon: polygon.map(p => ({ x: round3(p.x), y: round3(p.y) })),
      thickness: round3(thickness),
      bottomZ: bz,
      topZ: round3(bz + thickness),
    };
    this.foundations.push(f);
    this._emit('foundation');
    return f;
  }

  /**
   * Temelj samac / stopa (Pad Footing).
   */
  addPadFoundation({ x, y, width = 1.2, length = 1.2, height = 0.6, bottomZ = null, rotation = 0 }) {
    this._pushUndo();
    const surfZ = this.getSurfaceZ(x, y);
    const bz = bottomZ !== null && Number.isFinite(bottomZ) ? round3(bottomZ) : round3(surfZ);
    const f = {
      id: this._nextId('samac'),
      kind: 'pad',
      x: round3(x),
      y: round3(y),
      width: round3(width),
      length: round3(length),
      height: round3(height),
      bottomZ: bz,
      topZ: round3(bz + height),
      rotation: round3(rotation),
    };
    this.foundations.push(f);
    this._emit('foundation');
    return f;
  }

  // =========================================================================
  // 3. OSNOVNI ZID I STUB (automatski sedaju na nacrtane temelje!)
  // =========================================================================

  /**
   * Pronalazi temelj ispod zadate tačke (x, y) — prioritet: samac -> traka -> ploča.
   */
  findHostFoundationAt(x, y, tolerance = 0.35) {
    // 1. Temelj samac
    for (let i = this.foundations.length - 1; i >= 0; i--) {
      const f = this.foundations[i];
      if (f.kind === 'pad') {
        if (Math.abs(x - f.x) <= f.width / 2 + tolerance && Math.abs(y - f.y) <= f.length / 2 + tolerance) {
          return f;
        }
      }
    }
    // 2. Temeljna traka
    for (let i = this.foundations.length - 1; i >= 0; i--) {
      const f = this.foundations[i];
      if (f.kind === 'strip') {
        const d = pointToSegmentDist(x, y, f.x1, f.y1, f.x2, f.y2);
        if (d <= f.width / 2 + tolerance) return f;
      }
    }
    // 3. Temeljna ploča
    for (let i = this.foundations.length - 1; i >= 0; i--) {
      const f = this.foundations[i];
      if (f.kind === 'slab' && pointInPolygon(x, y, f.polygon)) {
        return f;
      }
    }
    return null;
  }

  /**
   * Osnovni Zid — automatski seda na gornju kotu temeljne trake ili ploče ispod njega.
   */
  addWall({ x1, y1, x2, y2, thickness = 0.25, height = 2.8, baseZ = null, snapToFoundation = true }) {
    const len = dist2D(x1, y1, x2, y2);
    if (len < 0.1) throw new Error('Zid je prekratak (< 0.10 m).');
    this._pushUndo();
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const host = snapToFoundation
      ? (this.findHostFoundationAt(mx, my, 0.35) || this.findHostFoundationAt(x1, y1, 0.35) || this.findHostFoundationAt(x2, y2, 0.35))
      : null;

    let bz;
    if (baseZ !== null && Number.isFinite(baseZ)) {
      bz = round3(baseZ);
    } else if (host) {
      bz = host.topZ;
    } else {
      bz = round3(Math.max(this.getSurfaceZ(x1, y1), this.getSurfaceZ(x2, y2)));
    }

    const w = {
      id: this._nextId('zid'),
      kind: 'wall',
      x1: round3(x1),
      y1: round3(y1),
      x2: round3(x2),
      y2: round3(y2),
      thickness: round3(thickness),
      height: round3(height),
      baseZ: bz,
      topZ: round3(bz + height),
      hostFoundationId: host ? host.id : null,
    };
    this.walls.push(w);
    this._emit('wall');
    return w;
  }

  /**
   * Osnovni Stub — ako klikneš na temelj samac, automatski centrira stub na samac i seda na njegov topZ!
   */
  addColumn({ x, y, width = 0.3, depth = 0.3, height = 2.8, baseZ = null, snapToFoundation = true }) {
    this._pushUndo();
    const host = snapToFoundation ? this.findHostFoundationAt(x, y, 0.45) : null;
    let cx = x;
    let cy = y;
    let bz;

    if (host && host.kind === 'pad' && snapToFoundation) {
      cx = host.x;
      cy = host.y;
    }
    if (baseZ !== null && Number.isFinite(baseZ)) {
      bz = round3(baseZ);
    } else if (host) {
      bz = host.topZ;
    } else {
      bz = round3(this.getSurfaceZ(cx, cy));
    }

    const col = {
      id: this._nextId('stub'),
      kind: 'column',
      x: round3(cx),
      y: round3(cy),
      width: round3(width),
      depth: round3(depth),
      height: round3(height),
      baseZ: bz,
      topZ: round3(bz + height),
      hostFoundationId: host ? host.id : null,
    };
    this.columns.push(col);
    this._emit('column');
    return col;
  }

  // =========================================================================
  // 3b. MEĐUSPRATNA PLOČA I OTVORI (VRATA, PROZORI)
  // =========================================================================

  /**
   * Pronalazi najbliži zid tački (x, y) i vraća projekciju duž zida (offset u metrima).
   */
  findWallAt(x, y, tolerance = 0.45) {
    let best = null;
    for (const w of this.walls) {
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const len = Math.hypot(dx, dy);
      if (len < 0.1) continue;
      const t = clamp(((x - w.x1) * dx + (y - w.y1) * dy) / (len * len), 0, 1);
      const px = w.x1 + t * dx;
      const py = w.y1 + t * dy;
      const dist = Math.hypot(x - px, y - py);
      if (dist <= (w.thickness / 2) + tolerance && (!best || dist < best.dist)) {
        best = { wall: w, offset: round3(t * len), length: round3(len), dist: round3(dist), x: round3(px), y: round3(py) };
      }
    }
    return best;
  }

  /**
   * Dodaje međuspratnu ploču (Floor Slab). Ako baseZ nije zadat, automatski seda na vrh zidova/stubova.
   */
  addFloorSlab({ polygon, thickness = 0.2, baseZ = null, snapToWalls = true }) {
    if (!polygon || polygon.length < 3) throw new Error('Ploča sprata zahteva najmanje 3 tačke.');
    if (polygonArea(polygon) < 0.1) throw new Error('Površina ploče sprata je premala.');
    this._pushUndo();

    let bz;
    if (baseZ !== null && Number.isFinite(baseZ)) {
      bz = round3(baseZ);
    } else if (snapToWalls) {
      let maxTop = null;
      for (const w of this.walls) {
        if (maxTop === null || w.topZ > maxTop) maxTop = w.topZ;
      }
      for (const c of this.columns) {
        if (maxTop === null || c.topZ > maxTop) maxTop = c.topZ;
      }
      bz = maxTop !== null ? round3(maxTop) : 2.8;
    } else {
      bz = 2.8;
    }

    const slab = {
      id: this._nextId('sprat'),
      kind: 'floor-slab',
      polygon: polygon.map(p => ({ x: round3(p.x), y: round3(p.y) })),
      thickness: round3(thickness),
      baseZ: bz,
      topZ: round3(bz + thickness),
    };
    this.floorSlabs.push(slab);
    this._emit('floor-slab');
    return slab;
  }

  /**
   * Dodaje vrata ili prozor na postojeći zid.
   * offset je rastojanje centra otvora od početka zida (x1, y1) u metrima.
   */
  addOpening({
    wallId,
    kind = 'window',
    offset = null,
    width = null,
    height = null,
    sillHeight = null,
  }) {
    const wall = this.walls.find(w => w.id === wallId);
    if (!wall) throw new Error('Otvor mora biti postavljen na postojeći zid.');
    const wallLen = dist2D(wall.x1, wall.y1, wall.x2, wall.y2);
    const isDoor = kind === 'door';
    const w = round3(Number.isFinite(width) ? width : (isDoor ? 0.9 : 1.2));
    const h = round3(Number.isFinite(height) ? height : (isDoor ? 2.1 : 1.2));
    const sill = round3(Number.isFinite(sillHeight) ? sillHeight : (isDoor ? 0.0 : 0.9));

    if (w < 0.3 || h < 0.3) throw new Error('Dimenzije otvora su premale.');
    if (w + 0.2 > wallLen) throw new Error(`Zid (${wallLen.toFixed(2)} m) je prekratak za otvor širine ${w.toFixed(2)} m.`);
    if (sill + h > wall.height - 0.05) {
      throw new Error(`Otvor (${(sill + h).toFixed(2)} m) prelazi visinu zida (${wall.height.toFixed(2)} m).`);
    }

    const rawOffset = Number.isFinite(offset) ? offset : wallLen / 2;
    const clampedOffset = round3(clamp(rawOffset, w / 2 + 0.1, wallLen - w / 2 - 0.1));

    const existing = this.openings.filter(o => o.wallId === wall.id);
    for (const ex of existing) {
      if (Math.abs(clampedOffset - ex.offset) < (w / 2 + ex.width / 2 + 0.08)) {
        throw new Error('Otvor se preklapa sa postojećim vratima/prozorom na ovom zidu.');
      }
    }

    this._pushUndo();
    const op = {
      id: this._nextId(isDoor ? 'vrata' : 'prozor'),
      kind: isDoor ? 'door' : 'window',
      wallId: wall.id,
      offset: clampedOffset,
      width: w,
      height: h,
      sillHeight: sill,
    };
    this.openings.push(op);
    this._emit('opening');
    return op;
  }

  getOpeningsForWall(wallId) {
    return this.openings
      .filter(o => o.wallId === wallId)
      .sort((a, b) => a.offset - b.offset);
  }

  deleteElement(id) {
    if (this.terrain?.controlPoints?.some(p => p.id === id)) {
      return this.deleteTerrainPoint(id);
    }
    this._pushUndo();
    const before = this.excavations.length + this.foundations.length + this.walls.length + this.columns.length + this.floorSlabs.length + this.openings.length;
    this.excavations = this.excavations.filter(e => e.id !== id);
    this.foundations = this.foundations.filter(e => e.id !== id);
    const removedWall = this.walls.some(w => w.id === id);
    this.walls = this.walls.filter(e => e.id !== id);
    if (removedWall) {
      this.openings = this.openings.filter(o => o.wallId !== id);
    }
    this.columns = this.columns.filter(e => e.id !== id);
    this.floorSlabs = this.floorSlabs.filter(s => s.id !== id);
    this.openings = this.openings.filter(o => o.id !== id);
    const after = this.excavations.length + this.foundations.length + this.walls.length + this.columns.length + this.floorSlabs.length + this.openings.length;
    if (after !== before) {
      this._recomputeEffectiveTerrain();
      this._emit('delete');
      return true;
    }
    this._undoStack.pop();
    return false;
  }

  getElementById(id) {
    return this.excavations.find(e => e.id === id)
      || this.foundations.find(e => e.id === id)
      || this.walls.find(e => e.id === id)
      || this.columns.find(e => e.id === id)
      || this.floorSlabs.find(s => s.id === id)
      || this.openings.find(o => o.id === id)
      || this.terrain?.controlPoints?.find(p => p.id === id)
      || null;
  }

  // =========================================================================
  // 4. OBRAČUN KOLIČINA (Iskop, Nasip, Beton temelja, Zidovi, Stubovi)
  // =========================================================================

  computeQuantities() {
    let cutM3 = 0;
    let fillM3 = 0;
    const t = this.terrain;
    if (t) {
      const cellArea = t.stepX * t.stepY;
      for (let i = 0; i < t.natural.length; i++) {
        const dz = t.natural[i] - t.effective[i];
        if (dz > 0) cutM3 += dz * cellArea;
        else if (dz < 0) fillM3 += (-dz) * cellArea;
      }
    }

    let stripM3 = 0, slabM3 = 0, padM3 = 0;
    for (const f of this.foundations) {
      if (f.kind === 'strip') {
        if (f.steps && f.steps.length > 1) {
          for (const st of f.steps) {
            stripM3 += dist2D(st.x1, st.y1, st.x2, st.y2) * f.width * (st.topZ - st.bottomZ);
          }
        } else {
          stripM3 += dist2D(f.x1, f.y1, f.x2, f.y2) * f.width * f.height;
        }
      } else if (f.kind === 'slab') {
        slabM3 += polygonArea(f.polygon) * f.thickness;
      } else if (f.kind === 'pad') {
        padM3 += f.width * f.length * f.height;
      }
    }

    let wallM3 = 0, wallAreaM2 = 0, openingsAreaM2 = 0;
    for (const w of this.walls) {
      const len = dist2D(w.x1, w.y1, w.x2, w.y2);
      const ops = this.getOpeningsForWall(w.id);
      const opArea = ops.reduce((s, o) => s + o.width * o.height, 0);
      openingsAreaM2 += opArea;
      const netArea = Math.max(0, len * w.height - opArea);
      wallAreaM2 += netArea;
      wallM3 += netArea * w.thickness;
    }

    let columnM3 = 0;
    for (const c of this.columns) {
      columnM3 += c.width * c.depth * c.height;
    }

    let floorSlabM3 = 0, floorSlabAreaM2 = 0;
    for (const s of this.floorSlabs) {
      const area = polygonArea(s.polygon);
      floorSlabAreaM2 += area;
      floorSlabM3 += area * s.thickness;
    }

    const doorsCount = this.openings.filter(o => o.kind === 'door').length;
    const windowsCount = this.openings.filter(o => o.kind === 'window').length;

    return {
      cutM3: round3(cutM3),
      fillM3: round3(fillM3),
      stripM3: round3(stripM3),
      slabM3: round3(slabM3),
      padM3: round3(padM3),
      foundationTotalM3: round3(stripM3 + slabM3 + padM3),
      floorSlabM3: round3(floorSlabM3),
      floorSlabAreaM2: round3(floorSlabAreaM2),
      wallM3: round3(wallM3),
      wallAreaM2: round3(wallAreaM2),
      openingsAreaM2: round3(openingsAreaM2),
      columnM3: round3(columnM3),
      counts: {
        excavations: this.excavations.length,
        foundations: this.foundations.length,
        walls: this.walls.length,
        columns: this.columns.length,
        floorSlabs: this.floorSlabs.length,
        doors: doorsCount,
        windows: windowsCount,
      },
    };
  }

  // =========================================================================
  // 5. SERIJALIZACIJA (JSON + IFC 4.3) I PRIMER KUĆE
  // =========================================================================

  toJSON() {
    return {
      version: MODEL_VERSION,
      seq: this._seq,
      meta: { ...this.meta },
      terrain: this.terrain ? {
        ...this.terrain,
        source: { ...this.terrain.source },
        controlPoints: this.terrain.controlPoints.map(p => ({ ...p })),
        baseNatural: this.terrain.baseNatural ? [...this.terrain.baseNatural] : [...this.terrain.natural],
        natural: [...this.terrain.natural],
        effective: [...this.terrain.effective],
      } : null,
      excavations: this.excavations.map(e => ({ ...e, polygon: e.polygon.map(p => ({ ...p })) })),
      foundations: this.foundations.map(f => ({
        ...f,
        ...(f.polygon ? { polygon: f.polygon.map(p => ({ ...p })) } : {}),
        ...(f.steps ? { steps: f.steps.map(st => ({ ...st })) } : {}),
      })),
      walls: this.walls.map(w => ({ ...w })),
      columns: this.columns.map(c => ({ ...c })),
      floorSlabs: this.floorSlabs.map(s => ({ ...s, polygon: s.polygon.map(p => ({ ...p })) })),
      openings: this.openings.map(o => ({ ...o })),
    };
  }

  _applyJSON(data) {
    this._seq = data.seq || 1;
    this.meta = { sectionY: 0, contourStep: 0.5, ...(data.meta || {}) };
    this.terrain = data.terrain ? {
      ...data.terrain,
      baseNatural: data.terrain.baseNatural ? [...data.terrain.baseNatural] : [...data.terrain.natural],
      natural: [...data.terrain.natural],
      effective: [...data.terrain.effective],
      controlPoints: (data.terrain.controlPoints || []).map(p => ({ ...p })),
    } : null;
    this.excavations = (data.excavations || []).map(e => ({ ...e, polygon: e.polygon.map(p => ({ ...p })) }));
    this.foundations = (data.foundations || []).map(f => ({
      ...f,
      ...(f.polygon ? { polygon: f.polygon.map(p => ({ ...p })) } : {}),
      ...(f.steps ? { steps: f.steps.map(st => ({ ...st })) } : {}),
    }));
    this.walls = (data.walls || []).map(w => ({ ...w }));
    this.columns = (data.columns || []).map(c => ({ ...c }));
    this.floorSlabs = (data.floorSlabs || []).map(s => ({ ...s, polygon: s.polygon.map(p => ({ ...p })) }));
    this.openings = (data.openings || []).map(o => ({ ...o }));
  }

  fromJSON(data) {
    this._pushUndo();
    this._applyJSON(data);
    this._emit('load');
  }

  /**
   * Učitava čist primer: parcela u padu + iskop -0.80 m + temeljne trake + temeljna ploča
   * + 2 temelja samca za trem + osnovni zidovi na trakama + 2 stuba na samcima.
   */
  loadStarterHouse() {
    this._pushUndo();
    this.excavations = [];
    this.foundations = [];
    this.walls = [];
    this.columns = [];
    this.floorSlabs = [];
    this.openings = [];
    this.meta.name = 'Primer — Kuća na padini';
    this.meta.sectionY = 0;

    this.createTerrainGrid({
      width: 26,
      depth: 22,
      step: 1,
      slopeX: 0.06,
      slopeY: 0.03,
      baseZ: 0.25,
      source: { type: 'slope', label: 'Primer parcele (pad 6% / 3%)', resolutionM: 1.0 },
    }, { silent: true, recordUndo: false });

    // 2 kontrolna čvora na padini za ručno pomeranje u alatu Teren
    this.terrain.controlPoints.push(
      { id: this._nextId('tp'), x: 9.0, y: 7.0, z: 1.4, radius: 5.5 },
      { id: this._nextId('tp'), x: -9.0, y: -7.0, z: -0.6, radius: 5.5 },
    );
    this._recomputeNaturalFromPoints();

    // Iskop platoa 11 x 9 m na koti -0.80 m
    this.excavations.push({
      id: this._nextId('iskop'),
      name: 'Građevinska jama',
      polygon: [
        { x: -5.5, y: -4.5 },
        { x: 5.5, y: -4.5 },
        { x: 5.5, y: 4.5 },
        { x: -5.5, y: 4.5 },
      ],
      bottomZ: -0.8,
    });
    this._recomputeEffectiveTerrain();

    // 4 obodne temeljne trake (8 x 6 m), dno -0.80 m, visina 0.80 m -> topZ = 0.00 m
    const pts = [
      [-4, -3], [4, -3], [4, 3], [-4, 3],
    ];
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      this.foundations.push({
        id: this._nextId('traka'),
        kind: 'strip',
        x1: a[0], y1: a[1], x2: b[0], y2: b[1],
        width: 0.6, height: 0.8, bottomZ: -0.8, topZ: 0.0,
      });
    }

    // Temeljna ploča unutar traka (debljina 0.20 m, topZ = 0.00 m)
    this.foundations.push({
      id: this._nextId('ploca'),
      kind: 'slab',
      polygon: [
        { x: -3.7, y: -2.7 },
        { x: 3.7, y: -2.7 },
        { x: 3.7, y: 2.7 },
        { x: -3.7, y: 2.7 },
      ],
      thickness: 0.2,
      bottomZ: -0.2,
      topZ: 0.0,
    });

    // 2 temelja samca za ulazni trem (jug, y = -5.2)
    const samac1 = {
      id: this._nextId('samac'), kind: 'pad',
      x: -2.5, y: -5.2, width: 1.0, length: 1.0, height: 0.6, bottomZ: -0.6, topZ: 0.0, rotation: 0,
    };
    const samac2 = {
      id: this._nextId('samac'), kind: 'pad',
      x: 2.5, y: -5.2, width: 1.0, length: 1.0, height: 0.6, bottomZ: -0.6, topZ: 0.0, rotation: 0,
    };
    this.foundations.push(samac1, samac2);

    // 4 osnovna zida na temeljnim trakama (baseZ = 0.00, height = 2.80 m)
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      this.walls.push({
        id: this._nextId('zid'),
        kind: 'wall',
        x1: a[0], y1: a[1], x2: b[0], y2: b[1],
        thickness: 0.25, height: 2.8, baseZ: 0.0, topZ: 2.8,
        hostFoundationId: this.foundations[i].id,
      });
    }

    // 2 stuba na temeljima samcima
    this.columns.push(
      {
        id: this._nextId('stub'), kind: 'column',
        x: samac1.x, y: samac1.y, width: 0.3, depth: 0.3, height: 2.8, baseZ: 0.0, topZ: 2.8,
        hostFoundationId: samac1.id,
      },
      {
        id: this._nextId('stub'), kind: 'column',
        x: samac2.x, y: samac2.y, width: 0.3, depth: 0.3, height: 2.8, baseZ: 0.0, topZ: 2.8,
        hostFoundationId: samac2.id,
      },
    );

    // Međuspratna ploča na vrhu zidova i stubova trema (baseZ = 2.80, d = 0.20 -> topZ = 3.00 m)
    this.floorSlabs.push({
      id: this._nextId('sprat'),
      kind: 'floor-slab',
      polygon: [
        { x: -4.2, y: -5.4 },
        { x: 4.2, y: -5.4 },
        { x: 4.2, y: 3.2 },
        { x: -4.2, y: 3.2 },
      ],
      thickness: 0.2,
      baseZ: 2.8,
      topZ: 3.0,
    });

    // Otvori: ulazna vrata na južnom zidu + 3 prozora (jug, istok, zapad)
    const southWall = this.walls[0];
    const eastWall = this.walls[1];
    const westWall = this.walls[3];
    this.openings.push(
      { id: this._nextId('vrata'), kind: 'door', wallId: southWall.id, offset: 4.0, width: 1.0, height: 2.1, sillHeight: 0.0 },
      { id: this._nextId('prozor'), kind: 'window', wallId: southWall.id, offset: 1.8, width: 1.3, height: 1.2, sillHeight: 0.9 },
      { id: this._nextId('prozor'), kind: 'window', wallId: eastWall.id, offset: 3.0, width: 1.5, height: 1.2, sillHeight: 0.9 },
      { id: this._nextId('prozor'), kind: 'window', wallId: westWall.id, offset: 3.0, width: 1.5, height: 1.2, sillHeight: 0.9 },
    );

    this._emit('load');
  }

  /**
   * Minimalni validan IFC 4.3 (IFC4X3_ADD2) izvoz projekta:
   * IfcProject -> IfcSite -> IfcGeographicElement (TERRAIN), IfcFooting, IfcWall, IfcColumn.
   */
  exportIFC43() {
    const now = new Date().toISOString().replace(/\.\d+Z$/, '');
    const lines = [
      'ISO-10303-21;',
      'HEADER;',
      `FILE_DESCRIPTION(('BIMLab v2 Terrain+Foundation+Structure'),'2;1');`,
      `FILE_NAME('${this.meta.name.replace(/'/g, '')}.ifc','${now}',('Semir'),('BIMLab v2'),'BIMLab v2','BIMLab v2','');`,
      `FILE_SCHEMA(('IFC4X3_ADD2'));`,
      'ENDSEC;',
      'DATA;',
      `#1=IFCPROJECT('${makeIfcGuid('project')}',$,'${this.meta.name.replace(/'/g, '')}',$,$,$,$,$,$);`,
      `#2=IFCSITE('${makeIfcGuid('site')}',$,'Parcela',$,$,$,$,$,.ELEMENT.,$,$,$,$,$);`,
      `#3=IFCBUILDING('${makeIfcGuid('building')}',$,'Objekat',$,$,$,$,$,.ELEMENT.,$,$,$);`,
      `#4=IFCBUILDINGSTOREY('${makeIfcGuid('storey-0')}',$,'Prizemlje',$,$,$,$,$,.ELEMENT.,0.0);`,
      `#5=IFCRELAGGREGATES('${makeIfcGuid('agg-1')}',$,$,$,#1,(#2));`,
      `#6=IFCRELAGGREGATES('${makeIfcGuid('agg-2')}',$,$,$,#2,(#3));`,
      `#7=IFCRELAGGREGATES('${makeIfcGuid('agg-3')}',$,$,$,#3,(#4));`,
    ];

    let eid = 10;
    const siteElements = [];
    const storeyElements = [];

    if (this.terrain) {
      const id = eid++;
      const label = (this.terrain.source.label || 'Teren').replace(/'/g, '');
      lines.push(`#${id}=IFCGEOGRAPHICELEMENT('${makeIfcGuid('terrain')}',$,'${label}','${this.terrain.width}x${this.terrain.depth}m',$,$,$,$,.TERRAIN.);`);
      siteElements.push(`#${id}`);
    }

    for (const f of this.foundations) {
      const id = eid++;
      const ptype = f.kind === 'strip' ? '.STRIP_FOOTING.' : (f.kind === 'slab' ? '.FOOTING_BEAM.' : '.PAD_FOOTING.');
      lines.push(`#${id}=IFCFOOTING('${makeIfcGuid(f.id)}',$,'${f.id}','topZ=${f.topZ}m bottomZ=${f.bottomZ}m',$,$,$,$,${ptype});`);
      storeyElements.push(`#${id}`);
    }

    for (const w of this.walls) {
      const id = eid++;
      lines.push(`#${id}=IFCWALL('${makeIfcGuid(w.id)}',$,'${w.id}','t=${w.thickness}m h=${w.height}m baseZ=${w.baseZ}m',$,$,$,$,.SOLIDWALL.);`);
      storeyElements.push(`#${id}`);
    }

    for (const c of this.columns) {
      const id = eid++;
      lines.push(`#${id}=IFCCOLUMN('${makeIfcGuid(c.id)}',$,'${c.id}','${c.width}x${c.depth}m h=${c.height}m baseZ=${c.baseZ}m',$,$,$,$,.COLUMN.);`);
      storeyElements.push(`#${id}`);
    }

    for (const s of this.floorSlabs) {
      const id = eid++;
      lines.push(`#${id}=IFCSLAB('${makeIfcGuid(s.id)}',$,'${s.id}','d=${s.thickness}m baseZ=${s.baseZ}m topZ=${s.topZ}m',$,$,$,$,.FLOOR.);`);
      storeyElements.push(`#${id}`);
    }

    for (const o of this.openings) {
      const id = eid++;
      if (o.kind === 'door') {
        lines.push(`#${id}=IFCDOOR('${makeIfcGuid(o.id)}',$,'${o.id}','wall=${o.wallId} w=${o.width}m h=${o.height}m',$,$,$,$,${o.height},${o.width},.DOOR.,.NOTDEFINED.,$);`);
      } else {
        lines.push(`#${id}=IFCWINDOW('${makeIfcGuid(o.id)}',$,'${o.id}','wall=${o.wallId} w=${o.width}m h=${o.height}m sill=${o.sillHeight}m',$,$,$,$,${o.height},${o.width},.WINDOW.,.NOTDEFINED.,$);`);
      }
      storeyElements.push(`#${id}`);
    }

    if (siteElements.length) {
      lines.push(`#${eid++}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${makeIfcGuid('rel-site')}',$,$,$,(${siteElements.join(',')}),#2);`);
    }
    if (storeyElements.length) {
      lines.push(`#${eid++}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${makeIfcGuid('rel-storey')}',$,$,$,(${storeyElements.join(',')}),#4);`);
    }

    lines.push('ENDSEC;', 'END-ISO-10303-21;');
    return lines.join('\n');
  }
}
