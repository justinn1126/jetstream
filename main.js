import * as THREE from './three.module.min.js';
import { MAP, height, sitesNear, fromLocal, clamp } from './terrain.js';
import { geo } from './nyc.js';
import { PlanarReflection } from './reflection.js';
import { Environment, Ocean, WEATHER, shared, patchMaterial } from './environment.js';
import { World } from './world.js';
import { AIRCRAFT, createAircraft } from './aircraft.js';
import { Flight, MODES, MODE_LABEL } from './physics.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { CameraRig, Cockpit, CAMERA_LABEL, CAMERAS } from './camera.js';
import { Post, GRADES } from './post.js';
import { Missions, CHALLENGES } from './missions.js';
import { Hud, WorldMap } from './hud.js';
import { Menu } from './menu.js';

const $ = (id) => document.getElementById(id);
const isXbox = /Xbox/i.test(navigator.userAgent);

const PRESETS = {
  low: { renderScale: 0.67, viewDistance: 26000, lod: 1.25, trees: 0.4, clouds: 'low', ao: false, motionBlur: false, bloom: false, aa: true, shadows: false, reflections: false, godRays: false },
  medium: { renderScale: 0.85, viewDistance: 40000, lod: 1.45, trees: 0.8, clouds: 'medium', ao: true, motionBlur: true, bloom: true, aa: true, shadows: true, reflections: true, godRays: true },
  high: { renderScale: 1, viewDistance: 60000, lod: 1.8, trees: 1.3, clouds: 'high', ao: true, motionBlur: true, bloom: true, aa: true, shadows: true, reflections: true, godRays: true },
};
const DEFAULTS = {
  preset: 'medium', ...PRESETS.medium, dynamicRes: true,
  mode: 'assisted', sensitivity: 1, invertY: false, volume: 0.6, shake: 1, showFps: true, showHud: true, rumble: true,
  timeRate: 60, time: 10.5, weather: 'scattered', aircraft: 0, map: 'original', grade: 'golden',
};
const settings = { ...DEFAULTS };
try { Object.assign(settings, JSON.parse(localStorage.getItem('jetstream-settings') || '{}')); } catch { /* storage unavailable */ }
const saveSettings = () => { try { localStorage.setItem('jetstream-settings', JSON.stringify(settings)); } catch { /* storage unavailable */ } };

const game = {
  state: 'loading', // loading | menu | flying | paused | map | crashed | result
  waypoint: null, nearSites: [], origin: new THREE.Vector3(), hintTime: 0, frames: 0,
};

let renderer, scene, camera, env, ocean, world, post, hud, worldMap, rig, cockpit, missions, menu, input, sound;
let flight, plane, fireball;
const fps = { value: 60, acc: 0, n: 0 };
let dynScale = 1;
let mirror;
const MAPS = {
  original: { name: 'Original World', field: 'Haven International', air: { x: 1500, z: 2500, heading: -0.35, alt: 900, note: 'Skip the takeoff: 900 m over the coast' } },
  nyc: { name: 'New York City', field: 'John F. Kennedy Intl', air: (() => { const [x, z] = geo(40.668, -74.047); return { x, z, heading: 0.55, alt: 480, note: 'Skip the takeoff: over the harbour, Manhattan ahead' }; })() },
};
const home = () => sitesNear(0, 0, 40000).find((s) => s.id === (MAP === 'nyc' ? 'jfk' : 'home'));

function setMap(id) {
  settings.map = MAPS[id] ? id : 'original';
  missions.stop();
  missions.clearRings();
  game.waypoint = null;
  if (world.setMap(settings.map)) { game.nearSites = []; hud.mini.view = worldMap.raster.view = null; }
}

function progress(pct, label) {
  $('load-bar').style.width = pct + '%';
  $('load-label').textContent = label;
  return new Promise((res) => setTimeout(res, 30));
}

async function init() {
  await progress(5, 'Checking graphics support…');
  const canvas = $('view');
  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) throw new Error('WebGL 2 is not available in this browser. Update Microsoft Edge, then reload the page.');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = true;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); window.jetstreamError('The graphics context was lost. Reload the page; if it happens again choose the Low preset.'); });

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 2, 110000);

  input = new Input();
  sound = new Sound();
  sound.volume = settings.volume;
  input.onActivity = () => sound.unlock();

  await progress(18, 'Baking the atmosphere and clouds…');
  env = new Environment(renderer, scene);
  env.onThunder = () => sound.burst(0.8, 220, 2.5);
  await progress(32, 'Filling the oceans…');
  ocean = new Ocean(scene);
  await progress(45, 'Carving mountains and valleys…');
  world = new World(scene, settings, ocean);
  post = new Post(renderer, settings);
  await progress(58, 'Assembling aircraft…');
  plane = new THREE.Group();
  scene.add(plane);
  rig = new CameraRig(camera);
  cockpit = new Cockpit();
  hud = new Hud($('hud'));
  worldMap = new WorldMap($('map-canvas'));
  menu = new Menu($('menu'), sound);
  missions = new Missions(scene, { toast, result: showResult, sound: (n) => sound[n]() });
  mirror = new PlanarReflection();
  setAircraft(settings.aircraft);
  setMap(settings.map);
  applySettings();

  await progress(68, 'Streaming terrain around Haven International…');
  resetToRunway();
  resize();
  // Warm up: wait for the first ring of terrain so the menu opens onto a finished world.
  const t0 = performance.now();
  while (performance.now() - t0 < 25000) {
    world.update(flight.pos.x, flight.pos.y, flight.pos.z);
    world.updateSites(flight.pos.x, flight.pos.z);
    const waiting = world.pending.size;
    const n = world.tiles.size;
    await progress(Math.min(92, 68 + n * 0.3), `Streaming terrain… ${n} sectors`);
    if (n > 40 && waiting < 2) break;
  }
  await progress(95, 'Compiling shaders…');
  renderFrame(0.016);
  const gl = renderer.getContext();
  if (gl.isContextLost()) throw new Error('The graphics context was lost during start-up. Reload the page.');
  await progress(100, 'Ready for takeoff');

  addEventListener('resize', resize);
  // Keep the controller's B button from navigating away from the game in Edge on Xbox.
  history.pushState({ jetstream: true }, '');
  addEventListener('popstate', () => history.pushState({ jetstream: true }, ''));
  input.onConnect = (on) => toast(on ? 'Controller connected' : 'Controller disconnected', on ? '' : 'Reconnect or use the keyboard');
  document.addEventListener('visibilitychange', () => { if (document.hidden && game.state === 'flying') pause(); });
  bindMapPointer();
  $('loading').hidden = true;
  game.state = 'menu';
  menu.replace(mainMenu);
  window.jetstreamReady = true;
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    try { tick(dt); } catch (err) { window.jetstreamError(err.stack || String(err)); return; }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- settings
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  // Cap the 3D resolution at 1080p; the canvas is upscaled by the browser.
  const base = Math.min(1, 1920 / w, 1080 / h);
  renderer.setSize(Math.round(w * base), Math.round(h * base), false);
  const s = settings.renderScale * dynScale * base;
  post.setSize(Math.max(2, Math.round(w * s)), Math.max(2, Math.round(h * s)));
  post.hasPrev = false;
  hud.resize();
}

function applySettings(rebuild) {
  input.sensitivity = settings.sensitivity;
  input.invertY = settings.invertY;
  sound.setVolume(settings.volume);
  rig.shakeAmount = settings.shake;
  env.timeRate = settings.timeRate;
  env.autoWeather = settings.weather === 'auto';
  if (settings.weather !== 'auto') env.setWeather(settings.weather);
  shared.uShadows.value = settings.shadows && settings.clouds !== 'off' ? 1 : 0;
  if (flight) flight.mode = settings.mode;
  if (rebuild) { world.rebuild(); }
  if (post) resize();
  saveSettings();
}

const cycle = (list, value, dir) => list[(list.indexOf(value) + dir + list.length) % list.length];
const nearest = (list, v) => list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));

function option(label, key, values, names, opts = {}) {
  return {
    id: 'opt-' + key, label,
    value: () => (names ? names[values.indexOf(settings[key])] ?? settings[key] : settings[key]),
    change: (d) => {
      settings[key] = cycle(values, typeof values[0] === 'number' ? nearest(values, settings[key]) : settings[key], d);
      if (opts.graphics) settings.preset = 'custom';
      applySettings(opts.rebuild);
    },
  };
}
const toggle = (label, key, opts) => option(label, key, [true, false], ['On', 'Off'], opts);

// ---------------------------------------------------------------- menu screens
const controlGuide = () => `
<div class="guide">
  <div class="pad">
    <svg viewBox="0 0 320 200" role="img" aria-label="Xbox controller diagram">
      <path d="M70 45 Q100 30 130 40 L190 40 Q220 30 250 45 Q290 70 300 150 Q305 190 270 180 L220 135 L100 135 L50 180 Q15 190 20 150 Q30 70 70 45Z" fill="#1b2a38" stroke="#6fd8ff" stroke-width="2"/>
      <circle cx="90" cy="75" r="18" fill="#0b141c" stroke="#8dffc0"/><text x="90" y="79">LS</text>
      <circle cx="195" cy="115" r="18" fill="#0b141c" stroke="#8dffc0"/><text x="195" y="119">RS</text>
      <path d="M118 103h10v-10h10v10h10v10h-10v10h-10v-10h-10z" fill="#0b141c" stroke="#8dffc0"/>
      <circle cx="232" cy="60" r="9" fill="#c9a400"/><text x="232" y="64">Y</text>
      <circle cx="214" cy="77" r="9" fill="#1463c9"/><text x="214" y="81">X</text>
      <circle cx="250" cy="77" r="9" fill="#c0392b"/><text x="250" y="81">B</text>
      <circle cx="232" cy="94" r="9" fill="#2e8b3d"/><text x="232" y="98">A</text>
      <circle cx="140" cy="75" r="7" fill="#0b141c" stroke="#fff"/><text x="140" y="62">View</text>
      <circle cx="180" cy="75" r="7" fill="#0b141c" stroke="#fff"/><text x="182" y="62">Menu</text>
      <rect x="65" y="22" width="55" height="14" rx="5" fill="#243b4e"/><text x="92" y="33">LB</text>
      <rect x="200" y="22" width="55" height="14" rx="5" fill="#243b4e"/><text x="228" y="33">RB</text>
      <rect x="75" y="3" width="36" height="15" rx="6" fill="#243b4e"/><text x="93" y="14">LT</text>
      <rect x="209" y="3" width="36" height="15" rx="6" fill="#243b4e"/><text x="227" y="14">RT</text>
    </svg>
  </div>
  <table>
    <tr><th>Action</th><th>Xbox</th><th>Keyboard</th></tr>
    <tr><td>Pitch / roll (pull back to climb)</td><td>Left stick</td><td>W S / A D, arrows</td></tr>
    <tr><td>Camera look</td><td>Right stick</td><td>I J K L</td></tr>
    <tr><td>Throttle up</td><td>RT</td><td>Shift or =</td></tr>
    <tr><td>Throttle down / brakes</td><td>LT</td><td>Ctrl or -</td></tr>
    <tr><td>Afterburner</td><td>A (hold)</td><td>Space</td></tr>
    <tr><td>Flight assistance on/off</td><td>B</td><td>F</td></tr>
    <tr><td>Landing gear</td><td>X</td><td>G</td></tr>
    <tr><td>Change camera</td><td>Y</td><td>C</td></tr>
    <tr><td>Rudder</td><td>LB / RB</td><td>Q / E</td></tr>
    <tr><td>Map</td><td>View</td><td>M or Tab</td></tr>
    <tr><td>Pause</td><td>Menu</td><td>Esc or P</td></tr>
    <tr><td>Change weather / advance time</td><td>D-pad ◀ / ▶</td><td>3 / 4</td></tr>
    <tr><td>Show or hide HUD</td><td>D-pad ▲</td><td>1</td></tr>
    <tr><td>Recentre camera</td><td>Right stick click</td><td>V</td></tr>
  </table>
</div>`;

function mainMenu() {
  return {
    id: 'main', title: 'JETSTREAM', subtitle: `Open-world jet flight  •  ${missions.rank}  •  ${missions.save.score} pts  •  ${(missions.save.distance / 1000).toFixed(0)} km flown`,
    items: [
      { id: 'btn-start', label: 'Start Flight', note: `${AIRCRAFT[settings.aircraft].name} on the runway at ${MAPS[MAP].field}`, action: () => startFlight('runway') },
      { id: 'btn-air', label: 'Start Airborne', note: MAPS[MAP].air.note, action: () => startFlight('air') },
      {
        id: 'opt-map', label: 'Map', value: () => MAPS[MAP].name,
        change: () => {
          setMap(MAP === 'nyc' ? 'original' : 'nyc');
          resetToRunway(); saveSettings(); menu.render();
        },
      },
      { id: 'btn-aircraft', label: 'Aircraft Selection', action: () => menu.push(aircraftMenu) },
      { id: 'btn-challenges', label: 'Challenges', note: 'Landings and timed gate runs', action: () => menu.push(challengeMenu) },
      { id: 'btn-map', label: 'World Map', action: () => openMap('menu') },
      { id: 'btn-settings', label: 'Settings', action: () => menu.push(settingsMenu) },
      { id: 'btn-graphics', label: 'Graphics Settings', action: () => menu.push(graphicsMenu) },
    ],
    extra: input.padName ? '' : '<div class="hint">Controller: press any button to connect. Keyboard works too.</div>',
  };
}

function aircraftMenu() {
  const s = AIRCRAFT[settings.aircraft];
  const bar = (name, v) => `<div class="stat"><span>${name}</span><div><i style="width:${clamp(v * 100, 6, 100)}%"></i></div></div>`;
  return {
    id: 'aircraft', title: 'Aircraft Selection',
    extra: `<div class="spec"><b>${s.name}</b> — ${s.class}<br>${s.desc}
      ${bar('Top speed ' + Math.round(s.vmax * 1.944) + ' kt', s.vmax / 1150)}${bar('Acceleration', s.boost / 30)}${bar('Agility', s.roll / 4.8)}${bar('Easy landing', 1 - (s.vstall - 45) / 65)}</div>`,
    items: AIRCRAFT.map((a, i) => ({
      id: 'plane-' + a.id, label: (i === settings.aircraft ? '● ' : '○ ') + a.name, note: a.class,
      action: () => { settings.aircraft = i; setAircraft(i); resetToRunway(); saveSettings(); menu.render(); },
    })).concat([{ id: 'btn-fly-selected', label: 'Fly this aircraft', action: () => startFlight('runway') }, { id: 'btn-back', label: 'Back', action: () => menu.back() }]),
  };
}

function challengeMenu() {
  return {
    id: 'challenges', title: 'Challenges',
    items: CHALLENGES.map((c) => {
      const best = missions.save.best[c.id];
      return { id: 'ch-' + c.id, label: c.name, note: c.desc + (best ? `  Best: ${c.kind === 'gates' ? best.toFixed(1) + 's' : best + '/1000'}` : ''), action: () => startChallenge(c.id) };
    }).concat([{ id: 'btn-back', label: 'Back', action: () => menu.back() }]),
  };
}

function settingsMenu() {
  return {
    id: 'settings', title: 'Settings', wide: true,
    items: [
      { id: 'btn-guide', label: 'Controller & keyboard guide', action: () => menu.push(guideMenu) },
      option('Flight model', 'mode', MODES, MODES.map((m) => MODE_LABEL[m])),
      option('Stick sensitivity', 'sensitivity', [0.5, 0.7, 0.85, 1, 1.2, 1.4]),
      toggle('Invert pitch', 'invertY'),
      option('Weather', 'weather', [...Object.keys(WEATHER), 'auto'], [...Object.values(WEATHER).map((w) => w.label), 'Changing']),
      {
        id: 'opt-time', label: 'Time of day', value: () => `${String(Math.floor(env.time)).padStart(2, '0')}:${String(Math.floor((env.time % 1) * 60)).padStart(2, '0')}`,
        change: (d) => { env.time = (Math.round(env.time) + d + 24) % 24; },
      },
      option('Day/night speed', 'timeRate', [0, 1, 60, 240, 900], ['Frozen', 'Real time', '60×', '240×', '900×']),
      option('Volume', 'volume', [0, 0.2, 0.4, 0.6, 0.8, 1], ['Off', '20%', '40%', '60%', '80%', '100%']),
      option('Camera shake', 'shake', [0, 0.5, 1, 1.5], ['Off', 'Low', 'Normal', 'High']),
      toggle('Vibration', 'rumble'),
      toggle('HUD', 'showHud'),
      toggle('FPS counter', 'showFps'),
      { id: 'btn-reset-progress', label: 'Reset saved progress', note: 'Rings, discoveries, scores and distance', action: () => menu.push(confirmReset) },
      { id: 'btn-back', label: 'Back', action: () => menu.back() },
    ],
  };
}
const confirmReset = () => ({
  id: 'confirm', title: 'Reset all progress?',
  items: [
    { id: 'btn-no', label: 'Keep my progress', action: () => menu.back() },
    { id: 'btn-yes', label: 'Erase it', action: () => { missions.resetProgress(); menu.back(); toast('Progress erased'); } },
  ],
});
const guideMenu = () => ({ id: 'guide', title: 'Controls', wide: true, extra: controlGuide(), items: [{ id: 'btn-back', label: 'Back', action: () => menu.back() }] });

function graphicsMenu() {
  const g = { graphics: true };
  return {
    id: 'graphics', title: 'Graphics Settings', wide: true,
    subtitle: `${isXbox ? 'Xbox detected. ' : ''}Medium is recommended for Xbox.`,
    items: [
      {
        id: 'opt-preset', label: 'Preset', value: () => settings.preset.toUpperCase(),
        change: (d) => { const p = cycle(['low', 'medium', 'high'], settings.preset === 'custom' ? 'medium' : settings.preset, d); Object.assign(settings, PRESETS[p], { preset: p }); dynScale = 1; applySettings(true); },
      },
      option('Render scale', 'renderScale', [0.5, 0.67, 0.75, 0.85, 1], ['50%', '67%', '75%', '85%', '100%'], g),
      toggle('Dynamic resolution', 'dynamicRes', g),
      option('View distance', 'viewDistance', [18000, 26000, 40000, 60000], ['18 km', '26 km', '40 km', '60 km'], g),
      option('Terrain detail', 'lod', [1.1, 1.25, 1.45, 1.8], ['Low', 'Medium', 'High', 'Ultra'], g),
      option('Vegetation', 'trees', [0, 0.4, 0.8, 1.3], ['Off', 'Sparse', 'Normal', 'Dense'], { graphics: true, rebuild: true }),
      option('Volumetric clouds', 'clouds', ['off', 'low', 'medium', 'high'], ['Off', 'Low', 'Medium', 'High'], g),
      toggle('Cloud shadows', 'shadows', g),
      toggle('Ambient occlusion', 'ao', g),
      toggle('Motion blur', 'motionBlur', g),
      toggle('Bloom', 'bloom', g),
      toggle('Edge smoothing', 'aa', g),
      toggle('Water reflections (New York)', 'reflections', g),
      toggle('Light shafts (New York)', 'godRays', g),
      option('Colour grade (New York)', 'grade', Object.keys(GRADES), Object.values(GRADES).map((v) => v.label)),
      { id: 'btn-back', label: 'Back', action: () => menu.back() },
    ],
  };
}

function pauseMenu() {
  return {
    id: 'pause', title: 'Paused', onBack: resume,
    subtitle: missions.status() || 'Free flight',
    items: [
      { id: 'btn-resume', label: 'Resume', action: resume },
      { id: 'btn-map', label: 'World Map', action: () => openMap('paused') },
      { id: 'btn-challenges', label: 'Challenges', action: () => menu.push(challengeMenu) },
      { id: 'btn-runway', label: 'Reset to nearest runway', action: () => startFlight('nearest') },
      { id: 'btn-settings', label: 'Settings', action: () => menu.push(settingsMenu) },
      { id: 'btn-graphics', label: 'Graphics Settings', action: () => menu.push(graphicsMenu) },
      ...(missions.active ? [{ id: 'btn-abandon', label: 'Abandon challenge (free flight)', action: () => { missions.stop(); resume(); } }] : []),
      { id: 'btn-quit', label: 'Main Menu', action: toMainMenu },
    ],
  };
}

function crashMenu(reason) {
  return () => ({
    id: 'crash', title: 'Aircraft lost', subtitle: reason,
    items: [
      { id: 'btn-retry', label: missions.active ? 'Retry challenge' : 'Fly again from here', action: () => (missions.active ? startChallenge(missions.active.id) : startFlight('recover')) },
      { id: 'btn-runway', label: 'Return to nearest runway', action: () => { missions.stop(); startFlight('nearest'); } },
      { id: 'btn-quit', label: 'Main Menu', action: toMainMenu },
    ],
  });
}

function showResult(challenge, ok, title, detail) {
  if (!ok) return; // the crash screen covers failures
  sound.fanfare();
  game.state = 'result';
  menu.replace(() => ({
    id: 'result', title, subtitle: `${challenge.name}  —  ${detail}`, onBack: () => { missions.stop(); resume(); },
    items: [
      { id: 'btn-continue', label: 'Continue in free flight', action: () => { missions.stop(); resume(); } },
      { id: 'btn-retry', label: 'Try again', action: () => startChallenge(challenge.id) },
      { id: 'btn-quit', label: 'Main Menu', action: toMainMenu },
    ],
  }));
}

// ---------------------------------------------------------------- game flow
function setAircraft(i) {
  settings.aircraft = clamp(i | 0, 0, AIRCRAFT.length - 1);
  plane.clear();
  plane.add(createAircraft(AIRCRAFT[settings.aircraft]));
  flight = new Flight(AIRCRAFT[settings.aircraft], world);
  flight.mode = settings.mode;
  window.__jet = { game, settings, startFlight, placeFlight, setMap, get flight() { return flight; }, world, env, rig, menu, missions, post, input, renderer, camera };
}

function placeFlight(x, y, z, heading, speed, throttle) {
  flight.reset(x, y, z, heading, speed, throttle);
  flight.mode = settings.mode;
  if (fireball) fireball.visible = false;
  plane.visible = true;
  rebase(true);
  rig.snap(flight);
  post.hasPrev = false;
}

function resetToRunway(site) {
  site ||= home();
  const p = fromLocal(site, 0, -site.len / 2 + 200);
  placeFlight(p.x, site.elev + 0.55 + flight.spec.gear, p.z, site.heading, 0, 0);
}

function nearestAirfield(x, z) {
  for (let r = 30000; r < 500000; r *= 2) {
    const list = sitesNear(x, z, r).filter((s) => s.type !== 'city');
    if (list.length) return list.sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
  }
  return home();
}

function airStart(x, z, heading, alt) {
  let top = 0;
  for (let i = -3; i <= 6; i++) top = Math.max(top, height(x + Math.sin(heading) * i * 600, z - Math.cos(heading) * i * 600));
  placeFlight(x, top + alt, z, heading, flight.spec.vmax * 0.38, 0.6);
}

function startFlight(where) {
  sound.unlock();
  if (where !== 'recover') {
    // Undo any weather a challenge forced.
    if (missions.active && settings.weather !== 'auto') env.setWeather(settings.weather);
    missions.stop();
  }
  if (where === 'runway') resetToRunway();
  else if (where === 'nearest') resetToRunway(nearestAirfield(flight.pos.x, flight.pos.z));
  else if (where === 'recover') airStart(flight.pos.x, flight.pos.z, flight.heading * Math.PI / 180, 700);
  else if (where === 'air') { const a = MAPS[MAP].air; airStart(a.x, a.z, a.heading, a.alt); }
  resume();
  hint(flight.onGround
    ? (input.lastDevice === 'keyboard' ? 'Hold SHIFT for throttle, then press S to lift off' : 'Hold RT for throttle, then pull the left stick back to lift off')
    : (input.lastDevice === 'keyboard' ? 'Y/C changes camera  •  M opens the map' : 'Y changes camera  •  View opens the map'), 9);
}

function startChallenge(id) {
  sound.unlock();
  setMap('original');           // challenges are laid out on the original map
  saveSettings();
  const s = missions.start(id);
  if (!s) return;
  if (s.approach) {
    env.time = s.time; env.setWeather(s.weather);
    placeFlight(s.x, s.y, s.z, s.heading, flight.spec.vstall * 1.45, 0.35);
    flight.gearDown = true; flight.gearPos = 1;
    flight.vel.y = -flight.speed * 0.05;
  } else placeFlight(s.x, s.y, s.z, s.heading, flight.spec.vmax * 0.34, 0.55);
  resume();
  hint(s.approach ? 'Follow the PAPI: two white, two red. Ease off throttle before touchdown.' : 'Fly through the glowing gate. The clock starts at gate 1.', 8);
}

function resume() {
  menu.close();
  $('map').hidden = true;
  game.state = 'flying';
  $('hud').hidden = false;
}
function pause() {
  game.state = 'paused';
  menu.replace(pauseMenu);
}
function toMainMenu() {
  if (missions.active && settings.weather !== 'auto') env.setWeather(settings.weather);
  missions.stop();
  $('map').hidden = true;
  resetToRunway();
  game.state = 'menu';
  menu.replace(mainMenu);
}

function openMap(from) {
  game.mapFrom = from;
  game.state = 'map';
  menu.close();
  $('map').hidden = false;
  worldMap.open(flight.pos.x, flight.pos.z);
}
function closeMap() {
  $('map').hidden = true;
  if (game.mapFrom === 'menu') { game.state = 'menu'; menu.replace(mainMenu); }
  else if (game.mapFrom === 'paused') pause();
  else resume();
}
function mapWaypoint() {
  const s = worldMap.picked();
  game.waypoint = s ? { x: s.x, y: s.elev + 80, z: s.z, label: s.name } : { x: worldMap.cx, y: Math.max(0, height(worldMap.cx, worldMap.cz)) + 200, z: worldMap.cz, label: 'WAYPOINT' };
  toast('Waypoint set', game.waypoint.label);
  sound.chime();
}
function mapFlyThere() {
  const s = worldMap.picked();
  missions.stop();
  game.waypoint = null;
  if (s && s.type !== 'city') { resetToRunway(s); toast('Ready for takeoff', s.name); }
  else airStart(worldMap.cx, worldMap.cz, flight.heading * Math.PI / 180, 800);
  resume();
}

function bindMapPointer() {
  const c = $('map-canvas');
  c.addEventListener('click', (e) => {
    const r = c.getBoundingClientRect();
    const p = worldMap.worldAt((e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height);
    worldMap.cx = p.x; worldMap.cz = p.z; worldMap.dirty = 0.05;
  });
  $('map-in').onclick = () => worldMap.zoom(0.6);
  $('map-out').onclick = () => worldMap.zoom(1.67);
  $('map-way').onclick = mapWaypoint;
  $('map-fly').onclick = mapFlyThere;
  $('map-close').onclick = closeMap;
}

function toast(title, sub = '') {
  const el = document.createElement('div');
  el.className = 'toast';
  const b = document.createElement('b'); b.textContent = title; el.appendChild(b);
  if (sub) { const s = document.createElement('span'); s.textContent = sub; el.appendChild(s); }
  const box = $('toasts');
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), 3800);
}
function hint(text, seconds) { game.hint = text; game.hintTime = seconds; }

// ---------------------------------------------------------------- effects
function explode() {
  if (!fireball) {
    const n = 260, pos = new Float32Array(n * 3), dir = [];
    for (let i = 0; i < n; i++) dir.push(new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(4 + Math.random() * 24));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, '#fff'); grad.addColorStop(1, '#000');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    fireball = new THREE.Points(geo, new THREE.PointsMaterial({ color: new THREE.Color(1.3, 0.38, 0.06), size: 2.4, map: new THREE.CanvasTexture(c), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    fireball.userData.dir = dir;
    fireball.frustumCulled = false;
    scene.add(fireball);
  }
  fireball.visible = true;
  fireball.userData.t = 0;
  fireball.userData.at = flight.pos.clone();
}
function updateExplosion(dt) {
  if (!fireball?.visible) return;
  const u = fireball.userData;
  u.t += dt;
  const a = fireball.geometry.attributes.position, k = 1 - Math.exp(-u.t * 1.8);
  u.dir.forEach((d, i) => a.setXYZ(i, d.x * k, d.y * k - u.t * u.t * 0.8, d.z * k));
  a.needsUpdate = true;
  fireball.position.set(u.at.x - game.origin.x, u.at.y, u.at.z - game.origin.z);
  fireball.material.opacity = clamp(1.4 - u.t / 3, 0, 1);
}

// ---------------------------------------------------------------- loop
function rebase(force) {
  const o = game.origin;
  if (force || Math.hypot(flight.pos.x - o.x, flight.pos.z - o.z) > 3000) {
    const x = Math.round(flight.pos.x / 1024) * 1024, z = Math.round(flight.pos.z / 1024) * 1024;
    if (!force || x !== o.x || z !== o.z) {
      const dx = x - o.x, dz = z - o.z;
      o.set(x, 0, z);
      world.shiftOrigin(x, z);
      camera.position.x -= dx; camera.position.z -= dz;
      post.hasPrev = false;
    }
  }
}

const gust = new THREE.Vector3();
function simulate(dt) {
  const c = input.flight;
  if (input.pressed('MENU')) return pause();
  if (input.pressed('VIEW')) return openMap('flying');
  if (input.pressed('Y')) { rig.cycle(); toast(CAMERA_LABEL[rig.mode] + ' camera'); }
  if (input.pressed('X')) {
    if (flight.onGround) toast('Gear locked', 'Cannot retract on the ground');
    else { flight.gearDown = !flight.gearDown; sound.burst(0.25, 500, 0.7); }
  }
  if (input.pressed('B')) {
    settings.mode = flight.mode = flight.mode === 'manual' ? 'assisted' : 'manual';
    saveSettings();
    toast(flight.mode === 'manual' ? 'Flight assistance OFF' : 'Flight assistance ON', flight.mode === 'manual' ? 'You have full control. Watch for stalls.' : 'Stability and stall protection active');
  }
  if (input.pressed('RS')) { rig.look.yaw = rig.look.pitch = 0; rig.free.yaw = 0; rig.free.pitch = 0.2; rig.free.dist = 2; }
  if (input.pressed('UP')) { settings.showHud = !settings.showHud; saveSettings(); }
  if (input.pressed('LEFT')) {
    const keys = Object.keys(WEATHER);
    settings.weather = cycle(keys, env.weatherKey, 1); applySettings();
    toast('Weather', WEATHER[env.weatherKey].label);
  }
  if (input.pressed('RIGHT')) { env.time = (env.time + 2) % 24; toast('Time advanced', `${Math.floor(env.time)}:00`); }
  if (rig.mode === 'free') { rig.zoomIn = input.now.UP; rig.zoomOut = 0; }

  // Turbulence
  const w = env.cur.wind, t = shared.uTime.value;
  gust.set(Math.sin(t * 0.9) + Math.sin(t * 2.3) * 0.5, Math.sin(t * 1.7) * 0.6, Math.cos(t * 1.1) + Math.sin(t * 2.9) * 0.4).multiplyScalar(w * w / 140);

  // Fixed substeps keep the flight model stable at low frame rates.
  const steps = Math.ceil(dt / (1 / 90));
  for (let i = 0; i < steps; i++) flight.update(dt / steps, c, gust);
  missions.update(dt, flight, game.origin);

  for (const ev of flight.events.splice(0)) {
    missions.onFlightEvent(ev, flight);
    if (ev.type === 'crash') {
      game.state = 'crashed';
      plane.visible = false;
      explode();
      sound.burst(1, 900, 2.2);
      if (settings.rumble) input.rumble(1, 1, 700);
      menu.replace(crashMenu(ev.reason));
      input.menuRepeat = 0.6;
    } else if (ev.type === 'touchdown') {
      sound.burst(0.4, 350, 0.5);
      if (settings.rumble) input.rumble(clamp(ev.sink / 6, 0.2, 1), 0.5, 250);
    } else if (ev.type === 'takeoff' && flight.speed > flight.spec.vstall) hint('Press X to raise the landing gear', 5);
  }
  if (flight.stalled) {
    game.warnTimer = (game.warnTimer || 0) - dt;
    if (game.warnTimer <= 0) { game.warnTimer = 0.7; sound.warn(); if (settings.rumble) input.rumble(0.4, 0.6, 200); }
  }
}

const vec = new THREE.Vector3(), camPrev = new THREE.Vector3(), camVel = new THREE.Vector3();
function renderFrame(dt) {
  const flying = game.state === 'flying';
  rebase(false);
  const o = game.origin;
  plane.position.set(flight.pos.x - o.x, flight.pos.y, flight.pos.z - o.z);
  plane.quaternion.copy(flight.quat);
  plane.children[0].userData.animate(dt, {
    pitch: flight.input.pitch, roll: flight.input.roll, yaw: flight.input.yaw,
    throttle: flight.throttle, boost: flight.boost, gearPos: flight.gearPos, engine: !flight.crashed,
  });

  if (game.state === 'menu') {
    // Slow orbit around the parked aircraft behind the menu.
    const a = performance.now() * 0.00008 + 2.2, d = flight.spec.cam * 1.15;
    camera.position.set(plane.position.x + Math.cos(a) * d, plane.position.y + d * 0.16, plane.position.z + Math.sin(a) * d);
    camera.up.set(0, 1, 0);
    camera.lookAt(plane.position);
    camera.rotateY(0.34); // place the aircraft to the right of the menu
    if (camera.fov !== 55) { camera.fov = 55; camera.updateProjectionMatrix(); }
  } else {
    rig.update(dt, flight, plane.position, flying ? input.look : { x: 0, y: 0 }, o);
  }
  camera.updateMatrixWorld();
  const inCockpit = rig.mode === 'cockpit' && game.state !== 'menu' && !flight.crashed;
  plane.visible = !flight.crashed && !inCockpit;

  camVel.set(camera.position.x + o.x, camera.position.y, camera.position.z + o.z).sub(camPrev).divideScalar(Math.max(dt, 0.001));
  camPrev.set(camera.position.x + o.x, camera.position.y, camera.position.z + o.z);
  if (camVel.length() > 2000) camVel.set(0, 0, 0);

  env.update(dt, camera, o, camVel, game.state === 'flying' || game.state === 'menu');
  env.dome.position.copy(camera.position);
  world.update(flight.pos.x, flight.pos.y, flight.pos.z);
  ocean.update(camera, o, env.cur);
  updateExplosion(dt);
  const nyc = MAP === 'nyc';
  const wet = nyc && settings.reflections && camera.position.y > 0.5;
  if (wet) {
    mirror.setSize(post.w, post.h);
    env.dome.visible = false;
    mirror.render(renderer, scene, camera, [ocean.mesh, env.dome]);
    env.dome.visible = true;
  }
  ocean.uniforms.uMirrorOn.value = wet ? 1 : 0;
  ocean.uniforms.uMirror.value = wet ? mirror.target.texture : null;
  ocean.uniforms.uMirrorMatrix.value.copy(mirror.matrix);
  if (inCockpit) cockpit.update(dt, flight, camera, shared.uLightDir.value, shared.uNight.value);

  const frac = flight.speed / flight.spec.vmax;
  post.render(scene, camera, {
    flash: env.lightning,
    grade: nyc ? settings.grade : 'classic',
    bloom: nyc ? 0.55 + shared.uNight.value * 0.25 : 0.55,
    sun: nyc && shared.uSunDir.value.y > -0.05 ? {
      dir: shared.uSunDir.value, color: shared.uSunColor.value,
      strength: 0.55 * clamp((shared.uSunDir.value.y + 0.05) * 8, 0, 1) * clamp(1 - (shared.uCover.value - 0.6) * 3, 0, 1),
    } : null,
    exposure: 0.95 + shared.uNight.value * 0.5,
    speed: flying ? clamp(frac, 0, 1) : 0,
    blur: flying && !flight.crashed ? clamp((flight.speed - 90) / 450, 0, 0.8) + flight.boost * 0.15 : 0,
    cockpit: inCockpit ? cockpit : null,
  });
}

function tick(dt) {
  input.poll(dt);
  game.frames++;
  fps.acc += dt; fps.n++;
  if (fps.acc >= 0.5) {
    fps.value = Math.round(fps.n / fps.acc); fps.acc = 0; fps.n = 0;
    // Trade resolution for frame rate when the console struggles.
    if (settings.dynamicRes && game.state === 'flying') {
      const before = dynScale;
      if (fps.value < 27) dynScale = Math.max(0.6, dynScale - 0.1);
      else if (fps.value > 50) dynScale = Math.min(1, dynScale + 0.05);
      if (before !== dynScale) resize();
    } else if (!settings.dynamicRes && dynScale !== 1) { dynScale = 1; resize(); }
  }

  const state = game.state;
  if (state === 'flying') simulate(dt);
  else if (state === 'map') {
    worldMap.pan(input.axes.lx, input.axes.ly, dt);
    if (input.pressed('LB') || input.pressed('LT')) worldMap.zoom(1.6);
    if (input.pressed('RB') || input.pressed('RT')) worldMap.zoom(0.625);
    if (input.confirm) mapWaypoint();
    else if (input.pressed('X')) mapFlyThere();
    else if (input.back || input.pressed('VIEW') || input.pressed('MENU')) closeMap();
    if (game.state === 'map') {
      worldMap.draw(dt, flight, game.waypoint, missions.save.visited);
      const s = worldMap.picked();
      $('map-info').textContent = s ? `${s.name}${s.type === 'city' ? '' : '  —  X: start on this runway'}` : `${(worldMap.cx / 1000).toFixed(0)} km E, ${(-worldMap.cz / 1000).toFixed(0)} km N  —  X: fly from here`;
    }
  } else {
    // A button held from flight must not instantly activate a menu entry.
    if (state === 'crashed' || state === 'result') {
      // Wall-clock delay, so it lasts the same at any frame rate.
      if (game.lockState !== state) game.lockUntil = performance.now() + 800;
      if (performance.now() >= game.lockUntil) menu.update(input);
    } else menu.update(input);
    if (state === 'paused' && game.state === 'paused' && input.pressed('MENU')) resume();
  }
  game.lockState = state;

  sound.update(game.state === 'flying', flight.throttle, flight.boost, flight.speed, flight.spec.id === 'atlas');

  if (game.state !== 'map') renderFrame(game.state === 'paused' || game.state === 'result' ? 0.0001 : dt);

  if (game.frames % 30 === 1) game.nearSites = sitesNear(flight.pos.x, flight.pos.z, 30000);
  if (game.hintTime > 0 && state === 'flying') game.hintTime -= dt;
  const showHud = settings.showHud && (game.state === 'flying' || game.state === 'paused');
  if (showHud) {
    hud.mini.step(3);
    hud.draw({ flight, camera, origin: game.origin, rig, env, missions, fps, vec, waypoint: game.waypoint, nearSites: game.nearSites, showFps: settings.showFps, hint: game.hintTime > 0 ? game.hint : null });
  } else {
    hud.clear();
    if (settings.showFps && game.state !== 'map') hud.text(`${fps.value} FPS`, hud.canvas.width * 0.95, hud.canvas.height * 0.055, 16, '#8dffc0', 'right');
  }
}

init().catch((err) => window.jetstreamError(err.message || String(err)));
