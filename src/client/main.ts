import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CARS, COLORS, type CarId, type CarSpec } from '../shared/cars.ts';
import { MAPS, Track, type MapId } from '../shared/track.ts';
import { CarPhysics } from '../shared/physics.ts';
import { DriftScore } from '../shared/score.ts';
import type { PlayerInfo } from '../shared/protocol.ts';
import { createCar, type CarModel, type Pose } from './carmodel.ts';
import { buildWorld } from './world.ts';
import { addNightLights } from './nightlights.ts';
import { Smoke, Skids } from './effects.ts';
import { Input } from './input.ts';
import { Net, Remote, packState } from './net.ts';
import { CarAudio, FULL_VOLUME, Mixer, prepareEngines, thump, type Volume } from './audio.ts';
import { Vhs } from './vhs.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T, STEP = 1 / 120;
const store = JSON.parse(localStorage.getItem('drift') || '{}');
const pick: { car: CarId; color: string; map: MapId } = { car: Object.hasOwn(CARS, store.car) ? store.car : 'e30', color: COLORS.includes(store.color) ? store.color : COLORS[0], map: Object.hasOwn(MAPS, store.map) ? store.map : 'ring' };

// ---------- Сцена ----------
const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.debug.checkShaderErrors = import.meta.env.DEV; // проверка заставляет ждать каждый шейдер по очереди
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

let track: Track, world: ReturnType<typeof buildWorld>, model: CarModel, car: CarPhysics, mode: 'menu' | 'play' = 'menu';
/** Пока шейдеры новой трассы готовятся в фоне, кадры не рисуются, но игра и сеть работают. */
let warming = 0, cold = true;
async function warmUp() {
  const mine = ++warming; cold = false; $('loading').hidden = false;
  renderer.setRenderTarget(film ? vhs.composer.readBuffer : null); // у плёнки и у экрана разные варианты шейдеров
  const job = renderer.compileAsync(scene, camera); renderer.setRenderTarget(null);
  try { await job; } catch (e) { console.error(e); }
  if (mine === warming) { warming = 0; $('loading').hidden = true; }
}
function setMap(id: MapId) { if (track?.id === id) return; cold = true; world?.dispose(); track = new Track(id); world = buildWorld(scene, track); smoke.setTheme(track.theme); skids.clear(); }
function setCar() {
  model?.dispose(); model = createCar(pick.car, CARS[pick.car], pick.color); scene.add(model.root);
  if (track.night) addNightLights(model.root, CARS[pick.car], true, track.theme === 'neon' ? pick.color : undefined);
  if (mode === 'menu') { const s = track.slot(0); car = new CarPhysics(CARS[pick.car]); car.reset(s.x, s.z, s.yaw); }
  if (cold) void warmUp(); // после машины: её фары входят в число источников света
}


// ---------- Меню ----------
function options<K extends keyof typeof pick>(box: HTMLElement, items: [value: (typeof pick)[K], label?: string][], key: K, after: () => void) {
  for (const [value, label] of items) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.v = value;
    if (key === 'color') { b.style.background = value; b.setAttribute('aria-label', 'Цвет ' + value); } else b.textContent = label ?? value;
    b.onclick = () => { pick[key] = value; mark(); after(); };
    box.append(b);
  }
  const mark = () => { for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.v === pick[key])); };
  mark();
}
const info = () => { $('carInfo').textContent = CARS[pick.car].info; };
options($('cars'), (Object.keys(CARS) as CarId[]).map(k => [k, CARS[k].name]), 'car', () => { info(); setCar(); });
options($('colors'), COLORS.map(c => [c]), 'color', () => { if (track.theme === 'neon') setCar(); else model.setColor(pick.color); }); // подсветка днища зависит от цвета
options($('maps'), (Object.keys(MAPS) as MapId[]).map(k => [k, MAPS[k].name]), 'map', () => { setMap(pick.map); setCar(); });
info();
$<HTMLInputElement>('name').value = store.name || ''; $<HTMLSelectElement>('gearbox').value = store.gearbox || 'auto'; $<HTMLSelectElement>('assist').value = store.assist || '1';
// Простое управление скрывает настройки коробки и помощника: они ставятся сами
const easy = () => $<HTMLSelectElement>('control').value !== 'normal';
const control = () => { $('expert').hidden = easy(); };
$<HTMLSelectElement>('control').value = store.control === 'normal' ? 'normal' : 'easy';
const controls = () => (easy() ? { easy: true } : { auto: $<HTMLSelectElement>('gearbox').value === 'auto', assist: Number($<HTMLSelectElement>('assist').value) });
const showKeys = () => { for (const o of document.querySelectorAll<HTMLElement>('#help [data-mode]')) o.hidden = (o.dataset.mode === 'easy') !== easy(); };
const save = () => localStorage.setItem('drift', JSON.stringify({ ...pick, name: $<HTMLInputElement>('name').value.trim(), control: $<HTMLSelectElement>('control').value, gearbox: $<HTMLSelectElement>('gearbox').value, assist: $<HTMLSelectElement>('assist').value }));
for (const id of ['control', 'gearbox', 'assist']) $(id).onchange = () => {
  control(); if (mode !== 'play') return;
  car.setControl(controls()); showKeys(); save(); $(id).blur(); // в заезде настройка действует сразу
};
control();
$<HTMLInputElement>('room').value = new URLSearchParams(location.search).get('room') || '';
const mapHint = () => { $('mapBox').hidden = !!$<HTMLInputElement>('room').value.trim(); }; // в чужой комнате трассу выбрал её создатель
$<HTMLInputElement>('room').oninput = mapHint; mapHint();

// Плёнка: 1 = сильная, 0.55 = лёгкая, 0 = выключена
const FILM = ['1', '0.55', '0'];
let film = 1;
function setFilm(v: string) {
  film = Number(v); $<HTMLSelectElement>('film').value = v; $('tape').hidden = !film;
  localStorage.setItem('drift-film', v);
}
$<HTMLSelectElement>('film').onchange = () => { setFilm($<HTMLSelectElement>('film').value); if (mode === 'play') $('film').blur(); };
const savedFilm = localStorage.getItem('drift-film');
setFilm(savedFilm && FILM.includes(savedFilm) ? savedFilm : '1');

// Громкость
const volume: Volume = { ...FULL_VOLUME };
let muted = false, mixer: Mixer | undefined;
const savedVolume = JSON.parse(localStorage.getItem('drift-volume') || '{}');
for (const k of Object.keys(volume) as (keyof Volume)[]) {
  const slider = $<HTMLInputElement>(`vol-${k}`), show = () => { slider.nextElementSibling!.textContent = `${volume[k]}%`; };
  if (Number.isFinite(savedVolume[k])) volume[k] = Math.max(0, Math.min(100, savedVolume[k]));
  slider.value = String(volume[k]); show();
  slider.oninput = () => {
    volume[k] = Number(slider.value); muted = false; show(); mixer?.set(volume, muted);
    localStorage.setItem('drift-volume', JSON.stringify(volume));
  };
  slider.onpointerup = () => slider.blur(); // чтобы стрелки снова рулили
}
/** Меню поверх заезда. Настройки переезжают сюда из главного меню и обратно; игра при этом не останавливается. */
function gameMenu(open: boolean) {
  $('gameMenu').hidden = !open; $('menuBtn').setAttribute('aria-expanded', String(open));
  if (open) $('help').hidden = true;
  (document.activeElement as HTMLElement | null)?.blur(); // иначе пробел нажмёт кнопку, а не ручник
}
$('menuBtn').onclick = () => gameMenu(!!$('gameMenu').hidden);
$('resume').onclick = () => gameMenu(false);

const tapeClock = () => {
  const d = new Date();
  $('tapeDate').textContent = `${d.toLocaleDateString('ru-RU')}  ${d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;
};
tapeClock(); setInterval(tapeClock, 5000);

setMap(pick.map); setCar();
void prepareEngines(pick.car);

// Полный экран: в браузерах без него (iPhone) кнопки не показываются
const fullButtons = [$('full'), $('fullMenu')];
const fullscreen = () => { void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => toast('Браузер не дал открыть на весь экран', true)); };
for (const b of fullButtons) { b.hidden = !document.fullscreenEnabled; b.onclick = () => { b.blur(); fullscreen(); }; }
document.addEventListener('fullscreenchange', () => { for (const b of fullButtons) b.textContent = document.fullscreenElement ? 'Выйти из полного экрана' : 'На весь экран'; });

// ---------- Игра ----------
/** Чужая машина вместе с её моделью и звуком. */
class Rival extends Remote {
  readonly model: CarModel;
  readonly sound: CarAudio;
  constructor(info: PlayerInfo, spec: CarSpec, model: CarModel, sound: CarAudio) { super(info, spec); this.model = model; this.sound = sound; }
}
const net = new Net(), remotes = new Map<number, Rival>(), score = new DriftScore();
let me: { id: number; name: string; room: string }, mySound: CarAudio | undefined;
let camMode = 0, lap: { t: number; half: boolean } | null = null, best = 0;
const input = new Input(code => {
  if (mode !== 'play') return;
  if (code === 'KeyE') car.shift(1);
  if (code === 'KeyQ') car.shift(-1);
  if (code === 'KeyR') respawn();
  if (code === 'KeyC') camMode = (camMode + 1) % 3;
  if (code === 'KeyH') { const show = $('help').hidden; gameMenu(false); $('help').hidden = !show; }
  if (code === 'KeyF' && document.fullscreenEnabled) fullscreen();
  if (code === 'KeyN' || code === 'Escape') gameMenu(!!$('gameMenu').hidden);
  if (code === 'KeyV') { setFilm(FILM[(FILM.indexOf($<HTMLSelectElement>('film').value) + 1) % 3]); toast(['Плёнка выключена', 'Лёгкая плёнка', 'Сильная плёнка'][Math.ceil(film * 1.5)]); }
  if (code === 'KeyM') { muted = !muted; mixer?.set(volume, muted); toast(muted ? 'Звук выключен' : 'Звук включён'); }
  if (code === 'Enter') { $<HTMLInputElement>('msg').hidden = false; input.keys = {}; setTimeout(() => $<HTMLInputElement>('msg').focus()); }
});

function addRemote(p: PlayerInfo) {
  if (!mixer) return; // звук создаётся до входа в комнату
  const spec = CARS[p.car], m = createCar(p.car, spec, p.color);
  m.root.visible = false; m.root.add(nameTag(p.name)); scene.add(m.root);
  if (track.night) addNightLights(m.root, spec, false, track.theme === 'neon' ? p.color : undefined);
  remotes.set(p.id, new Rival(p, spec, m, new CarAudio(mixer.ctx, mixer.engine, p.car, mixer.tyres, track.theme === 'snow')));
}
function nameTag(name: string) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d')!; g.font = '600 54px Bahnschrift, Arial'; g.textAlign = 'center';
  g.lineWidth = 9; g.strokeStyle = 'rgba(15,17,20,.8)'; g.fillStyle = '#fff'; g.strokeText(name, 256, 66); g.fillText(name, 256, 66);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthWrite: false, fog: false }));
  s.scale.set(3.2, .6, 1); s.position.y = 2; s.renderOrder = 30; return s;
}
function say(text: string, name?: string) {
  const p = document.createElement('p');
  if (name) { const b = document.createElement('b'); b.textContent = name + ': '; p.append(b); }
  p.append(text); $('log').append(p); while ($('log').children.length > 6) $('log').firstChild!.remove();
  setTimeout(() => p.remove(), 12000);
}
let toastT: ReturnType<typeof setTimeout>;
function toast(text: string, bad = false) {
  $('toast').textContent = text; $('toast').className = 'on' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => { $('toast').className = ''; }, 1700);
}
function respawn() {
  const p = track.pts[track.nearest(car.x, car.z).i]; car.reset(p.x, p.z, Math.atan2(p.tx, p.tz)); score.clear(); snapCam = true;
}
net.on('join', m => { addRemote(m.p); say(`${m.p.name} в игре`); });
function removeRemote(r: Rival) { r.model.dispose(); r.sound.stop(); remotes.delete(r.id); }
net.on('leave', m => { const r = remotes.get(m.id); if (r) { say(`${r.name} вышел(-ла)`); removeRemote(r); } });
net.on('s', m => remotes.get(m.id)?.push(m.d, net.ping));
net.on('chat', m => say(m.text, m.id === me.id ? me.name : remotes.get(m.id)?.name || '?'));
net.on('lost', () => { toast('Связь с сервером потеряна. Обнови страницу', true); clearTimeout(toastT); });
$<HTMLInputElement>('msg').onkeydown = e => {
  if (e.key !== 'Enter' && e.key !== 'Escape') return;
  if (e.key === 'Enter' && $<HTMLInputElement>('msg').value.trim()) net.send({ t: 'chat', text: $<HTMLInputElement>('msg').value });
  $<HTMLInputElement>('msg').value = ''; $<HTMLInputElement>('msg').hidden = true; e.stopPropagation();
};
$('copy').onclick = async () => {
  const url = `${location.origin}/?room=${me.room}`;
  try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch { prompt('Скопируй ссылку:', url); } // без https буфер обмена закрыт
  $('copy').blur();
  if (location.hostname === 'localhost') say('Адрес localhost открывается только у тебя. Зайди по сетевому адресу из окна сервера и скопируй ссылку там.');
};

let helpT: ReturnType<typeof setTimeout>;
/** Назад в меню: из комнаты выходим, выбор машины и трассы остаётся. */
$('exit').onclick = () => {
  net.leave(); for (const r of [...remotes.values()]) removeRemote(r);
  mySound?.stop(); mySound = undefined;
  mode = 'menu'; input.active = false; input.keys = {};
  score.total = 0; score.clear(); lap = null; best = lapPrev = 0; $('best').textContent = '–'; $('combo').className = '';
  $('log').replaceChildren(); $<HTMLInputElement>('msg').value = ''; $('msg').hidden = true; $('toast').className = ''; gameMenu(false);
  history.replaceState(null, '', location.pathname); $<HTMLInputElement>('room').value = ''; mapHint();
  $('mapBox').after($('settings')); $('hud').hidden = true; $('menu').hidden = false; $<HTMLButtonElement>('go').disabled = false;
  setMap(pick.map); setCar(); // в чужой комнате трасса могла быть другой
};

$('menu').onsubmit = async e => {
  e.preventDefault(); $<HTMLButtonElement>('go').disabled = true; $('err').textContent = '';
  const name = $<HTMLInputElement>('name').value.trim() || 'Гонщик';
  save();
  try {
    mixer ??= new Mixer(volume, muted);
    const w = await net.connect({ name, car: pick.car, color: pick.color, map: pick.map, room: $<HTMLInputElement>('room').value });
    me = { id: w.id, name, room: w.room };
    setMap(w.map); mode = 'play'; input.active = true; setCar();
    car = new CarPhysics(CARS[pick.car], controls());
    const s = track.slot(w.slot); car.reset(s.x, s.z, s.yaw);
    mySound = new CarAudio(mixer.ctx, mixer.engine, pick.car, mixer.tyres, track.theme === 'snow');
    w.players.forEach(addRemote);
    history.replaceState(null, '', '?room=' + w.room);
    $('code').textContent = w.room; $('menu').hidden = true; $('resume').after($('settings')); showKeys(); $('hud').hidden = false; (document.activeElement as HTMLElement | null)?.blur(); snapCam = true; drawMap();
    $('help').hidden = false; clearTimeout(helpT); helpT = setTimeout(() => { $('help').hidden = true; }, 20000);
  } catch (err) { $('err').textContent = (err as Error).message; $<HTMLButtonElement>('go').disabled = false; }
};

// ---------- Миникарта ----------
let mapBase: HTMLCanvasElement, toMap: (x: number, z: number) => [number, number];
function drawMap() {
  const c = mapBase = document.createElement('canvas'); c.width = c.height = 360;
  const g = c.getContext('2d')!, xs = track.pts.map(p => p.x), zs = track.pts.map(p => p.z), m = track.half + 8;
  const x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, z0 = Math.min(...zs) - m, z1 = Math.max(...zs) + m, k = 360 / Math.max(x1 - x0, z1 - z0);
  toMap = (x, z) => [360 - (x - (x0 + x1) / 2) * k - 180, 180 - (z - (z0 + z1) / 2) * k]; // вид сверху: +z вверх, +x влево
  g.beginPath(); track.pts.forEach(p => g.lineTo(...toMap(p.x, p.z))); g.closePath(); g.lineJoin = 'round';
  g.lineWidth = track.width * k + 5; g.strokeStyle = 'rgba(22,25,29,.8)'; g.stroke();
  g.lineWidth = track.width * k; g.strokeStyle = 'rgba(244,241,234,.8)'; g.stroke();
}

// ---------- Эффекты колёс ----------
/** slides = скольжение колёс; wheels есть только у своей машины, у чужих известен лишь задний мост. */
function wheelFx(key: string, c: { x: number; z: number; yaw: number; vx: number; vz: number }, spec: CarSpec, slides: number[], dt: number, wheels?: CarPhysics['wheels']) {
  const sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
  for (let i = wheels ? 0 : 2; i < 4; i++) {
    const lx = i < 2 ? spec.a : -spec.b, ly = (i % 2 ? -1 : 1) * spec.track / 2;
    const x = c.x + sy * lx + cy * ly, z = c.z + cy * lx - sy * ly, slide = slides[i];
    const road = wheels ? wheels[i].road : track.surface(x, z).road, moving = Math.hypot(c.vx, c.vz);
    skids.mark(key + i, x, z, road && slide > 2 ? Math.min(.62, slide * .05) * (i < 2 ? .6 : 1) : 0);
    const rate = road ? (slide > 3.5 ? Math.min(1, slide / 13) * (i < 2 ? 14 : 46) : 0) : moving > 5 ? 14 : 0;
    if (Math.random() < rate * dt) smoke.emit(x, z, c.vx, c.vz, road ? Math.min(1, .35 + slide / 16) : 1, !road);
  }
}

// ---------- Камера ----------
let snapCam = true, camDir = 0, shake = 0;
const camPos = new THREE.Vector3(), look = new THREE.Vector3();
function moveCamera(p: { x: number; z: number; yaw: number; vx: number; vz: number }, dt: number, t: number) {
  if (mode === 'menu') {
    const a = p.yaw + .75 + Math.sin(t * .12) * .5, d = 6.4, aside = innerWidth > 900 ? 1.7 : 0;
    camera.position.set(p.x + Math.sin(a) * d, 1.7, p.z + Math.cos(a) * d);
    look.set(p.x - Math.cos(a) * aside, .75, p.z + Math.sin(a) * aside); camera.fov = 45; camera.updateProjectionMatrix(); camera.lookAt(look); return;
  }
  const v = Math.hypot(p.vx, p.vz), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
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
const clampA = (v: number, m: number) => Math.max(-m, Math.min(m, v));

// ---------- Круги ----------
const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
function laps(now: number) {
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
const num = (n: number) => Math.round(n).toLocaleString('ru-RU');
let hudT = 0;
function hud(dt: number, now: number) {
  $('speed').firstElementChild!.textContent = String(Math.round(car.speed * 3.6));
  $('angle').firstElementChild!.textContent = Math.round(Math.abs(car.slipAngle) * 57.3) + '°';
  $('gear').textContent = car.gear < 0 ? 'R' : String(car.gear || 'N');
  const k = Math.min(1, car.rpm / car.spec.redline); ($('tach').firstElementChild as HTMLElement).style.transform = `scaleX(${k})`; $('tach').className = k > .92 ? 'hot' : '';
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
  const g = $<HTMLCanvasElement>('mini').getContext('2d')!; g.clearRect(0, 0, 360, 360); g.drawImage(mapBase, 0, 0);
  for (const r of [...remotes.values(), null]) {
    const p = r ?? { x: car.x, z: car.z, color: pick.color };
    g.beginPath(); g.arc(...toMap(p.x, p.z), r ? 7 : 9, 0, 7); g.fillStyle = p.color; g.fill(); g.lineWidth = 3; g.strokeStyle = r ? '#16191d' : '#fff'; g.stroke();
  }
}

// ---------- Главный цикл ----------
let last = performance.now(), acc = 0, sendT = 0, wasHit = 0;
const prev: { x?: number; z?: number; yaw?: number } = {};
function simulate(dt: number) {
  acc += dt;
  const inp = input.read();
  if (mode !== 'play') Object.assign(inp, { throttle: 0, brake: 0, steer: 0, handbrake: 1 });
  while (acc >= STEP) {
    for (const k of ['x', 'z', 'yaw'] as const) prev[k] = car[k];
    car.step(STEP, inp, track);
    for (const r of remotes.values()) if (r.ready) car.collide(r);
    if (mode === 'play') {
      const ev = score.update(STEP, car, car.wheels.filter(w => w.road).length > 1, [...remotes.values()]);
      if (ev?.banked && ev.banked > 50) toast(`+${num(ev.banked)}`);
      if (ev?.lost && ev.lost > 50) toast('Удар: связка сгорела', true);
    }
    acc -= STEP;
  }
}
function transmit(now: number) {
  if (mode !== 'play' || now - sendT < 32) return;
  sendT = now; net.send({ t: 's', d: packState(car, score.total, net, score.drifting, score.combo) });
}
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(.1, (now - last) / 1000); last = now;
  for (const r of remotes.values()) r.update(dt);
  simulate(dt); transmit(now);

  const a = acc / STEP, far = Math.hypot(car.x - (prev.x ?? car.x), car.z - (prev.z ?? car.z)) > 2;
  const mix = (k: 'x' | 'z' | 'yaw') => { const from = prev[k]; return far || from === undefined ? car[k] : from + (car[k] - from) * a; };
  const p: Pose & { vx: number; vz: number } = { x: mix('x'), z: mix('z'), yaw: mix('yaw'), vx: car.vx, vz: car.vz, roll: car.roll, pitch: car.pitch, steer: car.steer };
  model.pose(p, dt, car.wheels[0].w, (car.wheels[2].w + car.wheels[3].w) / 2, car.brake > .1);
  if (mode === 'play' && mixer) {
    wheelFx('me', car, car.spec, car.wheels.map(w => w.slide), dt, car.wheels);
    mySound?.update(car.rpm, car.throttle, Math.max(...car.wheels.map(w => (w.road ? w.slide : 0))));
    if (car.hit > wasHit + .1) thump(mixer.ctx, mixer.tyres, car.hit);
    wasHit = car.hit; laps(now); hud(dt, now);
  }
  for (const r of remotes.values()) {
    r.model.root.visible = r.ready; if (!r.ready) continue;
    r.model.pose(r, dt, (r.vx * Math.sin(r.yaw) + r.vz * Math.cos(r.yaw)) / r.spec.wheelR, r.ww, r.braking);
    wheelFx('r' + r.id + '_', r, r.spec, [0, 0, r.slide, r.slide], dt);
    r.sound.update(r.rpm, r.throttle, r.slide, Math.hypot(r.x - car.x, r.z - car.z));
  }
  moveCamera(p, dt, now / 1000); world.follow(p, camera.position, now / 1000);
  smoke.update(dt, renderer.domElement.height * .9);
  if (warming) return;
  if (film) vhs.render(film, now / 1000, mode === 'play' ? car.hit : 0); else renderer.render(scene, camera);
}
requestAnimationFrame(frame);
// В свёрнутой вкладке кадров нет, но друзья должны видеть машину: считаем её по таймеру
setInterval(() => { if (document.hidden && mode === 'play') { const now = performance.now(); simulate(Math.min(1, (now - last) / 1000)); last = now; transmit(now); } }, 100);

Object.assign(window, { __game: { get car() { return car; }, get track() { return track; }, remotes, score, renderer, input } }); // для отладки в консоли
