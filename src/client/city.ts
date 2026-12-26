// Снежный город ночью: дома со светящимися окнами, фонари, сугробы, гирлянды и снегопад.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../shared/track.ts';
import { beside, canvas, dots, instances, lampLights, startLine, turnArrows, type Spot } from './street.ts';
import { disposeGroup, noiseTexture, ribbon, rng, type World } from './scenery.ts';

const NIGHT = '#131a2b', LAMP = '#ffb45e', CELL = 3.2;
/** Окон по стороне текстуры стены. */
export const GRID = 16;
const SIGNS: [string, string][] = [['ПРОДУКТЫ', '#ff5a4a'], ['АПТЕКА 24', '#46f09a'], ['КАФЕ', '#ffc14a'], ['ЦВЕТЫ', '#ff74c8'], ['ШИНОМОНТАЖ', '#5ab8ff'], ['КИНО', '#ff4a6e'], ['ПЕКАРНЯ', '#ffb070'], ['ГАСТРОНОМ', '#7af0ff']];
export interface Block { x: number; z: number; yaw: number; w: number; d: number; h: number; front: boolean }

/** Стена и её свечение: одна сетка окон, часть из них горит. */
function windows() {
  const r = rng(11), px = 32, size = GRID * px, lit: string[] = [];
  for (let i = 0; i < GRID * GRID; i++) lit.push(r() > .36 ? '' : ['#ffcf87', '#ffdca6', '#ffb860', '#ffe9c8', '#a9c8ff'][Math.floor(r() * 5)]);
  const each = (g: CanvasRenderingContext2D, fn: (x: number, y: number, light: string) => void) => { for (let i = 0; i < lit.length; i++) fn(i % GRID * px, Math.floor(i / GRID) * px, lit[i]); void g; };
  const wall = canvas(size, size, g => {
    g.fillStyle = '#b9b4ab'; g.fillRect(0, 0, size, size);
    each(g, (x, y) => {
      g.fillStyle = `rgba(0,0,0,${.03 + r() * .08})`; g.fillRect(x, y, px, px);
      g.strokeStyle = 'rgba(30,30,34,.55)'; g.strokeRect(x + .5, y + .5, px, px); // швы панелей
      g.fillStyle = '#e4e2dc'; g.fillRect(x + 8, y + 7, 16, 18); g.fillStyle = '#1b222c'; g.fillRect(x + 9, y + 8, 6, 16); g.fillRect(x + 17, y + 8, 6, 16);
      g.fillStyle = '#f4f8ff'; g.fillRect(x + 7, y + 25, 18, 2); // снег на подоконнике
    });
  }, true);
  const glow = canvas(size, size, g => {
    g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
    each(g, (x, y, light) => { if (!light) return; g.globalAlpha = .55 + r() * .45; g.fillStyle = light; g.fillRect(x + 9, y + 8, 6, 16); g.fillRect(x + 17, y + 8, 6, 16); g.globalAlpha = 1; });
  }, true);
  return { wall, glow };
}

/** Коробка дома с окнами по размеру: u, v = метры стены / шаг окон. */
export function house(b: Block, tint: THREE.Color, r: () => number) {
  const g = new THREE.BoxGeometry(b.w, b.h, b.d).toNonIndexed(), n = g.attributes.normal, uv = g.attributes.uv, col = new Float32Array(n.count * 3);
  const du = Math.floor(r() * GRID), dv = Math.floor(r() * GRID);
  for (let i = 0; i < n.count; i++) {
    const side = Math.abs(n.getX(i)) > .5 ? b.d : b.w, top = Math.abs(n.getY(i)) > .5;
    uv.setXY(i, top ? 0 : (uv.getX(i) * Math.round(side / CELL) + du) / GRID, top ? 0 : (uv.getY(i) * Math.round(b.h / CELL) + dv) / GRID);
    col.set([tint.r, tint.g, tint.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.translate(0, b.h / 2, 0).rotateY(b.yaw).translate(b.x, 0, b.z);
}
const snowCap = (b: Block) => new THREE.BoxGeometry(b.w + .5, .5, b.d + .5).translate(0, b.h + .2, 0).rotateY(b.yaw).translate(b.x, 0, b.z);

/** Точка (x, z) внутри дома, с запасом pad. */
export const within = (b: Block, x: number, z: number, pad: number) => {
  const dx = x - b.x, dz = z - b.z, s = Math.sin(b.yaw), c = Math.cos(b.yaw);
  return Math.abs(dx * c - dz * s) < b.w / 2 + pad && Math.abs(dx * s + dz * c) < b.d / 2 + pad;
};
const outline = (b: Block) => {
  const s = Math.sin(b.yaw), c = Math.cos(b.yaw), k = [-1, -.5, 0, .5, 1];
  return k.flatMap(i => k.map(j => [b.x + c * i * b.w / 2 + s * j * b.d / 2, b.z - s * i * b.w / 2 + c * j * b.d / 2]));
};

/** Дома вдоль улиц и башни позади. tall = во сколько раз выше обычного. */
export function placeHouses(track: Track, tall = 1) {
  const r = rng(5), list: Block[] = [], free = (b: Block, road: number) => {
    const pts = outline(b), size = Math.hypot(b.w, b.d) / 2;
    // Далёкие дома отсеиваются по расстоянию, точная проверка нужна только соседям
    const close = list.filter(o => Math.hypot(o.x - b.x, o.z - b.z) < size + Math.hypot(o.w, o.d) / 2 + 2);
    return track.nearest(b.x, b.z).dist > road && close.every(o => !pts.some(([x, z]) => within(o, x, z, 1)) && !outline(o).some(([x, z]) => within(b, x, z, 1))) && pts.every(([x, z]) => track.nearest(x, z).dist > road);
  };
  // Вдоль улицы, фасадом к дороге: ось z дома смотрит на трассу
  for (const s of [1, -1]) for (let i = 0; i < track.n; i += 2) {
    const p = track.pts[i], w = Math.round(5 + r() * 6) * CELL, d = 4 * CELL, h = Math.round((3 + r() * r() * 9) * tall) * CELL, o = s * (track.wall + 6.5 + d / 2);
    const b: Block = { x: p.x + p.tz * o, z: p.z - p.tx * o, yaw: Math.atan2(-p.tz * s, p.tx * s), w, d, h, front: true };
    if (Math.abs(p.k) < .004 && free(b, track.wall + 5.5)) list.push(b);
  }
  // Задний план: башни подальше
  const xs = track.pts.map(p => p.x), zs = track.pts.map(p => p.z), pad = 130;
  const [x0, x1, z0, z1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...zs) - pad, Math.max(...zs) + pad];
  for (let k = 0; k < 900 && list.length < 190; k++) {
    const b: Block = { x: x0 + r() * (x1 - x0), z: z0 + r() * (z1 - z0), yaw: r() > .5 ? 0 : Math.PI / 2, w: Math.round(5 + r() * 4) * CELL, d: 5 * CELL, h: Math.round((9 + r() * 11) * tall) * CELL, front: false };
    if (free(b, track.wall + 26)) list.push(b);
  }
  return list;
}

export function buildCity(scene: THREE.Scene, track: Track): World {
  const world = new THREE.Group(), r = rng(77), W = track.wall, w = track.half; scene.add(world);
  scene.fog = new THREE.Fog(NIGHT, 22, 240); scene.environmentIntensity = .1;
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, shadow = false) => { const o = new THREE.Mesh(g, m); o.receiveShadow = true; o.castShadow = shadow; world.add(o); return o; };
  const flat = (g: THREE.BufferGeometry, m: THREE.Material, layer: number) => { Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 4 }); const o = mesh(g, m); o.renderOrder = layer; return o; };

  // Небо: низкие облака, подсвеченные городом
  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 24, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { low: { value: new THREE.Color(NIGHT) } },
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 low;
      void main(){ float h = max(normalize(d).y, 0.);
        vec3 c = mix(low, vec3(.045,.036,.040), smoothstep(0., .22, h)); c = mix(c, vec3(.006,.008,.018), smoothstep(.15, .8, h));
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -10; world.add(sky);

  world.add(new THREE.HemisphereLight('#6f86b8', '#3a4054', .75));
  const moon = new THREE.DirectionalLight('#8fa8e0', .8), from = new THREE.Vector3(-.4, .8, .35).normalize();
  moon.castShadow = true; moon.shadow.mapSize.set(1024, 1024); moon.shadow.bias = -.0004; moon.shadow.normalBias = .04;
  Object.assign(moon.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 220 });
  world.add(moon, moon.target);

  // Земля и дорога
  const snowT = noiseTexture([222, 228, 238], 22, 256); snowT.repeat.set(200, 200);
  flat(new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: snowT }), 0).position.y = -.03;
  const roadT = noiseTexture([66, 69, 76], 26, 512, (g, s, q) => {
    g.filter = 'blur(5px)';
    for (let i = 0; i < 46; i++) { // накатанный снег, вытянутый вдоль дороги; рисуем с переносом через край
      const x = q() * s, y = q() * s, rx = 6 + q() * 20, ry = 30 + q() * 90; g.fillStyle = `rgba(214,222,236,${.1 + q() * .26})`;
      for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) { g.beginPath(); g.ellipse(x + dx, y + dy, rx, ry, 0, 0, 7); g.fill(); }
    }
    g.filter = 'none';
  });
  flat(ribbon(track, w, -w, 0, 0, { uv: 16 }), new THREE.MeshStandardMaterial({ map: roadT, roughness: .62 }), 1);
  for (const s of [1, -1]) flat(ribbon(track, s * w + .22, s * w - .22, .004, .004), new THREE.MeshLambertMaterial({ color: '#8d929c' }), 2);

  // Сугробы: гребень снега ровно по границе физики
  const heap = Array.from({ length: track.n }, () => .75 + r() * .5), snowM = new THREE.MeshLambertMaterial({ color: '#dfe6f2', side: THREE.DoubleSide });
  for (const s of [1, -1]) for (const [a, b, y1, y2] of [[W - .15, W + .7, 0, 1], [W + .7, W + 1.5, 1, .85], [W + 1.5, W + 2.9, .85, 0]]) {
    const g = ribbon(track, s * a, s * b, y1, y2), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * heap[(Math.floor(i / 2) + (s > 0 ? 0 : 37)) % track.n]);
    g.computeVertexNormals(); mesh(g, snowM, true);
  }

  // Дома
  const houses = placeHouses(track), { wall, glow } = windows(), tints = ['#c9b79c', '#a9b3c2', '#c7a08c', '#b7bda8', '#cfcac0', '#9aa3b4'].map(c => new THREE.Color(c));
  mesh(mergeGeometries(houses.map(b => house(b, tints[Math.floor(r() * tints.length)], r))), new THREE.MeshLambertMaterial({ map: wall, vertexColors: true, emissive: '#fff', emissiveMap: glow, emissiveIntensity: 1.15 }));
  mesh(mergeGeometries(houses.map(snowCap)), new THREE.MeshLambertMaterial({ color: '#dfe6f2' }));

  // Вывески: все надписи на одной текстуре
  const signT = canvas(512, SIGNS.length * 64, g => {
    g.fillStyle = '#07080c'; g.fillRect(0, 0, 512, SIGNS.length * 64); g.textAlign = 'center'; g.font = '700 46px Bahnschrift, Arial';
    SIGNS.forEach(([t, c], i) => { g.fillStyle = c; g.shadowColor = c; g.shadowBlur = 14; g.fillText(t, 256, i * 64 + 49); g.fillText(t, 256, i * 64 + 49); });
  });
  const signs = houses.filter(b => b.front).filter(() => r() < .55).map(b => {
    const g = new THREE.PlaneGeometry(8, 1), k = Math.floor(r() * SIGNS.length), uv = g.attributes.uv;
    for (let i = 0; i < 4; i++) uv.setY(i, 1 - (k + 1 - uv.getY(i)) / SIGNS.length);
    return g.translate((r() - .5) * (b.w - 9), 3.4, b.d / 2 + .12).rotateY(b.yaw).translate(b.x, 0, b.z);
  });
  if (signs.length) world.add(new THREE.Mesh(mergeGeometries(signs), new THREE.MeshBasicMaterial({ map: signT })));

  const inst = (g: THREE.BufferGeometry, m: THREE.Material, list: Spot[], shadow = false) => instances(world, g, m, list, shadow), side = (i: number, o: number) => beside(track, i, o);

  // Фонари через 30 м по очереди слева и справа; ось x столба смотрит на дорогу
  const count = Math.floor(track.length / 60) * 2, reach = 2.6, high = 7.6, poles: Spot[] = [], bulbs: THREE.Vector3[] = [];
  for (let k = 0; k < count; k++) {
    const i = Math.round(k * track.n / count), s = k % 2 ? -1 : 1, p = side(i, s * (W + 1.9)), head = side(i, s * (W + 1.9 - reach));
    poles.push({ ...p, yaw: p.yaw + (s > 0 ? Math.PI : 0) }); bulbs.push(new THREE.Vector3(head.x, high, head.z));
  }
  const steel = new THREE.MeshLambertMaterial({ color: '#2b3038' });
  inst(mergeGeometries([new THREE.CylinderGeometry(.07, .12, high, 8).translate(0, high / 2, 0), new THREE.BoxGeometry(reach, .08, .08).translate(reach / 2, high, 0)]), steel, poles);
  inst(new THREE.BoxGeometry(.7, .1, .3).translate(reach - .1, high - .08, 0), new THREE.MeshBasicMaterial({ color: '#ffe2b0' }), poles);
  const light = lampLights(world, bulbs.map(at => ({ at, color: LAMP })));
  turnArrows(world, track, '#b3261c', '#fff');

  // Гирлянды поперёк улицы
  const lights: THREE.Vector3[] = [], tint: number[] = [], palette = ['#ff4a3c', '#ffc94a', '#4affa0', '#5aa8ff', '#ff6ad0'].map(c => new THREE.Color(c));
  for (let k = 0; k < count; k += 2) for (let q = 0; q <= 26; q++) {
    const u = q / 13 - 1, p = side(Math.round((k + .5) * track.n / count), u * (W + 1.9)), c = palette[q % palette.length];
    lights.push(new THREE.Vector3(p.x, 7.2 + u * u * 1.6, p.z)); tint.push(c.r, c.g, c.b);
  }
  dots(world, lights, .9, tint);

  // Припаркованные машины под снегом и ёлки между домами
  const parked: Spot[] = [], firs: Spot[] = [];
  for (let i = 0; i < track.n; i += 4) for (const s of [1, -1]) {
    if (Math.abs(track.pts[i].k) > .01) continue;
    const c = side(i, s * (W + 4.2)), f = side(i + 2, s * (W + 9 + r() * 12)), open = (p: { x: number; z: number }, pad: number, road: number) => track.nearest(p.x, p.z).dist > W + road && !houses.some(b => within(b, p.x, p.z, pad));
    if (r() < .45 && open(c, 1, 3.6)) parked.push(c);
    if (open(f, 2, 6)) firs.push({ ...f, s: .8 + r() * .7 });
  }
  inst(mergeGeometries([new THREE.BoxGeometry(1.75, .62, 4.3).translate(0, .62, 0), new THREE.BoxGeometry(1.5, .5, 2.1).translate(0, 1.15, -.2)]), new THREE.MeshLambertMaterial({ color: '#39414f' }), parked);
  inst(mergeGeometries([new THREE.BoxGeometry(1.7, .14, 1.3).translate(0, .98, 1.5), new THREE.BoxGeometry(1.7, .14, .8).translate(0, .98, -1.7), new THREE.BoxGeometry(1.52, .2, 2.1).translate(0, 1.48, -.2)]), snowM, parked);
  if (firs.length) {
    inst(mergeGeometries([[1.9, 3, 2.4], [1.5, 2.7, 4.1], [1, 2.3, 5.7]].map(([a, h, y]) => new THREE.ConeGeometry(a, h, 8).translate(0, y, 0))), new THREE.MeshLambertMaterial({ color: '#2f4a3c', flatShading: true }), firs);
    inst(mergeGeometries([[1.6, 1.9, 3.05], [1.25, 1.7, 4.7], [.85, 1.6, 6.15]].map(([a, h, y]) => new THREE.ConeGeometry(a, h, 8).translate(0, y, 0))), snowM, firs);
  }

  startLine(world, track);

  // Снегопад: точки ходят по кругу внутри куба вокруг камеры, всё считает видеокарта
  const N = 8000, flakes = new Float32Array(N * 3); for (let i = 0; i < flakes.length; i++) flakes[i] = r();
  const snowG = new THREE.BufferGeometry(); snowG.setAttribute('position', new THREE.BufferAttribute(flakes, 3));
  const snow = new THREE.Points(snowG, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { eye: { value: new THREE.Vector3() }, time: { value: 0 }, h: { value: 700 } },
    vertexShader: `uniform vec3 eye; uniform float time, h; varying float a;
      const vec3 BOX = vec3(56., 24., 56.);
      void main(){ vec3 p = position * BOX; float k = fract(position.x * 37.7);
        p += vec3(sin(time * .7 + k * 40.) * .5 + time * 1.1, -time * (1.5 + k * 1.3), cos(time * .6 + k * 30.) * .5);
        p = eye + mod(p - eye, BOX) - BOX * .5;
        vec4 v = viewMatrix * vec4(p, 1.); float d = -v.z;
        a = smoothstep(.6, 2.5, d) * (1. - smoothstep(16., 28., length(v.xyz))) * step(0., p.y);
        gl_PointSize = clamp((.05 + k * .06) * h / max(d, .1), 1.4, 14.); gl_Position = projectionMatrix * v; }`,
    fragmentShader: 'varying float a; void main(){ float q = length(gl_PointCoord - .5) * 2.; if (q > 1.) discard; gl_FragColor = vec4(.80, .85, .95, a * .8 * (1. - q * q)); }',
  }));
  snow.frustumCulled = false; snow.renderOrder = 25; world.add(snow);
  const su = (snow.material as THREE.ShaderMaterial).uniforms;

  return {
    follow(p, cam, t) {
      sky.position.copy(cam);
      const q = (v: number) => Math.round(v / 2) * 2;
      moon.target.position.set(q(p.x), 0, q(p.z)); moon.position.copy(moon.target.position).addScaledVector(from, 110);
      su.eye.value.copy(cam); su.time.value = t % 3600; su.h.value = innerHeight;
      light(p);
    },
    dispose() { disposeGroup(world); moon.shadow.map?.dispose(); },
  };
}
