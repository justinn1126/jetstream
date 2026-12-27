
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const $ = id => document.getElementById(id);

const loading = $('loading');
const menu = $('menu');
const game = $('game');
const pause = $('pause');

let renderer, scene, camera, clock, jet;
let clouds = [];
let active = false;
let paused = false;

let throttle = 0.55;
let assist = true;
let gear = true;
let cameraMode = 0;
let aircraftIndex = 0;

let speed = 125;
let alt = 1200;
let heading = 0;
let pitch = 0;
let roll = 0;
let vertical = 0;
let distance = 0;
let boost = 0;

let lastFrame = performance.now();
let frames = 0;
let fps = 0;

const aircraft = [
  { name: 'F-22 RAPTOR', max: 650, accel: 85, turn: 1.15, color: 0x53616a },
  { name: 'F-35 LIGHTNING', max: 590, accel: 78, turn: 1.05, color: 0x414b55 },
  { name: 'C-130 HERCULES', max: 340, accel: 25, turn: 0.42, color: 0x66705e },
  { name: 'A320 AIRLINER', max: 470, accel: 38, turn: 0.58, color: 0xb9c8d1 },
  { name: 'X- EXPERIMENTAL', max: 780, accel: 110, turn: 1.3, color: 0x8c929a }
];

const keys = {};

function progress(value, message) {
  $('loadbar').style.width = value + '%';
  $('loadtext').textContent = message;
}

function toast(message) {
  $('toast').textContent = message;
}

function makeMat(color, roughness = 0.8, metalness = 0) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness
  });
}

// PROCEDURAL TERRAIN

function heightAt(x, z) {
  const n =
    Math.sin(x * 0.00045) * Math.cos(z * 0.00038) +
    0.45 * Math.sin(x * 0.0011 + z * 0.0007) +
    0.25 * Math.cos(z * 0.0015);

  const island1 = Math.max(
    0,
    1 - Math.sqrt((x - 2200) ** 2 + (z + 900) ** 2) / 4800
  );

  const island2 = Math.max(
    0,
    1 - Math.sqrt((x + 5200) ** 2 + (z - 3300) ** 2) / 3800
  );

  return Math.max(0, n) * Math.max(island1, island2) * 1250;
}

function buildWorld() {
  const oceanGeometry = new THREE.PlaneGeometry(
    180000,
    180000
  );

  const oceanMaterial = new THREE.MeshStandardMaterial({
    color: 0x15516b,
    roughness: 0.28,
    metalness: 0.22
  });

  const ocean = new THREE.Mesh(
    oceanGeometry,
    oceanMaterial
  );

  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = -35;
  scene.add(ocean);

  // Terrain tiles

  for (let ix = -3; ix <= 3; ix++) {
    for (let iz = -3; iz <= 3; iz++) {

      const ox = ix * 6000;
      const oz = iz * 6000;

      const geometry = new THREE.PlaneGeometry(
        6000,
        6000,
        64,
        64
      );

      geometry.rotateX(-Math.PI / 2);

      const positions = geometry.attributes.position;

      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i) + ox;
        const z = positions.getZ(i) + oz;

        positions.setY(i, heightAt(x, z) - 28);
      }

      geometry.computeVertexNormals();

      const material = new THREE.MeshStandardMaterial({
        color: 0x526f55,
        roughness: 1,
        metalness: 0
      });

      const terrain = new THREE.Mesh(
        geometry,
        material
      );

      terrain.position.set(ox, 0, oz);
      scene.add(terrain);
    }
  }

  // Forest

  const treeGeometry = new THREE.ConeGeometry(13, 65, 5);
  const treeMaterial = makeMat(0x244b37, 1);

  for (let i = 0; i < 600; i++) {
    const x = (Math.random() - 0.5) * 33000;
    const z = (Math.random() - 0.5) * 33000;
    const y = heightAt(x, z);

    if (y > 60 && Math.random() > 0.3) {
      const tree = new THREE.Mesh(
        treeGeometry,
        treeMaterial
      );

      tree.position.set(x, y + 25, z);
      tree.scale.setScalar(0.6 + Math.random() * 1.2);

      scene.add(tree);
    }
  }

  // City

  const city = new THREE.Group();
  const buildingMaterial = makeMat(0x657985, 0.55, 0.35);

  for (let i = 0; i < 65; i++) {
    const height = 35 + Math.random() * 250;
    const width = 25 + Math.random() * 55;

    const building = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, width),
      buildingMaterial
    );

    building.position.set(
      900 + (i % 13) * 115,
      height / 2 - 15,
      900 + Math.floor(i / 13) * 115
    );

    city.add(building);
  }

  scene.add(city);

  // Airport runway

  const runway = new THREE.Mesh(
    new THREE.BoxGeometry(130, 2, 1800),
    makeMat(0x30383c, 0.95)
  );

  runway.position.set(0, -20, 0);
  scene.add(runway);

  for (let i = 0; i < 15; i++) {
    const marking = new THREE.Mesh(
      new THREE.BoxGeometry(4, 1, 45),
      makeMat(0xe4e8e5)
    );

    marking.position.set(0, -18, -820 + i * 115);
    scene.add(marking);
  }

  // Cloud formations

  for (let i = 0; i < 85; i++) {
    const cloud = new THREE.Group();

    for (let j = 0; j < 5; j++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xf1f5f7,
        transparent: true,
        opacity: 0.16,
        depthWrite: false
      });

      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(
          100 + Math.random() * 130,
          8,
          6
        ),
        material
      );

      sphere.position.set(
        (Math.random() - 0.5) * 250,
        Math.random() * 70,
        (Math.random() - 0.5) * 220
      );

      sphere.scale.y = 0.35;
      cloud.add(sphere);
    }

    cloud.position.set(
      (Math.random() - 0.5) * 45000,
      1500 + Math.random() * 2500,
      (Math.random() - 0.5) * 45000
    );

    scene.add(cloud);
    clouds.push(cloud);
  }
}

// AIRCRAFT MODEL

function buildJet() {
  jet = new THREE.Group();

  const bodyMaterial = makeMat(
    aircraft[aircraftIndex].color,
    0.36,
    0.72
  );

  const darkMaterial = makeMat(0x202b32, 0.3, 0.65);

  const glassMaterial = new THREE.MeshStandardMaterial({
    color: 0x142e40,
    metalness: 0.8,
    roughness: 0.12
  });

  const fuselage = new THREE.Mesh(
    new THREE.ConeGeometry(12, 115, 8),
    bodyMaterial
  );

  fuselage.rotation.x = Math.PI / 2;
  fuselage.scale.set(1, 1, 1.3);
  jet.add(fuselage);

  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(10, 13, 95, 10),
    bodyMaterial
  );

  body.rotation.x = Math.PI / 2;
  body.position.z = 22;
  jet.add(body);

  const wings = new THREE.Mesh(
    new THREE.BoxGeometry(150, 3, 42),
    bodyMaterial
  );

  wings.position.set(0, 0, 5);
  wings.rotation.y = 0.13;
  jet.add(wings);

  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(65, 2.5, 24),
    bodyMaterial
  );

  tail.position.set(0, 0, 48);
  jet.add(tail);

  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(3, 33, 32),
      bodyMaterial
    );

    fin.position.set(side * 25, 16, 42);
    fin.rotation.z = side * 0.25;

    jet.add(fin);
  }

  const cockpit = new THREE.Mesh(
    new THREE.SphereGeometry(12, 12, 8),
    glassMaterial
  );

  cockpit.scale.set(0.75, 0.48, 1.7);
  cockpit.position.set(0, 10, -20);
  jet.add(cockpit);

  for (const side of [-1, 1]) {
    const engine = new THREE.Mesh(
      new THREE.CylinderGeometry(4, 5, 35, 10),
      darkMaterial
    );

    engine.rotation.x = Math.PI / 2;
    engine.position.set(side * 9, -2, 55);
    jet.add(engine);
  }

  const engineGlow = new THREE.Mesh(
    new THREE.ConeGeometry(5, 35, 10),
    new THREE.MeshBasicMaterial({
      color: 0x49cfff,
      transparent: true,
      opacity: 0.7
    })
  );

  engineGlow.rotation.x = -Math.PI / 2;
  engineGlow.position.set(0, 0, 83);
  engineGlow.name = 'engineGlow';

  jet.add(engineGlow);

  jet.position.set(0, alt, 0);
  scene.add(jet);
}

function rebuildJet() {
  const position = jet.position.clone();

  scene.remove(jet);
  buildJet();

  jet.position.copy(position);
  toast(aircraft[aircraftIndex].name);
}

// INITIALIZATION

function init() {
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: $('scene'),
      antialias: false,
      powerPreference: 'high-performance'
    });

    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, 1.5)
    );

    renderer.setSize(innerWidth, innerHeight, false);

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x83b7d3);
    scene.fog = new THREE.FogExp2(0x9bbdc9, 0.000035);

    camera = new THREE.PerspectiveCamera(
      65,
      innerWidth / innerHeight,
      0.1,
      180000
    );

    clock = new THREE.Clock();

    scene.add(
      new THREE.HemisphereLight(
        0xcceaff,
        0x53616a,
        1.7
      )
    );

    const sun = new THREE.DirectionalLight(
      0xffedcf,
      2.3
    );

    sun.position.set(-4000, 8000, 3000);
    scene.add(sun);

    progress(25, 'GENERATING TERRAIN...');
    buildWorld();

    progress(65, 'PREPARING AIRCRAFT...');
    buildJet();

    progress(85, 'CONFIGURING FLIGHT SYSTEMS...');
    resize();

    progress(100, 'READY');

    setTimeout(() => {
      loading.classList.add('hidden');
      menu.classList.remove('hidden');
      drawMap($('worldMap'));
    }, 350);

    requestAnimationFrame(loop);

  } catch (error) {
    $('loadtext').textContent =
      'INITIALIZATION FAILED: ' + error.message;

    console.error(error);
  }
}

// CONTROLLER INPUT

let previousButtons = [];

function deadzone(value) {
  return Math.abs(value) < 0.13
    ? 0
    : (Math.abs(value) - 0.13) / 0.87 * Math.sign(value);
}

function buttonPressed(gamepad, index) {
  const current = !!gamepad.buttons[index]?.pressed;
  const previous = !!previousButtons[index];

  previousButtons[index] = current;

  return current && !previous;
}

function input() {
  const gamepad = navigator.getGamepads
    ? navigator.getGamepads()[0]
    : null;

  let ax = 0;
  let ay = 0;
  let cx = 0;
  let cy = 0;
  let rt = 0;
  let lt = 0;

  if (gamepad) {
    ax = deadzone(gamepad.axes[0] || 0);
    ay = deadzone(gamepad.axes[1] || 0);
    cx = deadzone(gamepad.axes[2] || 0);
    cy = deadzone(gamepad.axes[3] || 0);

    rt = gamepad.buttons[7]?.value || 0;
    lt = gamepad.buttons[6]?.value || 0;

    if (buttonPressed(gamepad, 0)) boost = 1;
    if (buttonPressed(gamepad, 1)) assist = !assist;
    if (buttonPressed(gamepad, 2)) gear = !gear;

    if (buttonPressed(gamepad, 3)) {
      cameraMode = (cameraMode + 1) % 3;
    }

    if (buttonPressed(gamepad, 8)) toggleMap();
    if (buttonPressed(gamepad, 9)) togglePause();
  }

  ax += Number(!!keys.ArrowRight) - Number(!!keys.ArrowLeft);
  ay += Number(!!keys.ArrowDown) - Number(!!keys.ArrowUp);

  if (keys.KeyW) rt = 1;
  if (keys.KeyS) lt = 1;

  if (keys.Space) boost = 1;

  if (keys.KeyG && !keys._g) {
    gear = !gear;
    keys._g = true;
  }

  if (!keys.KeyG) keys._g = false;

  if (keys.KeyC && !keys._c) {
    cameraMode = (cameraMode + 1) % 3;
    keys._c = true;
  }

  if (!keys.KeyC) keys._c = false;

  if (keys.KeyB && !keys._b) {
    assist = !assist;
    keys._b = true;
  }

  if (!keys.KeyB) keys._b = false;

  if (keys.KeyM && !keys._m) {
    toggleMap();
    keys._m = true;
  }

  if (!keys.KeyM) keys._m = false;

  if (keys.Escape && !keys._esc) {
    togglePause();
    keys._esc = true;
  }

  if (!keys.Escape) keys._esc = false;

  const dt = clock.getDelta();

  throttle = THREE.MathUtils.clamp(
    throttle + (rt - lt) * 0.42 * dt,
    0,
    1
  );

  return {
    ax: THREE.MathUtils.clamp(ax, -1, 1),
    ay: THREE.MathUtils.clamp(ay, -1, 1),
    cx,
    cy
  };
}

// FLIGHT PHYSICS

function updateFlight(dt) {
  const controls = input();
  const spec = aircraft[aircraftIndex];

  const mode = $('flightMode').value;
  const flightMode = mode.toUpperCase();

  if (boost > 0) {
    boost = Math.max(0, boost - dt);
    throttle = 1;
  }

  const targetSpeed = throttle * spec.max;

  speed += (
    targetSpeed - speed
  ) * (spec.accel / spec.max) * dt * 2.4;

  if (boost > 0) {
    speed = Math.min(
      spec.max * 1.08,
      speed + spec.accel * dt * 1.3
    );
  }

  const response =
    mode === 'arcade' ? 2.8 :
    mode === 'realistic' ? 1.05 : 1.8;

  roll += (
    controls.ax * 0.8 - roll
  ) * Math.min(1, dt * response * spec.turn);

  pitch += (
    -controls.ay * 0.45 - pitch
  ) * Math.min(1, dt * (assist ? 2.1 : 1.2));

  if (assist) {
    roll *= Math.pow(0.92, dt * 60);
    pitch *= Math.pow(0.985, dt * 60);
  }

  heading = (
    heading +
    roll * speed * 0.00065 * dt * 60 +
    controls.ax * 0.12
  ) % 360;

  const climb = pitch * speed * 0.25 +
    (speed < 75 ? -30 : 0);

  vertical += (
    climb - vertical
  ) * Math.min(1, dt * 1.4);

  alt = Math.max(0, alt + vertical * dt);

  const radians = heading * Math.PI / 180;

  const forward = new THREE.Vector3(
    -Math.sin(radians),
    0,
    -Math.cos(radians)
  );

  jet.position.x += forward.x * speed * 1.72 * dt;
  jet.position.z += forward.z * speed * 1.72 * dt;
  jet.position.y = alt;

  jet.rotation.order = 'YXZ';
  jet.rotation.y = radians;
  jet.rotation.z = -roll * 0.85;
  jet.rotation.x = pitch;

  distance += speed * 1.68781 * dt / 3600;

  if (alt < 20 && speed < 100 && gear) {
    speed = Math.max(0, speed - 12 * dt);

    if (speed < 8) {
      toast('LANDED · RUNWAY OPERATIONS COMPLETE');
      throttle = 0.12;
    }
  }

  const glow = jet.getObjectByName('engineGlow');

  if (glow) {
    glow.scale.setScalar(0.45 + throttle * 1.2);
    glow.material.opacity = 0.25 + throttle * 0.6;
  }

  updateCamera(dt);
  updateHUD();
}

// CAMERA SYSTEM

function updateCamera(dt) {
  const back = cameraMode === 1
    ? new THREE.Vector3(0, 5, 12)
    : cameraMode === 2
      ? new THREE.Vector3(0, 28, 105)
      : new THREE.Vector3(0, 18, 70);

  const rotation = new THREE.Euler(
    pitch,
    heading * Math.PI / 180,
    0,
    'YXZ'
  );

  back.applyEuler(rotation);

  const target = jet.position.clone().add(
    new THREE.Vector3(0, 3, 0)
  );

  const desired = jet.position.clone().add(back);

  if (cameraMode === 1) {
    const cockpitPosition = jet.localToWorld(
      new THREE.Vector3(0, 9, -12)
    );

    camera.position.lerp(cockpitPosition, 0.18);

    camera.lookAt(
      target.clone().add(
        new THREE.Vector3(0, 0, -120).applyEuler(rotation)
      )
    );

  } else {
    camera.position.lerp(desired, 0.09);
    camera.lookAt(target);
  }
}

// HUD

function updateHUD() {
  $('speed').textContent =
    String(Math.round(speed * 1.05)).padStart(3, '0');

  $('altitude').textContent =
    String(Math.round(alt * 3.28084)).padStart(5, '0');

  $('vspeed').textContent =
    (vertical >= 0 ? '+' : '') + Math.round(vertical * 196.85);

  $('heading').textContent =
    String(Math.round((heading + 360) % 360)).padStart(3, '0');

  $('throttle').textContent =
    String(Math.round(throttle * 100)).padStart(3, '0');

  $('mode').textContent = $('flightMode').value.toUpperCase();

  $('gear').textContent = 'GEAR: ' + (gear ? 'DOWN' : 'UP');

  $('engine').textContent =
    'ENGINE: ' + (throttle > 0 ? 'RUNNING' : 'IDLE');

  $('distance').textContent =
    'DISTANCE: ' + distance.toFixed(1) + ' NM';
}

// MAP

function drawMap(canvas) {
  if (!canvas) return;

  const ctx = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;

  ctx.fillStyle = '#0b3448';
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < 20; i++) {
    ctx.beginPath();

    ctx.ellipse(
      width * (0.25 + Math.random() * 0.5),
      height * (0.2 + Math.random() * 0.6),
      25 + Math.random() * 75,
      12 + Math.random() * 35,
      Math.random() * 3,
      0,
      Math.PI * 2
    );

    ctx.fillStyle = '#476b53';
    ctx.fill();
  }

  ctx.strokeStyle = '#a5e8f8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(width / 2 - 7, height / 2);
  ctx.lineTo(width / 2, height / 2 - 12);
  ctx.lineTo(width / 2 + 7, height / 2);
  ctx.stroke();
}

function updateMini() {
  const canvas = $('miniMap');
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#09293a';
  ctx.fillRect(0, 0, 150, 150);

  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = '#41634c';
    ctx.beginPath();

    ctx.ellipse(
      (i * 41 + 17) % 150,
      (i * 59 + 20) % 150,
      18,
      9,
      0.5,
      0,
      7
    );

    ctx.fill();
  }

  ctx.fillStyle = '#7ceaff';
  ctx.beginPath();
  ctx.arc(75, 75, 4, 0, 7);
  ctx.fill();

  ctx.strokeStyle = '#7ceaff';
  ctx.beginPath();
  ctx.moveTo(75, 75);

  ctx.lineTo(
    75 - Math.sin(heading * Math.PI / 180) * 17,
    75 - Math.cos(heading * Math.PI / 180) * 17
  );

  ctx.stroke();
}

// GAME LOOP

function loop() {
  requestAnimationFrame(loop);

  if (!renderer) return;

  const dt = Math.min(clock.getDelta(), 0.05);

  if (active && !paused) {
    updateFlight(dt);

    clouds.forEach(cloud => {
      cloud.position.x -= dt * 4;

      if (cloud.position.x < jet.position.x - 25000) {
        cloud.position.x = jet.position.x + 25000;
      }
    });

    updateMini();
  }

  const now = performance.now();
  frames++;

  if (now - lastFrame > 1000) {
    fps = frames;
    frames = 0;
    lastFrame = now;

    $('fps').textContent = fps + ' FPS';
  }

  renderer.render(scene, camera);
}

// MENUS

function resize() {
  if (!renderer) return;

  renderer.setSize(innerWidth, innerHeight, false);

  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

function start() {
  menu.classList.add('hidden');
  pause.classList.add('hidden');
  game.classList.remove('hidden');

  active = true;
  paused = false;

  jet.position.set(0, alt, 0);

  toast('FLIGHT CONTROLS ACTIVE');
}

function togglePause() {
  if (!active) return;

  paused = !paused;
  pause.classList.toggle('hidden', !paused);
}

function toggleMap() {
  const map = $('mapOverlay');

  map.classList.toggle('hidden');

  if (!map.classList.contains('hidden')) {
    drawMap($('largeMap'));
  }
}

function returnMenu() {
  active = false;
  paused = false;

  pause.classList.add('hidden');
  game.classList.add('hidden');
  menu.classList.remove('hidden');
}

$('startBtn').onclick = start;

$('resumeBtn').onclick = () => togglePause();

$('returnBtn').onclick = returnMenu;

$('settingsBtn').onclick = () =>
  $('settingsPanel').classList.remove('hidden');

$('closeSettings').onclick = () =>
  $('settingsPanel').classList.add('hidden');

$('worldBtn').onclick = () =>
  $('mapPanel').classList.remove('hidden');

$('closeMap').onclick = () =>
  $('mapPanel').classList.add('hidden');

$('aircraftBtn').onclick = () => {
  aircraftIndex = (aircraftIndex + 1) % aircraft.length;

  $('aircraftName').textContent =
    aircraft[aircraftIndex].name;

  if (jet) rebuildJet();
};

window.addEventListener('keydown', event => {
  keys[event.code] = true;

  if ([
    'Space',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight'
  ].includes(event.code)) {
    event.preventDefault();
  }
});

window.addEventListener('keyup', event => {
  keys[event.code] = false;
});

window.addEventListener('resize', resize);

window.addEventListener('gamepadconnected', () => {
  toast('XBOX CONTROLLER CONNECTED');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && active && !paused) {
    togglePause();
  }
});

init();
