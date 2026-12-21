import { BimModel } from '../src/model.js';
import { ELEVATION_VIEWS, renderElevationSvg } from '../src/elevations.js';
import { PRESET_LOCATIONS, fetchTerrainDem } from '../src/dem-loader.js';
import { Viewport3D } from './viewport3d.js';

const model = new BimModel();
model.loadStarterHouse();

// Podrazumevani parametri za svaki alat
const toolState = {
  active: 'select',
  selectedId: null,
  params: {
    'terrain-draw': { width: 26, depth: 22, slopeX: 4, slopeY: 2, pointZ: 1.5, radius: 5 },
    'terrain-dem': { lat: PRESET_LOCATIONS[0].lat, lon: PRESET_LOCATIONS[0].lon, sizeM: 60, status: '', statusKind: '' },
    excavation: { bottomZ: -0.8 },
    strip: { width: 0.6, height: 0.8, bottomZ: -0.8, autoZ: true, chain: true, stepped: true, maxStepRise: 0.4 },
    slab: { thickness: 0.3, bottomZ: -0.3, autoZ: true },
    pad: { width: 1.2, length: 1.2, height: 0.6, bottomZ: -0.6, autoZ: true },
    wall: { thickness: 0.25, height: 2.8, snapToFoundation: true, chain: true },
    column: { width: 0.3, depth: 0.3, height: 2.8, snapToFoundation: true },
    'floor-slab': { thickness: 0.2, baseZ: 2.8, autoZ: true },
    door: { width: 0.9, height: 2.1 },
    window: { width: 1.2, height: 1.2, sillHeight: 0.9 },
  },
};

// DOM reference
const viewportHost = document.getElementById('viewport-3d');
const toolPanel = document.getElementById('tool-panel');
const liveBadge = document.getElementById('live-badge');
const statusCoords = document.getElementById('status-coords');
const statusHint = document.getElementById('status-hint');
const statusQty = document.getElementById('status-qty');
const terrainSourceBadge = document.getElementById('terrain-source-badge');
const elevationsList = document.getElementById('elevations-list');
const secYSlider = document.getElementById('sec-y-slider');
const secYVal = document.getElementById('sec-y-val');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const svgModal = document.getElementById('svg-modal');
const modalTitle = document.getElementById('modal-title');
const modalSvgHost = document.getElementById('modal-svg-host');
const fileCsvInput = document.getElementById('file-csv-input');
const fileJsonInput = document.getElementById('file-json-input');

let activeModalView = null;

// Pokretanje 3D prozora
const viewport = new Viewport3D(viewportHost, model, {
  onHoverCoords: (pt) => {
    statusCoords.textContent = `X: ${pt.x.toFixed(2)}  Y: ${pt.y.toFixed(2)}  Z: ${pt.z.toFixed(2)} m`;
  },
  onLiveBadge: (info) => {
    if (!info) {
      liveBadge.classList.add('hidden');
      return;
    }
    const rect = viewportHost.getBoundingClientRect();
    liveBadge.style.left = `${info.x - rect.left}px`;
    liveBadge.style.top = `${info.y - rect.top}px`;
    liveBadge.textContent = info.text;
    liveBadge.classList.remove('hidden');
  },
  onSelectElement: (id) => {
    toolState.selectedId = id;
    if (toolState.active === 'select') renderToolPanel();
  },
  onError: (msg) => {
    statusHint.textContent = `Napomena: ${msg}`;
  },
});

// Izloži za brzu inspekciju / testove u pregledaču
window.__BIMLAB__ = { model, viewport, setTool };

const TOOL_HINTS = {
  select: 'Klikni na element za izbor (Delete briše). Povuci mišem za rotaciju 3D prikaza, točkić za zum.',
  'terrain-draw': 'Klikni po terenu da podigneš/spustiš visinsku tačku, ili zadaj novu parcelu / uvezi CSV levo.',
  'terrain-dem': 'Izaberi lokaciju ili unesi koordinate (lat, lon) pa klikni „Preuzmi stvarni teren“.',
  excavation: 'Klikni 2 suprotna ugla na terenu da usečeš pravougaonu jamu iskopa.',
  strip: 'Klikni početak i kraj temeljne trake u 3D (drži Shift za 90°, Esc prekida lanac).',
  slab: 'Klikni 2 suprotna ugla temeljne ploče u 3D.',
  pad: 'Klikni na teren ili iskop da postaviš temelj samac (stopu).',
  wall: 'Klikni početak i kraj zida — ako ide preko temelja, automatski seda na njegov vrh!',
  column: 'Klikni na temelj samac ili ploču — stub automatski hvata centar samca i seda na njega!',
  'floor-slab': 'Klikni 2 suprotna ugla međuspratne ploče — automatski seda na vrh zidova!',
  door: 'Klikni na nacrtani zid da izrežeš i postaviš vrata u 3D i na izgledima.',
  window: 'Klikni na nacrtani zid da izrežeš i postaviš prozor u 3D i na izgledima.',
};

function setTool(tool) {
  toolState.active = tool;
  document.querySelectorAll('.tool-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });
  viewport.setTool(tool, toolState.params[tool] || {});
  statusHint.textContent = TOOL_HINTS[tool] || '';
  renderToolPanel();
}

function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =========================================================================
// DESNI PANEL SA IZGLEDIMA (Sever, Jug, Istok, Zapad + Presek A-A)
// =========================================================================

function renderElevations() {
  elevationsList.innerHTML = '';
  for (const v of ELEVATION_VIEWS) {
    const card = document.createElement('div');
    card.className = 'elv-card';
    const svgStr = renderElevationSvg(model, v.key, { width: 350, height: 155 });
    card.innerHTML = `
      <div class="elv-card-bar">
        <strong>${v.title}</strong>
        <div>
          ${v.key !== 'section' ? `<button class="elv-mini-btn" data-cam-view="${v.key}" title="Okreni 3D kameru na ovu stranu">3D ↻</button>` : ''}
          <button class="elv-mini-btn" data-zoom-view="${v.key}" title="Uvećaj tehnički crtež">Uvećaj</button>
        </div>
      </div>
      <div class="elv-svg-wrap" data-click-view="${v.key}">${svgStr}</div>
    `;
    elevationsList.appendChild(card);
  }

  elevationsList.querySelectorAll('[data-cam-view]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      viewport.setCameraPreset(btn.dataset.camView);
    });
  });

  elevationsList.querySelectorAll('[data-zoom-view]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openSvgModal(btn.dataset.zoomView);
    });
  });

  elevationsList.querySelectorAll('[data-click-view]').forEach(wrap => {
    wrap.addEventListener('click', () => {
      const k = wrap.dataset.clickView;
      if (k === 'section') openSvgModal('section');
      else viewport.setCameraPreset(k);
    });
  });

  if (activeModalView && !svgModal.classList.contains('hidden')) {
    modalSvgHost.innerHTML = renderElevationSvg(model, activeModalView, { width: 880, height: 470 });
  }
}

function openSvgModal(viewKey) {
  activeModalView = viewKey;
  const meta = ELEVATION_VIEWS.find(v => v.key === viewKey);
  modalTitle.textContent = meta ? meta.title : viewKey;
  modalSvgHost.innerHTML = renderElevationSvg(model, viewKey, { width: 880, height: 470 });
  svgModal.classList.remove('hidden');
}

// =========================================================================
// KARTICA PARAMETARA AKTIVNOG ALATA (GORE LEVO U 3D PROZORU)
// =========================================================================

function renderToolPanel() {
  const t = toolState.active;
  const p = toolState.params[t] || {};

  if (t === 'select') {
    const el = toolState.selectedId ? model.getElementById(toolState.selectedId) : null;
    if (!el) {
      toolPanel.innerHTML = `
        <h3>Izbor i pregled</h3>
        <p class="tp-desc">Klikni na temelj, zid ili stub u 3D prozoru za detalje i brisanje, ili izaberi alat iz gornje trake.</p>
        <div class="tp-row">
          <button id="tp-load-json" class="act-btn">Učitaj JSON…</button>
        </div>
      `;
      document.getElementById('tp-load-json')?.addEventListener('click', () => fileJsonInput.click());
      return;
    }
    const infoLines = [];
    if (el.kind === 'strip') infoLines.push(`Temeljna traka${el.stepped ? ` (stepenasta · ${el.steps.length} koraka)` : ''} · š=${el.width} m, v=${el.height} m`, `Kota: ${el.bottomZ.toFixed(2)} → ${el.topZ.toFixed(2)} m`);
    if (el.kind === 'slab') infoLines.push(`Temeljna ploča · d=${el.thickness} m`, `Kota: ${el.bottomZ.toFixed(2)} → ${el.topZ.toFixed(2)} m`);
    if (el.kind === 'pad') infoLines.push(`Temelj samac · ${el.width}×${el.length}×${el.height} m`, `Kota: ${el.bottomZ.toFixed(2)} → ${el.topZ.toFixed(2)} m`);
    if (el.kind === 'wall') infoLines.push(`Osnovni zid · d=${el.thickness} m, v=${el.height} m`, `Kota: ${el.baseZ.toFixed(2)} → ${el.topZ.toFixed(2)} m`, el.hostFoundationId ? `Oslonjen na: ${el.hostFoundationId}` : 'Oslonjen na tlo');
    if (el.kind === 'column') infoLines.push(`Osnovni stub · ${el.width}×${el.depth} m, v=${el.height} m`, `Kota: ${el.baseZ.toFixed(2)} → ${el.topZ.toFixed(2)} m`, el.hostFoundationId ? `Oslonjen na: ${el.hostFoundationId}` : 'Oslonjen na tlo');
    if (el.kind === 'floor-slab') infoLines.push(`Međuspratna ploča · d=${el.thickness} m`, `Kota: ${el.baseZ.toFixed(2)} → ${el.topZ.toFixed(2)} m`);
    if (el.kind === 'door') infoLines.push(`Vrata · ${el.width}×${el.height} m`, `Zid: ${el.wallId} · položaj ${el.offset.toFixed(2)} m`);
    if (el.kind === 'window') infoLines.push(`Prozor · ${el.width}×${el.height} m (parapet ${el.sillHeight} m)`, `Zid: ${el.wallId} · položaj ${el.offset.toFixed(2)} m`);

    const isTerrainPt = !el.kind && Number.isFinite(el.z);
    if (isTerrainPt) {
      toolPanel.innerHTML = `
        <h3>Čvor parcele: ${el.id}</h3>
        <p class="tp-desc">Prevuci narandžasti čvor mišem po terenu (X/Y) ili drži Shift + povuci gore/dole za visinu Z.</p>
        <div class="tp-grid">
          <div class="tp-field"><label>X (m)</label><input id="tp-cpx" type="number" step="0.5" value="${el.x}"></div>
          <div class="tp-field"><label>Y (m)</label><input id="tp-cpy" type="number" step="0.5" value="${el.y}"></div>
          <div class="tp-field"><label>Visina Z (m)</label><input id="tp-cpz" type="number" step="0.2" value="${el.z}"></div>
          <div class="tp-field"><label>Radijus (m)</label><input id="tp-cpr" type="number" step="0.5" min="1" value="${el.radius || 5}"></div>
        </div>
        <div class="tp-row">
          <button id="tp-del-el" class="act-btn danger">Obriši čvor</button>
        </div>
      `;
      const updateCp = () => {
        model.moveTerrainPoint(el.id, {
          x: Number(document.getElementById('tp-cpx').value),
          y: Number(document.getElementById('tp-cpy').value),
          z: Number(document.getElementById('tp-cpz').value),
          radius: Number(document.getElementById('tp-cpr').value),
        });
      };
      ['tp-cpx', 'tp-cpy', 'tp-cpz', 'tp-cpr'].forEach(id => document.getElementById(id).addEventListener('change', updateCp));
      document.getElementById('tp-del-el')?.addEventListener('click', () => {
        model.deleteElement(el.id);
        toolState.selectedId = null;
        viewport.setSelectedId(null);
        renderToolPanel();
      });
      return;
    }

    toolPanel.innerHTML = `
      <h3>Element: ${el.id}</h3>
      <p class="tp-desc">${infoLines.join('<br>')}</p>
      <div class="tp-row">
        <button id="tp-del-el" class="act-btn danger">Obriši element</button>
      </div>
    `;
    document.getElementById('tp-del-el')?.addEventListener('click', () => {
      model.deleteElement(el.id);
      toolState.selectedId = null;
      viewport.setSelectedId(null);
      renderToolPanel();
    });
    return;
  }

  if (t === 'terrain-draw') {
    toolPanel.innerHTML = `
      <h3>Nacrtaj ili uvezi teren</h3>
      <p class="tp-desc">Zadaj novu parcelu sa nagibom, klikći po terenu za visinske tačke ili uvezi CSV/XYZ.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Širina X (m)</label><input id="tp-w" type="number" step="1" min="8" max="200" value="${p.width}"></div>
        <div class="tp-field"><label>Dužina Y (m)</label><input id="tp-d" type="number" step="1" min="8" max="200" value="${p.depth}"></div>
        <div class="tp-field"><label>Pad X (%)</label><input id="tp-sx" type="number" step="1" min="-30" max="30" value="${p.slopeX}"></div>
        <div class="tp-field"><label>Pad Y (%)</label><input id="tp-sy" type="number" step="1" min="-30" max="30" value="${p.slopeY}"></div>
      </div>
      <div class="tp-row">
        <button id="tp-make-terrain" class="act-btn primary">Napravi parcelu</button>
        <button id="tp-csv" class="act-btn">Uvezi CSV/XYZ…</button>
      </div>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:8px 0;">
      <div class="tp-grid">
        <div class="tp-field"><label>Klik tačka Z (m)</label><input id="tp-pz" type="number" step="0.25" value="${p.pointZ}"></div>
        <div class="tp-field"><label>Radijus (m)</label><input id="tp-pr" type="number" step="0.5" min="1" max="30" value="${p.radius}"></div>
      </div>
    `;
    const syncPt = () => {
      p.pointZ = Number(document.getElementById('tp-pz').value) || 0;
      p.radius = Number(document.getElementById('tp-pr').value) || 5;
      viewport.updateToolParams(p);
    };
    document.getElementById('tp-pz').addEventListener('input', syncPt);
    document.getElementById('tp-pr').addEventListener('input', syncPt);
    document.getElementById('tp-make-terrain').addEventListener('click', () => {
      p.width = Math.max(8, Number(document.getElementById('tp-w').value) || 24);
      p.depth = Math.max(8, Number(document.getElementById('tp-d').value) || 20);
      p.slopeX = Number(document.getElementById('tp-sx').value) || 0;
      p.slopeY = Number(document.getElementById('tp-sy').value) || 0;
      model.createTerrainGrid({
        width: p.width,
        depth: p.depth,
        step: Math.max(1, Math.round(Math.max(p.width, p.depth) / 26)),
        slopeX: p.slopeX / 100,
        slopeY: p.slopeY / 100,
        baseZ: 0,
        source: { type: 'slope', label: `Parcela ${p.width}×${p.depth} m (pad ${p.slopeX}%/${p.slopeY}%)`, resolutionM: 1 },
      });
      viewport.setCameraPreset('fit');
    });
    document.getElementById('tp-csv').addEventListener('click', () => fileCsvInput.click());
    return;
  }

  if (t === 'terrain-dem') {
    const opts = PRESET_LOCATIONS.map((loc, i) => `<option value="${i}">${loc.name}</option>`).join('');
    toolPanel.innerHTML = `
      <h3>Preuzmi stvarni teren (DEM)</h3>
      <p class="tp-desc">Povlači javni visinski reljef bez API ključa (AWS Terrarium / Open-Meteo Copernicus DEM).</p>
      <div class="tp-grid">
        <div class="tp-field full"><label>Brza lokacija</label><select id="tp-preset"><option value="">— Izaberi ili unesi koordinate —</option>${opts}</select></div>
        <div class="tp-field"><label>Širina (lat)</label><input id="tp-lat" type="number" step="0.0001" value="${p.lat}"></div>
        <div class="tp-field"><label>Dužina (lon)</label><input id="tp-lon" type="number" step="0.0001" value="${p.lon}"></div>
        <div class="tp-field full"><label>Obuhvat parcele (m)</label><input id="tp-size" type="number" step="10" min="20" max="300" value="${p.sizeM}"></div>
      </div>
      <div class="tp-row">
        <button id="tp-fetch-dem" class="act-btn primary">Preuzmi stvarni teren</button>
      </div>
      ${p.status ? `<div class="tp-msg ${p.statusKind}">${p.status}</div>` : ''}
    `;
    document.getElementById('tp-preset').addEventListener('change', (e) => {
      if (e.target.value === '') return;
      const loc = PRESET_LOCATIONS[Number(e.target.value)];
      p.lat = loc.lat;
      p.lon = loc.lon;
      p.sizeM = loc.sizeM;
      renderToolPanel();
    });
    document.getElementById('tp-fetch-dem').addEventListener('click', async () => {
      p.lat = Number(document.getElementById('tp-lat').value);
      p.lon = Number(document.getElementById('tp-lon').value);
      p.sizeM = Number(document.getElementById('tp-size').value) || 60;
      p.status = 'Preuzimam visinski reljef…';
      p.statusKind = '';
      renderToolPanel();
      try {
        const dem = await fetchTerrainDem({ lat: p.lat, lon: p.lon, sizeM: p.sizeM, gridCount: 25 });
        model.applyDemGrid(dem);
        p.status = `Učitan: ${dem.source.label} · centar ${dem.source.elevationZeroM} m n.v.`;
        p.statusKind = 'ok';
        viewport.setCameraPreset('fit');
      } catch (err) {
        p.status = err.message;
        p.statusKind = 'err';
      }
      renderToolPanel();
    });
    return;
  }

  if (t === 'excavation') {
    toolPanel.innerHTML = `
      <h3>Iskop / Građevinski plato</h3>
      <p class="tp-desc">Klikni 2 suprotna ugla na terenu da usečeš ravan plato za temelje.</p>
      <div class="tp-grid">
        <div class="tp-field full"><label>Kota dna iskopa (m)</label><input id="tp-bz" type="number" step="0.1" value="${p.bottomZ}"></div>
      </div>
    `;
    document.getElementById('tp-bz').addEventListener('input', (e) => {
      p.bottomZ = Number(e.target.value);
      viewport.updateToolParams(p);
    });
    return;
  }

  if (t === 'strip') {
    toolPanel.innerHTML = `
      <h3>Temeljna traka</h3>
      <p class="tp-desc">2 klika u 3D (drži Shift za 90°, Esc za prekid lanca).</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Širina (m)</label><input id="tp-w" type="number" step="0.05" value="${p.width}"></div>
        <div class="tp-field"><label>Visina (m)</label><input id="tp-h" type="number" step="0.05" value="${p.height}"></div>
        <div class="tp-field"><label>Ručna kota dna (m)</label><input id="tp-bz" type="number" step="0.1" value="${p.bottomZ}" ${p.autoZ ? 'disabled' : ''}></div>
        <div class="tp-field"><label>Maks. skok (m)</label><input id="tp-sr" type="number" step="0.1" min="0.2" max="1.2" value="${p.maxStepRise}" ${p.stepped ? '' : 'disabled'}></div>
      </div>
      <label class="tp-check"><input id="tp-autoz" type="checkbox" ${p.autoZ ? 'checked' : ''}> Automatski prati kotu tla / iskopa</label>
      <label class="tp-check"><input id="tp-stepped" type="checkbox" ${p.stepped ? 'checked' : ''}> Stepenuj temelj na kosom terenu</label>
      <label class="tp-check"><input id="tp-chain" type="checkbox" ${p.chain ? 'checked' : ''}> Lančano crtanje</label>
    `;
    const sync = () => {
      p.width = Number(document.getElementById('tp-w').value) || 0.6;
      p.height = Number(document.getElementById('tp-h').value) || 0.8;
      p.bottomZ = Number(document.getElementById('tp-bz').value);
      p.autoZ = document.getElementById('tp-autoz').checked;
      p.stepped = document.getElementById('tp-stepped').checked;
      p.maxStepRise = Number(document.getElementById('tp-sr').value) || 0.4;
      p.chain = document.getElementById('tp-chain').checked;
      document.getElementById('tp-bz').disabled = p.autoZ;
      document.getElementById('tp-sr').disabled = !p.stepped;
      viewport.updateToolParams(p);
    };
    ['tp-w', 'tp-h', 'tp-bz', 'tp-sr', 'tp-autoz', 'tp-stepped', 'tp-chain'].forEach(id => document.getElementById(id).addEventListener('input', sync));
    return;
  }

  if (t === 'slab') {
    toolPanel.innerHTML = `
      <h3>Temeljna ploča</h3>
      <p class="tp-desc">Klikni 2 suprotna ugla ploče u 3D.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Debljina (m)</label><input id="tp-th" type="number" step="0.05" value="${p.thickness}"></div>
        <div class="tp-field"><label>Ručna kota dna (m)</label><input id="tp-bz" type="number" step="0.1" value="${p.bottomZ}" ${p.autoZ ? 'disabled' : ''}></div>
      </div>
      <label class="tp-check"><input id="tp-autoz" type="checkbox" ${p.autoZ ? 'checked' : ''}> Automatski prati kotu tla / iskopa</label>
    `;
    const sync = () => {
      p.thickness = Number(document.getElementById('tp-th').value) || 0.3;
      p.bottomZ = Number(document.getElementById('tp-bz').value);
      p.autoZ = document.getElementById('tp-autoz').checked;
      document.getElementById('tp-bz').disabled = p.autoZ;
      viewport.updateToolParams(p);
    };
    ['tp-th', 'tp-bz', 'tp-autoz'].forEach(id => document.getElementById(id).addEventListener('input', sync));
    return;
  }

  if (t === 'pad') {
    toolPanel.innerHTML = `
      <h3>Temelj samac (stopa)</h3>
      <p class="tp-desc">Jedan klik na teren ili iskop — spreman da na njega sedne stub.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Širina X (m)</label><input id="tp-w" type="number" step="0.1" value="${p.width}"></div>
        <div class="tp-field"><label>Dužina Y (m)</label><input id="tp-l" type="number" step="0.1" value="${p.length}"></div>
        <div class="tp-field"><label>Visina (m)</label><input id="tp-h" type="number" step="0.05" value="${p.height}"></div>
        <div class="tp-field"><label>Kota dna (m)</label><input id="tp-bz" type="number" step="0.1" value="${p.bottomZ}" ${p.autoZ ? 'disabled' : ''}></div>
      </div>
      <label class="tp-check"><input id="tp-autoz" type="checkbox" ${p.autoZ ? 'checked' : ''}> Automatski prati kotu tla / iskopa</label>
    `;
    const sync = () => {
      p.width = Number(document.getElementById('tp-w').value) || 1.2;
      p.length = Number(document.getElementById('tp-l').value) || 1.2;
      p.height = Number(document.getElementById('tp-h').value) || 0.6;
      p.bottomZ = Number(document.getElementById('tp-bz').value);
      p.autoZ = document.getElementById('tp-autoz').checked;
      document.getElementById('tp-bz').disabled = p.autoZ;
      viewport.updateToolParams(p);
    };
    ['tp-w', 'tp-l', 'tp-h', 'tp-bz', 'tp-autoz'].forEach(id => document.getElementById(id).addEventListener('input', sync));
    return;
  }

  if (t === 'wall') {
    toolPanel.innerHTML = `
      <h3>Osnovni zid</h3>
      <p class="tp-desc">Crtaj preko temeljne trake ili ploče — zid automatski seda na vrh temelja.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Debljina (m)</label><input id="tp-th" type="number" step="0.05" value="${p.thickness}"></div>
        <div class="tp-field"><label>Visina (m)</label><input id="tp-h" type="number" step="0.1" value="${p.height}"></div>
      </div>
      <label class="tp-check"><input id="tp-snap" type="checkbox" ${p.snapToFoundation ? 'checked' : ''}> Automatski osloni na temelj</label>
      <label class="tp-check"><input id="tp-chain" type="checkbox" ${p.chain ? 'checked' : ''}> Lančano crtanje</label>
    `;
    const sync = () => {
      p.thickness = Number(document.getElementById('tp-th').value) || 0.25;
      p.height = Number(document.getElementById('tp-h').value) || 2.8;
      p.snapToFoundation = document.getElementById('tp-snap').checked;
      p.chain = document.getElementById('tp-chain').checked;
      viewport.updateToolParams(p);
    };
    ['tp-th', 'tp-h', 'tp-snap', 'tp-chain'].forEach(id => document.getElementById(id).addEventListener('input', sync));
    return;
  }

  if (t === 'column') {
    toolPanel.innerHTML = `
      <h3>Osnovni stub</h3>
      <p class="tp-desc">Klikni na temelj samac (ili ploču) — stub hvata centar i seda direktno na temelj.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Širina X (m)</label><input id="tp-w" type="number" step="0.05" value="${p.width}"></div>
        <div class="tp-field"><label>Dubina Y (m)</label><input id="tp-d" type="number" step="0.05" value="${p.depth}"></div>
        <div class="tp-field full"><label>Visina (m)</label><input id="tp-h" type="number" step="0.1" value="${p.height}"></div>
      </div>
      <label class="tp-check"><input id="tp-snap" type="checkbox" ${p.snapToFoundation ? 'checked' : ''}> Automatski centriraj i osloni na samac</label>
    `;
    const sync = () => {
      p.width = Number(document.getElementById('tp-w').value) || 0.3;
      p.depth = Number(document.getElementById('tp-d').value) || 0.3;
      p.height = Number(document.getElementById('tp-h').value) || 2.8;
      p.snapToFoundation = document.getElementById('tp-snap').checked;
      viewport.updateToolParams(p);
    };
    ['tp-w', 'tp-d', 'tp-h', 'tp-snap'].forEach(id => document.getElementById(id).addEventListener('input', sync));
    return;
  }

  if (t === 'floor-slab') {
    toolPanel.innerHTML = `
      <h3>Međuspratna ploča</h3>
      <p class="tp-desc">Klikni 2 suprotna ugla ploče u 3D — automatski seda na vrh zidova i stubova.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Debljina (m)</label><input id="tp-th" type="number" step="0.02" value="${p.thickness}"></div>
        <div class="tp-field"><label>Ručna donja kota (m)</label><input id="tp-bz" type="number" step="0.1" value="${p.baseZ}" ${p.autoZ ? 'disabled' : ''}></div>
      </div>
      <label class="tp-check"><input id="tp-autoz" type="checkbox" ${p.autoZ ? 'checked' : ''}> Automatski osloni na vrh zidova</label>
    `;
    const sync = () => {
      p.thickness = Number(document.getElementById('tp-th').value) || 0.2;
      p.baseZ = Number(document.getElementById('tp-bz').value) || 2.8;
      p.autoZ = document.getElementById('tp-autoz').checked;
      document.getElementById('tp-bz').disabled = p.autoZ;
      viewport.updateToolParams(p);
    };
    ['tp-th', 'tp-bz', 'tp-autoz'].forEach(id => document.getElementById(id).addEventListener('input', sync));
    return;
  }

  if (t === 'door') {
    toolPanel.innerHTML = `
      <h3>Vrata na zidu</h3>
      <p class="tp-desc">Klikni direktno na nacrtani zid u 3D — otvor se odmah izrezuje i vidi na izgledima.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Širina (m)</label><input id="tp-w" type="number" step="0.05" min="0.6" value="${p.width}"></div>
        <div class="tp-field"><label>Visina (m)</label><input id="tp-h" type="number" step="0.05" min="1.8" value="${p.height}"></div>
      </div>
    `;
    const sync = () => {
      p.width = Number(document.getElementById('tp-w').value) || 0.9;
      p.height = Number(document.getElementById('tp-h').value) || 2.1;
      viewport.updateToolParams(p);
    };
    ['tp-w', 'tp-h'].forEach(id => document.getElementById(id).addEventListener('input', sync));
    return;
  }

  if (t === 'window') {
    toolPanel.innerHTML = `
      <h3>Prozor na zidu</h3>
      <p class="tp-desc">Klikni na nacrtani zid u 3D da postaviš prozor sa staklom i parapetom.</p>
      <div class="tp-grid">
        <div class="tp-field"><label>Širina (m)</label><input id="tp-w" type="number" step="0.05" min="0.4" value="${p.width}"></div>
        <div class="tp-field"><label>Visina (m)</label><input id="tp-h" type="number" step="0.05" min="0.4" value="${p.height}"></div>
        <div class="tp-field full"><label>Parapet od dna zida (m)</label><input id="tp-sill" type="number" step="0.05" min="0" value="${p.sillHeight}"></div>
      </div>
    `;
    const sync = () => {
      p.width = Number(document.getElementById('tp-w').value) || 1.2;
      p.height = Number(document.getElementById('tp-h').value) || 1.2;
      p.sillHeight = Number(document.getElementById('tp-sill').value) || 0;
      viewport.updateToolParams(p);
    };
    ['tp-w', 'tp-h', 'tp-sill'].forEach(id => document.getElementById(id).addEventListener('input', sync));
  }
}

// =========================================================================
// REAKCIJA NA PROMENE MODELA
// =========================================================================

function syncUiFromModel(reason) {
  if (reason === 'terrain' || reason === 'excavation' || reason === 'load' || reason === 'undo' || reason === 'redo' || reason === 'delete') {
    viewport.rebuildTerrain();
    viewport.rebuildControlPoints();
    viewport.rebuildSectionLine();
  }
  viewport.rebuildElements();
  viewport.rebuildDimensions();

  // Ažuriraj klizač preseka prema veličini terena
  if (model.terrain) {
    const halfD = Math.floor(model.terrain.depth / 2);
    secYSlider.min = String(-halfD);
    secYSlider.max = String(halfD);
    terrainSourceBadge.textContent = model.terrain.source?.label || 'Teren';
  }
  secYSlider.value = String(model.meta.sectionY || 0);
  secYVal.textContent = Number(model.meta.sectionY || 0).toFixed(1);

  const q = model.computeQuantities();
  const betonM3 = q.foundationTotalM3 + q.columnM3 + q.floorSlabM3;
  statusQty.textContent = `Iskop: ${q.cutM3.toFixed(1)} m³ · Beton: ${betonM3.toFixed(1)} m³ · Zid neto: ${q.wallAreaM2.toFixed(1)} m² · Otvori: ${q.counts.doors}V/${q.counts.windows}P`;

  btnUndo.disabled = !model.canUndo();
  btnRedo.disabled = !model.canRedo();

  renderElevations();
}

model.onChange((reason) => syncUiFromModel(reason));

// =========================================================================
// DUGMAD, PREČICE I UVOZ/IZVOZ
// =========================================================================

document.querySelectorAll('.tool-btn').forEach(btn => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

document.querySelectorAll('.cam-btn[data-cam]').forEach(btn => {
  btn.addEventListener('click', () => viewport.setCameraPreset(btn.dataset.cam));
});

const btnToggleDims = document.getElementById('btn-toggle-dims');
btnToggleDims?.addEventListener('click', () => {
  const next = !viewport.showDimensions;
  viewport.setShowDimensions(next);
  btnToggleDims.classList.toggle('active', next);
});

secYSlider.addEventListener('input', () => {
  model.meta.sectionY = Number(secYSlider.value) || 0;
  secYVal.textContent = model.meta.sectionY.toFixed(1);
  viewport.rebuildSectionLine();
  renderElevations();
});

btnUndo.addEventListener('click', () => model.undo());
btnRedo.addEventListener('click', () => model.redo());

document.getElementById('btn-starter').addEventListener('click', () => {
  model.loadStarterHouse();
  viewport.setCameraPreset('iso');
});

document.getElementById('btn-clear').addEventListener('click', () => {
  model.fromJSON({
    ...model.toJSON(),
    excavations: [],
    foundations: [],
    walls: [],
    columns: [],
    floorSlabs: [],
    openings: [],
  });
  model.createTerrainGrid({
    width: 24, depth: 20, step: 1, slopeX: 0.03, slopeY: 0.01, baseZ: 0,
    source: { type: 'slope', label: 'Čista parcela 24×20 m (blagi pad)', resolutionM: 1 },
  });
  viewport.setCameraPreset('iso');
});

document.getElementById('btn-save-json').addEventListener('click', () => {
  downloadText('bimlab-projekat.json', JSON.stringify(model.toJSON(), null, 2), 'application/json');
});

document.getElementById('btn-export-ifc').addEventListener('click', () => {
  downloadText('bimlab-projekat.ifc', model.exportIFC43(), 'text/plain;charset=utf-8');
});

document.getElementById('btn-close-modal').addEventListener('click', () => {
  svgModal.classList.add('hidden');
  activeModalView = null;
});
svgModal.addEventListener('click', (e) => {
  if (e.target === svgModal) {
    svgModal.classList.add('hidden');
    activeModalView = null;
  }
});
document.getElementById('btn-download-svg').addEventListener('click', () => {
  if (!activeModalView) return;
  const svg = renderElevationSvg(model, activeModalView, { width: 1200, height: 640 });
  downloadText(`bimlab-${activeModalView}.svg`, svg, 'image/svg+xml;charset=utf-8');
});

fileCsvInput.addEventListener('change', async () => {
  const file = fileCsvInput.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    model.importCsvXyz(text);
    viewport.setCameraPreset('fit');
    statusHint.textContent = `Uvezen CSV teren iz ${file.name}.`;
  } catch (err) {
    statusHint.textContent = `Greška CSV: ${err.message}`;
  }
  fileCsvInput.value = '';
});

fileJsonInput.addEventListener('change', async () => {
  const file = fileJsonInput.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    model.fromJSON(data);
    viewport.setCameraPreset('fit');
    statusHint.textContent = `Učitan projekat iz ${file.name}.`;
  } catch (err) {
    statusHint.textContent = `Greška JSON: ${err.message}`;
  }
  fileJsonInput.value = '';
});

// Prečice na tastaturi
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    model.undo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    model.redo();
    return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && toolState.selectedId) {
    model.deleteElement(toolState.selectedId);
    toolState.selectedId = null;
    viewport.setSelectedId(null);
    renderToolPanel();
    return;
  }
  const map = {
    '1': 'select',
    '2': 'terrain-draw',
    '3': 'terrain-dem',
    '4': 'excavation',
    '5': 'strip',
    '6': 'slab',
    '7': 'pad',
    '8': 'wall',
    '9': 'column',
    '0': 'floor-slab',
    'd': 'door',
    'w': 'window',
  };
  const k = e.key.toLowerCase();
  if (map[k]) setTool(map[k]);
});

// Inicijalno osvežavanje
syncUiFromModel('init');
setTool('select');
