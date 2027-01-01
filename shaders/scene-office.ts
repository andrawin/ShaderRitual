/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Model: "office is old abandoned FREE" by dasy444
 * https://sketchfab.com/3d-models/office-is-old-abandoned-free-3977a108b2304b85a698f3dda1777015
 * licensed CC-BY-4.0 (tools/source/office-license.txt). Prepared for this scene by
 * tools/prep-office.py. Surfaces from Poly Haven, CC0 (tools/pack-layers.py).
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { Cinema, Mirror, type CinemaLight } from './soviet-cinema';
import { Haze, aoElement, hdImageHead, lensElement, loadLayers, noiseTexture, remaster } from './hd-kit';
import { beatPulse, hash, imageHead, linColour, makeGate, option, react, sceneBuffer, shown } from './scene-kit';

/*
 * "Overtime" — a scene shader: an abandoned office at night, still working.
 *
 * The furniture is a photoscanned wreck: two long desks of dead CRTs, chairs,
 * rubble, rubbish. tools/prep-office.py cut each monitor's glass out as its own
 * surface with its own 0..1 UV and an index, so here every screen can be its own
 * thing. The room round it is built here: peeling painted walls, a vinyl floor
 * gone to concrete with puddles that mirror the room, a suspended ceiling half
 * of which has come down, and real blinds, slat by slat, in both windows.
 *
 *   - the intact screens power on and off at random, and show static, lines
 *     of scrolling text, or a roll bar and cursor — or, while Screen & Camera
 *     is running, the live camera feed, in phosphor;
 *   - the smashed screens sputter glitch noise through their cracks;
 *   - fluorescent tubes buzz and drop out, one of them dying at the end of its
 *     cable, throwing sparks; all of them kick on the beat, and cast shadows;
 *   - moonlight comes through the blinds in slats, across the floor and
 *     through the haze;
 *   - the camera walks the aisle, watches from a security camera in a corner
 *     (the image pass turns that into CCTV), or stands in the middle turning
 *     to look at the desks.
 *
 * Elements:
 *   route   -> Walk, CCTV or Survey
 *   screens -> phosphor colour; how many screens are on, and how bright
 *   window  -> the capture projected on the blinds
 *   feed    -> how many of the intact screens show the camera, when it runs
 *   tubes   -> the fluorescent light: colour, and how hard it burns
 *   moon    -> the light through the blinds
 *   dust    -> the motes in the air
 *   haze    -> fog colour and density
 *   sparks  -> the dying tube's, on the hard hits
 *   wet     -> the puddles
 *   bloom   -> how far the light spills
 *   lens, ao -> the finish
 */

const ROUTES = ['Walk', 'CCTV', 'Survey'];

const screenVertex = /* glsl */ `
attribute vec2 screenId;
varying vec2 vUv;
varying float vId;
varying float vKind;
varying vec3 vWP;
varying vec3 vWN;
void main(){
  vWP = (modelMatrix * vec4(position, 1.0)).xyz;
  vWN = mat3(modelMatrix) * normal;
  vUv = uv;
  vId = screenId.x;
  // glTF flips V on the way out of Blender, so the kind written as 0/1 in
  // TEXCOORD_1.y arrives as 1/0.
  vKind = 1.0 - screenId.y;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
}`;

const screenFragment = /* glsl */ `
uniform float uTime;
uniform float uOn;
uniform float uBright;
uniform float uFeed;
uniform float uFlash;
uniform vec3 uGlow;
uniform sampler2D uCap;
uniform float uCapOn;
uniform float uCapAspect;
uniform float uCapMirror;
uniform samplerCube tRoom;
uniform vec3 uTubeC;
varying vec2 vUv;
varying float vId;
varying float vKind;
varying vec3 vWP;
varying vec3 vWN;

float h1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main(){
  vec2 c = vUv - 0.5;
  vec2 uv = 0.5 + c * (1.0 + 0.09 * dot(c, c));   // the tube's bulge
  float t = uTime;
  float id = vId;

  // Power: each screen is on or off, re-rolled every few seconds on its own
  // clock; uOn sets the share that are on.
  float epoch = floor(t * 0.22 + h1(id) * 4.0);
  float on = step(1.0 - uOn, h1(id * 7.3 + epoch));
  // A screen in its first half-second on flickers as it warms up.
  float warm = fract(t * 0.22 + h1(id) * 4.0) * 4.5;
  on *= mix(step(0.4, h2(vec2(id, floor(t * 20.0)))), 1.0, smoothstep(0.1, 0.5, warm));

  vec3 col;
  if(vKind > 0.5){
    // Smashed: glitch static through the cracks, sputtering.
    float row = floor(uv.y * 40.0);
    float g = h2(vec2(row, floor(t * 24.0)));
    vec2 q = uv + vec2((g - 0.5) * 0.2 * step(0.8, g), 0.0);
    float n = h2(floor(q * vec2(160.0, 120.0)) + floor(t * 30.0));
    float band = 0.35 + 0.65 * step(0.5, h2(vec2(row, floor(t * 6.0))));
    col = mix(uGlow, vec3(1.0), 0.35) * n * n * 1.5 * band;
    on *= step(0.35, h2(vec2(id, floor(t * 11.0))));
  } else if(uCapOn > 0.5 && h1(id * 3.1 + 1.7) < uFeed){
    // The live camera, cropped to fill a 4:3 tube, in phosphor.
    vec2 cu = uv - 0.5;
    float r = (4.0 / 3.0) / max(uCapAspect, 0.001);
    cu = cu * (r > 1.0 ? vec2(1.0, 1.0 / r) : vec2(r, 1.0)) + 0.5;
    if(uCapMirror > 0.5) cu.x = 1.0 - cu.x;
    float tear = step(0.975, h2(vec2(floor(uv.y * 30.0), floor(t * 10.0))));
    cu.x += tear * 0.05;
    vec3 cam = texture2D(uCap, cu).rgb;
    float l = dot(cam, vec3(0.299, 0.587, 0.114));
    col = mix(uGlow * l * 0.9, cam * 0.6, 0.3);
    on = 1.0;   // a screen showing the feed stays on
  } else {
    // Idle: static, scrolling text, or a roll bar with a cursor.
    float mode = floor(h1(id * 5.7 + floor(t * 0.08 + h1(id))) * 3.0);
    if(mode < 0.5){
      float n = h2(floor(uv * vec2(200.0, 150.0)) + floor(t * 30.0));
      col = uGlow * mix(0.15, 0.9, n);
    } else if(mode < 1.5){
      float y = uv.y * 16.0 + t * 1.8;
      float line = floor(y);
      float len = h2(vec2(line, id));
      float chars = step(0.3, h2(vec2(floor(uv.x * 42.0), line)));
      float inRow = step(0.25, fract(y)) * step(fract(y), 0.8);
      float txt = chars * inRow * step(uv.x, 0.08 + len * 0.85) * step(0.06, uv.x);
      col = uGlow * (0.05 + txt * 1.1);
    } else {
      float bar = smoothstep(0.0, 0.2, fract(uv.y - t * 0.12)) * 0.5;
      float cursor = step(0.5, fract(t * 1.5)) * step(abs(uv.x - 0.13), 0.03) * step(abs(uv.y - 0.8), 0.035);
      col = uGlow * (0.1 + bar * 0.25 + cursor * 1.5);
    }
  }

  // Scanlines, and the dots of phosphor when close enough to count them.
  vec2 w = fwidth(uv);
  col *= mix(0.68 + 0.32 * sin(uv.y * 760.0), 0.78, smoothstep(0.0012, 0.004, w.y));
  vec3 tri = 0.55 + 0.9 * smoothstep(0.2, 0.6, 0.5 + 0.5 * cos(6.2831 * (uv.x * 300.0 + vec3(0.0, 0.333, 0.667))));
  col *= mix(tri, vec3(0.95), smoothstep(0.0006, 0.0018, w.x));
  // A slow bar of brightness rolling down, as a camera sees a tube.
  col *= 0.88 + 0.24 * smoothstep(0.25, 0.0, abs(fract(uv.y + t * 0.23 + id) - 0.5));
  float edge = smoothstep(0.0, 0.05, uv.x) * smoothstep(1.0, 0.95, uv.x)
             * smoothstep(0.0, 0.05, uv.y) * smoothstep(1.0, 0.95, uv.y);
  // The glass: dusty, curved, with the room in it.
  vec3 N = normalize(vWN), V = normalize(cameraPosition - vWP);
  if (dot(N, V) < 0.0) N = -N;
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  N = normalize(N + T * c.x * 0.5 + vec3(0.0, c.y * 0.5, 0.0));
  float f = 0.05 + 0.95 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  vec3 R = reflect(-V, N);
  vec3 room = textureCube(tRoom, vec3(-R.x, R.yz)).rgb;
  float dust = 0.6 + 0.4 * h2(floor(uv * 90.0));
  vec3 glass = vec3(0.006, 0.007, 0.008) + room * f * 1.2 + uTubeC * 0.012 * dust;
  gl_FragColor = vec4(glass + col * uBright * (1.0 + uFlash) * on * edge, 1.0);
}`;

const dustVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uPx;
uniform vec3 uColor;
uniform vec3 uMoonC;
uniform mat4 uMoonM[2];
uniform sampler2D tBlind;
varying vec3 vC;
void main(){
  vec3 p = position;
  p.x += sin(uTime * 0.13 + aSeed * 30.0) * 0.25;
  p.y += sin(uTime * 0.07 + aSeed * 17.0) * 0.3;
  p.z += cos(uTime * 0.11 + aSeed * 23.0) * 0.25;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = max(-mv.z, 0.05), s = uPx * (0.0022 + 0.0022 * aSeed) / d;
  gl_PointSize = clamp(s, 1.6, 14.0);
  gl_Position = projectionMatrix * mv;
  // Lit by the tubes a little, and by the moon only where a shaft of it falls.
  vec3 c = uColor;
  for (int i = 0; i < 2; i++) {
    vec4 q = uMoonM[i] * vec4(p, 1.0);
    vec2 uv = q.xy / q.w;
    if (q.w > 0.0 && all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) c += uMoonC * textureLod(tBlind, uv, 1.0).r * (i == 0 ? 1.0 : 0.4);
  }
  // Twinkle as a mote turns in the light.
  vC = c * (0.35 + 0.65 * fract(aSeed * 91.7)) * (0.5 + 0.5 * sin(uTime * (0.8 + aSeed) + aSeed * 40.0)) * min(1.0, s * s / 3.0) * smoothstep(0.15, 0.6, d);
}`;
const dustFragment = /* glsl */ `
varying vec3 vC;
void main(){
  float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(vC * a, 1.0);
}`;

const sparkVertex = /* glsl */ `
attribute vec4 aV;       // velocity, seed
uniform float uAge;
uniform float uPx;
uniform vec3 uFrom;
varying float vK;
void main(){
  float life = 0.35 + 0.9 * aV.w, k = uAge / life;
  float t = uAge;
  vec3 p = uFrom + aV.xyz * t * (1.0 - 0.25 * k) + vec3(0.0, -4.9 * t * t, 0.0);
  // Off the floor once, with less of everything.
  if (p.y < 0.03) { p.y = 0.03 + abs(p.y) * 0.18; }
  vK = k < 1.0 && uAge > 0.0 ? 1.0 - k : 0.0;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(uPx * 0.006 / max(-mv.z, 0.1), 1.5, 12.0);
  gl_Position = vK > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
}`;
const sparkFragment = /* glsl */ `
varying float vK;
void main(){
  float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(mix(vec3(6.0, 1.2, 0.2), vec3(12.0, 9.0, 6.0), vK) * a * vK, 1.0);
}`;

/** The light hanging in the room: the tubes' glow, and the moon in slats. */
const air = /* glsl */ `
uniform vec3 uTube[6];
uniform float uTubeK[6];
uniform vec3 uTubeC;
uniform vec3 uGlowP[6];
uniform vec3 uGlowC;
uniform vec3 uHazeC;
uniform float uDens;
uniform vec3 uMoonC;
uniform mat4 uMoonM[2];
uniform sampler2D tBlind;
uniform sampler2D tNoise;
uniform float uTime;
vec4 air(vec3 p, vec3 dir){
  float n = texture2D(tNoise, p.xz * 0.11 + vec2(uTime * 0.006, p.y * 0.17)).r * 0.6 + texture2D(tNoise, p.zy * 0.27 - uTime * 0.008).g * 0.6;
  float d = uDens * (0.45 + n) * (1.0 + 0.5 * smoothstep(1.2, 0.0, p.y));
  vec3 s = uHazeC * 0.35;
  for (int i = 0; i < 6; i++) {
    vec3 q = p - uTube[i];
    // Tubes run along z: nearest point on the tube.
    q.z = sign(q.z) * max(abs(q.z) - 0.6, 0.0);
    float r2 = dot(q, q);
    s += uTubeC * uTubeK[i] * (0.35 + 0.65 * smoothstep(0.2, -0.5, q.y / sqrt(r2 + 1e-4))) / (0.12 + r2) * 0.10;
    vec3 g = p - uGlowP[i];
    s += uGlowC / (0.1 + dot(g, g)) * 0.022;
  }
  for (int i = 0; i < 2; i++) {
    vec4 q = uMoonM[i] * vec4(p, 1.0);
    vec2 uv = q.xy / q.w;
    if (q.w > 0.0 && all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) s += uMoonC * textureLod(tBlind, uv, 1.0).r * (i == 0 ? 1.0 : 0.3);
  }
  return vec4(s * d, d * 0.55);
}`;

/** The blinds as the light sees them: slats, some slipped, some gone. */
const SLATS = 34;
const slatState = (w: number, i: number) => {
  const h = hash(i * 3.7 + w * 91.3);
  return { gone: h > 0.93, tilt: h < 0.1 ? (hash(i * 7.1 + w) - 0.5) * 0.35 : (hash(i * 1.9 + w * 5) - 0.5) * 0.012, turn: 0.55 + (hash(i * 5.3 + w * 3) - 0.5) * 0.25 };
};
function blindCookie(count: number, cover: number) {
  const W = 512, H = 512, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  // The opening takes the middle of the cookie: 3.08 m by 2 m in a 4.4 m square.
  const s = W / 4.4, x0 = W / 2 - 1.54 * s, y0 = H / 2 - 1.0 * s, w = 3.08 * s, h = 2.0 * s;
  g.fillStyle = '#fff'; g.fillRect(x0, y0, w, h);
  g.fillStyle = '#000';
  for (let i = 0; i < count; i++) {
    const st = slatState(0, i);
    if (st.gone) continue;
    g.save();
    g.translate(x0, y0 + h - ((i + 0.5) / count) * h);
    g.rotate(-st.tilt);
    g.fillRect(-4, (-h / count) * cover * 0.5, w + 8, (h / count) * cover);
    g.restore();
  }
  // The frame's bars.
  for (const k of [0, 0.5, 1]) g.fillRect(x0 + w * k - 3, y0 - 4, 6, h + 8);
  g.fillRect(x0 - 4, y0 + h * 0.64, w + 8, 5);
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

async function setupOffice(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  const scene = new THREE.Scene();
  const L = await loadLayers('scenes/hd', ['peeling_painted_wall', 'damaged_concrete_floor', 'ceiling_interior', 'rusty_painted_metal', 'plastered_wall'], 8);
  const noise = noiseTexture();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.add(root);
  root.updateMatrixWorld(true);

  // The room, in the file's own metres.
  const X0 = -3.92, X1 = 3.07, Z0 = -3.95, Z1 = 4.12, CEIL = 3.05, TOP = 3.75;
  const cx = (X0 + X1) / 2, cz = (Z0 + Z1) / 2, halfX = (X1 - X0) / 2, halfZ = (Z1 - Z0) / 2;
  const WIN = { x0: -2.02, x1: 1.06, y0: 1.07, y1: 3.0 };

  // --- Screens. ----------------------------------------------------------------
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const screenU = {
    uTime: { value: 0 }, uOn: { value: 0.6 }, uBright: { value: 2.5 }, uFeed: { value: 0.6 }, uFlash: { value: 0 },
    uGlow: { value: new THREE.Color(0.3, 1, 0.55) }, uCap: { value: blank as THREE.Texture }, uCapOn: { value: 0 }, uCapAspect: { value: 16 / 9 }, uCapMirror: { value: 0 },
    tRoom: { value: cubeRT.texture }, uTubeC: { value: new THREE.Color() },
  };
  const screenMat = new THREE.ShaderMaterial({ uniforms: screenU, vertexShader: screenVertex, fragmentShader: screenFragment });

  const screenPos: THREE.Vector3[] = [];
  const drop: THREE.Object3D[] = [];
  const done = new Set<THREE.Material>();
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const name = m?.name || '';
    if (name === 'CRT_Screen' || name === 'CRT_Broken') {
      const id = o.geometry.getAttribute('uv1');
      if (!id) return;
      // Its own name, so it cannot collide with three's own uv1 handling.
      o.geometry.setAttribute('screenId', id);
      o.material = screenMat;
      if (name === 'CRT_Screen') {
        o.geometry.computeBoundingBox();
        screenPos.push(o.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(o.matrixWorld));
      }
      return;
    }
    // The old shell: floor, panels, walls, blinds, ceiling.
    if (/^Material\.0(01|02|03|22|23)$/.test(name)) { drop.push(o); return; }
    o.castShadow = o.receiveShadow = true;
    if (done.has(m)) return;
    done.add(m);
    if (m.map) { m.map.anisotropy = 8; m.bumpMap = m.map; m.bumpScale = 1.1; }
    m.metalness = Math.min(m.metalness ?? 0, 0.2);
    m.roughnessMap = m.metalnessMap = null;
    m.envMapIntensity = 0.7;
    const plastic = /006|007|011|012|014|021/.test(name), wood = /004/.test(name), chair = /008/.test(name);
    m.roughness = plastic ? 0.42 : wood ? 0.5 : chair ? 0.45 : 0.85;
    remaster(m, L, wood ? { layer: 'damaged_concrete_floor', tile: 1.1, grain: 0.45, relief: 0.25, gloss: 0.35 }
      : plastic ? { layer: 'plastered_wall', tile: 0.5, grain: 0.5, relief: 0.18, gloss: 0.4 }
      : chair ? { layer: 'rusty_painted_metal', tile: 0.7, grain: 0.35, relief: 0.1, gloss: 0.2 }
      : { layer: 'damaged_concrete_floor', tile: 0.6, grain: 0.5, relief: 0.6, gloss: 0.5 }, 'office-prop');
  });
  for (const o of drop) o.parent?.remove(o);

  // --- The shell. ----------------------------------------------------------------
  const mirror = new Mirror(0.004);
  mirror.target.texture.generateMipmaps = true;
  mirror.target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const floorU = { tRefl: { value: mirror.target.texture as THREE.Texture }, uTexMat: { value: mirror.textureMatrix }, tNoise: { value: noise }, uWet: { value: 0.7 }, uTime: { value: 0 } };
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, side: THREE.DoubleSide, envMapIntensity: 0.5 });
  remaster(wallMat, L, { layer: 'peeling_painted_wall', tile: 1.9, grain: 0, relief: 0.9, gloss: 0.85, rough: -0.05 }, 'office-wall', (sh) => {
    sh.uniforms.tNoise = { value: noise };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tNoise;').replace('#include <roughnessmap_fragment>', `
      {
        // The photograph's wall is pink on grey: the pink is paint, and here it is
        // green to the shoulder and cream above, the grey is the plaster under it.
        float paint = smoothstep(1.12, 1.45, surfC.r / max(surfC.g, 0.01));
        float y = vSurfP.y, l = dot(surfC, vec3(0.333)) / 0.19;
        vec2 h = abs(vSurfN.x) > 0.5 ? vSurfP.zy : vSurfP.xy;
        vec4 n = texture2D(tNoise, h * vec2(0.45, 0.05)), n2 = texture2D(tNoise, h * 0.6);
        float line = 1.34 + (n2.r - 0.5) * 0.01;
        vec3 low = vec3(0.045, 0.115, 0.095), high = vec3(0.34, 0.33, 0.265);
        vec3 c = mix(low, high, smoothstep(line - 0.004, line + 0.004, y));
        c = mix(c, vec3(0.02, 0.05, 0.045), smoothstep(0.022, 0.018, abs(y - line)));
        c = mix(vec3(0.22, 0.20, 0.175), c, paint) * l;
        // Water has come down it for years; damp has come up.
        float run = smoothstep(0.42, 0.75, n.g) * smoothstep(0.3, 2.9, y);
        c *= mix(vec3(1.0), vec3(0.42, 0.34, 0.22), run * 0.8);
        float damp = smoothstep(0.75, 0.0, y - n2.g * 0.7);
        c *= mix(vec3(1.0), vec3(0.36, 0.38, 0.30), damp);
        c = mix(c, vec3(0.012, 0.014, 0.012), smoothstep(0.62, 0.8, n2.b) * smoothstep(1.9, 3.1, y) * 0.8);
        diffuseColor.rgb = c;
      }
      #include <roughnessmap_fragment>`);
  });
  const addWall = (w: number, h: number, x: number, z: number, ry: number, hole: boolean) => {
    const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(w / 2, h), new THREE.Vector2(-w / 2, h)]);
    if (hole) {
      const sx = Math.cos(ry) > 0 ? 1 : -1, a = (WIN.x0 - x) * sx, b = (WIN.x1 - x) * sx, lo = Math.min(a, b), hi = Math.max(a, b);
      s.holes.push(new THREE.Path([new THREE.Vector2(lo, WIN.y0), new THREE.Vector2(lo, WIN.y1), new THREE.Vector2(hi, WIN.y1), new THREE.Vector2(hi, WIN.y0)]));
    }
    const m = new THREE.Mesh(new THREE.ShapeGeometry(s), wallMat);
    m.position.set(x, 0, z); m.rotation.y = ry; m.receiveShadow = true;
    scene.add(m);
  };
  addWall(halfX * 2, TOP, cx, Z0, 0, true);
  addWall(halfX * 2, TOP, cx, Z1, Math.PI, true);
  addWall(halfZ * 2, TOP, X0, cz, Math.PI / 2, false);
  addWall(halfZ * 2, TOP, X1, cz, -Math.PI / 2, false);

  const trim = new THREE.MeshStandardMaterial({ color: 0x1b1f1d, roughness: 0.55, envMapIntensity: 0.6 });
  remaster(trim, L, { layer: 'rusty_painted_metal', tile: 0.9, grain: 0.7, relief: 0.15, gloss: 0.6 }, 'office-prop');
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, shadow = true) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z); b.castShadow = shadow; b.receiveShadow = true;
    scene.add(b);
    return b;
  };
  // Skirting, a corner pipe, the window frames and their sills.
  box(0.025, 0.11, halfZ * 2, X0 + 0.012, 0.055, cz, trim); box(0.025, 0.11, halfZ * 2, X1 - 0.012, 0.055, cz, trim);
  box(halfX * 2, 0.11, 0.025, cx, 0.055, Z0 + 0.012, trim); box(halfX * 2, 0.11, 0.025, cx, 0.055, Z1 - 0.012, trim);
  const pipe = (r: number, pts: number[][], m: THREE.Material) => {
    const t = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...(p as [number, number, number]))), false, 'catmullrom', 0.1), 48, r, 8), m);
    t.castShadow = t.receiveShadow = true;
    scene.add(t);
  };
  pipe(0.035, [[X1 - 0.07, 0, Z0 + 0.1], [X1 - 0.07, 1.8, Z0 + 0.1], [X1 - 0.07, TOP, Z0 + 0.1]], trim);
  pipe(0.022, [[X1 - 0.05, 0, Z0 + 0.22], [X1 - 0.05, 1.8, Z0 + 0.22], [X1 - 0.05, TOP, Z0 + 0.22]], trim);
  pipe(0.016, [[X0 + 0.02, 1.9, Z0], [X0 + 0.02, 1.88, 0], [X0 + 0.02, 1.9, Z1]], trim);
  const win = {
    uWinCap: { value: blank as THREE.Texture }, uWinLevel: { value: 0 }, uWinAspect: { value: 16 / 9 }, uWinMirror: { value: 0 }, uWinFlick: { value: 1 },
    uMoonE: { value: new THREE.Color() },
  };
  const slatMat = new THREE.MeshStandardMaterial({ color: 0x9a978c, roughness: 0.45, envMapIntensity: 0.6, side: THREE.DoubleSide });
  // Whatever Screen & Camera is capturing, thrown on the blinds as by a projector, and
  // on the glass behind them, so that the picture closes up between the slats.
  const projected = (gain: string) => `{
          vec2 cu = vec2((vWP.x - ${WIN.x0.toFixed(2)}) / ${(WIN.x1 - WIN.x0).toFixed(2)}, (vWP.y - ${WIN.y0.toFixed(2)}) / ${(WIN.y1 - WIN.y0).toFixed(2)});
          if (vWP.z > 0.0) cu.x = 1.0 - cu.x;
          cu -= 0.5;
          float r = ${((WIN.x1 - WIN.x0) / (WIN.y1 - WIN.y0)).toFixed(3)} / max(uWinAspect, 0.001);
          cu = cu * (r > 1.0 ? vec2(1.0, 1.0 / r) : vec2(r, 1.0)) + 0.5;
          if (uWinMirror > 0.5) cu.x = 1.0 - cu.x;
          ${gain}
        }`;
  const winPars = `#include <common>
        varying vec3 vWP;
        uniform sampler2D uWinCap; uniform float uWinLevel; uniform float uWinAspect; uniform float uWinMirror; uniform float uWinFlick; uniform vec3 uMoonE;`;
  const wp = (inst: string) => `#include <project_vertex>
      vWP = (modelMatrix * ${inst} vec4(transformed, 1.0)).xyz;`;
  slatMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, win);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', wp('instanceMatrix *'));
    // The moon behind them glows through the slats.
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', winPars).replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n' + projected('totalEmissiveRadiance += texture2D(uWinCap, cu).rgb * uWinLevel * uWinFlick * 0.55 + uMoonE;'));
  };
  slatMat.customProgramCacheKey = () => 'overtime-slats';
  const slats = new THREE.InstancedMesh(new THREE.BoxGeometry(WIN.x1 - WIN.x0 - 0.05, 0.003, 0.062), slatMat, SLATS * 2);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v1 = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), nil = new THREE.Vector3(0, 0, 0);
  // Outside: a bank of lit cloud, brighter low down where the town is.
  const nightTex = (() => {
    const c = document.createElement('canvas'); c.width = 128; c.height = 128;
    const g = c.getContext('2d')!, a = g.createLinearGradient(0, 0, 0, 128);
    a.addColorStop(0, '#3a3a3a'); a.addColorStop(0.6, '#8a8a8a'); a.addColorStop(1, '#e8e8e8');
    g.fillStyle = a; g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 40; i++) { const x = hash(i * 1.7) * 128, y = hash(i * 2.9) * 100, r = 10 + hash(i * 4.1) * 26, b = g.createRadialGradient(x, y, 0, x, y, r); b.addColorStop(0, `rgba(${i % 2 ? '255,255,255' : '0,0,0'},0.16)`); b.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = b; g.fillRect(0, 0, 128, 128); }
    return new THREE.CanvasTexture(c);
  })();
  const night = new THREE.MeshBasicMaterial({ color: 0, map: nightTex });
  night.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, win);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', wp(''));
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', winPars).replace('#include <opaque_fragment>',
      projected('outgoingLight = mix(outgoingLight, texture2D(uWinCap, cu).rgb * uWinLevel * uWinFlick * 0.9, min(1.0, uWinLevel * 1.5));') + '\n#include <opaque_fragment>');
  };
  night.customProgramCacheKey = () => 'overtime-night';
  for (const [w, z, s] of [[0, Z0, 1], [1, Z1, -1]] as const) {
    for (let i = 0; i < SLATS; i++) {
      const st = slatState(w, i);
      q.setFromEuler(e.set(st.turn * s, 0, st.tilt));
      slats.setMatrixAt(w * SLATS + i, m4.compose(v1.set((WIN.x0 + WIN.x1) / 2, WIN.y0 + ((i + 0.5) / SLATS) * (WIN.y1 - WIN.y0), z - s * 0.05), q, st.gone ? nil : one));
    }
    const wx = (WIN.x0 + WIN.x1) / 2, ww = WIN.x1 - WIN.x0;
    box(ww + 0.18, 0.05, 0.26, wx, WIN.y0 - 0.025, z + s * 0.03, trim, false);
    box(ww + 0.16, 0.07, 0.14, wx, WIN.y1 + 0.03, z, trim, false);
    for (const x of [WIN.x0 - 0.03, WIN.x1 + 0.03]) box(0.07, WIN.y1 - WIN.y0, 0.14, x, (WIN.y0 + WIN.y1) / 2, z, trim, false);
    for (const k of [0.33, 0.67]) box(0.035, WIN.y1 - WIN.y0, 0.04, WIN.x0 + ww * k, (WIN.y0 + WIN.y1) / 2, z - s * 0.12, trim, false);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(ww + 0.4, WIN.y1 - WIN.y0 + 0.4), night);
    back.position.set(wx, (WIN.y0 + WIN.y1) / 2, z - s * 0.24); back.rotation.y = s > 0 ? 0 : Math.PI;
    scene.add(back);
  }
  slats.receiveShadow = false;
  scene.add(slats);

  // The floor: vinyl tiles, lifted in places down to the slab; puddles.
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, envMapIntensity: 0.5 });
  remaster(floorMat, L, { layer: 'damaged_concrete_floor', tile: 1.7, grain: 0, relief: 0.8, gloss: 0.9, rough: 0.05 }, 'office-floor', (sh) => {
    Object.assign(sh.uniforms, floorU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uTexMat;\nvarying vec4 vRefl;').replace('#include <fog_vertex>', '#include <fog_vertex>\nvRefl = uTexMat * vec4(vSurfP, 1.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tRefl; uniform sampler2D tNoise; uniform float uWet; uniform float uTime;\nvarying vec4 vRefl;\nfloat puddle; float vinyl;\nfloat fh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }')
      .replace('#include <roughnessmap_fragment>', `
        {
          vec2 p = vSurfP.xz;
          vec4 n = texture2D(tNoise, p * 0.13 + 0.37), nf = texture2D(tNoise, p * 0.9);
          vec2 g = p / 0.305, id = floor(g), f = abs(fract(g) - 0.5);
          float gone = step(0.60, n.g * 0.75 + fh(id) * 0.35);
          float chip = smoothstep(0.02, 0.05, 0.5 - max(f.x, f.y) + (nf.b - 0.45) * 0.05);
          vinyl = (1.0 - gone) * chip;
          float joint = smoothstep(0.492, 0.498, max(f.x, f.y));
          vec3 tile = mix(vec3(0.20, 0.19, 0.155), vec3(0.055, 0.085, 0.075), mod(id.x + id.y, 2.0)) * (0.75 + 0.5 * fh(id + 3.0));
          float lum = dot(surfC, vec3(0.333)) / 0.05;
          vec3 slab = surfC * 1.9;
          diffuseColor.rgb = mix(slab, tile * mix(1.0, clamp(lum, 0.3, 1.5), 0.6) * (1.0 - joint * 0.7), vinyl);
          // Trodden dirt, worst along the walls.
          diffuseColor.rgb *= mix(vec3(0.45, 0.40, 0.33), vec3(1.0), smoothstep(0.2, 0.62, nf.r * 0.6 + n.b * 0.5));
          puddle = smoothstep(0.50, 0.56, n.r * 0.75 + nf.g * 0.12 + 0.02 + uWet * 0.17) * smoothstep(0.0, 0.25, uWet);
          diffuseColor.rgb *= 1.0 - 0.5 * puddle;
        }
        #include <roughnessmap_fragment>
        roughnessFactor = mix(mix(roughnessFactor, 0.34, vinyl * 0.8), 0.04, puddle);`)
      .replace('#include <normal_fragment_maps>', `
        surfNW *= (1.0 - puddle * 0.97) * mix(1.0, 0.35, vinyl);
        #include <normal_fragment_maps>`)
      .replace('#include <opaque_fragment>', `
        {
          float shine = max(puddle, vinyl * 0.30) ;
          vec2 rip = (texture2D(tNoise, vSurfP.xz * 1.3 + uTime * 0.02).rg - 0.5) * 0.012 * puddle + surfNW.xz * 0.05 * (1.0 - puddle);
          vec4 q = vRefl; q.xy += rip * q.w;
          vec3 m = textureLod(tRefl, q.xy / q.w, mix(3.6, 0.3, puddle)).rgb;
          float fr = 0.03 + 0.97 * pow(1.0 - clamp(dot(vec3(0.0, 1.0, 0.0), normalize(cameraPosition - vSurfP)), 0.0, 1.0), 5.0);
          fr = max(fr, puddle * (0.10 + 0.75 * pow(1.0 - clamp(normalize(cameraPosition - vSurfP).y, 0.0, 1.0), 2.5)));
          outgoingLight = outgoingLight * (1.0 - 0.6 * puddle) + min(m, vec3(20.0)) * shine * fr;
        }
        #include <opaque_fragment>`);
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(halfX * 2, halfZ * 2).rotateX(-Math.PI / 2), floorMat);
  floor.position.set(cx, 0.004, cz);
  floor.receiveShadow = true;
  scene.add(floor);

  // The suspended ceiling: a grid, most of its tiles; over it the dark, a duct, pipes.
  const tileMat = new THREE.MeshStandardMaterial({ color: 0x8f8a7c, roughness: 0.95, envMapIntensity: 0.3 });
  remaster(tileMat, L, { layer: 'ceiling_interior', tile: 0.8, grain: 1, relief: 0.8, gloss: 0.3 }, 'office-tile', (sh) => {
    sh.uniforms.tNoise = { value: noise };
    // Tiles are instanced, so where they are comes from the instance.
    sh.vertexShader = sh.vertexShader.replace('vSurfP = (modelMatrix * vec4(transformed, 1.0)).xyz;', 'vSurfP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tNoise;').replace('#include <roughnessmap_fragment>', `
      { float n = texture2D(tNoise, vSurfP.xz * 0.21).r, r = smoothstep(0.55, 0.64, n), e = smoothstep(0.53, 0.57, n) * (1.0 - smoothstep(0.57, 0.62, n));
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.45, 0.25), r * 0.7) * (1.0 - 0.6 * e); }
      #include <roughnessmap_fragment>`);
  });
  const GX = 12, GZ = 14, sx = (halfX * 2) / GX, sz = (halfZ * 2) / GZ;
  const fixtures = [[3, 2], [3, 6], [3, 11], [8, 2], [8, 6], [8, 11]];     // the left-hand tile of each tube
  const tiles = new THREE.InstancedMesh(new THREE.BoxGeometry(sx - 0.03, 0.016, sz - 0.03), tileMat, GX * GZ);
  for (let i = 0; i < GX; i++) for (let j = 0; j < GZ; j++) {
    const h = hash(i * 7.3 + j * 31.7), fix = fixtures.some(([a, b]) => a === i && (b === j || b + 1 === j));
    // Most come down round the middle, where the rubble is.
    const near = Math.hypot(i - 6, (j - 7.5) * 0.8) < 3.1 ? 0.45 : 0.1;
    const sag = h > 0.9 ? 0.16 : 0;
    q.setFromEuler(e.set((hash(h * 91) - 0.5) * (0.012 + sag), 0, (hash(h * 57) - 0.5) * (0.012 + sag * 2)));
    tiles.setMatrixAt(i * GZ + j, m4.compose(v1.set(X0 + (i + 0.5) * sx, CEIL + 0.012 - sag * 0.3, Z0 + (j + 0.5) * sz), q, fix || h < near ? nil : one));
  }
  tiles.receiveShadow = true;
  scene.add(tiles);
  const bar = new THREE.MeshStandardMaterial({ color: 0x8b887e, roughness: 0.5, metalness: 0.3, envMapIntensity: 0.6 });
  const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bar, GX + GZ + 2);
  q.identity();
  for (let i = 0; i <= GX; i++) bars.setMatrixAt(i, m4.compose(v1.set(X0 + i * sx, CEIL, cz), q, new THREE.Vector3(0.024, 0.03, halfZ * 2)));
  for (let j = 0; j <= GZ; j++) bars.setMatrixAt(GX + 1 + j, m4.compose(v1.set(cx, CEIL, Z0 + j * sz), q, new THREE.Vector3(halfX * 2, 0.03, 0.024)));
  scene.add(bars);
  const over = new THREE.MeshStandardMaterial({ color: 0x2b2a28, roughness: 0.95, side: THREE.DoubleSide, envMapIntensity: 0.15 });
  const slab = new THREE.Mesh(new THREE.PlaneGeometry(halfX * 2, halfZ * 2).rotateX(Math.PI / 2), over);
  slab.position.set(cx, TOP, cz);
  scene.add(slab);
  const duct = new THREE.MeshStandardMaterial({ color: 0x777a7c, roughness: 0.4, metalness: 0.7, envMapIntensity: 0.8 });
  box(0.5, 0.32, halfZ * 2, cx + 0.15, TOP - 0.24, cz, duct, false);
  for (const x of [cx - 1.5, cx - 1.38, cx + 1.9]) pipe(0.03, [[x, TOP - 0.16, Z0], [x, TOP - 0.16, cz], [x, TOP - 0.16, Z1]], trim);
  // Cables that came down with the tiles.
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.5, envMapIntensity: 0.6 });
  for (let i = 0; i < 9; i++) {
    const x = cx + (hash(i * 3.3) - 0.5) * 3.4, z = cz + 0.3 + (hash(i * 5.1) - 0.5) * 3.6, d = 0.25 + hash(i * 7.9) * 1.0, r = 0.3 + hash(i * 2.2) * 0.7;
    if (i % 3 === 0) pipe(0.006, [[x, TOP - 0.1, z], [x + 0.02, CEIL - d * 0.4, z + 0.03], [x - 0.03, CEIL - d, z + 0.02], [x + 0.05, CEIL - d * 1.12, z + 0.08]], rubber);
    else pipe(0.006 + hash(i) * 0.005, [[x, TOP - 0.1, z], [x + r * 0.2, CEIL - d * 0.3, z + r * 0.2], [x + r * 0.5, CEIL - d * 0.55, z + r * 0.5], [x + r * 0.85, CEIL - d * 0.25, z + r * 0.8], [x + r, TOP - 0.1, z + r]], rubber);
  }

  // Paper, everywhere.
  const sheetTex = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 362;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d8d2c0'; g.fillRect(0, 0, 256, 362);
    g.fillStyle = '#55524a';
    g.fillRect(24, 26, 110, 12);
    for (let i = 0; i < 24; i++) if (hash(i * 3.1) > 0.15) g.fillRect(24, 58 + i * 11, 100 + hash(i * 7.7) * 105, 3);
    g.strokeStyle = '#8a867a'; g.strokeRect(24, 330, 80, 14);
    g.globalAlpha = 0.25; g.fillStyle = '#6b4a22'; g.beginPath(); g.ellipse(190, 290, 60, 44, 0.4, 0, 7); g.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  })();
  const paper = new THREE.PlaneGeometry(0.21, 0.297, 4, 5).rotateX(-Math.PI / 2);
  {
    const p = paper.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setY(i, Math.pow(Math.abs(p.getX(i) / 0.105), 2) * 0.01 + Math.pow(Math.max(0, p.getZ(i) / 0.148), 3) * 0.018);
    paper.computeVertexNormals();
  }
  const sheets = new THREE.InstancedMesh(paper, new THREE.MeshStandardMaterial({ map: sheetTex, roughness: 0.9, side: THREE.DoubleSide, envMapIntensity: 0.3 }), 90);
  for (let i = 0; i < 90; i++) {
    const desk = i > 74;
    const x = desk ? (i % 2 ? -3.4 + hash(i * 2.3) * 0.3 : 2.2 + hash(i * 2.3) * 0.3) : cx + (hash(i * 1.3) - 0.5) * 4.6;
    q.setFromEuler(e.set((hash(i * 9.1) - 0.5) * 0.12, hash(i * 4.7) * 6.28, (hash(i * 6.1) - 0.5) * 0.12));
    sheets.setMatrixAt(i, m4.compose(v1.set(x, (desk ? 0.905 : 0.012) + hash(i * 3.9) * 0.01, cz + (hash(i * 2.9) - 0.5) * 7.4), q, one));
  }
  sheets.receiveShadow = true;
  scene.add(sheets);

  // --- Light. --------------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0x8fa0b8, 0x4a4438, 0.1);
  scene.add(hemi);

  // Fluorescent fittings: two rows of three, each a tray of two tubes. The fifth has
  // come off its hanger at one end, and is dying.
  const tray = new THREE.MeshStandardMaterial({ color: 0xb8b6ac, roughness: 0.4, metalness: 0.2, side: THREE.DoubleSide });
  const tubes: { mat: THREE.MeshBasicMaterial; at: THREE.Vector3; seed: number; dying: boolean; level: number }[] = [];
  fixtures.forEach(([i, j], k) => {
    const g = new THREE.Group(), dying = k === 4;
    g.position.set(X0 + (i + 0.5) * sx, CEIL - 0.015, Z0 + (j + 1) * sz);
    const w = sx - 0.06, l = sz * 2 - 0.06;
    const add = (ww: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => { const b = new THREE.Mesh(new THREE.BoxGeometry(ww, h, d), m); b.position.set(x, y, z); g.add(b); return b; };
    add(w, 0.01, l, 0, 0.09, 0, tray); add(0.01, 0.1, l, -w / 2, 0.045, 0, tray); add(0.01, 0.1, l, w / 2, 0.045, 0, tray); add(w, 0.1, 0.01, 0, 0.045, l / 2, tray); add(w, 0.1, 0.01, 0, 0.045, -l / 2, tray);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const tube = new THREE.CylinderGeometry(0.016, 0.016, l - 0.1, 10).rotateX(Math.PI / 2);
    for (const x of [-w * 0.22, w * 0.22]) { const t = new THREE.Mesh(tube, mat); t.position.set(x, 0.05, 0); g.add(t); }
    if (dying) { g.rotation.x = 0.3; g.rotation.z = 0.06; g.position.y -= 0.17; }
    scene.add(g);
    if (dying) for (const x of [-0.2, 0.2]) pipe(0.004, [[g.position.x + x, TOP - 0.1, g.position.z + 0.5], [g.position.x + x * 0.98, CEIL, g.position.z + 0.5], [g.position.x + x * 0.96, CEIL - 0.28, g.position.z + 0.5]], rubber);
    tubes.push({ mat, at: g.position.clone().add(new THREE.Vector3(0, -0.02, 0)), seed: k * 3.17 + 0.5, dying, level: 0 });
  });
  // Each pair of fittings lights the room as one wide lamp with a shadow.
  const lamps = [0, 1, 2].map((k) => {
    const a = tubes[k].at, b = tubes[k + 3].at;
    const l = new THREE.SpotLight(0xffffff, 0, 9, 1.28, 0.9, 1.6);
    l.position.copy(a).lerp(b, 0.5).setY(CEIL - 0.02);
    l.target.position.set(l.position.x + 0.001, 0, l.position.z);
    l.castShadow = true;
    l.shadow.mapSize.set(1024, 1024);
    l.shadow.camera.near = 0.15; l.shadow.camera.far = 6;
    l.shadow.bias = -0.0015; l.shadow.normalBias = 0.015; l.shadow.radius = 5;
    l.shadow.autoUpdate = false; l.shadow.needsUpdate = true;
    scene.add(l, l.target);
    return l;
  });
  // And lifts the ceiling and the walls by what comes back off the floor.
  const fills = [0, 1].map((k) => { const l = new THREE.PointLight(0xffffff, 0, 9, 1.4); l.position.set(cx, 1.1, cz + (k ? 2 : -2)); scene.add(l); return l; });

  // The moon, through one window full and the other weakly: the blinds are its cookie.
  // The air gets fewer, wider slats: at true width they would blur to an even glow.
  const cookie = blindCookie(SLATS, 0.55), airCookie = blindCookie(7, 0.62);
  const moons = [0, 1].map((k) => {
    const s = k === 0 ? 1 : -1, z = k === 0 ? Z0 : Z1, wx = (WIN.x0 + WIN.x1) / 2, wy = (WIN.y0 + WIN.y1) / 2;
    // Far enough back that the slats' shadows run nearly parallel.
    const dir = new THREE.Vector3(k === 0 ? 0.34 : -0.25, k === 0 ? -0.62 : -0.5, s).normalize(), D = 9;
    const l = new THREE.SpotLight(0xffffff, 0, 0, Math.atan(2.2 / D), 0.0, 0);
    l.position.set(wx, wy, z).addScaledVector(dir, -D);
    l.target.position.set(wx, wy, z);
    l.map = cookie;
    l.castShadow = true;
    l.shadow.mapSize.set(1024, 1024);
    l.shadow.camera.near = D - 0.4; l.shadow.camera.far = D + 12;
    l.shadow.bias = -0.0006; l.shadow.normalBias = 0.01; l.shadow.radius = 2;
    l.shadow.autoUpdate = false; l.shadow.needsUpdate = true;
    scene.add(l, l.target);
    return l;
  });
  // The same projection, for the haze and the dust.
  const moonM = moons.map((l) => {
    const c = new THREE.PerspectiveCamera((l.angle * 2 * 180) / Math.PI, 1, 0.5, 40);
    c.position.copy(l.position); c.lookAt(l.target.position); c.updateMatrixWorld();
    return new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
  });

  // Screen glow: one light per cluster of screens, not one per screen.
  const clusters: THREE.Vector3[] = [];
  for (const p of screenPos) if (!clusters.some((c) => c.distanceTo(p) < 1.7)) clusters.push(p.clone());
  const glowLights = clusters.slice(0, 6).map((p) => {
    const l = new THREE.PointLight(0xffffff, 0, 3.4, 2);
    // A little in front of the screens, towards the room.
    l.position.copy(p).add(new THREE.Vector3(cx - p.x, 0, 0).normalize().multiplyScalar(0.5));
    scene.add(l);
    return l;
  });

  // --- Dust and sparks. ---------------------------------------------------------
  const N = 1500, pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos.set([cx + (hash(i * 1.1) - 0.5) * halfX * 1.9, 0.2 + hash(i * 2.3) * (CEIL - 0.3), cz + (hash(i * 3.7) - 0.5) * halfZ * 1.9], i * 3);
    seed[i] = hash(i * 5.9);
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const dustU = { uTime: { value: 0 }, uPx: { value: 500 }, uColor: { value: new THREE.Color() }, uMoonC: { value: new THREE.Color() }, uMoonM: { value: moonM }, tBlind: { value: cookie } };
  const points = (g: THREE.BufferGeometry, u: Record<string, { value: any }>, v: string, f: string) => {
    const p = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: v, fragmentShader: f, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    p.frustumCulled = false;
    scene.add(p);
    return p;
  };
  const dust = points(dustGeo, dustU, dustVertex, dustFragment);
  const NS = 150, sv4 = new Float32Array(NS * 4);
  for (let i = 0; i < NS; i++) { const a = hash(i * 1.7) * 6.283, r = 0.3 + hash(i * 3.1) * 1.5; sv4.set([Math.cos(a) * r, (hash(i * 4.3) - 0.45) * 2.2, Math.sin(a) * r, hash(i * 8.7)], i * 4); }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NS * 3), 3));
  sparkGeo.setAttribute('aV', new THREE.BufferAttribute(sv4, 4));
  const sparkAt = tubes[4].at.clone().add(new THREE.Vector3(0, 0.15, -0.55));
  const sparkU = { uAge: { value: 9 }, uPx: dustU.uPx, uFrom: { value: sparkAt } };
  const sparks = points(sparkGeo, sparkU, sparkVertex, sparkFragment);
  const sparkLight = new THREE.PointLight(0xffa050, 0, 5, 2);
  sparkLight.position.copy(sparkAt).y -= 0.15;
  scene.add(sparkLight);
  const gate = makeGate(0.8, 0.15);

  // --- Air, camera, finish. --------------------------------------------------------
  const hazeU = {
    uTube: { value: tubes.map((t) => t.at) }, uTubeK: { value: [0, 0, 0, 0, 0, 0] }, uTubeC: { value: new THREE.Color() },
    uGlowP: { value: Array.from({ length: 6 }, (_, i) => glowLights[i]?.position ?? new THREE.Vector3(0, -99, 0)) }, uGlowC: { value: new THREE.Color() },
    uHazeC: { value: new THREE.Color() }, uDens: { value: 0.05 }, uMoonC: { value: new THREE.Color() }, uMoonM: { value: moonM }, tBlind: { value: airCookie }, tNoise: { value: noise }, uTime: dustU.uTime,
  };
  const haze = new Haze(air, hazeU, 28, 1.15);
  haze.reach = 14;
  scene.background = new THREE.Color(0, 0, 0);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 40);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 1.0);
  const cinema = new Cinema(scene, camera);
  cinema.occlusion(0.45, 1.3);
  cinema.collectGlows();
  const shafts: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  const cine = { ao: 1, focus: 3, aperture: 0, lens: 0, shafts: 0, lights: shafts, clear: new THREE.Color(0, 0, 0) };
  // What the room looks like from its middle, for the glass and the gloss to reflect.
  const cube = new THREE.CubeCamera(0.1, 30, cubeRT);
  cube.position.set(cx, 1.6, cz);
  scene.add(cube);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null, envKey = '', envWait = 0;

  const cS = new THREE.Color(), cT = new THREE.Color(), cM = new THREE.Color(), cH = new THREE.Color(), cW = new THREE.Color(1, 1, 1);
  const target = new THREE.Vector3(), look = new THREE.Vector3();

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const beat = Math.min(2, beatPulse(u));
      linColour(u.screens_color.value, cS);
      linColour(u.tubes_color.value, cT);
      linColour(u.moon_color.value, cM);
      linColour(u.haze_color.value, cH);

      // Screens.
      const sv = react(u, 'screens');
      screenU.uTime.value = t;
      screenU.uOn.value = Math.min(1, 0.15 + sv * 0.6);
      screenU.uBright.value = 0.8 + sv * 1.5;
      screenU.uFlash.value = beat * 0.8;
      screenU.uGlow.value.copy(cS);
      const capOn = ((u.iCaptureOn?.value as number) ?? 0) > 0.5;
      screenU.uCapOn.value = capOn && shown(u, 'feed') ? 1 : 0;
      screenU.uFeed.value = Math.min(1, react(u, 'feed'));
      screenU.uCap.value = capOn ? (u.iCapture.value as THREE.Texture) : blank;
      screenU.uCapAspect.value = (u.iCaptureAspect?.value as number) || 16 / 9;
      screenU.uCapMirror.value = (u.iCaptureMirror?.value as number) || 0;
      const glowI = (0.4 + screenU.uOn.value) * screenU.uBright.value * 0.5 * (1 + beat * 0.5);
      for (const l of glowLights) {
        l.color.copy(cS);
        l.intensity = glowI * (0.85 + 0.15 * Math.sin(t * 7 + l.position.z));
      }
      hazeU.uGlowC.value.copy(cS).multiplyScalar(glowI);

      // Tubes: a steady burn with the odd dropout, the dying one stuttering,
      // and every tube kicking on the beat.
      const tv = shown(u, 'tubes') ? react(u, 'tubes') : 0;
      let sum = 0;
      tubes.forEach((tb, i) => {
        const k = Math.floor(t * 18 + tb.seed * 10);
        let f = hash(k + tb.seed) > 0.97 ? 0.15 : 1;
        if (tb.dying) {
          const slow = hash(Math.floor(t * 1.3) + tb.seed);
          f = slow > 0.55 ? (hash(k * 1.7) > 0.45 ? 1 : 0.05) : 0.03;
        }
        tb.level = f * Math.min(tv, 1.6) * (1 + beat * 0.8);
        sum += tb.level;
        tb.mat.color.copy(cT).multiplyScalar(0.12 + tb.level * 5);
        hazeU.uTubeK.value[i] = tb.level;
      });
      const avg = sum / tubes.length;
      lamps.forEach((l, k) => { l.color.copy(cT); l.intensity = (tubes[k].level + tubes[k + 3].level) * 19; });
      for (const l of fills) { l.color.copy(cT).lerp(cW.setRGB(1, 0.94, 0.8), 0.3); l.intensity = avg * 2.2; }
      hemi.color.copy(cT); hemi.groundColor.copy(cT).multiplyScalar(0.5); hemi.intensity = 0.05 + avg * 0.34;
      hazeU.uTubeC.value.copy(cT);
      screenU.uTubeC.value.copy(cT).multiplyScalar(avg);

      // Moon.
      const mv = Math.min(1.5, react(u, 'moon'));
      moons.forEach((l, k) => { l.color.copy(cM); l.intensity = mv * (k ? 8 : 24); });
      hazeU.uMoonC.value.copy(cM).multiplyScalar(mv * 2.2);
      dustU.uMoonC.value.copy(cM).lerp(cW.setRGB(1, 1, 1), 0.3).multiplyScalar(mv * react(u, 'dust') * 3.2);
      night.color.copy(cM).multiplyScalar(mv * 0.5);
      win.uMoonE.value.copy(cM).multiplyScalar(mv * 0.035);

      // The window: the capture, when there is one, flickering like a cheap
      // projector and dropping out for a frame now and then.
      const winOn = capOn && shown(u, 'window');
      win.uWinCap.value = winOn ? (u.iCapture.value as THREE.Texture) : blank;
      win.uWinLevel.value = winOn ? react(u, 'window') * 1.4 : 0;
      win.uWinAspect.value = (u.iCaptureAspect?.value as number) || 16 / 9;
      win.uWinMirror.value = (u.iCaptureMirror?.value as number) || 0;
      win.uWinFlick.value = (0.9 + 0.1 * Math.sin(t * 60)) * (Math.random() > 0.985 ? 0.2 : 1) * (1 + beat * 0.4);

      dust.visible = shown(u, 'dust');
      dustU.uTime.value = t;
      dustU.uColor.value.copy(cT).multiplyScalar(avg * 0.35 * react(u, 'dust'));

      // Sparks off the dying tube, when something hits.
      const sp = shown(u, 'sparks') ? react(u, 'sparks') : 0;
      const was = gate.rises;
      gate.update(sp);
      if (gate.rises !== was) sparkGeo.attributes.aV.needsUpdate = true;
      sparkU.uAge.value = gate.rises > 0 ? gate.since() : 9;
      sparks.visible = sp > 0 && sparkU.uAge.value < 1.4;
      sparkLight.intensity = sparks.visible ? 9 * Math.exp(-sparkU.uAge.value * 7) * (0.6 + 0.4 * Math.sin(t * 90)) : 0;

      const hz = shown(u, 'haze') ? react(u, 'haze') : 0;
      hazeU.uDens.value = hz * 0.22;
      hazeU.uHazeC.value.copy(cH);

      floorU.uWet.value = shown(u, 'wet') ? react(u, 'wet') : 0;
      floorU.uTime.value = t;
      bloom.strength = 0.12 + react(u, 'bloom') * 0.38 + beat * 0.16;
      cine.ao = shown(u, 'ao') ? react(u, 'ao') : 0;
      cine.lens = shown(u, 'lens') ? react(u, 'lens') * 0.35 : 0;

      // Camera, inside the walls whatever the rig asks for.
      const route = option(u, 'route', ROUTES.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = Math.min(3, Math.max(0.35, u.iCamDist.value as number));
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(110, Math.max(30, u.iCamFov.value as number));
      if (route === 0) {
        // Walk the aisle and back. At each end the walker slows and turns to
        // the desks, so the turn-round is a look at the screens.
        const ph = t * 0.06 + orbit * 0.3;
        const along = Math.sin(ph);
        const speed = Math.cos(ph);
        const x = cx - 0.35 + Math.sin(t * 0.11) * 0.25;
        const z = cz + along * halfZ * 0.72;
        const bob = Math.sin(t * 5.2) * 0.025 * Math.abs(speed);
        camera.position.set(x, 1.6 + bob + hgt * 0.5, z);
        const side = Math.sin(t * 0.045) > 0 ? 1 : -1;
        look.set(Math.sin(t * 0.09) * 0.5 + (1 - Math.abs(speed)) * side * 1.6, -0.16, Math.sign(speed) * Math.abs(speed) + 1e-3);
        target.copy(camera.position).add(look.normalize());
      } else if (route === 1) {
        // A security camera high in a corner, panning and holding.
        const corner = ((Math.floor(orbit / (Math.PI / 2)) % 4) + 4) % 4;
        const sx1 = corner === 0 || corner === 3 ? 1 : -1;
        const sz1 = corner < 2 ? 1 : -1;
        camera.position.set(cx + sx1 * (halfX - 0.3), CEIL - 0.25, cz + sz1 * (halfZ - 0.3));
        const pan = Math.sin(Math.sin(t * 0.18) * Math.PI / 2) * 0.4;
        const base = Math.atan2(cx - camera.position.x, cz - camera.position.z);
        const a = base + pan;
        target.set(camera.position.x + Math.sin(a) * 4, 0.6 - hgt, camera.position.z + Math.cos(a) * 4);
      } else {
        // Standing in the middle, turning to look along the desks.
        const a = orbit + t * 0.05;
        const r = 0.6 * dist;
        camera.position.set(cx - 0.3 + Math.sin(a) * r, 1.45 + hgt * 0.6, cz + Math.cos(a) * r);
        target.set(cx - 0.3 + Math.sin(a) * 6, 1.05, cz + Math.cos(a) * 6);
      }
      camera.position.x = Math.min(X1 - 0.25, Math.max(X0 + 0.25, camera.position.x));
      camera.position.z = Math.min(Z1 - 0.25, Math.max(Z0 + 0.25, camera.position.z));
      camera.position.y = Math.min(CEIL - 0.22, Math.max(0.3, camera.position.y));
      camera.lookAt(target);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      cine.focus = 3;
    },
    render(r, rt) {
      // The room's own light, to reflect: taken again when a colour has settled.
      const key = [cS, cT, cM].map((c) => c.getHexString()).join();
      if (key !== envKey && envWait-- <= 0) {
        envKey = key; envWait = 20;
        const was = lamps.map((l) => l.intensity), tm = tubes.map((t) => t.mat.color.clone());
        // At an even level, whatever the tubes are doing this instant.
        for (const l of lamps) l.intensity = 9;
        for (const t of tubes) t.mat.color.copy(cT).multiplyScalar(4);
        floorU.tRefl.value = blank; screenU.tRoom.value = null as any;
        scene.environment = null;
        cube.update(r, scene);
        envRT?.dispose();
        envRT = pmrem.fromCubemap(cubeRT.texture);
        scene.environment = envRT.texture;
        screenU.tRoom.value = cubeRT.texture;
        lamps.forEach((l, i) => { l.intensity = was[i]; });
        tubes.forEach((t, i) => t.mat.color.copy(tm[i]));
      }
      (scene as any).environmentIntensity = 0.25 + Math.min(1.5, tubes.reduce((a, b) => a + b.level, 0) / 6) * 0.6;
      {
        floorU.tRefl.value = blank;
        const d = dust.visible, s = sparks.visible;
        mirror.update(r, scene, camera, [floor, sheets, dust, sparks], cine.clear);
        dust.visible = d; sparks.visible = s;
        floorU.tRefl.value = mirror.target.texture;
      }
      cinema.render(r, rt, cine);
      haze.render(r, camera, cinema.depth, rt);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      dustU.uPx.value = H;
      bloom.setSize(W, H);
      cinema.setSize(W, H);
      mirror.setSize(W, H);
      haze.setSize(W, H);
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  return runtime;
}

const bufferShader = sceneBuffer('Overtime', 'scene-office.ts');

/* The image pass: tone map and a little lens; on the CCTV route, a security
 * camera's picture — fisheye, washed-out green-grey, interlace, a blinking REC. */
const imageShader = `${imageHead}
${hdImageHead}
uniform float route_react;

void main(){
  float route = floor(clamp(route_react, 0.0, 1.999) * 1.5);
  bool cctv = route > 0.5 && route < 1.5;
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  if(cctv){
    uv = 0.5 + d * (0.92 + 0.22 * dot(d, d));     // fisheye
    uv.x += (grain(vec2(floor(uv.y * iResolution.y * 0.5), 0.0)) - 0.5) * 0.0015;
  }
  vec3 c;
  if (cctv) {
    float ca = 0.004;
    c = vec3(texture2D(iChannel0, uv + d * ca).r, texture2D(iChannel0, uv).g, texture2D(iChannel0, uv - d * ca).b);
  } else c = hdScene(uv, 1.0);
  c = hdTone(pow(c * 1.45, vec3(1.18)));
  if(cctv){
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(vec3(l) * vec3(0.82, 1.0, 0.86), c, 0.15);
    c = (c - 0.5) * 0.85 + 0.53;                    // lifted, flat
    c *= 0.88 + 0.12 * step(0.5, fract(gl_FragCoord.y * 0.5));   // interlace
    // REC: a red dot top left, blinking once a second.
    vec2 p = vUv * iResolution.xy / iResolution.y;
    float dot1 = smoothstep(0.016, 0.012, length(p - vec2(0.07, 0.92)));
    c = mix(c, vec3(1.0, 0.1, 0.08), dot1 * step(0.5, fract(iTime)));
    // Frame corners: thin brackets in each corner.
    vec2 q = abs(vUv - 0.5);
    float inside = step(q.x, 0.45) * step(q.y, 0.44);
    float nearCorner = step(0.39, q.x) * step(0.37, q.y);
    float edgeLine = min(1.0, step(0.446, q.x) + step(0.436, q.y));
    c = mix(c, vec3(0.9), inside * nearCorner * edgeLine * 0.7);
  }
  gl_FragColor = vec4(hdFinish(c, 0.55, cctv ? 0.08 : 0.03), 1.0);
}
`;

export const office: ShaderDef = {
  id: 'overtime',
  name: 'Overtime',
  description:
    'A scene shader: an abandoned office at night, its dead CRTs flickering back on — with your camera on the screens when Screen & Camera is running. ' +
    'Model: "office is old abandoned FREE" by dasy444 (sketchfab.com/dasy444), CC-BY-4.0.',
  bufferShader,
  imageShader,
  scene: { url: 'scenes/office.glb', setup: setupOffice },
  palettes: [
    { name: 'Graveyard shift', colors: { screens: '#5dff9a', tubes: '#d8e6ff', moon: '#4a68ff', haze: '#0b0f14' } },
    { name: 'Amber terminal', colors: { screens: '#ffb238', tubes: '#ffd9a0', moon: '#3a4cff', haze: '#140d07' } },
    { name: 'Red alert', colors: { screens: '#ff3326', tubes: '#ff8a7a', moon: '#2a1840', haze: '#160506' } },
    { name: 'Blue screen', colors: { screens: '#3d7bff', tubes: '#f2f6ff', moon: '#7a9cff', haze: '#070b18' } },
    { name: 'Sodium', colors: { screens: '#9cff5a', tubes: '#ff9a30', moon: '#ff7a1a', haze: '#140a02' } },
  ],
  elements: [
    {
      id: 'route',
      name: 'Route',
      description: 'Walk the aisle, watch through a security camera in a corner, or stand in the middle and turn.',
      defaultBand: 'none',
      defaultAmount: 0,
      defaultLevel: 1 / ROUTES.length,
      canHide: false,
      defaultVisible: true,
      options: ROUTES,
    },
    {
      id: 'screens',
      name: 'Screens',
      description: 'The phosphor colour, and how many of the dead monitors are on and how bright. On the mids, they flare with the music.',
      defaultBand: 'mid',
      defaultAmount: 0.6,
      defaultLevel: 0.7,
      canHide: false,
      defaultVisible: true,
      defaultColor: '#5dff9a',
    },
    {
      id: 'window',
      name: 'Window',
      description: 'Whatever Screen & Camera is capturing (a shared window, or the camera), projected onto the big blinds at both ends of the room. Hide the capture layer itself to see it only here.',
      defaultBand: 'none',
      defaultAmount: 0.3,
      defaultLevel: 0.8,
      canHide: true,
      defaultVisible: true,
    },
    {
      id: 'feed',
      name: 'Screens feed',
      description: 'How many of the intact CRTs show what Screen & Camera is capturing (a shared window, or the camera). Hide to keep it off them.',
      defaultBand: 'none',
      defaultAmount: 0,
      defaultLevel: 0.6,
      canHide: true,
      defaultVisible: true,
    },
    {
      id: 'tubes',
      name: 'Tubes',
      description: 'The fluorescent lights: colour, and how hard they burn. One of them is dying. On the kick, they strobe.',
      defaultBand: 'low',
      defaultAmount: 0.6,
      defaultLevel: 0.5,
      canHide: true,
      defaultVisible: true,
      defaultColor: '#d8e6ff',
    },
    {
      id: 'moon',
      name: 'Moonlight',
      description: 'The light through the blinds at both ends of the room.',
      defaultBand: 'none',
      defaultAmount: 0.2,
      defaultLevel: 0.6,
      canHide: false,
      defaultVisible: true,
      defaultColor: '#4a68ff',
    },
    {
      id: 'dust',
      name: 'Dust',
      description: 'Motes hanging in the air, lit by the tubes and the moon.',
      defaultBand: 'high',
      defaultAmount: 0.5,
      defaultLevel: 0.6,
      canHide: true,
      defaultVisible: true,
    },
    {
      id: 'haze',
      name: 'Haze',
      description: 'Fog colour and density. Hide for clear air.',
      defaultBand: 'none',
      defaultAmount: 0.3,
      defaultLevel: 0.35,
      canHide: true,
      defaultVisible: true,
      defaultColor: '#0b0f14',
    },
    {
      id: 'bloom',
      name: 'Bloom',
      description: 'How far the light spills.',
      defaultBand: 'low',
      defaultAmount: 0.5,
      defaultLevel: 0.6,
      canHide: false,
      defaultVisible: true,
    },
    { id: 'sparks', name: 'Sparks', description: 'The dying light throwing sparks over the floor, on the hard hits (the signal past 0.8).', defaultBand: 'sig1', defaultAmount: 1, defaultLevel: 0.1, canHide: true, defaultVisible: true },
    { id: 'wet', name: 'Puddles', description: 'Water standing on the floor, with the room upside down in it. Hide for a dry floor.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.7, canHide: true, defaultVisible: true },
    lensElement,
    aoElement,
  ],
};
