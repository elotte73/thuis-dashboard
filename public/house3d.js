// 3D-miniatuur van de woning, in de stijl van een opengewerkt poppenhuis.
// Gebouwd uit de plattegronden in house-data.js. De rechter zijmuur en dakhelft zijn weggelaten,
// zodat je in de kamers kijkt. Lampen die in Homey aan staan, gloeien warm op.
import * as THREE from '/vendor/three/three.module.min.js';

const WALL = 0.22; // buitenmuur
const INNER = 0.08; // binnenwand
const SLAB = 0.2; // vloerdikte

// ---------- kleine helpers ----------
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  return t;
}
const rnd = (a, b) => a + Math.random() * (b - a);

function brickTexture(base, dark) {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#d9cfc2'; g.fillRect(0, 0, w, h); // voeg
    const bh = 16; const bw = 56;
    for (let y = 0, row = 0; y < h; y += bh, row++) {
      for (let x = -((row % 2) * bw) / 2; x < w; x += bw) {
        const l = rnd(-12, 10);
        const c = dark ? [70 + l, 42 + l * 0.5, 38 + l * 0.4] : [base[0] + l, base[1] + l * 0.6, base[2] + l * 0.5];
        g.fillStyle = `rgb(${c.map((v) => Math.max(0, Math.min(255, v | 0))).join(',')})`;
        g.fillRect(x + 2, y + 2, bw - 3, bh - 3);
      }
    }
  });
}
function tileRoofTexture() {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#2b2f33'; g.fillRect(0, 0, w, h);
    const th = 32; const tw = 42;
    for (let y = 0, row = 0; y < h; y += th, row++) {
      for (let x = -(row % 2) * tw / 2; x < w; x += tw) {
        const l = rnd(-8, 10);
        const grd = g.createLinearGradient(0, y, 0, y + th);
        grd.addColorStop(0, `rgb(${70 + l},${74 + l},${80 + l})`);
        grd.addColorStop(1, `rgb(${38 + l},${41 + l},${46 + l})`);
        g.fillStyle = grd;
        g.beginPath(); g.roundRect(x + 2, y + 1, tw - 4, th - 2, [2, 2, 10, 10]); g.fill();
      }
    }
  });
}
function woodTexture() {
  return canvasTex(512, 512, (g, w, h) => {
    const ph = 32;
    for (let y = 0; y < h; y += ph) {
      let x = -rnd(0, 200);
      while (x < w) {
        const len = rnd(140, 260); const l = rnd(-14, 14);
        g.fillStyle = `rgb(${196 + l},${152 + l},${104 + l})`;
        g.fillRect(x, y, len, ph);
        g.strokeStyle = 'rgba(90,60,30,.18)';
        for (let k = 0; k < 4; k++) { g.beginPath(); const yy = y + rnd(4, ph - 4); g.moveTo(x, yy); g.bezierCurveTo(x + len / 3, yy + rnd(-3, 3), x + 2 * len / 3, yy + rnd(-3, 3), x + len, yy); g.stroke(); }
        g.fillStyle = 'rgba(70,45,20,.35)'; g.fillRect(x, y, 2, ph);
        x += len;
      }
      g.fillStyle = 'rgba(70,45,20,.35)'; g.fillRect(0, y, w, 1.5);
    }
  });
}
function tileTexture(c1, c2) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = c2; g.fillRect(0, 0, w, h);
    const s = 64;
    for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) { const l = rnd(-6, 6); g.fillStyle = c1; g.globalAlpha = 1; g.fillRect(x + 2, y + 2, s - 4, s - 4); g.fillStyle = l > 0 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.05)'; g.fillRect(x + 2, y + 2, s - 4, s - 4); }
  });
}
function grassTexture() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#4f7a3a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(${rnd(40, 110)},${rnd(100, 150)},${rnd(30, 60)},.5)`; g.fillRect(rnd(0, w), rnd(0, h), 1.5, rnd(2, 5)); }
  });
}
function paverTexture() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#6f4f45'; g.fillRect(0, 0, w, h);
    for (let y = 0, r = 0; y < h; y += 16, r++) for (let x = -(r % 2) * 16; x < w; x += 32) { const l = rnd(-10, 10); g.fillStyle = `rgb(${150 + l},${98 + l},${82 + l})`; g.fillRect(x + 1, y + 1, 30, 14); }
  });
}

function shapeFrom(poly) {
  // vorm in (x, -z) zodat hij na rotateX(-90°) met de bovenkant naar boven op (x, z) ligt
  const s = new THREE.Shape();
  poly.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
  s.closePath();
  return s;
}
// Platte vorm (x,z) als horizontaal vlak op hoogte y
function flatMesh(poly, y, mat, thick = 0) {
  const s = shapeFrom(poly);
  const geo = thick ? new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false }) : new THREE.ShapeGeometry(s);
  geo.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.position.y = y;
  m.receiveShadow = true; m.castShadow = !!thick;
  // UV in meters voor herhalende texturen
  const uv = geo.attributes.uv; const pos = geo.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 1.6, pos.getZ(i) / 1.6);
  return m;
}
function wallBetween(a, b, y, h, t, mat, uvScale = 1) {
  const dx = b[0] - a[0]; const dz = b[1] - a[1];
  const len = Math.hypot(dx, dz);
  const geo = new THREE.BoxGeometry(len + t * 0.98, h, t);
  const uv = geo.attributes.uv;
  // texturen in meters
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (len / 1.6) * uvScale, uv.getY(i) * (h / 1.6) * uvScale);
  const m = new THREE.Mesh(geo, mat);
  m.position.set((a[0] + b[0]) / 2, y + h / 2, (a[1] + b[1]) / 2);
  m.rotation.y = -Math.atan2(dz, dx);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
const centroid = (poly) => { let x = 0; let z = 0; poly.forEach((p) => { x += p[0]; z += p[1]; }); return [x / poly.length, z / poly.length]; };

// ---------- de woning ----------
export function mountHouse(container, opts = {}) {
  const H = window.HOUSE;
  const floors = Object.fromEntries(H.floors.map((f) => [f.id, f]));
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(opts.dark ? '#183039' : '#264853');
  scene.fog = new THREE.Fog(scene.background, 45, 90);

  // licht: warme lage zon + zacht hemellicht
  scene.add(new THREE.HemisphereLight('#fff0dc', '#3a5560', 1.15));
  const sun = new THREE.DirectionalLight('#ffd09a', 2.9);
  sun.position.set(-14, 20, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 70 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  // materialen
  const M = {
    brick: new THREE.MeshStandardMaterial({ map: brickTexture([150, 64, 50]), roughness: 0.92 }),
    plinth: new THREE.MeshStandardMaterial({ map: brickTexture([90, 46, 40], true), roughness: 0.95 }),
    plaster: new THREE.MeshStandardMaterial({ color: '#f1e8db', roughness: 0.95 }),
    cut: new THREE.MeshStandardMaterial({ color: '#e8d6b4', roughness: 0.8 }), // snijvlak: licht hout zoals een maquette
    wood: new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.7 }),
    tile: new THREE.MeshStandardMaterial({ map: tileTexture('#d9dcdc', '#b9bcbc'), roughness: 0.5 }),
    darkTile: new THREE.MeshStandardMaterial({ map: tileTexture('#5d5f62', '#47494b'), roughness: 0.6 }),
    stone: new THREE.MeshStandardMaterial({ color: '#a9a397', roughness: 0.9 }),
    attic: new THREE.MeshStandardMaterial({ color: '#c9a978', roughness: 0.9 }),
    roof: new THREE.MeshStandardMaterial({ map: tileRoofTexture(), roughness: 0.85 }),
    roofBoth: new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide }),
    roofIn: new THREE.MeshStandardMaterial({ color: '#d8bf95', roughness: 0.9 }),
    trim: new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.6 }),
    glass: new THREE.MeshStandardMaterial({ color: '#ffcf88', emissive: '#ffb257', emissiveIntensity: 0.35, roughness: 0.2, metalness: 0.1 }),
    door: new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: 0.5 }),
    grass: new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 1 }),
    paver: new THREE.MeshStandardMaterial({ map: paverTexture(), roughness: 0.95 }),
    hedge: new THREE.MeshStandardMaterial({ color: '#2f5a2b', roughness: 1 }),
    ground: new THREE.MeshStandardMaterial({ color: opts.dark ? '#1a333c' : '#2a4f5b', roughness: 1 }),
    paper: new THREE.MeshStandardMaterial({ roughness: 1 }),
    sofa: new THREE.MeshStandardMaterial({ color: '#9c9890', roughness: 0.95 }),
    fabric: new THREE.MeshStandardMaterial({ color: '#e9e2d6', roughness: 1 }),
    darkWood: new THREE.MeshStandardMaterial({ color: '#6b4a32', roughness: 0.7 }),
    counter: new THREE.MeshStandardMaterial({ color: '#4a4c4f', roughness: 0.4 }),
    white: new THREE.MeshStandardMaterial({ color: '#f7f7f5', roughness: 0.4 }),
  };
  const floorMat = (type) => ({ living: M.wood, bed: M.wood, office: M.wood, bath: M.tile, hall: M.darkTile, utility: M.tile, storage: M.stone, stairs: M.wood, attic: M.attic, garage: M.stone, porch: M.paver })[type] || M.wood;

  const root = new THREE.Group(); scene.add(root);
  const pickables = []; // [mesh, floorId]

  // ondergrond + kavel
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), M.ground);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.02; ground.receiveShadow = true; scene.add(ground);
  const out = floors.buiten;
  root.add(flatMesh([[-2.2, -5.2], [17.6, -5.2], [17.6, 17.2], [-2.2, 17.2]], 0, M.stone, 0.08));
  for (const r of out.rooms) {
    if (r.type === 'garden') root.add(flatMesh(r.poly, 0.09, M.grass));
    if (r.type === 'drive') root.add(flatMesh(r.poly, 0.091, M.paver));
  }
  // heggen langs de tuin
  const hedge = (x1, z1, x2, z2) => { const m = wallBetween([x1, z1], [x2, z2], 0.08, 1.1, 0.5, M.hedge); root.add(m); };
  hedge(-1.9, -4.9, 9.3, -4.9); hedge(-1.9, -4.9, -1.9, 16.8); hedge(12.4, -0.4, 12.4, 16.8);
  // tuinhuisje
  const shed = out.rooms.find((r) => r.id === 'tuinhuis');
  if (shed) { const [cx, cz] = centroid(shed.poly); const b = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2, 1.7), M.darkWood); b.position.set(cx, 1.08, cz); b.castShadow = true; root.add(b); const rf = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.12, 2), M.roof); rf.position.set(cx, 2.15, cz); rf.castShadow = true; root.add(rf); }

  // tekening op papier naast het huis (zoals in een maquette)
  const paper = drawPlanTexture(floors['begane-grond']);
  M.paper.map = paper;
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(8, 11), M.paper);
  sheet.rotation.x = -Math.PI / 2; sheet.rotation.z = 0.22; sheet.position.set(20.5, 0.012, 9.5); sheet.receiveShadow = true; scene.add(sheet);

  // ---------- verdiepingen ----------
  const BASE = 0.1; // bovenkant kavel
  const levelY = {};
  let y = BASE;
  for (const id of ['begane-grond', 'eerste', 'zolder']) { levelY[id] = y; y += SLAB + floors[id].height; }
  const eavesY = levelY.zolder + SLAB; // dakvoet
  const CUT_X = 8.8; // muren op x >= CUT_X worden niet getekend (open kant)

  function buildFloor(fl, yy, { openSide = true, exterior = true, partitions = true } = {}) {
    const g = new THREE.Group(); g.userData.floor = fl.id;
    // vloerplaat (snijvlak in licht hout, zichtbaar aan de open kant)
    const slab = flatMesh(fl.outline, yy, M.cut, SLAB); g.add(slab); pickables.push([slab, fl.id]);
    for (const r of fl.rooms) {
      if (!r.poly || r.type === 'label') continue;
      const m = flatMesh(r.poly, yy + SLAB + 0.005, floorMat(r.type)); g.add(m); pickables.push([m, fl.id]);
      if (r.type === 'stairs' && !fl.attic) addStairs(g, r.poly, yy + SLAB, fl.height);
    }
    const top = yy + SLAB;
    // buitenmuren
    if (exterior) {
      const pts = fl.outline;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]; const b = pts[(i + 1) % pts.length];
        if (openSide && a[0] >= CUT_X && b[0] >= CUT_X) continue;
        const w = wallBetween(a, b, top, fl.height, WALL, M.brick);
        g.add(w); pickables.push([w, fl.id]);
        if (fl.level === 0) g.add(wallBetween(a, b, top, 0.55, WALL + 0.02, M.plinth));
      }
    }
    // binnenwanden langs de randen van de kamers (dubbele randen één keer)
    const seen = new Set();
    for (const r of (partitions ? fl.rooms : [])) {
      if (!r.poly || ['label', 'stairs', 'porch'].includes(r.type) || r.outside || r.id === 'woonkeuken') continue;
      for (let i = 0; i < r.poly.length; i++) {
        const a = r.poly[i]; const b = r.poly[(i + 1) % r.poly.length];
        const key = [a, b].map((p) => p.map((v) => v.toFixed(1)).join(',')).sort().join('|');
        if (seen.has(key)) continue; seen.add(key);
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.35) continue;
        // niet tegen de buitenmuur aan tekenen
        const onOutline = fl.outline.some((p, j) => { const q = fl.outline[(j + 1) % fl.outline.length]; return distSeg(a, p, q) < 0.35 && distSeg(b, p, q) < 0.35; });
        if (onOutline) continue;
        const w = wallBetween(a, b, top, fl.height * 0.98, INNER, M.plaster); g.add(w);
      }
    }
    return g;
  }
  function distSeg(p, a, b) {
    const dx = b[0] - a[0]; const dz = b[1] - a[1]; const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
  }
  function addStairs(g, poly, yy, h) {
    const xs = poly.map((p) => p[0]); const zs = poly.map((p) => p[1]);
    const x0 = Math.min(...xs); const x1 = Math.max(...xs); const z0 = Math.min(...zs); const z1 = Math.max(...zs);
    const n = 9; const along = x1 - x0 > z1 - z0;
    for (let i = 0; i < n; i++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(along ? (x1 - x0) / n : x1 - x0, (h / n) * (i + 1), along ? z1 - z0 : (z1 - z0) / n), M.wood);
      step.position.set(along ? x0 + (x1 - x0) * (i + 0.5) / n : (x0 + x1) / 2, yy + (h / n) * (i + 1) / 2, along ? (z0 + z1) / 2 : z0 + (z1 - z0) * (i + 0.5) / n);
      step.castShadow = true; step.receiveShadow = true; g.add(step);
    }
  }

  const gGround = buildFloor(floors['begane-grond'], levelY['begane-grond']);
  const gFirst = buildFloor(floors.eerste, levelY.eerste);
  const gAttic = buildFloor(floors.zolder, levelY.zolder, { exterior: false, partitions: false });
  root.add(gGround, gFirst, gAttic);

  // kelder: alleen zichtbaar als donker gat onder de hal? We tekenen hem als lichte kist onder de kavel aan de open kant niet; plattegrond toont hem.

  // ---------- meubels (een paar, voor de sfeer) ----------
  const box = (w, h, d, mat, x, yy, z, ry = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, yy + h / 2, z); m.rotation.y = ry; m.castShadow = true; m.receiveShadow = true; return m; };
  const gy = levelY['begane-grond'] + SLAB; const fy = levelY.eerste + SLAB;
  const lbl = (fl, id) => floors[fl].rooms.find((r) => r.id === id);
  // keuken: eiland + aanrecht langs de achtermuur
  const kk = lbl('begane-grond', 'keuken').at;
  gGround.add(box(2.0, 0.92, 0.9, M.counter, kk[0], gy, kk[1] - 0.3));
  gGround.add(box(4.0, 0.92, 0.62, M.white, 2.3, gy, 0.6));
  // woonkamer: bank, salontafel, tv-meubel
  const wk = lbl('begane-grond', 'woonkamer').at;
  gGround.add(box(2.4, 0.75, 0.95, M.sofa, wk[0] + 0.3, gy, wk[1] - 1.6));
  gGround.add(box(1.0, 0.42, 0.7, M.darkWood, wk[0] + 0.2, gy, wk[1] - 0.1));
  gGround.add(box(0.5, 0.55, 1.8, M.darkWood, 8.3, gy, wk[1]));
  // eetkamer: tafel
  const ek = lbl('begane-grond', 'eetkamer').at;
  gGround.add(box(1.8, 0.75, 0.95, M.darkWood, ek[0], gy, ek[1]));
  // bedden
  for (const id of ['slk-voor', 'slk-achter']) {
    const r = lbl('eerste', id); const [cx, cz] = centroid(r.poly);
    gFirst.add(box(1.8, 0.5, 2.1, M.fabric, cx + 0.3, fy, cz));
    gFirst.add(box(1.8, 0.9, 0.12, M.darkWood, cx + 0.3, fy, cz - 1.05));
  }
  // bad in de grote badkamer
  { const r = lbl('eerste', 'badkamer-2'); const xs = r.poly.map((p) => p[0]); const zs = r.poly.map((p) => p[1]);
    gFirst.add(box(0.8, 0.55, 1.75, M.white, Math.max(...xs) - 0.55, fy, (Math.min(...zs) + Math.max(...zs)) / 2)); }

  // ---------- ramen en deuren (aan de buitenkant) ----------
  const inside = (pt, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i]; const [xj, zj] = poly[j]; if ((zi > pt[1]) !== (zj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - zi)) / (zj - zi) + xi) c = !c; } return c; };
  function windowOn(a, b, t0, t1, yy, h, fl, outline) {
    // a-b: muurlijn; t0..t1: deel van de muur (0-1); het raam komt aan de buitenkant
    const dx = b[0] - a[0]; const dz = b[1] - a[1]; const len = Math.hypot(dx, dz);
    let nx = dz / len; let nz = -dx / len;
    const mid = [a[0] + dx * (t0 + t1) / 2, a[1] + dz * (t0 + t1) / 2];
    if (outline && inside([mid[0] + nx * 0.4, mid[1] + nz * 0.4], outline)) { nx = -nx; nz = -nz; }
    const cx = a[0] + dx * (t0 + t1) / 2 + nx * (WALL / 2 + 0.01); const cz = a[1] + dz * (t0 + t1) / 2 + nz * (WALL / 2 + 0.01);
    const w = len * (t1 - t0);
    const grp = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.06), M.trim);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.07), M.glass);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.06, 0.2), M.trim); sill.position.set(0, -h / 2 - 0.08, 0.06);
    const mull = new THREE.Mesh(new THREE.BoxGeometry(0.05, h, 0.09), M.trim);
    grp.add(frame, glass, sill, mull);
    grp.position.set(cx, yy + h / 2, cz);
    grp.rotation.y = -Math.atan2(dz, dx);
    fl.add(grp);
  }
  const o0 = floors['begane-grond'].outline; const o1 = floors.eerste.outline;
  // straatkant (voorgevel)
  windowOn(o1[4], o1[5], 0.18, 0.72, fy + 0.9, 1.4, gFirst, o1); // ouderslaapkamer
  windowOn(o1[6], o1[7], 0.25, 0.75, fy + 1.0, 0.9, gFirst, o1); // inloopkast boven de voordeur
  windowOn(o0[5], o0[6], 0.1, 0.9, gy + 0.6, 1.8, gGround, o0); // erker
  windowOn(o0[6], o0[7], 0.08, 0.92, gy + 0.6, 1.8, gGround, o0);
  windowOn(o0[7], o0[8], 0.1, 0.9, gy + 0.6, 1.8, gGround, o0);
  // voordeur
  { const a = o0[11]; const b = o0[10]; const g = new THREE.Group(); const d = new THREE.Mesh(new THREE.BoxGeometry(1.0, 2.2, 0.08), M.door); const glassD = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.6, 0.09), M.glass); glassD.position.set(0, 0.45, 0); g.add(d, glassD); g.position.set(a[0] + (b[0] - a[0]) * 0.45, gy + 1.1, a[1] + WALL / 2 + 0.03); gGround.add(g); }
  // achterkant
  windowOn(o0[0], o0[1], 0.2, 0.8, gy + 1.0, 1.0, gGround, o0); // keuken
  windowOn(o1[0], o1[1], 0.2, 0.8, fy + 0.9, 1.3, gFirst, o1); // slaapkamer achter
  windowOn(o1[2], o1[3], 0.2, 0.8, fy + 0.9, 1.3, gFirst, o1); // hobbykamer
  windowOn(o0[2], o0[3], 0.2, 0.55, gy, 2.2, gGround, o0); // openslaande deuren naar overkapping
  // linker zijgevel
  windowOn(o0[11], o0[0], 0.19, 0.29, gy + 1.2, 0.7, gGround, o0); // toilet
  windowOn(o1[0], o1[7], 0.36, 0.46, fy + 1.1, 0.8, gFirst, o1); // badkamer
  // overkapping met paal
  { const p = floors['begane-grond'].rooms.find((r) => r.id === 'overkapping').poly; const xs = p.map((q) => q[0]); const zs = p.map((q) => q[1]);
    const roofP = new THREE.Mesh(new THREE.BoxGeometry(Math.max(...xs) - Math.min(...xs) + 0.3, 0.16, Math.max(...zs) - Math.min(...zs) + 0.3), M.roof);
    roofP.position.set((Math.min(...xs) + Math.max(...xs)) / 2, gy + 2.75, (Math.min(...zs) + Math.max(...zs)) / 2 - 0.1); roofP.castShadow = true; gGround.add(roofP);
    gGround.add(box(0.15, 2.75, 0.15, M.trim, Math.max(...xs) - 0.1, gy, Math.min(...zs) + 0.05));
    gGround.add(flatMesh(p, BASE + 0.02, M.paver, 0.06)); }

  // ---------- dak (zadeldak, nok van voor naar achter; de rechter dakhelft is open) ----------
  const roofGroup = new THREE.Group();
  {
    const x0 = -0.35; const x1 = 9.23; const z0 = -0.35; const z1 = 14.15; const ridgeX = (x0 + x1) / 2; const rise = 4.1; const yb = eavesY;
    // linker dakvlak: buitenkant met pannen, binnenkant met houten beschot (zichtbaar aan de open kant)
    const slope = (inward) => {
      const A = [x0, yb, z0]; const B = [ridgeX, yb + rise, z0]; const C = [ridgeX, yb + rise, z1]; const D = [x0, yb, z1];
      const order = inward ? [A, B, C, A, C, D] : [A, C, B, A, D, C];
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(order.flat(), 3));
      const sl = Math.hypot(ridgeX - x0, rise) / 1.6;
      const uvOf = (P) => [(P[0] - x0) / (ridgeX - x0) * sl, (P[2] - z0) / 1.6];
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(order.flatMap(uvOf), 2));
      geo.computeVertexNormals();
      return geo;
    };
    const lm = new THREE.Mesh(slope(false), M.roof); lm.castShadow = true; lm.receiveShadow = true; roofGroup.add(lm);
    const inner = new THREE.Mesh(slope(true), M.roofIn); inner.position.set(0.06, -0.1, 0); inner.receiveShadow = true; roofGroup.add(inner);
    // topgevels voor en achter (baksteen)
    for (const z of [0.0, 13.76]) {
      const gs = new THREE.Shape(); gs.moveTo(0, 0); gs.lineTo(8.88, 0); gs.lineTo(ridgeX, rise - 0.1); gs.closePath();
      const geo = new THREE.ExtrudeGeometry(gs, { depth: WALL, bevelEnabled: false });
      const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 1.6, uv.getY(i) / 1.6);
      const gm = new THREE.Mesh(geo, M.brick); gm.position.set(0, yb, z - (z ? 0 : 0)); gm.castShadow = true; roofGroup.add(gm);
      // klein zolderraam in de topgevel
      const wg = new THREE.Group(); wg.add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, 0.06), M.trim)); const gl = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.75, 0.07), M.glass); wg.add(gl);
      wg.position.set(ridgeX, yb + 1.5, z ? z + WALL + 0.02 : -0.03); roofGroup.add(wg);
    }
    // nokbalk en witte boeidelen
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, z1 - z0 + 0.1), M.roof); ridge.position.set(ridgeX, yb + rise, (z0 + z1) / 2); roofGroup.add(ridge);
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, z1 - z0), M.trim); fascia.position.set(x0, yb - 0.05, (z0 + z1) / 2); roofGroup.add(fascia);
    // schoorsteen
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.6, 0.6), M.brick); ch.position.set(ridgeX - 0.9, yb + rise - 0.2, 3.2); ch.castShadow = true; roofGroup.add(ch);
    // witte band onder de dakgoot rondom
    for (const [a, b] of [[[0, 0], [8.88, 0]], [[0, 0], [0, 13.76]]]) { const fb = wallBetween(a, b, yb - 0.25, 0.25, WALL + 0.06, M.trim); roofGroup.add(fb); }
  }
  root.add(roofGroup);

  // ---------- garage ----------
  {
    const gfl = floors.garage; const gz = new THREE.Group();
    gz.add(flatMesh(gfl.rooms[0].poly, BASE, M.stone, 0.06));
    const pts = gfl.outline;
    for (let i = 0; i < pts.length; i++) gz.add(wallBetween(pts[i], pts[(i + 1) % pts.length], BASE, gfl.height, WALL, M.brick));
    // garagedeur aan de kant van de oprit
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.1, 2.4), M.door); door.position.set(10.2 - WALL / 2 - 0.03, BASE + 1.05, -2.15); gz.add(door);
    for (let i = 1; i < 6; i++) { const ln = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.02, 2.4), M.trim); ln.position.set(10.2 - WALL / 2 - 0.04, BASE + i * 0.35, -2.15); gz.add(ln); }
    // schilddak
    const hx0 = 9.95; const hx1 = 17.1; const hz0 = -3.85; const hz1 = -0.48; const hy = BASE + gfl.height; const hr = 1.5;
    const geo = new THREE.BufferGeometry();
    const P = [[hx0, hy, hz0], [hx1, hy, hz0], [hx1, hy, hz1], [hx0, hy, hz1], [hx0 + 1.7, hy + hr, (hz0 + hz1) / 2], [hx1 - 1.7, hy + hr, (hz0 + hz1) / 2]];
    const tri = [0, 4, 5, 0, 5, 1, 1, 5, 2, 2, 5, 4, 2, 4, 3, 3, 4, 0];
    const pos = []; const uvs = [];
    for (const i of tri) { pos.push(...P[i]); uvs.push(P[i][0] / 1.6, (P[i][2] + P[i][1]) / 1.6); }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); geo.computeVertexNormals();
    M.roofBoth.map = M.roof.map; const rm = new THREE.Mesh(geo, M.roofBoth); rm.castShadow = true; gz.add(rm);
    gz.traverse((m) => { if (m.isMesh) pickables.push([m, 'garage']); });
    root.add(gz);
  }

  // ---------- apparaten als lichtpuntjes ----------
  const devGroup = new THREE.Group(); root.add(devGroup);
  const glowTex = canvasTex(64, 64, (gg, w) => { const r = gg.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); r.addColorStop(0, 'rgba(255,210,140,1)'); r.addColorStop(0.35, 'rgba(255,180,90,.55)'); r.addColorStop(1, 'rgba(255,160,60,0)'); gg.fillStyle = r; gg.fillRect(0, 0, w, w); });
  const lampLights = [];
  function floorBaseY(fid) {
    if (fid === 'garage' || fid === 'buiten') return BASE;
    if (fid === 'kelder') return BASE - 2.4;
    return levelY[fid] + SLAB;
  }
  function setDevices(list) {
    devGroup.clear(); lampLights.length = 0;
    for (const d of list) {
      if (d.floor === 'kelder') continue;
      const yb = floorBaseY(d.floor);
      const on = d.on; const isLight = d.kind === 'light';
      const yy = yb + (isLight ? (floors[d.floor] && floors[d.floor].height ? floors[d.floor].height - 0.25 : 1.2) : 0.9);
      const dot = new THREE.Mesh(new THREE.SphereGeometry(isLight ? 0.11 : 0.08, 12, 10), new THREE.MeshStandardMaterial({ color: on ? '#ffd27a' : '#cfd6db', emissive: on ? '#ffb340' : '#000000', emissiveIntensity: on ? 2.2 : 0 }));
      dot.position.set(d.x, yy, d.z); devGroup.add(dot);
      if (on && isLight) {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending }));
        sp.scale.set(1.3, 1.3, 1); sp.position.copy(dot.position); devGroup.add(sp);
        lampLights.push(dot.position.clone());
      }
    }
    // maximaal 6 echte lichtbronnen (zwaar op een iPad), verdeeld over de aan-lampen
    const step = Math.max(1, Math.ceil(lampLights.length / 6));
    for (let i = 0; i < lampLights.length; i += step) {
      const pl = new THREE.PointLight('#ffb86b', 2.2, 5.5, 2); pl.position.copy(lampLights[i]).add(new THREE.Vector3(0, -0.3, 0)); devGroup.add(pl);
    }
    requestRender();
  }

  // ---------- camera en besturing (zelf gebouwd: slepen = draaien, knijpen/scrollen = zoomen) ----------
  const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 200);
  const target = new THREE.Vector3(7.8, 3.0, 6.0);
  let theta = 0.78; let phi = 1.0; let dist = 33; // vanaf rechtsvoor, open kant in beeld
  let auto = opts.autoRotate !== false; let lastInteract = 0; let zoomed = false;
  function placeCamera() {
    camera.position.set(target.x + dist * Math.sin(phi) * Math.sin(theta), target.y + dist * Math.cos(phi), target.z + dist * Math.sin(phi) * Math.cos(theta));
    camera.lookAt(target);
  }
  function resize() {
    const w = container.clientWidth || 600; const h = container.clientHeight || 400;
    renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%';
    camera.aspect = w / h; camera.updateProjectionMatrix();
    // smal scherm (telefoon): verder weg zodat het hele huis in beeld past
    if (!zoomed) { dist = 33 * Math.max(1, Math.pow(1.9 / camera.aspect, 0.85)); placeCamera(); }
    requestRender();
  }
  const el = renderer.domElement;
  el.style.touchAction = 'none'; el.style.cursor = 'grab'; el.style.display = 'block';
  const pointers = new Map(); let downAt = null; let moved = 0; let pinch0 = null;
  el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]); downAt = [e.clientX, e.clientY, Date.now()]; moved = 0; if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch0 = [Math.hypot(a[0] - b[0], a[1] - b[1]), dist]; } el.style.cursor = 'grabbing'; lastInteract = Date.now(); });
  el.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) { hover(e); return; }
    const p = pointers.get(e.pointerId); const dx = e.clientX - p[0]; const dy = e.clientY - p[1]; pointers.set(e.pointerId, [e.clientX, e.clientY]);
    moved += Math.abs(dx) + Math.abs(dy); lastInteract = Date.now();
    if (pointers.size === 2 && pinch0) { const [a, b] = [...pointers.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]); dist = Math.max(16, Math.min(90, pinch0[1] * pinch0[0] / Math.max(1, d))); zoomed = true; }
    else { theta -= dx * 0.006; phi = Math.max(0.35, Math.min(1.45, phi - dy * 0.004)); }
    placeCamera(); requestRender();
  });
  const up = (e) => {
    pointers.delete(e.pointerId); if (pointers.size < 2) pinch0 = null; el.style.cursor = 'grab';
    if (downAt && moved < 8 && Date.now() - downAt[2] < 600 && pointers.size === 0) pick(e);
    downAt = null;
  };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); pinch0 = null; });
  el.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.max(16, Math.min(90, dist * (1 + Math.sign(e.deltaY) * 0.08))); zoomed = true; lastInteract = Date.now(); placeCamera(); requestRender(); }, { passive: false });

  const ray = new THREE.Raycaster(); const ndc = new THREE.Vector2();
  function hitFloor(e) {
    const r = el.getBoundingClientRect(); ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(pickables.map((p) => p[0]), false);
    if (!hits.length) return null;
    const hit = pickables.find((p) => p[0] === hits[0].object);
    return hit ? hit[1] : null;
  }
  function pick(e) { const f = hitFloor(e); if (opts.onPick) opts.onPick(f || 'begane-grond'); }
  let hoverFloor = null;
  function hover(e) { const f = hitFloor(e); if (f !== hoverFloor) { hoverFloor = f; el.style.cursor = f ? 'pointer' : 'grab'; if (opts.onHover) opts.onHover(f); } }

  // tekenen: alleen als het nodig is (draaien of een wijziging), zuinig op de iPad
  let raf = null; let needs = true; let visible = true; let last = performance.now();
  function requestRender() { needs = true; if (!raf && visible) raf = requestAnimationFrame(loop); }
  function loop(t) {
    raf = null;
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    const idle = Date.now() - lastInteract > 6000;
    if (auto && idle) { theta += dt * 0.08; placeCamera(); needs = true; }
    if (needs) { renderer.render(scene, camera); needs = false; }
    if (visible && (auto || needs)) raf = requestAnimationFrame(loop);
  }
  const io = new IntersectionObserver((ents) => { visible = ents.some((x) => x.isIntersecting) && !document.hidden; if (visible) requestRender(); });
  io.observe(container);
  const onVis = () => { visible = !document.hidden; if (visible) requestRender(); };
  document.addEventListener('visibilitychange', onVis);
  const ro = new ResizeObserver(resize); ro.observe(container);
  placeCamera(); resize();

  return {
    setDevices,
    setAutoRotate(v) { auto = v; requestRender(); },
    destroy() { io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', onVis); if (raf) cancelAnimationFrame(raf); renderer.dispose(); el.remove(); },
  };
}

// Plattegrond op papier (lijnentekening) als textuur voor het "blauwdruk"-vel naast het huis
function drawPlanTexture(fl) {
  return canvasTex(512, 704, (g, w, h) => {
    g.fillStyle = '#efe6d6'; g.fillRect(0, 0, w, h);
    const xs = fl.outline.map((p) => p[0]); const zs = fl.outline.map((p) => p[1]);
    const sc = Math.min((w - 60) / (Math.max(...xs) - Math.min(...xs)), (h - 60) / (Math.max(...zs) - Math.min(...zs)));
    const P = ([x, z]) => [30 + (x - Math.min(...xs)) * sc, 30 + (z - Math.min(...zs)) * sc];
    g.strokeStyle = '#3d3a36'; g.lineWidth = 7; g.beginPath(); fl.outline.forEach((p, i) => { const [x, y] = P(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = '#6d675f';
    for (const r of fl.rooms) { if (!r.poly || r.outside) continue; g.beginPath(); r.poly.forEach((p, i) => { const [x, y] = P(p); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.stroke(); }
    g.fillStyle = '#5b554d'; g.font = '16px Inter, sans-serif'; g.textAlign = 'center';
    for (const r of fl.rooms) { if (!r.name || r.outside) continue; const c = r.at || r.poly.reduce((a, p) => [a[0] + p[0] / r.poly.length, a[1] + p[1] / r.poly.length], [0, 0]); const [x, y] = P(c); g.fillText(r.name, x, y); }
  });
}
