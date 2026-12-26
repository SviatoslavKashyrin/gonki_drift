// Автодромы: небо, свет, трасса, ограждения, деревья. Днём светит солнце, ночью прожекторы.
import * as THREE from 'three';
import type { Track } from '../shared/track.ts';
import { buildCity } from './city.ts';
import { buildNeon } from './neon.ts';
import { beside, instances, lampLights, startLine, turnArrows, type Lamp, type Spot } from './street.ts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { disposeGroup, noiseTexture, ribbon, rng, type World } from './scenery.ts';

const SUN = new THREE.Vector3(-.62, .42, .5).normalize();

export function buildWorld(scene: THREE.Scene, track: Track): World {
  if (track.theme === 'snow') return buildCity(scene, track);
  if (track.theme === 'neon') return buildNeon(scene, track);
  const night = track.theme === 'night', circuit = track.half < 15, HAZE = night ? '#10182c' : '#e9b98c';
  scene.environmentIntensity = night ? .12 : .45;
  const world = new THREE.Group(); scene.add(world);
  scene.fog = night ? new THREE.Fog(HAZE, 70, 460) : new THREE.Fog(HAZE, 140, 640);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 20), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: SUN }, haze: { value: new THREE.Color(HAZE) }, night: { value: night ? 1 : 0 } },
    vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 sun, haze; uniform float night;
      float hash(vec3 p){ p = fract(p * .3183 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      void main(){ vec3 v = normalize(d); float h = max(v.y, 0.);
        vec3 c = mix(haze, vec3(.20,.34,.56), pow(smoothstep(0., .75, h), .6));
        float s = max(dot(v, sun), 0.);
        c += vec3(1.,.62,.3) * (pow(s, 8.) * .28 + pow(s, 90.) * .4) + vec3(1.,.9,.7) * smoothstep(.9994, .9998, s) * 4.;
        if (night > .5) { // звёзды и луна
          c = mix(haze * 1.5, vec3(.004,.007,.020), pow(smoothstep(0., .6, h), .5));
          c += step(.9978, hash(floor(v * 340.))) * smoothstep(.05, .4, h) * vec3(.8,.85,1.) + vec3(.75,.82,1.) * (smoothstep(.9990, .9993, s) + pow(s, 260.) * .25);
        }
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  sky.renderOrder = -10; world.add(sky);

  const hemi = night ? new THREE.HemisphereLight('#7088c0', '#2a3026', .8) : new THREE.HemisphereLight('#bcd0ea', '#6d6242', 1.1); world.add(hemi);
  const sun = night ? new THREE.DirectionalLight('#a9bdf0', .9) : new THREE.DirectionalLight('#ffd9a8', 3.4);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0004; sun.shadow.normalBias = .03;
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 260 });
  world.add(sun, sun.target);

  const flat = (geo: THREE.BufferGeometry, mat: THREE.Material, layer: number) => {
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
  const kerb = (i: number) => (i % 2 ? '#c8402a' : '#ece9e0');
  if (circuit) {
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
  const panel = (i: number) => (Math.floor(i / 3) % 4 === 0 ? '#c8402a' : '#cfcbc0');
  for (const s of [1, -1]) for (const [a, b, y1, y2] of [[W, W, 0, H], [W, W + T, H, H], [W + T, W + T, H, 0]]) {
    const m = new THREE.Mesh(ribbon(track, s * a, s * b, y1, y2, { color: panel }), wallM);
    m.castShadow = m.receiveShadow = true; world.add(m);
  }

  // Стартовая линия и арка
  const st = track.pts[8 % track.n], yaw = Math.atan2(st.tx, st.tz);
  startLine(world, track);
  if (circuit) {
    const gate = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: '#33383e', metalness: .5, roughness: .5 });
    const part = (a: number, b: number, c: number, mat: THREE.Material, x: number, y: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), mat); m.position.set(x, y, 0); m.castShadow = true; gate.add(m); };
    for (const s of [-1, 1]) part(.5, 7, .5, steel, s * (W + .8), 3.5);
    const sign = document.createElement('canvas'); sign.width = 1024; sign.height = 80;
    const g = sign.getContext('2d')!; g.fillStyle = '#f0b429'; g.fillRect(0, 0, 1024, 80); g.fillStyle = '#16191d'; g.font = '700 58px Bahnschrift, Arial'; g.textAlign = 'center'; g.fillText('ДРИФТ ГАЗ', 512, 60);
    const signT = new THREE.CanvasTexture(sign); signT.colorSpace = THREE.SRGBColorSpace;
    part((W + 1) * 2, 1.7, .6, night ? new THREE.MeshBasicMaterial({ map: signT }) : new THREE.MeshStandardMaterial({ map: signT, roughness: .6 }), 0, 7);
    gate.position.set(st.x, 0, st.z); gate.rotation.y = yaw; world.add(gate);
  }

  const stands: Spot[] = [], light = night ? floodlights(world, track, stands) : undefined;

  // Деревья: одинаковые у всех игроков
  const r = rng(42), xs = track.pts.map(p => p.x), zs = track.pts.map(p => p.z), pad = 130, trees: number[][] = [];
  const [x0, x1, z0, z1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...zs) - pad, Math.max(...zs) + pad];
  for (let k = 0; k < 6000 && trees.length < 1100; k++) {
    const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0);
    if (track.nearest(x, z).dist > W + (night ? 7 : 5) && !stands.some(s => Math.hypot(s.x - x, s.z - z) < 32)) trees.push([x, z, .7 + r() * .9, r() * 6.28, r()]);
  }
  const trunk = new THREE.CylinderGeometry(.13, .2, 2, 6).translate(0, 1, 0);
  const pine = [[1.9, 3.2, 2.9], [1.5, 2.8, 4.6], [1, 2.4, 6.2]].map(([a, h, y]) => new THREE.ConeGeometry(a, h, 8).translate(0, y, 0));
  const leaf = new THREE.IcosahedronGeometry(2.1, 1).scale(1, 1.25, 1).translate(0, 4.4, 0);
  const inst = (geo: THREE.BufferGeometry, color: string, list: number[][], tint?: number[]) => {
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
  const hills: number[] = [], hi: number[] = [], c = [(x0 + x1) / 2, (z0 + z1) / 2];
  for (let i = 0; i <= 90; i++) {
    const a = i / 90 * Math.PI * 2, h = 38 + 20 * Math.sin(a * 3 + 1) + 13 * Math.sin(a * 7) + 6 * Math.sin(a * 17);
    hills.push(c[0] + Math.cos(a) * 520, -2, c[1] + Math.sin(a) * 520, c[0] + Math.cos(a) * 600, h, c[1] + Math.sin(a) * 600);
    if (i < 90) hi.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hills, 3)); hg.setIndex(hi);
  world.add(new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ color: night ? '#0b1120' : '#a98468', side: THREE.DoubleSide, fog: false })));

  return {
    follow(p: { x: number; z: number }, cam: THREE.Vector3) {
      sky.position.copy(cam);
      const q = (v: number) => Math.round(v / 2) * 2; // тени не дрожат при движении
      sun.target.position.set(q(p.x), 0, q(p.z)); sun.position.copy(sun.target.position).addScaledVector(SUN, 130); light?.(p);
    },
    dispose() { disposeGroup(world); sun.shadow.map?.dispose(); },
  };
}

/** Ночной автодром: прожекторы вдоль трассы, трибуны у старта, указатели. Место трибун попадает в stands. */
function floodlights(world: THREE.Group, track: Track, stands: Spot[]) {
  const W = track.wall, high = 11, count = Math.max(8, Math.floor(track.length / 76) * 2), lamps: Lamp[] = [], masts: Spot[] = [];
  for (let k = 0; k < count; k++) {
    const i = Math.round((k + .5) * track.n / count), s = k % 2 ? -1 : 1, p = beside(track, i, s * (W + 3)), head = beside(track, i, s * (W - 1));
    masts.push({ ...p, yaw: p.yaw + (s > 0 ? Math.PI : 0) }); lamps.push({ at: new THREE.Vector3(head.x, high, head.z), color: '#dfe9ff' });
  }
  instances(world, mergeGeometries([new THREE.CylinderGeometry(.1, .18, high, 8).translate(0, high / 2, 0), new THREE.BoxGeometry(4.2, .14, .14).translate(2.1, high, 0)]), new THREE.MeshLambertMaterial({ color: '#3a4048' }), masts);
  instances(world, new THREE.BoxGeometry(1, .16, 1.7).translate(4, high - .12, 0), new THREE.MeshBasicMaterial({ color: '#f4f8ff' }), masts);

  // Трибуны: ступени со зрителями и светлая кромка крыши
  const steps = Array.from({ length: 6 }, (_, k) => new THREE.BoxGeometry(1.5, .6 + k * .6, 34).translate(k * 1.5, .3 + k * .3, 0));
  const roof = [new THREE.BoxGeometry(10, .25, 35).translate(4.4, 7.6, 0), ...[-16, 0, 16].map(z => new THREE.BoxGeometry(.25, 7.6, .25).translate(8.6, 3.8, z))];
  for (const [i, s] of [[16, 1], [38, 1], [26, -1]]) { const p = beside(track, i, s * (W + 5)); stands.push({ ...p, yaw: p.yaw + (s > 0 ? 0 : Math.PI) }); }
  instances(world, mergeGeometries(steps), new THREE.MeshLambertMaterial({ color: '#59616c' }), stands);
  instances(world, mergeGeometries(roof), new THREE.MeshLambertMaterial({ color: '#23292f' }), stands);
  instances(world, new THREE.BoxGeometry(.12, .18, 35).translate(-.65, 7.55, 0), new THREE.MeshBasicMaterial({ color: '#ffd27a' }), stands);
  const r = rng(8), crowd: Spot[] = [], tint: THREE.Color[] = [];
  for (const p of stands) for (let k = 0; k < 150; k++) {
    const row = Math.floor(r() * 6), x = row * 1.5, z = (r() - .5) * 33, yaw = p.yaw ?? 0;
    crowd.push({ x: p.x + Math.cos(yaw) * x + Math.sin(yaw) * z, z: p.z - Math.sin(yaw) * x + Math.cos(yaw) * z, y: .6 + row * .6, yaw }); tint.push(new THREE.Color().setHSL(r(), .5, .12 + r() * .25));
  }
  const people = instances(world, new THREE.CapsuleGeometry(.2, .5, 2, 6).translate(0, .45, 0), new THREE.MeshLambertMaterial({ color: '#fff' }), crowd);
  tint.forEach((c, i) => people.setColorAt(i, c));

  turnArrows(world, track, '#b3261c', '#fff', .022);
  return lampLights(world, lamps, { pool: 34, opacity: .34, glow: 8, power: 420, range: 46 });
}
