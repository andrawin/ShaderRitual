/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The room is modelled and its occlusion baked in Blender by
 * tools/build-control.py, textured with Poly Haven materials (CC0), packed by
 * tools/prep-control.mjs. The operators - scientists with machine guns for
 * heads - are made from scratch by tools/build-operators.py.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadSceneGLB } from '../scene-loader';
import type { SceneRuntime, ShaderDef } from '../types';
import { bolt, hash, imageHead, linColour, makeBeams, makeGate, option, react, sceneBuffer, shown } from './scene-kit';
import { byName, cinemaElements, feedAudio, glowTexture, sovietImage, weathered } from './soviet-kit';
import { Cinema, type CinemaLight } from './soviet-cinema';

/*
 * "Reaktor" — a scene shader: the unit control room of a Soviet reactor, at
 * night, the music running the plant.
 *
 * The main board fills the far wall: in the middle the core map, a disc of
 * lamps, one per channel; left of it the rod position dials, right of it
 * the annunciators, every tile an alarm in Cyrillic; gauges and chart
 * recorders on the side panels, key switches and lamps on the cabinets
 * below. Three consoles face it in an arc, each with its CRT, the middle
 * one with АЗ-5 under its guard. Fluorescent panels in the ceiling; red
 * beacons; through the window on the left the reactor hall, the top of the
 * reactor glowing blue between its caps, and above it, held in three turning
 * rings, a ball of fusion plasma.
 *
 * The core map is the spectrum, low in the middle, high at the rim; the kick
 * sends a ring out across it, and the beacons and the alarms with it. The
 * rod dials follow the bands. The full sections are a power surge: the
 * core brightens, the dials climb, the hall glows. A big hit is a SCRAM:
 * every alarm red, the rods in (the needles fall, the core map goes dark),
 * the lights to emergency, the beacons turning fast.
 */

const VIEWS = ['Desk', 'Core', 'Walk', 'Overseer', 'Hall', 'Drift', 'Fusion'];
const GRADES = ['Colour', 'Cold', 'Noir'];

/* ----------------------------- Fusion core ----------------------------- */

const plasmaVertex = /* glsl */ `
uniform float uTime;
uniform float uBoil;
varying vec3 vP;
varying vec3 vN;
varying vec3 vW;
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
void main(){
  vP = position;
  // The surface boils: pushed out and in by noise moving through it.
  float b = n3(position * 2.2 + vec3(0.0, uTime * 0.9, uTime * 0.4)) * 0.6 + n3(position * 5.0 - uTime * 1.3) * 0.4;
  vec3 p = position * (1.0 + (b - 0.5) * uBoil);
  vN = normalize(normalMatrix * normal);
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const plasmaFragment = /* glsl */ `
uniform float uTime;
uniform float uSwirl;
uniform float uLevel;
uniform float uFlash;
uniform vec3 uColor;
uniform vec3 uHot;
varying vec3 vP;
varying vec3 vN;
varying vec3 vW;
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n3(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }
void main(){
  // Turned about the vertical axis as it swirls, so the filaments wind round.
  float a = uSwirl + vP.y * 1.4;
  vec3 q = vec3(vP.x * cos(a) - vP.z * sin(a), vP.y, vP.x * sin(a) + vP.z * cos(a));
  float f = fbm(q * 2.4 + vec3(0.0, -uTime * 0.6, 0.0));
  // Filaments: where the noise crosses its middle, thin and bright.
  float veins = pow(1.0 - abs(f - 0.5) * 2.0, 10.0);
  vec3 V = normalize(cameraPosition - vW);
  float facing = abs(dot(normalize(vN), normalize((viewMatrix * vec4(V, 0.0)).xyz)));
  float rim = pow(1.0 - facing, 2.5);
  float core = pow(facing, 4.0);
  vec3 c = uColor * (rim * 1.1 + veins * 1.8 + f * 0.25) + uHot * core * 1.1 * (0.4 + veins);
  c *= uLevel * (1.0 + uFlash * 2.0);
  gl_FragColor = vec4(c, 1.0);
}`;
const streamVertex = /* glsl */ `
attribute vec4 aField; // toroidal angle, poloidal angle, minor radius, speed
uniform float uTime;
uniform float uSwirl;
uniform float uMajor;
uniform float uPx;
uniform float uSize;
varying float vK;
void main(){
  // Each mote runs along a field line of a torus round the core: round the
  // long way and the short way at once, a helix.
  float u = aField.x + uSwirl * aField.w;
  float v = aField.y + uSwirl * aField.w * 3.3;
  float rr = uMajor + aField.z * cos(v);
  vec3 p = vec3(rr * cos(u), aField.z * sin(v), rr * sin(u));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vK = fract(aField.x * 13.7 + aField.y * 7.1);
  gl_PointSize = uSize * (0.5 + vK) * uPx / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const streamFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uLevel;
uniform float uTime;
uniform float uSpark;
varying float vK;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float tw = 0.6 + 0.4 * sin(uTime * (5.0 + vK * 20.0) + vK * 40.0);
  float a = smoothstep(1.0, 0.0, d) * uLevel * (tw + uSpark * step(0.7, vK) * 2.0);
  gl_FragColor = vec4(uColor * a * 1.6, a);
}`;
const shellFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAge;
varying vec3 vN;
varying vec3 vW;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  float rim = pow(1.0 - abs(dot(normalize(vN), V)), 3.0);
  float a = rim * (1.0 - uAge) * (1.0 - uAge);
  gl_FragColor = vec4(uColor * a * 3.0, a);
}`;
const shellVertex = /* glsl */ `
varying vec3 vN;
varying vec3 vW;
void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;

/* -------------------------- The board's displays ----------------------- */

const displayVertex = /* glsl */ `
attribute vec2 uv1;
varying vec2 vUv;
varying vec2 vCell;
varying vec3 vW;
varying vec3 vN;
void main(){
  vUv = uv;
  vCell = vec2(uv1.x, 1.0 - uv1.y);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const displayFragment = /* glsl */ `
uniform float uTime;
uniform sampler2D uAudio;
uniform float uAudioOn;
uniform vec4 uBands;      // low, mid, high, beat pulse
uniform float uScram;     // 0..1: the trip
uniform float uSurge;     // 0..1: a power surge
uniform float uRing;      // the kick's ring across the core map, 0..1.5
uniform float uLevel;     // this display's level
uniform vec3 uColor;      // this display's colour
uniform vec3 uAlarm;      // the alarm red
uniform vec3 uFog;
uniform float uFogD;
uniform vec3 uClock;      // hours, minutes, seconds
uniform sampler2D map;
varying vec2 vUv;
varying vec2 vCell;
varying vec3 vW;
varying vec3 vN;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float spec(float x){
  if (uAudioOn > 0.5) return pow(texture2D(uAudio, vec2(0.02 + 0.85 * clamp(x, 0.0, 1.0), 0.25)).r, 1.2);
  return x < 0.33 ? uBands.x : (x < 0.66 ? uBands.y : uBands.z);
}
float ring(vec2 q, float r0, float r1){ float r = length(q); return smoothstep(r0 - 0.02, r0, r) * (1.0 - smoothstep(r1, r1 + 0.02, r)); }
float hand(vec2 q, float a, float len, float w){
  vec2 d = vec2(sin(a), cos(a));
  float t = clamp(dot(q, d), -0.08, len);
  return 1.0 - smoothstep(w * 0.5, w, length(q - d * t));
}
void main(){
  vec2 q = vUv - 0.5;
  float r = length(q) * 2.0;
  vec3 c = vec3(0.0);
  float sd = h(vCell * 97.3 + 0.17);
#if defined(CORE)
  // A lamp: a chrome bezel round a lit lens. Its channel is a fuel channel,
  // or (one in eight) a control rod's, which shows green, or red when in.
  vec2 pc = vCell - 0.5;
  float rad = length(pc) * 2.0;
  float lvl = spec(rad * 0.9);
  float on = step(sd, clamp(lvl * 1.15 + uSurge * 0.35, 0.0, 1.0) * uLevel * 1.2);
  float rw = exp(-abs(rad - uRing) * 14.0) * step(uRing, 1.4);
  bool rod = h(floor(vCell * 42.0) * 0.37) < 0.125;
  vec3 lit = rod ? vec3(0.25, 1.0, 0.45) : uColor;
  lit = mix(lit, uAlarm, uScram * (rod ? 1.0 : 0.6));
  float b = max(on * (0.7 + 0.3 * sin(uTime * 3.0 + sd * 40.0)), rw) * (1.0 - uScram * 0.85 * step(0.4, sd));
  vec3 lens = mix(vec3(0.03, 0.03, 0.035), lit * (1.6 + uSurge), b);
  c = mix(vec3(0.0), lens, 1.0 - smoothstep(0.62, 0.7, r));
  c += vec3(0.35) * ring(q, 0.36, 0.48) * (0.6 + 0.4 * q.y);
#elif defined(DIAL)
  // A rod position dial: a cream face, ticks, the needle at the rod's height.
  float a0 = -2.35, a1 = 2.35;
  float lvl = clamp(spec(vCell.x * 0.95) * 0.85 + uSurge * 0.2 + 0.08 * sin(uTime * 0.7 + sd * 30.0), 0.0, 1.0) * uLevel;
  lvl = mix(lvl, 0.0, uScram);
  float ang = mix(a0, a1, lvl);
  vec3 face = vec3(0.85, 0.82, 0.72);
  float at = atan(q.x, q.y);
  float tick = step(abs(fract((at - a0) / (a1 - a0) * 10.0 + 0.5) - 0.5), 0.06) * step(0.3, length(q)) * step(length(q), 0.42) * step(a0, at) * step(at, a1);
  face = mix(face, vec3(0.1), tick);
  face = mix(face, vec3(0.05), hand(q, ang, 0.38, 0.03));
  face = mix(face, vec3(0.2), 1.0 - smoothstep(0.03, 0.04, length(q)));
  c = face * (1.0 - smoothstep(0.46, 0.5, length(q))) * 0.55;
  c += uColor * 0.15 * smoothstep(0.5, 0.2, length(q - vec2(-0.15, 0.2)));
#elif defined(GAUGE)
  // An analog gauge: white face, a red zone at the top of the scale, the needle.
  float a0 = -2.2, a1 = 2.2;
  float lvl = clamp(spec(0.2 + vCell.x * 0.6) * 0.9 + uSurge * 0.3 + 0.05 * sin(uTime + sd * 9.0), 0.0, 1.0) * uLevel;
  float ang = mix(a0, a1, mix(lvl, 0.05, uScram));
  float at = atan(q.x, q.y);
  vec3 face = vec3(0.9, 0.9, 0.86);
  float band = step(0.36, length(q)) * step(length(q), 0.43);
  face = mix(face, vec3(0.75, 0.08, 0.05), band * step(1.2, at) * step(at, a1));
  face = mix(face, vec3(0.1), step(abs(fract((at - a0) / (a1 - a0) * 20.0 + 0.5) - 0.5), 0.08) * step(0.38, length(q)) * step(length(q), 0.44) * step(a0, at) * step(at, a1));
  face = mix(face, vec3(0.6, 0.02, 0.02), hand(q, ang, 0.4, 0.025));
  c = face * (1.0 - smoothstep(0.47, 0.5, length(q))) * 0.6;
#elif defined(ANNUN)
  // An annunciator tile: its label backlit when it is up.
  float mask = texture2D(map, vUv).r;
  float up = step(0.86 - uLevel * 0.12, sd) + step(0.97, h(vCell + floor(uTime * 0.4))) ;
  up = max(up, step(0.6, sd) * uBands.w * step(0.5, uLevel));
  float trip = uScram * step(0.25, sd) * step(0.5, fract(uTime * 2.5 + sd));
  vec3 lit = mix(uColor, uAlarm, max(trip, step(0.93, sd)));
  float on = clamp(up + trip, 0.0, 1.0);
  vec3 tile = mix(vec3(0.05, 0.05, 0.045) + mask * 0.06, lit * (1.8 - mask * 1.3), on);
  c = tile;
#elif defined(RECORDER)
  // A strip chart recorder: ruled paper scrolling, three pens.
  float y = vUv.y + uTime * 0.03;
  vec3 paper = vec3(0.86, 0.84, 0.76);
  paper = mix(paper, vec3(0.55, 0.7, 0.62), step(fract(vUv.x * 10.0), 0.04) + step(fract(y * 12.0), 0.04));
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float amp = 0.12 + spec(0.15 + fk * 0.3) * 0.25;
    float x = 0.2 + fk * 0.3 + amp * (sin(y * (13.0 + fk * 7.0) + sd * 9.0) * 0.6 + sin(y * (31.0 + fk * 5.0)) * 0.4);
    vec3 ink = k == 0 ? vec3(0.7, 0.05, 0.05) : (k == 1 ? vec3(0.05, 0.15, 0.6) : vec3(0.05, 0.4, 0.1));
    paper = mix(paper, ink, 1.0 - smoothstep(0.004, 0.012, abs(vUv.x - x)));
  }
  c = paper * (0.45 + uLevel * 0.3);
#elif defined(CRT)
  // A green screen: rows of figures, and the spectrum as a graph; scanlines.
  vec2 s = vUv;
  vec2 cc = s - 0.5;
  float vig = 1.0 - smoothstep(0.3, 0.75, length(cc * vec2(1.0, 1.2)));
  float txt = step(0.5, h(floor(vec2(s.x * 24.0, s.y * 14.0)) + floor(uTime * 0.5 + vCell.x * 10.0))) * step(0.62, s.y) * step(fract(s.y * 14.0), 0.6) * step(s.x, 0.85);
  float bar = step(s.y, 0.08 + spec(s.x) * 0.48 * (1.0 + uSurge)) * step(s.y, 0.56) * step(fract(s.x * 32.0), 0.75);
  float wave = 1.0 - smoothstep(0.004, 0.012, abs(s.y - (0.3 + (spec(fract(s.x + uTime * 0.2)) - 0.5) * 0.3)));
  float g = max(max(txt * 0.7, bar * 0.8), wave * step(0.5, vCell.x * 8.0 - floor(vCell.x * 8.0)));
  vec3 ph = mix(uColor, uAlarm, uScram * step(0.5, fract(uTime * 2.0)));
  c = ph * (g * 1.4 + 0.06) * vig * (0.85 + 0.15 * sin(s.y * 400.0)) * (0.92 + 0.08 * sin(uTime * 50.0)) * uLevel;
#elif defined(KEYLAMP)
  // A small lamp on a cabinet or a console: green, red, amber or white.
  float k = h(vCell * 31.0 + 4.0);
  vec3 col = k < 0.35 ? vec3(0.2, 1.0, 0.3) : (k < 0.6 ? vec3(1.0, 0.1, 0.05) : (k < 0.85 ? vec3(1.0, 0.6, 0.1) : vec3(1.0, 0.95, 0.85)));
  float on = step(0.45, h(vCell * 13.0 + floor(uTime * (0.2 + k * 2.0) + sd * 5.0) * 0.17)) * uLevel;
  on = max(on, step(0.7, k) * uBands.z * step(0.5, sd));
  if (k > 0.35 && k < 0.6) on = max(on, uScram * step(0.5, fract(uTime * 3.0 + sd)));
  c = mix(vec3(0.04), col * 2.2, on) * (1.0 - smoothstep(0.75, 0.95, r));
#elif defined(CLOCK)
  float at = atan(q.x, q.y);
  vec3 face = vec3(0.92, 0.91, 0.86);
  face = mix(face, vec3(0.1), step(abs(fract(at / 6.2832 * 12.0 + 0.5) - 0.5), 0.04) * step(0.36, length(q)) * step(length(q), 0.44));
  face = mix(face, vec3(0.05), hand(q, uClock.x / 12.0 * 6.2832, 0.22, 0.03));
  face = mix(face, vec3(0.05), hand(q, uClock.y / 60.0 * 6.2832, 0.34, 0.022));
  face = mix(face, vec3(0.7, 0.05, 0.05), hand(q, uClock.z / 60.0 * 6.2832, 0.38, 0.012));
  c = face * (1.0 - smoothstep(0.47, 0.5, length(q))) * 0.7;
#elif defined(FLUORO)
  // A fluorescent panel: its tubes, flickering; on the trip, mostly out.
  float bad = step(0.82, sd);
  float fl = mix(1.0, step(0.25, h(vec2(floor(uTime * 14.0), sd))) , bad * 0.8);
  fl *= 1.0 - uBands.z * 0.25 * step(0.6, h(vec2(floor(uTime * 20.0), sd * 3.0)));
  float lvl = uLevel * fl * mix(1.0, step(0.85, sd) * 0.6, uScram);
  float tubes = 0.75 + 0.25 * smoothstep(0.2, 0.0, abs(fract(vUv.y * 2.0) - 0.5));
  c = uColor * lvl * tubes * 2.2;
#elif defined(CAPGLOW)
  // Between the caps of the reactor, the blue of it.
  float gp = 0.6 + 0.4 * sin(uTime * 0.8 + length(vW.xz + vec2(25.0, -1.0)) * 0.6);
  c = uColor * uLevel * (0.6 + uSurge * 2.0 + uBands.x * 0.8) * gp * 2.0 * (1.0 - uScram * 0.7);
#endif
  float f = 1.0 - exp(-length(vW - cameraPosition) * uFogD);
  gl_FragColor = vec4(mix(c, uFog, f), 1.0);
}`;

/** The operators' file: one rig, three guns (Gun_A..C), Idle, Sway and Nod. */
const SHIRTS = [0x2e8c84, 0xb08a3a, 0x4a6aa8];
const TROUSERS = [0x5a5854, 0x3a3e48, 0x4a4238];

async function setupReaktor(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  const crewRoot = await loadSceneGLB('scenes/operators.glb').catch(() => null);
  const scene = new THREE.Scene();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const glow = glowTexture();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  (scene as any).environmentIntensity = 0.25;

  // Shared state for every display.
  const base = {
    uTime: { value: 0 }, uAudio: { value: null as THREE.Texture | null }, uAudioOn: { value: 0 }, uBands: { value: new THREE.Vector4() },
    uScram: { value: 0 }, uSurge: { value: 0 }, uRing: { value: 9 }, uAlarm: { value: new THREE.Color(1, 0.05, 0.03) },
    uFog: { value: new THREE.Color() }, uFogD: { value: 0.02 }, uClock: { value: new THREE.Vector3() },
  };
  const kinds = { CoreLamp: 'CORE', Dial: 'DIAL', Gauge: 'GAUGE', Annun: 'ANNUN', Recorder: 'RECORDER', CRT: 'CRT', KeyLamp: 'KEYLAMP', ClockFace: 'CLOCK', Fluoro: 'FLUORO', CapGlow: 'CAPGLOW' } as const;
  const shows: Record<string, THREE.ShaderMaterial> = {};
  const show = (kind: keyof typeof kinds, map: THREE.Texture | null) => (shows[kind] ??= new THREE.ShaderMaterial({
    uniforms: { ...base, uLevel: { value: 1 }, uColor: { value: new THREE.Color(1, 1, 1) }, map: { value: map } },
    vertexShader: displayVertex, fragmentShader: displayFragment, defines: { [kinds[kind]]: 1 },
  }));
  const std = new Map<string, THREE.MeshStandardMaterial[]>();
  root.updateMatrixWorld(true);
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const name = (m.name || '').split('.')[0] as keyof typeof kinds;
    if (name in kinds) { o.material = show(name, m.map); o.castShadow = false; o.receiveShadow = false; return; }
    o.castShadow = o.receiveShadow = true;
    if (!std.has(name)) std.set(name, []);
    if (!std.get(name)!.includes(m)) {
      std.get(name)!.push(m);
      // Old paint: grime at the foot, streaks, wear.
      if (/^(PanelPaint|PanelDark|DeskPaint|Wall|CeilingPaint)$/.test(name)) weathered(m);
    }
  });
  scene.add(root);
  // The chairs back from the consoles: the operators stand to work.
  const chairs = byName(root, 'Chairs');
  if (chairs) chairs.position.z += 0.9;

  // The operators: one at each console, each its own gun, shirt and trousers.
  type Op = { g: THREE.Object3D; mixer: THREE.AnimationMixer; idle: THREE.AnimationAction; sway: THREE.AnimationAction; nod: THREE.AnimationAction; muzzle: THREE.Object3D | null; off: number };
  const crew: Op[] = [];
  const clips = ((crewRoot as any)?.animations || []) as THREE.AnimationClip[];
  const clip = (n: string) => clips.find((c) => c.name === n);
  const src = crewRoot ? byName(crewRoot, 'Operator') : null;
  if (src && clip('Idle')) {
    const sway = THREE.AnimationUtils.makeClipAdditive(clip('Sway')!.clone(), 0, undefined, 24);
    const nod = THREE.AnimationUtils.makeClipAdditive(clip('Nod')!.clone(), 22, undefined, 24);
    // Desks in Blender's terms (x, y, turn); each operator 0.65 m in front of one.
    [[-3.6, 2.4, -0.22], [0, 2.9, 0], [3.6, 2.4, 0.22]].forEach(([dx, dy, a], i) => {
      const o = cloneSkinned(src);
      const gun = 'ABC'[i];
      let muzzle: THREE.Object3D | null = null;
      o.traverse((m: any) => {
        const gm = /^Gun_([ABC])$/.exec(m.name);
        if (gm) m.visible = gm[1] === gun;
        if (m.name === `Muzzle_${gun}`) muzzle = m;
        if (!m.isMesh) return;
        m.castShadow = m.receiveShadow = true;
        m.frustumCulled = false;
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        if (/^Shirt/.test(mat.name)) mat.color.set(SHIRTS[i]);
        if (/^Trousers/.test(mat.name)) mat.color.set(TROUSERS[i]);
        if (/^Coat/.test(mat.name)) mat.color.multiplyScalar(0.92 + i * 0.04);
        m.material = mat;
      });
      const x = dx + 0.65 * Math.sin(a), y = dy - 0.65 * Math.cos(a);
      o.position.set(x, 0, -y);
      o.rotation.y = Math.PI + a;
      scene.add(o);
      const mixer = new THREE.AnimationMixer(o);
      const idle = mixer.clipAction(clip('Idle')!), sw = mixer.clipAction(sway), nd = mixer.clipAction(nod);
      sw.blendMode = nd.blendMode = THREE.AdditiveAnimationBlendMode;
      for (const act of [idle, sw, nd]) act.play();
      sw.timeScale = nd.timeScale = 0;
      idle.time = i * 1.37;
      crew.push({ g: o, mixer, idle, sway: sw, nod: nd, muzzle, off: (hash(i * 2.3) - 0.5) * 0.15 });
    });
  }
  // Muzzle flashes, for the kick.
  const flashMat = new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffc070, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const flashes = crew.map(() => { const s = new THREE.Sprite(flashMat.clone()); s.visible = false; scene.add(s); return { s, t: -9 }; });
  const flashLight = new THREE.PointLight(0xffa040, 0, 8, 2);
  scene.add(flashLight);
  const fireGate = makeGate(0.85, 0.04);
  let fireRises = 0;

  // Beacons: a red light turning in each, with its beam.
  const beacons = [0, 1, 2, 3, 4].map((k) => {
    const o = byName(root, `Beacon_${k}`);
    const at = new THREE.Vector3();
    if (o) new THREE.Box3().setFromObject(o).getCenter(at);
    const spot = new THREE.SpotLight(0xff1a0a, 0, 22, 0.35, 0.6, 1.4);
    spot.position.copy(at);
    scene.add(spot, spot.target);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 8, 20, 1, true).translate(0, -4, 0).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xff2010, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    cone.position.copy(at);
    scene.add(cone);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff2010, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    halo.position.copy(at); halo.scale.setScalar(0.6);
    scene.add(halo);
    return { at, spot, cone, halo, phase: k * 1.3 };
  });

  // Ceiling light: spots down from the fluorescent rows (two cast shadows);
  // a cool fill; the reactor's blue through the window.
  const ceiling = [[-5.2, -1.0], [0, -1.0], [5.2, -1.0], [-5.2, 4.2], [0, 4.2], [5.2, 4.2]].map(([x, z], i) => {
    const s = new THREE.SpotLight(0xe8f4ff, 0, 14, 1.2, 0.8, 1.6);
    s.position.set(x, 4.15, z);
    s.target.position.set(x, 0, z - 0.5);
    if (i === 1 || i === 4) { s.castShadow = true; s.shadow.mapSize.set(1024, 1024); s.shadow.bias = -0.0005; s.shadow.radius = 4; }
    scene.add(s, s.target);
    return s;
  });
  const fill = new THREE.HemisphereLight(0x9ab0c0, 0x201a16, 0.25);
  scene.add(fill);
  const blue = new THREE.PointLight(0x3a7aff, 0, 40, 1.4);
  blue.position.set(-25, 1, -1);
  scene.add(blue);
  const blueSpill = new THREE.SpotLight(0x3a7aff, 0, 18, 0.5, 0.8, 1.2);
  blueSpill.position.set(-11.5, 2, -0.5);
  blueSpill.target.position.set(-2, 0.6, -0.5);
  scene.add(blueSpill, blueSpill.target);
  // ---- The fusion core over the reactor: plasma held in three turning
  // rings, streams of it along the field lines, arcs to the rings.
  const CORE = new THREE.Vector3(-25, 3.4, -1);
  const fusion = new THREE.Group();
  fusion.position.copy(CORE);
  scene.add(fusion);
  const plasmaUni = { uTime: { value: 0 }, uBoil: { value: 0.12 }, uSwirl: { value: 0 }, uLevel: { value: 1 }, uFlash: { value: 0 }, uColor: { value: new THREE.Color() }, uHot: { value: new THREE.Color(1, 0.96, 0.92) } };
  const plasma = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 6), new THREE.ShaderMaterial({ uniforms: plasmaUni, vertexShader: plasmaVertex, fragmentShader: plasmaFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  fusion.add(plasma);
  const glowTex = glowTexture();
  const corona = [7, 15].map((sz, i) => { const g = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: i ? 0.14 : 0.28 })); g.scale.setScalar(sz); fusion.add(g); return g; });
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.28, metalness: 0.9, emissive: 0x000000 });
  const rings = [3.0, 3.5, 4.0].map((r, i) => {
    const g = new THREE.Group();
    const torus = new THREE.Mesh(new THREE.TorusGeometry(r, 0.1 + i * 0.02, 12, 128), ringMat);
    // Coils round each ring: blocks every so often, as on a real magnet.
    const coils = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.34, 0.22), new THREE.MeshStandardMaterial({ color: 0x8a5a2a, roughness: 0.35, metalness: 0.8 }), 16);
    const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion();
    for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; qq.setFromAxisAngle(new THREE.Vector3(0, 0, 1), a); coils.setMatrixAt(k, m4.compose(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0), qq, new THREE.Vector3(1, 1, 1))); }
    torus.castShadow = coils.castShadow = true;
    g.add(torus, coils);
    g.rotation.set(i === 1 ? Math.PI / 2 : 0.3 * i, i === 2 ? Math.PI / 2 : 0, 0);
    fusion.add(g);
    return { g, spin: 0, axis: new THREE.Vector3(...([[0, 0, 1], [0, 0, 1], [0, 0, 1]][i] as [number, number, number])), r };
  });
  // The outer ring stands on four legs to the reactor top.
  const legMat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.4, metalness: 0.85 });
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const top = new THREE.Vector3(Math.cos(a) * 4.6, -1.0, Math.sin(a) * 4.6), foot = new THREE.Vector3(Math.cos(a) * 6.5, -5.3, Math.sin(a) * 6.5);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, top.distanceTo(foot), 10), legMat);
    leg.position.copy(top).add(foot).multiplyScalar(0.5);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), foot.clone().sub(top).normalize());
    leg.castShadow = true;
    fusion.add(leg);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.2, 8), legMat);
    arm.position.set(Math.cos(a) * 4.3, -0.6, Math.sin(a) * 4.3);
    arm.lookAt(fusion.position); arm.rotateX(Math.PI / 2);
    fusion.add(arm);
  }
  // Streams along the field lines.
  const NS = 2400, field = new Float32Array(NS * 4);
  for (let i = 0; i < NS; i++) field.set([Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, 0.35 + Math.random() * 0.9, 0.6 + Math.random() * 0.8], i * 4);
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NS * 3), 3));
  sgeo.setAttribute('aField', new THREE.BufferAttribute(field, 4));
  const streamUni = { uTime: { value: 0 }, uSwirl: { value: 0 }, uMajor: { value: 2.1 }, uPx: { value: 500 }, uSize: { value: 0.07 }, uColor: { value: new THREE.Color() }, uLevel: { value: 1 }, uSpark: { value: 0 } };
  const streams = new THREE.Points(sgeo, new THREE.ShaderMaterial({ uniforms: streamUni, vertexShader: streamVertex, fragmentShader: streamFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  streams.frustumCulled = false;
  fusion.add(streams);
  // A shockwave shell on the kick, and arcs to the rings.
  const shellUni = { uColor: { value: new THREE.Color() }, uAge: { value: 1 } };
  const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({ uniforms: shellUni, vertexShader: shellVertex, fragmentShader: shellFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  shell.visible = false;
  fusion.add(shell);
  const ARCS = 5, SEG = 18;
  const arcs = makeBeams(ARCS * SEG, 0.02, 0.09);
  scene.add(arcs.group);
  const arcPts = Array.from({ length: SEG + 1 }, () => new THREE.Vector3());
  const arcEnds = Array.from({ length: ARCS }, () => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), seed: 0 }));
  let arcAt = -9, shellAt = -9, swirl = 0, wasScram = 0, reignite = 0, arcRise = 0;
  const fusionLight = blue;
  fusionLight.position.copy(CORE);

  const az5 = std.get('AZ5') ?? [];
  const beaconMats = std.get('Beacon') ?? [];

  // Dust in the air, lit by the lamps.
  const N = 1800, dpos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) dpos.set([(Math.random() - 0.5) * 20, Math.random() * 4.2, (Math.random() - 0.5) * 14], i * 3);
  const dgeo = new THREE.BufferGeometry(); dgeo.setAttribute('position', new THREE.BufferAttribute(dpos, 3));
  const dust = new THREE.Points(dgeo, new THREE.PointsMaterial({ map: glow, size: 0.03, color: 0xbfd0e0, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  scene.add(dust);

  scene.fog = new THREE.FogExp2(0x0a0d10, 0.03);
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 200);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.55, 0.82);
  const cinema = new Cinema(scene, camera);
  cinema.collectGlows();
  const shafts: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  let cineOpts = { ao: 1, focus: 4, aperture: 0, lens: 0, shafts: 0, lights: shafts, clear: new THREE.Color() };
  const cCore = new THREE.Color(), cAl = new THREE.Color(), cL = new THREE.Color(), cCrt = new THREE.Color(), cB = new THREE.Color(), cH = new THREE.Color(), cHz = new THREE.Color();
  const look = new THREE.Vector3(), tmp = new THREE.Vector3();
  let lastWall = -1, lastBeat = -1, pulse = 0, scram = 0, scramAt = -99, surge = 0, ringR = 9, flash = 0;
  const kickGate = makeGate(0.75, 0.05), scramGate = makeGate(0.8, 0.05), surgeGate = makeGate(0.65, 1.5);
  let kickRises = 0, scramRises = 0;

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const now = performance.now() / 1000;
      const dt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      const beatF = u.iBeat.value as number;
      if (Math.floor(beatF) !== lastBeat) { lastBeat = Math.floor(beatF); pulse = 1; }
      pulse *= Math.exp(-dt * 6);
      linColour(u.core_color.value, cCore);
      linColour(u.alarm_color.value, cAl);
      linColour(u.lights_color.value, cL);
      linColour(u.crt_color.value, cCrt);
      linColour(u.beacons_color.value, cB);
      linColour(u.hall_color.value, cH);
      linColour(u.haze_color.value, cHz);

      // The music, into the plant.
      base.uTime.value = now;
      base.uBands.value.set(0.5 + 0.5 * Math.sin(now * 1.3), 0.5 + 0.5 * Math.sin(now * 1.9 + 1), 0.5 + 0.5 * Math.sin(now * 2.7 + 2), pulse);
      feedAudio(u, base as any);
      const d = new Date();
      base.uClock.value.set((d.getHours() % 12) + d.getMinutes() / 60, d.getMinutes() + d.getSeconds() / 60, d.getSeconds() + d.getMilliseconds() / 1000);
      // The kick: a ring across the core map, the beacons, the alarms.
      const kv = shown(u, 'alarm') ? react(u, 'alarm') : 0;
      kickGate.update(kv);
      if (kickGate.rises !== kickRises) { kickRises = kickGate.rises; ringR = 0; flash = 1; }
      ringR += dt * 1.6;
      flash *= Math.exp(-dt * 4);
      base.uRing.value = ringR;
      base.uBands.value.w = Math.max(pulse * 0.6, flash);
      // A big hit: the trip. Not more than one in 8 s; it lasts about 4.
      const sv = shown(u, 'scram') ? react(u, 'scram') : 0;
      scramGate.update(sv);
      if (scramGate.rises !== scramRises) { scramRises = scramGate.rises; if (now - scramAt > 8) scramAt = now; }
      const sa = now - scramAt;
      scram = sa < 0.15 ? sa / 0.15 : sa < 3 ? 1 : Math.max(0, 1 - (sa - 3) / 1.5);
      base.uScram.value = scram;
      // The full sections: a surge.
      const on = surgeGate.update(shown(u, 'surge') ? react(u, 'surge') : 0);
      surge += (on - surge) * Math.min(1, dt * 1.5);
      base.uSurge.value = surge;
      base.uAlarm.value.copy(cAl);

      const lvl = (id: string) => (shown(u, id) ? react(u, id) : 0);
      const set = (kind: string, level: number, color?: THREE.Color) => { const m = shows[kind]; if (!m) return; m.uniforms.uLevel.value = level; if (color) m.uniforms.uColor.value.copy(color); };
      set('CoreLamp', lvl('core'), cCore);
      set('Dial', lvl('dials'), cCore);
      set('Gauge', lvl('dials'));
      set('Annun', Math.min(1, kv * 0.5 + 0.5), new THREE.Color(1, 0.62, 0.15));
      set('Recorder', 1);
      set('CRT', lvl('crt'), cCrt);
      set('KeyLamp', Math.min(1, 0.5 + lvl('lights') * 0.4));
      set('ClockFace', 1);
      const lightLvl = lvl('lights');
      set('Fluoro', lightLvl, cL);
      set('CapGlow', lvl('hall'), cH);

      // The operators work; with the music they sway and nod (the muzzles dip).
      const dv0 = shown(u, 'crew') ? react(u, 'crew') : 0;
      for (const op of crew) {
        op.g.visible = shown(u, 'crew');
        const b = beatF + op.off;
        op.sway.setEffectiveWeight(Math.min(1, dv0));
        op.nod.setEffectiveWeight(Math.min(1, dv0 * 1.1));
        op.sway.time = (((b % 4) + 4) % 4) / 4 * op.sway.getClip().duration;
        op.nod.time = (((b % 2) + 2) % 2) / 2 * op.nod.getClip().duration;
        op.mixer.update(dt);
      }
      // Gunfire on the hard kicks: one of them, a flash at the muzzle.
      const gv = shown(u, 'gunfire') ? react(u, 'gunfire') : 0;
      fireGate.update(gv);
      if (fireGate.rises !== fireRises && crew.length) {
        fireRises = fireGate.rises;
        const k = Math.floor(Math.random() * crew.length);
        flashes[k].t = now;
      }
      let fl = 0;
      flashes.forEach((f, i) => {
        const age = now - f.t;
        const m = crew[i].muzzle;
        f.s.visible = age < 0.09 && !!m && crew[i].g.visible;
        if (f.s.visible && m) {
          m.getWorldPosition(f.s.position);
          f.s.scale.setScalar(0.35 + Math.random() * 0.25);
          (f.s.material as THREE.SpriteMaterial).color.setRGB(1, 0.75, 0.4).multiplyScalar(3);
          flashLight.position.copy(f.s.position);
          fl = Math.max(fl, 1 - age / 0.09);
        }
      });
      flashLight.intensity = fl * 40;

      // Ceiling spots follow the panels; on the trip they mostly fail.
      ceiling.forEach((s, i) => {
        const f = 0.9 + 0.1 * Math.sin(now * 50 + i) * (hash(Math.floor(now * 9) + i) > 0.9 ? 3 : 0);
        s.color.copy(cL);
        s.intensity = lightLvl * f * 26 * (1 - scram * (i === 4 ? 0.4 : 0.92));
      });
      fill.intensity = 0.12 + lightLvl * 0.15 + scram * 0.1;
      fill.color.copy(cL).lerp(cAl, scram * 0.7);
      // The beacons turn, faster on the trip; they flash on the kick.
      const bv = lvl('beacons');
      beacons.forEach((b, i) => {
        const a = now * (2.2 + scram * 5) + b.phase;
        const dir = tmp.set(Math.cos(a), -0.25, Math.sin(a));
        b.spot.target.position.copy(b.at).add(dir);
        b.spot.color.copy(cB);
        const k = Math.max(bv * 0.6, flash * bv, scram);
        b.spot.intensity = k * 60;
        b.cone.lookAt(tmp.copy(b.at).add(dir));
        (b.cone.material as THREE.MeshBasicMaterial).color.copy(cB);
        (b.cone.material as THREE.MeshBasicMaterial).opacity = k * 0.05;
        (b.halo.material as THREE.SpriteMaterial).color.copy(cB).multiplyScalar(k * (0.6 + 0.4 * Math.max(0, Math.cos(a - Math.atan2(camera.position.z - b.at.z, camera.position.x - b.at.x)))) * 2.5);
        b.halo.scale.setScalar(0.5 + k * 0.4);
      });
      for (const m of beaconMats) { m.emissive.copy(cB); m.emissiveIntensity = 0.3 + Math.max(bv * 0.6, scram) * 2.5; }
      for (const m of az5) { m.emissive.copy(cAl); m.emissiveIntensity = 0.6 + scram * 3 + flash * 0.5; }
      // The fusion core: the low end swells it, the mids spin the rings, the
      // hats spark the streams, the kick throws arcs and a shockwave; it
      // flares on the surge, dies to an ember on the trip and reignites.
      const fv = lvl('fusion');
      const fc = new THREE.Color(); linColour(u.fusion_color.value, fc);
      const low = base.uBands.value.x, midB = base.uBands.value.y, highB = base.uBands.value.z;
      if (wasScram > 0.5 && scram < 0.5) reignite = 1;
      wasScram = scram;
      reignite *= Math.exp(-dt * 2);
      const life = (1 - scram * 0.88) * (0.75 + surge * 0.6);
      swirl += dt * (0.6 + midB * 1.6 + surge) * (1 - scram * 0.9);
      plasmaUni.uTime.value = now; plasmaUni.uSwirl.value = swirl;
      plasmaUni.uColor.value.copy(fc); plasmaUni.uLevel.value = fv * life;
      plasmaUni.uBoil.value = 0.08 + low * 0.14 + surge * 0.12;
      plasmaUni.uFlash.value = Math.max(flash * 0.6, reignite);
      plasma.scale.setScalar(1.7 + low * 0.5 * fv + surge * 0.6 + reignite * 0.8 - scram * 0.9);
      corona.forEach((g, i) => { (g.material as THREE.SpriteMaterial).color.copy(fc).lerp(new THREE.Color(1, 1, 1), i ? 0 : 0.12).multiplyScalar(fv * life * (1 + flash + reignite * 2)); g.scale.setScalar((i ? 15 : 7) * (0.8 + low * 0.4 + surge * 0.3)); });
      rings.forEach((r, i) => {
        r.spin += dt * (0.25 + i * 0.18 + midB * 1.2 + surge * 0.8) * (i % 2 ? -1 : 1) * (1 - scram * 0.85);
        r.g.rotation.z = r.spin;
      });
      ringMat.emissive.copy(fc).multiplyScalar(fv * (0.15 + low * 0.3 + flash * 0.5) * (1 - scram * 0.8));
      streamUni.uTime.value = now; streamUni.uSwirl.value = swirl * 1.5;
      streamUni.uColor.value.copy(fc); streamUni.uLevel.value = fv * life; streamUni.uSpark.value = highB;
      streamUni.uMajor.value = 2.1 + surge * 0.4;
      streamUni.uPx.value = (renderer.domElement.height || 720) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      // On the kick (the alarms' gate): arcs and a shockwave.
      if (kickRises !== arcRise) {
        arcRise = kickRises; arcAt = now; shellAt = now;
        arcEnds.forEach((e, i) => {
          const r = rings[i % 3];
          const a = Math.random() * Math.PI * 2;
          const on = new THREE.Vector3(Math.cos(a) * r.r, Math.sin(a) * r.r, 0).applyEuler(r.g.rotation);
          e.a.copy(CORE).addScaledVector(on.clone().normalize(), plasma.scale.x * 0.9);
          e.b.copy(CORE).add(on);
          e.seed = Math.random() * 100;
        });
      }
      const arcAge = now - arcAt;
      arcs.group.visible = arcAge < 0.3 && fv > 0.01;
      if (arcs.group.visible) {
        const k = (1 - arcAge / 0.3) * fv * 2.5;
        arcEnds.forEach((e, i) => {
          bolt(e.a, e.b, e.seed, now, 30, 0.18, arcPts);
          for (let j = 0; j < SEG; j++) arcs.set(i * SEG + j, arcPts[j], arcPts[j + 1], fc, k * (hash(Math.floor(now * 40) + i) > 0.2 ? 1 : 0.3));
        });
        arcs.done();
      }
      const sa2 = (now - shellAt) / 0.6;
      shell.visible = sa2 < 1 && fv > 0.01;
      if (shell.visible) { shell.scale.setScalar(plasma.scale.x + sa2 * 5); shellUni.uAge.value = sa2; shellUni.uColor.value.copy(fc).multiplyScalar(fv); }

      // The reactor's blue, and the fusion's light, through the window.
      const hv = lvl('hall');
      fusionLight.color.copy(fc).lerp(cH, 0.3);
      fusionLight.intensity = (hv * 80 + fv * life * (180 + low * 160 + flash * 300 + reignite * 800)) * (1 - scram * 0.6);
      fusionLight.distance = 60;
      blueSpill.color.copy(fc).lerp(cH, 0.4); blueSpill.intensity = (hv * 10 + fv * life * (14 + flash * 20)) * (1 + surge);

      // The air.
      const fog = scene.fog as THREE.FogExp2;
      fog.color.copy(cHz).lerp(cAl, scram * 0.25);
      fog.density = shown(u, 'haze') ? 0.006 + react(u, 'haze') * 0.05 : 0.002;
      base.uFog.value.copy(fog.color); base.uFogD.value = fog.density;
      const dv = lvl('dust');
      (dust.material as THREE.PointsMaterial).opacity = Math.min(1, dv) * 0.6;
      dust.visible = dv > 0.01;
      const dp = dgeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < N; i++) {
        let y = dp.getY(i) + dt * (0.03 + hash(i) * 0.05);
        if (y > 4.2) y = 0;
        dp.setXYZ(i, dp.getX(i) + Math.sin(now * 0.3 + i) * dt * 0.05, y, dp.getZ(i));
      }
      dp.needsUpdate = true;
      bloom.strength = 0.25 + react(u, 'bloom') * 0.5 + scram * 0.2;

      // The camera. glTF axes: the board is at z -6.5, the consoles at z -2.4..-2.9.
      const view = option(u, 'view', VIEWS.length);
      const orbit = u.iCamOrbit.value as number;
      const dd = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(20, (u.iCamFov.value as number) || 45));
      if (view === 1) { camera.position.set(Math.sin(t * 0.07 + orbit) * 0.6, 2.4 + hgt * 0.5, -6.5 + 2.2 * dd); look.set(Math.sin(t * 0.07 + orbit) * 0.3, 2.38, -6.5); }
      else if (view === 2) { const s = (t * 0.03 + orbit) % 1; camera.position.set(Math.sin(s * Math.PI * 2) * 3.5, 1.65 + hgt * 0.5, 5.5 - s * 7 * dd); look.set(Math.sin(s * Math.PI * 2 + 0.6) * 2, 1.9, -6.5); }
      else if (view === 3) { const a = 0.7 + Math.sin(t * 0.04 + orbit) * 0.25; camera.position.set(Math.sin(a) * 9 * dd, 3.9 + hgt * 0.3, 1.5 + Math.cos(a) * 5 * dd); look.set(0, 1.4, -3.5); }
      else if (view === 4) { camera.position.set(-9.2, 1.95 + hgt * 0.4, 0.2 + Math.sin(t * 0.05) * 0.8); look.set(-25, 1.2, -1 + Math.sin(t * 0.04) * 2); }
      else if (view === 6) {
        // In the hall, circling the core on the window's side, the far wall behind it.
        const a = Math.sin(t * 0.06 + orbit) * 1.0;
        camera.position.set(-25 + Math.cos(a) * 10 * dd, 3.6 + hgt * 2 + Math.sin(t * 0.09) * 1.5, -1 + Math.sin(a) * 10 * dd);
        look.set(-25, 3.0, -1);
      }
      else if (view === 5) { camera.position.set(Math.sin(t * 0.05 + orbit) * 6.5, 1.7 + hgt * 0.5, -3.4 * dd); look.set(Math.sin(t * 0.05 + orbit) * 6.5 * 0.8, 2.2, -6.5); }
      else { camera.position.set(1.05 + Math.sin(t * 0.11) * 0.08, 1.9 + hgt * 0.5, -1.15 + 0.6 * (dd - 1)); look.set(-0.2, 1.7, -6.5); } // over the middle operator's right shoulder
      camera.lookAt(look);
      camera.updateProjectionMatrix();

      const lens = shown(u, 'lens') ? react(u, 'lens') : 0;
      const src: [THREE.Vector3, THREE.Color, number][] = [
        [new THREE.Vector3(0, 2.38, -6.45), cCore, lvl('core') * (0.4 + surge)],
        [beacons[0].at, cB, Math.max(flash, scram) * bv],
        [beacons[1].at, cB, Math.max(flash, scram) * bv],
        [CORE, cH, (hv * 0.3 + lvl('fusion')) * (0.4 + surge + flash * 0.5) * (1 - scram * 0.8)],
      ];
      src.forEach(([p, c, k], i) => { shafts[i].pos.copy(p); shafts[i].color.copy(c); shafts[i].k = k; });
      cineOpts = {
        ao: shown(u, 'ao') ? react(u, 'ao') : 0,
        focus: camera.position.distanceTo(look) * 0.6,
        aperture: shown(u, 'focus') ? react(u, 'focus') : 0,
        lens: lens * 0.6, shafts: lens * 0.8, lights: shafts, clear: new THREE.Color(0, 0, 0),
      };
    },
    render(r, rt) {
      cinema.render(r, rt, cineOpts);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      bloom.setSize(W, H);
      cinema.setSize(W, H);
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  return runtime;
}

export const reaktor: ShaderDef = {
  id: 'reaktor',
  name: 'Reaktor',
  description:
    'A scene shader: a Soviet reactor\'s unit control room at night, the music running the plant. The core map a disc of lamps showing the spectrum, a ring across it on the kick; ' +
    'rod dials, annunciators in Cyrillic, gauges, chart recorders, green CRTs; a power surge for the full sections, a SCRAM on the big hits. Materials: Poly Haven (CC0).',
  bufferShader: sceneBuffer('Reaktor', 'scene-reaktor.ts'),
  imageShader: sovietImage(imageHead),
  scene: { url: 'scenes/reaktor.glb', setup: setupReaktor },
  palettes: [
    { name: 'Night Shift', colors: { core: '#fff2d8', alarm: '#ff1a0a', lights: '#e8f4ff', crt: '#5aff8a', beacons: '#ff2010', hall: '#3a7aff', haze: '#0a0d10', fusion: '#8ac4ff' } },
    { name: 'Cherenkov', colors: { core: '#8ac8ff', alarm: '#ff2a4a', lights: '#c8dcff', crt: '#7ad8ff', beacons: '#ff3050', hall: '#2a6aff', haze: '#060a14', fusion: '#6aa8ff' } },
    { name: 'Amber Console', colors: { core: '#ffc070', alarm: '#ff3a10', lights: '#ffe0b0', crt: '#ffb040', beacons: '#ff5a10', hall: '#4a8aff', haze: '#120c06', fusion: '#ff9a4a' } },
    { name: 'Meltdown', colors: { core: '#ff6a3a', alarm: '#ff0a0a', lights: '#ffb0a0', crt: '#ff5a3a', beacons: '#ff0a0a', hall: '#ff3a1a', haze: '#140404', fusion: '#ff4a2a' } },
    { name: 'Isotope', colors: { core: '#b8ff7a', alarm: '#ff2a8a', lights: '#e0ffe0', crt: '#9aff3a', beacons: '#ff2a8a', hall: '#3affb0', haze: '#061208', fusion: '#7aff9a' } },
  ],
  elements: [
    { id: 'view', name: 'View', description: 'Over an operator\'s shoulder, close on the core map, a walk through the room, high in the corner, through the window to the reactor hall, drifting along the board, or in the hall circling the fusion core.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / VIEWS.length, canHide: false, defaultVisible: true, options: VIEWS },
    { id: 'core', name: 'Core Map', description: 'The disc of channel lamps as the spectrum, low in the middle, high at the rim; the control rods\' lamps green. Its colour, and how much lights.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.85, canHide: true, defaultVisible: true, defaultColor: '#fff2d8' },
    { id: 'dials', name: 'Rod Dials', description: 'The rod position dials and the gauges, their needles following the bands.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.9, canHide: true, defaultVisible: true },
    { id: 'alarm', name: 'Alarms', description: 'On the kick (past 0.75): a ring across the core map, alarm tiles flashing up, the beacons. The alarm colour.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#ff1a0a' },
    { id: 'scram', name: 'SCRAM', description: 'A big hit (the snare past 0.8) trips the reactor: every alarm red, the rods in (needles down, core map dark), the lights to emergency, the beacons spinning. Not more than one in 8 s.', defaultBand: 'sig2', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'surge', name: 'Power Surge', description: 'The full sections (the signal past 0.65, held 1.5 s): the core map brightens, the dials climb, the reactor hall glows.', defaultBand: 'mid', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'lights', name: 'Ceiling Lights', description: 'The fluorescent panels: colour and level; a few flicker, more with the hats.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.7, canHide: true, defaultVisible: true, defaultColor: '#e8f4ff' },
    { id: 'crt', name: 'Screens', description: 'The consoles\' CRTs: figures and the spectrum, in their phosphor colour.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.8, canHide: true, defaultVisible: true, defaultColor: '#5aff8a' },
    { id: 'beacons', name: 'Beacons', description: 'The red beacons turning on the board and the back wall; they flash on the kick.', defaultBand: 'sig1', defaultAmount: 0.5, defaultLevel: 0.2, canHide: true, defaultVisible: true, defaultColor: '#ff2010' },
    { id: 'fusion', name: 'Fusion Core', description: 'The ball of plasma in its rings over the reactor: swelling with the low end, its rings spinning with the mids, its streams sparking with the hats; arcs and a shockwave on the kick, a flare on the surge, an ember on the SCRAM. Its colour.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.8, canHide: true, defaultVisible: true, defaultColor: '#8ac4ff' },
    { id: 'hall', name: 'Reactor Hall', description: 'The blue from between the reactor\'s caps, through the window; up with the low end and the surges.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#3a7aff' },
    { id: 'crew', name: 'Operators', description: 'The scientists at the consoles, machine guns for heads: from working to swaying and nodding with the beat (the muzzles dip). Hide to empty the room.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.25, canHide: true, defaultVisible: true },
    { id: 'gunfire', name: 'Gunfire', description: 'A muzzle flash from one of the operators\' heads on the hard kicks (past 0.85).', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'haze', name: 'Haze', description: 'The air: its colour and how thick.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.25, canHide: true, defaultVisible: true, defaultColor: '#0a0d10' },
    { id: 'dust', name: 'Dust', description: 'Dust hanging in the light.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    ...cinemaElements(),
    { id: 'grade', name: 'Grade', description: 'Colour, Cold (drained, blue in the shadows), or Noir (black and white, hard).', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / GRADES.length, canHide: false, defaultVisible: true, options: GRADES },
    { id: 'grain', name: 'Grain', description: 'Film grain.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: false, defaultVisible: true },
  ],
};
