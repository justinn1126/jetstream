// Sky, sun and moon, day/night cycle, weather, clouds, ocean, precipitation and shared shading.
import * as THREE from './three.module.min.js';
import { clamp, lerp, smooth, noise, hash } from './terrain.js';

export const WEATHER = {
  clear:     { label: 'Clear',     cover: 0.12, haze: 0.000012, sun: 1.0,  wind: 2,  rain: 0, snow: 0 },
  scattered: { label: 'Scattered', cover: 0.42, haze: 0.000017, sun: 0.97, wind: 5,  rain: 0, snow: 0 },
  overcast:  { label: 'Overcast',  cover: 0.82, haze: 0.000035, sun: 0.45, wind: 8,  rain: 0, snow: 0 },
  rain:      { label: 'Rain',      cover: 0.88, haze: 0.000085, sun: 0.3,  wind: 11, rain: 1, snow: 0 },
  storm:     { label: 'Storm',     cover: 0.95, haze: 0.00011,  sun: 0.18, wind: 20, rain: 1, snow: 0 },
  snow:      { label: 'Snow',      cover: 0.85, haze: 0.00012,  sun: 0.4,  wind: 7,  rain: 0, snow: 1 },
};
export const CLOUD_BASE = 1700, CLOUD_TOP = 2900, COVER_SCALE = 26000;

export const shared = {
  uSunDir: { value: new THREE.Vector3(0.3, 0.8, -0.4).normalize() },
  uLightDir: { value: new THREE.Vector3(0.3, 0.8, -0.4).normalize() },
  uSunColor: { value: new THREE.Color(1, 0.95, 0.9) },
  uSky: { value: null },
  uHaze: { value: 0.000015 },
  uCover: { value: 0.4 },
  uCoverTex: { value: null },
  uOrigin: { value: new THREE.Vector2() },     // world origin modulo the cloud tile
  uWind: { value: new THREE.Vector2() },
  uCamAlt: { value: 0 },
  uShadows: { value: 1 },
  uNight: { value: 0 },
  uTime: { value: 0 },
};

// ---------------------------------------------------------------- GLSL helpers
export const GLSL_COMMON = /* glsl */`
uniform sampler2D uSky, uCoverTex;
uniform vec3 uSunDir, uLightDir, uSunColor;
uniform float uHaze, uCover, uCamAlt, uShadows, uNight, uTime;
uniform vec2 uOrigin, uWind;
vec2 dirToSkyUV(vec3 d){
  float u = atan(d.z, d.x) * 0.15915494 + 0.5;
  float v = sign(d.y) * sqrt(abs(asin(clamp(d.y, -1.0, 1.0))) * 0.63661977) * 0.5 + 0.5;
  return vec2(u, v);
}
vec3 skyColor(vec3 d){ return texture2D(uSky, dirToSkyUV(d)).rgb; }
float cloudCoverAt(vec2 localXZ){
  vec2 p = (localXZ + uOrigin + uWind) / ${COVER_SCALE.toFixed(1)};
  float n = texture2D(uCoverTex, p).r * 0.75 + texture2D(uCoverTex, p * 3.0 + 0.37).r * 0.25;
  return smoothstep(1.0 - uCover, 1.0 - uCover + 0.22, n);
}
float cloudShadow(vec3 local){
  if (uShadows < 0.5 || local.y > ${CLOUD_BASE.toFixed(1)}) return 1.0;
  float t = (${(CLOUD_BASE + 300).toFixed(1)} - local.y) / max(uLightDir.y, 0.12);
  return 1.0 - 0.72 * cloudCoverAt(local.xz + uLightDir.xz * t);
}
// Aerial perspective: exponential height fog tinted by the sky behind it.
vec3 applyAtmosphere(vec3 col, vec3 local, vec3 camPos){
  vec3 ray = local - camPos;
  float dist = length(ray);
  vec3 dir = ray / max(dist, 0.001);
  float h0 = max(camPos.y + uCamAlt - camPos.y, 0.0), h1 = max(local.y, 0.0);
  float dh = h1 - h0;
  float avg = abs(dh) > 1.0 ? (exp(-h0 / 2200.0) - exp(-h1 / 2200.0)) * 2200.0 / dh : exp(-h0 / 2200.0);
  float f = 1.0 - exp(-dist * uHaze * clamp(avg, 0.0, 1.0) * 1.4);
  vec3 fogCol = skyColor(normalize(vec3(dir.x, max(dir.y, 0.015), dir.z)));
  return mix(col, fogCol, clamp(f, 0.0, 1.0));
}
`;

// Adds cloud shadows and atmospheric perspective to a standard three.js material.
export function patchMaterial(mat, opts = {}) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared, opts.uniforms || {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocalPos;\n' + (opts.vertexPars || ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + (opts.vertex || ''))
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 lp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          lp = instanceMatrix * lp;
        #endif
        vLocalPos = (modelMatrix * lp).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocalPos;\n' + GLSL_COMMON + (opts.fragmentPars || ''))
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + (opts.color || ''))
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + (opts.emissive || ''))
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        float csh = cloudShadow(vLocalPos);
        reflectedLight.directDiffuse *= csh; reflectedLight.directSpecular *= csh;`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        gl_FragColor.rgb = applyAtmosphere(gl_FragColor.rgb, vLocalPos, cameraPosition);`);
  };
  mat.customProgramCacheKey = () => 'js_' + (opts.key || 'std');
  return mat;
}

// ---------------------------------------------------------------- textures
function tileNoise(x, y, period, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const h = (i, j) => hash(((i % period) + period) % period, ((j % period) + period) % period, seed);
  return lerp(lerp(h(ix, iy), h(ix + 1, iy), ux), lerp(h(ix, iy + 1), h(ix + 1, iy + 1), ux), uy);
}
export function makeNoiseTexture(size, basePeriod, octaves, seed, contrast = 1) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0, amp = 0.5, p = basePeriod, tot = 0;
    for (let o = 0; o < octaves; o++) { v += amp * tileNoise(x * p / size, y * p / size, p, seed + o); tot += amp; amp *= 0.55; p *= 2; }
    v = clamp((v / tot - 0.5) * contrast + 0.5, 0, 1) * 255;
    data.set([v, v, v, 255], (y * size + x) * 4);
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

function make3DNoise(n) {
  const data = new Uint8Array(n * n * n);
  const lattice = (p, seed) => {
    const a = new Float32Array(p * p * p);
    for (let i = 0; i < a.length; i++) a[i] = hash(i, seed, 77);
    return (x, y, z) => {
      const ix = x | 0, iy = y | 0, iz = z | 0;
      let fx = x - ix, fy = y - iy, fz = z - iz;
      fx *= fx * (3 - 2 * fx); fy *= fy * (3 - 2 * fy); fz *= fz * (3 - 2 * fz);
      const g = (i, j, k) => a[(i % p) + p * ((j % p) + p * (k % p))];
      return lerp(lerp(lerp(g(ix, iy, iz), g(ix + 1, iy, iz), fx), lerp(g(ix, iy + 1, iz), g(ix + 1, iy + 1, iz), fx), fy),
        lerp(lerp(g(ix, iy, iz + 1), g(ix + 1, iy, iz + 1), fx), lerp(g(ix, iy + 1, iz + 1), g(ix + 1, iy + 1, iz + 1), fx), fy), fz);
    };
  };
  const a = lattice(4, 1), b = lattice(8, 2), c = lattice(16, 3);
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = a(x * 4 / n, y * 4 / n, z * 4 / n) * 0.55 + b(x * 8 / n, y * 8 / n, z * 8 / n) * 0.3 + c(x * 16 / n, y * 16 / n, z * 16 / n) * 0.15;
    data[x + n * (y + n * z)] = v * 255;
  }
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RedFormat; t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

export const fsVertex = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const quadGeo = new THREE.PlaneGeometry(2, 2);
export function fullscreenPass(fragmentShader, uniforms, extra = {}) {
  const mat = new THREE.ShaderMaterial({ vertexShader: fsVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });
  const scene = new THREE.Scene(), mesh = new THREE.Mesh(quadGeo, mat);
  mesh.frustumCulled = false; scene.add(mesh);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  return { mat, uniforms, render(r, target) { r.setRenderTarget(target); r.render(scene, cam); } };
}

// ---------------------------------------------------------------- atmosphere
// Single-scattering Rayleigh + Mie ray march, baked into a small lat-long texture.
const SKY_FRAG = /* glsl */`
varying vec2 vUv;
uniform vec3 uSunDir; uniform float uDim, uGrey, uCamAlt;
#define PI 3.14159265
const float Re = 6371000.0, Ra = 6471000.0, Hr = 8000.0, Hm = 1200.0;
const vec3 bR = vec3(5.8e-6, 13.5e-6, 33.1e-6); const float bM = 21e-6, g = 0.76;
float raySphere(vec3 o, vec3 d, float r){ float b = dot(o,d); float c = dot(o,o) - r*r; float h = b*b - c; return h < 0.0 ? -1.0 : -b + sqrt(h); }
vec3 scatter(vec3 dir, vec3 sun){
  vec3 o = vec3(0.0, Re + 50.0 + min(uCamAlt, 15000.0), 0.0);
  float tMax = raySphere(o, dir, Ra);
  float b = dot(o,dir), c = dot(o,o) - Re*Re, h = b*b - c;
  if (h > 0.0 && -b - sqrt(h) > 0.0) tMax = -b - sqrt(h);
  float ds = tMax / 16.0, odR = 0.0, odM = 0.0; vec3 sR = vec3(0.0), sM = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    vec3 p = o + dir * (float(i) + 0.5) * ds;
    float alt = length(p) - Re;
    float dR = exp(-alt / Hr) * ds, dM = exp(-alt / Hm) * ds;
    odR += dR; odM += dM;
    float ls = raySphere(p, sun, Ra) / 6.0, lR = 0.0, lM = 0.0; bool lit = true;
    for (int j = 0; j < 6; j++) {
      vec3 q = p + sun * (float(j) + 0.5) * ls;
      float a2 = length(q) - Re;
      if (a2 < -2000.0) { lit = false; break; }
      lR += exp(-a2 / Hr) * ls; lM += exp(-a2 / Hm) * ls;
    }
    if (lit) { vec3 att = exp(-(bR * (odR + lR) + bM * 1.1 * (odM + lM))); sR += att * dR; sM += att * dM; }
  }
  float mu = dot(dir, sun);
  float pR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float pM = 3.0 / (8.0 * PI) * ((1.0 - g*g) * (1.0 + mu*mu)) / ((2.0 + g*g) * pow(1.0 + g*g - 2.0*g*mu, 1.5));
  return 20.0 * (sR * bR * pR + sM * bM * pM);
}
void main(){
  float az = (vUv.x - 0.5) * 2.0 * PI;
  float s = vUv.y * 2.0 - 1.0;
  float el = sign(s) * s * s * PI * 0.5;
  vec3 dir = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
  vec3 d2 = dir; d2.y = max(d2.y, 0.0); d2 = normalize(d2);
  vec3 col = scatter(d2, uSunDir);
  col += scatter(d2, vec3(uSunDir.x, abs(uSunDir.y), uSunDir.z)) * 0.08; // cheap multiple scattering
  float night = smoothstep(0.08, -0.18, uSunDir.y);
  col += mix(vec3(0.010, 0.016, 0.035), vec3(0.002, 0.004, 0.012), clamp(dir.y, 0.0, 1.0)) * night;
  float lum = dot(col, vec3(0.3, 0.55, 0.15));
  col = mix(col, vec3(lum) * vec3(0.92, 0.96, 1.02), uGrey) * uDim;
  gl_FragColor = vec4(col, 1.0);
}`;

export class Environment {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.time = 10.5;           // hours
    this.timeRate = 60;         // game seconds per real second
    this.weatherKey = 'scattered';
    this.autoWeather = false;
    this.weatherTimer = 0;
    this.cur = { ...WEATHER.scattered };
    this.lightning = 0;
    this.skyKey = '';

    shared.uCoverTex.value = makeNoiseTexture(256, 6, 5, 400, 1.7);
    this.skyRT = new THREE.WebGLRenderTarget(256, 128, { type: THREE.HalfFloatType, depthBuffer: false });
    this.skyRT.texture.wrapS = THREE.RepeatWrapping;
    shared.uSky.value = this.skyRT.texture;
    this.skyPass = fullscreenPass(SKY_FRAG, { uSunDir: shared.uSunDir, uDim: { value: 1 }, uGrey: { value: 0 }, uCamAlt: { value: 0 } });

    // Visible sky dome: baked scattering + sun disc, moon and stars.
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: shared,
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `varying vec3 vDir; ${GLSL_COMMON}
        float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
        void main(){
          vec3 d = normalize(vDir);
          vec3 col = skyColor(d);
          float clear = 1.0 - smoothstep(0.55, 0.9, uCover);
          float mu = dot(d, uSunDir);
          col += uSunColor * smoothstep(0.99991, 0.99996, mu) * 40.0 * clear * step(-0.02, d.y);
          float mm = dot(d, -uSunDir);
          col += vec3(0.7,0.75,0.85) * smoothstep(0.99984, 0.99990, mm) * 1.4 * uNight * clear;
          vec3 c = floor(d * 320.0);
          float star = step(0.9975, h3(c)) * smoothstep(0.5, 0.0, length(fract(d*320.0)-0.5));
          col += vec3(star * (0.4 + h3(c+1.0))) * uNight * clear * smoothstep(0.0, 0.15, d.y);
          gl_FragColor = vec4(col, 1.0);
        }`,
    }));
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    scene.add(this.dome);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = false;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0x8fb4ff, 0x4a3c2c, 1);
    scene.add(this.hemi);

    // Image-based lighting from the sky for reflective aircraft and buildings.
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, uniforms: { uSky: shared.uSky },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `varying vec3 vDir; uniform sampler2D uSky;
        void main(){ vec3 d = normalize(vDir);
          float u = atan(d.z, d.x) * 0.15915494 + 0.5;
          float v = sign(d.y) * sqrt(abs(asin(d.y)) * 0.63661977) * 0.5 + 0.5;
          vec3 c = texture2D(uSky, vec2(u, v)).rgb;
          c = mix(c, c * vec3(0.35,0.32,0.26), smoothstep(0.0, -0.15, d.y));
          gl_FragColor = vec4(c, 1.0); }`,
    })));
    this.envRT = null;

    this.makePrecipitation();
  }

  makePrecipitation() {
    const mk = (n, snow) => {
      const pos = new Float32Array(n * (snow ? 3 : 6));
      for (let i = 0; i < n; i++) {
        const x = Math.random() * 80 - 40, y = Math.random() * 60 - 30, z = Math.random() * 80 - 40;
        if (snow) pos.set([x, y, z], i * 3); else pos.set([x, y, z, x, y, z], i * 6);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      if (!snow) geo.setAttribute('tail', new THREE.BufferAttribute(Float32Array.from({ length: n * 2 }, (_, i) => i % 2), 1));
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uOffset: { value: new THREE.Vector3() }, uStreak: { value: new THREE.Vector3() }, uAlpha: { value: 0.5 } },
        vertexShader: `uniform vec3 uOffset, uStreak; ${snow ? '' : 'attribute float tail;'}
          void main(){
            vec3 box = vec3(80.0, 60.0, 80.0);
            vec3 p = mod(position + uOffset - cameraPosition + box*0.5, box) - box*0.5 + cameraPosition;
            ${snow ? '' : 'p += uStreak * tail;'}
            vec4 mv = viewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            ${snow ? 'gl_PointSize = clamp(90.0 / -mv.z, 1.0, 6.0);' : ''}
          }`,
        fragmentShader: snow
          ? `uniform float uAlpha; void main(){ if (length(gl_PointCoord-0.5) > 0.5) discard; gl_FragColor = vec4(vec3(0.85), uAlpha); }`
          : `uniform float uAlpha; void main(){ gl_FragColor = vec4(vec3(0.55,0.62,0.72), uAlpha*0.55); }`,
      });
      const obj = snow ? new THREE.Points(geo, mat) : new THREE.LineSegments(geo, mat);
      obj.frustumCulled = false; obj.visible = false;
      this.scene.add(obj);
      return obj;
    };
    this.rain = mk(2600, false);
    this.snow = mk(3000, true);
    this.precipOffset = new THREE.Vector3();
  }

  setWeather(k) { this.weatherKey = k; this.weatherTimer = 0; }

  update(dt, camera, origin, camVel, advance) {
    const w = WEATHER[this.weatherKey];
    const k = 1 - Math.exp(-dt * 0.35);
    for (const p of ['cover', 'haze', 'sun', 'wind', 'rain', 'snow']) this.cur[p] = lerp(this.cur[p], w[p], k);
    if (advance) {
      this.time = (this.time + dt * this.timeRate / 3600) % 24;
      this.weatherTimer += dt;
      if (this.autoWeather && this.weatherTimer > 180) {
        const keys = Object.keys(WEATHER);
        this.setWeather(keys[Math.floor(Math.random() * keys.length)]);
      }
      shared.uTime.value += dt;
      shared.uWind.value.x = (shared.uWind.value.x + dt * this.cur.wind * 1.5) % COVER_SCALE;
      shared.uWind.value.y = (shared.uWind.value.y + dt * this.cur.wind * 0.6) % COVER_SCALE;
    }
    const a = (this.time - 6) / 12 * Math.PI;   // sunrise at 6, noon at 12
    const sunDir = shared.uSunDir.value.set(Math.cos(a), Math.sin(a) * 0.92, Math.sin(a) * 0.39 + 0.12).normalize();
    const night = smooth(0.06, -0.14, sunDir.y);
    shared.uNight.value = night;
    shared.uCover.value = this.cur.cover;
    shared.uHaze.value = this.cur.haze;
    shared.uCamAlt.value = Math.max(0, camera.position.y);
    shared.uOrigin.value.set(((origin.x % COVER_SCALE) + COVER_SCALE) % COVER_SCALE, ((origin.z % COVER_SCALE) + COVER_SCALE) % COVER_SCALE);

    // Sun colour from atmospheric transmittance.
    const m = 1 / (Math.max(sunDir.y, 0) + 0.06);
    const col = new THREE.Color(Math.exp(-0.028 * m), Math.exp(-0.072 * m), Math.exp(-0.17 * m));
    shared.uSunColor.value.copy(col);
    const day = smooth(-0.06, 0.12, sunDir.y);
    const lightDir = shared.uLightDir.value.copy(sunDir);
    if (day < 0.02) lightDir.multiplyScalar(-1);
    if (lightDir.y < 0.05) { lightDir.y = 0.05; lightDir.normalize(); }
    this.sun.position.copy(lightDir).multiplyScalar(1000).add(camera.position);
    this.sun.target.position.copy(camera.position);
    if (day >= 0.02) { this.sun.color.copy(col); this.sun.intensity = 3.6 * day * this.cur.sun; }
    else { this.sun.color.setRGB(0.45, 0.55, 0.8); this.sun.intensity = 0.25 * night * this.cur.sun; }

    if (this.weatherKey === 'storm' && advance && Math.random() < dt * 0.12) { this.lightning = 1; this.onThunder?.(); }
    this.lightning = Math.max(0, this.lightning - dt * 5);
    this.hemi.intensity = lerp(0.95, 0.22, night) + this.lightning * 3;
    this.hemi.color.setRGB(lerp(0.55, 0.2, night), lerp(0.7, 0.3, night), lerp(1.0, 0.6, night));

    // Re-bake the sky only when something visible changed.
    const key = [sunDir.y.toFixed(3), sunDir.x.toFixed(2), this.cur.cover.toFixed(2), Math.round(camera.position.y / 700)].join();
    if (key !== this.skyKey) {
      this.skyKey = key;
      this.skyPass.uniforms.uCamAlt.value = Math.max(0, camera.position.y);
      this.skyPass.uniforms.uGrey.value = smooth(0.5, 0.95, this.cur.cover) * 0.85;
      this.skyPass.uniforms.uDim.value = lerp(1, 0.55, smooth(0.5, 1, this.cur.cover));
      this.skyPass.render(this.renderer, this.skyRT);
      this.envDirty = true;
    }
    this.envTimer = (this.envTimer || 0) - dt;
    if (this.envDirty && this.envTimer <= 0) {
      this.envDirty = false; this.envTimer = 3;
      const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
      this.scene.environment = rt.texture;
      this.envRT?.dispose();
      this.envRT = rt;
    }
    this.scene.environmentIntensity = 0.75;

    // Precipitation falls below the cloud base.
    const below = camera.position.y < CLOUD_BASE + 200;
    this.rain.visible = below && this.cur.rain > 0.15;
    this.snow.visible = below && this.cur.snow > 0.15;
    if (this.rain.visible || this.snow.visible) {
      const fall = this.rain.visible ? 28 : 3;
      const off = this.precipOffset;
      off.y = (off.y - fall * dt) % 60; off.x = (off.x + this.cur.wind * 0.3 * dt) % 80;
      const u = (this.rain.visible ? this.rain : this.snow).material.uniforms;
      // Offset is relative to the camera's motion so drops stream past in flight.
      off.x = (off.x - clamp(camVel.x, -90, 90) * dt) % 80;
      off.z = (off.z - clamp(camVel.z, -90, 90) * dt) % 80;
      u.uOffset.value.copy(off).add(camera.position);
      u.uStreak.value.set(camVel.x, fall + camVel.y, camVel.z).multiplyScalar(0.035).clampLength(0, 6);
      u.uAlpha.value = this.rain.visible ? this.cur.rain : this.cur.snow;
    }
  }
}

// ---------------------------------------------------------------- volumetric clouds
export function makeCloudPass() {
  return fullscreenPass(/* glsl */`
    precision highp sampler3D;
    varying vec2 vUv;
    uniform sampler2D tDepth; uniform sampler3D uNoise;
    uniform mat4 uInvProj, uCamWorld; uniform vec3 uCamPos; uniform float uNear, uFar, uSteps, uFlash;
    ${GLSL_COMMON}
    const float BASE = ${CLOUD_BASE.toFixed(1)}, TOP = ${CLOUD_TOP.toFixed(1)};
    float density(vec3 p){
      float hf = (p.y - BASE) / (TOP - BASE);
      if (hf < 0.0 || hf > 1.0) return 0.0;
      float cov = cloudCoverAt(p.xz);
      if (cov <= 0.01) return 0.0;
      float top = mix(0.35, 1.0, cov);
      float shape = smoothstep(0.0, 0.12, hf) * (1.0 - smoothstep(top * 0.6, top, hf));
      vec3 q = (p + vec3(uOrigin.x + uWind.x, 0.0, uOrigin.y + uWind.y)) * vec3(1.0/3250.0, 1.0/2000.0, 1.0/3250.0);
      float n = texture(uNoise, q).r * 0.7 + texture(uNoise, q * 3.0 + 0.21).r * 0.3;
      return clamp(cov * shape * 1.7 - (1.0 - n) * 1.05, 0.0, 1.0);
    }
    float hg(float mu, float g){ return (1.0 - g*g) / pow(1.0 + g*g - 2.0*g*mu, 1.5) * 0.0796; }
    void main(){
      vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
      vec3 rdView = normalize(v.xyz / v.w);
      vec3 rd = normalize((uCamWorld * vec4(rdView, 0.0)).xyz);
      float d = texture2D(tDepth, vUv).r;
      float maxT = 60000.0;
      if (d < 0.999999) {
        float z = 2.0 * uNear * uFar / (uFar + uNear - (d * 2.0 - 1.0) * (uFar - uNear));
        maxT = z / max(-rdView.z, 0.05);
      }
      float t0, t1;
      if (abs(rd.y) < 1e-4) rd.y = 1e-4;
      float a = (BASE - uCamPos.y) / rd.y, b = (TOP - uCamPos.y) / rd.y;
      t0 = max(min(a, b), 0.0); t1 = min(max(a, b), maxT);
      t1 = min(t1, t0 + 7000.0);
      if (t1 <= t0 || t0 > 45000.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
      float dt = (t1 - t0) / uSteps;
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float t = t0 + dt * (0.25 + 0.5 * jit);
      float mu = dot(rd, uLightDir);
      float phase = mix(hg(mu, 0.6), hg(mu, -0.25), 0.4) * 4.0 * 3.14159;
      vec3 sunL = mix(uSunColor * 2.3, vec3(0.05, 0.07, 0.12), uNight) * (1.0 - 0.6 * smoothstep(0.6, 1.0, uCover));
      vec3 amb = skyColor(vec3(0.0, 1.0, 0.0)) * 1.1 + skyColor(normalize(vec3(rd.x, 0.05, rd.z))) * 0.35 + uFlash;
      vec3 col = vec3(0.0); float trans = 1.0, dsum = 0.0, wsum = 0.0;
      for (int i = 0; i < 48; i++) {
        if (float(i) >= uSteps || trans < 0.03 || t > t1) break;
        vec3 p = uCamPos + rd * t;
        float den = density(p);
        if (den > 0.002) {
          float ld = density(p + uLightDir * 90.0) + density(p + uLightDir * 260.0) * 1.5;
          float hf = (p.y - BASE) / (TOP - BASE);
          vec3 lum = sunL * exp(-ld * 1.6) * (0.35 + 0.65 * phase) + amb * (0.45 + 0.55 * hf);
          float ext = exp(-den * dt * 0.011);
          col += trans * (1.0 - ext) * lum;
          dsum += t * trans * (1.0 - ext); wsum += trans * (1.0 - ext);
          trans *= ext;
        }
        t += dt;
      }
      if (wsum > 0.0) {
        float dist = dsum / wsum;
        float f = 1.0 - exp(-dist * uHaze * 0.55);
        col = mix(col, skyColor(normalize(vec3(rd.x, max(rd.y, 0.015), rd.z))) * (1.0 - trans), f);
      }
      gl_FragColor = vec4(col, trans);
    }`, {
    ...shared, tDepth: { value: null }, uNoise: { value: make3DNoise(48) },
    uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
    uNear: { value: 2 }, uFar: { value: 90000 }, uSteps: { value: 24 }, uFlash: { value: 0 },
  });
}

// ---------------------------------------------------------------- ocean
export class Ocean {
  constructor(scene) {
    // Polar grid centred on the camera: dense nearby, sparse at the horizon.
    const rings = 110, segs = 128, pos = [], idx = [];
    for (let r = 0; r <= rings; r++) {
      const radius = r === 0 ? 0 : 4 * Math.pow(80000 / 4, (r - 1) / (rings - 1));
      for (let s = 0; s < segs; s++) {
        const a = s / segs * Math.PI * 2;
        pos.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
      }
    }
    for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
      const a = r * segs + s, b = r * segs + (s + 1) % segs, c = a + segs, d = b + segs;
      idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);

    this.uniforms = {
      ...shared,
      uShore: { value: null }, uShoreRect: { value: new THREE.Vector3(0, 0, 1) },
      uWaveOrigin: { value: new THREE.Vector2() },
      uRipple: { value: makeNoiseTexture(256, 8, 4, 900, 1.3) },
      uRough: { value: 1 },
      uMirror: { value: null }, uMirrorMatrix: { value: new THREE.Matrix4() }, uMirrorOn: { value: 0 },
    };
    const WAVES = /* glsl */`
      // Wave vectors are integer multiples of 2PI/4000 m so origin shifts are seamless.
      const float K = 0.0015707963;
      const vec4 W[5] = vec4[5](vec4(31.0, 12.0, 0.85, 1.0), vec4(-17.0, 41.0, 0.55, 1.3),
        vec4(78.0, -35.0, 0.30, 1.7), vec4(95.0, 120.0, 0.16, 2.1), vec4(-230.0, 60.0, 0.08, 2.9));`;
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */`
        uniform vec2 uWaveOrigin; uniform float uTime, uRough;
        varying vec3 vPos;
        ${WAVES}
        void main(){
          vec4 wp = modelMatrix * vec4(position, 1.0);
          float fade = 1.0 - smoothstep(150.0, 1400.0, length(wp.xz - cameraPosition.xz));
          vec2 p = wp.xz + uWaveOrigin;
          for (int i = 0; i < 5; i++) {
            vec2 k = W[i].xy * K; float om = sqrt(9.81 * length(k));
            wp.y += sin(dot(k, p) - om * uTime) * W[i].z * uRough * fade * 0.8;
          }
          vPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: /* glsl */`
        uniform vec2 uWaveOrigin; uniform float uRough;
        uniform sampler2D uShore, uRipple; uniform vec3 uShoreRect;
        uniform sampler2D uMirror; uniform mat4 uMirrorMatrix; uniform float uMirrorOn;
        varying vec3 vPos;
        ${GLSL_COMMON}
        ${WAVES}
        void main(){
          vec3 V = cameraPosition - vPos; float dist = length(V); V /= dist;
          vec2 p = vPos.xz + uWaveOrigin;
          vec2 slope = vec2(0.0);
          for (int i = 0; i < 5; i++) {
            vec2 k = W[i].xy * K; float om = sqrt(9.81 * length(k));
            float fade = 1.0 - smoothstep(2.0, 6.0, dist * length(k) * 0.02);
            slope += k * cos(dot(k, p) - om * uTime) * W[i].z * fade;
          }
          vec2 r1 = p / 40.0 + uTime * vec2(0.031, 0.018), r2 = p / 250.0 - uTime * vec2(0.006, 0.009);
          float e = 1.0 / 256.0;
          vec2 g1 = vec2(texture2D(uRipple, r1 + vec2(e,0)).r - texture2D(uRipple, r1 - vec2(e,0)).r,
                         texture2D(uRipple, r1 + vec2(0,e)).r - texture2D(uRipple, r1 - vec2(0,e)).r);
          vec2 g2 = vec2(texture2D(uRipple, r2 + vec2(e,0)).r - texture2D(uRipple, r2 - vec2(e,0)).r,
                         texture2D(uRipple, r2 + vec2(0,e)).r - texture2D(uRipple, r2 - vec2(0,e)).r);
          slope += g1 * 1.1 * exp(-dist / 900.0) + g2 * 0.7 * exp(-dist / 9000.0);
          slope *= uRough;
          vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
          float NV = max(dot(N, V), 0.02);
          float F = 0.02 + 0.98 * pow(1.0 - NV, 5.0);
          vec3 R = reflect(-V, N); R.y = abs(R.y);
          float sh = cloudShadow(vPos);
          vec3 refl = skyColor(R);
          if (R.y > 0.02) {
            float t = ${(CLOUD_BASE + 300).toFixed(1)} / R.y;
            float c = cloudCoverAt(vPos.xz + R.xz * t) * exp(-t / 30000.0);
            refl = mix(refl, skyColor(vec3(0.0,1.0,0.0)) * 0.6 + uSunColor * 0.45 * (1.0 - uNight), c * 0.7);
          }
          if (uMirrorOn > 0.5) {
            // Ripples push the lookup sideways and stretch it vertically, like real water.
            vec4 mp = uMirrorMatrix * vec4(vPos.x, 0.0, vPos.z, 1.0);
            vec2 muv = mp.xy / mp.w + vec2(slope.x * 0.05, slope.y * 0.11);
            if (mp.w > 0.0 && muv.x > 0.0 && muv.x < 1.0 && muv.y > 0.0 && muv.y < 1.0) {
              vec4 m = texture2D(uMirror, muv);
              refl = mix(refl, m.rgb, clamp(m.a, 0.0, 1.0));
              F = max(F, 0.12 * m.a);
            }
          }
          vec2 suv = (vPos.xz - uShoreRect.xy) / uShoreRect.z + 0.5;
          float depth = 40.0;
          if (suv.x > 0.0 && suv.x < 1.0 && suv.y > 0.0 && suv.y < 1.0) depth = 40.0 - texture2D(uShore, suv).r * 63.75;
          float shallow = exp(-max(depth, 0.0) / 6.0);
          vec3 body = mix(vec3(0.004, 0.028, 0.05), vec3(0.02, 0.22, 0.2), shallow);
          float light = max(uLightDir.y, 0.0) * sh * (1.0 - uNight) * 1.8 + 0.12;
          vec3 col = body * light * (1.0 - F) + refl * F;
          vec3 H = normalize(uLightDir + V);
          float spec = pow(max(dot(N, H), 0.0), 260.0) * 9.0 + pow(max(dot(N, H), 0.0), 40.0) * 0.12;
          col += uSunColor * spec * sh * (1.0 - uNight * 0.93) * (1.0 - smoothstep(0.6, 0.95, uCover)) * (0.3 + F);
          float foam = smoothstep(2.6, 0.2, depth) * smoothstep(0.42, 0.7, texture2D(uRipple, p / 17.0 + uTime * 0.02).r + 0.12 * sin(uTime * 1.4 + depth * 3.0));
          foam += smoothstep(1.25, 1.9, uRough) * smoothstep(0.68, 0.82, texture2D(uRipple, p / 90.0).r) * exp(-dist / 3000.0);
          col = mix(col, vec3(0.75) * light, clamp(foam, 0.0, 1.0));
          gl_FragColor = vec4(applyAtmosphere(col, vPos, cameraPosition), 1.0);
        }`,
    }));
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  setShore(msg) {
    const res = Math.sqrt(msg.data.length / 4);
    const t = new THREE.DataTexture(new Uint8Array(msg.data), res, res);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    this.uniforms.uShore.value?.dispose();
    this.uniforms.uShore.value = t;
    this.shore = msg;
  }

  update(camera, origin, weather) {
    this.mesh.position.set(camera.position.x, 0, camera.position.z);
    this.uniforms.uWaveOrigin.value.set(((origin.x % 4000) + 4000) % 4000, ((origin.z % 4000) + 4000) % 4000);
    this.uniforms.uRough.value = 0.7 + weather.wind / 16;
    if (this.shore) this.uniforms.uShoreRect.value.set(this.shore.cx - origin.x, this.shore.cz - origin.z, this.shore.extent);
  }
}
