import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CARS, COLORS } from './cars.js';
import { MAPS, Track } from './track.js';
import { CarPhysics } from './physics.js';
import { createCar } from './carmodel.js';
import { buildWorld } from './world.js';
import { Smoke, Skids } from './effects.js';
import { Input } from './input.js';
import { DriftScore } from './score.js';
import { Net, Remote, packState } from './net.js';
import { CarAudio, thump } from './audio.js';
import { Vhs } from './vhs.js';

const $ = id => document.getElementById(id), STEP = 1 / 120;
const store = JSON.parse(localStorage.getItem('drift') || '{}');
const pick = { car: CARS[store.car] ? store.car : 'ronin', color: COLORS.includes(store.color) ? store.color : COLORS[0], map: MAPS[store.map] ? store.map : 'ring' };

// ---------- Сцена ----------
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .95;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .2, 1500);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .45;
const vhs = new Vhs(renderer, scene, camera);
const smoke = new Smoke(scene), skids = new Skids(scene);
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  vhs.resize(w, h, renderer.getPixelRatio());
}
addEventListener('resize', resize); resize();

let track, world, model, car, mode = 'menu';
function setMap(id) { if (track?.id === id) return; world?.dispose(); track = new Track(id); world = buildWorld(scene, track); }
function setCar() {
  model?.dispose(); model = createCar(pick.car, CARS[pick.car], pick.color); scene.add(model.root);
  if (mode === 'menu') { const s = track.slot(0); car = new CarPhysics(CARS[pick.car]); car.reset(s.x, s.z, s.yaw); }
}
setMap(pick.map); setCar();

// ---------- Меню ----------
function options(box, items, key, after) {
  for (const [value, label, title] of items) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.v = value;
    if (key === 'color') { b.style.background = value; b.setAttribute('aria-label', 'Цвет ' + value); } else b.textContent = label;
    b.onclick = () => { pick[key] = value; mark(); after(); };
    box.append(b);
  }
  const mark = () => { for (const b of box.children) b.setAttribute('aria-pressed', b.dataset.v === pick[key]); };
  mark();
}
const info = () => { $('carInfo').textContent = CARS[pick.car].info; };
options($('cars'), Object.entries(CARS).map(([k, c]) => [k, c.name]), 'car', () => { info(); setCar(); });
options($('colors'), COLORS.map(c => [c]), 'color', () => model.paint.color.set(pick.color));
options($('maps'), Object.entries(MAPS).map(([k, m]) => [k, m.name]), 'map', () => { setMap(pick.map); setCar(); });
info();
$('name').value = store.name || ''; $('gearbox').value = store.gearbox || 'auto'; $('assist').value = store.assist || '1';
$('room').value = new URLSearchParams(location.search).get('room') || '';
const mapHint = () => { $('mapBox').hidden = !!$('room').value.trim(); }; // в чужой комнате трассу выбрал её создатель
$('room').oninput = mapHint; mapHint();

// Плёнка: 1 = сильная, 0.55 = лёгкая, 0 = выключена
const FILM = ['1', '0.55', '0'];
let film = 1;
function setFilm(v) {
  film = Number(v); $('film').value = v; $('tape').hidden = !film;
  localStorage.setItem('drift-film', v);
}
$('film').onchange = () => setFilm($('film').value);
setFilm(FILM.includes(localStorage.getItem('drift-film')) ? localStorage.getItem('drift-film') : '1');
const tapeClock = () => {
  const d = new Date();
  $('tapeDate').textContent = `${d.toLocaleDateString('ru-RU')}  ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
};
tapeClock(); setInterval(tapeClock, 5000);

// ---------- Игра ----------
const net = new Net(), remotes = new Map(), score = new DriftScore();
let me, audio, camMode = 0, muted = false, lap = null, best = 0;
const input = new Input(code => {
  if (mode !== 'play') return;
  if (code === 'KeyE') car.shift(1);
  if (code === 'KeyQ') car.shift(-1);
  if (code === 'KeyR') respawn();
  if (code === 'KeyC') camMode = (camMode + 1) % 3;
  if (code === 'KeyH') $('help').hidden = !$('help').hidden;
  if (code === 'KeyV') { setFilm(FILM[(FILM.indexOf($('film').value) + 1) % 3]); toast(['Плёнка выключена', 'Лёгкая плёнка', 'Сильная плёнка'][Math.ceil(film * 1.5)]); }
  if (code === 'KeyM') { muted = !muted; audio.master.gain.value = muted ? 0 : .7; toast(muted ? 'Звук выключен' : 'Звук включён'); }
  if (code === 'Enter') { $('msg').hidden = false; input.keys = {}; setTimeout(() => $('msg').focus()); }
});

function addRemote(p) {
  const r = new Remote(p, CARS[p.car]);
  r.model = createCar(p.car, r.spec, p.color); r.model.root.visible = false; scene.add(r.model.root);
  r.model.root.add(r.tag = nameTag(p.name));
  r.sound = new CarAudio(audio.ctx, audio.master);
  remotes.set(p.id, r);
}
function nameTag(name) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d'); g.font = '600 54px Bahnschrift, Arial'; g.textAlign = 'center';
  g.lineWidth = 9; g.strokeStyle = 'rgba(15,17,20,.8)'; g.fillStyle = '#fff'; g.strokeText(name, 256, 66); g.fillText(name, 256, 66);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false, fog: false }));
  s.scale.set(3.2, .6, 1); s.position.y = 2; s.renderOrder = 30; return s;
}
function say(text, name) {
  const p = document.createElement('p');
  if (name) { const b = document.createElement('b'); b.textContent = name + ': '; p.append(b); }
  p.append(text); $('log').append(p); while ($('log').children.length > 6) $('log').firstChild.remove();
  setTimeout(() => p.remove(), 12000);
}
let toastT;
function toast(text, bad) {
  $('toast').textContent = text; $('toast').className = 'on' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => { $('toast').className = ''; }, 1700);
}
function respawn() {
  const p = track.pts[track.nearest(car.x, car.z).i]; car.reset(p.x, p.z, Math.atan2(p.tx, p.tz)); score.clear(); snapCam = true;
}
net.on('join', m => { addRemote(m.p); say(`${m.p.name} в игре`); });
net.on('leave', m => { const r = remotes.get(m.id); if (r) { say(`${r.name} вышел(-ла)`); r.model.dispose(); r.sound.stop(); remotes.delete(m.id); } });
net.on('s', m => remotes.get(m.id)?.push(m.d, net.ping));
net.on('chat', m => say(m.text, m.id === me.id ? me.name : remotes.get(m.id)?.name || '?'));
net.on('lost', () => { toast('Связь с сервером потеряна. Обнови страницу', true); clearTimeout(toastT); });
$('msg').onkeydown = e => {
  if (e.key !== 'Enter' && e.key !== 'Escape') return;
  if (e.key === 'Enter' && $('msg').value.trim()) net.send({ t: 'chat', text: $('msg').value });
  $('msg').value = ''; $('msg').hidden = true; e.stopPropagation();
};
$('copy').onclick = async () => {
  const url = `${location.origin}/?room=${me.room}`;
  try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch { prompt('Скопируй ссылку:', url); } // без https буфер обмена закрыт
  $('copy').blur();
  if (location.hostname === 'localhost') say('Адрес localhost открывается только у тебя. Зайди по сетевому адресу из окна сервера и скопируй ссылку там.');
};

$('menu').onsubmit = async e => {
  e.preventDefault(); $('go').disabled = true; $('err').textContent = '';
  const name = $('name').value.trim() || 'Гонщик';
  localStorage.setItem('drift', JSON.stringify({ ...pick, name, gearbox: $('gearbox').value, assist: $('assist').value }));
  try {
    if (!audio) { const ctx = new AudioContext(), master = ctx.createGain(); master.gain.value = .7; master.connect(ctx.createDynamicsCompressor()).connect(ctx.destination); audio = { ctx, master }; }
    const w = await net.connect({ name, car: pick.car, color: pick.color, map: pick.map, room: $('room').value });
    me = { id: w.id, name, room: w.room };
    setMap(w.map); mode = 'play'; input.active = true; setCar();
    car = new CarPhysics(CARS[pick.car], { auto: $('gearbox').value === 'auto', assist: Number($('assist').value) });
    const s = track.slot(w.slot); car.reset(s.x, s.z, s.yaw);
    audio.mine = new CarAudio(audio.ctx, audio.master);
    w.players.forEach(addRemote);
    history.replaceState(null, '', '?room=' + w.room);
    $('code').textContent = w.room; $('menu').hidden = true; $('hud').hidden = false; document.activeElement?.blur(); snapCam = true; drawMap();
    setTimeout(() => { $('help').hidden = true; }, 20000);
  } catch (err) { $('err').textContent = err.message; $('go').disabled = false; }
};

// ---------- Миникарта ----------
let mapBase, toMap;
function drawMap() {
  const c = mapBase = document.createElement('canvas'); c.width = c.height = 360;
  const g = c.getContext('2d'), xs = track.pts.map(p => p.x), zs = track.pts.map(p => p.z), m = track.half + 8;
  const x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, z0 = Math.min(...zs) - m, z1 = Math.max(...zs) + m, k = 360 / Math.max(x1 - x0, z1 - z0);
  toMap = (x, z) => [360 - (x - (x0 + x1) / 2) * k - 180, 180 - (z - (z0 + z1) / 2) * k]; // вид сверху: +z вверх, +x влево
  g.beginPath(); track.pts.forEach(p => g.lineTo(...toMap(p.x, p.z))); g.closePath(); g.lineJoin = 'round';
  g.lineWidth = track.width * k + 5; g.strokeStyle = 'rgba(22,25,29,.8)'; g.stroke();
  g.lineWidth = track.width * k; g.strokeStyle = 'rgba(244,241,234,.8)'; g.stroke();
}

// ---------- Эффекты колёс ----------
function wheelFx(key, c, spec, slides, dt, fromPhysics) {
  const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
  for (let i = fromPhysics ? 0 : 2; i < 4; i++) {
    const lx = i < 2 ? spec.a : -spec.b, ly = (i % 2 ? -1 : 1) * spec.track / 2;
    const x = c.x + sy * lx + cy * ly, z = c.z + cy * lx - sy * ly, slide = slides[i];
    const road = fromPhysics ? c.wheels[i].road : track.surface(x, z).road, moving = Math.hypot(c.vx, c.vz);
    skids.mark(key + i, x, z, road && slide > 2 ? Math.min(.62, slide * .05) * (i < 2 ? .6 : 1) : 0);
    const rate = road ? (slide > 3.5 ? Math.min(1, slide / 13) * (i < 2 ? 14 : 46) : 0) : moving > 5 ? 14 : 0;
    if (Math.random() < rate * dt) smoke.emit(x, z, c.vx, c.vz, road ? Math.min(1, .35 + slide / 16) : 1, !road);
  }
}

// ---------- Камера ----------
let snapCam = true, camDir = 0, shake = 0;
const camPos = new THREE.Vector3(), look = new THREE.Vector3();
function moveCamera(p, dt, t) {
  if (mode === 'menu') {
    const a = p.yaw + .75 + Math.sin(t * .12) * .5, d = 6.4, aside = innerWidth > 900 ? 1.7 : 0;
    camera.position.set(p.x + Math.sin(a) * d, 1.7, p.z + Math.cos(a) * d);
    look.set(p.x - Math.cos(a) * aside, .75, p.z + Math.sin(a) * aside); camera.fov = 45; camera.updateProjectionMatrix(); camera.lookAt(look); return;
  }
  const v = Math.hypot(p.vx, p.vz), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  // Камера смотрит между носом машины и направлением движения: занос видно, дорогу тоже
  const move = v > 4 && car.forward > 0 ? p.yaw - clampA(car.slipAngle, 1.2) * .62 * Math.min(1, (v - 4) / 5) : p.yaw;
  camDir = snapCam ? move : camDir + wrap(move - camDir) * (1 - Math.exp(-6.5 * dt));
  shake = Math.max(shake * Math.exp(-7 * dt), car.hit > .9 * shake ? car.hit * .22 : 0);
  const jx = (Math.random() - .5) * shake, jy = (Math.random() - .5) * shake;
  if (camMode === 1) {
    const h = .15, y = p.yaw; camera.position.set(p.x + Math.sin(y) * h + jx, 1.42 + jy, p.z + Math.cos(y) * h);
    const d = p.yaw * .55 + (p.yaw + wrap(camDir - p.yaw)) * .45; look.set(camera.position.x + Math.sin(d) * 10, .75, camera.position.z + Math.cos(d) * 10);
  } else {
    const [d, h] = camMode === 0 ? [5.6 + v * .035, 2.05] : [10, 5.4];
    camPos.set(p.x - Math.sin(camDir) * d + jx, h + jy, p.z - Math.cos(camDir) * d); camera.position.copy(camPos);
    look.set(p.x + Math.sin(camDir) * 3.5, .85, p.z + Math.cos(camDir) * 3.5);
  }
  snapCam = false;
  camera.fov = 58 + Math.min(v, 55) * .32; camera.updateProjectionMatrix(); camera.lookAt(look);
}
const clampA = (v, m) => Math.max(-m, Math.min(m, v));

// ---------- Круги ----------
const fmt = s => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
function laps(now) {
  const i = track.nearest(car.x, car.z).i, half = track.n >> 1;
  const rel = (i - 8 + track.n) % track.n; // 0 = стартовая линия
  if (lap && rel > half - 15 && rel < half + 15) lap.half = true;
  if (lapPrev > track.n - 20 && rel < 20) {
    if (lap?.half) { const s = (now - lap.t) / 1000; if (!best || s < best) { best = s; toast(`Лучший круг ${fmt(s)}`); } $('best').textContent = fmt(best); }
    lap = { t: now, half: false };
  }
  lapPrev = rel;
}
let lapPrev = 0;

// ---------- Интерфейс ----------
const num = n => Math.round(n).toLocaleString('ru-RU');
let hudT = 0;
function hud(dt, now) {
  $('speed').firstChild.textContent = Math.round(car.speed * 3.6);
  $('angle').firstChild.textContent = Math.round(Math.abs(car.slipAngle) * 57.3) + '°';
  $('gear').textContent = car.gear < 0 ? 'R' : car.gear || 'N';
  const k = Math.min(1, car.rpm / car.spec.redline); $('tach').firstChild.style.transform = `scaleX(${k})`; $('tach').className = k > .92 ? 'hot' : '';
  $('combo').className = score.combo > 20 ? 'on' : '';
  if (score.combo > 20) { $('pts').textContent = num(score.combo); $('mult').textContent = `×${score.mult.toLocaleString('ru-RU')}`; $('tandem').className = score.tandem ? 'on' : ''; }
  if ((hudT += dt) < .15) return; hudT = 0;
  const all = [{ name: me.name, color: pick.color, score: score.total }, ...remotes.values()].sort((a, b) => b.score - a.score);
  $('players').replaceChildren(...all.map(p => {
    const li = document.createElement('li'), i = document.createElement('i'), s = document.createElement('span'), b = document.createElement('b');
    i.style.background = p.color; s.textContent = p.name; b.textContent = num(p.score); li.append(i, s, b); return li;
  }));
  $('teamScore').textContent = num(all.reduce((s, p) => s + p.score, 0));
  $('lap').textContent = lap ? fmt((now - lap.t) / 1000) : '–'; $('ping').textContent = `${Math.round(net.ping)} мс`;
  const g = $('mini').getContext('2d'); g.clearRect(0, 0, 360, 360); g.drawImage(mapBase, 0, 0);
  for (const p of [...remotes.values(), { x: car.x, z: car.z, color: pick.color, me: 1 }]) {
    g.beginPath(); g.arc(...toMap(p.x, p.z), p.me ? 9 : 7, 0, 7); g.fillStyle = p.color; g.fill(); g.lineWidth = 3; g.strokeStyle = p.me ? '#fff' : '#16191d'; g.stroke();
  }
}

// ---------- Главный цикл ----------
let last = performance.now(), acc = 0, sendT = 0, wasHit = 0;
const prev = {};
function simulate(dt) {
  acc += dt;
  const inp = input.read();
  if (mode !== 'play') Object.assign(inp, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
  while (acc >= STEP) {
    for (const k of ['x', 'z', 'yaw']) prev[k] = car[k];
    car.step(STEP, inp, track);
    for (const r of remotes.values()) if (r.ready) car.collide(r);
    if (mode === 'play') {
      const ev = score.update(STEP, car, car.wheels.filter(w => w.road).length > 1, [...remotes.values()]);
      if (ev?.banked > 50) toast(`+${num(ev.banked)}`);
      if (ev?.lost > 50) toast('Удар: связка сгорела', true);
    }
    acc -= STEP;
  }
}
function transmit(now) {
  if (mode !== 'play' || now - sendT < 32) return;
  sendT = now; net.send({ t: 's', d: packState(car, score.total, net, score.drifting, score.combo) });
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  for (const r of remotes.values()) r.update(dt);
  simulate(dt); transmit(now);

  const a = acc / STEP, far = Math.hypot(car.x - prev.x, car.z - prev.z) > 2, mix = k => (far || prev[k] === undefined ? car[k] : prev[k] + (car[k] - prev[k]) * a);
  const p = { x: mix('x'), z: mix('z'), yaw: mix('yaw'), vx: car.vx, vz: car.vz, roll: car.roll, pitch: car.pitch, steer: car.steer };
  model.pose(p, dt, car.wheels[0].w, (car.wheels[2].w + car.wheels[3].w) / 2, car.brake > .1);
  if (mode === 'play') {
    wheelFx('me', car, car.spec, car.wheels.map(w => w.slide), dt, true);
    audio.mine.update(car.rpm, car.throttle, Math.max(...car.wheels.map(w => (w.road ? w.slide : 0))));
    if (car.hit > wasHit + .1) thump(audio.ctx, audio.master, car.hit);
    wasHit = car.hit; laps(now); hud(dt, now);
  }
  for (const r of remotes.values()) {
    r.model.root.visible = r.ready; if (!r.ready) continue;
    r.model.pose(r, dt, (r.vx * Math.sin(r.yaw) + r.vz * Math.cos(r.yaw)) / r.spec.wheelR, r.ww, r.braking);
    wheelFx('r' + r.id + '_', r, r.spec, [0, 0, r.slide, r.slide], dt, false);
    r.sound.update(r.rpm, r.throttle, r.slide, Math.hypot(r.x - car.x, r.z - car.z));
  }
  moveCamera(p, dt, now / 1000); world.follow(p, camera.position);
  smoke.update(dt, renderer.domElement.height * .9);
  if (film) vhs.render(film, now / 1000, mode === 'play' ? car.hit : 0); else renderer.render(scene, camera);
}
requestAnimationFrame(frame);
// В свёрнутой вкладке кадров нет, но друзья должны видеть машину: считаем её по таймеру
setInterval(() => { if (document.hidden && mode === 'play') { const now = performance.now(); simulate(Math.min(1, (now - last) / 1000)); last = now; transmit(now); } }, 100);

window.__game = { get car() { return car; }, get track() { return track; }, remotes, score, renderer, input }; // для отладки в консоли
