// HDR pipeline: scene -> clouds -> bloom -> AO, motion blur, ACES, grading.
import * as THREE from './three.module.min.js';
import { fullscreenPass, makeCloudPass } from './environment.js';

const hdr = (w, h, extra = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, ...extra });

// Colour grades: shadow tint, highlight tint, saturation, contrast.
export const GRADES = {
  classic: { label: 'Classic', shadow: [0.94, 0.99, 1.08], high: [1.04, 1.0, 0.95], sat: 1.12, contrast: 0.18 },
  golden: { label: 'Golden hour', shadow: [0.93, 0.95, 1.08], high: [1.12, 1.0, 0.86], sat: 1.18, contrast: 0.24 },
  teal: { label: 'Teal and orange', shadow: [0.82, 1.03, 1.13], high: [1.12, 0.99, 0.86], sat: 1.15, contrast: 0.3 },
  neon: { label: 'Neon night', shadow: [0.96, 0.9, 1.18], high: [1.08, 0.96, 1.08], sat: 1.3, contrast: 0.28 },
  noir: { label: 'Noir', shadow: [0.96, 0.99, 1.05], high: [1.02, 1.0, 0.97], sat: 0.08, contrast: 0.5 },
};

export class Post {
  constructor(renderer, settings) {
    this.r = renderer;
    this.settings = settings;
    this.w = 4; this.h = 4;
    this.scene = hdr(4, 4, { depthBuffer: true });
    this.scene.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.clouds = hdr(4, 4);
    this.bloomA = hdr(4, 4); this.bloomB = hdr(4, 4);
    this.cloudPass = makeCloudPass();
    this.bright = fullscreenPass(`
      varying vec2 vUv; uniform sampler2D tScene, tCloud; uniform vec2 uTexel;
      void main(){
        vec3 c = vec3(0.0);
        for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
          vec2 uv = vUv + (vec2(x, y) * 2.0 - 1.0) * uTexel;
          vec4 cl = texture2D(tCloud, uv);
          c += texture2D(tScene, uv).rgb * cl.a + cl.rgb;
        }
        c *= 0.25;
        float l = max(c.r, max(c.g, c.b));
        gl_FragColor = vec4(min(c * max(l - 1.3, 0.0) / max(l, 0.001), vec3(8.0)), 1.0);
      }`, { tScene: { value: null }, tCloud: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.blur = fullscreenPass(`
      varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uDir;
      void main(){
        vec3 c = texture2D(tSrc, vUv).rgb * 0.227;
        for (int i = 1; i < 5; i++) {
          float w = i == 1 ? 0.195 : i == 2 ? 0.122 : i == 3 ? 0.054 : 0.016;
          c += (texture2D(tSrc, vUv + uDir * float(i) * 1.5).rgb + texture2D(tSrc, vUv - uDir * float(i) * 1.5).rgb) * w;
        }
        gl_FragColor = vec4(c, 1.0);
      }`, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });

    this.final = fullscreenPass(`
      varying vec2 vUv;
      uniform sampler2D tScene, tDepth, tCloud, tBloom, tShafts;
      uniform vec3 uShaftColor, uShadowTint, uHighTint; uniform float uSat, uContrast;
      uniform vec2 uTexel; uniform float uNear, uFar, uAO, uBlur, uBloom, uExposure, uAA, uFlash, uProjY, uAspect, uRain, uSpeed;
      uniform mat4 uReproject, uInvProj;
      float linZ(float d){ return 2.0 * uNear * uFar / (uFar + uNear - (d * 2.0 - 1.0) * (uFar - uNear)); }
      uniform vec2 uCloudTexel;
      vec4 cloudAt(vec2 uv){   // tent filter hides the low-resolution ray march
        vec2 t = uCloudTexel * 0.75;
        return 0.25 * (texture2D(tCloud, uv + t) + texture2D(tCloud, uv - t)
          + texture2D(tCloud, uv + vec2(t.x, -t.y)) + texture2D(tCloud, uv + vec2(-t.x, t.y)));
      }
      vec3 fetch(vec2 uv){ vec4 cl = cloudAt(uv); return texture2D(tScene, uv).rgb * cl.a + cl.rgb; }
      // Narkowicz / Hill ACES fit
      vec3 aces(vec3 x){
        mat3 i = mat3(0.59719,0.07600,0.02840, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777);
        mat3 o = mat3(1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602);
        x = i * x;
        x = (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.4329510) + 0.238081);
        return clamp(o * x, 0.0, 1.0);
      }
      float luma(vec3 c){ return dot(c / (1.0 + c), vec3(0.299, 0.587, 0.114)); }
      void main(){
        float d = texture2D(tDepth, vUv).r;
        float z = linZ(d);
        vec3 col = fetch(vUv);
        if (uAA > 0.5) {   // lightweight edge smoothing
          vec3 n = fetch(vUv + vec2(0.0, uTexel.y)), s = fetch(vUv - vec2(0.0, uTexel.y));
          vec3 e = fetch(vUv + vec2(uTexel.x, 0.0)), w = fetch(vUv - vec2(uTexel.x, 0.0));
          float l = luma(col), ln = luma(n), ls = luma(s), le = luma(e), lw = luma(w);
          float range = max(l, max(max(ln, ls), max(le, lw))) - min(l, min(min(ln, ls), min(le, lw)));
          if (range > 0.08) col = mix(col, (n + s + e + w) * 0.25, clamp(range * 2.2, 0.0, 0.65));
        }
        // Camera motion blur by reprojection; the nearby aircraft stays sharp.
        if (uBlur > 0.001 && z > 120.0) {
          vec4 clip = vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
          vec4 prev = uReproject * clip;
          vec2 vel = (vUv - (prev.xy / prev.w * 0.5 + 0.5)) * uBlur;
          float len = length(vel);
          if (len > 0.0015) {
            vel *= min(1.0, 0.035 / len);
            vec3 sum = col; float n = 1.0;
            for (int i = 1; i < 6; i++) {
              vec2 uv = vUv - vel * (float(i) / 5.0);
              if (linZ(texture2D(tDepth, uv).r) > 120.0) { sum += fetch(uv); n += 1.0; }
            }
            col = sum / n;
          }
        }
        // Screen-space ambient occlusion from depth.
        if (uAO > 0.0 && z < 2500.0) {
          float a0 = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584)))) * 6.2831;
          float radius = 2.5 + z * 0.012;
          float rUv = radius * uProjY / z * 0.5;
          float occ = 0.0;
          for (int i = 0; i < 5; i++) {
            float a = a0 + float(i) * 2.399;
            vec2 off = vec2(cos(a) / uAspect, sin(a)) * rUv * (float(i) + 1.0) / 5.0;
            float z1 = linZ(texture2D(tDepth, vUv + off).r), z2 = linZ(texture2D(tDepth, vUv - off).r);
            float delta = z - (z1 + z2) * 0.5;       // flat slopes cancel out
            occ += clamp(delta / radius * 2.0, 0.0, 1.0) * clamp(1.0 - (z - min(z1, z2)) / (radius * 5.0), 0.0, 1.0);
          }
          col *= 1.0 - min(occ / 5.0 * uAO, 0.6) * (1.0 - smoothstep(1500.0, 2500.0, z));
        }
        col += texture2D(tBloom, vUv).rgb * uBloom;
        col += texture2D(tShafts, vUv).r * uShaftColor;
        col = col * uExposure + uFlash;
        vec3 m = aces(col);
        // Cinematic grade: cool shadows, warm highlights, gentle contrast.
        float l = dot(m, vec3(0.299, 0.587, 0.114));
        m = mix(vec3(l), m, uSat);
        m *= mix(uShadowTint, uHighTint, smoothstep(0.05, 0.7, l));
        m = pow(max(m, 0.0), vec3(1.0 / 2.2));
        m = mix(m, m * m * (3.0 - 2.0 * m), uContrast);
        vec2 p = vUv - 0.5;
        m *= 1.0 - dot(p, p) * (0.35 + uSpeed * 0.35);
        m += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(m, 1.0);
      }`, {
      tScene: { value: null }, tDepth: { value: null }, tCloud: { value: null }, tBloom: { value: null },
      uTexel: { value: new THREE.Vector2() }, uCloudTexel: { value: new THREE.Vector2() }, uNear: { value: 2 }, uFar: { value: 90000 }, uAO: { value: 0.8 }, uBlur: { value: 0 },
      uBloom: { value: 0.5 }, uExposure: { value: 0.9 }, uAA: { value: 1 }, uFlash: { value: 0 }, uProjY: { value: 1 },
      uAspect: { value: 1.7 }, uRain: { value: 0 }, uSpeed: { value: 0 },
      tShafts: { value: null }, uShaftColor: { value: new THREE.Vector3() },
      uShadowTint: { value: new THREE.Vector3(0.94, 0.99, 1.08) }, uHighTint: { value: new THREE.Vector3(1.04, 1, 0.95) },
      uSat: { value: 1.12 }, uContrast: { value: 0.18 },
      uReproject: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() },
    });

    // Volumetric light: march from each pixel towards the sun, gathering sky that nothing blocks.
    this.shafts = hdr(4, 4);
    this.shaftPass = fullscreenPass(`
      varying vec2 vUv; uniform sampler2D tDepth, tCloud; uniform vec2 uSun; uniform float uAspect;
      void main(){
        vec2 step_ = (uSun - vUv) / 40.0;
        float jitter = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584))));
        vec2 uv = vUv + step_ * jitter;
        float sum = 0.0, w = 1.0;
        for (int i = 0; i < 40; i++) {
          if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
            float open_ = step(0.99999, texture2D(tDepth, uv).r) * texture2D(tCloud, uv).a;
            vec2 d = (uv - uSun) * vec2(uAspect, 1.0);
            sum += open_ * exp(-dot(d, d) * 14.0) * w;
          }
          uv += step_; w *= 0.965;
        }
        gl_FragColor = vec4(vec3(sum / 14.0), 1.0);
      }`, { tDepth: { value: null }, tCloud: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1.7 } });
    this.sunClip = new THREE.Vector3();

    this.white = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this.white.needsUpdate = true;
    this.prevViewProj = new THREE.Matrix4();
    this.viewProj = new THREE.Matrix4();
    this.hasPrev = false;
  }

  setSize(w, h) {
    this.w = w; this.h = h;
    this.scene.setSize(w, h);
    const d = this.settings.clouds === 'low' ? 3 : 2;
    this.clouds.setSize(Math.max(2, w / d | 0), Math.max(2, h / d | 0));
    this.shafts.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
    this.bloomA.setSize(Math.max(2, w >> 2), Math.max(2, h >> 2));
    this.bloomB.setSize(Math.max(2, w >> 2), Math.max(2, h >> 2));
  }

  render(scene, camera, o) {
    const r = this.r, s = this.settings;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    this.stats = { calls: r.info.render.calls, triangles: r.info.render.triangles };

    const u = this.final.uniforms;
    if (s.clouds !== 'off') {
      const cu = this.cloudPass.uniforms;
      cu.tDepth.value = this.scene.depthTexture;
      cu.uInvProj.value.copy(camera.projectionMatrixInverse);
      cu.uCamWorld.value.copy(camera.matrixWorld);
      cu.uCamPos.value.copy(camera.position);
      cu.uNear.value = camera.near; cu.uFar.value = camera.far;
      cu.uSteps.value = s.clouds === 'high' ? 44 : s.clouds === 'medium' ? 28 : 18;
      cu.uFlash.value = o.flash * 1.5;
      this.cloudPass.render(r, this.clouds);
    }
    const cloudTex = s.clouds !== 'off' ? this.clouds.texture : this.white;
    if (s.clouds === 'off') { r.setClearColor(0x000000, 1); }

    if (s.bloom) {
      this.bright.uniforms.tScene.value = this.scene.texture;
      this.bright.uniforms.tCloud.value = cloudTex;
      this.bright.uniforms.uTexel.value.set(1 / this.w, 1 / this.h);
      this.bright.render(r, this.bloomA);
      this.blur.uniforms.tSrc.value = this.bloomA.texture;
      this.blur.uniforms.uDir.value.set(1 / this.bloomA.width, 0);
      this.blur.render(r, this.bloomB);
      this.blur.uniforms.tSrc.value = this.bloomB.texture;
      this.blur.uniforms.uDir.value.set(0, 1 / this.bloomA.height);
      this.blur.render(r, this.bloomA);
    }
    // The alpha of the placeholder texture is 1 (no cloud).
    u.tScene.value = this.scene.texture;
    u.tDepth.value = this.scene.depthTexture;
    u.tCloud.value = cloudTex;
    u.tBloom.value = s.bloom ? this.bloomA.texture : this.white;
    u.uBloom.value = s.bloom ? (o.bloom ?? 0.55) : 0;
    u.uTexel.value.set(1 / this.w, 1 / this.h);
    u.uCloudTexel.value.set(1 / this.clouds.width, 1 / this.clouds.height);
    u.uNear.value = camera.near; u.uFar.value = camera.far;
    u.uAO.value = s.ao ? 0.85 : 0;
    u.uAA.value = s.aa ? 1 : 0;
    u.uProjY.value = camera.projectionMatrix.elements[5];
    u.uAspect.value = camera.aspect;
    u.uFlash.value = o.flash * 0.25;
    u.uExposure.value = o.exposure;
    u.uSpeed.value = o.speed;

    const grade = GRADES[o.grade] || GRADES.classic;
    u.uShadowTint.value.fromArray(grade.shadow); u.uHighTint.value.fromArray(grade.high);
    u.uSat.value = grade.sat; u.uContrast.value = grade.contrast;

    let shaft = 0;
    if (o.sun && s.godRays) {
      // Project the sun; fade the effect out as it leaves the view.
      const p = this.sunClip.copy(o.sun.dir).multiplyScalar(1000).add(camera.position).applyMatrix4(camera.matrixWorldInverse);
      if (p.z < 0) {
        p.applyMatrix4(camera.projectionMatrix);
        const off = Math.max(Math.abs(p.x), Math.abs(p.y));
        shaft = o.sun.strength * Math.min(1, Math.max(0, (1.8 - off) / 0.8));
        if (shaft > 0.001) {
          const su = this.shaftPass.uniforms;
          su.tDepth.value = this.scene.depthTexture; su.tCloud.value = cloudTex;
          su.uSun.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5); su.uAspect.value = camera.aspect;
          this.shaftPass.render(r, this.shafts);
        }
      }
    }
    u.tShafts.value = shaft > 0.001 ? this.shafts.texture : this.white;
    const c = o.sun?.color;
    if (shaft > 0.001) u.uShaftColor.value.set(c.r, c.g, c.b).multiplyScalar(shaft);
    else u.uShaftColor.value.set(0, 0, 0);

    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.hasPrev && s.motionBlur && o.blur > 0) {
      // current clip -> world -> previous clip
      u.uReproject.value.copy(this.viewProj).invert().premultiply(this.prevViewProj);
      u.uBlur.value = o.blur;
    } else u.uBlur.value = 0;
    this.prevViewProj.copy(this.viewProj);
    this.hasPrev = true;
    this.final.render(r, null);

    if (o.cockpit) {
      r.autoClear = false;
      r.clearDepth();
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.render(o.cockpit.scene, o.cockpit.camera);
      r.toneMapping = THREE.NoToneMapping;
      r.autoClear = true;
    }
  }
}
