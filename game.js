
import * as THREE from
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

/* ==========================================
   JETSTREAM 2.0
   Browser-based open-world flight simulator
========================================== */

const $ = id => document.getElementById(id);

let renderer, scene, camera, clock;
let jet, ocean, sun, sky;
let clouds = [];
let terrainTiles = [];
let trees = [];
let rings = [];

let active = false;
let paused = false;
let assist = true;
let gear = true;
let cameraMode = 0;
let aircraftIndex = 0;
let throttle = 0.55;
let speed = 125;
let altitude = 1200;
let heading = 0;
let pitch = 0;
let roll = 0;
let verticalSpeed = 0;
let distance = 0;
let boost = 0;
let cameraYaw = 0;
let cameraPitch = 0;
let worldTime = 0.32;
let worldMapVisible = false;

let lastFpsTime = performance.now();
let frameCount = 0;

let oceanMaterial;
let terrainMaterial;
let currentQuality = 'medium';

const keys = {};
const pressed = {};

const aircraft = [
  {
    name: 'F-22 RAPTOR',
    maxSpeed: 650,
    acceleration: 90,
    turnRate: 1.2,
    color: 0x66717a,
    mass: 19000,
    stall: 115
  },
  {
    name: 'F-35 LIGHTNING',
    maxSpeed: 590,
    acceleration: 80,
    turnRate: 1.1,
    color: 0x505c66,
    mass: 15000,
    stall: 105
  },
  {
    name: 'C-130 HERCULES',
    maxSpeed: 340,
    acceleration: 27,
    turnRate: 0.42,
    color: 0x65705c,
    mass: 33000,
    stall: 85
  },
  {
    name: 'A320 AIRLINER',
    maxSpeed: 470,
    acceleration: 40,
    turnRate: 0.58,
    color: 0xc4cbd0,
    mass: 42000,
    stall: 105
  },
  {
    name: 'X- EXPERIMENTAL',
    maxSpeed: 780,
    acceleration: 115,
    turnRate: 1.35,
    color: 0x93999e,
    mass: 12000,
    stall: 125
  }
];

const qualitySettings = {
  low: {
    pixelRatio: 0.8,
    terrainSegments: 32,
    clouds: 25,
    shadows: false,
    trees: 400
  },
  medium: {
    pixelRatio: 1,
    terrainSegments: 48,
    clouds: 55,
    shadows: true,
    trees: 850
  },
  high: {
    pixelRatio: 1.4,
    terrainSegments: 72,
    clouds: 90,
    shadows: true,
    trees: 1400
  }
};

function setProgress(percent, message) {
  $('loadbar').style.width = percent + '%';
  $('loadtext').textContent = message;
}

function notify(message) {
  $('toast').textContent = message;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => {
    $('toast').textContent = '';
  }, 2600);
}

function mat(color, roughness = 0.8, metalness = 0) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness
  });
}

/* ==========================================
   PROCEDURAL TERRAIN
========================================== */

function hash(x, z) {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function noise2D(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);

  const fx = x - ix;
  const fz = z - iz;

  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);

  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);

  return THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(a, b, u),
    THREE.MathUtils.lerp(c, d, u),
    v
  );
}

function fbm(x, z) {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;

  for (let i = 0; i < 5; i++) {
    value += noise2D(
      x * frequency,
      z * frequency
    ) * amplitude;

    amplitude *= 0.5;
    frequency *= 2;
  }

  return value;
}

function islandShape(x, z, cx, cz, radius) {
  const dx = x - cx;
  const dz = z - cz;

  const angle = Math.atan2(dz, dx);
  const distortion =
    1 +
    Math.sin(angle * 5) * 0.12 +
    Math.cos(angle * 9) * 0.07;

  return Math.max(
    0,
    1 - Math.sqrt(dx * dx + dz * dz) /
      (radius * distortion)
  );
}

function heightAt(x, z) {
  const islands = [
    islandShape(x, z, 2200, -900, 4800),
    islandShape(x, z, -5200, 3300, 3800),
    islandShape(x, z, 8500, 6500, 3200),
    islandShape(x, z, -11000, -6500, 4200)
  ];

  const shape = Math.max(...islands);

  if (shape <= 0) return -28;

  const continentalNoise =
    fbm(x * 0.00065, z * 0.00065);

  const detailNoise =
    fbm(x * 0.002, z * 0.002);

  const erosion =
    Math.pow(shape, 1.45) *
    (0.65 + continentalNoise * 0.7);

  let height =
    erosion * 1700 +
    detailNoise * shape * 180;

  // Erosion-style drainage valleys
  const valley = Math.abs(
    Math.sin(x * 0.0008 + z * 0.0004)
  );

  height -= Math.pow(valley, 5) * shape * 120;

  return Math.max(-28, height - 80);
}

/* ==========================================
   PROCEDURAL TEXTURES
========================================== */

function createNoiseTexture(type) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;

  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(512, 512);

  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const i = (y * 512 + x) * 4;

      const n = Math.random();
      const wave =
        Math.sin(x * 0.08 + Math.sin(y * 0.04)) * 5;

      let r, g, b;

      if (type === 'grass') {
        r = 49 + n * 28 + wave;
        g = 67 + n * 37 + wave;
        b = 39 + n * 18;
      } else if (type === 'rock') {
        r = 65 + n * 55;
        g = 65 + n * 53;
        b = 62 + n * 48;
      } else {
        r = 176 + n * 32;
        g = 157 + n * 26;
        b = 115 + n * 22;
      }

      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);

  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();

  return texture;
}

function createTerrainMaterial() {
  const grass = createNoiseTexture('grass');

  grass.repeat.set(10, 10);

  return new THREE.MeshStandardMaterial({
    map: grass,
    roughness: 0.98,
    metalness: 0
  });
}

/* ==========================================
   OCEAN SHADER
========================================== */

function createOcean() {
  const geometry = new THREE.PlaneGeometry(
    180000,
    180000,
    180,
    180
  );

  oceanMaterial = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      sunDirection: {
        value: new THREE.Vector3(-0.4, 0.8, 0.3).normalize()
      },
      waterColor: {
        value: new THREE.Color(0x06334b)
      },
      shallowColor: {
        value: new THREE.Color(0x26788b)
      }
    },

    vertexShader: `
      uniform float time;

      varying vec3 vWorldPosition;
      varying vec3 vNormal;
      varying vec2 vUv;

      void main() {
        vec3 p = position;

        float w1 = sin(p.x * 0.014 + time * 0.75) * 0.65;
        float w2 = cos(p.y * 0.018 + time * 0.62) * 0.35;
        float w3 = sin((p.x + p.y) * 0.009 + time) * 0.42;

        p.z += w1 + w2 + w3;

        vec4 world = modelMatrix * vec4(p, 1.0);

        vWorldPosition = world.xyz;
        vNormal = normalize(normalMatrix * vec3(
          -cos(p.x * 0.014 + time * 0.75) * 0.009,
          sin(p.y * 0.018 + time * 0.62) * 0.006,
          1.0
        ));

        vUv = uv;

        gl_Position =
          projectionMatrix *
          viewMatrix *
          world;
      }
    `,

    fragmentShader: `
      uniform float time;
      uniform vec3 sunDirection;
      uniform vec3 waterColor;
      uniform vec3 shallowColor;

      varying vec3 vWorldPosition;
      varying vec3 vNormal;
      varying vec2 vUv;

      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(cameraPosition - vWorldPosition);

        float fresnel = pow(
          1.0 - max(dot(N, V), 0.0),
          4.0
        );

        vec3 reflected = reflect(-sunDirection, N);

        float specular = pow(
          max(dot(reflected, V), 0.0),
          100.0
        );

        float broadHighlight = pow(
          max(dot(reflected, V), 0.0),
          12.0
        );

        float variation =
          0.5 + 0.5 * sin(
            vWorldPosition.x * 0.003 +
            vWorldPosition.z * 0.002 +
            time * 0.2
          );

        vec3 base = mix(
          waterColor,
          shallowColor,
          fresnel * 0.5 + variation * 0.08
        );

        base += vec3(0.5, 0.62, 0.72) * specular;
        base += vec3(0.08, 0.13, 0.18) * broadHighlight;

        gl_FragColor = vec4(base, 1.0);
      }
    `
  });

  ocean = new THREE.Mesh(geometry, oceanMaterial);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = -32;
  ocean.frustumCulled = false;

  scene.add(ocean);
}

/* ==========================================
   ATMOSPHERE AND LIGHTING
========================================== */

function createSky() {
  const geometry = new THREE.SphereGeometry(
    90000,
    32,
    20
  );

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,

    uniforms: {
      sunHeight: { value: 0.7 },
      horizonColor: {
        value: new THREE.Color(0xb8d1dd)
      },
      zenithColor: {
        value: new THREE.Color(0x36749f)
      }
    },

    vertexShader: `
      varying vec3 vPosition;

      void main() {
        vPosition = position;

        gl_Position = projectionMatrix *
          modelViewMatrix *
          vec4(position, 1.0);
      }
    `,

    fragmentShader: `
      uniform vec3 horizonColor;
      uniform vec3 zenithColor;
      uniform float sunHeight;

      varying vec3 vPosition;

      void main() {
        float h = normalize(vPosition).y;

        float blend = smoothstep(-0.15, 0.8, h);

        vec3 sky = mix(
          horizonColor,
          zenithColor,
          blend
        );

        float horizonGlow =
          exp(-abs(h) * 8.0) * 0.18;

        sky += vec3(0.16, 0.19, 0.22) * horizonGlow;

        gl_FragColor = vec4(sky, 1.0);
      }
    `
  });

  sky = new THREE.Mesh(geometry, material);
  scene.add(sky);
}

function updateLighting(dt) {
  worldTime = (worldTime + dt * 0.00045) % 1;

  const preset = $('timeOfDay').value;

  let sunAngle;

  if (preset === 'night') {
    sunAngle = -0.35;
  } else if (preset === 'sunset') {
    sunAngle = 0.08;
  } else {
    sunAngle = Math.sin(worldTime * Math.PI * 2);
    sunAngle = Math.max(0.18, sunAngle);
  }

  const intensity = Math.max(0.04, sunAngle);

  sun.position.set(
    -10000,
    sunAngle * 18000,
    8000
  );

  sun.intensity = intensity * 3.2;

  sun.color.setHSL(
    0.10 + intensity * 0.035,
    0.4,
    0.85
  );

  scene.fog.color.setHSL(
    0.55,
    0.2,
    0.42 + intensity * 0.28
  );

  scene.fog.density = preset === 'night'
    ? 0.000025
    : 0.000018;

  sky.material.uniforms.sunHeight.value = sunAngle;
  sky.material.uniforms.zenithColor.value.set(
    preset === 'night' ? 0x071526 :
    preset === 'sunset' ? 0x654b55 :
    0x36749f
  );

  sky.material.uniforms.horizonColor.value.set(
    preset === 'night' ? 0x172536 :
    preset === 'sunset' ? 0xd08b68 :
    0xb8d1dd
  );

  renderer.toneMappingExposure =
    preset === 'night' ? 0.8 : 1.1;
}

/* ==========================================
   WORLD GENERATION
========================================== */

function createTerrainTile(ix, iz) {
  const size = 6000;
  const segments = qualitySettings[currentQuality].terrainSegments;

  const geometry = new THREE.PlaneGeometry(
    size,
    size,
    segments,
    segments
  );

  geometry.rotateX(-Math.PI / 2);

  const positions = geometry.attributes.position;

  const ox = ix * size;
  const oz = iz * size;

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i) + ox;
    const z = positions.getZ(i) + oz;

    positions.setY(i, heightAt(x, z));
  }

  geometry.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geometry,
    terrainMaterial
  );

  mesh.position.set(ox, 0, oz);
  mesh.receiveShadow = true;
  mesh.userData.tileX = ix;
  mesh.userData.tileZ = iz;

  scene.add(mesh);
  terrainTiles.push(mesh);
}

function createForests() {
  const settings = qualitySettings[currentQuality];

  const geometry = new THREE.ConeGeometry(12, 55, 5);
  const material = mat(0x293c2d, 0.95);

  const instances = new THREE.InstancedMesh(
    geometry,
    material,
    settings.trees
  );

  const dummy = new THREE.Object3D();

  let placed = 0;

  for (let i = 0; i < settings.trees * 4; i++) {
    if (placed >= settings.trees) break;

    const x = (Math.random() - 0.5) * 35000;
    const z = (Math.random() - 0.5) * 35000;
    const y = heightAt(x, z);

    if (y < 100) continue;

    dummy.position.set(x, y + 22, z);
    dummy.rotation.y = Math.random() * Math.PI;
    dummy.scale.setScalar(0.6 + Math.random() * 0.9);
    dummy.updateMatrix();

    instances.setMatrixAt(placed++, dummy.matrix);
  }

  instances.count = placed;
  scene.add(instances);
  trees.push(instances);
}

function createCity() {
  const group = new THREE.Group();

  const materials = [
    mat(0x687986, 0.45, 0.55),
    mat(0x84939b, 0.5, 0.4),
    mat(0x354b5c, 0.3, 0.7)
  ];

  for (let i = 0; i < 90; i++) {
    const h = 35 + Math.random() * 280;
    const w = 24 + Math.random() * 55;
    const d = 24 + Math.random() * 55;

    const building = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      materials[i % materials.length]
    );

    building.position.set(
      900 + (i % 15) * 115,
      h / 2 - 20,
      900 + Math.floor(i / 15) * 115
    );

    building.castShadow = true;
    building.receiveShadow = true;

    group.add(building);
  }

  scene.add(group);
}

function createAirport() {
  const runwayMaterial = mat(0x30383d, 0.95);

  const runway = new THREE.Mesh(
    new THREE.BoxGeometry(130, 2, 1900),
    runwayMaterial
  );

  runway.position.set(0, -25, 0);
  runway.receiveShadow = true;
  scene.add(runway);

  const markings = new THREE.Group();

  for (let i = 0; i < 25; i++) {
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(4, 1, 35),
      mat(0xe3e5e4)
    );

    stripe.position.set(0, -23, -900 + i * 75);
    markings.add(stripe);
  }

  scene.add(markings);

  const tower = new THREE.Mesh(
    new THREE.BoxGeometry(20, 65, 20),
    mat(0x87949b, 0.45, 0.35)
  );

  tower.position.set(140, 10, 100);
  scene.add(tower);
}

/* ==========================================
   CLOUD GENERATION
========================================== */

function createClouds() {
  const count = qualitySettings[currentQuality].clouds;

  const cloudMaterial = new THREE.MeshStandardMaterial({
    color: 0xdde6ed,
    roughness: 1,
    transparent: true,
    opacity: 0.7,
    depthWrite: false
  });

  for (let i = 0; i < count; i++) {
    const cloud = new THREE.Group();

    const puffCount = 4 + Math.floor(Math.random() * 5);

    for (let j = 0; j < puffCount; j++) {
      const size = 90 + Math.random() * 180;

      const puff = new THREE.Mesh(
        new THREE.SphereGeometry(size, 10, 8),
        cloudMaterial.clone()
      );

      puff.position.set(
        (Math.random() - 0.5) * 300,
        Math.random() * 65,
        (Math.random() - 0.5) * 230
      );

      puff.scale.y = 0.4;
      cloud.add(puff);
    }

    cloud.position.set(
      (Math.random() - 0.5) * 45000,
      1800 + Math.random() * 3000,
      (Math.random() - 0.5) * 45000
    );

    cloud.userData.speed = 5 + Math.random() * 12;

    scene.add(cloud);
    clouds.push(cloud);
  }
}

function updateClouds(dt) {
  for (const cloud of clouds) {
    cloud.position.x += cloud.userData.speed * dt;

    if (cloud.position.x > jet.position.x + 25000) {
      cloud.position.x = jet.position.x - 25000;
    }
  }
}

/* ==========================================
   AIRCRAFT MODEL
========================================== */

function createJet() {
  jet = new THREE.Group();

  const spec = aircraft[aircraftIndex];

  const bodyMaterial = new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: 0.32,
    metalness: 0.78
  });

  const darkMaterial = mat(0x151c22, 0.25, 0.8);

  const glassMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x142a3a,
    metalness: 0.7,
    roughness: 0.1,
    clearcoat: 1
  });

  // Fuselage
  const fuselage = new THREE.Mesh(
    new THREE.CylinderGeometry(7, 12, 105, 16),
    bodyMaterial
  );

  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.z = 5;
  jet.add(fuselage);

  // Nose
  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(7, 38, 16),
    bodyMaterial
  );

  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -65;
  jet.add(nose);

  // Wings
  const wingShape = new THREE.Shape();

  wingShape.moveTo(-75, 30);
  wingShape.lineTo(-12, -4);
  wingShape.lineTo(12, -4);
  wingShape.lineTo(75, 30);
  wingShape.lineTo(68, 48);
  wingShape.lineTo(-68, 48);
  wingShape.closePath();

  const wing = new THREE.Mesh(
    new THREE.ShapeGeometry(wingShape),
    bodyMaterial
  );

  wing.rotation.x = -Math.PI / 2;
  wing.position.y = -1;
  jet.add(wing);

  // Tail wings
  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(55, 2.5, 23),
    bodyMaterial
  );

  tail.position.set(0, 1, 48);
  jet.add(tail);

  // Vertical stabilizers
  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(
      new THREE.BoxGeometry(3, 29, 27),
      bodyMaterial
    );

    fin.position.set(side * 24, 15, 39);
    fin.rotation.z = side * 0.2;
    jet.add(fin);
  }

  // Cockpit
  const cockpit = new THREE.Mesh(
    new THREE.SphereGeometry(10, 16, 12),
    glassMaterial
  );

  cockpit.scale.set(0.78, 0.48, 1.8);
  cockpit.position.set(0, 9, -29);
  jet.add(cockpit);

  // Engine nacelles and exhaust
  for (const side of [-1, 1]) {
    const engine = new THREE.Mesh(
      new THREE.CylinderGeometry(4.5, 5.5, 36, 16),
      darkMaterial
    );

    engine.rotation.x = Math.PI / 2;
    engine.position.set(side * 9, -2, 54);
    jet.add(engine);

    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(4, 4, 8, 16),
      mat(0x343b40, 0.28, 0.9)
    );

    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(side * 9, -2, 75);
    jet.add(nozzle);
  }

  const glowMaterial = new THREE.MeshBasicMaterial({
    color: 0x49cfff,
    transparent: true,
    opacity: 0.55
  });

  const glow = new THREE.Mesh(
    new THREE.ConeGeometry(5, 34, 12),
    glowMaterial
  );

  glow.rotation.x = Math.PI / 2;
  glow.position.set(0, -2, 94);
  glow.name = 'engineGlow';

  jet.add(glow);

  // Landing gear
  const gearMaterial = darkMaterial;

  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(
      new THREE.CylinderGeometry(0.8, 1, 15, 8),
      gearMaterial
    );

    strut.position.set(side * 13, -12, 12);
    strut.name = 'gearStrut';
    jet.add(strut);

    const wheel = new THREE.Mesh(
      new THREE.TorusGeometry(3.2, 1.3, 8, 12),
      darkMaterial
    );

    wheel.position.set(side * 13, -20, 12);
    wheel.rotation.y = Math.PI / 2;
    wheel.name = 'gearWheel';
    jet.add(wheel);
  }

  jet.position.set(0, altitude, 0);
  scene.add(jet);

  updateGearVisual();
}

function rebuildJet() {
  const position = jet.position.clone();
  const rotation = jet.rotation.clone();

  scene.remove(jet);
  createJet();

  jet.position.copy(position);
  jet.rotation.copy(rotation);

  notify(aircraft[aircraftIndex].name);
}

function updateGearVisual() {
  if (!jet) return;

  jet.traverse(object => {
    if (
      object.name === 'gearStrut' ||
      object.name === 'gearWheel'
    ) {
      object.visible = gear;
    }
  });
}

/* ==========================================
   INITIALIZATION
========================================== */

function initialize() {
  try {
    currentQuality = $('quality').value;

    renderer = new THREE.WebGLRenderer({
      canvas: $('scene'),
      antialias: currentQuality !== 'low',
      powerPreference: 'high-performance',
      alpha: false
    });

    renderer.setPixelRatio(
      Math.min(
        window.devicePixelRatio || 1,
        qualitySettings[currentQuality].pixelRatio
      )
    );

    renderer.setSize(innerWidth, innerHeight, false);

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    renderer.shadowMap.enabled =
      qualitySettings[currentQuality].shadows;

    renderer.shadowMap.type =
      THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();

    scene.fog = new THREE.FogExp2(
      0xa7c1d0,
      0.000018
    );

    camera = new THREE.PerspectiveCamera(
      65,
      innerWidth / innerHeight,
      0.1,
      180000
    );

    clock = new THREE.Clock();

    setProgress(10, 'INITIALIZING RENDERER');

    scene.add(
      new THREE.HemisphereLight(
        0xcce4f6,
        0x454c44,
        1.4
      )
    );

    sun = new THREE.DirectionalLight(
      0xffefd8,
      3
    );

    sun.position.set(-10000, 18000, 8000);
    sun.castShadow = renderer.shadowMap.enabled;

    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -5000;
    sun.shadow.camera.right = 5000;
    sun.shadow.camera.top = 5000;
    sun.shadow.camera.bottom = -5000;

    scene.add(sun);

    setProgress(20, 'GENERATING ATMOSPHERE');

    createSky();

    setProgress(30, 'GENERATING OCEAN');

    createOcean();

    terrainMaterial = createTerrainMaterial();

    setProgress(40, 'GENERATING ISLANDS');

    for (let x = -3; x <= 3; x++) {
      for (let z = -3; z <= 3; z++) {
        createTerrainTile(x, z);
      }
    }

    setProgress(60, 'GENERATING WORLD');

    createForests();
    createCity();
    createAirport();

    setProgress(75, 'GENERATING CLOUDS');

    createClouds();

    setProgress(88, 'PREPARING AIRCRAFT');

    createJet();

    setProgress(95, 'CONFIGURING FLIGHT SYSTEMS');

    resize();
    updateLighting(0);
    drawMap($('worldMap'));

    setProgress(100, 'SYSTEM READY');

    setTimeout(() => {
      $('loading').classList.add('hidden');
      $('menu').classList.remove('hidden');
    }, 500);

    requestAnimationFrame(loop);

  } catch (error) {
    console.error(error);

    $('loadtext').textContent =
      'ENGINE ERROR: ' + error.message;
  }
}

/* ==========================================
   XBOX AND KEYBOARD INPUT
========================================== */

function deadzone(value) {
  if (Math.abs(value) < 0.14) return 0;

  return Math.sign(value) *
    ((Math.abs(value) - 0.14) / 0.86);
}

function edgePressed(name, value) {
  const previous = !!pressed[name];

  pressed[name] = value;

  return value && !previous;
}

function readInput() {
  let x = 0;
  let y = 0;
  let lookX = 0;
  let lookY = 0;
  let rudder = 0;
  let rt = 0;
  let lt = 0;

  const pads = navigator.getGamepads
    ? navigator.getGamepads()
    : [];

  const pad = pads[0];

  if (pad) {
    x = deadzone(pad.axes[0] || 0);
    y = deadzone(pad.axes[1] || 0);

    lookX = deadzone(pad.axes[2] || 0);
    lookY = deadzone(pad.axes[3] || 0);

    lt = pad.buttons[6]?.value || 0;
    rt = pad.buttons[7]?.value || 0;

    rudder =
      Number(!!pad.buttons[4]?.pressed) * -1 +
      Number(!!pad.buttons[5]?.pressed);

    if (edgePressed('A', pad.buttons[0]?.pressed)) {
      boost = 1.5;
    }

    if (edgePressed('B', pad.buttons[1]?.pressed)) {
      assist = !assist;
      $('assistSetting').checked = assist;
      notify('FLIGHT ASSISTANCE ' + (assist ? 'ON' : 'OFF'));
    }

    if (edgePressed('X', pad.buttons[2]?.pressed)) {
      gear = !gear;
      updateGearVisual();
      notify('LANDING GEAR ' + (gear ? 'DOWN' : 'UP'));
    }

    if (edgePressed('Y', pad.buttons[3]?.pressed)) {
      cameraMode = (cameraMode + 1) % 3;
      notify('CAMERA MODE ' + ['CHASE', 'COCKPIT', 'CINEMATIC'][cameraMode]);
    }

    if (edgePressed('VIEW', pad.buttons[8]?.pressed)) {
      toggleMap();
    }

    if (edgePressed('MENU', pad.buttons[9]?.pressed)) {
      togglePause();
    }
  }

  x += Number(!!keys.ArrowRight) - Number(!!keys.ArrowLeft);
  y += Number(!!keys.ArrowDown) - Number(!!keys.ArrowUp);

  if (keys.KeyW) rt = 1;
  if (keys.KeyS) lt = 1;

  if (keys.KeyQ) rudder -= 1;
  if (keys.KeyE) rudder += 1;

  if (keys.KeyA) boost = 0.1;

  if (edgePressed('KEY_G', !!keys.KeyG)) {
    gear = !gear;
    updateGearVisual();
  }

  if (edgePressed('KEY_B', !!keys.KeyB)) {
    assist = !assist;
    $('assistSetting').checked = assist;
  }

  if (edgePressed('KEY_C', !!keys.KeyC)) {
    cameraMode = (cameraMode + 1) % 3;
  }

  if (edgePressed('KEY_M', !!keys.KeyM)) {
    toggleMap();
  }

  if (edgePressed('KEY_ESC', !!keys.Escape)) {
    togglePause();
  }

  throttle = THREE.MathUtils.clamp(
    throttle + (rt - lt) * 0.4 * clock.getDelta(),
    0,
    1
  );

  return {
    x: THREE.MathUtils.clamp(x, -1, 1),
    y: THREE.MathUtils.clamp(y, -1, 1),
    lookX,
    lookY,
    rudder: THREE.MathUtils.clamp(rudder, -1, 1)
  };
}

/* ==========================================
   FLIGHT MODEL
========================================== */

function updateFlight(dt) {
  const controls = readInput();
  const spec = aircraft[aircraftIndex];

  const mode = $('flightMode').value;

  const arcade = mode === 'arcade';
  const realistic = mode === 'realistic';

  if (boost > 0) {
    boost = Math.max(0, boost - dt);
  }

  const maxSpeed = spec.maxSpeed;

  let targetSpeed = throttle * maxSpeed;

  if (boost > 0) {
    targetSpeed = maxSpeed * 1.08;
  }

  const accelerationFactor =
    spec.acceleration / maxSpeed;

  speed += (
    targetSpeed - speed
  ) * accelerationFactor * dt * 2.2;

  speed = Math.max(0, speed);

  const speedRatio = THREE.MathUtils.clamp(
    speed / maxSpeed,
    0,
    1.2
  );

  const lowSpeed = speed < spec.stall;

  const response = arcade ? 3 : realistic ? 1.1 : 2;

  const maxBank = arcade ? 1.05 : 0.75;

  const targetRoll = controls.x * maxBank;

  roll += (
    targetRoll - roll
  ) * Math.min(1, dt * response * spec.turnRate);

  const targetPitch = -controls.y * 0.5;

  pitch += (
    targetPitch - pitch
  ) * Math.min(1, dt * response);

  if (assist) {
    roll *= Math.pow(0.92, dt * 60);
    pitch *= Math.pow(0.99, dt * 60);
  }

  const radians = heading * Math.PI / 180;

  heading += (
    roll * speedRatio * spec.turnRate * 28 +
    controls.rudder * 20
  ) * dt;

  heading = (heading + 360) % 360;

  let lift = pitch * speed * 0.22;

  if (lowSpeed && !arcade) {
    lift -= 65;
  }

  if (gear && altitude < 100) {
    lift -= 12;
  }

  if (arcade) {
    lift += 20;
  }

  verticalSpeed += (
    lift - verticalSpeed
  ) * Math.min(1, dt * 1.3);

  altitude += verticalSpeed * dt;

  altitude = Math.max(0, altitude);

  const forward = new THREE.Vector3(
    -Math.sin(radians),
    0,
    -Math.cos(radians)
  );

  const distanceSpeed = speed * 1.72;

  jet.position.x += forward.x * distanceSpeed * dt;
  jet.position.z += forward.z * distanceSpeed * dt;
  jet.position.y = altitude;

  jet.rotation.order = 'YXZ';
  jet.rotation.y = radians;
  jet.rotation.z = -roll;
  jet.rotation.x = pitch;

  distance += speed * 1.68781 * dt / 3600;

  if (altitude <= 0.5) {
    verticalSpeed = Math.max(0, verticalSpeed);

    if (gear && speed < 130) {
      speed = Math.max(0, speed - 15 * dt);
    } else if (!gear && speed > 80) {
      notify('WARNING: GEAR RETRACTED');
    }
  }

  const glow = jet.getObjectByName('engineGlow');

  if (glow) {
    glow.scale.setScalar(
      0.5 + throttle * 1.3 + (boost > 0 ? 0.7 : 0)
    );

    glow.material.opacity =
      0.25 + throttle * 0.6;
  }

  updateCamera(dt, controls);
  updateHUD();
}

/* ==========================================
   CAMERA SYSTEM
========================================== */

function updateCamera(dt, controls) {
  cameraYaw -= controls.lookX * dt * 1.8;
  cameraPitch -= controls.lookY * dt * 1.1;

  cameraPitch = THREE.MathUtils.clamp(
    cameraPitch,
    -0.8,
    0.8
  );

  const rotation = new THREE.Euler(
    pitch + cameraPitch,
    heading * Math.PI / 180 + cameraYaw,
    0,
    'YXZ'
  );

  const target = jet.position.clone();

  target.y += 3;

  if (cameraMode === 1) {
    const cockpitPosition = jet.localToWorld(
      new THREE.Vector3(0, 9, -12)
    );

    camera.position.lerp(cockpitPosition, 0.2);

    const direction = new THREE.Vector3(
      0,
      0,
      -150
    );

    direction.applyEuler(rotation);

    camera.lookAt(
      cockpitPosition.clone().add(direction)
    );

  } else {
    const offset = cameraMode === 2
      ? new THREE.Vector3(0, 35, 115)
      : new THREE.Vector3(0, 20, 78);

    offset.applyEuler(rotation);

    const desired = jet.position.clone().add(offset);

    camera.position.lerp(desired, 0.08);
    camera.lookAt(target);
  }

  if (cameraMode !== 1) {
    camera.position.y = Math.max(
      camera.position.y,
      5
    );
  }
}

/* ==========================================
   HUD AND INSTRUMENTS
========================================== */

function updateHUD() {
  $('speed').textContent =
    String(Math.round(speed * 1.05)).padStart(3, '0');

  $('altitude').textContent =
    String(Math.round(altitude * 3.28084)).padStart(5, '0');

  $('vspeed').textContent =
    (verticalSpeed >= 0 ? '+' : '') +
    Math.round(verticalSpeed * 196.85);

  $('heading').textContent =
    String(Math.round(heading)).padStart(3, '0');

  $('throttle').textContent =
    String(Math.round(throttle * 100)).padStart(3, '0');

  $('mode').textContent =
    $('flightMode').value.toUpperCase();

  $('gear').textContent =
    'GEAR: ' + (gear ? 'DOWN' : 'UP');

  $('engine').textContent =
    'ENGINE: ' + (throttle > 0.02 ? 'RUNNING' : 'IDLE');

  $('distance').textContent =
    'DISTANCE: ' + distance.toFixed(1) + ' NM';

  $('objective').textContent =
    'FREE FLIGHT';
}

/* ==========================================
   NAVIGATION MAP
========================================== */

function drawMap(canvas) {
  if (!canvas) return;

  const ctx = canvas.getContext('2d');

  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#0a3448';
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 35; i++) {
    const x = hash(i, 2) * w;
    const y = hash(i, 9) * h;

    ctx.beginPath();

    ctx.ellipse(
      x,
      y,
      15 + hash(i, 4) * 65,
      10 + hash(i, 7) * 35,
      hash(i, 8) * 3,
      0,
      Math.PI * 2
    );

    ctx.fillStyle = '#476c51';
    ctx.fill();
  }

  ctx.strokeStyle = '#b8e8f7';
  ctx.lineWidth = 2;

  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 7, 0, Math.PI * 2);
  ctx.stroke();
}

function updateMiniMap() {
  const canvas = $('miniMap');
  const ctx = canvas.getContext('2d');

  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = '#0a3043';
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 9; i++) {
    ctx.beginPath();

    ctx.ellipse(
      hash(i, 5) * w,
      hash(i, 8) * h,
      15 + hash(i, 2) * 20,
      9 + hash(i, 3) * 14,
      0.4,
      0,
      Math.PI * 2
    );

    ctx.fillStyle = '#436a4e';
    ctx.fill();
  }

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-heading * Math.PI / 180);

  ctx.fillStyle = '#a9edff';
  ctx.beginPath();
  ctx.moveTo(0, -12);
  ctx.lineTo(-6, 7);
  ctx.lineTo(0, 4);
  ctx.lineTo(6, 7);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

/* ==========================================
   TERRAIN STREAMING
========================================== */

function updateTerrainStreaming() {
  const tileSize = 6000;

  const centerX = Math.round(jet.position.x / tileSize);
  const centerZ = Math.round(jet.position.z / tileSize);

  for (let ix = centerX - 3; ix <= centerX + 3; ix++) {
    for (let iz = centerZ - 3; iz <= centerZ + 3; iz++) {
      const exists = terrainTiles.some(
        tile =>
          tile.userData.tileX === ix &&
          tile.userData.tileZ === iz
      );

      if (!exists) {
        createTerrainTile(ix, iz);
      }
    }
  }

  for (let i = terrainTiles.length - 1; i >= 0; i--) {
    const tile = terrainTiles[i];

    if (
      Math.abs(tile.userData.tileX - centerX) > 4 ||
      Math.abs(tile.userData.tileZ - centerZ) > 4
    ) {
      scene.remove(tile);
      tile.geometry.dispose();
      terrainTiles.splice(i, 1);
    }
  }
}

/* ==========================================
   GAME LOOP
========================================== */

function loop() {
  requestAnimationFrame(loop);

  if (!renderer || !scene) return;

  const dt = Math.min(clock.getDelta(), 0.04);

  if (active && !paused) {
    updateFlight(dt);

    if (oceanMaterial) {
      oceanMaterial.uniforms.time.value += dt;
    }

    updateClouds(dt);
    updateLighting(dt);
    updateTerrainStreaming();
    updateMiniMap();
  }

  renderer.render(scene, camera);

  frameCount++;

  const now = performance.now();

  if (now - lastFpsTime >= 1000) {
    $('fps').textContent =
      frameCount + ' FPS';

    frameCount = 0;
    lastFpsTime = now;
  }
}

/* ==========================================
   MENU SYSTEM
========================================== */

function startFlight() {
  $('menu').classList.add('hidden');
  $('pause').classList.add('hidden');

  $('game').classList.remove('hidden');

  active = true;
  paused = false;

  jet.position.set(0, altitude, 0);

  clock.getDelta();

  notify('FLIGHT SYSTEMS ONLINE');
}

function togglePause() {
  if (!active) return;

  paused = !paused;

  $('pause').classList.toggle('hidden', !paused);

  if (!paused) {
    clock.getDelta();
  }
}

function toggleMap() {
  if (!active) return;

  worldMapVisible = !worldMapVisible;

  $('mapOverlay').classList.toggle(
    'hidden',
    !worldMapVisible
  );

  if (worldMapVisible) {
    drawMap($('largeMap'));
  }
}

function returnToMenu() {
  active = false;
  paused = false;

  $('pause').classList.add('hidden');
  $('game').classList.add('hidden');
  $('menu').classList.remove('hidden');
}

function changeAircraft() {
  aircraftIndex =
    (aircraftIndex + 1) % aircraft.length;

  $('aircraftName').textContent =
    aircraft[aircraftIndex].name;

  rebuildJet();
}

/* ==========================================
   GRAPHICS SETTINGS
========================================== */

function applyQuality() {
  const selected = $('quality').value;

  if (selected === currentQuality) return;

  currentQuality = selected;

  notify('GRAPHICS SETTINGS UPDATED');

  // Rebuild only after returning to the menu.
  renderer.setPixelRatio(
    Math.min(
      window.devicePixelRatio || 1,
      qualitySettings[currentQuality].pixelRatio
    )
  );

  renderer.setSize(innerWidth, innerHeight, false);

  renderer.shadowMap.enabled =
    qualitySettings[currentQuality].shadows;
}

/* ==========================================
   EVENT LISTENERS
========================================== */

$('startBtn').addEventListener('click', startFlight);

$('aircraftBtn').addEventListener('click', changeAircraft);

$('settingsBtn').addEventListener('click', () => {
  $('settingsPanel').classList.remove('hidden');
});

$('closeSettings').addEventListener('click', () => {
  applyQuality();

  assist = $('assistSetting').checked;

  $('settingsPanel').classList.add('hidden');
});

$('worldBtn').addEventListener('click', () => {
  drawMap($('worldMap'));
  $('mapPanel').classList.remove('hidden');
});

$('closeMap').addEventListener('click', () => {
  $('mapPanel').classList.add('hidden');
});

$('resumeBtn').addEventListener('click', togglePause);

$('returnBtn').addEventListener('click', returnToMenu);

$('assistSetting').addEventListener('change', event => {
  assist = event.target.checked;
});

window.addEventListener('keydown', event => {
  keys[event.code] = true;

  if (
    ['Space', 'ArrowUp', 'ArrowDown',
      'ArrowLeft', 'ArrowRight'].includes(event.code)
  ) {
    event.preventDefault();
  }
});

window.addEventListener('keyup', event => {
  keys[event.code] = false;
});

window.addEventListener('resize', resize);

window.addEventListener('gamepadconnected', () => {
  notify('XBOX CONTROLLER CONNECTED');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && active && !paused) {
    togglePause();
  }
});

function resize() {
  if (!renderer || !camera) return;

  renderer.setSize(innerWidth, innerHeight, false);

  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}

/* ==========================================
   START
========================================== */

initialize();
