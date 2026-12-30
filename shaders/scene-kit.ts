/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import * as THREE from 'three';

/* Small shared pieces for the scene shaders. */

export type Uniforms = Record<string, { value: any }>;

/** Linear colour from a uniform holding sRGB 0..1, as the colour elements do. */
export function linColour(v: THREE.Vector3, out: THREE.Color): THREE.Color {
  return out.setRGB(v.x, v.y, v.z, THREE.SRGBColorSpace);
}

export const hash = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};

export const react = (u: Uniforms, id: string) => Math.max(0, (u[`${id}_react`]?.value as number) ?? 0);
export const shown = (u: Uniforms, id: string) => ((u[`${id}_visible`]?.value as number) ?? 1) > 0.5;

/** A sharp pulse on each beat, scaled by the camera's react amount. */
export function beatPulse(u: Uniforms): number {
  return Math.pow(Math.sin(((u.iBeat.value as number) % 1) * Math.PI * 2) * 0.5 + 0.5, 6) * (u.iCamReact.value as number);
}

/** Which option a menu element is on. */
export function option(u: Uniforms, id: string, count: number): number {
  return Math.floor((Math.min(1.999, Math.max(0, react(u, id))) * count) / 2);
}

/** A closed Catmull-Rom loop through points; `s` is in points, any value. */
export function loopPoint(pts: number[][], s: number, out: THREE.Vector3): THREE.Vector3 {
  const n = pts.length;
  const i = Math.floor(s);
  const f = s - i;
  const p = (k: number) => pts[(((i + k) % n) + n) % n];
  const a = p(-1), b = p(0), c = p(1), d = p(2);
  const f2 = f * f, f3 = f2 * f;
  const w0 = -0.5 * f3 + f2 - 0.5 * f;
  const w1 = 1.5 * f3 - 2.5 * f2 + 1;
  const w2 = -1.5 * f3 + 2 * f2 + 0.5 * f;
  const w3 = 0.5 * f3 - 0.5 * f2;
  return out.set(
    a[0] * w0 + b[0] * w1 + c[0] * w2 + d[0] * w3,
    a[1] * w0 + b[1] * w1 + c[1] * w2 + d[1] * w3,
    a[2] * w0 + b[2] * w1 + c[2] * w2 + d[2] * w3,
  );
}

/**
 * Walks a camera round a loop, looking ahead. The look direction is slewed,
 * so where the path doubles back the walker turns round instead of snapping.
 */
export class Walker {
  private dir = new THREE.Vector3(0, 0, 1);
  private want = new THREE.Vector3();
  private ahead = new THREE.Vector3();
  private lastT = -1;
  constructor(private pts: number[][]) {}
  place(camera: THREE.Camera, s: number, t: number, pitch = -0.08, lookAhead = 2.5) {
    loopPoint(this.pts, s, camera.position);
    loopPoint(this.pts, s + lookAhead, this.ahead);
    this.want.subVectors(this.ahead, camera.position);
    this.want.y = 0;
    if (this.want.lengthSq() < 1e-6) this.want.copy(this.dir);
    this.want.normalize();
    const gap = this.lastT < 0 ? 1 : Math.abs(t - this.lastT);
    this.lastT = t;
    // Turn at a walker's pace; after a cut or a pause, land facing the right way.
    const k = gap > 0.25 ? 1 : 1 - Math.exp(-gap * 2.2);
    this.dir.lerp(this.want, k);
    if (this.dir.lengthSq() < 1e-4) this.dir.copy(this.want);
    this.dir.normalize();
    this.ahead.copy(camera.position).add(this.dir).setY(camera.position.y + pitch);
    camera.lookAt(this.ahead);
  }
}

const dustVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uSize;
uniform float uRise;
uniform vec3 uBoxMin;
uniform vec3 uBoxSize;
varying float vA;
void main(){
  vec3 p = position;
  p.x += sin(uTime * 0.13 + aSeed * 30.0) * 0.25;
  p.z += cos(uTime * 0.11 + aSeed * 23.0) * 0.25;
  // Rising motes wrap from the top of the box back to the bottom.
  p.y = uBoxMin.y + mod(p.y - uBoxMin.y + uTime * uRise * (0.5 + aSeed), uBoxSize.y);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (0.5 + aSeed) / max(-mv.z, 0.25);
  gl_Position = projectionMatrix * mv;
  vA = (0.35 + 0.65 * fract(aSeed * 91.7)) * (0.6 + 0.4 * sin(uTime * (0.8 + aSeed) + aSeed * 40.0));
}`;
const dustFragment = /* glsl */ `
uniform vec3 uColor;
varying float vA;
void main(){
  float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(uColor * a * vA, 1.0);
}`;

/** Additive motes filling a box: dust, embers or steam, by size and rise. */
export function makeMotes(box: THREE.Box3, count: number) {
  const size = box.getSize(new THREE.Vector3());
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = box.min.x + hash(i * 1.1) * size.x;
    pos[i * 3 + 1] = box.min.y + hash(i * 2.3) * size.y;
    pos[i * 3 + 2] = box.min.z + hash(i * 3.7) * size.z;
    seed[i] = hash(i * 5.9);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = {
    uTime: { value: 0 },
    uSize: { value: 10 },
    uRise: { value: 0 },
    uColor: { value: new THREE.Color() },
    uBoxMin: { value: box.min.clone() },
    uBoxSize: { value: size },
  };
  const points = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: dustVertex, fragmentShader: dustFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  points.frustumCulled = false;
  return { points, uniforms };
}

/** The placeholder Buffer A of a scene shader. */
export const sceneBuffer = (name: string, file: string) => `
// ${name} is a scene shader: Buffer A is the GLB scene, rendered in three.js
// (shaders/${file}). Edit the image pass to regrade it.
precision highp float;
varying vec2 vUv;
void main(){ gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }
`;

/** GLSL shared by the scene image passes. */
export const imageHead = `
precision highp float;
varying vec2 vUv;
uniform vec3 iResolution;
uniform float iTime;
uniform sampler2D iChannel0;
vec3 aces(vec3 x){
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float grain(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + iTime) * 43758.5453); }
// FXAA (after Timothy Lottes), on the scene's light: edges found on a
// tone-mapped luma, then blended along them. Smooths what the samples miss.
float fxaaL(vec3 c){ c = max(c, 0.0); return dot(c / (1.0 + c), vec3(0.299, 0.587, 0.114)); }
vec3 fxaaHDR(sampler2D t, vec2 uv){
  vec2 rcp = 1.0 / iResolution.xy;
  vec3 cM = texture2D(t, uv).rgb;
  float lNW = fxaaL(texture2D(t, uv + vec2(-1.0, -1.0) * rcp).rgb), lNE = fxaaL(texture2D(t, uv + vec2(1.0, -1.0) * rcp).rgb);
  float lSW = fxaaL(texture2D(t, uv + vec2(-1.0, 1.0) * rcp).rgb), lSE = fxaaL(texture2D(t, uv + vec2(1.0, 1.0) * rcp).rgb);
  float lM = fxaaL(cM);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(0.03, lMax * 0.125)) return cM;
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), vec2(-8.0), vec2(8.0)) * rcp;
  vec3 a = 0.5 * (texture2D(t, uv - dir / 6.0).rgb + texture2D(t, uv + dir / 6.0).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture2D(t, uv - dir * 0.5).rgb + texture2D(t, uv + dir * 0.5).rgb);
  float lB = fxaaL(b);
  return (lB < lMin || lB > lMax) ? a : b;
}
`;

/* ------------------------------- Beams -------------------------------- */

// Additive laser light. Round beams (instanced cylinders) are brightest along
// the middle and soft at the edge; flat ones (the fans) are lit evenly. Both
// fade out close to the camera, where a beam would fill the screen as a slab.
const beamVertex = /* glsl */ `
#ifndef USE_INSTANCING_COLOR
uniform vec3 uColor;
#endif
varying vec3 vC;
varying float vFade;
varying float vEdge;
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = m * instanceMatrix;
  #endif
  vec4 mv = viewMatrix * (m * vec4(position, 1.0));
  #ifdef USE_INSTANCING_COLOR
  vC = instanceColor;
  #else
  vC = uColor;
  #endif
  vFade = smoothstep(0.9, 3.2, -mv.z);
  vec3 nv = normalize(mat3(viewMatrix) * (mat3(m) * normal));
  vEdge = abs(dot(nv, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;
const beamFragment = /* glsl */ `
uniform float uSharp;
varying vec3 vC;
varying float vFade;
varying float vEdge;
void main(){
  float e = uSharp > 0.0 ? pow(vEdge, uSharp) : 1.0;
  gl_FragColor = vec4(vC * vFade * e, 1.0);
}`;
export function beamMaterial(sharp: number) {
  return new THREE.ShaderMaterial({
    vertexShader: beamVertex, fragmentShader: beamFragment,
    uniforms: { uSharp: { value: sharp }, uColor: { value: new THREE.Color() } },
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
}

/**
 * Laser beams: thin additive cylinders, a bright core and a soft halo, as two
 * instanced meshes. set() places beam i from a to b at a colour (HDR).
 */
export function makeBeams(count: number, core = 0.011, halo = 0.03) {
  const geo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  const cores = new THREE.InstancedMesh(geo, beamMaterial(0.6), count);
  const halos = new THREE.InstancedMesh(geo, beamMaterial(2.5), count);
  for (const m of [cores, halos]) {
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color());
    m.instanceColor!.setUsage(THREE.DynamicDrawUsage);
  }
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const c = new THREE.Color();
  return {
    group: new THREE.Group().add(halos, cores),
    set(i: number, a: THREE.Vector3, b: THREE.Vector3, colour: THREE.Color, k: number) {
      dir.subVectors(b, a);
      const len = dir.length();
      mid.addVectors(a, b).multiplyScalar(0.5);
      q.setFromUnitVectors(up, dir.multiplyScalar(1 / Math.max(len, 1e-6)));
      cores.setMatrixAt(i, m4.compose(mid, q, s.set(core, len, core)));
      halos.setMatrixAt(i, m4.compose(mid, q, s.set(halo, len, halo)));
      cores.setColorAt(i, c.copy(colour).multiplyScalar(k));
      halos.setColorAt(i, c.copy(colour).multiplyScalar(k * 0.12));
    },
    done() {
      for (const m of [cores, halos]) {
        m.instanceMatrix.needsUpdate = true;
        m.instanceColor!.needsUpdate = true;
      }
    },
  };
}

/* ------------------------------ Switches ------------------------------ */

/**
 * A laser's switch: on while the signal is over the threshold, held a moment
 * so it does not chatter, snapping on and fading off fast. `rises` counts the
 * times it came on, and `since` is how long ago it last did. It keeps wall
 * time, not the scene's clock, which slows when the music is quiet: a laser
 * should snap with the sound.
 */
export function makeGate(threshold: number, hold = 0.12) {
  let level = 0, heldUntil = -1, wasOn = false, rises = 0, onAt = 0, last = -1;
  return {
    update(v: number): number {
      const t = performance.now() / 1000;
      const dt = last < 0 ? 0 : Math.min(0.1, t - last);
      last = t;
      if (v > threshold) heldUntil = t + hold;
      const on = t < heldUntil;
      if (on && !wasOn) { rises++; onAt = t; }
      wasOn = on;
      level = on ? 1 : level * Math.exp(-dt * 14);
      return level;
    },
    get rises() { return rises; },
    get level() { return level; },
    since() { return performance.now() / 1000 - onAt; },
  };
}

/* ------------------------------- Bolts -------------------------------- */

/** Smooth 1D noise in -1..1. */
export function wob(x: number) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return (hash(i) * 2 - 1) * (1 - u) + (hash(i + 1) * 2 - 1) * u;
}

/**
 * A jagged bolt from a to b: points along the line, pushed sideways by noise
 * that is zero at both ends and widest in the middle, re-rolled `crackle`
 * times a second. Writes SEG+1 points into out.
 */
export function bolt(a: THREE.Vector3, b: THREE.Vector3, seed: number, t: number, crackle: number, jag: number, out: THREE.Vector3[], sag = 0) {
  const n = out.length - 1;
  const d = new THREE.Vector3().subVectors(b, a);
  const len = d.length();
  const side = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0));
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const up = new THREE.Vector3().crossVectors(side, d).normalize();
  const k = Math.floor(t * crackle);
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    const env = Math.sin(Math.PI * s);
    // Two octaves of jag, re-rolled each crackle step.
    const j1 = wob(s * 5 + seed * 13 + k * 3.7) + wob(s * 13 + seed * 7 + k * 5.1) * 0.45;
    const j2 = wob(s * 5 + seed * 29 + k * 2.3 + 40) + wob(s * 13 + seed * 3 + k * 4.3 + 40) * 0.45;
    out[i].copy(a).addScaledVector(d, s)
      .addScaledVector(side, j1 * env * len * jag)
      .addScaledVector(up, j2 * env * len * jag - sag * env * len);
  }
}
