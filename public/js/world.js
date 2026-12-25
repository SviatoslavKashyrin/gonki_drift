// Сцена: небо, свет, трасса, ограждения, деревья.
import * as THREE from 'three';

export const SUN = new THREE.Vector3(-.62, .42, .5).normalize();
const HAZE = '#e9b98c';

function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }

function noiseTexture(base, spread, size, extra) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'), img = g.createImageData(size, size), r = rng(7);
  for (let i = 0; i < size * size; i++) {
    const n = (r() - .5) * spread + (r() > .985 ? spread * .6 : 0);
    for (let k = 0; k < 3; k++) img.data[i * 4 + k] = base[k] + n;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0); extra?.(g, size, r);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Лента вдоль трассы между смещениями o1 (левее) и o2; высоты y1, y2. */
function ribbon(track, o1, o2, y1, y2, { from = 0, to = track.n, uv = 8, color } = {}) {
  const pos = [], uvs = [], col = [], idx = [], c = new THREE.Color();
  for (let i = from; i <= to; i++) {
    const p = track.pts[i % track.n], s = i * track.ds;
    for (const [o, y] of [[o1, y1], [o2, y2]]) {
      pos.push(p.x + p.tz * o, y, p.z - p.tx * o);
      uvs.push(y1 === y2 ? o / uv : y / uv, s / uv);
      if (color) { c.set(color(i)); col.push(c.r, c.g, c.b); }
    }
    if (i < to) { const a = (i - from) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (color) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  if (color) { // чёткая граница цветов: у каждого отрезка свои вершины
    g = g.toNonIndexed(); const a = g.attributes.color;
    for (let k = 0; k < a.count; k += 6) for (let q = 1; q < 6; q++) a.setXYZ(k + q, a.getX(k), a.getY(k), a.getZ(k));
  }
  g.computeVertexNormals();
  return g;
}

export function buildWorld(scene, track) {
  const world = new THREE.Group(); scene.add(world);
  scene.fog = new THREE.Fog(HAZE, 140, 640);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: SUN }, haze: { value: new THREE.Color(HAZE) } },
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 sun, haze;
      void main(){ vec3 v = normalize(d); float h = max(v.y, 0.);
        vec3 c = mix(haze, vec3(.20,.34,.56), pow(smoothstep(0., .75, h), .6));
        float s = max(dot(v, sun), 0.);
        c += vec3(1.,.62,.3) * (pow(s, 8.) * .28 + pow(s, 90.) * .4) + vec3(1.,.9,.7) * smoothstep(.9994, .9998, s) * 4.;
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -10; world.add(sky);

  const hemi = new THREE.HemisphereLight('#bcd0ea', '#6d6242', 1.1); world.add(hemi);
  const sun = new THREE.DirectionalLight('#ffd9a8', 3.4);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .03;
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 260 });
  world.add(sun, sun.target);

  const flat = (geo, mat, layer) => {
    Object.assign(mat, { polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 4 });
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = layer; world.add(m); return m;
  };
  const grassT = noiseTexture([112, 118, 66], 34, 256, (g, s, r) => {
    for (let i = 0; i < 1400; i++) { g.strokeStyle = `rgba(${r() > .5 ? '150,142,82' : '70,86,44'},.35)`; const x = r() * s, y = r() * s; g.beginPath(); g.moveTo(x, y); g.lineTo(x + r() * 4 - 2, y - 5); g.stroke(); }
  });
  grassT.repeat.set(260, 260);
  const ground = flat(new THREE.PlaneGeometry(1600, 1600).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: grassT, roughness: 1 }), 0);
  ground.position.y = -.03;

  const w = track.half, asphalt = noiseTexture([74, 75, 78], 30, 512, (g, s, r) => {
    for (let i = 0; i < 26; i++) { g.fillStyle = r() > .5 ? 'rgba(20,20,22,.05)' : 'rgba(130,130,132,.04)'; g.fillRect(r() * s, 0, 8 + r() * 50, s); }
  });
  flat(ribbon(track, w, -w, 0, 0), new THREE.MeshStandardMaterial({ map: asphalt, roughness: .93 }), 1);
  const lineM = () => new THREE.MeshStandardMaterial({ color: '#dcdad2', roughness: .8 });
  for (const s of [1, -1]) flat(ribbon(track, s * (w - .35) + .08, s * (w - .35) - .08, .004, .004), lineM(), 3);

  // Поребрики в поворотах, с двух сторон
  const kerb = i => (i % 2 ? '#c8402a' : '#ece9e0');
  if (track.id === 'ring') {
    let from = -1;
    for (let i = 0; i <= track.n; i++) {
      const bend = i < track.n && Math.abs(track.pts[i].k) > .009;
      if (bend && from < 0) from = i;
      if (!bend && from >= 0) {
        if (i - from > 5) for (const s of [1, -1]) {
          const a = s * w, b = s * (w + .8);
          flat(ribbon(track, Math.max(a, b), Math.min(a, b), .006, .006, { from, to: i, color: kerb }), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8 }), 2);
        }
        from = -1;
      }
    }
  } else for (const s of [1, -1]) flat(ribbon(track, Math.max(s * w, s * (w + .8)), Math.min(s * w, s * (w + .8)), .006, .006, { color: kerb }), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .8 }), 2);

  // Бетонный отбойник. Толщина уходит наружу, лицевая грань стоит ровно на границе физики
  const W = track.wall, T = .35, H = .95;
  const wallM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85, side: THREE.DoubleSide });
  const panel = i => (Math.floor(i / 3) % 4 === 0 ? '#c8402a' : '#cfcbc0');
  for (const s of [1, -1]) for (const [a, b, y1, y2] of [[W, W, 0, H], [W, W + T, H, H], [W + T, W + T, H, 0]]) {
    const m = new THREE.Mesh(ribbon(track, s * a, s * b, y1, y2, { color: panel }), wallM);
    m.castShadow = m.receiveShadow = true; world.add(m);
  }

  // Стартовая линия и арка
  const st = track.pts[8 % track.n], yaw = Math.atan2(st.tx, st.tz);
  const chk = document.createElement('canvas'); chk.width = 64; chk.height = 8;
  const cg = chk.getContext('2d');
  for (let x = 0; x < 16; x++) for (let y = 0; y < 2; y++) { cg.fillStyle = (x + y) % 2 ? '#111' : '#eee'; cg.fillRect(x * 4, y * 4, 4, 4); }
  const chkT = new THREE.CanvasTexture(chk); chkT.magFilter = THREE.NearestFilter; chkT.colorSpace = THREE.SRGBColorSpace;
  const line = flat(new THREE.PlaneGeometry(w * 2, 1.4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: chkT, roughness: .8 }), 4);
  line.position.set(st.x, .008, st.z); line.rotation.y = yaw;
  if (track.id === 'ring') {
    const gate = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: '#33383e', metalness: .5, roughness: .5 });
    const part = (a, b, c, mat, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), mat); m.position.set(x, y, 0); m.castShadow = true; gate.add(m); };
    for (const s of [-1, 1]) part(.5, 7, .5, steel, s * (W + .8), 3.5);
    const sign = document.createElement('canvas'); sign.width = 1024; sign.height = 80;
    const g = sign.getContext('2d'); g.fillStyle = '#f0b429'; g.fillRect(0, 0, 1024, 80); g.fillStyle = '#16191d'; g.font = '700 58px Bahnschrift, Arial'; g.textAlign = 'center'; g.fillText('ДРИФТ ГАЗ', 512, 60);
    const signT = new THREE.CanvasTexture(sign); signT.colorSpace = THREE.SRGBColorSpace;
    part((W + 1) * 2, 1.7, .6, new THREE.MeshStandardMaterial({ map: signT, roughness: .6 }), 0, 7);
    gate.position.set(st.x, 0, st.z); gate.rotation.y = yaw; world.add(gate);
  }

  // Деревья и столбы света: одинаковые у всех игроков
  const r = rng(42), xs = track.pts.map(p => p.x), zs = track.pts.map(p => p.z), pad = 130, trees = [];
  const [x0, x1, z0, z1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...zs) - pad, Math.max(...zs) + pad];
  for (let k = 0; k < 6000 && trees.length < 1100; k++) {
    const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0);
    if (track.nearest(x, z).dist > W + 5) trees.push([x, z, .7 + r() * .9, r() * 6.28, r()]);
  }
  const trunk = new THREE.CylinderGeometry(.13, .2, 2, 6).translate(0, 1, 0);
  const pine = [[1.9, 3.2, 2.9], [1.5, 2.8, 4.6], [1, 2.4, 6.2]].map(([a, h, y]) => new THREE.ConeGeometry(a, h, 8).translate(0, y, 0));
  const leaf = new THREE.IcosahedronGeometry(2.1, 1).scale(1, 1.25, 1).translate(0, 4.4, 0);
  const inst = (geo, color, list, tint) => {
    const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true }), list.length);
    const o = new THREE.Object3D(), c = new THREE.Color();
    list.forEach(([x, z, s, a, h], i) => {
      o.position.set(x, 0, z); o.scale.setScalar(s); o.rotation.y = a; o.updateMatrix(); m.setMatrixAt(i, o.matrix);
      if (tint) m.setColorAt(i, c.setHSL(tint[0] + h * tint[1], tint[2], .75 + h * .2));
    });
    m.castShadow = true; m.receiveShadow = true; world.add(m);
  };
  const pines = trees.filter(t => t[4] < .62), leafy = trees.filter(t => t[4] >= .62);
  inst(trunk, '#5a4632', trees);
  for (const g of pine) inst(g, '#4d6a3e', pines, [.22, .1, .3]);
  inst(leaf, '#b98a3c', leafy, [.05, .12, .6]);

  // Дальние холмы
  const hills = [], hi = [], c = [(x0 + x1) / 2, (z0 + z1) / 2];
  for (let i = 0; i <= 90; i++) {
    const a = i / 90 * Math.PI * 2, h = 38 + 20 * Math.sin(a * 3 + 1) + 13 * Math.sin(a * 7) + 6 * Math.sin(a * 17);
    hills.push(c[0] + Math.cos(a) * 520, -2, c[1] + Math.sin(a) * 520, c[0] + Math.cos(a) * 600, h, c[1] + Math.sin(a) * 600);
    if (i < 90) hi.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hills, 3)); hg.setIndex(hi);
  world.add(new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ color: '#a98468', side: THREE.DoubleSide, fog: false })));

  return {
    follow(p, cam) {
      sky.position.copy(cam);
      const q = v => Math.round(v / 2) * 2; // тени не дрожат при движении
      sun.target.position.set(q(p.x), 0, q(p.z)); sun.position.copy(sun.target.position).addScaledVector(SUN, 130);
    },
    dispose() { world.removeFromParent(); world.traverse(o => { o.geometry?.dispose(); if (o.material) [o.material].flat().forEach(m => { m.map?.dispose(); m.dispose(); }); }); sun.shadow.map?.dispose(); },
  };
}
