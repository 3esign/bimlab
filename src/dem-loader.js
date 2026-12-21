/**
 * BIMLab v2 — Preuzimanje stvarnog visinskog terena (DEM) po lokaciji (lat, lon)
 * bez API ključa, direktno iz pregledača.
 *
 * Redosled izvora:
 *  1. AWS Elevation Tiles (Terrarium PNG, zoom 14, ~10 m po pikselu na našim širinama)
 *  2. Open-Meteo Elevation API (Copernicus DEM GLO-30, ~30 m) — automatski fallback
 */

export const PRESET_LOCATIONS = [
  { name: 'Novi Pazar (centar / padina)', lat: 43.1367, lon: 20.5122, sizeM: 60 },
  { name: 'Kopaonik (Pančićev vrh)', lat: 43.2689, lon: 20.8226, sizeM: 80 },
  { name: 'Zlatibor (Tornik)', lat: 43.6540, lon: 19.6403, sizeM: 80 },
  { name: 'Beograd (Avala)', lat: 44.6890, lon: 20.5162, sizeM: 80 },
];

export function decodeTerrariumRgb(r, g, b) {
  return (r * 256 + g + b / 256) - 32768;
}

/**
 * Web Mercator: (lat, lon, zoom) -> { tileX, tileY, px, py } (256x256 pločica).
 */
export function latLonToTilePixel(lat, lon, zoom = 14) {
  const n = 2 ** zoom;
  const latRad = (lat * Math.PI) / 180;
  const xFull = ((lon + 180) / 360) * n;
  const yFull = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tileX = Math.floor(xFull);
  const tileY = Math.floor(yFull);
  const px = (xFull - tileX) * 256;
  const py = (yFull - tileY) * 256;
  return { tileX, tileY, px, py, xFull, yFull };
}

/**
 * Lokalni ofset (dxM = Istok, dyM = Sever) u odnosu na (lat0, lon0) -> (lat, lon).
 */
export function offsetMetersToLatLon(lat0, lon0, dxM, dyM) {
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  return {
    lat: lat0 + dyM / metersPerDegLat,
    lon: lon0 + dxM / (metersPerDegLon || 1e-6),
  };
}

function loadImageCrossOrigin(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Neuspelo učitavanje DEM pločice: ${url}`));
    img.src = url;
  });
}

async function fetchFromTerrarium({ lat, lon, sizeM, gridCount = 21, zoom = 14 }) {
  if (typeof document === 'undefined') {
    throw new Error('Terrarium dekodiranje zahteva browser canvas.');
  }
  const half = sizeM / 2;
  const step = sizeM / (gridCount - 1);

  // Sakupi potrebne pločice (obično 1, najviše 4 ako parcela seče granicu pločice)
  const tileCache = new Map();
  const sampleCoords = [];
  for (let r = 0; r < gridCount; r++) {
    const y = -half + r * step; // Y = Sever (+gore)
    for (let c = 0; c < gridCount; c++) {
      const x = -half + c * step; // X = Istok (+desno)
      const pt = offsetMetersToLatLon(lat, lon, x, y);
      const tp = latLonToTilePixel(pt.lat, pt.lon, zoom);
      sampleCoords.push(tp);
      const key = `${tp.tileX}/${tp.tileY}`;
      if (!tileCache.has(key)) tileCache.set(key, { tileX: tp.tileX, tileY: tp.tileY, data: null });
    }
  }

  for (const [key, entry] of tileCache.entries()) {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${entry.tileX}/${entry.tileY}.png`;
    const img = await loadImageCrossOrigin(url);
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    entry.data = ctx.getImageData(0, 0, img.width, img.height);
    tileCache.set(key, entry);
  }

  const absElevations = sampleCoords.map(tp => {
    const entry = tileCache.get(`${tp.tileX}/${tp.tileY}`);
    const { data, width, height } = entry.data;
    const x0 = Math.max(0, Math.min(width - 1, Math.floor(tp.px)));
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(tp.py)));
    const x1 = Math.min(width - 1, x0 + 1);
    const y1 = Math.min(height - 1, y0 + 1);
    const tx = tp.px - x0;
    const ty = tp.py - y0;

    const read = (ix, iy) => {
      const idx = (iy * width + ix) * 4;
      return decodeTerrariumRgb(data[idx], data[idx + 1], data[idx + 2]);
    };
    const z0 = read(x0, y0) * (1 - tx) + read(x1, y0) * tx;
    const z1 = read(x0, y1) * (1 - tx) + read(x1, y1) * tx;
    return z0 * (1 - ty) + z1 * ty;
  });

  const centerZ = absElevations[Math.floor(absElevations.length / 2)];
  const relElevations = absElevations.map(z => Math.round((z - centerZ) * 1000) / 1000);
  const metersPerPx = (156543.03 * Math.cos((lat * Math.PI) / 180)) / (2 ** zoom);

  return {
    width: sizeM,
    depth: sizeM,
    cols: gridCount,
    rows: gridCount,
    elevations: relElevations,
    source: {
      type: 'dem',
      label: `AWS Terrarium DEM (~${Math.round(metersPerPx)} m, okvirni reljef)`,
      resolutionM: Math.round(metersPerPx * 10) / 10,
      lat: Math.round(lat * 100000) / 100000,
      lon: Math.round(lon * 100000) / 100000,
      elevationZeroM: Math.round(centerZ * 100) / 100,
    },
  };
}

async function fetchFromOpenMeteo({ lat, lon, sizeM, gridCount = 9 }) {
  // Open-Meteo prima do 100 tačaka po pozivu -> 9x9 = 81 tačka u jednom brzom zahtevu
  const half = sizeM / 2;
  const step = sizeM / (gridCount - 1);
  const lats = [];
  const lons = [];
  for (let r = 0; r < gridCount; r++) {
    const y = -half + r * step;
    for (let c = 0; c < gridCount; c++) {
      const x = -half + c * step;
      const pt = offsetMetersToLatLon(lat, lon, x, y);
      lats.push(pt.lat.toFixed(6));
      lons.push(pt.lon.toFixed(6));
    }
  }
  const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats.join(',')}&longitude=${lons.join(',')}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Open-Meteo HTTP ${resp.status}`);
  const json = await resp.json();
  const absElevations = json.elevation;
  if (!Array.isArray(absElevations) || absElevations.length !== gridCount * gridCount) {
    throw new Error('Open-Meteo nije vratio punu mrežu visina.');
  }
  const centerZ = absElevations[Math.floor(absElevations.length / 2)];
  const relElevations = absElevations.map(z => Math.round((z - centerZ) * 1000) / 1000);

  return {
    width: sizeM,
    depth: sizeM,
    cols: gridCount,
    rows: gridCount,
    elevations: relElevations,
    source: {
      type: 'dem',
      label: 'Open-Meteo Copernicus DEM (~30 m, okvirni reljef)',
      resolutionM: 30,
      lat: Math.round(lat * 100000) / 100000,
      lon: Math.round(lon * 100000) / 100000,
      elevationZeroM: Math.round(centerZ * 100) / 100,
    },
  };
}

/**
 * Glavna funkcija: preuzima DEM teren za (lat, lon) i obuhvat sizeM (u metrima).
 */
export async function fetchTerrainDem({ lat, lon, sizeM = 60, gridCount = 21 }) {
  const numLat = Number(lat);
  const numLon = Number(lon);
  const numSize = Math.max(20, Math.min(400, Number(sizeM) || 60));
  if (!Number.isFinite(numLat) || !Number.isFinite(numLon) || Math.abs(numLat) > 85 || Math.abs(numLon) > 180) {
    throw new Error('Unesi ispravne koordinate: širina (-85..85) i dužina (-180..180).');
  }
  try {
    return await fetchFromTerrarium({ lat: numLat, lon: numLon, sizeM: numSize, gridCount });
  } catch (errTerrarium) {
    try {
      return await fetchFromOpenMeteo({ lat: numLat, lon: numLon, sizeM: numSize, gridCount: 9 });
    } catch (errMeteo) {
      throw new Error(`Preuzimanje terena nije uspelo (offline ili mreža blokirana). Detalji: ${errTerrarium.message} | ${errMeteo.message}`);
    }
  }
}
