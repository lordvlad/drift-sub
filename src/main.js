import './sync/boot.js';   // device sync (optional): checks the folder before any module reads saved state; one localStorage read when sync is off
import './locales/de/index.js';   // German dictionaries: must be registered before any module builds its text
import { AIR, AIRFOG, setHaze, mediumClip } from './fogpatch.js';   // installs the medium-aware fog chunks: before any material is built
import * as THREE from 'three';
import { createField } from './world.js';
import { createCurrents } from './currents.js';   // ocean currents: the water velocity field of the world (field.currents), see CONTRIBUTING.md
import { drift } from './drift.js';
import { persistRegions } from './regions-store.js';
import { buildDecorTemplates } from './models/flora.js';
import { Terrain, CS } from './terrain.js';
import { makeTerrainMaterial, makeDecorMaterial, shared } from './materials.js';
import { Sub } from './sub.js';
import { createResume, placeSafely } from './resume.js';
import { restoreAtBoot } from './features/autopilot.js';   // the autopilot's offline catch-up (the rest of it is a feature)   // resume where you left off: the kept world remembers the sub's place
import { MiniSub } from './minisub.js';
import { createSubModel } from './subs.js';
import { Fleet, SUBS } from './fleet.js';
import { Bubbles, Snow, Shafts, Surface } from './effects.js';
import { Sky } from './sky.js';
import { Fauna } from './fauna.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { Weather } from './weather.js';
import { sea } from './sea.js';
import { Daylight } from './daylight.js';
import { Store, AlbumUI, Wallet, MAX_SHOTS, metaLine } from './album.js';
import { scorePhoto, observePhoto, pricePhoto } from './photo.js';
import { drawCracks, hasCracks } from './cracks.js';
import { lensSnap, drawLens, hasLens } from './features/lens.js';   // lens droplets and the meniscus at the waterline, baked into snapshots like the cracks
import { screenTarget, shaderGate } from './gpu.js';
import { encode } from './encoder.js';
import { ib, svg } from './icons.js';
import { addJpegMeta } from './jpegmeta.js';
import { Bestiary } from './bestiary.js';
import { Encyclopedia } from './encyclopedia.js';
import { bus } from './bus.js';
import { initNav } from './nav.js';
import { initClimate, climateAt, climateMul, zoneSpot } from './climate.js';
import { mgFog } from './mangrove.js';
import { bridge, siteUrl } from './platform.js';
import { addStyle, localizeDom } from './ui.js';
import { t as tr, nameOf, locale } from './i18n.js';
import { FEATURES } from './features.js';
import { announceFestive } from './features/season.js';
import './groups/deep.js';   // dark-sea species (registers bestiary pages at import time)
import './groups/pelagic.js';   // open-ocean and cave / wreck species (registers bestiary pages at import time)
import { registerSetting } from './settings.js';
import { PERI, periEase, periStep, periOffset, periAvailable, labelRel } from './periscope.js';

// debug settings (src/settings.js, hidden menu): chase camera distance, base field of view, visibility (fog) and daylight brightness multipliers; defaults change nothing
const DBG = { chase: 1, fov: 62, vis: 1, bright: 1 };
for (const [id, label, min, max, step, value] of [['chase', 'Chase camera distance (x)', 0.3, 4, 0.05, 1], ['fov', 'Camera field of view (deg, 62 = normal, widens with speed)', 40, 110, 1, 62], ['vis', 'Visibility distance (x, fog thins above 1)', 0.2, 6, 0.1, 1], ['bright', 'Daylight brightness (x)', 0, 3, 0.05, 1]])
  registerSetting({ id: 'world.' + id, group: id === 'chase' || id === 'fov' ? 'Sub' : 'World', label, type: 'number', min, max, step, value, apply: (v) => { DBG[id] = v; } });
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
// version shown quietly at the bottom of the title screen: PUBLIC_VERSION (inlined by `bun build --env=PUBLIC_*`): the release tag in Play builds, else `git describe --tags` (the tag when the build is right on it, otherwise tag-N-g<hash>); package.json as a last resort
import pkg from '../package.json';
let APP_VERSION = pkg.version;
try { APP_VERSION = process.env.PUBLIC_VERSION || APP_VERSION; } catch { /* not inlined: no `process` in the browser */ }   // a typeof-process guard would be false in the browser and hide the inlined value
$('introVer').textContent = 'v' + APP_VERSION.replace(/^v/, '');

// ---------- display cutout / notch ----------
// Browsers report the unsafe screen edges (camera cut-out, notch, rounded corners, system bars in full screen) as env(safe-area-inset-*) because
// the page asks for viewport-fit=cover. Measure them through a probe element and publish them as --sat/--sar/--sab/--sal; the top button row,
// the quiet messages and the side controls then sit clear of the cut-out. body.cutout is set when any inset is present (re-measured on rotation,
// resize and full screen changes). ?inset=44 fakes a 44 px top inset for testing.
const insetProbe = document.createElement('div');
insetProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
document.body.appendChild(insetProbe);
function measureInsets() {
  const cs = getComputedStyle(insetProbe), fake = +params.get('inset') || 0, px = (v) => Math.round(parseFloat(v) || 0);
  const i = { t: Math.max(px(cs.paddingTop), fake), r: px(cs.paddingRight), b: px(cs.paddingBottom), l: px(cs.paddingLeft) };
  const root = document.documentElement.style;
  root.setProperty('--sat', i.t + 'px'); root.setProperty('--sar', i.r + 'px'); root.setProperty('--sab', i.b + 'px'); root.setProperty('--sal', i.l + 'px');
  document.body.classList.toggle('cutout', i.t + i.r + i.b + i.l > 0);
  return i;
}
measureInsets();
for (const ev of ['resize', 'orientationchange', 'fullscreenchange', 'webkitfullscreenchange']) addEventListener(ev, () => setTimeout(measureInsets, 50));
// The sea is the same every visit: the seed is made once and kept in localStorage 'drift-seed' (the discovered map, regions and buoys are stored per seed). ?seed=N plays another world without touching the kept one;
// the debug menu's 'New world' drops the kept seed. Without working storage the world is new on every load and nothing per-seed is stored (`worldKept` false).
let worldKept = true;
const seed = (() => {
  if (params.has('seed')) return Number(params.get('seed')) | 0;
  try {
    const kept = Number(localStorage.getItem('drift-seed'));
    if (localStorage.getItem('drift-seed') !== null && Number.isFinite(kept)) return kept | 0;
    const s = (Math.random() * 1e9) | 0; localStorage.setItem('drift-seed', String(s)); return s;
  } catch { worldKept = false; return (Math.random() * 1e9) | 0; }
})();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const nf1 = new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });   // decimal comma in German
localizeDom(); document.title = tr('Drift — a quiet submarine');   // static text of index.html

// ---------- renderer / scene ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
let pixelRatio = Math.min(devicePixelRatio || 1, 2);
const scene = new THREE.Scene();
scene.background = new THREE.Color(); scene.fog = new THREE.FogExp2(0x1d9fc0, 0.013);
const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 320);
const hemi = new THREE.HemisphereLight(0xa8ecff, 0x6a6a58, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4d8, 1.5); sun.position.set(0.3, 1, 0.2); scene.add(sun);

function resize() {
  renderer.setPixelRatio(pixelRatio); renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  const s = (innerHeight * pixelRatio * 0.5) / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  bubbles.uScale.value = s; snow.u.uScale.value = s; fauna.spouts.uScale.value = s;
}

// ---------- world ----------
initNav(seed, worldKept);   // navigation model (src/nav.js): per-seed geographic origin, beacons, overlay switch
initClimate(seed);   // climate zones (src/climate.js): a pure function of the seed and the nav latitude, nothing stored. Before the field: the mangrove coast places (biomes-islands.js) read the natural tropical weight
const field = createField(seed);
field.currents = createCurrents(seed, field); drift.set(field.currents);   // a pure function of the seed: nothing is stored (the discovered part is src/features/currents.js)
const templates = buildDecorTemplates();
const terrain = new Terrain(scene, field, templates, seed, makeTerrainMaterial(), makeDecorMaterial());
const fleet = new Fleet();
if (worldKept) persistRegions(field, seed);   // the world can be visited again: its regions keep the profile that made them (regions.js)
field.setProfile(fleet.active);   // ground nobody has seen yet is shaped for the active submarine kind (see biomes.js; swaps handled in features/places.js)
const models = {};   // one 3D model per sub, built on first use; only the active one is in the scene
const modelOf = (id) => models[id] ||= createSubModel(id);
let subModel = modelOf(fleet.active); scene.add(subModel.group);
const sub = new Sub(subModel); fleet.bind(sub);
let fst = fleet.stats(); sub.setStats(fst);   // effective stats of the active sub (upgrades included)
/** the mini sub (equipment item, src/minisub.js) and the sub the player is flying right now: `act` is the mini while it is detached, else `sub`. Everything that looks at "where the player is" (camera, snapshots, fauna, terrain, audio, depth) uses `act`. */
const mini = new MiniSub({ scene, say: (m) => notify(m), el: $('miniLever'), knob: $('mlKnob') });
let act = sub, seenAct = sub;
const bubbles = new Bubbles(scene), snow = new Snow(scene), shafts = new Shafts(scene), surface = new Surface(scene);
const sky = new Sky(scene, surface.u);
const quality = matchMedia('(pointer: coarse)').matches ? 0.7 : 1;
const fauna = new Fauna(scene, field, quality);
const audio = new Audio();
const weather = new Weather(() => {
  const auto = weather.mode === 'auto', st = weather.status, sn = tr(weather.state);
  const extra = st === 'locating' ? ` (${tr('locating…')})` : st === 'unavailable' ? ` (${tr('drifting, no weather data')})` : ` (${st === 'idle' ? tr('idle') : st})`;
  ib($('waveBtn'), weather.state, auto ? tr('Waves: auto — {state}{extra}. Click to override', { state: sn, extra }) : tr('Waves: {state}. Click to change', { state: sn }));
});

const [sx, sz] = field.findStart();
sub.pos.set(sx, Math.min(-12, field.heightAt(sx, sz) + 9), sz);
sub.yaw = Math.random() * 6.28;
// resume where you left off (src/resume.js): the kept world remembers the sub's place; the listeners are registered here, before the features' own (the sync's hide handler runs after them)
const resume = createResume({ ls: localStorage, seed, kept: worldKept });
const rs = { x: 0, z: 0, y: 0, yaw: 0, pitch: 0, hold: false };   // one reused object: the tick runs every frame
const resumeState = () => { rs.x = sub.pos.x; rs.z = sub.pos.z; rs.y = sub.pos.y; rs.yaw = sub.yaw; rs.pitch = sub.pitch; rs.hold = !!(sub.pinned || sub.calm || mini.on || sub.airborne); return rs; };
const resumeFlush = (why) => resume.flush(resumeState(), why);
addEventListener('visibilitychange', () => { if (document.hidden) resumeFlush('hidden'); });
addEventListener('pagehide', () => resumeFlush('pagehide'));
let resumed = '';
{ const rec = resume.load();
  if (rec) {
    const p = placeSafely(rec, { heightAt: field.heightAt, radius: sub.hull.max, maxDepth: fst.maxDepth, start: [sx, sz, sub.pos.y] });
    sub.pos.set(p.x, p.y, p.z); sub.yaw = p.yaw; sub.pitch = p.pitch; sub.vel.set(0, 0, 0); sub.throttle = 0; resumed = p.how || 'saved';
  } }
{ // an autopilot that was underway (or arrived) when the page closed: the offline model says where the sub is now (the record holds the route, the resume record the position it left)
  const ap = restoreAtBoot({ seed, kept: worldKept, fleet, field, sub });
  if (ap) { resume.set({ x: ap.x, z: ap.z, y: ap.y, yaw: ap.yaw, pitch: 0, hold: false }); resumed = 'autopilot'; }
}
terrain.update(sub.pos.x, sub.pos.z, 99);
if (resumed) {   // the chunks are built: push the hull out of any rock or coral that now stands where it was saved (the ground may have changed with a generator fix)
  const z0 = new THREE.Vector3();
  for (let i = 0; i < 4; i++) { const H = sub.hull.place(sub.pos, sub.pitch, sub.yaw, 0); terrain.collide(H.c, z0, H); sub.pos.copy(H.c).sub(H.off); }
  sub.vel.set(0, 0, 0); sub.bumped = false;
}
fauna.init(sub);

// ---------- UI / input ----------
const ui = {
  joy: $('joy'), knob: $('knob'), lever: $('lever'), lknob: $('lknob'),
  applyMode(mode, touch) {
    document.body.classList.toggle('touch', touch);
    ib($('modeBtn'), touch ? 'touch' : 'keys', tr('Controls: {mode}. Click to switch', { mode: ctlName(mode, touch) }));
    setIntroText(touch);
  },
};
const input = new Input(canvas, ui);
/** keyboard / touch / auto, translated */
function ctlName(mode, touch) { const k = (x) => x ? tr('touch') : tr('keyboard + mouse'); return mode === 'auto' ? tr('auto ({state})', { state: k(touch) }) : k(mode === 'touch'); }
function kbd(...ks) { return ks.map((k) => `<kbd>${tr(k)}</kbd>`).join(' '); }
function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
/** Alt shows the keys on the controls themselves: small key badges (body.kbhint) next to the buttons and gauges that have one */
function setKbHints() {
  const keys = { lampBtn: 'L', snapBtn: tr('Space'), speedGauge: 'W S', gauge: 'R F' };
  for (const [id, k] of Object.entries(keys)) $(id).dataset.key = k;
  $('fsBtn').dataset.key = '';
}
function setIntroText(touch) {
  setKbHints();
  const zoomable = fst.zoomLevels.length > 1, chip = (txt, ...ks) => `<span style="white-space:nowrap">${tr(txt, { keys: kbd(...ks) })}</span>`;
  $('vfHint').textContent = touch ? tr('drag to aim') : zoomable ? tr('mouse / A D to aim · Space or Enter to shoot · Esc to exit · wheel or + − to zoom') : tr('mouse / A D to aim · Space or Enter to shoot · Esc to exit');
  $('introText').innerHTML = touch
    ? [tr('Left: thrust forward and backward'), tr('Right: rise and dive')].map(esc).join('<br>')
    : [[chip('{keys} thrust', 'W', 'S'), chip('{keys} turn', 'A', 'D'), esc(tr('mouse to steer'))].join(' &nbsp; '),
      esc(tr('Hold Alt to see the keys on the controls.')),
      [chip('{keys} rise', 'R'), chip('{keys} dive', 'F'), chip('{keys} burst', 'Shift'), fst.lateral && chip('{keys} strafe', 'Q', 'E'), fst.hasLamp && chip('{keys} lamps', 'L'), chip('{keys} camera', 'Space')].filter(Boolean).join(' &nbsp; '),
      esc(tr('Click to capture the mouse. Esc releases it.'))].join('<br>');
}
$('modeBtn').addEventListener('click', (e) => { input.cycleMode(); say(tr('controls: {mode}', { mode: modeLabel() })); e.currentTarget.blur(); });
// toggle feedback goes to the same quiet line as the other calming notes
// all messages (quiet notes and notices) share one stack: top centre, plain text, at most 3 at a time (oldest drops out first)
const msgBox = $('msgs');
function notify(msg, ms = 2600) {
  const text = tr(msg), last = msgBox.lastElementChild;
  if (last && last.textContent === text && !last.classList.contains('out')) { clearTimeout(last._t); last._t = setTimeout(() => dismissMsg(last), ms); return; }
  const el = document.createElement('div'); el.className = 'msg'; el.textContent = text; msgBox.appendChild(el);
  setTimeout(() => el.classList.add('in'), 20);
  el._t = setTimeout(() => dismissMsg(el), ms);
  const live = [...msgBox.children].filter((m) => !m.classList.contains('out'));
  for (let i = 0; i < live.length - 3; i++) dismissMsg(live[i]);
}
function dismissMsg(el) { if (el.classList.contains('out')) return; clearTimeout(el._t); el.classList.add('out'); el.classList.remove('in'); setTimeout(() => el.remove(), 1400); }
const say = notify;
// the message stack keeps clear of the minimap with its position text (top left) and of the top bar when its buttons wrap into rows: 5 Hz, written only when a value changes (the #msgs rules in index.html read --msL and --msT; unset = where the stack always was)
let msgFitAcc = 0, msgFitL = 0, msgFitT = 0, msgNavEl = null;
function fitMsgs(dt) {
  msgFitAcc += dt; if (msgFitAcc < 0.2) return; msgFitAcc = 0;
  const W = innerWidth, edge = Math.max(W * 0.05, W / 2 - 280), tr_ = $('tools').getBoundingClientRect();
  const nw = msgNavEl || (msgNavEl = $('navWrap')), nr = nw ? nw.getBoundingClientRect() : null;
  const top = tr_.width > 0 && tr_.left < W - edge + 8 ? Math.ceil(tr_.bottom + 6) : 0;   // only when a top-bar button can sit above the text
  if (top !== msgFitT) { msgFitT = top; msgBox.style.setProperty('--msT', top ? top + 'px' : ''); }
  const left = nr && nr.width > 0 && nr.bottom + 2 > msgBox.getBoundingClientRect().top ? Math.ceil(nr.right + 12) : 0;   // only while the text would run beside the minimap's column
  if (left !== msgFitL) { msgFitL = left; msgBox.style.setProperty('--msL', left ? left + 'px' : ''); }
}
const modeLabel = () => ctlName(input.mode, input.touchUI);
const waveLabel = () => weather.mode === 'auto' ? tr('auto ({state})', { state: tr(weather.state) }) : tr(weather.mode);
const timeLabel = () => daylight.mode === 'auto' ? tr('auto ({state})', { state: tr(daylight.phase) }) : tr(daylight.mode);
const soundIcon = () => ib($('soundBtn'), audio.muted ? 'soundOff' : 'soundOn', audio.muted ? 'Sound: off' : 'Sound: on');
soundIcon();
$('soundBtn').addEventListener('click', (e) => { audio.setMuted(!audio.muted); soundIcon(); say(audio.muted ? 'sound off' : 'sound on'); e.currentTarget.blur(); });
$('waveBtn').addEventListener('click', (e) => { weather.cycle(); say(tr('waves {state}', { state: waveLabel() })); e.currentTarget.blur(); });
weather.onChange();
const daylight = new Daylight(() => { const ph = daylight.phase; ib($('timeBtn'), { night: 'moon', dawn: 'sunrise', morning: 'sunrise', day: 'sun', evening: 'sunset' }[ph], daylight.mode === 'auto' ? tr('Time: auto ({phase}, your clock). Click to override', { phase: tr(ph) }) : tr('Time: {mode}. Click to change', { mode: tr(daylight.mode) })); });
daylight.onChange();
let lampMode = 'auto', lampLevel = 0;
const lampModes = () => fst.redLight ? ['auto', 'on', 'red', 'off'] : ['auto', 'on', 'off'];   // red-light filter adds a mode (equipment feature)
const lampLabel = () => { for (const id of ['lampBtn', 'vfLamp']) ib($(id), lampMode === 'on' ? 'lampOn' : lampMode === 'red' ? 'lampRed' : lampMode === 'off' ? 'lampOff' : 'lamp', tr('Lamps: {mode} (L)', { mode: tr(lampMode) })); };
const cycleLamps = () => { if (!fst.hasLamp) return; const m = lampModes(); lampMode = m[(m.indexOf(lampMode) + 1) % m.length]; lampLabel(); say(tr('lamps {mode}', { mode: tr(lampMode) })); };
lampLabel();
$('timeBtn').addEventListener('click', (e) => { daylight.cycle(); say(tr('time {mode}', { mode: timeLabel() })); e.currentTarget.blur(); });
$('lampBtn').addEventListener('click', (e) => { cycleLamps(); e.currentTarget.blur(); });
addEventListener('keydown', (e) => { if (e.code === 'KeyL' && !e.repeat) cycleLamps(); });
$('tools').addEventListener('pointerdown', (e) => e.stopPropagation());

let started = false;
$('go').disabled = false; $('go').textContent = tr('DIVE'); $('go').focus({ preventScroll: true });   // Space / Enter starts the dive
$('go').addEventListener('click', () => {
  $('go').blur(); started = true; $('intro').classList.add('gone'); audio.start(); weather.start(); maybeSuggestFs();
  setTimeout(() => notify('steer gently — the sea is in no hurry', 7000), 2500);
  if (innerHeight > innerWidth) setTimeout(() => { if (innerHeight > innerWidth) notify('Turn your device sideways for a wider view of the sea', 7000); }, 5500);   // after the welcome note
  setTimeout(() => announceFestive(notify), 10500);   // festive season only, once per season: after the welcome notes
});
if (params.has('skip')) { started = true; $('intro').classList.add('gone'); setTimeout(() => announceFestive(notify), 3000); }   // skipping the title screen has no welcome notes
if (params.has('waves')) weather.setMode(params.get('waves')); else if (params.has('skip')) weather.start();

// ---------- snapshots (sub's point of view) ----------
const store = new Store(), wallet = new Wallet();
const toast = notify;
let encyclopedia;
const bestiary = new Bestiary(() => encyclopedia && encyclopedia.changed(), wallet);   // Fauna tab: stars, grants, page unlocks
encyclopedia = new Encyclopedia(bestiary, { toast, onCount: (n) => ib($('bookBtn'), 'book', tr('Encyclopedia ({n} pages)', { n })) });
$('bookBtn').addEventListener('click', (e) => { setViewfinder(false); encyclopedia.open(); e.currentTarget.blur(); });
const album = new AlbumUI(store, wallet, (n) => albumIcon(n), toast); album.fleet = fleet;   // fleet: the album sells its own extensions (extension-tile.jsx)
const albumIcon = (n) => { ib($('albumBtn'), 'album', tr('Album ({n})', { n })); ib($('vfAlbum'), 'album', tr('Album ({n})', { n })); };
albumIcon(0); store.list().then((l) => { albumIcon(l.length); unflipShots(l); });
/**
 * One-time repair: builds from FLIP_BUG_T until the fix stored snapshots upside down (the GPU readback pass flipped twice). Records from that window
 * without the `up` mark are flipped back (full picture with its EXIF/XMP, and the thumbnail) and marked.
 */
const FLIP_BUG_T = 1796413301000;
async function unflipShots(list) {
  const flip = async (blob, q) => {
    const bmp = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const g = c.getContext('2d'); g.translate(0, c.height); g.scale(1, -1); g.drawImage(bmp, 0, 0); bmp.close && bmp.close();
    return blobOf(c, q);
  };
  for (const rec of list) {
    if (rec.up || rec.t < FLIP_BUG_T || !rec.full) continue;
    try {
      const sh = rec.shot || { spots: [], flora: [] };
      rec.full = await addJpegMeta(await flip(rec.full, 0.9), { animals: (sh.spots || []).map((p) => nameOf('fauna', p.id, p.name)), flora: (sh.flora || []).map((f) => nameOf('flora', f.id, f.name)), url: siteUrl, created: new Date(rec.t) });
      if (rec.thumb) rec.thumb = await flip(rec.thumb, 0.8);
      rec.up = 1; await store.update(rec);
    } catch (e) { console.warn('could not repair snapshot', rec.id, e); }
  }
}
ib($('vfExit'), 'close', 'Exit viewfinder (Esc)');
$('albumBtn').addEventListener('click', (e) => { album.open(); e.currentTarget.blur(); });
/** any full-screen panel (album, encyclopedia, plug-in panels, donate): the mouse is released and Tab stays inside until it closes */
const panelRoot = () => album.isOpen ? album.root : encyclopedia.isOpen ? encyclopedia.root : document.querySelector('.fpanel:not([hidden]), #donate:not([hidden])');
const panelOpen = () => !!panelRoot();
input.blockLock = panelOpen; input.keepLock = () => vf;
/** keys 1..7 open the first seven panel / toggle buttons of the top bar (controls mode, hydrophone and fullscreen have their own) */
const numbered = () => [...document.querySelectorAll('#tools button')].filter((b) => !b.hidden && !['modeBtn', 'hydroBtn', 'fsBtn', 'debugBtn', 'mapBtn'].includes(b.id)).slice(0, 7);   // mapBtn has its own key 8 (features/map.js)
let hadPanel = false;
const submarineOpen = () => !!document.querySelector('#submarinePanel:not([hidden])');   // the Submarine panel (features/submarine.js)

// viewfinder mode: aim the sub (turn only, no thrust), then press the shutter
const VF_FOV = 58;
// zoom objective: 2x / 4x narrow the viewfinder so that the subject appears 2x / 4x larger (tan(fov/2) / zoom)
let zoom = 1, vfFovNow = VF_FOV, lastShot = null;
const zoomFov = (z) => THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(VF_FOV) / 2) / z));
const zoomLabel = () => ib($('vfZoom'), 'zoom', tr('Zoom {z}× (click, mouse wheel or + / − to change)', { z: zoomText(zoom) }));
const zoomRange = () => [fst.zoomLevels[0], fst.zoomLevels[fst.zoomLevels.length - 1]];
const zoomText = (z) => (Math.round(z * 10) / 10).toString();
/** continuous zoom between the weakest and strongest lens owned; the gauge on the right shows it */
function setZoom(z) {
  const [lo, hi] = zoomRange(); z = clamp(z, lo, hi);
  if (Math.abs(z - zoom) < 1e-4) return;
  zoom = z; zoomLabel();
}
/** buttons / + −: dir +1 / -1 zooms in / out a notch; 0 jumps between the lens steps (and wraps) */
function stepZoom(dir) {
  const lv = fst.zoomLevels; if (lv.length < 2) return;
  if (dir) return setZoom(zoom * Math.pow(1.25, dir));
  const next = lv.find((l) => l > zoom + 0.05); setZoom(next === undefined ? lv[0] : next);
}
// zoom gauge (right edge of the viewfinder): log scale, ticks at the lens steps; on touch screens the knob is a slider
const zg = $('zoomGauge'), zgKnob = $('zgKnob'), zgTicks = $('zgTicks'), ZG_H = 220, ZG_PAD = 14; let zgKey = '';
const zoomFrac = (z) => { const [lo, hi] = zoomRange(); return hi > lo ? Math.log(z / lo) / Math.log(hi / lo) : 0; };
function layoutZoomGauge() {
  const key = fst.zoomLevels.join(); if (key === zgKey) return; zgKey = key;
  zgTicks.textContent = ''; zg.hidden = fst.zoomLevels.length < 2;
  for (const l of fst.zoomLevels) { const e = document.createElement('i'); e.style.bottom = (ZG_PAD + zoomFrac(l) * (ZG_H - 2 * ZG_PAD)) + 'px'; e.dataset.l = zoomText(l) + '×'; zgTicks.appendChild(e); }
}
{ let drag = null;
  const set = (e) => { const r = zg.getBoundingClientRect(), f = clamp(1 - (e.clientY - r.top - ZG_PAD) / (ZG_H - 2 * ZG_PAD), 0, 1), [lo, hi] = zoomRange(); setZoom(lo * Math.pow(hi / lo, f)); };
  zg.addEventListener('pointerdown', (e) => { if (!input.touchUI) return; drag = e.pointerId; zg.setPointerCapture(drag); set(e); e.preventDefault(); });
  zg.addEventListener('pointermove', (e) => { if (e.pointerId === drag) set(e); });
  const end = (e) => { if (e.pointerId === drag) drag = null; }; zg.addEventListener('pointerup', end); zg.addEventListener('pointercancel', end);
}
let vf = false, vfBlend = 0, wantSnap = false, rt = null, snapBusy = false, snapPending = 0, snapQueue = Promise.resolve();
/** periscope (src/periscope.js, toggle in features/equipment.js): `want` is the player's choice, `k` the mast position 0..1 (eased in time), `lift` the eye's offset applied by the last vfPose call (m) */
const peri = { want: false, k: 0, lift: 0, get ok() { return periAvailable(fst.periscope, mini.on, sub.pinned, sub.calm); } };
const vfEl = $('vf');
const vfCross = $('vfCross');

function setViewfinder(on) {
  if (on === vf || (on && (!started || album.isOpen || submarineOpen() || (game.miniHud && game.miniHud.on)))) return;   // a mini game's HUD mode (features/mini-hud.js) keeps the chase view
  if (!on && mini.on) recallMini();   // leaving the camera view always calls the mini sub back first
  if (!on) peri.want = false;   // leaving the camera view retracts the mast
  vf = on; document.body.classList.toggle('vf', on); vfEl.hidden = !on; vfLook.yaw = vfLook.pitch = 0;
  if (on) fsBanner.hidden = true;   // the mouse stays captured between the sub view and the camera view
  if (on) {   // the landmark lists a picture reads (photo.js observePhoto: 220 m, islands 800 m) are cached per cell: fill new cells while the view glides into the eye, not in the shutter frame
    const { x, z } = act.pos;
    setTimeout(() => { field.featuresNear(x, z, 220); field.featuresNear(x, z, 800); }, 0);
  }
  if (on && !localStorage.getItem('drift-vf-hint')) { try { localStorage.setItem('drift-vf-hint', '1'); } catch {} setTimeout(() => say('Hold the camera steady for a clear shot: the ring turns red while you move.', 7000), 600); }
  else if (zoom !== 1) { zoom = 1; zoomLabel(); }   // back out of the viewfinder = back to 1x
}
$('snapBtn').addEventListener('click', (e) => { setViewfinder(true); e.currentTarget.blur(); });
$('vfExit').addEventListener('click', () => setViewfinder(false));
$('vfAlbum').addEventListener('click', () => { setViewfinder(false); album.open(); });
$('vfLamp').addEventListener('click', (e) => { cycleLamps(); e.currentTarget.blur(); });
$('vfZoom').addEventListener('click', (e) => { stepZoom(0); e.currentTarget.blur(); });

// ---------- mini sub: detach from the camera view, fly it, call it back ----------
const flashScreen = () => { const fl = $('flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go'); };
const miniBtn = $('vfMini');
const miniIcon = () => ib(miniBtn, mini.on ? 'miniReturn' : 'miniDetach', mini.on ? 'Return mini sub (G)' : 'Detach mini sub (G)');
miniIcon();
/** the hidden mini games work on the main sub, which is held in place while the mini is out: stop whichever is running */
function stopGames() {
  const { pursuit, dance, canyon } = game;
  if (pursuit && pursuit.S.phase !== 'idle') pursuit.cancel();
  if (dance && dance.S.phase !== 'idle') dance.cancel('mini');
  if (canyon) { const ph = canyon.S.phase; if (ph === 'run') canyon.finish('cancel'); else if (ph === 'rise') canyon.release(); else if (ph !== 'idle') canyon.abort('mini'); }
}
function detachMini() {
  if (mini.on || !fst.mini || !vf || !started || panelOpen() || album.isOpen || submarineOpen()) return false;
  stopGames();
  input.lever = 0; sub.throttle = 0; sub.pinned = true;   // the main sub idles: engines off, it drifts to rest, lamps keep their state
  mini.launch(sub, fst.hasLamp);
  act = mini.sub; miniIcon(); flashScreen();
  if (!localStorage.getItem('drift-mini-hint')) { try { localStorage.setItem('drift-mini-hint', '1'); } catch {} say('Mini sub: use the lever (or W/S) for thrust, swipe anywhere to steer', 6000); }
  return true;
}
/** snap back into the main sub (the camera view of the main sub stays on); `fx`: the quick flash */
function recallMini(fx = true) {
  if (!mini.on) return false;
  mini.recall(); act = sub; sub.pinned = false; input.lever = 0; miniIcon();
  if (fx) flashScreen();
  return true;
}
const toggleMini = () => (mini.on ? recallMini() : detachMini());
miniBtn.addEventListener('click', (e) => { toggleMini(); e.currentTarget.blur(); });
/** compile the shader variants of the extra lamp lights once (when the item is owned), so the first launch does not hitch */
let miniWarmed;
function warmMini() {
  if (miniWarmed === fst.hasLamp) return; miniWarmed = fst.hasLamp;
  setTimeout(() => {
    if (mini.on) return;
    try { mini.addToScene(fst.hasLamp); renderer.compile(scene, camera); } catch { /* compile is only a warm-up */ }
    if (!mini.on && mini.model) scene.remove(mini.model.group);
  }, 2500);
}
let wheelT = 0;
let chaseK = +localStorage.getItem('drift-cam-dist') || 1;   // chase-camera distance factor, set with the wheel in the sub view
addEventListener('wheel', (e) => {
  if (!started || panelOpen() || album.isOpen || submarineOpen()) return;
  e.preventDefault(); const dy = clamp(e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY, -240, 240);
  if (vf) setZoom(zoom * Math.exp(-dy * 0.0016));
  else { chaseK = clamp(chaseK * Math.exp(dy * 0.0012), 0.7, 1.8); try { localStorage.setItem('drift-cam-dist', chaseK.toFixed(3)); } catch {} }
}, { passive: false });
$('shutter').addEventListener('click', (e) => { wantSnap = true; e.currentTarget.blur(); });
addEventListener('keydown', (e) => {
  if (started && !vf && !panelOpen() && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && /^Digit[1-7]$/.test(e.code) && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { const b = numbered()[+e.code[5] - 1]; if (b) { b.click(); e.preventDefault(); } return; }
  if (e.code === 'Tab' && panelOpen()) {   // keep Tab inside the open panel
    const root = panelRoot(), f = [...root.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')].filter((n) => !n.disabled && n.tabIndex >= 0 && n.offsetParent !== null);
    if (f.length) { const i = f.indexOf(document.activeElement), n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i < 0 || i === f.length - 1 ? 0 : i + 1); f[n].focus(); e.preventDefault(); }
    return;
  }
  if (album.isOpen || encyclopedia.isOpen || submarineOpen() || e.repeat) return;
  if (e.code === 'KeyP' || (!vf && e.code === 'Space')) setViewfinder(!vf);
  else if (vf && e.code === 'Escape') { const had = !!document.pointerLockElement; setViewfinder(false); if (had) { input.relock(); setTimeout(() => input.relock(), 60); } }   // Esc only leaves the camera view; the mouse stays captured
  else if (vf && (e.code === 'Enter' || e.code === 'Space')) wantSnap = true;
  else if (vf && (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+')) stepZoom(1);
  else if (vf && (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-')) stepZoom(-1);
  else if (vf && e.code === 'KeyG') toggleMini();
});
// while framing a shot the sub may turn but never accelerates
const vfInput = {
  get thrust() { return 0; }, get turn() { return input.turn / zoom; }, rise: 0, strafe: 0, boost: false,   // while framing a shot the sub never moves sideways either
  get sens() { return input.sens * 0.55 / zoom; }, takeLookX: () => input.takeLookX(), takeLookY: () => input.takeLookY(),
};
/** flying the mini sub: thrust from its lever (or W / S), swipes / mouse steer, R / F rise and dive; `thr` is set each frame (after the range limit) */
const miniInput = {
  thr: 0, get thrust() { return this.thr; }, get turn() { return input.turn / zoom; }, get rise() { return input.rise; }, strafe: 0, boost: false,
  get sens() { return input.sens * 0.6 / zoom; }, takeLookX: () => input.takeLookX(), takeLookY: () => input.takeLookY(),
};
const snapCam = new THREE.PerspectiveCamera(VF_FOV, 1, 0.1, 320), q180 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const _eul = new THREE.Euler(0, 0, 0, 'YXZ'), _vq = new THREE.Quaternion(), _vp = new THREE.Vector3();
/** camera-only aim while the autopilot flies (rad, added to the sub's yaw and pitch in vfPose); the hull is not turned by aiming then */
const vfLook = { yaw: 0, pitch: 0 };
/** the sub's eye: front viewport, level horizon, looking where the nose points */
function vfPose(pos, quat) {
  if (act === sub) pos.copy(sub.pos).addScaledVector(sub.fwd, 1.0); else pos.copy(act.pos).addScaledVector(act.fwd, 0.33);   // the mini's eye is its nose dome
  pos.y += act === sub ? 0.12 : 0.03;
  quat.setFromEuler(_eul.set(-(act.pitch + (act === sub ? vfLook.pitch : 0)), act.yaw + (act === sub ? vfLook.yaw : 0), 0)).multiply(q180);
  // the periscope lifts the main sub's eye straight up (world up: the mast stays upright while the hull pitches and rolls); the view direction is unchanged
  peri.lift = act === sub && peri.k > 0 ? periOffset(peri.k, PERI.lift, pos.y, field.heightAt(pos.x, pos.z)) : 0;
  pos.y += peri.lift;
}
const blobOf = (cv, q) => new Promise((res) => cv.toBlob(res, 'image/jpeg', q));
/** Motion blur of a shot taken right now: amount 0..1 (prices the shot) plus the smear vector in frame heights (dx, dy) and radial scale. */
function motionBlur(fovDeg) {
  const fovR = THREE.MathUtils.degToRad(fovDeg), ex = 0.05 / fovR, v = act.vel;   // ~1/20 s exposure; narrow lenses (zoom) magnify every shake
  const lat = v.x * -Math.cos(act.yaw) + v.z * Math.sin(act.yaw);
  const lvl = fst.stabilizer, stab = lvl >= 2 ? 0.06 : lvl ? 0.4 : 1;   // image stabilizer: Mk I halves the shake, Mk II all but removes it
  let dx = (act.yawRate - lat / 12) * ex * stab, dy = (act.pitchRate + v.y / 12) * ex * stab;   // scene moves opposite to the sub; nearby subject ~12 m
  const sp = clamp((act.speed - (lvl >= 2 ? 1.6 : 0.5)) / 6, 0, 1) * (lvl >= 2 ? 0.2 : lvl ? 0.6 : 1), len = Math.hypot(dx, dy);
  const raw = Math.hypot(len / 0.04, sp * 0.9), amount = clamp((raw - 0.08) / 0.92, 0, 1);
  const k = len > 1e-6 ? Math.min(0.08, len * 1.2 + sp * 0.02) / len : 0;
  return { amount, dx: dx * k, dy: dy * k, zoom: clamp(act.vf * 0.012, -0.05, 0.06) * (amount > 0 ? 1 : 0) };
}
/**
 * One GPU pass between the snapshot render and the readback: averages N shifted / scaled copies of the frame (directional + radial motion smear,
 * in float and in linear light, so no 8-bit grain) and flips it vertically, so the read-back rows are already top-down for the 2D canvas. With no
 * smear N = 1 (flip only, the bytes pass through). Source and output hold sRGB bytes (screenTarget / a plain RGBA8 target).
 */
const smearMat = new THREE.ShaderMaterial({
  uniforms: { tSrc: { value: null }, uN: { value: 1 }, uShift: { value: new THREE.Vector2() }, uZoom: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform sampler2D tSrc; uniform int uN; uniform vec2 uShift; uniform float uZoom; varying vec2 vUv;
    vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
    vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
    void main() {
      vec2 q = vUv, c = vec2(0.5);   // q: picture coordinates, y down: output row k (bottom-up in GL) = picture row k from the top, so the readback is top-down
      if (uN == 1) { gl_FragColor = texture2D(tSrc, vec2(q.x, 1.0 - q.y)); return; }
      vec4 acc = vec4(0.0);
      for (int i = 0; i < 24; i++) {
        if (i >= uN) break;
        float t = float(i) / float(uN - 1) - 0.5, s = 1.0 + uZoom * t;
        vec2 p = (q - c - uShift * t) / s + c;
        vec4 px = texture2D(tSrc, vec2(p.x, 1.0 - p.y));
        acc += vec4(toLin(px.rgb), px.a);
      }
      acc /= float(uN);
      gl_FragColor = vec4(toSrgb(acc.rgb), acc.a);
    }`,
  depthTest: false, depthWrite: false, toneMapped: false,
});
const smearScene = new THREE.Scene(), smearCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
smearScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), smearMat));
{ // link the smear program now, for a render target like rtOut (programs are cached by their parameters), so the first shot does not wait for it
  const t = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  renderer.setRenderTarget(t); renderer.compileAsync(smearScene, smearCam).finally(() => t.dispose()); renderer.setRenderTarget(null);
}
let rtOut = null;
function smearPass(src, w, h, b) {
  if (!rtOut || rtOut.width !== w || rtOut.height !== h) { if (rtOut) rtOut.dispose(); rtOut = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false }); }   // plain RGBA8: the sRGB bytes pass through
  const len = b ? Math.hypot(b.dx * h, b.dy * h) + Math.abs(b.zoom) * w * 0.5 : 0, on = b && b.amount > 0.05 && len >= 2.5;   // sub-pixel shifts only soften: leave sharp
  smearMat.uniforms.tSrc.value = src.texture; smearMat.uniforms.uN.value = on ? clamp(Math.ceil(len / 2.5), 4, 24) : 1;
  smearMat.uniforms.uShift.value.set(on ? b.dx * h / w : 0, on ? b.dy : 0); smearMat.uniforms.uZoom.value = on ? b.zoom : 0;
  renderer.setRenderTarget(rtOut); renderer.render(smearScene, smearCam); renderer.setRenderTarget(null);
  return rtOut;
}
/** mean luma 0..1 around a point of the (top-down) snapshot pixel buffer, NDC coordinates */
function lumaSampler(buf, w, h) {
  return (nx, ny, rad = 0.02) => {
    let s = 0, n = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const px = Math.round(clamp((nx + i * rad + 1) / 2, 0, 1) * (w - 1)), py = Math.round(clamp((1 - ny - j * rad) / 2, 0, 1) * (h - 1)), o = (py * w + px) * 4;
      s += 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2]; n++;
    }
    return s / n / 255;
  };
}
/**
 * The shutter: renders the sub's view, starts the GPU readback and records what the picture shows, all in this frame and without waiting for the
 * GPU. developSnapshot prices and encodes it once the pixels are back, storeSnapshot files it.
 */
function captureSnapshot() {
  const maxSide = input.coarse ? 1440 : 1920, asp = innerWidth / innerHeight;
  const w = asp >= 1 ? maxSide : Math.round(maxSide * asp), h = asp >= 1 ? Math.round(maxSide / asp) : maxSide;
  if (!rt || rt.width !== w || rt.height !== h) {
    if (rt) rt.dispose();
    rt = screenTarget(renderer, w, h, { samples: 4 });   // the screen's own shader programs: no recompile for the picture
  }
  gate.flush();   // everything the picture prices must be in it, even a mesh still waiting for its shader
  // camera at the sub's viewport, looking where the sub points
  const g = (mini.on ? mini.model : subModel).group; g.updateMatrixWorld(true);   // the eye's own model (the main sub stays in the picture while the mini is out)
  snapCam.fov = zoomFov(zoom); snapCam.aspect = w / h; snapCam.updateProjectionMatrix(); lastShot = { fov: snapCam.fov, zoom };
  vfPose(snapCam.position, snapCam.quaternion); snapCam.updateMatrixWorld(true);
  const snapAir = mediumClip(snapCam, snapCam.position.y > sea.waterline(snapCam.position.x, snapCam.position.z));   // above the waves: the sky, the far plane of the air
  // hide the sub's own meshes (lights stay on); point sizes/uniforms are re-aimed at the snapshot camera
  const hidden = []; g.traverse((o) => { if (o.isMesh && o.visible) { o.visible = false; hidden.push(o); } });
  const ps = (h * 0.5) / Math.tan(THREE.MathUtils.degToRad(snapCam.fov) / 2), oldB = bubbles.uScale.value, oldS = snow.u.uScale.value, oldF = fauna.spouts.uScale.value;
  bubbles.uScale.value = ps; snow.u.uScale.value = ps; fauna.spouts.uScale.value = ps;
  snow.u.uCam.value.copy(snapCam.position); shafts.u.uCam.value.copy(snapCam.position); surface.follow(snapCam.position);
  const flags = { strobe: false }; bus.emit('capture', { phase: 'before', cam: snapCam, flags, h });
  sky.setAir(snapAir, sea.waterline(snapCam.position.x, snapCam.position.z) - snapCam.position.y);
  renderer.setRenderTarget(rt); renderer.render(scene, snapCam); renderer.setRenderTarget(null);
  sky.setAir(game.camAir, sea.waterline(camera.position.x, camera.position.z) - camera.position.y);
  bus.emit('capture', { phase: 'after' });
  for (const o of hidden) o.visible = true;
  bubbles.uScale.value = oldB; snow.u.uScale.value = oldS; fauna.spouts.uScale.value = oldF;
  const blur = motionBlur(snapCam.fov), damage = act.damage;
  // smeared (moving sub) and flipped on the GPU; the readback runs in the background (no stall of this frame)
  const pixels = renderer.readRenderTargetPixelsAsync(smearPass(rt, w, h, blur), 0, 0, w, h, new Uint8Array(w * h * 4));
  const obs = observePhoto({ camera: snapCam, fauna, terrain, field, shafts, daylight, depth: -act.pos.y, damage, zoom, blur: blur.amount, profile: fleet.active, airborne: !!act.airborne, lift: peri.lift,
    lit: lampLevel > 0.3, lamp: { level: lampLevel, mode: lampMode }, strobe: flags.strobe });
  const meta = metaLine({ rel: Math.round(labelRel(obs.rel, peri.lift) * 100) / 100, depth: -act.pos.y, phase: daylight.phase, state: weather.state });   // "25 m deep", "at the surface" or "2.4 m above the waves"; read at the hull (labelRel), so a periscope that looks out of the water is "at the surface"
  const eye = [act.pos.x, act.pos.y, act.pos.z];   // where the picture was taken (read by the terrain pages after the shot is stored)
  return { pixels, w, h, obs, meta, eye, damage, lens: lensSnap(snapCam), t: Date.now(), zoom };
}
/** bestiary page crop of an animal (NDC x, y; frac of the frame height) out of a w x h picture: a 4:3 window, encoded 520 x 390 */
function spotCrop(p, w, h) {
  const ch = Math.min(h, Math.max(h * 0.3, p.frac * h * (p.school ? 3.2 : 1.7))), cw = Math.min(w, ch * 4 / 3);
  const sx = Math.min(w - cw, Math.max(0, (p.x + 1) / 2 * w - cw / 2)), sy = Math.min(h - ch, Math.max(0, (1 - p.y) / 2 * h - ch / 2));
  return { w: 520, h: 390, sx, sy, sw: cw, sh: ch, q: 0.84, as: 'url' };
}
/** everything between the shutter and the album: readback, price, lens and cracks, JPEG encoding (in a worker). Starts at once for every shot, so
 *  shots taken in quick succession develop side by side; storeSnapshot then files them one after another, in order. */
async function developSnapshot({ pixels, w, h, obs, meta, eye, damage, lens, t, zoom }) {
  const buf = await pixels;   // rows are already top-down
  const score = pricePhoto(obs, lumaSampler(buf, w, h));
  score.shot.eye = eye;
  let px = new Uint8ClampedArray(buf.buffer);
  if (hasLens(lens) || hasCracks(damage)) {   // baked into the picture on a CPU canvas (no GPU round trip for the bytes)
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx2 = cv.getContext('2d', { willReadFrequently: true }); cx2.putImageData(new ImageData(px, w, h), 0, 0);
    if (lens) drawLens(cx2, w, h, lens, cv);   // wet lens: droplets (showing the picture upside down) and the waterline meniscus
    drawCracks(cx2, w, h, damage);   // a damaged sub has a cracked lens
    px = cx2.getImageData(0, 0, w, h).data;
  }
  // Fauna pages: each recognisable animal (>= 3% of frame height) cropped out of the (possibly cracked) picture, encoded with it; the bestiary keeps the ones that improve a page
  const spots = score.spots.filter((p) => p.frac >= 0.03);
  const { out: [full0, thumb, ...crops], bitmap } = await encode({ px, w, h, keep: true,
    out: [{ w, h, q: 0.9, as: 'blob' }, { w: 320, h: Math.round(320 * h / w), q: 0.8, as: 'blob' }, ...spots.map((p) => spotCrop(p, w, h))] });
  // EXIF + XMP: the visible animals, the recognised reef life and the game's address travel with the file (download, share)
  const full = await addJpegMeta(full0, { animals: score.shot.spots.map((p) => nameOf('fauna', p.id, p.name)), flora: score.shot.flora.map((f) => nameOf('flora', f.id, f.name)), url: siteUrl, created: new Date(t), pricing: score.breakdown });   // pricing: the whole price derivation, XMP only
  return { score, spots, crops, full, thumb, bitmap, meta, t, zoom };
}
/** files a developed shot: bestiary pages, the album, the encyclopedia and commissions (bus 'snapshot'), the toast */
async function storeSnapshot({ score, spots, crops, full, thumb, bitmap, meta, t, zoom: shotZoom }) {
  const fresh = bestiary.record(spots.map((p, i) => ({ id: p.id, frac: p.frac, crop: () => crops[i] })), score.shot);
  try { const rec = { t, full, thumb, meta, value: score.value, key: score.key, items: score.items, species: score.species, shot: score.shot, up: 1 };
    await store.add(rec);
    Object.defineProperty(rec, 'src', { value: bitmap, enumerable: false, configurable: true });   // decoded picture for page crops (not stored: non-enumerable)
    bus.emit('snapshot', { rec, shot: score.shot, score, zoom: shotZoom }); const n = await store.count(); albumIcon(n);
    const ids = new Map(score.shot.spots.map((s) => [s.name, s.id])), sp = score.species.slice(0, 3).map((nm) => ids.has(nm) ? nameOf('fauna', ids.get(nm), nm) : nm);
    toast((fresh.length ? fresh.join(' · ') : sp.length ? tr('Snapshot saved · {species} · {n} / {max}', { species: sp.join(', '), n, max: MAX_SHOTS }) : tr('Snapshot saved · {n} / {max}', { n, max: MAX_SHOTS })) + (rec.commission ? ' · ' + tr('fulfils a commission') : '')); }
  catch { toast('Could not save snapshot (storage full?)'); }
}

// ---------- fullscreen suggestion ----------
const fsEl = document.documentElement, fsOK = !bridge && !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);   // the app is already full screen
const inFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const fsBanner = $('fsBanner'), fsBtn = $('fsBtn');
// browser only (the app is already full screen): a round button in the top bar toggles fullscreen
const fsIcon = () => ib(fsBtn, inFs() ? 'fullscreenExit' : 'fullscreen', inFs() ? 'Exit fullscreen' : 'Fullscreen');
if (fsOK) {
  fsBtn.hidden = false; fsIcon();
  fsBtn.addEventListener('click', (e) => { e.currentTarget.blur(); if (inFs()) (document.exitFullscreen || document.webkitExitFullscreen).call(document); else (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl).catch(() => {}); });
}
function maybeSuggestFs() {
  if (!fsOK || inFs() || localStorage.getItem('drift-fs-dismissed')) return;
  setTimeout(() => { if (!inFs()) fsBanner.hidden = false; }, 4000);
  setTimeout(() => { fsBanner.hidden = true; }, 24000);
}
$('fsGo').addEventListener('click', () => { (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl).catch(() => {}); fsBanner.hidden = true; });
$('fsX').addEventListener('click', () => { fsBanner.hidden = true; try { localStorage.setItem('drift-fs-dismissed', '1'); } catch {} });
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => { fsIcon(); if (inFs()) fsBanner.hidden = true; });
fsBanner.addEventListener('pointerdown', (e) => e.stopPropagation());

// ---------- camera rig ----------
const cam = { yaw: sub.yaw, pitch: 0, pos: new THREE.Vector3(), look: new THREE.Vector3() };
const camDesired = new THREE.Vector3();
function angLerp(a, b, k) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; }
{
  const cp = Math.cos(0.1);
  cam.pos.set(sub.pos.x - Math.sin(sub.yaw) * 6, sub.pos.y + 1.6, sub.pos.z - Math.cos(sub.yaw) * 6);
}

/** move the sub in one step (the autopilot's offline catch-up): build the terrain there, push the hull out of anything solid, no camera swoosh, no false 'jump' for the round-the-world counter */
function relocate(x, y, z, yaw) {
  sub.pos.set(x, y, z); if (yaw !== undefined) sub.yaw = yaw;
  sub.pitch = sub.pitchRate = sub.yawRate = 0; sub.vel.set(0, 0, 0); sub.throttle = 0;
  terrain.update(x, z, 99);
  const z0 = new THREE.Vector3();
  for (let i = 0; i < 4; i++) { const H = sub.hull.place(sub.pos, sub.pitch, sub.yaw, 0); terrain.collide(H.c, z0, H); sub.pos.copy(H.c).sub(H.off); }
  sub.vel.set(0, 0, 0); sub.bumped = false;
  if (game.circ) game.circ.skip();
  cam.yaw = sub.yaw; cam.pitch = 0;
  cam.pos.set(sub.pos.x - Math.sin(sub.yaw) * 6, sub.pos.y + 1.6, sub.pos.z - Math.cos(sub.yaw) * 6); cam.look.copy(sub.pos);
}

const tmpC = new THREE.Color(), _clim = { w: {} };
const SUN_UNDER = new THREE.Vector3(0.3, 1, 0.2).normalize(), _litC = new THREE.Color();
function updateWater(camY, dt) {
  const W = weather.cur, L = daylight.cur, d = clamp(-camY / 80, 0, 1), k = Math.pow(d, 0.7);
  climateAt(camera.position.x, camera.position.z, _clim); daylight.setWarm(_clim.warm);   // the sea's colour, fog and weather follow the climate at the camera (eased inside Daylight; nothing changes while warm >= 0.75)
  daylight.update(dt);
  const cold = daylight.cold, WT = cold.c > 0 ? daylight.tw : L;   // tinted water colours (grey-green .. steel blue-grey) in cold seas, else the daylight colours untouched
  weather.setCold(cold.c, cold.p);
  tmpC.copy(WT.shallow).lerp(WT.deep, Math.max(k, 0.28 * (1 - game.camWater)));   // seen from the air the open sea is a deeper colour, darker in bad weather (under the water: as ever)
  if (game.camWater < 1) tmpC.multiplyScalar(1 - (1 - game.camWater) * 0.7 * (1 - W.dim));
  if (mgFog.k > 0.001) { const m = mgFog.k; tmpC.r *= 1 - 0.45 * m; tmpC.g *= 1 - 0.12 * m; tmpC.b *= 1 - 0.55 * m; }   // the water of a mangrove flat is greener and browner (features/mangrove.js eases mgFog.k, 0 elsewhere)
  scene.background.copy(tmpC); scene.fog.color.copy(tmpC);
  scene.fog.density = (0.0125 + 0.003 * k) / DBG.vis * (1 + 2.4 * mgFog.k);   // ... and murkier inside the flat (+240% at the middle: about an 8 m view)
  if (cold.c > 0) scene.fog.density *= 1 + 0.14 * cold.c + 0.11 * cold.p;   // cold water is murkier: +11% at the temperate core, +25% in the polar sea
  const air = game.camAir, cw = game.camWater;   // above the water everything is plain daylight: no depth darkening (k is 0 there) and no water tint on the sky light
  hemi.intensity = L.hemiI * W.dim * (1 - 0.55 * k) * DBG.bright; hemi.color.copy(L.sky).lerp(tmpC, 0.2 * cw);
  sun.intensity = L.sunI * W.dim * (1 - 0.8 * k) * DBG.bright; sun.color.copy(L.sun);
  sun.position.copy(SUN_UNDER).lerp(daylight.sky.lightDir, 1 - cw).normalize();   // under the water the light always comes from above; above it comes from the sun (or the moon)
  const lampTarget = !fst.hasLamp ? 0 : lampMode === 'on' || lampMode === 'red' ? 1 : lampMode === 'off' ? 0 : clamp(k * 1.5 - 0.1 + daylight.darkness * 1.3, 0, 1);
  lampLevel += (lampTarget - lampLevel) * (1 - Math.exp(-dt * 3)); subModel.setLamps(lampLevel);
  surface.u.uFog.value.copy(tmpC); surface.u.uDensity.value = scene.fog.density;
  // light rays follow the weather above: none at dawn, dusk and night (only between about 7 and 17 o'clock), full in clear or lightly clouded sky, fading out as the cover thickens, none under a full overcast or a hazy, dimmed day
  const sstep = (e0, e1, x) => { const q = clamp((x - e0) / (e1 - e0), 0, 1); return q * q * (3 - 2 * q); };
  const hr = daylight.hour, sunny = sstep(6.8, 8, hr) * (1 - sstep(16.3, 17.8, hr)) * (1 - sstep(0.4, 0.7, W.cloud ?? 0.3)) * sstep(0.65, 0.92, W.dim);
  shafts.u.uInt.value = L.shaft * sunny * (1 - 0.75 * k) * (1 + W.gust * 0.3);
  { const d0 = 0.0125 + 0.003 * k, d1 = scene.fog.density; shafts.u.uMurk.value = Math.max(0, d1 * d1 - d0 * d0); }   // water murkier than the clear value (mangrove flats, cold seas) hides the far rays as it hides the far seabed: exp(-(d1^2 - d0^2) * dist^2), 1 in clear water
  const su = surface.u; su.uAmp.value = W.amp; su.uFreq.value = W.freq; su.uSpeed.value = W.speed; su.uGust.value = W.gust;
  shared.uSwayK.value = W.sway; shared.uGust.value = W.gust; shared.uSwell.value = W.speed; su.uLight.value.copy(WT.surf).multiplyScalar(W.dim);
  shafts.u.uSun.value.set(L.lean * 0.6, -1, 0.12).normalize(); shafts.u.uCol.value.copy(L.sun).lerp(new THREE.Color(0x8fe6ff), 0.45);
  snow.u.uBright.value = 1 - 0.6 * k;
  shafts.mesh.visible = shafts.u.uInt.value > 0.003;
  sky.update(daylight, W, tmpC); sky.setAir(air, sea.waterline(camera.position.x, camera.position.z) - camera.position.y);
  setHaze(sky.u.uHorizon.value, 0.0006 * AIR.haze * (1 + 2 * (1 - W.dim)));   // thin haze in the colour of the horizon; density grows a little with bad weather
  su.uHazeCol.value.copy(sky.u.uHorizon.value); su.uHazeD.value = AIRFOG[3];
  su.uLit.value.copy(L.sun).multiplyScalar(L.sunI * W.dim * 0.35).add(_litC.copy(L.sky).multiplyScalar(L.hemiI * W.dim * 0.45));
}

// ---------- ruler geometry (speed ruler left, depth gauge right) ----------
// both hug a 68 px pill lever (or, for the speed ruler with the manoeuvring kit, the 172 px joystick circle); the depth gauge is the mirror image
const JOY_H = 172, RULER_PAD = 12, rulerMax = 10; let rulerKey = '';
const rulerEdge = (yb, lat = document.body.classList.contains('lat')) => { const dy = yb - JOY_H / 2, R = JOY_H / 2;
  if (lat) return R + Math.sqrt(Math.max(0, R * R - dy * dy)); const r = 34, flat = R - r, ad = Math.abs(dy);
  return 34 + (ad <= flat ? r : Math.sqrt(Math.max(0, r * r - (ad - flat) * (ad - flat)))); };
const rulerY = (f) => RULER_PAD + f * (JOY_H - 2 * RULER_PAD);   // 0 .. 1 from the bottom

// ---------- depth gauge ----------
const gTicks = $('gTicks'), gMark = $('gMark'), gauge = $('gauge');
let gShown = '', gaugeMax = 0;
/** the scale always spans 0 (top) .. the active sub's maximum dive depth (bottom); rebuilt when the sub or its hull changes */
function buildGauge(maxD) {
  gaugeMax = maxD; gShown = ''; gTicks.textContent = '';
  const step = maxD <= 70 ? 10 : 20;
  for (let m = 0; m <= maxD; m += 5) {
    const major = m % step === 0, yb = rulerY(1 - m / maxD), t = document.createElement('i');
    t.style.bottom = yb + 'px'; t.style.right = (rulerEdge(yb, false) + 8) + 'px'; t.style.width = (major ? 20 : m % 10 === 0 ? 14 : 8) + 'px';
    if (m >= maxD - 8) t.className = 'dg';   // the last 8 m: the red zone
    if (major && m) t.innerHTML = `<span>${m}</span>`;
    gTicks.appendChild(t);
  }
}
function updateGauge() {
  const d = clamp(-act.pos.y, 0, gaugeMax);
  const yb = rulerY(1 - d / gaugeMax); gMark.style.bottom = yb + 'px'; gMark.style.right = (rulerEdge(yb, false) + 6) + 'px';
  const fl = !!act.floating, ab = !fl && !!act.airborne;   // at the waterline: "0 m · surfaced"; in a leap: "+N.N m" above the waves
  const txt = fl ? 'f' : ab ? 'a' + Math.max(0, act.air).toFixed(1) : d.toFixed(1), red = act.limit > 0.01;
  if (txt !== gShown) { gShown = txt; $('gVal').textContent = fl ? tr('0 m · surfaced') : ab ? tr('+{h} m', { h: nf1.format(Math.max(0, act.air)) }) : '-' + nf1.format(d) + 'm' }
  gauge.classList.toggle('red', red);
  // dim the gauge with the surroundings: bright in sunlit water, quiet in the dark depths (full strength when the limit warning is red)
  const bg = scene.background, lum = bg ? 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b : 0.3;
  gauge.style.opacity = (red ? 1 : clamp(0.28 + lum * 2.6, 0.28, 1)).toFixed(2);
  $('speedGauge').style.opacity = clamp(0.28 + lum * 2.6, 0.28, 1).toFixed(2);   // the speed ruler dims exactly like the depth gauge
}

// ---------- fleet wiring: active stats, model swap, equipment-driven controls ----------
function applyFleet() {
  fst = fleet.stats(); sub.setStats(fst);
  if (fst.maxDepth !== gaugeMax) buildGauge(fst.maxDepth);
  input.setLateral(fst.lateral);
  if (lampMode === 'red' && !fst.redLight) { lampMode = 'on'; lampLabel(); }
  subModel.setLampWide(fst.lamp2);   // Headlight Mk II: wider cones on the active sub's own lights
  for (const id of ['lampBtn', 'vfLamp']) $(id).hidden = !fst.hasLamp;   // no flashlight yet: no lamp buttons, F does nothing
  miniBtn.hidden = !fst.mini; if (!fst.mini) recallMini(false); else warmMini();
  if (!fst.periscope) peri.want = false;
  $('vfZoom').hidden = fst.zoomLevels.length < 2; zoom = clamp(zoom, ...zoomRange()); zoomLabel();
  setIntroText(input.touchUI);
}
const note = (m) => submarineOpen() ? toast(m) : say(m);   // the quiet line sits under the Submarine panel
/** Swap the active submarine: new model in place (position, heading and velocity kept), new stats, items and damage. */
function swapSub(id) {
  if (id === fleet.active || !fleet.owns(id)) return false;
  recallMini(false);   // the mini sub comes home before the main sub is swapped
  const to = SUBS[id], limit = fleet.stats(id).maxDepth * (1 - 0.6 * fleet.damageOf(id));
  if (-sub.pos.y > limit - 3) { note(tr('too deep for {name} — rise first', { name: to.name })); return false; }
  const old = subModel; old.setHidden(false); old.setLamps(0); scene.remove(old.group);
  subModel = modelOf(id); scene.add(subModel.group);
  subModel.group.position.copy(old.group.position); subModel.group.rotation.copy(old.group.rotation);
  sub.setModel(subModel);
  fleet.switchTo(id);   // moves hull damage to the new sub, then applyFleet() applies its stats
  lampLevel = 0; peri.want = false; peri.k = 0; subModel.setPeriscope(0, PERI.lift);   // the mast of the old sub is gone: the new one starts retracted
  note(tr('sub: {name}', { name: to.name }));
  bus.emit('swap', { id });
  return true;
}
fleet.onChange(applyFleet);
buildGauge(fst.maxDepth); applyFleet();

// ---------- loop ----------
bus.on('hit', () => {   // the first time the hull is damaged: explain what it costs and where to fix it
  if (sub.damage <= 0 || localStorage.getItem('drift-dmg-hint')) return;
  try { localStorage.setItem('drift-dmg-hint', '1'); } catch {}
  setTimeout(() => say('Damage cracks your camera lens and lowers what your snapshots sell for. Repair the sub in the Submarine window (Equipment tab).', 9000), 700);
});
bus.on('bowride', () => {   // the first time dolphins ride the bow wave: one quiet note per install
  if (localStorage.getItem('drift-bow-hint')) return;
  try { localStorage.setItem('drift-bow-hint', '1'); } catch {}
  say('Dolphins are riding your bow wave', 6000);
});
const hurtEl = $('hurt'), sgNow = $('sgNow'), sgTicks = $('sgTicks'), sgNoiseI = $('sgNoiseI'), sgTarget = $('sgTarget'), sgHeatI = $('sgHeatI');
sgNoiseI.innerHTML = svg('soundOn', 26); sgHeatI.innerHTML = svg('thermo', 26);
function layoutRuler() {
  const key = document.body.classList.contains('lat') ? 'lat' : 'bar'; if (key === rulerKey) return; rulerKey = key;
  sgTicks.textContent = '';
  for (let i = 0; i <= 8; i++) { const yb = RULER_PAD + (i / 8) * (JOY_H - 2 * RULER_PAD), e = document.createElement('i');
    e.style.bottom = yb + 'px'; e.style.left = (rulerEdge(yb) + 8) + 'px'; e.style.width = (i % 2 ? 12 : 20) + 'px'; sgTicks.appendChild(e); }
} 
let seenHits = 0, crackKey = '', wasHot = false;
// HUD write caches: DOM is touched only when the value changed (text at most ~8 Hz where it moves continuously)
let hudAcc = 0, hudTick = false, hurtS = '', crossT = '', crossC = '', crossO = '', zgKnobY = -1, zgValS = '', vfDepthS = '';
let sgNowB = -1, sgNowK = '', sgTgtB = -1, sgTgtK = '', sgTgtHid = null, sgW = false, speedS = '', noiseTitleS = '', noiseCls = -1, heatCls = -1, zgLv = null;
const q05 = (v) => Math.round(v * 2) / 2;   // half-pixel precision
let last = performance.now(), fpsAcc = 0, fpsN = 0, lowTime = 0;
const _tmp = new THREE.Vector3(); let baseFov = 62;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000; last = now;
  if (dt > 0.1) dt = 0.1;
  shared.uTime.value += dt;
  const t = shared.uTime.value;
  fitMsgs(dt);

  let inp = !started ? idleInput : vf ? vfInput : input;
  // dynamic resolution
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 2) {
    const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0;
    if (fps < 40 && pixelRatio > 0.8) { pixelRatio = Math.max(0.75, pixelRatio - 0.25); resize(); }
    else if (fps > 58 && pixelRatio < Math.min(devicePixelRatio || 1, 2) - 0.01) { lowTime += 1; if (lowTime > 3) { pixelRatio = Math.min(Math.min(devicePixelRatio || 1, 2), pixelRatio + 0.25); lowTime = 0; resize(); } }
  }

  { const po = panelOpen();   // panels: release the mouse, move focus in, and hand it back to the game when the last one closes
    if (po && document.pointerLockElement) document.exitPointerLock();
    if (po && !hadPanel) { const r = panelRoot(), f = r.querySelector('button.ib, #donateX, button'); f && f.focus({ preventScroll: true }); }
    else if (!po && hadPanel && document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    hadPanel = po; }
  if (!(album.isOpen || encyclopedia.isOpen || submarineOpen())) input.tick(dt);
  if (input.hints && !input.touchUI) {   // Alt: key badges wherever a key does the same as a button: top bar, panels, camera view
    numbered().forEach((b, i) => { b.dataset.key = String(i + 1); });
    const mark = (sel, k) => document.querySelectorAll(sel).forEach((n) => { n.dataset.key = k; });
    mark('#albumClose, #viewClose, #vfExit, .fpanel button[id$="Close"], #donateX', 'Esc');   // encyclopedia buttons and tabs carry their own data-key
    mark('#viewPrev', '←'); mark('#viewNext', '→'); mark('#shutter', tr('Space')); mark('#vfZoom', '+ −'); mark('#vfLamp', 'L'); mark('#vfMini', 'G'); mark('#vfPeri', 'V'); mark('#miniLever', 'W S');
    mark('#mapBtn', '8'); mark('#navMapBox.canmap', '8');   // the minimap opens the Full map on a double tap (features/nav-hud.js sets .canmap with the item)
  }
  document.body.classList.toggle('kbhint', input.hints && !input.touchUI);
  // the autopilot (features/autopilot.js) hands the sub its own controls while it flies; panels never stop it. In the camera view the aiming then moves a camera-only look offset, the hull keeps its course
  let apOn = false;
  { const ap = game.autopilot, a = ap && !mini.on ? ap.pre(dt, started, vf) : null; if (a) { inp = a; apOn = true; } }
  if (vf && apOn) {
    const k = 0.002 / zoom, lx = input.takeLookX(), ly = input.takeLookY();
    vfLook.yaw = clamp(vfLook.yaw - lx * k - input.turn * 0.9 * dt / zoom, -1.3, 1.3); vfLook.pitch = clamp(vfLook.pitch - ly * k, -0.9, 0.9);
  } else if (vfLook.yaw || vfLook.pitch) { const d = Math.exp(-dt * 6); vfLook.yaw = Math.abs(vfLook.yaw) < 1e-3 ? 0 : vfLook.yaw * d; vfLook.pitch = Math.abs(vfLook.pitch) < 1e-3 ? 0 : vfLook.pitch * d; }
  // the main sub idles (pinned, engines off) while the mini is out; the player's sub (`act`) drives fauna, terrain, bubbles and audio
  sub.update(dt, mini.on ? idleInput : inp, terrain, field, fauna);
  if (mini.on) {
    miniInput.thr = mini.guide(sub, started ? mini.thrustOf(input) : 0);
    mini.sub.update(dt, miniInput, terrain, field, fauna); mini.wall(sub);
  }
  act = mini.on ? mini.sub : sub;
  if (act !== seenAct) { seenAct = act; seenHits = act.hitCount; }
  if (act.bumped) { act.bumped = false; if (Math.abs(input.lever) > 0.02) { input.lever = 0; say('bump – engine stopped'); } }
  if (sub.bumped) sub.bumped = false;
  terrain.update(act.pos.x, act.pos.z, 1);
  fauna.profile = fleet.active;
  fauna.update(dt, act, daylight.phase);
  bubbles.update(dt, t, act.propPos, act);

  // camera: lags the sub's heading, pulls back with speed
  cam.yaw = angLerp(cam.yaw, sub.yaw, 1 - Math.exp(-dt * 2.2));
  cam.pitch += (sub.pitch * 0.55 - cam.pitch) * (1 - Math.exp(-dt * 2));   // the camera swings below a climbing sub (above a diving one), so the view tilts with the dive
  // portrait screens see far less sideways, so pull the camera back to keep the sub (and its surroundings) framed
  const portrait = camera.aspect < 1 ? Math.pow(1 / camera.aspect, 0.7) : 1;
  const dist = (5.6 + sub.speed * 0.22) * portrait * chaseK * DBG.chase, cp = Math.cos(cam.pitch);
  camDesired.set(sub.pos.x - Math.sin(cam.yaw) * cp * dist, sub.pos.y - Math.sin(cam.pitch) * dist + 1.5, sub.pos.z - Math.cos(cam.yaw) * cp * dist);
  cam.pos.lerp(camDesired, 1 - Math.exp(-dt * 5));
  const gh = field.heightAt(cam.pos.x, cam.pos.z) + 1.0;
  if (cam.pos.y < gh) cam.pos.y = gh;
  // no ceiling any more: the chase camera follows the sub through the waterline (the medium is decided each frame below)
  camera.position.copy(cam.pos);
  _tmp.copy(sub.pos).addScaledVector(sub.fwd, 3.2); _tmp.y += 0.2;
  cam.look.lerp(_tmp, 1 - Math.exp(-dt * 8));
  camera.lookAt(cam.look);
  baseFov += ((DBG.fov + Math.min(8, sub.speed * 0.8)) - baseFov) * 0.1;
  // periscope: out while the camera view is open and the sub is free; in again when the view closes, the mini sub flies or a mini game holds the sub
  if (peri.want && !(vf && peri.ok)) peri.want = false;
  peri.k = periStep(peri.k, peri.want, dt); subModel.setPeriscope(periEase(peri.k), PERI.lift);
  // viewfinder: glide from the chase camera into the sub's own eye
  vfBlend += ((vf ? 1 : 0) - vfBlend) * (1 - Math.exp(-dt * 7));
  if (vfBlend < 0.002) vfBlend = 0; else if (vfBlend > 0.998) vfBlend = 1;
  if (vfBlend > 0) {
    vfPose(_vp, _vq);
    camera.position.lerp(_vp, vfBlend); camera.quaternion.slerp(_vq, vfBlend);
  }
  if (mini.on) { subModel.setHidden(false); mini.model.setHidden(vfBlend > 0.75); } else subModel.setHidden(vfBlend > 0.75);   // the eye's own hull is hidden; the main sub stays visible while the mini is out
  vfFovNow += (zoomFov(zoom) - vfFovNow) * (1 - Math.exp(-dt * 10));
  const fov = baseFov + (vfFovNow - baseFov) * vfBlend;
  if (Math.abs(fov - camera.fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  hudAcc += dt; hudTick = hudAcc >= 0.125; if (hudTick) hudAcc = 0;
  if (vf) {   // blur-risk hint: the crosshair ring trembles and widens while the shot would come out smeared
    const b = motionBlur(camera.fov).amount, cross = vfCross;
    const j = b * 15, red = clamp(b * 3, 0, 1);   // trembles harder and turns red the more the shot would smear
    const tf = b > 0.04 ? `translate(${((Math.random() - 0.5) * j).toFixed(1)}px, ${((Math.random() - 0.5) * j).toFixed(1)}px) scale(${(1 + b * 0.9).toFixed(2)})` : '';   // jitter: new random each frame, on purpose
    if (tf !== crossT) { crossT = tf; cross.style.transform = tf; }
    const bc = red > 0.02 ? `rgb(255, ${Math.round(255 - 175 * red)}, ${Math.round(255 - 195 * red)})` : '';
    if (bc !== crossC) { crossC = bc; cross.style.borderColor = bc; }
    const op = (1 - 0.2 * b).toFixed(2);
    if (op !== crossO) { crossO = op; cross.style.opacity = op; }
  }

  weather.update(dt); sea.update(shared.uTime.value, weather.cur);
  { const p = camera.position, hgt = p.y - sea.waterline(p.x, p.z), x = clamp(0.5 - hgt / 0.5, 0, 1);   // the medium of the lens: smooth within +-0.25 m of the local waterline
    game.camAir = hgt > 0; game.camWater = x * x * (3 - 2 * x); mediumClip(camera, game.camAir); }
  updateWater(camera.position.y, dt);
  if (mini.on) mini.tick(t, fst.hasLamp ? lampLevel : 0, lampMode === 'red' && fst.redLight, input);
  surface.follow(camera.position);
  snow.u.uCam.value.copy(camera.position); shafts.u.uCam.value.copy(camera.position);
  audio.update(dt, act, camera, fauna.voices, game);
  if (wantSnap) {
    if (!started || !vf || album.isOpen || snapPending >= 5) wantSnap = false;   // no camera, or five pictures still developing: the press is void
    else if (vfBlend > 0.95 && !snapBusy) {   // a press during the shutter interval or while the view glides into the eye waits for it
      wantSnap = false;
      // only the render blocks the shutter; readback, encoding, storing and page crops run in the background
      snapBusy = true; flashScreen();
      const shot = captureSnapshot(), developed = developSnapshot(shot);
      snow.u.uCam.value.copy(camera.position); shafts.u.uCam.value.copy(camera.position); surface.follow(camera.position);
      snapPending++; snapQueue = Promise.all([developed, snapQueue]).then(([d]) => storeSnapshot(d)).catch((e) => console.warn('snapshot failed', e)).finally(() => { snapPending--; });
      setTimeout(() => { snapBusy = false; }, 120);   // a short shutter interval, so one key press is one picture
    }
  }

  updateGauge();
  // damage feedback: red glow growing from the screen edges (no health bar), thump + shake on impact
  if (act.hitCount !== seenHits) { seenHits = act.hitCount; audio.thud(act.hitSev); }
  const glow = clamp(act.damage * 1.6 + act.hurtFlash * 0.55 + act.scrape * 0.12, 0, 1);
  { const hs = (glow * (act.damage > 0.4 ? 0.9 + 0.1 * Math.sin(t * 2.4) : 1)).toFixed(2); if (hs !== hurtS) { hurtS = hs; hurtEl.style.opacity = hs; } }
  if (act.hurtFlash > 0.02) { const k = act.hurtFlash * act.hurtFlash * 0.12; camera.position.x += (Math.random() - 0.5) * k; camera.position.y += (Math.random() - 0.5) * k; }
  if (vf) { const q = Math.round(act.damage * 100) + ':' + innerWidth + 'x' + innerHeight; if (q !== crackKey) { crackKey = q; const c = $('vfCracks'); c.width = innerWidth; c.height = innerHeight; drawCracks(c.getContext('2d'), c.width, c.height, act.damage); } }
  if (vf) {
    if (fst.zoomLevels !== zgLv) { zgLv = fst.zoomLevels; layoutZoomGauge(); }
    const ky = q05(ZG_PAD + zoomFrac(zoom) * (ZG_H - 2 * ZG_PAD)); if (ky !== zgKnobY) { zgKnobY = ky; zgKnob.style.bottom = ky + 'px'; }
    const zs = zoomText(zoom) + '×'; if (zs !== zgValS) { zgValS = zs; $('zgVal').textContent = zs; }
    if (hudTick) { const ds = tr('{d} m · {phase}', { d: Math.max(0, -act.pos.y).toFixed(0), phase: tr(daylight.phase) }) + (Math.abs(zoom - 1) > 0.05 ? ` · ${zoomText(zoom)}×` : ''); if (ds !== vfDepthS) { vfDepthS = ds; $('vfDepth').textContent = ds; } }
  }
  { // speed ruler hugging the throttle lever / joystick; a speaker shows when loud, a thermometer when the motor is hot
    const sp = sub.speed, radius = (3 + Math.pow(sp, 1.4) * 3.2) * (game.noiseFactor ?? 1), noise = clamp((radius - 3) / 24, 0, 1);
    layoutRuler(); const f = clamp(sp / rulerMax, 0, 1);
    const nb = q05(RULER_PAD + f * (JOY_H - 2 * RULER_PAD));
    if (nb !== sgNowB || rulerKey !== sgNowK) { sgNowB = nb; sgNowK = rulerKey; sgNow.style.bottom = nb + 'px'; sgNow.style.left = (rulerEdge(nb) + 6) + 'px'; }
    if (!sgW) { sgW = true; sgNow.style.width = '34px'; }
    { // keyboard thrust lever: where the speed will settle (one bar for forward and reverse, the sub's own movement shows the direction)
      const L = Math.abs(input.lever), T = L * 5.2 * sub.stats.thrust * sub.tweaks.thrust * (input.lever < 0 ? 0.45 : 1) * sub.motor.capK, vt = (-0.32 + Math.sqrt(0.1024 + 0.14 * T)) / 0.07, ft = clamp(vt / rulerMax, 0, 1), yb = RULER_PAD + ft * (JOY_H - 2 * RULER_PAD);
      const hid = input.touchUI || L < 0.005; if (hid !== sgTgtHid) { sgTgtHid = hid; sgTarget.hidden = hid; }
      const tb = q05(yb); if (tb !== sgTgtB || rulerKey !== sgTgtK) { sgTgtB = tb; sgTgtK = rulerKey; sgTarget.style.bottom = tb + 'px'; sgTarget.style.left = (rulerEdge(tb) + 6) + 'px'; } }
    if (hudTick) {
      const ss = tr('{v} kn', { v: nf1.format(sp * 1.94) }); if (ss !== speedS) { speedS = ss; $('speed').textContent = ss; }
      const nt = tr('Speed and noise: animals notice you from about {r} m', { r: Math.round(radius) }); if (nt !== noiseTitleS) { noiseTitleS = nt; sgNoiseI.title = nt; }
    }
    const nc = (noise >= 0.3 ? 1 : 0) | (noise >= 0.6 ? 2 : 0) | (noise < 0.6 ? 4 : 0);
    if (nc !== noiseCls) { noiseCls = nc; sgNoiseI.classList.toggle('on', noise >= 0.3); sgNoiseI.classList.toggle('r', noise >= 0.6); sgNoiseI.classList.toggle('y', noise < 0.6); }
    const mo = sub.motor, hot = mo.overheated || mo.heat >= 0.25;
    const hc = (hot ? 1 : 0) | (mo.overheated || mo.heat >= 0.7 ? 2 : 0) | (!mo.overheated && mo.heat < 0.7 ? 4 : 0) | (mo.overheated ? 8 : 0);
    if (hc !== heatCls) { heatCls = hc; sgHeatI.classList.toggle('on', hot); sgHeatI.classList.toggle('r', mo.overheated || mo.heat >= 0.7); sgHeatI.classList.toggle('y', !mo.overheated && mo.heat < 0.7); sgHeatI.classList.toggle('flash', mo.overheated); }
    if (mo.overheated !== wasHot) { wasHot = mo.overheated; say(wasHot ? 'motor overheating — ease off' : 'motor cooled down'); }
  }
  bus.emit('frame', { dt, t });
  for (const f of FEATURES) if (f.update) f.update(dt, game);
  gate();
  renderer.render(scene, camera);
}
const idleInput = { thrust: 0, turn: 0, rise: 0, boost: false, sens: 0, takeLookX: () => 0, takeLookY: () => 0 };
const gate = shaderGate(renderer, scene, camera);   // new shader programs link in the background instead of stalling a frame (src/gpu.js)
resize(); addEventListener('resize', resize);
// plug-in features (src/features.js) get the whole game state
const game = { worldKept, camAir: false, camWater: 1, sky, sea, THREE, scene, camera, renderer, canvas, field, terrain, fauna, sub, fleet, wallet, album, store, bestiary, encyclopedia, daylight, weather, audio, input,
  bubbles, snow, shafts, surface, say, toast, bus, params, swapSub, relocate, vfLook, resume, resumeState, resumeFlush, get resumed() { return resumed; }, setViewfinder, get subModel() { return subModel; }, get viewfinder() { return vf; }, get zoom() { return zoom; },
  get lampLevel() { return lampLevel; }, get lampMode() { return lampMode; }, setLampMode(m) { lampMode = m; lampLabel(); say(tr('lamps {mode}', { mode: tr(lampMode) })); },
  /** the Sub the player flies right now: the mini sub while it is detached (features that look at where the player is use this), else `sub` */
  get active() { return act; }, get detached() { return mini.on; }, mini, detachMini, recallMini, periscope: peri,
  /** true once any sub has floated at the waterline (localStorage 'drift-surfaced', set by sub.js); surface content (commissions, logbook rows) waits for it */
  get surfaced() { try { return localStorage.getItem('drift-surfaced') === '1'; } catch { return false; } } };
/** `__game.climate(x, z, out?)` = climateAt (a fresh result object when `out` is omitted); `.at` writes into a shared object; `.mul(speciesOrId, x, z)` the species affinity there; `.spot(zone, hemi, nx, nz)` the nearest zone centre */
game.climate = Object.assign((x, z, out = { w: {} }) => climateAt(x, z, out), { at: climateAt, mul: climateMul, spot: zoneSpot });
window.__game = game;
for (const f of FEATURES) f.init(game);
requestAnimationFrame((n) => { last = n; frame(n); });
window.__sim = { smearPass, get snapPending() { return snapPending; },
  bestiary, encyclopedia, drawCracks, setViewfinder, scorePhoto, album, wallet, store, weather, sub, fauna, terrain, field, camera, scene, input, renderer, seed,
  fleet, swapSub, setZoom, stepZoom, snapCam, captureSnapshot, developSnapshot, storeSnapshot, motionBlur, mini, periscope: peri, detachMini, recallMini, get act() { return act; },
  get zoom() { return zoom; }, get lastShot() { return lastShot; }, get stats() { return fst; },
};

if (!bridge && 'serviceWorker' in navigator && location.protocol !== 'file:' && !params.has('nosw')) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
