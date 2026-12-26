// Неоновый город: мокрый асфальт с отражениями, пальмы, вывески, неоновые арки и дождь.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../shared/track.ts';
import { GRID, house, placeHouses, within, type Block } from './city.ts';
import { disposeGroup, noiseTexture, ribbon, rng, type World } from './scenery.ts';
import { additive, beside, canvas, instances, lampLights, startLine, turnArrows, type Lamp, type Spot } from './street.ts';

const HAZE = '#2a0f45', PINK = '#ff2fa8', CYAN = '#19e3ff', VIOLET = '#9a4bff', ORANGE = '#ff8a2b', LIME = '#5dffb0';
const NEON = [PINK, CYAN, VIOLET, ORANGE, PINK, CYAN, LIME];
const SIGNS: [string, string][] = [['МОТЕЛЬ МАЯК', PINK], ['ЛАПША 24', ORANGE], ['КИБЕРКАФЕ', CYAN], ['НОЧНОЙ КЛУБ', VIOLET], ['ТЮНИНГ', LIME], ['ドリフト', PINK], ['АРКАДА', CYAN], ['КАРАОКЕ', ORANGE], ['ПАЛЬМА', LIME], ['夜の街', VIOLET]];

/** Тёмная стена и светящиеся окна холодных и розовых тонов. */
function windows() {
  const r = rng(21), px = 32, size = GRID * px, cells = Array.from({ length: GRID * GRID }, () => (r() > .4 ? '' : ['#ff7ad0', '#6fe8ff', '#b58bff', '#ffd08a', '#dfe6ff'][Math.floor(r() * 5)]));
  const each = (fn: (x: number, y: number, light: string) => void) => cells.forEach((c, i) => fn(i % GRID * px, Math.floor(i / GRID) * px, c));
  return {
    wall: canvas(size, size, g => {
      g.fillStyle = '#5a5470'; g.fillRect(0, 0, size, size);
      each((x, y) => { g.fillStyle = `rgba(0,0,0,${.05 + r() * .15})`; g.fillRect(x, y, px, px); g.fillStyle = '#14101f'; g.fillRect(x + 4, y + 8, 24, 16); });
    }, true),
    glow: canvas(size, size, g => {
      g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
      each((x, y, light) => { if (!light) return; g.globalAlpha = .35 + r() * .6; g.fillStyle = light; g.fillRect(x + 4, y + 8, 24, 16); g.globalAlpha = 1; });
    }, true),
  };
}

/** Геометрия с одним цветом на все вершины, чтобы склеить её с другими. */
function dyed(g: THREE.BufferGeometry, color: string, power = 1.7) {
  const c = new THREE.Color(color).multiplyScalar(power), n = g.attributes.position.count;
  g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => c.toArray()).flat(), 3)); return g;
}
const onHouse = (g: THREE.BufferGeometry, b: Block) => g.rotateY(b.yaw).translate(b.x, 0, b.z);

/** Плакаты на стенах: закат с пальмами, сетка с горами, название игры. */
const posters = () => canvas(1024, 512, g => {
  const sky = (x: number, a: string, b: string) => { const l = g.createLinearGradient(0, 0, 0, 512); l.addColorStop(0, a); l.addColorStop(1, b); g.fillStyle = l; g.fillRect(x, 0, 512, 512); };
  sky(0, '#2b0a5c', '#ff4f9a');
  const sun = g.createLinearGradient(0, 110, 0, 400); sun.addColorStop(0, '#ffe45e'); sun.addColorStop(1, '#ff2f8f'); g.fillStyle = sun; g.beginPath(); g.arc(256, 260, 150, 0, 7); g.fill();
  g.fillStyle = '#d63f95'; for (let i = 0; i < 6; i++) g.fillRect(90, 270 + i * 24, 332, 4 + i * 2);
  g.fillStyle = g.strokeStyle = '#12051f'; g.lineCap = 'round';
  for (const [x, h] of [[110, 300], [400, 360]]) {
    g.lineWidth = 13; g.beginPath(); g.moveTo(x, 512); g.quadraticCurveTo(x + 24, 400, x + 8, 512 - h); g.stroke(); g.lineWidth = 11;
    for (let k = 0; k < 7; k++) { const a = Math.PI * (1.08 + k / 6 * .84), ex = x + 8 + Math.cos(a) * 100, ey = 512 - h + Math.sin(a) * 45 + 38; g.beginPath(); g.moveTo(x + 8, 512 - h); g.quadraticCurveTo(x + 8 + Math.cos(a) * 60, 512 - h - 46, ex, ey); g.stroke(); }
  }
  sky(512, '#080418', '#3a0f6e');
  g.strokeStyle = CYAN; g.lineWidth = 3; g.shadowColor = CYAN; g.shadowBlur = 10;
  g.beginPath(); g.rect(512, 0, 512, 512); g.clip();
  for (let i = -12; i <= 12; i++) { g.beginPath(); g.moveTo(768 + i * 18, 330); g.lineTo(768 + i * 110, 512); g.stroke(); }
  for (let i = 0; i < 7; i++) { const y = 330 + i * i * 4.8; g.beginPath(); g.moveTo(512, y); g.lineTo(1024, y); g.stroke(); }
  g.textAlign = 'center'; g.shadowBlur = 24; g.shadowColor = g.fillStyle = PINK; g.font = '700 italic 118px Bahnschrift, Arial'; g.fillText('ДРИФТ', 768, 160); g.shadowColor = g.fillStyle = CYAN; g.fillText('ГАЗ', 768, 278);
});

export function buildNeon(scene: THREE.Scene, track: Track): World {
  const world = new THREE.Group(), mirror = new THREE.Group(), r = rng(91), W = track.wall, w = track.half; scene.add(world); world.add(mirror);
  scene.fog = new THREE.Fog(HAZE, 40, 330); scene.environmentIntensity = .22;
  mirror.scale.y = -1; mirror.position.y = -.05; // перевёрнутая копия огней под полупрозрачной дорогой = отражения в лужах
  const add = <T extends THREE.Object3D>(o: T, reflect = false) => { world.add(o); if (reflect) mirror.add(o.clone()); return o; };
  const flat = (g: THREE.BufferGeometry, m: THREE.Material, layer: number) => { Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 4 }); const o = add(new THREE.Mesh(g, m)); o.receiveShadow = true; o.renderOrder = layer; return o; };

  // Небо: сиреневая дымка, звёзды и полосатое солнце в конце стартовой прямой
  const sky = add(new THREE.Mesh(new THREE.SphereGeometry(800, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { low: { value: new THREE.Color(HAZE) } },
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 low;
      float hash(vec3 p){ p = fract(p * .3183 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      void main(){ vec3 v = normalize(d); float h = max(v.y, 0.);
        vec3 c = mix(low + vec3(.10,.0,.07), vec3(.035,.010,.095), smoothstep(0., .35, h)); c = mix(c, vec3(.004,.003,.022), smoothstep(.3, .9, h));
        vec3 s = normalize(vec3(.12, .24, 1.)); vec2 q = vec2(v.x / max(v.z, .01) - s.x / s.z, v.y / max(v.z, .01) - s.y / s.z) / .19;
        float disc = v.z > 0. ? 1. - smoothstep(.97, 1., length(q)) : 0.;
        float gap = q.y < .25 ? step(.30 + .35 * (.25 - q.y), fract(q.y * 5.5)) : 1.;
        c = mix(c, mix(vec3(1.,.06,.42), vec3(1.,.72,.12), smoothstep(-.8, .9, q.y)) * 1.1, disc * gap);
        if (v.z > 0.) c += vec3(.5,.04,.30) * exp(-length(q) * 1.5) * .5;
        vec3 g = floor(v * 330.); c += (1. - disc) * step(.9985, hash(g)) * smoothstep(.12, .5, h) * vec3(.7,.75,1.) * .8;
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })));
  sky.renderOrder = -10;
  add(new THREE.HemisphereLight('#8a6cff', '#5a1a58', 1));
  const moon = add(new THREE.DirectionalLight('#a58cff', .9)), from = new THREE.Vector3(.35, .8, -.4).normalize(); add(moon.target);
  moon.castShadow = true; moon.shadow.mapSize.set(1024, 1024); moon.shadow.bias = -.0004; moon.shadow.normalBias = .04;
  Object.assign(moon.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 220 });

  // Дорога рисуется раньше земли и закрывает её, поэтому сквозь асфальт видны только отражения. В лужах он прозрачнее
  const roadT = noiseTexture([40, 38, 50], 20, 512, (g, s, q) => {
    g.globalCompositeOperation = 'destination-out'; g.filter = 'blur(9px)'; g.fillStyle = 'rgba(0,0,0,.1)'; g.fillRect(-20, -20, s + 40, s + 40);
    for (let i = 0; i < 18; i++) {
      const x = q() * s, y = q() * s, rx = 16 + q() * 46, ry = 26 + q() * 80; g.fillStyle = `rgba(0,0,0,${.12 + q() * .3})`;
      for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) { g.beginPath(); g.ellipse(x + dx, y + dy, rx, ry, 0, 0, 7); g.fill(); }
    }
    g.filter = 'none'; g.globalCompositeOperation = 'source-over';
  });
  flat(ribbon(track, w, -w, 0, 0, { uv: 18 }), new THREE.MeshStandardMaterial({ map: roadT, roughness: .42, transparent: true }), 1);
  const slab = noiseTexture([58, 52, 74], 14, 256, (g, s) => { g.strokeStyle = 'rgba(12,8,22,.55)'; g.lineWidth = 2; for (let i = 0; i <= 4; i++) { g.strokeRect(i * s / 4, -4, s / 4, s + 8); g.strokeRect(-4, i * s / 4, s + 8, s / 4); } }); slab.repeat.set(230, 230);
  const ground = flat(new THREE.PlaneGeometry(1500, 1500).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: slab, roughness: .5, transparent: true, opacity: .94 }), 0); ground.position.y = -.03; ground.renderOrder = 2;

  // Разметка светится: края разного цвета, посередине пунктир
  const line = (o: number, half: number, color: (i: number) => string, opacity = 1) => flat(ribbon(track, o + half, o - half, .004, .004, { color }), new THREE.MeshBasicMaterial({ vertexColors: true, opacity, ...additive }), 3);
  line(w - .3, .09, () => CYAN); line(.3 - w, .09, () => PINK); line(0, .07, i => (i % 8 < 4 ? '#c8b6ff' : '#000'), .5);

  // Ограждение: чёрный бетон, неоновая трубка сверху и её свет на асфальте
  const concrete = new THREE.MeshStandardMaterial({ color: '#1b1726', roughness: .6, side: THREE.DoubleSide }), H = .95;
  for (const s of [1, -1]) {
    const tone = s > 0 ? CYAN : PINK;
    for (const [a, b, y1, y2] of [[W, W, 0, H], [W, W + .35, H, H], [W + .35, W + .35, H, 0]]) { const m = add(new THREE.Mesh(ribbon(track, s * a, s * b, y1, y2), concrete)); m.receiveShadow = m.castShadow = true; }
    add(new THREE.Mesh(ribbon(track, s * (W - .02), s * (W - .02), .66, .78), new THREE.MeshBasicMaterial({ color: new THREE.Color(tone).multiplyScalar(1.9), side: THREE.DoubleSide })), true);
    for (const [near, far, y, up] of [[W, W - 4.5, .006, .006], [W - .03, W - .03, .72, 0]]) {
      const g = ribbon(track, s * (s > 0 ? near : far), s * (s > 0 ? far : near), s > 0 ? y : up, s > 0 ? up : y), c = new THREE.Color(tone), n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) if ((i % 2 === 0) === (s > 0)) col.set([c.r, c.g, c.b], i * 3); // яркая кромка у стены, дальше темнота
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, opacity: .34, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -20, ...additive })); m.renderOrder = 5; world.add(m);
    }
  }

  // Башни с окнами и неоновыми рёбрами
  const houses = placeHouses(track, 1.7), { wall, glow } = windows(), tints = ['#6a6288', '#4d5a80', '#75557f', '#514a6e'].map(c => new THREE.Color(c));
  add(new THREE.Mesh(mergeGeometries(houses.map(b => house(b, tints[Math.floor(r() * tints.length)], r))), new THREE.MeshLambertMaterial({ map: wall, vertexColors: true, emissive: '#fff', emissiveMap: glow, emissiveIntensity: 1.1 })), true);
  const tubes: THREE.BufferGeometry[] = [], boards: THREE.BufferGeometry[] = [], art: THREE.BufferGeometry[] = [];
  const bar = (b: Block, sx: number, sy: number, sz: number, x: number, y: number, z: number, c: string) => tubes.push(onHouse(dyed(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), c), b));
  for (const b of houses) {
    const c = NEON[Math.floor(r() * NEON.length)], c2 = NEON[Math.floor(r() * NEON.length)], x = b.w / 2, z = b.d / 2, style = r();
    if (style < .7) { bar(b, b.w + .4, .22, .22, 0, b.h, z + .1, c); bar(b, b.w + .4, .22, .22, 0, b.h, -z - .1, c); bar(b, .22, .22, b.d, x + .1, b.h, 0, c); bar(b, .22, .22, b.d, -x - .1, b.h, 0, c); }
    if (style > .35) for (const s of [1, -1]) bar(b, .2, b.h, .2, s * (x + .08), b.h / 2, z + .08, c2);
    if (!b.front) continue;
    if (r() < .75) { // вывеска в светящейся рамке
      const k = Math.floor(r() * SIGNS.length), g = new THREE.PlaneGeometry(10, 2.5), uv = g.attributes.uv, at = (r() - .5) * Math.max(0, b.w - 11);
      for (let i = 0; i < 4; i++) uv.setY(i, 1 - (k + 1 - uv.getY(i)) / SIGNS.length);
      boards.push(onHouse(g.translate(at, 5, z + .3), b));
      for (const y of [3.65, 6.35]) bar(b, 10.4, .12, .12, at, y, z + .3, SIGNS[k][1]);
    }
    if (b.h > 19 && r() < .6) {
      const k = r() < .5 ? 0 : 1, g = new THREE.PlaneGeometry(9, 9), uv = g.attributes.uv; for (let i = 0; i < 4; i++) uv.setX(i, (uv.getX(i) + k) / 2);
      art.push(onHouse(g.translate(0, 13, z + .3), b));
      for (const y of [8.4, 17.6]) bar(b, 9.4, .14, .14, 0, y, z + .3, k ? CYAN : PINK);
    }
  }
  const signT = canvas(512, SIGNS.length * 128, g => {
    g.fillStyle = '#0a0614'; g.fillRect(0, 0, 512, SIGNS.length * 128); g.textAlign = 'center'; g.font = '700 italic 74px Bahnschrift, Arial';
    SIGNS.forEach(([t, c], i) => { g.shadowColor = c; g.shadowBlur = 26; g.fillStyle = c; for (let k = 0; k < 2; k++) g.fillText(t, 256, i * 128 + 90, 480); g.shadowBlur = 0; g.globalAlpha = .55; g.fillStyle = '#fff'; g.fillText(t, 256, i * 128 + 90, 480); g.globalAlpha = 1; });
  });
  if (boards.length) add(new THREE.Mesh(mergeGeometries(boards), new THREE.MeshBasicMaterial({ map: signT, color: '#fff' })), true);
  if (art.length) add(new THREE.Mesh(mergeGeometries(art), new THREE.MeshBasicMaterial({ map: posters(), color: '#d8d0e8' })), true);

  // Неоновые арки над прямыми
  let since = 60;
  for (let i = 14; i < track.n - 10; i++) {
    since += track.ds; if (since < 130 || Math.abs(track.pts[i].k) > .004) continue; since = 0;
    const p = beside(track, i, 0);
    [PINK, CYAN, VIOLET].forEach((c, k) => {
      const R = W + 1 - k * .35, q = beside(track, i + k * 2, 0);
      tubes.push(dyed(new THREE.TorusGeometry(R, .13, 6, 40, Math.PI).scale(1, .62, 1).rotateY(p.yaw).translate(q.x, 0, q.z).toNonIndexed(), c));
    });
  }
  // Трубки домов и арок одной сеткой
  add(new THREE.Mesh(mergeGeometries(tubes.map(g => (g.index ? g.toNonIndexed() : g))), new THREE.MeshBasicMaterial({ vertexColors: true })), true);

  // Фонари: тонкие столбы с цветными лампами
  const count = Math.max(8, Math.floor(track.length / 64) * 2), high = 7.4, lamps: Lamp[] = [], posts: Spot[] = [];
  for (let k = 0; k < count; k++) {
    const i = Math.round(k * track.n / count), s = k % 2 ? -1 : 1, p = beside(track, i, s * (W + 1.6)), head = beside(track, i, s * (W - 1.4));
    posts.push({ ...p, yaw: p.yaw + (s > 0 ? Math.PI : 0) }); lamps.push({ at: new THREE.Vector3(head.x, high, head.z), color: [PINK, CYAN, VIOLET, ORANGE][k % 4] });
  }
  instances(world, mergeGeometries([new THREE.CylinderGeometry(.07, .12, high, 8).translate(0, high / 2, 0), new THREE.BoxGeometry(3, .1, .1).translate(1.5, high, 0)]), new THREE.MeshLambertMaterial({ color: '#2a2438' }), posts);
  const light = lampLights(world, lamps, { opacity: .5, glow: 7, power: 170 });

  // Пальмы между дорогой и домами
  const palms: Spot[] = [];
  for (let i = 3; i < track.n; i += 7) for (const s of [1, -1]) {
    const p = beside(track, i, s * (W + 3.6)); if (r() < .75 && track.nearest(p.x, p.z).dist > W + 3 && !houses.some(b => within(b, p.x, p.z, .6))) palms.push({ ...p, yaw: r() * 6.28, s: .85 + r() * .4 });
  }
  const leaf = () => { // лист: гнутая полоса, сужается к концу
    const g = new THREE.PlaneGeometry(.75, 3.4, 2, 6).rotateX(-Math.PI / 2).translate(0, 0, 1.7), a = g.attributes.position;
    for (let i = 0; i < a.count; i++) { const t = a.getZ(i) / 3.4, x = a.getX(i); a.setXYZ(i, x * (1 - t * .85), .9 * t - 2.1 * t * t - Math.abs(x) * .5, a.getZ(i)); }
    return g;
  };
  const crown = mergeGeometries(Array.from({ length: 11 }, (_, k) => leaf().rotateX(k % 2 ? -.3 : .1).rotateY(k / 11 * Math.PI * 2).translate(0, 7.2, 0))); crown.computeVertexNormals();
  instances(world, new THREE.CylinderGeometry(.13, .24, 7.2, 7).translate(0, 3.6, 0), new THREE.MeshLambertMaterial({ color: '#6b4a6e', emissive: '#4a1040', emissiveIntensity: .5 }), palms, true);
  instances(world, crown, new THREE.MeshLambertMaterial({ color: '#2f8f7a', emissive: '#7a1a70', emissiveIntensity: .45, side: THREE.DoubleSide }), palms, true);

  turnArrows(world, track, '#12081f', PINK);
  startLine(world, track);

  // Дождь: штрихи ходят по кругу внутри куба вокруг камеры
  const N = 2600, seeds = new Float32Array(N * 6), ends = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) { const q = [r(), r(), r()]; seeds.set([...q, ...q], i * 6); ends[i * 2 + 1] = 1; }
  const rainG = new THREE.BufferGeometry(); rainG.setAttribute('position', new THREE.BufferAttribute(seeds, 3)); rainG.setAttribute('end', new THREE.BufferAttribute(ends, 1));
  const rainM = new THREE.ShaderMaterial({
    ...additive, uniforms: { eye: { value: new THREE.Vector3() }, time: { value: 0 } },
    vertexShader: `attribute float end; uniform vec3 eye; uniform float time; varying float a;
      const vec3 BOX = vec3(44., 20., 44.);
      void main(){ vec3 p = position * BOX; p.y -= time * (15. + fract(position.x * 37.7) * 5.); p.x += time * 1.5;
        p = eye + mod(p - eye, BOX) - BOX * .5; p += vec3(-.05, .62, 0.) * end;
        vec4 v = viewMatrix * vec4(p, 1.); a = smoothstep(1., 4., -v.z) * (1. - smoothstep(12., 22., length(v.xyz))) * step(0., p.y) * (1. - end * .8);
        gl_Position = projectionMatrix * v; }`,
    fragmentShader: 'varying float a; void main(){ gl_FragColor = vec4(.62, .58, .95, a * .3); }',
  });
  const rain = new THREE.LineSegments(rainG, rainM); rain.frustumCulled = false; rain.renderOrder = 25; world.add(rain);

  return {
    follow(p, cam, t) {
      sky.position.copy(cam);
      const q = (v: number) => Math.round(v / 2) * 2;
      moon.target.position.set(q(p.x), 0, q(p.z)); moon.position.copy(moon.target.position).addScaledVector(from, 110);
      rainM.uniforms.eye.value.copy(cam); rainM.uniforms.time.value = t % 3600; light(p);
    },
    dispose() { disposeGroup(world); rainG.dispose(); rainM.dispose(); moon.shadow.map?.dispose(); },
  };
}
