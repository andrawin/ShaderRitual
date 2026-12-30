/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Models: the car is "Old Car - VAZ 2107" by Arkady Gribachev (CC-BY-4.0), its
 * materials rebuilt; barriers, barrels, poles, rocks, plants, surfaces and
 * skies from Poly Haven (CC0); the rest was modelled for this scene in Blender
 * by tools/build-trassa.py. Links in README > Credits.
 */
import * as THREE from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { bolt, hash, imageHead, linColour, makeBeams, makeGate, option, react, sceneBuffer, shown, wob } from './scene-kit';
import * as G from './trassa-glsl';
import { SITES } from './trassa-glsl';
import { loadSceneGLB } from '../scene-loader';

/*
 * "Trassa" — a scene shader: a road trip through the ruins after the Cold War.
 *
 * A Lada drives an endless road across a dead country. Panel blocks go by with
 * a few windows still lit, one of them half fallen down; a works, a water
 * tower, a bus stop with its mosaic; wrecks, barriers, pylons and spruce. Poles
 * carry sagging wires the length of it; sodium lamps stutter; the signs are
 * kilometre posts, radiation warnings and the zone. On the horizon cooling
 * towers steam, a radio mast blinks and searchlights sweep the sky. Day, dusk
 * with a synthwave sun, or night; rain, thunder and wind on the music.
 *
 * The car never moves: the world scrolls past it, and the landmarks come
 * round again on a loop, out of the fog.
 *
 * How it is lit: a photographed sky (public/skies) for each hour, graded and
 * crossfaded, is drawn behind the scene and also turned into the light that
 * falls on it; one sun or moon stands where the photographed one does and casts
 * the shadows. When it rains the road mirrors the world, drawn a second time
 * upside down at half size. The GLSL is in trassa-glsl.ts.
 */

const VIEWS = ['Chase', 'Side', 'Hood', 'Aerial', 'Roadside'];
const TIMES = ['Day', 'Dusk', 'Night', 'Cycle'];
const FILMS = ['Super 8', 'VHS', 'Clean'];
const { LAND, LOOP } = G;
const BEHIND = 120; // how far behind the car things go before they wrap
const ROAD_W = 7;
const POLE_GAP = 40;
const POLE_X = ROAD_W / 2 + 6;
const LAMP_GAP = 80;
const LAMP_X = -(ROAD_W / 2 + 2.2);
const PYLON_GAP = 150;
const PYLON_X = -74;
const RAIN = 3500;
const DUST = 900;
const TUFTS = 3600;
const FAR = 620; // nothing on the loop is drawn past here: the haze has it
const BEND_MAX = 600; // the road curves out to here, then runs on straight
const REAL_LAMPS = 4; // the nearest lamps are lights; the rest are pools painted on the ground

/* ------------------------------ Time of day ---------------------------- */

interface Sky { top: THREE.Color; horizon: THREE.Color; sunCol: THREE.Color; az: number; el: number; key: number; expo: number; grade: number; sat: number; lamps: number; stars: number; ground: THREE.Color; moon: number }
const C = (h: number) => new THREE.Color(h);
const deg = Math.PI / 180;
// Day, dusk, night. az and el are where the sun (or moon) stands, az from
// straight ahead; el is the photographed one's own height, so they agree.
const SKIES: Sky[] = [
  { top: C(0x5f86b4), horizon: C(0xd8d2c0), sunCol: C(0xffe9c8), az: -128 * deg, el: 47.9 * deg, key: 4.8, expo: 0.85, grade: 0.12, sat: 0.72, lamps: 0, stars: 0, ground: C(0x5a5040), moon: 0 },
  { top: C(0x2c3a86), horizon: C(0xe8805a), sunCol: C(0xff9a58), az: -13 * deg, el: 7.3 * deg, key: 2.7, expo: 0.42, grade: 0.7, sat: 0.8, lamps: 0.8, stars: 0.25, ground: C(0x3a2028), moon: 0 },
  { top: C(0x0b1530), horizon: C(0x2c3f5e), sunCol: C(0xa9c0ff), az: 21 * deg, el: 18.4 * deg, key: 0.42, expo: 0.17, grade: 0.45, sat: 0.6, lamps: 1, stars: 1, ground: C(0x080a0e), moon: 1 },
];
const mix = (a: number, b: number, f: number) => a + (b - a) * f;
function skyAt(tod: number, out: Sky) {
  // tod 0..2 between day, dusk and night.
  const i = Math.min(1, Math.floor(tod));
  const f = Math.min(1, Math.max(0, tod - i));
  const a = SKIES[i], b = SKIES[i + 1];
  for (const k of ['top', 'horizon', 'sunCol', 'ground'] as const) out[k].copy(a[k]).lerp(b[k], f);
  for (const k of ['az', 'el', 'key', 'expo', 'grade', 'sat', 'lamps', 'stars', 'moon'] as const) out[k] = mix(a[k], b[k], f);
  // Between the sun going and the moon coming there is a moment with neither.
  if (i === 1) { out.el = f < 0.5 ? mix(a.el, 0.02, f * 2) : mix(0.02, b.el, f * 2 - 1); out.key *= Math.abs(f * 2 - 1); out.moon = f < 0.5 ? 0 : 1; }
  return { i, f };
}

/* ------------------------------ Particles ------------------------------ */

// Rain: streaks in a box that travels with the camera, falling and blown
// back by the wind and the car's speed.
const rainVertex = /* glsl */ `
attribute float aEnd;
uniform vec3 uFall;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uVel;
uniform float uLen;
varying float vA;
void main(){
  vec3 p = position;
  // Each drop falls through the box and wraps round.
  p += uFall;
  p = mod(p - uCenter + uBox * 0.5, uBox) + uCenter - uBox * 0.5;
  // The top end of a streak trails back along its velocity.
  p -= normalize(uVel) * uLen * aEnd;
  vA = (1.0 - aEnd * 0.8) * smoothstep(0.4, 2.5, distance(p, cameraPosition));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const rainFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAmount;
varying float vA;
void main(){ gl_FragColor = vec4(uColor * vA * uAmount, 1.0); }`;

/* -------------------------------- Land --------------------------------- */

const TAU = Math.PI * 2;
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The height of the ground x across and s along: the same as terrain() in trassa-glsl.ts. */
function trassaTerrain(x: number, s: number) {
  const a = Math.abs(x), k = TAU / LOOP;
  let h = sstep(7, 40, a) * (1.5 * Math.sin(k * 3 * s + 0.031 * x + 1) + 0.8 * Math.sin(k * 7 * s - 0.05 * x) + 0.35 * Math.sin(k * 17 * s + 0.11 * x));
  h += sstep(110, 480, a) * (16 + 15 * Math.sin(k * 2 * s + 0.004 * x) + 9 * Math.sin(k * 5 * s - 0.011 * x));
  const sl = ((s % LOOP) + LOOP) % LOOP;
  let cf = 1;
  for (const [d, sx, l, w] of SITES) { const ds = Math.abs(sl - d); cf = Math.min(cf, sstep(1, 1.7, Math.max(Math.min(ds, LOOP - ds) / l, Math.abs(x - sx) / w))); }
  h += cf * sstep(70, 150, a) * (5 + 4 * Math.sin(k * 9 * s + 0.02 * x) + 2.5 * Math.sin(k * 13 * s - 0.03 * x));
  const open = sstep(372, 402, sl) * (1 - sstep(466, 496, sl));
  h += cf * open * sstep(8.5, 15, a) * (4.5 + 2 * Math.sin(k * 23 * s + 0.2 * x));
  const cliffW = sstep(380, 404, sl) * (1 - sstep(428, 452, sl));
  const cl = cf * (x >= 0 ? 1 : 0) * cliffW * sstep(19, 24, a) * (1 - sstep(45, 75, a)) * (13 + 4 * Math.sin(k * 31 * s));
  const ct = cl / 3.2;
  h += (Math.floor(ct) + sstep(0.62, 1, ct - Math.floor(ct))) * 3.2;
  const d = (a - 8) / 1.7;
  return h - 0.42 * Math.exp(-d * d) - 0.05 * sstep(3.7, 4.6, a) + 0.03 * (1 - sstep(0, 3.6, a));
}

/** Seamless cloudy noise, for everything that must not look tiled. */
function noiseTexture(): THREE.DataTexture {
  const N = 256;
  const f = new Float32Array(N * N);
  for (let o = 0; o < 5; o++) {
    const n = 8 << o, g = new Float32Array(n * n).map((_, i) => hash(i * 1.37 + o * 91.7));
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x / N) * n, v = (y / N) * n, i = Math.floor(u), j = Math.floor(v);
      const a = u - i, b = v - j, p = a * a * (3 - 2 * a), q = b * b * (3 - 2 * b);
      const at = (ii: number, jj: number) => g[((jj % n) * n) + (ii % n)];
      f[y * N + x] += (mix(mix(at(i, j), at(i + 1, j), p), mix(at(i, j + 1), at(i + 1, j + 1), p), q) - 0.5) / Math.pow(1.7, o);
    }
  }
  let lo = 1e9, hi = -1e9;
  for (const v of f) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const d = new Uint8Array(N * N * 4);
  f.forEach((v, i) => { d.fill(Math.round(((v - lo) / (hi - lo)) * 255), i * 4, i * 4 + 4); });
  const t = new THREE.DataTexture(d, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** A sign face drawn on a canvas, weathered; `back` is its blank grey reverse. */
function signTexture(kind: number, back = false): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 512;
  const g = cv.getContext('2d')!;
  g.scale(2, 2);
  if (kind === 0) {
    // Radiation: a yellow triangle with the trefoil.
    g.fillStyle = '#d8ae16'; g.strokeStyle = '#111'; g.lineWidth = 14; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(128, 14); g.lineTo(244, 230); g.lineTo(12, 230); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#111';
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
      g.beginPath(); g.moveTo(128, 160); g.arc(128, 160, 52, a - 0.5, a + 0.5); g.closePath(); g.fill();
    }
    g.fillStyle = '#d8ae16'; g.beginPath(); g.arc(128, 160, 14, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#111'; g.beginPath(); g.arc(128, 160, 9, 0, Math.PI * 2); g.fill();
  } else if (kind === 1) {
    // A kilometre plate.
    g.fillStyle = '#1c4f8c'; g.fillRect(28, 56, 200, 144);
    g.strokeStyle = '#e8e6dc'; g.lineWidth = 6; g.strokeRect(36, 64, 184, 128);
    g.fillStyle = '#e8e6dc'; g.font = 'bold 84px Arial'; g.textAlign = 'center';
    g.fillText(String(400 + Math.floor(Math.random() * 500)), 128, 158);
  } else if (kind === 2) {
    // The zone.
    g.fillStyle = '#9c2018'; g.fillRect(8, 56, 240, 144);
    g.strokeStyle = '#e8e6dc'; g.lineWidth = 8; g.strokeRect(16, 64, 224, 128);
    g.fillStyle = '#e8e6dc'; g.font = 'bold 64px Arial'; g.textAlign = 'center';
    g.fillText('ЗОНА', 128, 130);
    g.font = 'bold 24px Arial'; g.fillText('ВЪЕЗД ЗАПРЕЩЁН', 128, 172);
  } else {
    // A speed limit.
    g.fillStyle = '#e8e6dc'; g.beginPath(); g.arc(128, 128, 112, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#b0241a'; g.lineWidth = 26; g.beginPath(); g.arc(128, 128, 98, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#111'; g.font = 'bold 96px Arial'; g.textAlign = 'center'; g.fillText('70', 128, 162);
  }
  // Only what is on the plate already: grime, rust bleeding from the bolts, chips.
  g.globalCompositeOperation = 'source-atop';
  if (back) { g.fillStyle = '#6a6c6a'; g.fillRect(0, 0, 256, 256); }
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * 256, y = Math.random() * 256, r = 2 + Math.random() * 26;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${40 + Math.random() * 40},${30 + Math.random() * 20},20,${Math.random() * 0.16})`); gr.addColorStop(1, 'rgba(40,30,20,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * 256, y = 40 + Math.random() * 190, l = 6 + Math.random() * 46;
    const gr = g.createLinearGradient(0, y, 0, y + l);
    gr.addColorStop(0, `rgba(96,44,14,${0.2 + Math.random() * 0.6})`); gr.addColorStop(1, 'rgba(96,44,14,0)');
    g.fillStyle = gr; g.fillRect(x, y, 1 + Math.random() * 3.5, l);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A soft round glow, for lamps and lenses. */
function glowTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.08, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.13)'); gr.addColorStop(0.65, 'rgba(255,255,255,0.025)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(cv);
}

/** A puff of vapour: many soft blobs, thicker in the middle. */
function puffTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d')!;
  for (let i = 0; i < 120; i++) {
    const a = hash(i * 1.7) * TAU, d = Math.pow(hash(i * 3.1), 0.7) * 84, r = 18 + hash(i * 5.3) * 34;
    const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const l = Math.round(165 + 90 * hash(i * 7.9) - (y - 128) * 0.4);
    gr.addColorStop(0, `rgba(${l},${l},${l},0.16)`); gr.addColorStop(1, `rgba(${l},${l},${l},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** What the headlamps throw: two dipped beams, cut off along the top, streaked by the glass. */
function headlampTexture(): THREE.Texture {
  const N = 256;
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = (x / N) * 2 - 1, v = (y / N) * 2 - 1;
    let l = 0;
    for (const s of [-0.13, 0.13]) {
      const a = u - s;
      l += Math.exp(-((a / 0.34) ** 2) - ((v + 0.02) / 0.17) ** 2) + 0.35 * Math.exp(-((a / 0.62) ** 2) - ((v + 0.12) / 0.34) ** 2);
    }
    l *= 0.9 + 0.1 * Math.sin(u * 60) * Math.sin(u * 23 + 1);
    l *= mix(0.1, 1, sstep(0.3, 0.04, v + Math.max(0, -u) * 0.05));
    l *= sstep(1, 0.7, Math.hypot(u, v));
    d.fill(Math.min(255, Math.round(l * 200)), (y * N + x) * 4, (y * N + x) * 4 + 3);
    d[(y * N + x) * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/* ------------------------------- Setup -------------------------------- */

interface Item { d: number; x: number; ry: number; s: number; rx: number; rz: number; dy: number }

async function setupTrassa(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  // Poly Haven extras (tools/prep-extras.mjs): verge plants, mossy rocks, ground and moss textures.
  const extra = await loadSceneGLB('scenes/trassa-extra.glb').catch(() => null);
  extra?.updateMatrixWorld(true);
  const scene = new THREE.Scene();
  root.updateMatrixWorld(true);
  const exr = new EXRLoader();
  const skies = await Promise.all(['day', 'dusk', 'night'].map(async (n) => {
    const t = await exr.loadAsync(new URL(`skies/trassa-${n}.exr`, document.baseURI).href);
    t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    return t;
  }));
  // The renderer is the whole app's; only lights that ask for a shadow pay for it.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const noise = noiseTexture();
  const glowTex = glowTexture(), puffTex = puffTexture();
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 6000);
  camera.layers.enable(1); // layer 1: what the wet road does not mirror

  /* The sky, as the light and the air. */
  const uSkyA = { value: skies[0] as THREE.Texture }, uSkyB = { value: skies[1] as THREE.Texture };
  const skyUni = {
    uSkyA, uSkyB, uMix: { value: 0 }, uTurn: { value: new THREE.Vector4() }, uGradeA: { value: new THREE.Vector4() },
    uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSunCol: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 0.3, -1) }, uDusk: { value: 0 }, uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color() },
    uGround: { value: new THREE.Color() }, uSun: { value: 1 }, uSynth: { value: 0 }, uMoon: { value: 0 }, uStars: { value: 0 }, uTime: { value: 0 },
    uAir: { value: null as THREE.Texture | null },
  };
  const airRT = new THREE.WebGLRenderTarget(1024, 512, {
    type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: false,
  });
  airRT.texture.mapping = THREE.EquirectangularReflectionMapping;
  skyUni.uAir.value = airRT.texture;
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null;
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const pass = (fragmentShader: string, uniforms: Record<string, { value: any }>) => new THREE.ShaderMaterial({ vertexShader: G.quadVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false });
  const draw = (r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => { quad.material = m; r.setRenderTarget(to); r.render(quad, quadCam); };
  const airMat = pass(G.equirectFragment, skyUni);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 48, 24), new THREE.ShaderMaterial({
    uniforms: skyUni, vertexShader: G.skyVertex, fragmentShader: G.skyFragment, side: THREE.BackSide, depthWrite: false, fog: false,
  }));
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);

  /* Every material: the air between it and the eye, and the old consoles' wobble. */
  const snapUni = { value: new THREE.Vector2(0, 0) };
  const retroTex = new Set<THREE.Texture>();
  const patched = new Set<THREE.Material>();
  type Shader = THREE.WebGLProgramParametersWithUniforms;
  // The buildings' surfaces get dirt, moss and streaks (G.weatherFragment).
  const WEATHERED = new Set(['Panel', 'Plaster', 'Concrete', 'Brick', 'TowerConcrete']);
  const weatherUni = { tWNoise: { value: null as THREE.Texture | null } };
  const patch = (m: THREE.Material, key = '', extra?: (sh: Shader) => void) => {
    if (patched.has(m)) return m;
    patched.add(m);
    for (const k of ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
      const tx = (m as any)[k] as THREE.Texture | undefined;
      if (tx) { retroTex.add(tx); tx.anisotropy = aniso; }
    }
    const weather = WEATHERED.has((m.name || '').split('.')[0]);
    m.onBeforeCompile = (sh) => {
      extra?.(sh);
      if (weather) {
        Object.assign(sh.uniforms, weatherUni);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${G.weatherParsVertex}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${G.weatherVertex}`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${G.weatherParsFragment}`).replace('#include <map_fragment>', `#include <map_fragment>\n${G.weatherFragment}`);
      }
      sh.uniforms.uSnap = snapUni;
      sh.uniforms.uAir = skyUni.uAir;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uSnap;')
        .replace('#include <fog_pars_vertex>', `#include <fog_pars_vertex>\n${G.airParsVertex}`)
        .replace('#include <fog_vertex>', `#include <fog_vertex>\n${G.airVertex}`)
        .replace('#include <project_vertex>', `#include <project_vertex>
        // Only in front of the camera: a vertex behind it divides by a depth
        // near zero, lands anywhere, and folds its triangle across the screen.
        if (uSnap.x > 0.0 && gl_Position.w > 1.0) gl_Position.xy = floor(gl_Position.xy / gl_Position.w * uSnap + 0.5) / uSnap * gl_Position.w;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>\n${G.airParsFragment}`)
        .replace('#include <fog_fragment>', G.airFragment);
    };
    m.customProgramCacheKey = () => `trassa|${key}|${weather ? 'w' : ''}`;
    m.needsUpdate = true;
    return m;
  };

  /* The models. */
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  root.traverse((o: any) => { if (o.isMesh) mats.set(o.material.name, o.material); });
  extra?.traverse((o: any) => { if (o.isMesh && !mats.has(o.material.name)) mats.set(o.material.name, o.material); });
  const part = (name: string) => {
    const o = root.getObjectByName(name) ?? extra?.getObjectByName(name) ?? extra?.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name));
    if (!o) throw new Error(`trassa: ${name} is missing from the GLB`);
    return o;
  };
  const tex = (name: string, k: 'map' | 'normalMap' | 'roughnessMap', fallback?: string) => {
    const t = (mats.get(name)?.[k] ?? mats.get(fallback!)![k])!;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    retroTex.add(t);
    return t;
  };
  /** The extra ground textures as one array (one texture unit): leaf, mud, rock, moss, then their normals. */
  function extraArray() {
    const N = 1024;
    const layers: [string, 'map' | 'normalMap', string, 'map' | 'normalMap'][] = [
      ['forest_leaves_02', 'map', 'Tex_Dirt', 'map'], ['brown_mud_leaves_01', 'map', 'Tex_Dirt', 'map'], ['rocky_terrain_02', 'map', 'Tex_Gravel', 'map'], ['mossy_rock', 'map', 'Tex_Grass', 'map'],
      ['forest_leaves_02', 'normalMap', 'Tex_Dirt', 'normalMap'], ['brown_mud_leaves_01', 'normalMap', 'Tex_Dirt', 'normalMap'], ['rocky_terrain_02', 'normalMap', 'Tex_Gravel', 'normalMap'],
      ['Tex_Grass', 'map', 'Tex_Grass', 'map'], ['Tex_Gravel', 'normalMap', 'Tex_Gravel', 'normalMap'], ['Tex_Dirt', 'normalMap', 'Tex_Dirt', 'normalMap'],
    ];
    const data = new Uint8Array(N * N * 4 * layers.length);
    const cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    layers.forEach(([id, k, fb, fk], i) => {
      const img = (mats.get(id)?.[k] ?? mats.get(fb)?.[fk])?.image as CanvasImageSource | undefined;
      if (img) g.drawImage(img, 0, 0, N, N);
      else { g.fillStyle = k === 'map' ? '#6a5a48' : '#8080ff'; g.fillRect(0, 0, N, N); }
      data.set(g.getImageData(0, 0, N, N).data, i * N * N * 4);
    });
    const t = new THREE.DataArrayTexture(data, N, N, layers.length);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.anisotropy = aniso;
    t.needsUpdate = true;
    return t;
  }
  const fir = mats.get('Fir')!;
  fir.transparent = false; fir.depthWrite = true; fir.alphaTest = 0.35; fir.alphaToCoverage = true; fir.side = THREE.DoubleSide;
  for (const n of ['Glass', 'WindowGlass']) { const m = mats.get(n); if (m) m.envMapIntensity = 1.3; }
  const litWin = mats.get('WindowLit')!, lampGlass = mats.get('LampGlass')!;
  const landUni = { uBend: { value: new THREE.Vector3(0, 0, BEND_MAX) }, uD: { value: 0 } };

  /* The land: one sheet, its shader painting road, gravel and field by how far across. */
  const mirrorRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const gUni = {
    ...landUni,
    tRoad: { value: tex('Tex_Road', 'map') }, tRoadN: { value: tex('Tex_Road', 'normalMap') }, tRoadM: { value: tex('Tex_Road', 'roughnessMap') },
    tGravel: { value: tex('Tex_Gravel', 'map') },
    tDirt: { value: tex('Tex_Dirt', 'map') },
    tExtra: { value: extraArray() },
    tNoise: { value: noise }, tMirror: { value: mirrorRT.texture }, uMirrorM: { value: new THREE.Matrix4() }, uMirrorOn: { value: 0 },
    uLine: { value: new THREE.Color(0, 0, 0) }, uWet: { value: 0 }, uDrops: { value: 0 }, uClock: { value: 0 }, uCar: { value: new THREE.Vector3() }, uWheels: { value: new THREE.Vector3() },
    uLampCol: { value: new THREE.Color() }, uLamps: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) },
  };
  weatherUni.tWNoise.value = noise;
  const landMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0, roughness: 1 });
  patch(landMat, 'land', (sh) => {
    Object.assign(sh.uniforms, gUni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${G.landParsVertex}`)
      .replace('#include <beginnormal_vertex>', G.landNormal)
      .replace('#include <begin_vertex>', G.landBegin);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${G.landParsFragment}`)
      .replace('#include <map_fragment>', G.landColour)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', G.landNormalMap)
      .replace('#include <emissivemap_fragment>', G.landEmissive)
      .replace('#include <aomap_fragment>', G.landShade)
      .replace('#include <opaque_fragment>', `${G.landMirror}\n#include <opaque_fragment>`);
  });
  const CELL = 6; // metres between its rows; the sheet slides back a row at a time, so they stay put in the land
  const landGeo = (() => {
    const xs: number[] = [];
    for (let i = -60; i <= 60; i++) { const t = Math.abs(i) / 60; xs.push(Math.sign(i) * (t * 40 + Math.pow(t, 3.6) * 1080)); }
    const zs: number[] = [];
    for (let z = BEHIND + CELL; z > -720; z -= CELL) zs.push(z);
    for (let z = -720; z > -2400; z -= 60) zs.push(z);
    const pos = new Float32Array(xs.length * zs.length * 3), idx: number[] = [];
    zs.forEach((z, j) => xs.forEach((x, i) => {
      pos.set([x, 0, z], (j * xs.length + i) * 3);
      if (i && j) { const a = j * xs.length + i, b = a - 1, c = a - xs.length, d = c - 1; idx.push(d, c, a, d, a, b); }
    }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    // Wound to face up; the shader works out the real normals.
    g.setIndex(idx);
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    return g;
  })();
  const land = new THREE.Mesh(landGeo, landMat);
  land.frustumCulled = false; land.receiveShadow = true; land.layers.set(1);
  scene.add(land);

  /** Copies of a model down the road, drawn together; placed afresh each frame, on the bend. */
  const kits: { items: Item[]; far: number; meshes: { m: THREE.InstancedMesh; local: THREE.Matrix4 }[] }[] = [];
  const kit = (name: string, items: (Partial<Item> & { d: number; x: number })[], o: { far?: number; shadow?: boolean; mirror?: boolean } = {}) => {
    const src = part(name);
    const meshes: { m: THREE.InstancedMesh; local: THREE.Matrix4 }[] = [];
    src.traverse((c: any) => {
      if (!c.isMesh) return;
      const m = new THREE.InstancedMesh(c.geometry, patch(c.material), items.length);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false; m.castShadow = o.shadow ?? true; m.receiveShadow = true;
      if (o.mirror === false) m.layers.set(1);
      scene.add(m);
      // The whole transform: the models stand at the origin, and compression puts the scale of its numbers there.
      meshes.push({ m, local: c.matrixWorld.clone() });
    });
    const k = { items: items.map((i) => ({ ry: 0, s: 1, rx: 0, rz: 0, dy: 0, ...i })), far: o.far ?? FAR, meshes };
    kits.push(k);
    return k;
  };
  const R = (i: number, a = 0, b = 1) => a + hash(i) * (b - a);
  const side = (i: number) => (hash(i) > 0.5 ? 1 : -1);
  /** Turned to face the road from either side of it. */
  const facing = (x: number, i: number, wander = 0.16) => (x > 0 ? -Math.PI / 2 : Math.PI / 2) + (hash(i) - 0.5) * 2 * wander;
  const house = (d: number, x: number, i: number, wander?: number) => ({ d, x, ry: facing(x, i, wander), dy: -0.25 });

  // The loop: a dead town, open fields, the works, a checkpoint, the ruins.
  kit('Block_A', [house(120, 31, 1), house(178, -36, 2), house(262, 52, 3), house(742, -34, 4), { d: 330, x: -58, ry: 0.35, dy: -0.25 }]);
  kit('Block_B', [house(150, 64, 5), house(228, -31, 6), house(300, 34, 7), house(850, 62, 8), { d: 96, x: -72, ry: 0.2, dy: -0.25 }]);
  kit('Block_Ruin', [house(205, 30, 9, 0.3), house(792, 29, 10, 0.3), house(868, -30, 11, 0.4)]);
  kit('Works', [{ d: 560, x: 36, ry: -Math.PI / 2, dy: -0.4 }, { d: 640, x: -48, ry: Math.PI / 2 + 0.2, dy: -0.4 }]);
  kit('WaterTower', [{ d: 500, x: -24, ry: 1 }, { d: 348, x: 46, ry: 2 }, { d: 700, x: 58, ry: 0 }]);
  kit('BusStop', [{ d: 282, x: 8.6, ry: -Math.PI / 2, dy: 0.32 }, { d: 726, x: -9.4, ry: Math.PI / 2, dy: 0.32 }]);
  kit('Rubble', [16, 190, 214, 540, 604, 776, 806, 842, 884, 896].map((d, i) => ({ d, x: side(i * 3.1) * R(i * 7.3, 9.5, 17), ry: R(i, 0, 6), s: R(i * 1.9, 0.7, 1.35), dy: -0.1 })));
  kit('Wreck', [{ d: 66, x: 6.6, ry: 0.5, rz: -0.06 }, { d: 390, x: -8.6, ry: 2.2, rz: 0.12, rx: 0.05, dy: 0.05 }, { d: 676, x: 5.7, ry: -0.25 }, { d: 683, x: -6.4, ry: 1.3 }, { d: 822, x: -10, ry: 1.1, rz: Math.PI, dy: 1.28 }, { d: 470, x: 12, ry: 3.6, rz: 0.08 }], { far: 320 });
  // A checkpoint, long abandoned: barriers staggered in from the shoulders.
  const wall: (Partial<Item> & { d: number; x: number })[] = [];
  for (let i = 0; i < 9; i++) wall.push({ d: 660 + i * 1.72, x: -4.75 - Math.max(0, 3 - i) * 0.5, ry: Math.PI / 2 + (hash(i * 4.3) - 0.5) * 0.14 });
  for (let i = 0; i < 7; i++) wall.push({ d: 684 + i * 1.72, x: 4.8 + Math.max(0, i - 4) * 0.5, ry: Math.PI / 2 + (hash(i * 5.7) - 0.5) * 0.14 });
  for (let i = 0; i < 8; i++) wall.push({ d: 24 + i * 1.75, x: 5.1, ry: Math.PI / 2 + (hash(i * 2.3) - 0.5) * 0.1 });
  kit('Barrier_A', wall.filter((_, i) => i % 3 !== 1), { far: 300 });
  kit('Barrier_B', [...wall.filter((_, i) => i % 3 === 1), ...[80, 244, 420, 586, 770].map((d, i) => ({ d, x: side(i * 2.7) * R(i * 5.1, 5.2, 8), ry: R(i * 9, 0, 3), rx: i === 2 ? 1.2 : 0, dy: i === 2 ? 0.3 : 0 }))], { far: 300 });
  const drums = [68, 69, 205, 398, 553, 554, 554.8, 668, 673, 700, 826].map((d, i) => ({ d, x: (d < 100 || (d > 540 && d < 560) ? 1 : side(i * 4.1)) * R(i * 6.7, 5.4, 7.4), ry: R(i, 0, 6), rx: hash(i * 8.8) > 0.6 ? Math.PI / 2 : 0, dy: hash(i * 8.8) > 0.6 ? 0.29 : 0 }));
  kit('Barrel_A', drums.filter((_, i) => i % 2), { far: 220 });
  kit('Barrel_B', drums.filter((_, i) => !(i % 2)), { far: 220 });
  kit('Tyre', Array.from({ length: 14 }, (_, i) => ({ d: [67, 391, 677, 823][i % 4] + R(i, -5, 5), x: [6.6, -8.6, 5.7, -10][i % 4] + R(i * 3, -2.5, 2.5), ry: R(i * 2, 0, 6), rx: Math.PI / 2, dy: 0.08 })), { far: 160 });
  // Guardrail on the bends of the open stretches.
  const rails: Item[] = [];
  for (const [from, n, s] of [[396, 26, 1], [430, 22, -1], [900 - 60, 14, 1]]) for (let i = 0; i < n; i++) if (hash(i * 3.7 + from) > 0.06) rails.push({ d: from + i * 4, x: s * 4.75, ry: s > 0 ? 0 : Math.PI, s: 1, rx: 0, rz: (hash(i * 1.9 + from) > 0.9 ? 0.2 : 0) * s, dy: -0.05 });
  kit('Guardrail', rails, { far: 380 });
  const clear = (d: number, x: number) => ![[120, 31], [178, -36], [262, 52], [742, -34], [330, -58], [150, 64], [228, -31], [300, 34], [850, 62], [96, -72], [205, 30], [792, 29], [868, -30], [560, 36], [640, -48]].some(([a, b]) => Math.abs(a - d) < 27 && Math.abs(b - x) < 15);
  const strew = (n: number, seed: number, near: number, wide: number, lo: number, hi: number) => {
    const out: (Partial<Item> & { d: number; x: number })[] = [];
    for (let i = 0; out.length < n && i < n * 5; i++) {
      const d = hash(i * 3.17 + seed) * LOOP, x = side(i * 7.7 + seed) * (near + Math.pow(hash(i * 5.3 + seed), 1.6) * wide);
      if (clear(d, x)) out.push({ d, x, ry: hash(i * 9.1 + seed) * TAU, s: mix(lo, hi, hash(i * 2.9 + seed)), dy: -0.04 });
    }
    return out;
  };
  ['A', 'B', 'C'].forEach((k, i) => kit(`Tree_${k}`, strew(16, 11 + i * 40, 10, 46, 0.8, 1.35), { far: 330 }));
  ['A', 'B', 'C'].forEach((k, i) => kit(`Rock_${k}`, strew(9, 200 + i * 31, 7.5, 40, 0.25, 0.8), { far: 260 }));
  kit('Boulder', strew(10, 311, 9, 50, 0.6, 1.8), { far: 320 });
  kit('Log', strew(7, 402, 9, 20, 0.7, 1.2), { far: 200 });
  // The verges, thick with weeds: nettles, ferns, dandelions, scrub, dead branches, mossy stones.
  const verge = (name: string, n: number, seed: number, near: number, wide: number, lo: number, hi: number, far: number, shadow = false) => {
    if (!extra) return;
    try { kit(name, strew(n, seed, near, wide, lo, hi), { far, shadow }); } catch { /* not in the extras */ }
  };
  verge('M:nettle_plant', 64, 611, 4.4, 9, 2.2, 3.4, 150);
  verge('M:weed_plant_02', 64, 633, 4.2, 7, 2.2, 3.4, 130);
  verge('M:fern_02', 44, 657, 6, 16, 1.8, 3.0, 160);
  verge('M:dandelion_01', 34, 681, 4.6, 8, 1.8, 2.8, 120);
  verge('M:shrub_03', 48, 702, 5.5, 18, 2.2, 3.8, 180, true);
  verge('M:dry_branches_medium_01', 18, 733, 5.2, 14, 1.0, 1.8, 140);
  verge('M:rock_moss_set_02', 12, 757, 6.5, 26, 0.5, 1.0, 220, true);
  kit('Stump', strew(8, 433, 9, 24, 0.5, 0.9), { far: 200 });
  ['A', 'B'].forEach((k, i) => kit(`Bush_${k}`, strew(46, 500 + i * 77, 6, 26, 1.1, 2.6), { far: 170 }));

  // Poles down the right, their wires slung from each to the next; pylons marching behind.
  const POLE_S = 1.32;
  const poleKit = kit('Pole', Array.from({ length: LOOP / POLE_GAP }, (_, i) => ({ d: i * POLE_GAP, x: POLE_X, s: POLE_S, ry: (hash(i * 2.2) - 0.5) * 0.1, rz: (hash(i * 3.3) - 0.5) * 0.07, rx: (hash(i * 4.4) - 0.5) * 0.04, dy: -0.3 })));
  const pylonKit = kit('Pylon', Array.from({ length: LOOP / PYLON_GAP }, (_, i) => ({ d: i * PYLON_GAP + 40, x: PYLON_X, s: 1.15 })), { far: 760 });
  const runs = [
    { k: poleKit, gap: POLE_GAP, seg: 10, sag: 0.9, at: [[-0.56, 6.0], [-0.3, 6.0], [0.3, 6.0], [0.56, 6.0], [0.3, 5.05]] },
    { k: pylonKit, gap: PYLON_GAP, seg: 16, sag: 6, at: [[-4.4, 16.9], [4.4, 16.9], [-5.8, 20.9], [5.8, 20.9], [-4, 24.9], [4, 24.9]] },
  ];
  const wireN = runs.reduce((n, r) => n + r.k.items.length * r.at.length * r.seg * 2, 0);
  const wirePos = new Float32Array(wireN * 3);
  const wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.BufferAttribute(wirePos, 3).setUsage(THREE.DynamicDrawUsage));
  const wires = new THREE.LineSegments(wireGeo, patch(new THREE.LineBasicMaterial({ color: 0x07080a })));
  wires.frustumCulled = false;
  scene.add(wires);

  // Sodium lamps down the left.
  const lampItems = Array.from({ length: Math.floor(LOOP / LAMP_GAP) }, (_, i) => ({ d: i * LAMP_GAP + 17, x: LAMP_X, rz: (hash(i * 6.1) - 0.5) * 0.05, dy: -0.05 }));
  const lampKit = kit('Lamp', lampItems);
  const lampOut = 2.1; // from the post to the middle of the glass
  const lamps = lampItems.map((L, i) => {
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    head.scale.setScalar(4.2);
    scene.add(head);
    return { d: L.d, head, seed: hash(i * 7.7), level: 0, z: 0, pos: new THREE.Vector3() };
  });
  const realLamps = Array.from({ length: REAL_LAMPS }, () => { const l = new THREE.PointLight(0xffffff, 0, 34, 1.6); scene.add(l); return l; });
  const beamUni = { uColor: { value: new THREE.Color() }, uClock: { value: 0 }, uGroundY: { value: -10 }, tNoise: { value: noise }, uLength: { value: 8.4 } };
  const beamMaterial = (uniforms: typeof beamUni) => new THREE.ShaderMaterial({ uniforms, vertexShader: G.beamVertex, fragmentShader: G.beamFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const coneGeo = new THREE.CylinderGeometry(0.25, 4.4, 8.4, 28, 1, true).translate(0, -4.2, 0);
  const lampOn = new THREE.InstancedBufferAttribute(new Float32Array(lamps.length), 1);
  coneGeo.setAttribute('aOn', lampOn);
  const cones = new THREE.InstancedMesh(coneGeo, beamMaterial(beamUni), lamps.length);
  cones.frustumCulled = false; cones.layers.set(1);
  scene.add(cones);

  // Signs: radiation, kilometre posts, the zone, a speed limit.
  const signs: { g: THREE.Group; d: number; x: number }[] = [];
  const signPostMat = patch(new THREE.MeshStandardMaterial({ color: 0x6c6e6c, roughness: 0.55, metalness: 0.6 }));
  for (let i = 0; i < 6; i++) {
    const kind = [1, 0, 3, 1, 2, 0][i];
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 3.1, 10), signPostMat);
    post.position.y = 1.45;
    g.add(post);
    for (const back of [false, true]) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), patch(new THREE.MeshStandardMaterial({ map: signTexture(kind, back), alphaTest: 0.5, roughness: 0.42, metalness: back ? 0.5 : 0.1 })));
      face.position.set(0, 2.55, back ? 0.038 : 0.042);
      if (back) face.rotation.y = Math.PI;
      g.add(face);
    }
    g.traverse((o) => { o.castShadow = true; });
    g.rotation.z = (hash(i * 9.1) - 0.5) * 0.14;
    scene.add(g);
    signs.push({ g, d: 60 + i * 150, x: (i % 2 === 0 ? 1 : -1) * (ROAD_W / 2 + 1.75) });
  }

  // Grass and spruce: thousands, so the vertex shader places them.
  const gust = { value: new THREE.Vector2() };
  const scattered = (name: string, n: number, period: number, behind: number, stop: number, sway: boolean, place: (i: number) => number[]) => {
    const src = part(name);
    let mesh!: THREE.Mesh;
    src.traverse((o: any) => { if (o.isMesh) mesh = o; });
    const g = new THREE.InstancedBufferGeometry();
    const geo = mesh.geometry;
    // Unpack the positions: the scatter needs them in metres.
    const p0 = mesh.geometry.getAttribute('position');
    const p = new Float32Array(p0.count * 3), v3 = new THREE.Vector3();
    for (let i = 0; i < p0.count; i++) { v3.fromBufferAttribute(p0, i).applyMatrix4(mesh.matrixWorld); p.set([v3.x, v3.y, v3.z], i * 3); }
    for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.getAttribute(k));
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setIndex(mesh.geometry.index);
    const at = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) at.set(place(i), i * 4);
    g.setAttribute('aPlace', new THREE.InstancedBufferAttribute(at, 4));
    g.instanceCount = n;
    const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
    if (sway) mat.color.setRGB(0.42, 0.36, 0.22); // last year's grass, not straw
    const uScatter = { value: new THREE.Vector3(period, behind, stop) };
    patch(mat, sway ? 'grass' : 'fir', (sh) => {
      Object.assign(sh.uniforms, landUni, { uScatter, uGust: gust });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${G.scatterPars}`)
        .replace('#include <beginnormal_vertex>', sway ? 'vec3 objectNormal = normalize(vec3(sin(aPlace.z) * 0.35, 1.0, cos(aPlace.z) * 0.35));'
          : '#include <beginnormal_vertex>\n{ float c = cos(aPlace.z), s = sin(aPlace.z); objectNormal = vec3(c * objectNormal.x + s * objectNormal.z, objectNormal.y, -s * objectNormal.x + c * objectNormal.z); }')
        .replace('#include <begin_vertex>', `vec3 transformed = scatter(position, ${sway});`);
      // Both faces of a blade or a card are lit as the front is.
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    });
    const m = new THREE.Mesh(g, mat);
    m.frustumCulled = false; m.receiveShadow = sway;
    if (sway) m.layers.set(1);
    scene.add(m);
    return m;
  };
  ['Tuft_A', 'Tuft_B'].forEach((name, k) => scattered(name, TUFTS / 2, 150, 22, 124, true, (i) => {
    const q = hash(i * 1.31 + k * 57), s = hash(i * 7.77 + k * 13) * 150;
    // In drifts, thickest just off the gravel.
    const x = side(i * 3.9 + k) * (4.6 + Math.pow(q, 2.1) * 30);
    const drift = 0.5 + 0.5 * Math.sin(s * TAU / 150 * 6 + x * 0.6) * Math.sin(s * TAU / 150 * 11 - x * 0.35);
    return [x, s, hash(i * 9.3) * TAU, (0.45 + 0.9 * drift) * (0.7 + 0.6 * hash(i * 4.1)) * (Math.abs(x) < 5.6 ? 0.55 : 1)];
  }));
  ['A', 'B', 'C'].forEach((k, j) => scattered(`Fir_${k}`, 230, LOOP, BEHIND, 780, false, (i) => {
    // Stands of them out in the fields, and a forest along the skyline.
    let s = 0, x = 0;
    for (let tries = 0; tries < 12; tries++) {
      s = hash(i * 3.3 + j * 71 + tries * 0.77) * LOOP;
      x = side(i * 5.9 + j + tries * 1.3) * (i % 3 ? 95 + hash(i * 8.1 + j) * 240 : 26 + Math.pow(hash(i * 8.1 + j), 1.3) * 80);
      const stand = Math.sin((s / LOOP) * TAU * 4 + (x > 0 ? 1 : 3.4)) + 0.6 * Math.sin((s / LOOP) * TAU * 9);
      if (stand > 0.1 && clear(s, x) && Math.abs(x - PYLON_X) > 12) break;
    }
    return [x, s, hash(i * 2.7 + j) * TAU, 0.8 + hash(i * 6.7 + j) * 0.95];
  }));

  /* The horizon: cooling towers steaming, a radio mast, searchlights. They never come any nearer. */
  const farMats: THREE.Material[] = [];
  const farThing = (name: string, x: number, z: number, s: number, haze: number) => {
    const o = part(name).clone(true);
    const g = new THREE.Group();
    o.traverse((c: any) => {
      if (!c.isMesh) return;
      c.material = c.material.clone();
      patch(c.material, `far${haze}`, (sh) => { sh.fragmentShader = `#define FAR_THING ${haze.toFixed(2)}\n${sh.fragmentShader}`; });
      farMats.push(c.material);
    });
    g.add(o);
    g.position.set(x, -4, z); g.scale.setScalar(s);
    scene.add(g);
    return g;
  };
  const TOWERS = [[-560, -1180], [-400, -1330], [-690, -1400]];
  TOWERS.forEach(([x, z], i) => farThing('CoolingTower', x, z, 1.7, 0.5 + i * 0.08));
  const mast = farThing('Mast', 470, -1050, 1, 0.55);
  const steam: THREE.Sprite[] = [];
  for (let i = 0; i < 42; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false, fog: false, rotation: hash(i) * TAU }));
    s.renderOrder = 1;
    scene.add(s); steam.push(s);
  }
  const beacons: THREE.Sprite[] = [];
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff0000, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    b.position.y = [80, 160, 232, 262][i];
    b.scale.setScalar(52);
    mast.add(b); beacons.push(b);
  }
  const searchUni = { uColor: { value: new THREE.Color() }, uClock: beamUni.uClock, uGroundY: { value: -1000 }, tNoise: { value: noise }, uLength: { value: 1100 } };
  const searchGeo = new THREE.CylinderGeometry(3, 34, 1100, 28, 1, true).translate(0, -550, 0).rotateX(Math.PI);
  // Its own shader measures along -y; turned over, the beam runs up from the lamp.
  const searchMat = beamMaterial(searchUni);
  searchMat.vertexShader = searchMat.vertexShader.replace('vT = -position.y', 'vT = position.y');
  const searches = [-300, 160, 640].map((x) => { const m = new THREE.Mesh(searchGeo, searchMat); m.position.set(x, 0, -1300); m.frustumCulled = false; scene.add(m); return m; });

  /* The car, nose to -z, at the origin: the body rocks on wheels that turn. */
  const car = new THREE.Group(), chassis = new THREE.Group();
  car.add(chassis);
  const carSrc = part('Car');
  const wheels: { spin: THREE.Group; steer: THREE.Group; front: boolean }[] = [];
  for (const o of [...carSrc.children]) {
    o.updateWorldMatrix(true, false);
    const world = o.matrixWorld.clone();
    o.removeFromParent();
    world.decompose(o.position, o.quaternion, o.scale);
    if (o.name.startsWith('CarWheel')) {
      const c = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());
      const steer = new THREE.Group(), spin = new THREE.Group();
      steer.position.copy(c); steer.add(spin);
      o.position.sub(c); spin.add(o); car.add(steer);
      wheels.push({ spin, steer, front: c.z < 0 });
    } else chassis.add(o);
  }
  const headLens: THREE.MeshStandardMaterial[] = [], tailLens: THREE.MeshStandardMaterial[] = [];
  car.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshPhysicalMaterial;
    o.castShadow = !m.transparent; o.receiveShadow = true;
    if (m.name === 'CarPaint') { m.clearcoatRoughness = 0.05; m.envMapIntensity = 1.15; }
    if (m.name === 'CarGlass') { m.envMapIntensity = 1.6; m.side = THREE.FrontSide; }
    if (m.name === 'HeadLens') headLens.push(m);
    if (m.name === 'TailLens') { tailLens.push(m); m.transparent = false; }
    patch(m);
  });
  scene.add(car);
  const axles = wheels.map((w) => w.steer.position.z);
  gUni.uWheels.value.set(Math.abs(wheels[0].steer.position.x), Math.min(...axles), Math.max(...axles));
  const carBox = new THREE.Box3().setFromObject(car);
  const carLen = carBox.getSize(new THREE.Vector3()).z;
  car.position.x = ROAD_W * 0.23; // keeping right, as it drives toward -z
  const front = carBox.min.z + 0.12, back = carBox.max.z - 0.1;

  // Its lights: one spot throws both headlamps' pattern, with shadows;
  // glows for the lenses; beams in the rain and the haze.
  const cookie = headlampTexture();
  const head = new THREE.SpotLight(0xffffff, 0, 130, 0.62, 0.3, 0.95);
  head.map = cookie; head.castShadow = true;
  head.shadow.mapSize.set(1024, 1024); head.shadow.camera.near = 0.5; head.shadow.camera.far = 90; head.shadow.bias = -0.0008; head.shadow.normalBias = 0.05;
  head.position.set(car.position.x, 0.78, front - 0.25);
  scene.add(head, head.target);
  const lenses: THREE.Sprite[] = [], tails: THREE.Sprite[] = [];
  const glow = (x: number, y: number, z: number, into: THREE.Sprite[]) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    s.position.set(x, y, z); chassis.add(s); into.push(s);
  };
  const headUni = { uColor: { value: new THREE.Color() }, uClock: beamUni.uClock, uGroundY: { value: 0.02 }, tNoise: { value: noise }, uLength: { value: 20 } };
  const beamGeo = new THREE.CylinderGeometry(0.1, 2.9, 20, 28, 1, true).translate(0, -10, 0);
  const beamMat = beamMaterial(headUni);
  const beams: THREE.Mesh[] = [];
  for (const sx of [-0.55, 0.55]) {
    glow(sx, 0.7, front - 0.14, lenses);
    glow(sx * 0.93, 0.68, back + 0.12, tails);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(sx, 0.7, front - 0.1);
    beam.rotation.x = Math.PI / 2 - 0.035; beam.layers.set(1); beam.frustumCulled = false;
    chassis.add(beam); beams.push(beam);
  }
  const tailLight = new THREE.PointLight(0xff0000, 0, 9, 1.8);
  tailLight.position.set(car.position.x, 0.75, back + 0.7);
  scene.add(tailLight);
  // Spray off the back wheels in the wet.
  const spray = Array.from({ length: 26 }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false, fog: false, rotation: hash(i * 3) * TAU }));
    s.layers.set(1); scene.add(s); return s;
  });

  /* Sun or moon, with the shadows; and the lightning. */
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const SH = 58;
  Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 420 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05; sun.shadow.radius = 1.6;
  sun.target.position.set(0, 0, -30);
  const bang = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
  scene.add(sun, sun.target, bang);
  const bolts = makeBeams(30, 1.2, 7); // as many as a bolt has pieces: spares would light up at the origin
  scene.add(bolts.group);
  const boltPts = Array.from({ length: 31 }, () => new THREE.Vector3());

  // Rain.
  const rPos = new Float32Array(RAIN * 2 * 3);
  const rEnd = new Float32Array(RAIN * 2);
  for (let i = 0; i < RAIN; i++) {
    const x = (Math.random() - 0.5) * 40, y = Math.random() * 20, z = (Math.random() - 0.5) * 40;
    for (let k = 0; k < 2; k++) { rPos.set([x, y, z], (i * 2 + k) * 3); rEnd[i * 2 + k] = k; }
  }
  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
  rGeo.setAttribute('aEnd', new THREE.BufferAttribute(rEnd, 1));
  const rainUni = {
    uCenter: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(40, 20, 40) },
    uVel: { value: new THREE.Vector3(0, -14, 0) }, uFall: { value: new THREE.Vector3() }, uLen: { value: 0.6 }, uColor: { value: new THREE.Color() }, uAmount: { value: 0 },
  };
  const rain = new THREE.LineSegments(rGeo, new THREE.ShaderMaterial({
    uniforms: rainUni, vertexShader: rainVertex, fragmentShader: rainFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  rain.frustumCulled = false; rain.layers.set(1);
  scene.add(rain);
  // Wind: dust and ash streaming across, the same way.
  const dPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) dPos.set([(Math.random() - 0.5) * 80, Math.random() * 12, (Math.random() - 0.5) * 80], i * 3);
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  const dustMat = new THREE.PointsMaterial({ map: glowTex, size: 0.14, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0.5, fog: false });
  const dust = new THREE.Points(dGeo, dustMat);
  dust.frustumCulled = false; dust.layers.set(1);
  scene.add(dust);

  let retroBlocky = false;
  scene.fog = new THREE.FogExp2(0x000000, 0.004);

  /* The frame: drawn with four samples a pixel, then the light in the lens, then the bloom. */
  const frameRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: 4 });
  const raysRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, depthBuffer: false });
  const lensUni = { tScene: { value: frameRT.texture }, tRays: { value: raysRT.texture }, uSunPos: { value: new THREE.Vector3() }, uAspect: { value: 16 / 9 }, uFlare: { value: new THREE.Color() }, uStreak: { value: 1 } };
  const raysMat = pass(G.raysFragment, lensUni), lensMat = pass(G.lensFragment, lensUni);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.6, 0.9);
  const mirrorCam = new THREE.PerspectiveCamera();
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

  const skyNow: Sky = { top: new THREE.Color(), horizon: new THREE.Color(), sunCol: new THREE.Color(), az: 0, el: 0, key: 0, expo: 0, grade: 0, sat: 0, lamps: 0, stars: 0, ground: new THREE.Color(), moon: 0 };
  const cH = new THREE.Color(), cT = new THREE.Color(), cR = new THREE.Color(), cL = new THREE.Color(), cY = new THREE.Color();
  const cN = new THREE.Color(), cS = new THREE.Color(), cB = new THREE.Color(), cU = new THREE.Color(), cZ = new THREE.Color();
  const v = new THREE.Vector3(), look = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), sunDir = new THREE.Vector3();
  const m4 = new THREE.Matrix4(), mm = new THREE.Matrix4(), q = new THREE.Quaternion(), eu = new THREE.Euler(), sc = new THREE.Vector3();
  let D = 0, lastT = -1, lastWall = -1, pulse = 0, lastBeat = -1;
  let flash = 0, strikeAt = -10, strikeX = 0, strikeZ = 0, todCycle = 0, wet = -1, rainFall = 0, gustPhase = 0;
  let airKey = '';
  const headGate = makeGate(0.85, 0.08), thunderGate = makeGate(0.75, 0.05), searchGate = makeGate(0.65, 1.5);
  let thunderRises = 0, highBeam = 0, headRises = 0;
  // The road's shape ahead: x and y offsets growing with the square of the
  // distance (out to BEND_MAX, then straight on), and its heading there.
  let kx = 0, ky = 0;
  const bs = (z: number) => Math.min(BEND_MAX, Math.max(0, -z));
  const bendX = (z: number) => kx * bs(z) * bs(z);
  const bendY = (z: number) => ky * bs(z) * bs(z);
  const heading = (z: number) => Math.atan(2 * kx * bs(z));
  const ground = (x: number, z: number) => trassaTerrain(x, D - z) + bendY(z);
  const wrapZ = (d: number) => {
    const s = (((d - D) % LOOP) + LOOP) % LOOP;
    return BEHIND - s;
  };
  /** Where an item of a kit stands now. */
  const stand = (it: Item, z: number, out: THREE.Matrix4) => {
    // Turn by the road's heading, then the item's own turn, lean and size.
    eu.set(it.rx, it.ry - heading(z), it.rz, 'YXZ');
    return out.compose(v.set(it.x + bendX(z), ground(it.x, z) + it.dy, z), q.setFromEuler(eu), sc.setScalar(it.s));
  };

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const dt = lastT < 0 ? 0 : Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      const now = performance.now() / 1000;
      const wdt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      const beatF = u.iBeat.value as number;
      const bi = Math.floor(beatF);
      if (bi !== lastBeat) { lastBeat = bi; pulse = 1; }
      pulse *= Math.exp(-wdt * 6);

      // Time of day.
      const mode = option(u, 'time', TIMES.length);
      let tod: number;
      if (mode === 3) {
        // Round the clock in two minutes: day, dusk, night, dusk again.
        todCycle += wdt / 120;
        const c = todCycle % 1;
        tod = c < 0.5 ? c * 4 : (1 - c) * 4;
        tod = Math.min(2, tod);
      } else tod = mode;
      const { i: si, f: sf } = skyAt(tod, skyNow);
      linColour(u.haze_color.value, cH);
      linColour(u.sun_color.value, cU);
      const night = Math.min(1, Math.max(0, tod - 1));
      const dusk = 1 - Math.abs(tod - 1);
      const dark = Math.max(night, dusk * 0.6);

      // Speed: the car's pace, pushed by the music; the scene's clock slows
      // with the quiet, and so does the car.
      const sp = 8 + react(u, 'speed') * 30;
      D += sp * dt;
      landUni.uD.value = D % LAND;
      land.position.z = D % CELL;
      // Bends and hills, drifting as the car drives: how winding is the
      // Turns element; hills come with it, gentler.
      const turns = react(u, 'turns');
      kx = (0.0003 + 0.0024 * Math.min(1.5, turns)) * wob(D / 420 + 3.7);
      ky = 0.00022 * Math.min(1.5, turns) * wob(D / 260 + 41.3);
      landUni.uBend.value.set(kx, ky, BEND_MAX);
      const onHood = option(u, 'view', VIEWS.length) === 2;

      for (const k of kits) {
        let n = 0;
        for (const it of k.items) {
          const z = wrapZ(it.d);
          if (z < -k.far || z > 60) continue; // past the haze, or gone by
          stand(it, z, m4);
          for (const p of k.meshes) p.m.setMatrixAt(n, mm.multiplyMatrices(m4, p.local));
          n++;
        }
        for (const p of k.meshes) { p.m.count = n; p.m.visible = n > 0; p.m.instanceMatrix.needsUpdate = true; }
      }
      for (const s of signs) {
        const z = wrapZ(s.d);
        s.g.position.set(s.x + bendX(z), ground(s.x, z), z);
        s.g.rotation.y = -heading(z);
        s.g.visible = z > -300 && z < 30;
      }
      // The wires, from each post to the one beyond it.
      let w = 0;
      for (const r of runs) {
        const last = r.k.items.length * r.gap;
        for (const it of r.k.items) {
          const z0 = wrapZ(it.d), z1 = z0 - r.gap;
          const out = z0 < -r.k.far || z1 < BEHIND - last;
          stand(it, z0, m4);
          const next = r.k.items[(r.k.items.indexOf(it) + 1) % r.k.items.length];
          stand(next, z1, mm);
          for (const [x, y] of r.at) {
            a.set(x, y, 0).applyMatrix4(m4); b.set(x, y, 0).applyMatrix4(mm);
            for (let i = 0; i < r.seg; i++) {
              for (const j of [i, i + 1]) {
                const f = j / r.seg;
                if (out) { wirePos[w++] = 0; wirePos[w++] = -99; wirePos[w++] = 0; continue; }
                wirePos[w++] = mix(a.x, b.x, f); wirePos[w++] = mix(a.y, b.y, f) - 4 * f * (1 - f) * r.sag; wirePos[w++] = mix(a.z, b.z, f);
              }
            }
          }
        }
      }
      wireGeo.getAttribute('position').needsUpdate = true;

      /* The sky, the sun, and the light and air that come of them. */
      sunDir.set(Math.sin(skyNow.az) * Math.cos(skyNow.el), Math.sin(skyNow.el), -Math.cos(skyNow.az) * Math.cos(skyNow.el));
      const sunOn = shown(u, 'sun');
      // The haze tints the air most at dusk and night; by day it is pale.
      const hz = 0.05 + 0.2 * Math.min(1, tod);
      uSkyA.value = skies[si]; uSkyB.value = skies[si + 1];
      skyUni.uMix.value = sf;
      skyUni.uTurn.value.set(SKIES[si].az, SKIES[si + 1].az, SKIES[si].expo, SKIES[si + 1].expo);
      skyUni.uGradeA.value.set(SKIES[si].grade, SKIES[si + 1].grade, SKIES[si].sat, SKIES[si + 1].sat);
      const lum = mix(1, 0.16, night);
      skyUni.uTop.value.copy(skyNow.top).lerp(cH, hz).multiplyScalar(lum);
      skyUni.uHorizon.value.copy(skyNow.horizon).lerp(cU, dusk * 0.12).lerp(cH, hz * 0.8).multiplyScalar(lum);
      skyUni.uSunCol.value.copy(skyNow.sunCol).lerp(cU, dusk * (sunOn ? 0.45 : 0));
      skyUni.uSunDir.value.copy(sunDir);
      skyUni.uDusk.value = Math.max(0, dusk);
      skyUni.uGround.value.copy(skyNow.ground).multiplyScalar(mix(0.8, 0.12, Math.min(1, tod)));
      skyUni.uSynth.value = sunOn ? sstep(0.35, 0.9, dusk) : 0;
      skyUni.uSun.value = sunOn ? Math.min(1.5, react(u, 'sun') + 0.4) : 0;
      skyUni.uMoon.value = skyNow.moon;
      skyUni.uStars.value = skyNow.stars;
      skyUni.uTime.value = t;
      sun.color.copy(skyUni.uSunCol.value);
      // Night on film is lit a little: the shaded sides must still read.
      scene.environmentIntensity = 1 + 0.25 * dusk + 1.5 * night;
      // Shadows lie longer the lower it stands, and it dims as it sets.
      sun.intensity = skyNow.key * (sunOn ? 0.55 + 0.45 * Math.min(1.5, skyUni.uSun.value) : 0.75);
      sun.position.copy(sun.target.position).addScaledVector(v.copy(sunDir).setY(Math.max(sunDir.y, 0.1)).normalize(), 200);
      const fog = scene.fog as THREE.FogExp2;
      fog.density = shown(u, 'haze') ? 0.0012 + react(u, 'haze') * 0.008 : 0.0006;
      fog.color.copy(skyUni.uHorizon.value);

      // Headlights: brighter at night; full beam flashes on the hits.
      const hv = shown(u, 'headlights') ? react(u, 'headlights') : 0;
      headGate.update(hv);
      if (headGate.rises !== headRises) { headRises = headGate.rises; highBeam = 1; }
      highBeam *= Math.exp(-wdt * 5);
      linColour(u.headlights_color.value, cL);
      const hk = Math.min(1.2, hv) * (0.25 + 0.75 * dark) * (1 + highBeam * 0.9);
      const rv = shown(u, 'rain') ? react(u, 'rain') : 0;
      const hazeV = shown(u, 'haze') ? react(u, 'haze') : 0;
      head.color.copy(cL); head.intensity = Math.min(hk, 1.9) * 430; head.angle = 0.62 + highBeam * 0.12;
      for (const l of lenses) {
        l.material.color.copy(cL).multiplyScalar(hk * 1.1);
        l.scale.setScalar(1.1 + highBeam * 1.6);
        l.visible = !onHood; // from the bonnet they would fill the frame
      }
      for (const m of headLens) { m.emissive.copy(cL); m.emissiveIntensity = hk * 9; }
      for (const bm of beams) bm.visible = !onHood;
      headUni.uColor.value.copy(cL).multiplyScalar(Math.min(hk, 1.3) * 0.75 * dark * (0.1 + Math.min(1, rv) * 0.22 + hazeV * 0.28));
      // Tail lights: they glow, and brake on the beat.
      linColour(u.taillights_color.value, cT);
      const tv = shown(u, 'taillights') ? react(u, 'taillights') : 0;
      const lit = tv * (0.35 + 0.65 * dark);
      for (const tl of tails) { tl.material.color.copy(cT).multiplyScalar(lit * (0.55 + pulse * 1.3)); tl.scale.setScalar(1.2 + pulse * 0.8); }
      for (const m of tailLens) { m.emissive.copy(cT); m.emissiveIntensity = lit * (4 + pulse * 13); }
      tailLight.color.copy(cT);
      tailLight.intensity = lit * (2.5 + pulse * 6);
      // The body rides the bumps, and the bass, on its springs; it leans out of
      // the bends and squats as the music pushes it.
      chassis.position.y = Math.sin(t * 13) * 0.007 + Math.sin(t * 7.1) * 0.006 + react(u, 'speed') * 0.004 * Math.sin(t * 31) + pulse * 0.022 * Math.min(1, hv);
      chassis.rotation.z = Math.sin(t * 1.3) * 0.004 + Math.sin(t * 9.3) * 0.0015 - kx * 14;
      chassis.rotation.x = Math.sin(t * 5.7) * 0.0025 + pulse * 0.004;
      car.rotation.y = -heading(-10) * 0.5;
      car.position.y = 0.03;
      for (const wh of wheels) {
        wh.spin.rotation.x = -(D / 0.305) % TAU;
        if (wh.front) wh.steer.rotation.y = -heading(-16) * 1.6;
        wh.steer.position.y = 0.305 + Math.sin(t * 17 + (wh.front ? 0 : 2)) * 0.004;
      }
      head.position.set(car.position.x + bendX(front) , 0.8, front - 0.2);
      head.target.position.set(car.position.x + bendX(front - 26), bendY(front - 26) - 0.35 + highBeam * 1.6, front - 26);
      gUni.uCar.value.set(car.position.x, 0, 0);

      // The road lines glow with the kick.
      linColour(u.roadlines_color.value, cR);
      gUni.uLine.value.copy(cR).multiplyScalar(shown(u, 'roadlines') ? react(u, 'roadlines') * 2.6 * (0.35 + 0.65 * dark) : 0);
      // Wet when it rains; it fills fast and dries slowly, so the hats do not make it flicker.
      const want = Math.min(1, rv * 1.6);
      wet = wet < 0 ? want : wet + (want - wet) * (1 - Math.exp(-wdt * (want > wet ? 0.9 : 0.12)));
      gUni.uWet.value = rv > 0 || wet > 0.01 ? wet : 0;
      gUni.uDrops.value = Math.min(1, rv * 1.2);
      gUni.uClock.value = now % 1000;
      gUni.uMirrorOn.value = sstep(0.02, 0.12, wet);

      // Sodium lamps: on at night, stuttering, some of them dead.
      linColour(u.lamps_color.value, cY);
      const lv = shown(u, 'lamps') ? react(u, 'lamps') : 0;
      const order: { L: (typeof lamps)[number]; near: number }[] = [];
      lamps.forEach((L, i) => {
        const z = wrapZ(L.d);
        const dead = L.seed < 0.2;
        const k = Math.floor(now * (4 + L.seed * 9));
        const on = dead ? (hash(k * 1.3 + L.seed * 50) > 0.85 ? 0.7 : 0) : hash(k * 2.1 + L.seed * 31) > 0.12 - lv * 0.1 ? 1 : 0.15;
        L.level = on * lv * skyNow.lamps * (1 + pulse * 0.3);
        L.z = z;
        stand(lampKit.items[i], z, m4);
        L.pos.set(lampOut, 8.7, 0).applyMatrix4(m4);
        L.head.position.copy(L.pos);
        L.head.visible = z < 30 && z > -FAR && L.level > 0.01;
        L.head.material.color.copy(cY).multiplyScalar(L.level * 1.5 * Math.exp(-Math.pow(Math.max(0, -z) * fog.density * 0.8, 2)));
        L.head.scale.setScalar(4.2 + Math.min(4, Math.max(0, -z) * 0.02));
        cones.setMatrixAt(i, m4.makeTranslation(L.pos.x, L.pos.y - 0.1, L.pos.z));
        lampOn.setX(i, L.level);
        order.push({ L, near: z > 40 ? 1e6 : Math.abs(z + 25) });
      });
      cones.instanceMatrix.needsUpdate = true; lampOn.needsUpdate = true;
      cones.visible = skyNow.lamps * lv > 0.01;
      beamUni.uColor.value.copy(cY).multiplyScalar(0.05 + hazeV * 0.2 + Math.min(1, rv) * 0.1);
      beamUni.uClock.value = now % 1000;
      order.sort((x, y) => x.near - y.near);
      gUni.uLamps.value.forEach((p) => p.set(0, 0, 0, 0));
      order.forEach(({ L, near }, i) => {
        // Each hands over from a painted pool to a real light as it comes close.
        const real = i < REAL_LAMPS ? sstep(150, 100, near) : 0;
        if (i < REAL_LAMPS) { realLamps[i].position.copy(L.pos).setY(L.pos.y - 0.25); realLamps[i].color.copy(cY); realLamps[i].intensity = L.level * 150 * real; }
        gUni.uLamps.value[i].set(L.pos.x, L.pos.z, L.level * (1 - real), 0);
      });
      gUni.uLampCol.value.copy(cY).multiplyScalar(1.5);
      lampGlass.emissive.copy(cY); lampGlass.emissiveIntensity = lv * skyNow.lamps * 9;
      // Somebody is still at home.
      litWin.emissiveIntensity = 0.12 + 1.5 * skyNow.lamps;

      // Rain, blown by the wind and the speed. Its fall is added up, so that a
      // change of wind does not throw every drop across the sky.
      const wv = shown(u, 'wind') ? react(u, 'wind') : 0;
      rainFall += wdt;
      const vel = rainUni.uVel.value.set(-wv * 6, -16, sp * 0.6);
      rainUni.uFall.value.addScaledVector(vel, wdt);
      if (rainFall > 600) { rainFall = 0; for (const k of ['x', 'y', 'z'] as const) rainUni.uFall.value[k] %= rainUni.uBox.value[k]; }
      rainUni.uCenter.value.copy(camera.position);
      rainUni.uLen.value = 0.45 + sp * 0.014;
      rainUni.uColor.value.copy(skyUni.uHorizon.value).multiplyScalar(mix(0.28, 0.8, night)).add(cZ.copy(cL).multiplyScalar(hk * 0.05));
      rainUni.uAmount.value = Math.min(1.5, rv);
      rain.visible = rv > 0.02;
      const spv = Math.min(1, wet * 1.4) * sstep(8, 34, sp);
      spray.forEach((s, i) => {
        const life = (now * 1.7 + i / spray.length * 2 + hash(i) * 0.3) % 1;
        const sx = i % 2 ? 0.68 : -0.68;
        s.position.set(car.position.x + sx * (1 + life * 0.5) + (hash(i * 7) - 0.5) * 0.3, 0.12 + life * 0.55 * (0.5 + hash(i * 3)), back - 0.55 + life * (2 + sp * 0.12));
        s.scale.setScalar(0.35 + life * 1.7);
        s.material.color.copy(skyUni.uHorizon.value).multiplyScalar(0.8).add(cZ.copy(cT).multiplyScalar(lit * (0.06 + pulse * 0.16) * (1 - life)));
        s.material.opacity = spv * 0.22 * (1 - life) * Math.min(1, life * 8);
        s.visible = spv > 0.02 && !onHood;
      });
      gustPhase += wdt * (0.6 + wv);
      gust.value.set(Math.min(1.4, wv), gustPhase);
      // Dust and ash, streaming past on the wind.
      dust.visible = wv > 0.03;
      if (dust.visible) {
        for (let i = 0; i < DUST; i++) {
          dPos[i * 3] -= (wv * 9 + 1) * wdt;
          dPos[i * 3 + 2] += sp * wdt;
          dPos[i * 3 + 1] += Math.sin(now * 2 + i) * 0.01;
          if (dPos[i * 3] < -40) dPos[i * 3] += 80;
          if (dPos[i * 3 + 2] > 40) dPos[i * 3 + 2] -= 80;
        }
        dGeo.getAttribute('position').needsUpdate = true;
      }
      dust.position.set(camera.position.x, 0, camera.position.z);
      dustMat.color.copy(skyUni.uHorizon.value).multiplyScalar(0.7).lerp(cL, night * 0.12);
      dustMat.opacity = Math.min(0.6, wv * 0.5);

      // Steam off the cooling towers, bent by the wind.
      steam.forEach((s, i) => {
        const life = (now * 0.022 + hash(i * 5.7)) % 1;
        const [tx, tz] = TOWERS[i % TOWERS.length];
        s.position.set(tx + life * (60 + wv * 160) + (hash(i * 3.1) - 0.5) * 24, 182 + life * 150, tz + (hash(i) - 0.5) * 20);
        s.scale.setScalar(84 + life * 190);
        s.material.color.copy(skyUni.uHorizon.value).lerp(skyUni.uSunCol.value, 0.12 + dusk * 0.25).multiplyScalar(mix(0.95 + dusk * 0.9, 0.9, night)).add(cZ.copy(skyUni.uFlashCol.value).multiplyScalar(skyUni.uFlash.value * 0.25));
        s.material.opacity = 0.3 * Math.min(1, life * 6) * (1 - life) * (1 - night * 0.35);
      });

      // The mast's beacons blink with the hats.
      linColour(u.beacons_color.value, cB);
      const bv = shown(u, 'beacons') ? react(u, 'beacons') : 0;
      beacons.forEach((bc, i) => {
        const on = Math.sin(now * 3.1 + i * 0.4) > 0 ? 1 : 0.1;
        bc.material.color.copy(cB).multiplyScalar(on * bv * 3.2 * mix(0.6, 1, dark));
      });

      // Searchlights sweep the sky in the full sections.
      const sv = shown(u, 'searchlights') ? react(u, 'searchlights') : 0;
      const sOn = searchGate.update(sv);
      linColour(u.searchlights_color.value, cS);
      searchUni.uColor.value.copy(cS).multiplyScalar(sOn * 0.55 * (0.3 + 0.7 * night + dusk * 0.3));
      searches.forEach((m, i) => {
        m.rotation.set(-0.2 - 0.3 * Math.sin(now * 0.31 + i * 2), 0, 0.5 * Math.sin(now * (0.23 + i * 0.07) + i * 1.7));
        m.visible = sOn > 0.01;
      });

      // Thunder: lightning on the hard hits, not more than one in 6 s.
      const thv = shown(u, 'thunder') ? react(u, 'thunder') : 0;
      thunderGate.update(thv);
      if (thunderGate.rises !== thunderRises) {
        thunderRises = thunderGate.rises;
        if (now - strikeAt > 6) {
          strikeAt = now;
          strikeX = (Math.random() - 0.5) * 1600;
          strikeZ = -700 - Math.random() * 700;
          flash = 1;
        }
      }
      flash *= Math.exp(-wdt * 7);
      const sAge = now - strikeAt;
      linColour(u.thunder_color.value, cN);
      const fl = flash * (hash(Math.floor(now * 24)) > 0.3 ? 1 : 0.3);
      skyUni.uFlash.value = fl * 1.6;
      skyUni.uFlashCol.value.copy(cN);
      bang.color.copy(cN); bang.intensity = fl * 1.6;
      if (sAge < 0.45) {
        a.set(strikeX, 700, strikeZ);
        b.set(strikeX + 80, 0, strikeZ);
        bolt(a, b, strikeAt, now, 0.0001, 0.12, boltPts);
        for (let i = 0; i < 30; i++) bolts.set(i, boltPts[i], boltPts[i + 1], cN, fl * 5);
        bolts.done();
      }
      bolts.group.visible = sAge < 0.45;

      bloom.strength = 0.12 + react(u, 'bloom') * 0.42 + fl * 0.3;

      // Retro: the snap grid matches the image pass's pixel grid.
      const rv3 = shown(u, 'retro') ? Math.min(1, react(u, 'retro')) : 0;
      if (rv3 > 0.01) {
        const rows = (u.iResolution.value.y as number) * (1 - rv3) + 150 * rv3;
        snapUni.value.set((rows * camera.aspect) / 2, rows / 2);
      } else snapUni.value.set(0, 0);
      const blocky = rv3 > 0.3;
      if (blocky !== retroBlocky) {
        retroBlocky = blocky;
        for (const tx of retroTex) {
          tx.magFilter = blocky ? THREE.NearestFilter : THREE.LinearFilter;
          tx.minFilter = blocky ? THREE.NearestMipmapNearestFilter : THREE.LinearMipmapLinearFilter;
          tx.anisotropy = blocky ? 1 : aniso;
          tx.needsUpdate = true;
        }
      }

      // The camera.
      const view = option(u, 'view', VIEWS.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(25, (u.iCamFov.value as number) || 55));
      const cx = car.position.x;
      const sway = Math.sin(t * 0.4) * 0.4;
      if (view === 1) {
        // Side: tracking alongside, low. The orbit only ever grows, so it swings
        // the camera between the nose and the tail rather than carrying it off.
        const off = Math.max(3, 5.2 * dist), swing = Math.sin(orbit);
        camera.position.set(cx - off * (1 - 0.18 * swing * swing) + sway * 0.3, 1.0 + hgt, -0.6 + swing * off * 0.62 + Math.sin(t * 0.2) * 0.5);
        look.set(cx, 0.85, -0.6 + swing * 0.5);
      } else if (view === 2) {
        // Hood: over the bonnet, down the road.
        camera.position.set(cx + 0.3, 1.38, front + 0.95);
        look.set(cx + 0.3 + Math.sin(t * 0.3) * 0.5 + bendX(front - 40), 0.9 + bendY(front - 40), front - 40);
        camera.position.y += Math.sin(t * 13) * 0.006;
      } else if (view === 3) {
        // Aerial: a drone up and behind.
        camera.position.set(cx + Math.sin(t * 0.07 + orbit) * 14, Math.max(8, 24 * dist + hgt * 10), 26 * dist + Math.cos(t * 0.07) * 6);
        look.set(cx + bendX(-32), bendY(-32), -32);
      } else if (view === 4) {
        // Roadside: standing at the side of the road as the car comes and goes.
        const ph = ((D * 0.6) % 220) / 220;
        const rz = -110 + ph * 220;
        camera.position.set(cx + 5.4 + bendX(rz), 1.45 + hgt + ground(cx + 5.4, rz), rz);
        look.set(cx, 0.8, 0);
      } else {
        // Chase: behind and above, swaying.
        camera.position.set(cx + sway, 1.95 + hgt * 2, back + Math.max(2.4, 6.7 * dist));
        look.set(cx + sway * 0.3 + bendX(-30) * 0.4, 1.15 + bendY(-30) * 0.4, -12);
      }
      // However low the height is set, not under the ground.
      if (view !== 2) camera.position.y = Math.max(camera.position.y, ground(camera.position.x, camera.position.z) + 0.4);
      camera.lookAt(look);
      camera.rotation.z += Math.sin(t * 0.5) * 0.004;
      camera.updateProjectionMatrix();
    },
    render(r, rt) {
      sky.position.copy(camera.position);
      camera.updateMatrixWorld();
      // The sky as light: made afresh when the hour, its colours or a flash change it.
      const key = [skyUni.uMix.value, ...skyUni.uTurn.value.toArray(), ...skyUni.uTop.value.toArray(), ...skyUni.uHorizon.value.toArray(), ...skyUni.uSunCol.value.toArray(), skyUni.uFlash.value * 0.4]
        .map((n) => Math.round(n * 50)).join();
      if (key !== airKey) {
        airKey = key;
        draw(r, airMat, airRT);
        envRT = pmrem.fromEquirectangular(airRT.texture, envRT);
        scene.environment = envRT.texture;
      }
      r.setClearColor(0x000000, 1);
      const auto = r.shadowMap.autoUpdate;
      if (gUni.uMirrorOn.value > 0.01) {
        // The world upside down, for the wet road: without the land, the grass or the rain.
        camera.matrixWorld.extractBasis(a, b, v); // right, up, back
        mirrorCam.position.copy(camera.position).setY(-camera.position.y);
        mirrorCam.up.set(b.x, -b.y, b.z);
        mirrorCam.lookAt(look.set(mirrorCam.position.x - v.x, mirrorCam.position.y + v.y, mirrorCam.position.z - v.z));
        mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
        mirrorCam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
        mirrorCam.updateMatrixWorld();
        gUni.uMirrorM.value.copy(bias).multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
        r.setRenderTarget(mirrorRT);
        r.clear(true, true, false);
        r.render(scene, mirrorCam);
        r.shadowMap.autoUpdate = false; // the shadows are the same ones
      }
      r.setRenderTarget(frameRT);
      r.clear(true, true, false);
      r.render(scene, camera);
      r.shadowMap.autoUpdate = auto;

      // Where the sun is in the frame, if it is ahead.
      v.copy(skyUni.uSunDir.value).multiplyScalar(1000).add(camera.position).project(camera);
      const facingSun = camera.getWorldDirection(a).dot(skyUni.uSunDir.value);
      lensUni.uSunPos.value.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, facingSun > 0.2 && Math.abs(v.x) < 1.6 && Math.abs(v.y) < 1.6 ? Math.min(1, skyUni.uSun.value) * (1 - skyUni.uMoon.value * 0.6) : 0);
      lensUni.uFlare.value.copy(skyUni.uSunCol.value);
      draw(r, raysMat, raysRT);
      draw(r, lensMat, rt);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      frameRT.setSize(W, H);
      mirrorRT.setSize(Math.max(1, W >> 1), Math.max(1, H >> 1));
      raysRT.setSize(Math.max(1, W >> 2), Math.max(1, H >> 2));
      lensUni.uAspect.value = W / H;
      bloom.setSize(W, H);
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  (runtime as any).targets = { frameRT, mirrorRT, raysRT, airRT };
  // For checking a stretch of the road without driving to it.
  (runtime as any).seek = (d: number) => { D = d; };
  return runtime;
}

/* ----------------------------- Film stock ------------------------------ */

const imageShader = `${imageHead}
uniform float film_react;
uniform float grain_react;
uniform float grain_visible;
uniform float leaks_react;
uniform float leaks_visible;
uniform vec3 leaks_color;
uniform float retro_react;
uniform float retro_visible;
uniform float speed_react;
uniform float view_react;
float h21(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
float n21(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
// Old 3D: the frame sampled on a coarse pixel grid.
vec2 gridSize(){
  float r = retro_visible * clamp(retro_react, 0.0, 1.0);
  float rows = mix(iResolution.y, 150.0, r);
  return vec2(rows * iResolution.x / iResolution.y, rows);
}
vec3 tex(vec2 uv){
  if (retro_visible * retro_react > 0.01) { vec2 g = gridSize(); uv = (floor(uv * g) + 0.5) / g; }
  return texture2D(iChannel0, uv).rgb;
}
// Filmic: the ACES reference curve (Stephen Hill's fit), which lets bright
// colours burn toward white as film does.
vec3 filmic(vec3 c){
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * (c * 1.35);
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
// The lens at speed: the edges of the frame streak away from where the road
// goes, in the views that look down it. The middle, and the car, stay sharp.
vec3 rush(vec2 uv){
  float view = floor(clamp(view_react, 0.0, 1.999) * 2.5);
  if (view > 0.5 && abs(view - 2.0) > 0.5) return retro_visible * retro_react > 0.01 ? tex(uv) : fxaaHDR(iChannel0, uv);
  vec2 d = uv - vec2(0.5, 0.54);
  float k = smoothstep(0.22, 0.75, length(d * vec2(1.0, 0.75)));
  // Not along the bottom, where the car is.
  k *= clamp(0.1 + speed_react * 0.55, 0.0, 1.0) * 0.085 * mix(smoothstep(0.12, 0.42, abs(d.x)), 1.0, smoothstep(-0.1, 0.2, d.y));
  if (retro_visible * retro_react > 0.01) return tex(uv);
  if (k < 0.0012) return fxaaHDR(iChannel0, uv);
  float j = grain(uv * iResolution.xy);
  vec3 c = vec3(0.0);
  for (int i = 0; i < 9; i++) c += tex(uv - d * k * ((float(i) + j) / 9.0));
  return c / 9.0;
}
float bayer2(vec2 a){ a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer4(vec2 a){ return bayer2(0.5 * a) * 0.25 + bayer2(a); }
void main(){
  float mode = floor(clamp(film_react, 0.0, 1.999) * 1.5);
  vec2 uv = vUv;
  float fr = floor(iTime * 24.0);
  vec3 c;
  if (mode < 0.5) {
    // Super 8: the frame weaves in the gate, and the light blooms red.
    uv += (vec2(h21(vec2(fr, 1.0)), h21(vec2(fr, 2.0))) - 0.5) * vec2(0.0015, 0.003);
    c = tex(uv);
    vec3 hal = (tex(uv + vec2(0.004, 0.0)) + tex(uv - vec2(0.004, 0.0)) + tex(uv + vec2(0.0, 0.006)) + tex(uv - vec2(0.0, 0.006))) * 0.25;
    c += max(hal - 0.6, 0.0) * vec3(1.0, 0.35, 0.15) * 0.6;
  } else if (mode < 1.5) {
    // VHS: the colour smears sideways behind the picture, the lines wobble,
    // and the tracking rolls a band of noise up the screen.
    float line = floor(uv.y * iResolution.y / 2.0);
    uv.x += (n21(vec2(line * 0.05, iTime * 4.0)) - 0.5) * 0.004;
    // A thin band near the bottom of a rolling cycle, as bad tracking does.
    float band = smoothstep(0.035, 0.0, abs(fract(uv.y - iTime * 0.08) - 0.5));
    uv.x += band * (h21(vec2(line, fr)) - 0.5) * 0.03;
    // Tape holds no more than white; past it the colour would tear away from the light.
    vec3 y = min(tex(uv), vec3(1.0));
    vec3 ch = (min(tex(uv - vec2(0.006, 0.0)), vec3(1.0)) + min(tex(uv - vec2(0.012, 0.0)), vec3(1.0)) + min(tex(uv + vec2(0.002, 0.0)), vec3(1.0))) / 3.0;
    float l = dot(y, vec3(0.3, 0.55, 0.15));
    float lc = dot(ch, vec3(0.3, 0.55, 0.15));
    c = vec3(l) + (ch - vec3(lc)) * 1.25;
    c += band * h21(uv * iResolution.xy + fr) * 0.35;
  } else {
    // Clean: a modern lens. A little fringing in the corners, a little sharpening.
    c = rush(uv);
    if (retro_visible * retro_react <= 0.01) {
      vec2 d = uv - 0.5, px = 1.0 / iResolution.xy;
      vec2 ca = d * dot(d, d) * 0.0028;
      c.r = mix(c.r, tex(uv + ca).r, 0.6 * smoothstep(0.1, 0.5, length(d))); c.b = mix(c.b, tex(uv - ca).b, 0.6 * smoothstep(0.1, 0.5, length(d)));
      vec3 m = tex(uv), n = (tex(uv + vec2(px.x, 0.0)) + tex(uv - vec2(px.x, 0.0)) + tex(uv + vec2(0.0, px.y)) + tex(uv - vec2(0.0, px.y))) * 0.25;
      c = max(c + clamp((m - n) * 0.35, -0.08 * m, 0.08 * m), 0.0);
    }
  }
  c = pow(mode < 1.5 ? aces(c * 1.1) : filmic(c), vec3(1.0 / 2.2));
  // Old 3D: a short colour depth, dithered in a 4x4 pattern on the chunky pixels.
  float rr = retro_visible * clamp(retro_react, 0.0, 1.0);
  if (rr > 0.01) {
    float levels = mix(64.0, 20.0, rr);
    float b = bayer4(floor(vUv * gridSize())) - 0.5;
    c = floor(c * levels + 0.5 + b) / levels;
  }
  if (mode < 0.5) {
    // Faded stock: lifted blacks, warm highlights, teal in the shadows.
    float l = dot(c, vec3(0.3, 0.55, 0.15));
    c = mix(vec3(l), c, 0.82);
    c = c * vec3(1.05, 0.98, 0.86) + vec3(0.06, 0.05, 0.07) * (1.0 - l);
    c = mix(vec3(0.05, 0.06, 0.07), vec3(0.97, 0.93, 0.85), c);
    // Dust and scratches.
    float sp = step(0.9985, h21(floor(vUv * vec2(320.0, 180.0)) + fr * 7.1));
    c = mix(c, vec3(0.05), sp * 0.8);
    float sx = h21(vec2(fr, 9.0));
    c += step(0.985, h21(vec2(fr, 3.0))) * smoothstep(0.0015, 0.0, abs(vUv.x - sx)) * 0.35;
  } else if (mode < 1.5) {
    // Hot, smeared tape: saturated, blue in the darks, scanlines.
    c = c * vec3(1.05, 1.0, 1.08) + vec3(0.0, 0.01, 0.04);
    c *= 0.9 + 0.1 * sin(vUv.y * iResolution.y * 3.14159);
  }
  // Light leaks: warm flares bleeding in from the edges on the hits.
  float lk = leaks_visible * clamp(leaks_react, 0.0, 1.5);
  if (lk > 0.001) {
    vec2 q = vUv;
    float leak = n21(q * 2.5 + vec2(iTime * 0.4, iTime * 0.13));
    float edge = smoothstep(0.55, 1.0, q.x + leak * 0.3) + smoothstep(0.6, 1.0, 1.0 - q.y + leak * 0.25) * 0.6;
    c += leaks_color * edge * lk * 0.9;
  }
  // Grain, and the corners falling off.
  float gr = grain_visible * grain_react;
  c += (grain(vUv * iResolution.xy) - 0.5) * gr * (mode < 0.5 ? 0.22 : 0.12);
  vec2 d = vUv - 0.5;
  c *= 1.0 - (mode < 0.5 ? 0.65 : mode < 1.5 ? 0.4 : 0.3) * smoothstep(0.3, 0.95, length(d * vec2(1.0, 0.8)) * 1.3);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const trassa: ShaderDef = {
  id: 'trassa',
  name: 'Trassa',
  description:
    'A scene shader: a road trip through the ruins after the Cold War, a Lada on an endless road by day, dusk or night, with rain, thunder and wind on the music. ' +
    'The car is "Old Car - VAZ 2107" by Arkady Gribachev (CC-BY-4.0), its materials rebuilt; props, surfaces and skies from Poly Haven (CC0).',
  bufferShader: sceneBuffer('Trassa', 'scene-trassa.ts'),
  imageShader,
  scene: { url: 'scenes/trassa-hd.glb', setup: setupTrassa },
  palettes: [
    { name: 'Synthwave', colors: { headlights: '#fff0d0', taillights: '#ff1a3c', roadlines: '#ff2bd6', lamps: '#ff9a40', thunder: '#d8c8ff', searchlights: '#9fd0ff', beacons: '#ff1a1a', sun: '#ff3d7f', haze: '#3a1a4a', leaks: '#ff6a2a' } },
    { name: 'Gothwave', colors: { headlights: '#e8f0ff', taillights: '#8a0012', roadlines: '#c8d0e0', lamps: '#d8e8ff', thunder: '#ffffff', searchlights: '#e8f0ff', beacons: '#a00010', sun: '#c8c8d8', haze: '#0a0a12', leaks: '#9a8aaa' } },
    { name: 'Fallout', colors: { headlights: '#fff2c0', taillights: '#ff3a1a', roadlines: '#b6ff1a', lamps: '#c8ff6a', thunder: '#e0ffb0', searchlights: '#d0ffb0', beacons: '#ff3a1a', sun: '#c8ff4a', haze: '#2a3a14', leaks: '#d0ff40' } },
    { name: 'Kodachrome', colors: { headlights: '#fff0c8', taillights: '#ff2a1a', roadlines: '#ffd21a', lamps: '#ffb347', thunder: '#e8f0ff', searchlights: '#fff0d0', beacons: '#ff2a1a', sun: '#ff8a2a', haze: '#8a7a5a', leaks: '#ff7a1a' } },
    { name: 'Cold War', colors: { headlights: '#e0f0ff', taillights: '#ff2020', roadlines: '#f0f0f0', lamps: '#ffb347', thunder: '#c8dcff', searchlights: '#ffffff', beacons: '#ff2020', sun: '#9fb4ff', haze: '#1a2430', leaks: '#4a8aff' } },
  ],
  elements: [
    { id: 'view', name: 'View', description: 'Chase the car, track it from the side, ride over the bonnet, watch from a drone, or stand at the roadside as it comes past.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / VIEWS.length, canHide: false, defaultVisible: true, options: VIEWS },
    { id: 'time', name: 'Time of Day', description: 'Washed-out day, dusk with a synthwave sun, or night; or round the clock every two minutes.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 3 / TIMES.length, canHide: false, defaultVisible: true, options: TIMES },
    { id: 'turns', name: 'Turns', description: 'How winding the road is: bends drifting left and right as you drive, and gentle hills with them. At 0 the road runs dead straight.', defaultBand: 'none', defaultAmount: 0.2, defaultLevel: 0.6, canHide: false, defaultVisible: true },
    { id: 'speed', name: 'Speed', description: 'How fast the car goes. The music pushes it, and it slows with the quiet.', defaultBand: 'low', defaultAmount: 0.25, defaultLevel: 0.45, canHide: false, defaultVisible: true },
    { id: 'headlights', name: 'Headlights', description: 'Colour and brightness of the headlights; on the hard kicks they flash to full beam.', defaultBand: 'sig1', defaultAmount: 0.5, defaultLevel: 0.55, canHide: true, defaultVisible: true, defaultColor: '#fff0d0' },
    { id: 'taillights', name: 'Tail Lights', description: 'The tail lights, braking on the beat.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ff1a3c' },
    { id: 'roadlines', name: 'Road Lines', description: 'The painted lines glowing with the kick.', defaultBand: 'sig1', defaultAmount: 0.8, defaultLevel: 0.05, canHide: true, defaultVisible: true, defaultColor: '#ff2bd6' },
    { id: 'lamps', name: 'Street Lamps', description: 'Sodium lamps down the road, stuttering, some of them dead; they come on as it gets dark.', defaultBand: 'mid', defaultAmount: 0.4, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ff9a40' },
    { id: 'rain', name: 'Rain', description: 'Rain, blown back by the speed; the road goes wet, puddles fill and it mirrors the world, and it dries slowly after. More of it with the hats.', defaultBand: 'high', defaultAmount: 0.9, defaultLevel: 0.1, canHide: true, defaultVisible: true },
    { id: 'thunder', name: 'Thunder', description: 'Lightning on the horizon and the sky flashing, on the hard hits (the signal past 0.75); not more than one in six seconds.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#d8c8ff' },
    { id: 'wind', name: 'Wind', description: 'Dust and ash streaming across the road, the rain slanting, the steam bending.', defaultBand: 'mid', defaultAmount: 0.8, defaultLevel: 0.15, canHide: true, defaultVisible: true },
    { id: 'searchlights', name: 'Searchlights', description: 'Air-defence searchlights sweeping the sky from behind the horizon, up for the full sections (the signal past 0.65, held a second and a half).', defaultBand: 'mid', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#9fd0ff' },
    { id: 'beacons', name: 'Mast Beacons', description: 'Red beacons blinking up the radio mast, brighter with the hats.', defaultBand: 'high', defaultAmount: 0.8, defaultLevel: 0.4, canHide: true, defaultVisible: true, defaultColor: '#ff1a1a' },
    { id: 'sun', name: 'Sun', description: 'The sun by day, the moon by night, and at dusk the striped synthwave sun; hide it for the dusk sky as it was photographed. Colour, and how bright.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.7, canHide: true, defaultVisible: true, defaultColor: '#ff3d7f' },
    { id: 'haze', name: 'Haze', description: 'The air: its colour, mixed into the sky, and how thick it is. Hide for clear air.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.3, canHide: true, defaultVisible: true, defaultColor: '#3a1a4a' },
    { id: 'retro', name: 'Retro 3D', description: 'Old 3D graphics, as the consoles of the 90s drew them: a low resolution, wobbling geometry snapped to the pixel grid, blocky textures and a short, dithered colour depth. More is cruder. Hidden, the render is a modern one.', defaultBand: 'none', defaultAmount: 0.2, defaultLevel: 0.75, canHide: true, defaultVisible: false },
    { id: 'film', name: 'Film', description: 'Super 8 (faded stock, weaving in the gate, red halation, dust), VHS (smeared colour, wobble, tracking noise), or clean.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 5 / FILMS.length, canHide: false, defaultVisible: true, options: FILMS },
    { id: 'grain', name: 'Grain', description: 'Film grain, or tape noise.', defaultBand: 'none', defaultAmount: 0.2, defaultLevel: 0.25, canHide: true, defaultVisible: true },
    { id: 'leaks', name: 'Light Leaks', description: 'Warm flares bleeding in from the edge of the frame, on the kick.', defaultBand: 'sig1', defaultAmount: 0.25, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#ff6a2a' },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills; it flares with the lightning.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.45, canHide: false, defaultVisible: true },
  ],
};
