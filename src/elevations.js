/**
 * BIMLab v2 — Vektorski SVG generator za 4 fasadna izgleda (Sever, Jug, Istok, Zapad)
 * i poprečni presek (Presek A-A) kroz teren, iskop, temelje, zidove i stubove.
 *
 * Radi identično u Node testovima i u pregledaču (čist string SVG).
 */

export const ELEVATION_VIEWS = [
  { key: 'south', title: 'Jug (fasada)', short: 'Jug', axisLabel: 'Z ← X → I' },
  { key: 'north', title: 'Sever (fasada)', short: 'Sever', axisLabel: 'I ← -X → Z' },
  { key: 'east', title: 'Istok (fasada)', short: 'Istok', axisLabel: 'J ← Y → S' },
  { key: 'west', title: 'Zapad (fasada)', short: 'Zapad', axisLabel: 'S ← -Y → J' },
  { key: 'section', title: 'Presek A-A', short: 'Presek A-A', axisLabel: 'Z ← X → I' },
];

function fmtZ(z) {
  if (Math.abs(z) < 0.005) return '±0.00';
  return (z > 0 ? `+${z.toFixed(2)}` : z.toFixed(2));
}

function projectPoint(viewKey, x, y) {
  switch (viewKey) {
    case 'south': return { u: x, depth: y };       // gledamo sa -Y ka +Y
    case 'north': return { u: -x, depth: -y };     // gledamo sa +Y ka -Y
    case 'east':  return { u: y, depth: -x };      // gledamo sa +X ka -X
    case 'west':  return { u: -y, depth: x };      // gledamo sa -X ka +X
    case 'section':
    default:      return { u: x, depth: y };       // presek u ravni Y = sectionY, gledamo ka +Y
  }
}

function getStripCorners(f) {
  const dx = f.x2 - f.x1;
  const dy = f.y2 - f.y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (f.width / 2);
  const ny = (dx / len) * (f.width / 2);
  return [
    { x: f.x1 + nx, y: f.y1 + ny },
    { x: f.x2 + nx, y: f.y2 + ny },
    { x: f.x2 - nx, y: f.y2 - ny },
    { x: f.x1 - nx, y: f.y1 - ny },
  ];
}

function getWallCorners(w) {
  const dx = w.x2 - w.x1;
  const dy = w.y2 - w.y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (w.thickness / 2);
  const ny = (dx / len) * (w.thickness / 2);
  return [
    { x: w.x1 + nx, y: w.y1 + ny },
    { x: w.x2 + nx, y: w.y2 + ny },
    { x: w.x2 - nx, y: w.y2 - ny },
    { x: w.x1 - nx, y: w.y1 - ny },
  ];
}

function getBoxCorners(cx, cy, w, d) {
  const hw = w / 2, hd = d / 2;
  return [
    { x: cx - hw, y: cy - hd },
    { x: cx + hw, y: cy - hd },
    { x: cx + hw, y: cy + hd },
    { x: cx - hw, y: cy + hd },
  ];
}

function projectPolyBounds(viewKey, corners) {
  let uMin = Infinity, uMax = -Infinity, dMin = Infinity, dMax = -Infinity;
  for (const c of corners) {
    const p = projectPoint(viewKey, c.x, c.y);
    if (p.u < uMin) uMin = p.u;
    if (p.u > uMax) uMax = p.u;
    if (p.depth < dMin) dMin = p.depth;
    if (p.depth > dMax) dMax = p.depth;
  }
  return { uMin, uMax, dMin, dMax, dAvg: (dMin + dMax) / 2 };
}

/**
 * Uzorkuje profil terena za zadati pogled.
 * Za fasade: prednja ivica terena i linija kroz sredinu objekta (da se vidi jama iskopa).
 * Za presek A-A: tačna linija po Y = sectionY.
 */
function sampleTerrainProfile(model, viewKey, uMin, uMax, samples = 64) {
  const t = model.terrain;
  if (!t) return { natural: [], effective: [] };
  const sectionY = Number(model.meta?.sectionY) || 0;
  const natural = [];
  const effective = [];

  for (let i = 0; i <= samples; i++) {
    const u = uMin + ((uMax - uMin) * i) / samples;
    let x, y;
    if (viewKey === 'section') {
      x = u;
      y = sectionY;
    } else if (viewKey === 'south') {
      x = u;
      y = 0; // presek kroz sredinu parcele za profil terena u izgledu
    } else if (viewKey === 'north') {
      x = -u;
      y = 0;
    } else if (viewKey === 'east') {
      x = 0;
      y = u;
    } else {
      x = 0;
      y = -u;
    }
    natural.push({ u, z: model.getNaturalElevationAt(x, y) });
    effective.push({ u, z: model.getSurfaceZ(x, y) });
  }
  return { natural, effective };
}

/**
 * Renderuje čist, samostalan SVG za jedan izgled ili presek.
 */
export function renderElevationSvg(model, viewKey = 'south', options = {}) {
  const width = options.width || 420;
  const height = options.height || 185;
  const padL = 44;
  const padR = 54;
  const padT = 18;
  const padB = 22;

  const t = model.terrain;
  const spanU = (viewKey === 'east' || viewKey === 'west')
    ? (t ? t.depth : 20)
    : (t ? t.width : 24);
  const uMin = -spanU / 2;
  const uMax = spanU / 2;

  // Odredi vertikalni raspon (zMin..zMax) iz terena, temelja, zidova i stubova
  let zMin = -1.8;
  let zMax = 3.5;
  if (t) {
    for (const z of t.effective) {
      if (z - 0.8 < zMin) zMin = z - 0.8;
      if (z + 1.0 > zMax) zMax = z + 1.0;
    }
  }
  for (const f of model.foundations) {
    if (f.bottomZ - 0.6 < zMin) zMin = f.bottomZ - 0.6;
    if (f.topZ + 0.8 > zMax) zMax = f.topZ + 0.8;
  }
  for (const w of model.walls) {
    if (w.topZ + 0.8 > zMax) zMax = w.topZ + 0.8;
  }
  for (const c of model.columns) {
    if (c.topZ + 0.8 > zMax) zMax = c.topZ + 0.8;
  }
  for (const s of (model.floorSlabs || [])) {
    if (s.topZ + 0.8 > zMax) zMax = s.topZ + 0.8;
  }

  // Očuvaj lep arhitektonski razmer (da ne spljošti ili razvuče previše)
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const scaleU = plotW / Math.max(1, uMax - uMin);
  const scaleZ = plotH / Math.max(1, zMax - zMin);
  // Koristimo proporcionalan razmer, ali dozvoljavamo blagu čitljivost po Z kad je teren širok
  const effScaleZ = Math.min(scaleZ, scaleU * 1.65);
  const zCenter = (zMin + zMax) / 2;

  const sx = (u) => padL + (u - uMin) * scaleU;
  const sz = (z) => padT + plotH / 2 - (z - zCenter) * effScaleZ;
  const uid = `elv-${viewKey}-${Math.round(width)}`;

  const sectionY = Number(model.meta?.sectionY) || 0;
  const items = [];

  // Sakupi sve elemente u jedinstvenu listu sortiranu po dubini (od daljeg ka bližem)
  for (const f of model.foundations) {
    if (f.kind === 'strip' && f.steps && f.steps.length > 1) {
      for (const st of f.steps) {
        const corners = getStripCorners({ ...st, width: f.width });
        const b = projectPolyBounds(viewKey, corners);
        const isCut = viewKey === 'section' && b.dMin <= sectionY + 0.02 && b.dMax >= sectionY - 0.02;
        if (viewKey === 'section' && b.dMax < sectionY - 0.02) continue;
        items.push({
          id: f.id,
          category: 'foundation',
          kind: 'strip-step',
          uMin: b.uMin,
          uMax: b.uMax,
          zMin: st.bottomZ,
          zMax: st.topZ,
          depth: isCut ? -9999 : b.dAvg,
          isCut,
        });
      }
      continue;
    }

    let corners;
    if (f.kind === 'strip') corners = getStripCorners(f);
    else if (f.kind === 'slab') corners = f.polygon;
    else corners = getBoxCorners(f.x, f.y, f.width, f.length);

    const b = projectPolyBounds(viewKey, corners);
    const isCut = viewKey === 'section' && b.dMin <= sectionY + 0.02 && b.dMax >= sectionY - 0.02;
    if (viewKey === 'section' && b.dMax < sectionY - 0.02) continue; // iza posmatrača u preseku

    items.push({
      id: f.id,
      category: 'foundation',
      kind: f.kind,
      uMin: b.uMin,
      uMax: b.uMax,
      zMin: f.bottomZ,
      zMax: f.topZ,
      depth: isCut ? -9999 : b.dAvg,
      isCut,
    });
  }

  for (const w of model.walls) {
    const corners = getWallCorners(w);
    const b = projectPolyBounds(viewKey, corners);
    const isCut = viewKey === 'section' && b.dMin <= sectionY + 0.02 && b.dMax >= sectionY - 0.02;
    if (viewKey === 'section' && b.dMax < sectionY - 0.02) continue;

    // Prikupi otvore na ovom zidu (projektovani u istom pogledu, odmah ispred zida)
    const wallOpenings = [];
    const wDx = w.x2 - w.x1;
    const wDy = w.y2 - w.y1;
    const wLen = Math.hypot(wDx, wDy) || 1;
    const ux = wDx / wLen;
    const uy = wDy / wLen;
    for (const op of (model.openings || [])) {
      if (op.wallId !== w.id) continue;
      const t0 = op.offset - op.width / 2;
      const t1 = op.offset + op.width / 2;
      const p0 = projectPoint(viewKey, w.x1 + ux * t0, w.y1 + uy * t0);
      const p1 = projectPoint(viewKey, w.x1 + ux * t1, w.y1 + uy * t1);
      const ouMin = Math.min(p0.u, p1.u);
      const ouMax = Math.max(p0.u, p1.u);
      if (ouMax - ouMin < 0.14) continue; // zid gledan sa boka
      wallOpenings.push({
        id: op.id,
        kind: op.kind,
        uMin: ouMin,
        uMax: ouMax,
        zMin: w.baseZ + op.sillHeight,
        zMax: w.baseZ + op.sillHeight + op.height,
      });
    }

    items.push({
      id: w.id,
      category: 'wall',
      kind: 'wall',
      uMin: b.uMin,
      uMax: b.uMax,
      zMin: w.baseZ,
      zMax: w.topZ,
      depth: isCut ? -9998 : b.dAvg,
      isCut,
      openings: isCut ? [] : wallOpenings,
    });
  }

  for (const c of model.columns) {
    const corners = getBoxCorners(c.x, c.y, c.width, c.depth);
    const b = projectPolyBounds(viewKey, corners);
    const isCut = viewKey === 'section' && b.dMin <= sectionY + 0.02 && b.dMax >= sectionY - 0.02;
    if (viewKey === 'section' && b.dMax < sectionY - 0.02) continue;

    items.push({
      id: c.id,
      category: 'column',
      kind: 'column',
      uMin: b.uMin,
      uMax: b.uMax,
      zMin: c.baseZ,
      zMax: c.topZ,
      depth: isCut ? -9997 : b.dAvg,
      isCut,
    });
  }

  for (const s of (model.floorSlabs || [])) {
    if (!s.polygon || s.polygon.length < 3) continue;
    const b = projectPolyBounds(viewKey, s.polygon);
    const isCut = viewKey === 'section' && b.dMin <= sectionY + 0.02 && b.dMax >= sectionY - 0.02;
    if (viewKey === 'section' && b.dMax < sectionY - 0.02) continue;

    items.push({
      id: s.id,
      category: 'floor-slab',
      kind: 'floor-slab',
      uMin: b.uMin,
      uMax: b.uMax,
      zMin: s.baseZ,
      zMax: s.topZ,
      depth: isCut ? -9996 : b.dAvg - 0.01,
      isCut,
    });
  }

  // Painter's algorithm: veća dubina je dalje -> crta se prva
  items.sort((a, b) => b.depth - a.depth);

  const profile = sampleTerrainProfile(model, viewKey, uMin, uMax, 72);
  const bottomPlotY = padT + plotH;

  const effPolyPts = profile.effective.map(p => `${sx(p.u).toFixed(1)},${sz(p.z).toFixed(1)}`);
  const groundAreaPath = effPolyPts.length
    ? `M ${sx(uMin).toFixed(1)},${bottomPlotY.toFixed(1)} L ${effPolyPts.join(' L ')} L ${sx(uMax).toFixed(1)},${bottomPlotY.toFixed(1)} Z`
    : '';
  const effLinePath = effPolyPts.length ? `M ${effPolyPts.join(' L ')}` : '';
  const natLinePath = profile.natural.length
    ? `M ${profile.natural.map(p => `${sx(p.u).toFixed(1)},${sz(p.z).toFixed(1)}`).join(' L ')}`
    : '';

  // Pripremi visinske kote (jedinstvene ključne vrednosti)
  const levelSet = new Set([0]);
  for (const f of model.foundations) {
    levelSet.add(Math.round(f.bottomZ * 100) / 100);
    levelSet.add(Math.round(f.topZ * 100) / 100);
  }
  for (const w of model.walls) levelSet.add(Math.round(w.topZ * 100) / 100);
  for (const c of model.columns) levelSet.add(Math.round(c.topZ * 100) / 100);
  for (const s of (model.floorSlabs || [])) {
    levelSet.add(Math.round(s.baseZ * 100) / 100);
    levelSet.add(Math.round(s.topZ * 100) / 100);
  }

  const levels = Array.from(levelSet).sort((a, b) => a - b);
  // Referentna kota ±0.00 uvek ima prioritet, zatim najniža i najviša kota, pa ostale ako se ne preklapaju
  const prioritized = [0];
  if (levels.length) {
    prioritized.push(levels[0], levels[levels.length - 1], ...levels);
  }
  const shownLevels = [];
  for (const lv of prioritized) {
    if (shownLevels.includes(lv)) continue;
    const yy = sz(lv);
    if (shownLevels.every(existing => Math.abs(yy - sz(existing)) >= 12)) {
      shownLevels.push(lv);
    }
  }
  shownLevels.sort((a, b) => a - b);

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" data-view="${viewKey}" role="img" aria-label="${viewKey}">`);
  parts.push(`<defs>
    <pattern id="${uid}-earth" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="8" stroke="#b9ab96" stroke-width="1"/>
    </pattern>
    <pattern id="${uid}-conc" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
      <line x1="0" y1="0" x2="0" y2="6" stroke="#4b5563" stroke-width="1"/>
    </pattern>
    <clipPath id="${uid}-clip">
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}"/>
    </clipPath>
  </defs>`);

  // Pozadina crteža
  parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#fbfbfc"/>`);
  parts.push(`<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>`);

  // Horizontalna referentna linija ±0.00
  const yZero = sz(0);
  if (yZero >= padT && yZero <= bottomPlotY) {
    parts.push(`<line x1="${padL}" y1="${yZero.toFixed(1)}" x2="${padL + plotW}" y2="${yZero.toFixed(1)}" stroke="#94a3b8" stroke-width="0.8" stroke-dasharray="4 3"/>`);
  }

  // Glavni sadržaj isečen u okvir crteža
  parts.push(`<g clip-path="url(#${uid}-clip)">`);

  // 1. Šrafura zemlje (blaga ispuna)
  if (groundAreaPath) {
    parts.push(`<path d="${groundAreaPath}" fill="#efe7d8" opacity="0.65"/>`);
    parts.push(`<path d="${groundAreaPath}" fill="url(#${uid}-earth)" opacity="0.45"/>`);
  }

  // 2. Građevinski elementi (temelji, zidovi, stubovi)
  for (const it of items) {
    const rx = sx(it.uMin);
    const rw = Math.max(2, sx(it.uMax) - rx);
    const ry = sz(it.zMax);
    const rh = Math.max(2, sz(it.zMin) - ry);

    if (it.category === 'foundation') {
      const fill = it.isCut ? `url(#${uid}-conc)` : '#cbd5e1';
      const stroke = it.isCut ? '#1e293b' : '#475569';
      const sw = it.isCut ? 1.5 : 1.0;
      const dash = it.isCut ? '' : ' stroke-dasharray="3 2"';
      parts.push(`<rect data-el="${it.id}" data-cat="foundation" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${fill}" fill-opacity="0.85" stroke="${stroke}" stroke-width="${sw}"${dash}/>`);
    } else if (it.category === 'wall') {
      const fill = it.isCut ? '#e2e8f0' : '#f8fafc';
      const stroke = it.isCut ? '#0f172a' : '#334155';
      const sw = it.isCut ? 1.6 : 1.1;
      parts.push(`<rect data-el="${it.id}" data-cat="wall" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
      if (it.openings && it.openings.length) {
        for (const op of it.openings) {
          const ox = sx(op.uMin);
          const ow = Math.max(3, sx(op.uMax) - ox);
          const oy = sz(op.zMax);
          const oh = Math.max(3, sz(op.zMin) - oy);
          if (op.kind === 'door') {
            parts.push(`<rect data-el="${op.id}" data-cat="door" x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${ow.toFixed(1)}" height="${oh.toFixed(1)}" fill="#d6c5ae" stroke="#57412d" stroke-width="1.1"/>`);
            parts.push(`<circle cx="${(ox + ow * 0.78).toFixed(1)}" cy="${(oy + oh * 0.54).toFixed(1)}" r="1.2" fill="#3b2c1d"/>`);
          } else {
            parts.push(`<rect data-el="${op.id}" data-cat="window" x="${ox.toFixed(1)}" y="${oy.toFixed(1)}" width="${ow.toFixed(1)}" height="${oh.toFixed(1)}" fill="#dbeafe" stroke="#1e3a5f" stroke-width="1.1"/>`);
            parts.push(`<line x1="${(ox + ow / 2).toFixed(1)}" y1="${oy.toFixed(1)}" x2="${(ox + ow / 2).toFixed(1)}" y2="${(oy + oh).toFixed(1)}" stroke="#1e3a5f" stroke-width="0.7"/>`);
          }
        }
      }
    } else if (it.category === 'column') {
      const fill = it.isCut ? '#94a3b8' : '#cbd5e1';
      const stroke = '#0f172a';
      parts.push(`<rect data-el="${it.id}" data-cat="column" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="1.2"/>`);
    } else if (it.category === 'floor-slab') {
      const fill = it.isCut ? `url(#${uid}-conc)` : '#cbd5e1';
      const stroke = '#0f172a';
      const sw = it.isCut ? 1.5 : 1.1;
      parts.push(`<rect data-el="${it.id}" data-cat="floor-slab" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${rw.toFixed(1)}" height="${rh.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`);
    }
  }

  // 3. Linija prirodnog terena (isprekidana braon, pokazuje izvorni nagib pre iskopa)
  if (natLinePath) {
    parts.push(`<path data-layer="natural-terrain" d="${natLinePath}" fill="none" stroke="#92400e" stroke-width="1.0" stroke-dasharray="4 3" opacity="0.75"/>`);
  }

  // 4. Linija efektivnog terena / iskopa (puna tamnozelena)
  if (effLinePath) {
    parts.push(`<path data-layer="effective-terrain" d="${effLinePath}" fill="none" stroke="#166534" stroke-width="1.8"/>`);
  }

  parts.push(`</g>`);

  // 5. Visinske kote sa desne strane (tehnički trouglić + broj u metrima)
  for (const lv of shownLevels) {
    const yy = sz(lv);
    if (yy < padT - 2 || yy > bottomPlotY + 2) continue;
    const x0 = padL + plotW + 3;
    parts.push(`<line x1="${padL + plotW}" y1="${yy.toFixed(1)}" x2="${(x0 + 8).toFixed(1)}" y2="${yy.toFixed(1)}" stroke="#475569" stroke-width="0.8"/>`);
    parts.push(`<polygon points="${(x0 + 4).toFixed(1)},${yy.toFixed(1)} ${(x0 + 1).toFixed(1)},${(yy - 4).toFixed(1)} ${(x0 + 7).toFixed(1)},${(yy - 4).toFixed(1)}" fill="${Math.abs(lv) < 0.01 ? '#0f172a' : '#64748b'}"/>`);
    parts.push(`<text x="${(x0 + 10).toFixed(1)}" y="${(yy + 3).toFixed(1)}" font-family="ui-monospace,Consolas,monospace" font-size="9.5" fill="#1e293b">${fmtZ(lv)}</text>`);
  }

  // 6. Metrička skala levo (0 m linija i korak) + oznaka smera dole
  const viewMeta = ELEVATION_VIEWS.find(v => v.key === viewKey) || ELEVATION_VIEWS[0];
  parts.push(`<text x="${padL + 4}" y="12" font-family="system-ui,sans-serif" font-size="10" font-weight="600" fill="#0f172a">${viewMeta.title}${viewKey === 'section' ? ` (Y=${sectionY.toFixed(1)} m)` : ''}</text>`);
  parts.push(`<text x="${padL + plotW - 4}" y="12" text-anchor="end" font-family="ui-monospace,Consolas,monospace" font-size="9" fill="#64748b">${viewMeta.axisLabel}</text>`);

  // Horizontalna razmerna linija na dnu (npr. 5 m)
  const barMeters = spanU >= 40 ? 10 : 5;
  const barPx = barMeters * scaleU;
  const barY = height - 8;
  parts.push(`<line x1="${padL}" y1="${barY}" x2="${(padL + barPx).toFixed(1)}" y2="${barY}" stroke="#334155" stroke-width="1.6"/>`);
  parts.push(`<line x1="${padL}" y1="${barY - 3}" x2="${padL}" y2="${barY + 3}" stroke="#334155" stroke-width="1.2"/>`);
  parts.push(`<line x1="${(padL + barPx).toFixed(1)}" y1="${barY - 3}" x2="${(padL + barPx).toFixed(1)}" y2="${barY + 3}" stroke="#334155" stroke-width="1.2"/>`);
  parts.push(`<text x="${(padL + barPx + 5).toFixed(1)}" y="${barY + 3}" font-family="ui-monospace,Consolas,monospace" font-size="9" fill="#475569">${barMeters} m</text>`);

  parts.push(`</svg>`);
  return parts.join('');
}
