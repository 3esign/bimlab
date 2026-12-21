/**
 * BIMLab v2 — WebGL2 3D prozor (three.js 0.186.1, lokalno, offline).
 *
 * Koordinatno mapiranje:
 *   BIM (x = Istok, y = Sever, z = Visina)  -->  Three.js (x = x, y = z, z = -y)
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

export function bimToThree(x, y, z) {
  return new THREE.Vector3(x, z, -y);
}

export function threeToBim(v) {
  return { x: v.x, y: -v.z, z: v.y };
}

function disposeGroup(group) {
  while (group.children.length) {
    const obj = group.children.pop();
    obj.traverse?.((child) => {
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
        else child.material.dispose();
      }
    });
  }
}

export class Viewport3D {
  constructor(container, model, callbacks = {}) {
    this.container = container;
    this.model = model;
    this.callbacks = callbacks;

    this.selectedId = null;
    this.activeTool = 'select';
    this.toolParams = {};
    this.drawStart = null; // { x, y, z } za 2-tačke alate (traka, ploča, iskop, zid, spratna ploča)
    this.pointerDownPos = null;
    this.lastSnapPoint = null;
    this.shiftPressed = false;
    this.showDimensions = true;
    this.draggingPoint = null; // { id, startScreenY, startZ, undoRecorded }

    this._initScene();
    this._initEvents();
    this.rebuildAll();
    this.setCameraPreset('iso');
    this._animate();
  }

  _initScene() {
    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#eef4f9');

    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 1500);
    this.camera.position.set(18, 15, 20);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 400;

    // Svetlo, prijatno arhitektonsko osvetljenje
    const hemi = new THREE.HemisphereLight('#ffffff', '#cbd5e1', 0.85);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight('#fffdf8', 1.15);
    sun.position.set(22, 34, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 140;
    const d = 32;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight('#dbeafe', 0.35);
    fill.position.set(-20, 12, -16);
    this.scene.add(fill);

    // Grupe u sceni
    this.terrainGroup = new THREE.Group();
    this.contourGroup = new THREE.Group();
    this.controlPointsGroup = new THREE.Group();
    this.sectionLineGroup = new THREE.Group();
    this.elementsGroup = new THREE.Group();
    this.dimensionsGroup = new THREE.Group();
    this.ghostGroup = new THREE.Group();
    this.helperGroup = new THREE.Group();

    this.scene.add(
      this.terrainGroup,
      this.contourGroup,
      this.controlPointsGroup,
      this.sectionLineGroup,
      this.elementsGroup,
      this.dimensionsGroup,
      this.ghostGroup,
      this.helperGroup,
    );

    // Oznaka Severa (crvena strelica na severnoj ivici) + kursor tačka (OSNAP)
    this.snapMarker = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 16, 16),
      new THREE.MeshBasicMaterial({ color: '#0f766e' }),
    );
    this.snapMarker.visible = false;
    this.helperGroup.add(this.snapMarker);

    this.raycaster = new THREE.Raycaster();
    this.ndc = new THREE.Vector2();
    this.terrainPickMesh = null;

    this._resizeObserver = new ResizeObserver(() => this._onResize());
    this._resizeObserver.observe(this.container);
  }

  _onResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _animate() {
    this._raf = requestAnimationFrame(() => this._animate());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  setTool(tool, params = {}) {
    this.activeTool = tool;
    this.toolParams = { ...params };
    this.drawStart = null;
    this._clearGhost();
    this.renderer.domElement.style.cursor = tool === 'select' ? 'default' : 'crosshair';
  }

  updateToolParams(params) {
    this.toolParams = { ...this.toolParams, ...params };
  }

  setSelectedId(id) {
    this.selectedId = id;
    this.rebuildControlPoints();
    this.rebuildElements();
  }

  setShowDimensions(flag) {
    this.showDimensions = Boolean(flag);
    this.dimensionsGroup.visible = this.showDimensions;
    if (this.showDimensions) this.rebuildDimensions();
  }

  setCameraPreset(preset) {
    const t = this.model.terrain;
    const span = t ? Math.max(t.width, t.depth) : 24;
    const dist = Math.max(16, span * 1.15);
    this.controls.target.set(0, 0.5, 0);

    switch (preset) {
      case 'top':
        this.camera.position.set(0, dist * 1.25, 0.01);
        break;
      case 'south':
        this.camera.position.set(0, dist * 0.25, dist);
        break;
      case 'north':
        this.camera.position.set(0, dist * 0.25, -dist);
        break;
      case 'east':
        this.camera.position.set(dist, dist * 0.25, 0);
        break;
      case 'west':
        this.camera.position.set(-dist, dist * 0.25, 0);
        break;
      case 'fit':
      case 'iso':
      default:
        this.camera.position.set(dist * 0.72, dist * 0.62, dist * 0.78);
        break;
    }
    this.controls.update();
  }

  // =========================================================================
  // IZGRADNJA 3D GEOMETRIJE (Teren, Izohipse, Presek, Temelji, Zidovi, Stubovi)
  // =========================================================================

  rebuildAll() {
    this.rebuildTerrain();
    this.rebuildControlPoints();
    this.rebuildSectionLine();
    this.rebuildElements();
    this.rebuildDimensions();
  }

  rebuildControlPoints() {
    disposeGroup(this.controlPointsGroup);
    const pts = this.model.terrain?.controlPoints || [];
    for (const pt of pts) {
      const isSel = pt.id === this.selectedId || this.draggingPoint?.id === pt.id;
      const surfZ = this.model.getNaturalElevationAt(pt.x, pt.y);
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(isSel ? 0.34 : 0.26, 16, 16),
        new THREE.MeshStandardMaterial({
          color: isSel ? '#0f766e' : '#ea580c',
          roughness: 0.35,
          metalness: 0.1,
        }),
      );
      sphere.position.set(pt.x, Math.max(pt.z, surfZ) + 0.3, -pt.y);
      sphere.userData = { controlPointId: pt.id, elementId: pt.id, category: 'terrain-point' };
      this.controlPointsGroup.add(sphere);

      const pinGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(pt.x, surfZ, -pt.y),
        new THREE.Vector3(pt.x, Math.max(pt.z, surfZ) + 0.3, -pt.y),
      ]);
      this.controlPointsGroup.add(new THREE.Line(pinGeom, new THREE.LineBasicMaterial({ color: isSel ? '#0f766e' : '#9a3412' })));
    }
  }

  _makeDimensionSprite(text, bgColor = 'rgba(255,255,255,0.92)', fgColor = '#0f172a') {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bgColor;
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(8, 8, 240, 56, 12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = fgColor;
    ctx.font = 'bold 30px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 37);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.85, 0.52, 1);
    return sprite;
  }

  _addDimensionLine(group, x1, y1, x2, y2, z, offset = 0.55, colorHex = '#0f766e') {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.2) return;
    const nx = (-dy / len) * offset;
    const ny = (dx / len) * offset;
    const ax = x1 + nx, ay = y1 + ny;
    const bx = x2 + nx, by = y2 + ny;
    const tick = 0.14;
    const tx = (-dy / len) * tick;
    const ty = (dx / len) * tick;

    const pts = [
      // Glavna kotna linija
      ax, z, -ay, bx, z, -by,
      // Pomoćne linije
      x1, z, -y1, ax + tx * 0.5, z, -(ay + ty * 0.5),
      x2, z, -y2, bx + tx * 0.5, z, -(by + ty * 0.5),
      // Granične crtice
      ax - tx, z, -(ay - ty), ax + tx, z, -(ay + ty),
      bx - tx, z, -(by - ty), bx + tx, z, -(by + ty),
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.85 })));

    const sprite = this._makeDimensionSprite(`${len.toFixed(2)} m`);
    sprite.position.set((ax + bx) / 2, z + 0.22, -(ay + by) / 2);
    group.add(sprite);
  }

  rebuildDimensions() {
    disposeGroup(this.dimensionsGroup);
    this.dimensionsGroup.visible = this.showDimensions;
    if (!this.showDimensions) return;

    // 3D kotne linije za temeljne trake (ako na istoj liniji nema zida, ili ispod zida)
    for (const f of this.model.foundations) {
      if (f.kind === 'strip') {
        this._addDimensionLine(this.dimensionsGroup, f.x1, f.y1, f.x2, f.y2, f.topZ + 0.06, 0.7, '#475569');
      }
    }
    // 3D kotne linije za zidove (na vrhu zida)
    for (const w of this.model.walls) {
      this._addDimensionLine(this.dimensionsGroup, w.x1, w.y1, w.x2, w.y2, w.topZ + 0.25, 0.45, '#0f766e');
    }
  }

  rebuildTerrain() {
    disposeGroup(this.terrainGroup);
    disposeGroup(this.contourGroup);
    this.terrainPickMesh = null;

    const t = this.model.terrain;
    if (!t) return;

    const { cols, rows, originX, originY, stepX, stepY, effective, baseDepth } = t;

    let minZ = Infinity, maxZ = -Infinity;
    for (const z of effective) {
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const bottomY = minZ - (baseDepth || 2.5);
    const zSpan = Math.max(0.5, maxZ - minZ);

    // 1. Gornja površ terena sa vertex bojama (prirodne blage nijanse trave/zemlje, tamnije u iskopu)
    const positions = [];
    const colors = [];
    const indices = [];

    const colLow = new THREE.Color('#c8b698');   // iskop / niska zemlja
    const colMid = new THREE.Color('#9ab882');   // livada
    const colHigh = new THREE.Color('#6f9664');  // uzvišenje
    const tmpCol = new THREE.Color();

    for (let r = 0; r < rows; r++) {
      const y = originY + r * stepY;
      for (let c = 0; c < cols; c++) {
        const x = originX + c * stepX;
        const idx = r * cols + c;
        const z = effective[idx];
        const natZ = t.natural[idx];
        positions.push(x, z, -y);

        if (natZ - z > 0.05) {
          // Iskopano područje — zemljana oker boja
          tmpCol.set('#bfa582');
        } else {
          const frac = Math.max(0, Math.min(1, (z - minZ) / zSpan));
          if (frac < 0.5) tmpCol.copy(colLow).lerp(colMid, frac * 2);
          else tmpCol.copy(colMid).lerp(colHigh, (frac - 0.5) * 2);
        }
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
    }

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        // Orijentacija normale naviše (+Y u Three.js)
        indices.push(a, b, d);
        indices.push(b, e, d);
      }
    }

    const topGeom = new THREE.BufferGeometry();
    topGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    topGeom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    topGeom.setIndex(indices);
    topGeom.computeVertexNormals();

    const topMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const topMesh = new THREE.Mesh(topGeom, topMat);
    topMesh.receiveShadow = true;
    topMesh.userData = { isTerrain: true };
    this.terrainGroup.add(topMesh);
    this.terrainPickMesh = topMesh;

    // 2. Bočne strane zemljanog bloka (Toposolid suknja)
    const skirtPos = [];
    const addEdgeStrip = (getRC, count, flip) => {
      for (let i = 0; i < count - 1; i++) {
        const [r0, c0] = getRC(i);
        const [r1, c1] = getRC(i + 1);
        const x0 = originX + c0 * stepX, y0 = originY + r0 * stepY, z0 = effective[r0 * cols + c0];
        const x1 = originX + c1 * stepX, y1 = originY + r1 * stepY, z1 = effective[r1 * cols + c1];
        const a = [x0, z0, -y0], b = [x1, z1, -y1], c = [x1, bottomY, -y1], d = [x0, bottomY, -y0];
        if (!flip) skirtPos.push(...a, ...d, ...b, ...b, ...d, ...c);
        else skirtPos.push(...a, ...b, ...d, ...b, ...c, ...d);
      }
    };
    addEdgeStrip(i => [0, i], cols, false);              // južna ivica
    addEdgeStrip(i => [rows - 1, i], cols, true);        // severna ivica
    addEdgeStrip(i => [i, 0], rows, true);               // zapadna ivica
    addEdgeStrip(i => [i, cols - 1], rows, false);       // istočna ivica

    const skirtGeom = new THREE.BufferGeometry();
    skirtGeom.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
    skirtGeom.computeVertexNormals();
    const skirtMat = new THREE.MeshStandardMaterial({
      color: '#8c735b',
      roughness: 0.95,
      side: THREE.DoubleSide,
    });
    this.terrainGroup.add(new THREE.Mesh(skirtGeom, skirtMat));

    // 3. Izohipse na 3D terenu
    const contours = this.model.computeContours(this.model.meta.contourStep || 0.5);
    const minorPts = [];
    const majorPts = [];
    for (const seg of contours) {
      const target = seg.major ? majorPts : minorPts;
      target.push(seg.x1, seg.z + 0.015, -seg.y1, seg.x2, seg.z + 0.015, -seg.y2);
    }
    if (minorPts.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(minorPts, 3));
      this.contourGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#4d6b45', transparent: true, opacity: 0.35 })));
    }
    if (majorPts.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(majorPts, 3));
      this.contourGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#2b4724', transparent: true, opacity: 0.72 })));
    }

    // 4. Supta referentna mreža i oznaka Severa na ivici parcele
    const northZ = -(originY + t.depth + 1.2);
    const arrowPts = [
      new THREE.Vector3(0, maxZ + 0.1, northZ + 1.1),
      new THREE.Vector3(0, maxZ + 0.1, northZ - 0.6),
      new THREE.Vector3(-0.45, maxZ + 0.1, northZ + 0.1),
      new THREE.Vector3(0, maxZ + 0.1, northZ - 0.6),
      new THREE.Vector3(0.45, maxZ + 0.1, northZ + 0.1),
    ];
    const arrowGeom = new THREE.BufferGeometry().setFromPoints(arrowPts);
    this.terrainGroup.add(new THREE.Line(arrowGeom, new THREE.LineBasicMaterial({ color: '#b91c1c' })));
  }

  rebuildSectionLine() {
    disposeGroup(this.sectionLineGroup);
    const t = this.model.terrain;
    if (!t) return;
    const sy = Number(this.model.meta.sectionY) || 0;
    const pts = [];
    const steps = 40;
    for (let i = 0; i <= steps; i++) {
      const x = t.originX + (t.width * i) / steps;
      const z = this.model.getSurfaceZ(x, sy) + 0.04;
      pts.push(new THREE.Vector3(x, z, -sy));
    }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: '#0f766e', transparent: true, opacity: 0.85 }));
    this.sectionLineGroup.add(line);
  }

  rebuildElements() {
    disposeGroup(this.elementsGroup);

    const addBox = (id, category, cx, cy, zBot, zTop, w, d, rotRad, colorHex) => {
      const h = Math.max(0.05, zTop - zBot);
      const geom = new THREE.BoxGeometry(w, h, d);
      const isSel = id === this.selectedId;
      const mat = new THREE.MeshStandardMaterial({
        color: isSel ? '#0d9488' : colorHex,
        roughness: 0.78,
        metalness: 0.05,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(cx, zBot + h / 2, -cy);
      mesh.rotation.y = rotRad;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { elementId: id, category };

      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geom),
        new THREE.LineBasicMaterial({ color: isSel ? '#042f2e' : '#334155', transparent: true, opacity: 0.65 }),
      );
      mesh.add(edges);
      this.elementsGroup.add(mesh);
    };

    // 1. Temelji (uključujući stepenaste temeljne trake)
    for (const f of this.model.foundations) {
      if (f.kind === 'strip') {
        if (f.steps && f.steps.length > 1) {
          for (const st of f.steps) {
            const dx = st.x2 - st.x1;
            const dy = st.y2 - st.y1;
            const len = Math.hypot(dx, dy);
            const angle = Math.atan2(dy, dx);
            addBox(f.id, 'foundation', (st.x1 + st.x2) / 2, (st.y1 + st.y2) / 2, st.bottomZ, st.topZ, len + 0.04, f.width, angle, '#94a3b8');
          }
        } else {
          const dx = f.x2 - f.x1;
          const dy = f.y2 - f.y1;
          const len = Math.hypot(dx, dy);
          const angle = Math.atan2(dy, dx);
          addBox(f.id, 'foundation', (f.x1 + f.x2) / 2, (f.y1 + f.y2) / 2, f.bottomZ, f.topZ, len + f.width * 0.5, f.width, angle, '#94a3b8');
        }
      } else if (f.kind === 'pad') {
        addBox(f.id, 'foundation', f.x, f.y, f.bottomZ, f.topZ, f.width, f.length, f.rotation || 0, '#8b99ab');
      } else if (f.kind === 'slab' && f.polygon && f.polygon.length >= 3) {
        const shape = new THREE.Shape();
        shape.moveTo(f.polygon[0].x, f.polygon[0].y);
        for (let i = 1; i < f.polygon.length; i++) shape.lineTo(f.polygon[i].x, f.polygon[i].y);
        shape.closePath();

        const h = Math.max(0.05, f.topZ - f.bottomZ);
        const geom = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
        geom.rotateX(-Math.PI / 2);
        const isSel = f.id === this.selectedId;
        const mat = new THREE.MeshStandardMaterial({
          color: isSel ? '#0d9488' : '#a3b1c2',
          roughness: 0.8,
        });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.set(0, f.bottomZ, 0);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { elementId: f.id, category: 'foundation' };
        mesh.add(new THREE.LineSegments(
          new THREE.EdgesGeometry(geom),
          new THREE.LineBasicMaterial({ color: '#334155', transparent: true, opacity: 0.6 }),
        ));
        this.elementsGroup.add(mesh);
      }
    }

    // 2. Osnovni Zidovi (sa stvarnim 3D izrezima za vrata i prozore!)
    for (const w of this.model.walls) {
      const dx = w.x2 - w.x1;
      const dy = w.y2 - w.y1;
      const len = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const ops = this.model.getOpeningsForWall(w.id);

      if (!ops.length) {
        addBox(w.id, 'wall', (w.x1 + w.x2) / 2, (w.y1 + w.y2) / 2, w.baseZ, w.topZ, len + w.thickness * 0.5, w.thickness, angle, '#f1ece1');
      } else {
        // Zid sa izrezanim otvorima pomoću Shape + holes + ExtrudeGeometry
        const ext = w.thickness * 0.25;
        const shape = new THREE.Shape();
        shape.moveTo(-ext, 0);
        shape.lineTo(len + ext, 0);
        shape.lineTo(len + ext, w.height);
        shape.lineTo(-ext, w.height);
        shape.closePath();

        for (const op of ops) {
          const x0 = Math.max(0.04, op.offset - op.width / 2);
          const x1 = Math.min(len - 0.04, op.offset + op.width / 2);
          const y0 = Math.max(0, op.sillHeight);
          const y1 = Math.min(w.height - 0.04, op.sillHeight + op.height);
          const hole = new THREE.Path();
          hole.moveTo(x0, y0);
          hole.lineTo(x1, y0);
          hole.lineTo(x1, y1);
          hole.lineTo(x0, y1);
          hole.closePath();
          shape.holes.push(hole);
        }

        const geom = new THREE.ExtrudeGeometry(shape, { depth: w.thickness, bevelEnabled: false });
        geom.translate(0, 0, -w.thickness / 2);
        const isSel = w.id === this.selectedId;
        const mat = new THREE.MeshStandardMaterial({
          color: isSel ? '#0d9488' : '#f1ece1',
          roughness: 0.8,
          metalness: 0.04,
        });
        const wallMesh = new THREE.Mesh(geom, mat);
        wallMesh.position.set(w.x1, w.baseZ, -w.y1);
        wallMesh.rotation.y = angle;
        wallMesh.castShadow = true;
        wallMesh.receiveShadow = true;
        wallMesh.userData = { elementId: w.id, category: 'wall' };
        wallMesh.add(new THREE.LineSegments(
          new THREE.EdgesGeometry(geom),
          new THREE.LineBasicMaterial({ color: isSel ? '#042f2e' : '#334155', transparent: true, opacity: 0.6 }),
        ));
        this.elementsGroup.add(wallMesh);

        // Dodaj 3D krilo vrata ili staklo/ram prozora unutar svakog otvora (selektabilno!)
        const ux = dx / (len || 1);
        const uy = dy / (len || 1);
        for (const op of ops) {
          const ox = w.x1 + ux * op.offset;
          const oy = w.y1 + uy * op.offset;
          const oz = w.baseZ + op.sillHeight + op.height / 2;
          const opSel = op.id === this.selectedId;
          if (op.kind === 'door') {
            const doorGeom = new THREE.BoxGeometry(op.width - 0.04, op.height - 0.02, 0.06);
            const doorMat = new THREE.MeshStandardMaterial({
              color: opSel ? '#0d9488' : '#8b5e3c',
              roughness: 0.65,
            });
            const doorMesh = new THREE.Mesh(doorGeom, doorMat);
            doorMesh.position.set(ox, oz, -oy);
            doorMesh.rotation.y = angle;
            doorMesh.castShadow = true;
            doorMesh.userData = { elementId: op.id, category: 'door' };
            doorMesh.add(new THREE.LineSegments(
              new THREE.EdgesGeometry(doorGeom),
              new THREE.LineBasicMaterial({ color: '#3b2414', transparent: true, opacity: 0.8 }),
            ));
            this.elementsGroup.add(doorMesh);
          } else {
            const glassGeom = new THREE.BoxGeometry(op.width - 0.06, op.height - 0.06, 0.04);
            const glassMat = new THREE.MeshStandardMaterial({
              color: opSel ? '#0d9488' : '#7dd3fc',
              transparent: true,
              opacity: opSel ? 0.85 : 0.48,
              roughness: 0.15,
              metalness: 0.2,
            });
            const winMesh = new THREE.Mesh(glassGeom, glassMat);
            winMesh.position.set(ox, oz, -oy);
            winMesh.rotation.y = angle;
            winMesh.userData = { elementId: op.id, category: 'window' };
            winMesh.add(new THREE.LineSegments(
              new THREE.EdgesGeometry(new THREE.BoxGeometry(op.width, op.height, w.thickness * 0.45)),
              new THREE.LineBasicMaterial({ color: opSel ? '#042f2e' : '#1e3a5f', transparent: true, opacity: 0.9 }),
            ));
            this.elementsGroup.add(winMesh);
          }
        }
      }
    }

    // 3. Osnovni Stubovi (sede na samcima/temeljima)
    for (const c of this.model.columns) {
      addBox(c.id, 'column', c.x, c.y, c.baseZ, c.topZ, c.width, c.depth, 0, '#cbd5e1');
    }

    // 4. Međuspratne ploče (Floor Slabs)
    for (const s of (this.model.floorSlabs || [])) {
      if (!s.polygon || s.polygon.length < 3) continue;
      const shape = new THREE.Shape();
      shape.moveTo(s.polygon[0].x, s.polygon[0].y);
      for (let i = 1; i < s.polygon.length; i++) shape.lineTo(s.polygon[i].x, s.polygon[i].y);
      shape.closePath();

      const h = Math.max(0.05, s.topZ - s.baseZ);
      const geom = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      geom.rotateX(-Math.PI / 2);
      const isSel = s.id === this.selectedId;
      const mat = new THREE.MeshStandardMaterial({
        color: isSel ? '#0d9488' : '#d6dde6',
        roughness: 0.72,
        metalness: 0.06,
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set(0, s.baseZ, 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = { elementId: s.id, category: 'floor-slab' };
      mesh.add(new THREE.LineSegments(
        new THREE.EdgesGeometry(geom),
        new THREE.LineBasicMaterial({ color: isSel ? '#042f2e' : '#334155', transparent: true, opacity: 0.7 }),
      ));
      this.elementsGroup.add(mesh);
    }
  }

  // =========================================================================
  // INTERAKCIJA MIŠEM, OSNAP I 3D CRTANJE
  // =========================================================================

  _initEvents() {
    const dom = this.renderer.domElement;

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') this.shiftPressed = true;
      if (e.key === 'Escape' && this.drawStart) {
        this.drawStart = null;
        this._clearGhost();
        this.callbacks.onLiveBadge?.(null);
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.shiftPressed = false;
    });

    dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };

      // Hvatanje kontrolnog čvora parcele za ručno pomeranje (u alatu select ili terrain-draw)
      if (this.activeTool === 'select' || this.activeTool === 'terrain-draw') {
        this._updateRaycaster(e);
        const cpHits = this.raycaster.intersectObjects(this.controlPointsGroup.children, false);
        const hitObj = cpHits.find(h => h.object.userData?.controlPointId);
        if (hitObj) {
          const cpId = hitObj.object.userData.controlPointId;
          const pt = this.model.terrain?.controlPoints?.find(p => p.id === cpId);
          if (pt) {
            this.draggingPoint = { id: cpId, startScreenY: e.clientY, startZ: pt.z, undoRecorded: false };
            this.controls.enabled = false;
            this.setSelectedId(cpId);
            this.callbacks.onSelectElement?.(cpId);
          }
        }
      }
    });

    dom.addEventListener('pointermove', (e) => {
      if (this.draggingPoint) {
        const dp = this.draggingPoint;
        if (!dp.undoRecorded) {
          this.model._pushUndo();
          dp.undoRecorded = true;
        }
        if (this.shiftPressed) {
          // Shift + povlačenje gore/dole menja visinu Z čvora
          const newZ = dp.startZ + (dp.startScreenY - e.clientY) * 0.025;
          const pt = this.model.moveTerrainPoint(dp.id, { z: newZ }, { recordUndo: false });
          if (pt) this.callbacks.onLiveBadge?.({ x: e.clientX, y: e.clientY, text: `Čvor ${pt.id} · Z = ${pt.z.toFixed(2)} m` });
        } else {
          // Povlačenje po X/Y na terenu
          const hit = this._pickTerrainOnly(e);
          if (hit) {
            const pt = this.model.moveTerrainPoint(dp.id, { x: hit.x, y: hit.y }, { recordUndo: false });
            if (pt) this.callbacks.onLiveBadge?.({ x: e.clientX, y: e.clientY, text: `Čvor ${pt.id} (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}, Z=${pt.z.toFixed(2)} m)` });
          }
        }
        return;
      }

      const hit = this._pickPoint(e);
      if (!hit) {
        this.snapMarker.visible = false;
        this.callbacks.onLiveBadge?.(null);
        return;
      }
      this.lastSnapPoint = hit;
      this.callbacks.onHoverCoords?.(hit);

      if (this.activeTool !== 'select' && this.activeTool !== 'terrain-dem') {
        this.snapMarker.position.copy(bimToThree(hit.x, hit.y, hit.z + 0.05));
        this.snapMarker.visible = true;
        this._updateGhost(hit, e);
      } else {
        this.snapMarker.visible = false;
        this._clearGhost();
      }
    });

    dom.addEventListener('pointerup', (e) => {
      if (this.draggingPoint) {
        this.draggingPoint = null;
        this.controls.enabled = true;
        this.callbacks.onLiveBadge?.(null);
        this.pointerDownPos = null;
        return;
      }
      if (e.button !== 0 || !this.pointerDownPos) return;
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.pointerDownPos = null;
      if (moved > 5) return; // Korisnik je rotirao/pomerao kameru

      if (this.activeTool === 'select') {
        this._handleSelectClick(e);
      } else {
        const hit = this._pickPoint(e);
        if (hit) this._handleDrawClick(hit);
      }
    });
  }

  _updateRaycaster(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  _pickTerrainOnly(e) {
    this._updateRaycaster(e);
    if (this.terrainPickMesh) {
      const hits = this.raycaster.intersectObject(this.terrainPickMesh, false);
      if (hits.length) return threeToBim(hits[0].point);
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const out = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(plane, out)) return null;
    return threeToBim(out);
  }

  _handleSelectClick(e) {
    this._updateRaycaster(e);
    const cpHits = this.raycaster.intersectObjects(this.controlPointsGroup.children, false);
    const cpObj = cpHits.find(h => h.object.userData?.controlPointId);
    if (cpObj) {
      const id = cpObj.object.userData.controlPointId;
      this.setSelectedId(id);
      this.callbacks.onSelectElement?.(id);
      return;
    }
    const hits = this.raycaster.intersectObjects(this.elementsGroup.children, false);
    if (hits.length) {
      const id = hits[0].object.userData.elementId;
      this.setSelectedId(id);
      this.callbacks.onSelectElement?.(id);
    } else {
      this.setSelectedId(null);
      this.callbacks.onSelectElement?.(null);
    }
  }

  _pickPoint(e) {
    this._updateRaycaster(e);
    const targets = [];
    // Kada crtamo zid, stub, spratnu ploču ili otvore, dozvoljavamo direktno kliktanje po postojećim elementima
    if (['wall', 'column', 'floor-slab', 'door', 'window'].includes(this.activeTool)) {
      targets.push(...this.elementsGroup.children);
    }
    if (this.terrainPickMesh) targets.push(this.terrainPickMesh);

    const hits = this.raycaster.intersectObjects(targets, false);
    let pt;
    if (hits.length) {
      pt = threeToBim(hits[0].point);
    } else {
      // Fallback na horizontalnu ravan Z = 0
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
      const out = new THREE.Vector3();
      if (!this.raycaster.ray.intersectPlane(plane, out)) return null;
      pt = threeToBim(out);
    }

    // OSNAP: 1. čvorovi postojećih temelja i zidova, 2. centri samaca, 3. 0.25 m mreža
    let snapped = false;
    const snapTol = 0.45;
    const candidates = [];
    for (const f of this.model.foundations) {
      if (f.kind === 'strip') {
        candidates.push({ x: f.x1, y: f.y1, z: f.topZ }, { x: f.x2, y: f.y2, z: f.topZ });
      } else if (f.kind === 'pad') {
        candidates.push({ x: f.x, y: f.y, z: f.topZ });
      }
    }
    for (const w of this.model.walls) {
      candidates.push({ x: w.x1, y: w.y1, z: w.baseZ }, { x: w.x2, y: w.y2, z: w.baseZ });
    }

    let bestD = snapTol;
    for (const c of candidates) {
      const d = Math.hypot(pt.x - c.x, pt.y - c.y);
      if (d < bestD) {
        bestD = d;
        pt.x = c.x;
        pt.y = c.y;
        snapped = true;
      }
    }

    if (!snapped) {
      pt.x = Math.round(pt.x * 4) / 4; // 0.25 m mreža
      pt.y = Math.round(pt.y * 4) / 4;
    }

    // Shift ortogonalno zaključavanje u odnosu na početnu tačku
    if (this.drawStart && this.shiftPressed) {
      const dx = Math.abs(pt.x - this.drawStart.x);
      const dy = Math.abs(pt.y - this.drawStart.y);
      if (dx >= dy) pt.y = this.drawStart.y;
      else pt.x = this.drawStart.x;
    }

    pt.z = this.model.getSurfaceZ(pt.x, pt.y);
    return pt;
  }

  _clearGhost() {
    disposeGroup(this.ghostGroup);
  }

  _updateGhost(hit, e) {
    this._clearGhost();
    const p = this.toolParams;
    const ghostMat = new THREE.MeshBasicMaterial({
      color: '#0f766e',
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });

    if (this.activeTool === 'pad') {
      const w = Number(p.width) || 1.2;
      const l = Number(p.length) || 1.2;
      const h = Number(p.height) || 0.6;
      const bz = p.autoZ ? hit.z : (Number(p.bottomZ) || -0.6);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), ghostMat);
      mesh.position.set(hit.x, bz + h / 2, -hit.y);
      this.ghostGroup.add(mesh);
      this.callbacks.onLiveBadge?.({ x: e.clientX, y: e.clientY, text: `Samac ${w}×${l} m · dno ${bz.toFixed(2)} m` });
      return;
    }

    if (this.activeTool === 'column') {
      const w = Number(p.width) || 0.3;
      const d = Number(p.depth) || 0.3;
      const h = Number(p.height) || 2.8;
      const host = this.model.findHostFoundationAt(hit.x, hit.y, 0.45);
      const cx = (host && host.kind === 'pad') ? host.x : hit.x;
      const cy = (host && host.kind === 'pad') ? host.y : hit.y;
      const bz = host ? host.topZ : hit.z;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ghostMat);
      mesh.position.set(cx, bz + h / 2, -cy);
      this.ghostGroup.add(mesh);
      this.callbacks.onLiveBadge?.({
        x: e.clientX,
        y: e.clientY,
        text: host ? `Stub na ${host.id} (kota ${bz.toFixed(2)} m)` : `Stub na tlu (${bz.toFixed(2)} m)`,
      });
      return;
    }

    if (this.activeTool === 'door' || this.activeTool === 'window') {
      const match = this.model.findWallAt(hit.x, hit.y, 0.7);
      if (!match) {
        this.callbacks.onLiveBadge?.({ x: e.clientX, y: e.clientY, text: 'Klikni na postojeći zid za postavljanje otvora' });
        return;
      }
      const w = match.wall;
      const isDoor = this.activeTool === 'door';
      const ow = Number(p.width) || (isDoor ? 0.9 : 1.2);
      const oh = Number(p.height) || (isDoor ? 2.1 : 1.2);
      const sill = isDoor ? 0.0 : (Number(p.sillHeight) ?? 0.9);
      const dx = w.x2 - w.x1, dy = w.y2 - w.y1;
      const len = Math.hypot(dx, dy) || 1;
      const clampedOff = Math.max(ow / 2 + 0.1, Math.min(len - ow / 2 - 0.1, match.offset));
      const ox = w.x1 + (dx / len) * clampedOff;
      const oy = w.y1 + (dy / len) * clampedOff;
      const angle = Math.atan2(dy, dx);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(ow, oh, w.thickness + 0.08), ghostMat);
      mesh.position.set(ox, w.baseZ + sill + oh / 2, -oy);
      mesh.rotation.y = angle;
      this.ghostGroup.add(mesh);
      this.callbacks.onLiveBadge?.({
        x: e.clientX,
        y: e.clientY,
        text: `${isDoor ? 'Vrata' : 'Prozor'} ${ow.toFixed(2)}×${oh.toFixed(2)} m · zid ${w.id} (na ${clampedOff.toFixed(2)} m)`,
      });
      return;
    }

    if (this.activeTool === 'terrain-draw') {
      const z = Number(p.pointZ) || 0;
      this.callbacks.onLiveBadge?.({ x: e.clientX, y: e.clientY, text: `Klik za nov čvor Z=${z.toFixed(2)} m · vuci postojeći čvor` });
      return;
    }

    if (this.drawStart) {
      const s = this.drawStart;
      if (this.activeTool === 'strip' || this.activeTool === 'wall') {
        const len = Math.hypot(hit.x - s.x, hit.y - s.y);
        if (len > 0.05) {
          const isWall = this.activeTool === 'wall';
          const w = isWall ? (Number(p.thickness) || 0.25) : (Number(p.width) || 0.6);
          const h = isWall ? (Number(p.height) || 2.8) : (Number(p.height) || 0.8);
          let bz;
          if (isWall) {
            const host = this.model.findHostFoundationAt((s.x + hit.x) / 2, (s.y + hit.y) / 2, 0.35);
            bz = host ? host.topZ : Math.max(s.z, hit.z);
          } else {
            bz = p.autoZ ? Math.min(s.z, hit.z) : (Number(p.bottomZ) || -0.8);
          }
          const angle = Math.atan2(hit.y - s.y, hit.x - s.x);
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, h, w), ghostMat);
          mesh.position.set((s.x + hit.x) / 2, bz + h / 2, -(s.y + hit.y) / 2);
          mesh.rotation.y = angle;
          this.ghostGroup.add(mesh);
          this._addDimensionLine(this.ghostGroup, s.x, s.y, hit.x, hit.y, bz + h + 0.15, 0.45, '#0f766e');
          this.callbacks.onLiveBadge?.({ x: e.clientX, y: e.clientY, text: `L = ${len.toFixed(2)} m` });
        }
      } else if (this.activeTool === 'slab' || this.activeTool === 'excavation' || this.activeTool === 'floor-slab') {
        const w = Math.abs(hit.x - s.x);
        const d = Math.abs(hit.y - s.y);
        if (w > 0.1 && d > 0.1) {
          const isExc = this.activeTool === 'excavation';
          const isFloor = this.activeTool === 'floor-slab';
          const h = isExc ? 0.15 : (Number(p.thickness) || (isFloor ? 0.2 : 0.3));
          let bz;
          if (isExc) {
            bz = Number(p.bottomZ) ?? -0.8;
          } else if (isFloor) {
            let maxTop = null;
            for (const wall of this.model.walls) if (maxTop === null || wall.topZ > maxTop) maxTop = wall.topZ;
            bz = p.autoZ ? (maxTop ?? 2.8) : (Number(p.baseZ) || 2.8);
          } else {
            bz = p.autoZ ? Math.min(s.z, hit.z) : (Number(p.bottomZ) || -0.3);
          }
          const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ghostMat);
          mesh.position.set((s.x + hit.x) / 2, bz + h / 2, -(s.y + hit.y) / 2);
          this.ghostGroup.add(mesh);
          this.callbacks.onLiveBadge?.({ x: e.clientX, y: e.clientY, text: `${w.toFixed(2)} × ${d.toFixed(2)} m (${(w * d).toFixed(1)} m²)` });
        }
      }
    } else {
      this.callbacks.onLiveBadge?.(null);
    }
  }

  _handleDrawClick(hit) {
    const p = this.toolParams;

    if (this.activeTool === 'terrain-draw') {
      this.model.addTerrainPoint(hit.x, hit.y, Number(p.pointZ) || 0, { radius: Number(p.radius) || 5 });
      return;
    }

    if (this.activeTool === 'pad') {
      this.model.addPadFoundation({
        x: hit.x,
        y: hit.y,
        width: Number(p.width) || 1.2,
        length: Number(p.length) || 1.2,
        height: Number(p.height) || 0.6,
        bottomZ: p.autoZ ? null : Number(p.bottomZ),
      });
      return;
    }

    if (this.activeTool === 'column') {
      this.model.addColumn({
        x: hit.x,
        y: hit.y,
        width: Number(p.width) || 0.3,
        depth: Number(p.depth) || 0.3,
        height: Number(p.height) || 2.8,
        snapToFoundation: p.snapToFoundation !== false,
      });
      return;
    }

    if (this.activeTool === 'door' || this.activeTool === 'window') {
      const match = this.model.findWallAt(hit.x, hit.y, 0.7);
      if (!match) {
        this.callbacks.onError?.('Klikni direktno na nacrtani zid da postaviš otvor.');
        return;
      }
      try {
        const isDoor = this.activeTool === 'door';
        this.model.addOpening({
          wallId: match.wall.id,
          kind: this.activeTool,
          offset: match.offset,
          width: Number(p.width) || (isDoor ? 0.9 : 1.2),
          height: Number(p.height) || (isDoor ? 2.1 : 1.2),
          sillHeight: isDoor ? 0.0 : (Number(p.sillHeight) ?? 0.9),
        });
      } catch (err) {
        this.callbacks.onError?.(err.message);
      }
      return;
    }

    // Alati u 2 klika (traka, zid, ploča, spratna ploča, iskop)
    if (!this.drawStart) {
      this.drawStart = hit;
      return;
    }

    const s = this.drawStart;
    try {
      if (this.activeTool === 'strip') {
        this.model.addStripFoundation({
          x1: s.x, y1: s.y, x2: hit.x, y2: hit.y,
          width: Number(p.width) || 0.6,
          height: Number(p.height) || 0.8,
          bottomZ: p.autoZ ? null : Number(p.bottomZ),
          stepped: Boolean(p.stepped),
          maxStepRise: Number(p.maxStepRise) || 0.4,
        });
        this.drawStart = p.chain ? hit : null;
      } else if (this.activeTool === 'wall') {
        this.model.addWall({
          x1: s.x, y1: s.y, x2: hit.x, y2: hit.y,
          thickness: Number(p.thickness) || 0.25,
          height: Number(p.height) || 2.8,
          snapToFoundation: p.snapToFoundation !== false,
        });
        this.drawStart = p.chain ? hit : null;
      } else if (this.activeTool === 'slab') {
        const poly = [
          { x: Math.min(s.x, hit.x), y: Math.min(s.y, hit.y) },
          { x: Math.max(s.x, hit.x), y: Math.min(s.y, hit.y) },
          { x: Math.max(s.x, hit.x), y: Math.max(s.y, hit.y) },
          { x: Math.min(s.x, hit.x), y: Math.max(s.y, hit.y) },
        ];
        this.model.addSlabFoundation({
          polygon: poly,
          thickness: Number(p.thickness) || 0.3,
          bottomZ: p.autoZ ? null : Number(p.bottomZ),
        });
        this.drawStart = null;
      } else if (this.activeTool === 'floor-slab') {
        const poly = [
          { x: Math.min(s.x, hit.x), y: Math.min(s.y, hit.y) },
          { x: Math.max(s.x, hit.x), y: Math.min(s.y, hit.y) },
          { x: Math.max(s.x, hit.x), y: Math.max(s.y, hit.y) },
          { x: Math.min(s.x, hit.x), y: Math.max(s.y, hit.y) },
        ];
        this.model.addFloorSlab({
          polygon: poly,
          thickness: Number(p.thickness) || 0.2,
          baseZ: p.autoZ ? null : Number(p.baseZ),
          snapToWalls: p.autoZ !== false,
        });
        this.drawStart = null;
      } else if (this.activeTool === 'excavation') {
        const poly = [
          { x: Math.min(s.x, hit.x), y: Math.min(s.y, hit.y) },
          { x: Math.max(s.x, hit.x), y: Math.min(s.y, hit.y) },
          { x: Math.max(s.x, hit.x), y: Math.max(s.y, hit.y) },
          { x: Math.min(s.x, hit.x), y: Math.max(s.y, hit.y) },
        ];
        this.model.addExcavation({
          polygon: poly,
          bottomZ: Number(p.bottomZ) ?? -0.8,
        });
        this.drawStart = null;
      }
    } catch (err) {
      this.drawStart = null;
      this.callbacks.onError?.(err.message);
    }
    this._clearGhost();
    this.callbacks.onLiveBadge?.(null);
  }
}
