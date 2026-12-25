// Модель машины: кузов и кабина строятся лофтом по профилям, детали добавляются примитивами.
import * as THREE from 'three';

const clamp = THREE.MathUtils.clamp, smooth = THREE.MathUtils.smoothstep;
// Профили: [доля длины от носа 0..1, высота]. deck = линия капота и багажника, roof = [низ лобового, крыша, крыша, низ заднего]
const LOOK = {
  ronin: { deck: [[0, .62], [.06, .69], [.3, .80], [.36, .84], [.8, .88], [.96, .90], [1, .84]], roof: [.31, .47, .64, .84], top: 1.27, sill: .15, box: 5, round: .12, spoiler: 'wing', lamps: 'slim' },
  volzhanka: { deck: [[0, .74], [.05, .82], [.3, .90], [.36, .93], [.75, .94], [.96, .90], [1, .84]], roof: [.30, .41, .67, .80], top: 1.46, sill: .19, box: 7, round: .06, spoiler: null, lamps: 'round' },
  baron: { deck: [[0, .70], [.05, .80], [.34, .90], [.4, .93], [.75, .96], [.95, .95], [1, .88]], roof: [.38, .50, .64, .88], top: 1.33, sill: .16, box: 6, round: .07, spoiler: 'lip', lamps: 'quad' },
};
const lerpCurve = (pts, t) => {
  for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) {
    const [a, y] = pts[i - 1], [b, z] = pts[i], k = (t - a) / (b - a);
    return y + (z - y) * k * k * (3 - 2 * k) * .35 + (z - y) * k * .65;
  }
  return pts.at(-1)[1];
};

/** Сетка из сечений: rows[i][j] = [x, y, z]; pick(i, j) выбирает номер материала. */
function loft(rows, pick = () => 0, groups = 1) {
  const n = rows.length, m = rows[0].length, pos = rows.flat(2), idx = Array.from({ length: groups }, () => []);
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < m - 1; j++) {
    const a = i * m + j, b = a + 1, c = a + m, d = c + 1;
    idx[pick(i, j)].push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx.flat());
  let s = 0; idx.forEach((l, k) => { g.addGroup(s, l.length, k); s += l.length; });
  g.computeVertexNormals();
  return g;
}

export function createCar(id, spec, color) {
  const L = LOOK[id], len = spec.len, hw = spec.wid / 2, R = spec.wheelR;
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: .35, roughness: .32, clearcoat: 1, clearcoatRoughness: .06, side: THREE.DoubleSide });
  const glass = new THREE.MeshPhysicalMaterial({ color: '#0c1116', metalness: .2, roughness: .06, clearcoat: 1, side: THREE.DoubleSide });
  const black = new THREE.MeshStandardMaterial({ color: '#111315', roughness: .75 });
  const chrome = new THREE.MeshStandardMaterial({ color: '#d9dcdf', metalness: 1, roughness: .18 });
  const head = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff1cf', emissiveIntensity: 1.6 });
  const tail = new THREE.MeshStandardMaterial({ color: '#7a0d0d', emissive: '#ff1a10', emissiveIntensity: .5 });
  const add = (geo, mat, x, y, z, parent = body) => {
    const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o;
  };
  const box = (w, h, d, mat, x, y, z) => add(new THREE.BoxGeometry(w, h, d), mat, x, y, z);

  // Нос и корма округлены в плане
  const mid = (spec.a - spec.b) / 2, zOf = t => mid + len / 2 - t * len;
  const planW = t => { const e = Math.min(t, 1 - t) * len; return hw * (1 - .17 * (1 - smooth(e, 0, .55)) - .03 * (1 - smooth(e, 0, 1.4))); };
  const arch = R + .045, N = 130;
  const rows = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = zOf(t), w = planW(t), top = lerpCurve(L.deck, t);
    let low = L.sill + .02 * (1 - smooth(Math.min(t, 1 - t) * len, 0, .5));
    let flare = 0;
    for (const zc of [spec.a, -spec.b]) {
      const d = Math.abs(z - zc);
      if (d < arch) low = Math.max(low, R + Math.sqrt(arch * arch - d * d));
      flare = Math.max(flare, 1 - smooth(d, arch * .8, arch * 1.7));
    }
    const ring = [], K = 28;
    for (let k = 0; k <= K; k++) {
      const a = Math.PI * k / K, ca = Math.cos(a), sa = Math.sin(a), p = 2 / L.box;
      const u = Math.sign(ca) * Math.abs(ca) ** p, v = Math.abs(sa) ** p;
      const y = low + (top - low) * v;
      const belly = 1 - .05 * (1 - smooth(y, L.sill, .5)); // подворот к порогам
      const wide = w * belly + flare * .035 * (1 - smooth(y, .62, .85));
      ring.push([u * wide, y, z]);
    }
    rows.push(ring);
  }
  // Торцы: стягиваем крайнее сечение к середине нижней кромки
  const cap = (r, z) => { const cy = r[0][1]; return [.9, 0].map(k => r.map(([x, y]) => [x * k, cy + (y - cy) * k, z])); };
  const shell = [...cap(rows[0], zOf(0) + .02).reverse(), ...rows, ...cap(rows[N], zOf(1) - .02)];
  const hull = new THREE.Mesh(loft(shell), paint); hull.castShadow = true; body.add(hull);
  box(spec.wid * .74, .34, len * .88, black, 0, .39, mid); // днище и ниши

  // Кабина
  const [c0, c1, c2, c3] = L.roof, cab = [], M = 70, ts = [];
  for (let i = 0; i <= M; i++) {
    const t = c0 + (c3 - c0) * i / M, base = lerpCurve(L.deck, t) - .05;
    const up = t < c1 ? (t - c0) / (c1 - c0) : t > c2 ? (c3 - t) / (c3 - c2) : 1;
    const top = base + (L.top - base) * Math.sin(clamp(up, 0, 1) * Math.PI / 2) ** .92 + .0001;
    const ring = [], K = 36;
    for (let k = 0; k <= K; k++) {
      const a = Math.PI * k / K, ca = Math.cos(a), sa = Math.sin(a), p = 2 / 6;
      const y = base + (top - base) * Math.abs(sa) ** p;
      const w = (hw * .89) * (1 - .26 * smooth(y, .8, 1.55)) * (1 - L.round * .3 * (1 - up));
      ring.push([Math.sign(ca) * Math.abs(ca) ** p * w, y, zOf(t)]);
    }
    cab.push(ring); ts.push(t);
  }
  const pillar = (c1 + c2) / 2 + .035;
  const cabin = new THREE.Mesh(loft(cab, (i, j) => {
    const t = ts[i], q = cab[i][j], q2 = cab[i + 1][j + 1], y = (q[1] + q2[1]) / 2, across = Math.abs(j + .5 - 18) / 18;
    if (t > c1 - .015 && t < c2 + .015) {
      if (y > L.top - .075) return 0;                     // крыша
      if (Math.abs(t - pillar) < .012) return 0;          // средняя стойка
      return 1;
    }
    if (across > .47 && across < .6) return 0;            // передняя и задняя стойки
    if (t < c0 + .012 || t > c3 - .015) return 0;
    return 1;
  }, 2), [paint, glass]);
  cabin.castShadow = true; body.add(cabin);

  // Оптика, решётка, бамперы
  const zf = zOf(0) + .02, zr = zOf(1) - .02, wF = planW(0) * 2, yF = L.deck[0][1], yR = L.deck.at(-1)[1];
  const lampY = yF - .13, tailY = yR - .16;
  for (const s of [-1, 1]) {
    if (L.lamps === 'slim') {
      box(.40, .085, .06, head, s * (wF / 2 - .25), lampY, zf - .01);
      box(.42, .10, .05, tail, s * (wF / 2 - .25), tailY, zr + .005);
    } else {
      const disc = new THREE.CylinderGeometry(.095, .095, .06, 24).rotateX(Math.PI / 2), rim = new THREE.CylinderGeometry(.112, .112, .05, 24).rotateX(Math.PI / 2);
      for (const dx of L.lamps === 'quad' ? [.16, .39] : [.18]) {
        add(rim, chrome, s * (wF / 2 - dx), lampY - .02, zf); add(disc, head, s * (wF / 2 - dx), lampY - .02, zf + .01);
      }
      if (L.lamps === 'round') box(.13, .30, .05, tail, s * (wF / 2 - .12), tailY - .03, zr);
      else box(.5, .11, .05, tail, s * (wF / 2 - .32), tailY, zr);
    }
    const mir = box(.17, .11, .09, paint, s * (hw + .03), lerpCurve(L.deck, c0 + .06) + .10, zOf(c0 + .075)); mir.rotation.y = s * .2;
    box(.025, .025, len * .42, black, s * hw * .985, L.sill + .03, mid);
    add(new THREE.CylinderGeometry(.045, .045, .16, 14).rotateX(Math.PI / 2), chrome, s * .45, .27, zr - .02);
  }
  const grille = box(wF - (L.lamps === 'slim' ? .95 : L.lamps === 'quad' ? 1.1 : .66), .17, .05, black, 0, lampY - .02, zf);
  if (id === 'volzhanka') for (let k = -8; k <= 8; k++) box(.022, .16, .03, chrome, k * grille.geometry.parameters.width / 17, lampY - .02, zf + .025);
  const trim = L.lamps === 'slim' ? black : chrome;
  if (L.lamps === 'slim') { box(wF * .6, .12, .04, black, 0, .30, zf); box(wF * .96, .03, .16, black, 0, .16, zf - .03); }
  else box(wF * .98, .09, .10, trim, 0, .37, zf + .01);
  if (L.lamps === 'slim') box(wF * .7, .13, .05, black, 0, .25, zr); else box(wF * .98, .09, .10, trim, 0, .40, zr - .01);
  const plate = new THREE.MeshStandardMaterial({ color: '#f3f3ee', roughness: .5 });
  box(.5, .11, .02, plate, 0, .52, zr - .02);
  if (L.spoiler === 'wing') {
    box(spec.wid * .86, .03, .27, black, 0, 1.13, zOf(.955)).rotation.x = .12;
    for (const s of [-1, 1]) box(.03, .24, .16, black, s * .48, 1.0, zOf(.95));
  } else if (L.spoiler === 'lip') box(spec.wid * .84, .06, .16, paint, 0, .985, zOf(.965)).rotation.x = .2;
  if (id === 'baron') box(.5, .09, .62, black, 0, .91, zOf(.22)); // воздухозаборник

  // Колёса: spin крутится, pivot поворачивается рулём
  const tyre = new THREE.MeshStandardMaterial({ color: '#17181a', roughness: .9 });
  const rimM = id === 'volzhanka' ? chrome : new THREE.MeshStandardMaterial({ color: id === 'baron' ? '#4b5058' : '#dfe2e5', metalness: .85, roughness: .28 });
  const wW = .24, profile = [[R * .68, -wW / 2], [R * .94, -wW / 2], [R, -wW * .36], [R, wW * .36], [R * .94, wW / 2], [R * .68, wW / 2]].map(p => new THREE.Vector2(...p));
  const tyreG = new THREE.LatheGeometry(profile, 36).rotateZ(Math.PI / 2);
  const barrel = new THREE.CylinderGeometry(R * .7, R * .7, wW * .96, 32, 1, true).rotateZ(Math.PI / 2);
  const spokes = id === 'volzhanka' ? 10 : id === 'baron' ? 5 : 6;
  const wheels = [[spec.a, 1], [spec.a, -1], [-spec.b, 1], [-spec.b, -1]].map(([z, s]) => {
    const pivot = new THREE.Group(), spin = new THREE.Group();
    pivot.position.set(s * (spec.track / 2 + .015), R, z); pivot.add(spin); root.add(pivot);
    add(tyreG, tyre, 0, 0, 0, spin);
    const b = add(barrel, rimM, 0, 0, 0, spin); b.material = rimM.clone(); b.material.side = THREE.DoubleSide;
    add(new THREE.CylinderGeometry(R * .5, R * .5, .03, 24).rotateZ(Math.PI / 2), chrome, -s * .02, 0, 0, spin);
    add(new THREE.CylinderGeometry(R * .15, R * .15, .05, 16).rotateZ(Math.PI / 2), rimM, s * wW * .4, 0, 0, spin);
    for (let k = 0; k < spokes; k++) {
      const g = new THREE.BoxGeometry(.03, R * .64, R * (spokes === 5 ? .2 : .13)).translate(0, R * .37, 0).rotateX(k / spokes * Math.PI * 2);
      add(g, rimM, s * wW * .38, 0, 0, spin);
    }
    return { pivot, spin };
  });

  return {
    root, body, paint,
    /** p: x, z, yaw, roll, pitch, steer; wf и wr = угловые скорости колёс */
    pose(p, dt, wf, wr, braking) {
      root.position.set(p.x, 0, p.z); root.rotation.y = p.yaw;
      body.rotation.z = p.roll; body.rotation.x = p.pitch;
      wheels.forEach((w, i) => {
        if (i < 2) w.pivot.rotation.y = p.steer;
        w.spin.rotation.x = (w.spin.rotation.x + clamp(i < 2 ? wf : wr, -90, 90) * dt) % (Math.PI * 2);
      });
      tail.emissiveIntensity = braking ? 3 : .5;
    },
    dispose() {
      root.removeFromParent();
      root.traverse(o => { if (o.isMesh) { o.geometry.dispose(); [o.material].flat().forEach(m => m.dispose()); } });
    },
  };
}
