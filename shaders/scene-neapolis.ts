/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Models, all CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/):
 *   "Neapolis Greek Walls" by artfletch — sketchfab.com/3d-models/neapolis-greek-walls-734c2106e82840e7a79e7a4a6d806238
 *   "Gary's Synthesizer" by Fredrik (kird3rf) — sketchfab.com/3d-models/garys-synthesizer-4df4d2a8a556486a85e3b3336843d0ae
 *   "Moog Grandmother Semi-Modular Analog Synthesizer" by gozdemrl — sketchfab.com/3d-models/moog-grandmother-semi-modular-analog-synthesizer-6394f8259fb4450083d4333e394c02a8
 *   "SYNTHGEN-V1 O2" by AL3K (alexinsouratselou) — sketchfab.com/3d-models/synthgen-v1-o2-3ebd1cb2b60e44fab636403ddd0219fe
 *   "TR-808" by VictorBorgions — sketchfab.com/3d-models/tr-808-577cb95c8d78491795918d06e0afe05b
 *   "Synthesizer" by Michael Perez (pixelflygraphics) — sketchfab.com/3d-models/synthesizer-736c46af07c54a7fb0eb6f93a6398cdf
 * Placed and flown in Blender by tools/build-neapolis.py, exported by
 * tools/export-neapolis.py. Surfaces and sky from Poly Haven, CC0
 * (tools/pack-layers.py, tools/build-neapolis-hd.py).
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { Cinema, type CinemaLight } from './soviet-cinema';
import { Haze, aoElement, hdImageHead, lensElement, loadLayers, noiseTexture, remaster, texture } from './hd-kit';
import { buildSquare, outside } from './neapolis-square';
import { hash, imageHead } from './scene-kit';

/*
 * "Neapolis" — a scene shader: a drone checking on synthesizers left out in
 * the ruins of the Greek walls of Neapolis.
 *
 * The ruin is a photoscan; the synths sit
 * where a raycast survey found flat, clear stone for them (on the brick floor,
 * on wall tops, down in the pit), each tilted to the surface it rests on. The
 * drone's flight was planned and collision-checked in Blender and rides in the
 * GLB, so the Tour route is the same flight as the rendered video.
 *
 * Round the scan stands the square it was dug in (neapolis-square.ts), and on
 * it, wherever the scan is green, real ivy and grass (tools/build-neapolis-hd.py).
 * One sun lights all of it, casting shadows across the stone and through the air.
 *
 * Elements:
 *   route       -> Tour (the flight, looping), Inspect (hold on one synth,
 *                  cutting to the next every two bars), or Orbit (high over the site)
 *   daylight    -> the sun and the sky's light: colour, and how much of it.
 *                  Pull it down for night, and the searchlight takes over
 *   searchlight -> the drone's light on whatever it is looking at; kicks on the beat
 *   synths      -> the panels glowing, as if powered up
 *   drift       -> how much the drone wobbles in the air
 *   haze        -> fog colour and density; also the sky
 *   bloom       -> how far the light spills
 *   growth      -> the wind in the ivy, the grass and the pines
 *   pollen      -> what floats in the sunlight
 *   lens, ao    -> the finish
 *   hud         -> a drone OSD over the picture: brackets, crosshair, REC
 */

const ROUTES = ['Tour', 'Inspect', 'Orbit'];
const INSPECT_BEATS = 8;     // two bars a synth
const HOVER_FRAMES = 105;    // how long the flight hovers at each stop
const BRIDGE_SECONDS = 6;    // the flight's end back round to its start

interface Flight {
  fps: number;
  step: number;
  frames: number;
  cam: number[];
  look: number[];
  stops: { name: string; frame: number; at: number[]; look: number[] }[];
}

function linColour(v: THREE.Vector3, out: THREE.Color): THREE.Color {
  return out.setRGB(v.x, v.y, v.z, THREE.SRGBColorSpace);
}

/** Catmull-Rom through flat xyz samples, at fractional sample index f. */
function sample(arr: number[], f: number, out: THREE.Vector3): THREE.Vector3 {
  const n = arr.length / 3;
  const i = Math.floor(f);
  const t = f - i;
  const g = (k: number, c: number) => arr[Math.min(n - 1, Math.max(0, k)) * 3 + c];
  const v = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const p0 = g(i - 1, c), p1 = g(i, c), p2 = g(i + 1, c), p3 = g(i + 2, c);
    v[c] = 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
      + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
  }
  return out.set(v[0], v[1], v[2]);
}

const ease = (x: number) => x * x * (3 - 2 * x);

const skyVertex = /* glsl */ `
varying vec3 vD;
void main(){
  vD = position;
  vec4 c = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
  gl_Position = c.xyww;
}`;
const skyFragment = /* glsl */ `
uniform sampler2D tSky;
uniform vec3 uTint;
uniform vec3 uSunC;
uniform vec3 uSunD;
uniform float uNight;
uniform float uTime;
uniform float uTurn;
varying vec3 vD;
float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
void main(){
  vec3 d = normalize(vD);
  float el = max(d.y, 0.0), a = atan(d.z, d.x) / 6.283185 + 0.5 + uTurn + uTime * 0.0002;
  // The seam of atan: gradients taken on whichever side is smooth.
  float a2 = fract(a + 0.5) - 0.5;
  vec2 g = fwidth(a) < fwidth(a2) ? dFdx(vec2(a, 0.0)) + dFdy(vec2(0.0, a)) : dFdx(vec2(a2, 0.0)) + dFdy(vec2(0.0, a2));
  float v = asin(clamp(el, 0.0, 1.0)) / 1.5707963;
  vec3 s = textureGrad(tSky, vec2(a, v), vec2(g.x, dFdx(v)), vec2(g.y, dFdy(v))).rgb;
  s = s * s * 4.0;
  // The haze element is the sky's colour: the picture gives it its clouds, and by day its blue.
  vec3 c = mix(vec3(dot(s, vec3(0.3, 0.5, 0.2))), s, 0.85 * (1.0 - uNight)) * uTint * 1.15;
  c = mix(c, uTint * 1.5, exp(-el * 7.0) * 0.6);
  float mu = max(dot(d, uSunD), 0.0);
  c += uSunC * (pow(mu, 900.0) * 9.0 + pow(mu, 60.0) * 0.35 + pow(mu, 8.0) * 0.10);
  // Stars, where it is dark enough and no cloud is in the way.
  vec3 q = d * 190.0, id = floor(q), f = fract(q) - 0.5;
  float st = step(0.9965, h3(id)) * smoothstep(0.35, 0.05, length(f)) * smoothstep(0.05, 0.4, el);
  c += st * uNight * (1.0 - smoothstep(0.3, 0.9, dot(s, vec3(0.333)))) * (0.6 + 0.4 * sin(uTime * 3.0 + h3(id.yzx) * 90.0)) * 0.8;
  gl_FragColor = vec4(c, 1.0);
}`;

/** The light in the air: the sun where nothing stands in its way, the searchlight's beam, the sky's own. */
const air = /* glsl */ `
#include <packing>
uniform sampler2D tSun;
uniform mat4 uSunM;
uniform vec3 uSunD;
uniform vec3 uSunC;
uniform vec3 uHazeC;
uniform float uDens;
uniform vec3 uSpotP;
uniform vec3 uSpotD;
uniform vec3 uSpotC;
uniform float uTime;
uniform sampler2D tNoise;
vec4 air(vec3 p, vec3 dir){
  float n = texture2D(tNoise, p.xz * 0.045 + vec2(uTime * 0.004, p.y * 0.05)).r + texture2D(tNoise, p.zy * 0.11 - uTime * 0.005).g;
  float d = uDens * (0.3 + 0.7 * n) * (1.0 + 1.6 * smoothstep(7.5, 1.0, p.y)) * smoothstep(40.0, 14.0, p.y);
  vec4 q = uSunM * vec4(p, 1.0);
  float lit = 1.0;
  if (all(greaterThan(q.xyz, vec3(0.0))) && all(lessThan(q.xyz, vec3(1.0)))) lit = step(q.z - 0.0015, unpackRGBAToDepth(texture2D(tSun, q.xy)));
  float mu = dot(dir, uSunD), ph = 0.35 + 2.2 * pow(max(mu, 0.0), 6.0);
  vec3 s = uHazeC + uSunC * ph * lit;
  vec3 l = p - uSpotP;
  float r2 = dot(l, l), co = dot(l, uSpotD) / sqrt(r2 + 1e-4);
  s += uSpotC * smoothstep(0.88, 0.97, co) / (1.0 + r2);
  return vec4(s * d, d);
}`;

const pollenVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uPx;
uniform vec3 uEye;
uniform vec3 uCol;
uniform sampler2D tSun;
uniform mat4 uSunM;
varying vec3 vC;
#include <packing>
void main(){
  // A box of air that goes along with the drone.
  vec3 p = position * 14.0 + vec3(sin(uTime * 0.2 + aSeed * 40.0) * 0.5 + uTime * 0.12, sin(uTime * 0.13 + aSeed * 23.0) * 0.6 - uTime * 0.03, cos(uTime * 0.17 + aSeed * 31.0) * 0.5);
  p = uEye + mod(p - uEye, 14.0) - 7.0;
  vec4 q = uSunM * vec4(p, 1.0);
  float lit = step(q.z - 0.0015, unpackRGBAToDepth(textureLod(tSun, q.xy, 0.0)));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float d = max(-mv.z, 0.05), s = uPx * (0.004 + 0.006 * aSeed * aSeed) / d;
  gl_PointSize = clamp(s, 1.5, 16.0);
  gl_Position = projectionMatrix * mv;
  vC = uCol * (0.12 + lit) * min(1.0, s * s / 2.5) * smoothstep(0.2, 0.9, d) * smoothstep(7.0, 4.5, d) * (0.5 + 0.5 * sin(uTime * (0.7 + aSeed) + aSeed * 70.0));
}`;
const pollenFragment = /* glsl */ `
varying vec3 vC;
void main(){ gl_FragColor = vec4(vC * smoothstep(0.5, 0.15, length(gl_PointCoord - 0.5)), 1.0); }`;

/** Ivy: four leaves round a stalk, standing off the wall. Grass: blades. Both grow along +Y. */
function tuft(grass: boolean) {
  const P: number[] = [], C: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], sa: number, sc: number) => {
    P.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (const k of [sa, (sa + sc) / 2, sc, sa, sc, (sa + sc) / 2]) C.push(k, k, k);
  };
  if (grass) {
    for (let i = 0; i < 5; i++) {
      const a = i * 2.4, r = 0.10 + 0.12 * hash(i * 3.1), h = 0.55 + 0.45 * hash(i * 7.3), l = 0.25 + 0.3 * hash(i * 5.7), x = Math.cos(a), z = Math.sin(a), w = 0.045;
      const bx = x * r, bz = z * r, mx = x * (r + l * 0.35), mz = z * (r + l * 0.35), tx = x * (r + l), tz = z * (r + l);
      quad([bx - z * w, 0, bz + x * w], [bx + z * w, 0, bz - x * w], [mx + z * w * 0.8, h * 0.6, mz - x * w * 0.8], [mx - z * w * 0.8, h * 0.6, mz + x * w * 0.8], 0.45, 0.95);
      P.push(mx - z * w * 0.8, h * 0.6, mz + x * w * 0.8, mx + z * w * 0.8, h * 0.6, mz - x * w * 0.8, tx, h, tz); C.push(0.95, 0.95, 0.95, 0.95, 0.95, 0.95, 1.2, 1.2, 1.2);
    }
  } else {
    for (let i = 0; i < 5; i++) {
      const a = i * 2.39 + 0.4, x = Math.cos(a), z = Math.sin(a), r = 0.12 + 0.28 * hash(i * 2.3), y = 0.12 + 0.35 * hash(i * 4.9), l = 0.42 + 0.2 * hash(i * 6.1), w = 0.2, t = (hash(i * 8.7) - 0.3) * 0.5;
      const at = (f: number, sd: number, dip: number) => [x * (r + l * f) - z * w * sd, y + t * l * f - dip, z * (r + l * f) + x * w * sd];
      quad(at(0, 0, 0), at(0.38, 1, 0.05), at(1, 0, 0.09), at(0.42, 0, -0.01), 0.55, 1.15);
      quad(at(0, 0, 0), at(0.42, 0, -0.01), at(1, 0, 0.09), at(0.38, -1, 0.05), 0.55, 1.1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
  g.computeVertexNormals();
  // Lit mostly as the surface they grow from, so that a bed of them reads as one.
  const n = g.getAttribute('normal');
  for (let i = 0; i < n.count; i++) { const y = n.getY(i) < 0 ? -1 : 1, v = new THREE.Vector3(n.getX(i) * y * 0.8, Math.abs(n.getY(i)) + 0.7, n.getZ(i) * y * 0.8).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  return g;
}

async function setupNeapolis(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  const scene = new THREE.Scene();
  const [L, tSky, grown] = await Promise.all([
    loadLayers('scenes/hd', ['rock_pitted_mossy', 'concrete_pavers_02', 'rock_wall_10', 'white_plaster_rough_01'], 8),
    texture('scenes/neapolis/sky.webp', { repeat: true }),
    fetch(new URL('scenes/neapolis/growth.bin', document.baseURI)).then((r) => { if (!r.ok) throw new Error(`${r.status} fetching growth.bin`); return r.arrayBuffer(); }),
  ]);
  tSky.wrapT = THREE.ClampToEdgeWrapping;
  const noise = noiseTexture();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.add(root);
  root.updateMatrixWorld(true);

  let flight: Flight | null = null;
  root.traverse((o) => {
    if (!flight && typeof o.userData?.sr === 'string') flight = JSON.parse(o.userData.sr);
  });
  if (!flight) throw new Error('neapolis.glb has no flight data');
  const fl: Flight = flight;
  const nSamples = fl.cam.length / 3;
  const pathSeconds = fl.frames / fl.fps;

  // --- Sort the meshes into ruin and synths. --------------------------------------
  const synthNodes: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (/^(HERO|extra)_/.test(o.name)) synthNodes.push(o);
  });
  const isSynth = new Set<THREE.Object3D>();
  for (const n of synthNodes) n.traverse((o) => isSynth.add(o));

  const synthMats: THREE.MeshStandardMaterial[] = [];
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshStandardMaterial;
    o.castShadow = o.receiveShadow = true;
    if (isSynth.has(o)) {
      if (!synthMats.includes(m)) {
        m.envMapIntensity = 1.1;
        if (m.map) m.map.anisotropy = 8;
        // The panels' own artwork is what lights up when they are "on".
        if (m.map && !m.emissiveMap) m.emissiveMap = m.map;
        m.emissive = new THREE.Color(0, 0, 0);
        m.onBeforeCompile = (sh) => {
          // The print more than the case it is printed on.
          sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            { float l = dot(diffuseColor.rgb, vec3(0.333)); totalEmissiveRadiance *= 0.25 + 3.0 * l * l; }`);
        };
        synthMats.push(m);
      }
      return;
    }
    {
      const g = o.geometry as THREE.BufferGeometry, pa = g.getAttribute('position'), ix = g.index!, keep: number[] = [], w = new THREE.Vector3();
      const out = new Uint8Array(pa.count);
      for (let i = 0; i < pa.count; i++) { w.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld); out[i] = outside(w.x, w.z) > 0.12 ? 1 : 0; }
      for (let i = 0; i < ix.count; i += 3) { const a = ix.getX(i), b = ix.getX(i + 1), c = ix.getX(i + 2); if (out[a] + out[b] + out[c] < 2) keep.push(a, b, c); }
      g.setIndex(keep);
    }
    // The scan. Part of its light is in the photograph; it is evened out a
    // little, and the sun here does the rest.
    const sm = new THREE.MeshStandardMaterial({
      map: m.map, bumpMap: m.map, bumpScale: 2.2, roughness: 0.92, envMapIntensity: 1,
      // Decimating the scan flipped a few triangles; with culling they show as
      // slivers of sky through the stone.
      side: THREE.DoubleSide,
    });
    if (m.map) m.map.anisotropy = 8;
    m.dispose();
    remaster(sm, L, { layer: 'rock_pitted_mossy', tile: 0.85, grain: 0.4, relief: 0.4, gloss: 0.25 }, 'neap-scan', (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('surfSample();', `surfSample();
        {
          float lo = dot(textureLod(map, vMapUv, 6.0).rgb, vec3(0.333));
          diffuseColor.rgb *= 1.25 * pow(0.16 / max(lo, 0.025), 0.42);
          // Stone keeps its relief; what is green is left to the leaves.
          float gr = smoothstep(0.0, 0.08, diffuseColor.g - 0.5 * (diffuseColor.r + diffuseColor.b));
          surfC = mix(surfC, uLayMean, gr * 0.8); surfNW *= 1.0 - gr * 0.7;
        }`);
    });
    o.material = sm;
  });

  const box = new THREE.Box3().setFromObject(root);
  const centre = box.getCenter(new THREE.Vector3());

  const square = buildSquare(scene, L, noise);

  // --- What grows on it. ----------------------------------------------------------------
  const wind = { uTime: { value: 0 }, uWind: { value: 0.5 } };
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.5, envMapIntensity: 0.9 });
  const leaves: { mesh: THREE.InstancedMesh; n: number; at: THREE.Vector3 }[] = [];
  {
    leafMat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, wind);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind;').replace('#include <begin_vertex>', `#include <begin_vertex>
        { vec3 o = instanceMatrix[3].xyz; float k = uTime * 1.9 + o.x * 1.3 + o.z * 0.9, g = 0.5 + 0.5 * sin(uTime * 0.5 + o.x * 0.35 - o.z * 0.2);
          transformed.xz += vec2(sin(k + position.x * 5.0), cos(k * 1.27 + position.z * 5.0)) * position.y * uWind * (0.06 + 0.22 * g); }`)
        // Both faces of a leaf are lit alike.
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>');
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;');
    };
    const dv = new DataView(grown), n = grown.byteLength / 16, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), nv = new THREE.Vector3(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color();
    const cells = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const key = `${Math.floor(dv.getInt16(i * 16, true) / 1800 / 5)},${Math.floor(dv.getInt16(i * 16 + 4, true) / 1800 / 5)},${dv.getUint8(i * 16 + 13)}`;
      (cells.get(key) ?? cells.set(key, []).get(key)!).push(i);
    }
    const geo = [tuft(false), tuft(true)];
    for (const [key, ids] of cells) {
      // Shuffled, so that drawing fewer of a far cell thins it evenly.
      ids.sort((a, b) => hash(a * 0.731) - hash(b * 0.731));
      const grass = key.endsWith('1'), mesh = new THREE.InstancedMesh(geo[grass ? 1 : 0], leafMat, ids.length);
      ids.forEach((i, k) => {
        const o = i * 16;
        pv.set(dv.getInt16(o, true), dv.getInt16(o + 2, true), dv.getInt16(o + 4, true)).divideScalar(1800);
        nv.set(dv.getInt8(o + 6), dv.getInt8(o + 7), dv.getInt8(o + 8)).divideScalar(127);
        // Grass stands up; ivy leans out of the wall and droops.
        if (grass) nv.y += 1.5; else nv.y += 0.15;
        q.setFromUnitVectors(up, nv.normalize()).multiply(q2.setFromAxisAngle(up, hash(i * 1.37) * 6.283));
        const z = (grass ? 0.10 : 0.085) + (dv.getUint8(o + 9) / 255) * (grass ? 0.17 : 0.10);
        mesh.setMatrixAt(k, m4.compose(pv, q, sv.set(z, z * (grass ? 1.1 : 1), z)));
        c.setRGB(dv.getUint8(o + 10) / 255, dv.getUint8(o + 11) / 255, dv.getUint8(o + 12) / 255, THREE.SRGBColorSpace);
        // Evened towards one green, and no darker than a leaf in the shade.
        const l = Math.max(0.035, (c.r + c.g + c.b) / 3), v = 0.75 + 0.6 * hash(i * 2.71);
        c.setRGB(c.r * 0.42 + l * 0.30, c.g * 0.5 + l * 0.66, c.b * 0.35 + l * 0.08).multiplyScalar((v * 0.075) / Math.pow(l, 0.6) / 0.26);
        mesh.setColorAt(k, c);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      leaves.push({ mesh, n: ids.length, at: mesh.boundingSphere!.center });
      scene.add(mesh);
    }
  }

  // --- Light. -------------------------------------------------------------------------
  const SUN_AZ = 146 * Math.PI / 180, SUN_EL = 48 * Math.PI / 180;
  const sunDir = new THREE.Vector3(Math.cos(SUN_AZ) * Math.cos(SUN_EL), Math.sin(SUN_EL), Math.sin(SUN_AZ) * Math.cos(SUN_EL));
  const sun = new THREE.DirectionalLight(0xfff0dd, 2);
  sun.target.position.set(0, 5, 0);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, 70);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const SH = 32;
  Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 5, far: 130 });
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.025; sun.shadow.radius = 1.5;
  sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = true;
  scene.add(sun, sun.target);
  const spot = new THREE.SpotLight(0xffffff, 0, 40, 0.5, 0.9, 1.2);
  scene.add(spot, spot.target);
  // A synth that is on lights the stone it stands on.
  const pools = synthNodes.filter((n) => /^HERO/.test(n.name)).map((n) => {
    const b = new THREE.Box3().setFromObject(n), l = new THREE.PointLight(0xffffff, 0, 4, 2);
    b.getCenter(l.position); l.position.y = b.max.y + 0.3;
    scene.add(l);
    return l;
  });

  // --- Sky, and the light that comes of it. ----------------------------------------------
  const skyU = { tSky: { value: tSky }, uTint: { value: new THREE.Color() }, uSunC: { value: new THREE.Color() }, uSunD: { value: sunDir }, uNight: { value: 0 }, uTime: wind.uTime, uTurn: { value: 214 / 360 - SUN_AZ / (Math.PI * 2) - 0.5 } };
  const skyMat = new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMat);
  dome.frustumCulled = false; dome.renderOrder = -1;
  scene.add(dome);
  const envScene = new THREE.Scene(), envGround = new THREE.MeshBasicMaterial({ color: 0, side: THREE.DoubleSide });
  {
    const d2 = new THREE.Mesh(dome.geometry, skyMat), gr = new THREE.Mesh(new THREE.CircleGeometry(50, 32).rotateX(-Math.PI / 2), envGround);
    const houses = new THREE.Mesh(new THREE.CylinderGeometry(30, 30, 16, 24, 1, true), envGround);
    d2.frustumCulled = false; gr.position.y = -3; houses.position.y = 4;
    envScene.add(d2, gr, houses);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null, envKey = '', envWait = 0;

  // --- Air. ------------------------------------------------------------------------------
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.needsUpdate = true;
  const sunU = { tSun: { value: blank as THREE.Texture }, uSunM: { value: sun.shadow.matrix } };
  const hazeU = {
    ...sunU, uSunD: { value: sunDir }, uSunC: { value: new THREE.Color() }, uHazeC: { value: new THREE.Color() }, uDens: { value: 0 },
    uSpotP: { value: new THREE.Vector3() }, uSpotD: { value: new THREE.Vector3() }, uSpotC: { value: new THREE.Color() }, uTime: wind.uTime, tNoise: { value: noise },
  };
  const haze = new Haze(air, hazeU, 30, 1.5);
  haze.reach = 75;
  const NP = 900, pp = new Float32Array(NP * 3), ps = new Float32Array(NP);
  for (let i = 0; i < NP; i++) { pp.set([hash(i * 1.1), hash(i * 2.3), hash(i * 3.7)], i * 3); ps[i] = hash(i * 5.9); }
  const pollenGeo = new THREE.BufferGeometry();
  pollenGeo.setAttribute('position', new THREE.BufferAttribute(pp, 3));
  pollenGeo.setAttribute('aSeed', new THREE.BufferAttribute(ps, 1));
  const pollenU = { ...sunU, uTime: wind.uTime, uPx: { value: 500 }, uEye: { value: new THREE.Vector3() }, uCol: { value: new THREE.Color() } };
  const pollen = new THREE.Points(pollenGeo, new THREE.ShaderMaterial({ uniforms: pollenU, vertexShader: pollenVertex, fragmentShader: pollenFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  pollen.frustumCulled = false;
  scene.add(pollen);

  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 250);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.5, 1.0);
  const cinema = new Cinema(scene, camera);
  cinema.occlusion(0.5, 1.25);
  cinema.collectGlows();
  // Nor the leaves: too fine for it, and too many to draw twice more.
  (cinema as any).glows.push(dome, ...leaves.map((l) => l.mesh));
  const lights: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  const cine = { ao: 1, focus: 10, aperture: 0, lens: 0, shafts: 0, lights, clear: new THREE.Color(0, 0, 0) };

  const cD = new THREE.Color();
  const cL = new THREE.Color();
  const cS = new THREE.Color();
  const cH = new THREE.Color();
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const endCam = sample(fl.cam, nSamples - 1, new THREE.Vector3());
  const endLook = sample(fl.look, nSamples - 1, new THREE.Vector3());
  const startCam = sample(fl.cam, 0, new THREE.Vector3());
  const startLook = sample(fl.look, 0, new THREE.Vector3());

  /** The baked flight at a time in seconds, looping through a bridge arc. */
  let onBridge = 0;   // 0 on the flight, up to 1 halfway round the arc
  function tour(t: number) {
    const total = pathSeconds + BRIDGE_SECONDS;
    const tt = ((t % total) + total) % total;
    onBridge = 0;
    if (tt < pathSeconds) {
      const f = (tt * fl.fps) / fl.step;
      sample(fl.cam, f, pos);
      sample(fl.look, f, look);
      return;
    }
    // Swing round the site, high, from where the flight ends to where it starts.
    const s = ease((tt - pathSeconds) / BRIDGE_SECONDS);
    onBridge = Math.min(1, Math.sin(Math.PI * s) * 2);
    const aE = Math.atan2(endCam.z - centre.z, endCam.x - centre.x);
    let aS = Math.atan2(startCam.z - centre.z, startCam.x - centre.x);
    if (aS - aE > Math.PI) aS -= Math.PI * 2;
    if (aE - aS > Math.PI) aS += Math.PI * 2;
    const rE = Math.hypot(endCam.x - centre.x, endCam.z - centre.z);
    const rS = Math.hypot(startCam.x - centre.x, startCam.z - centre.z);
    const ang = aE + (aS - aE) * s;
    const r = rE + (rS - rE) * s;
    pos.set(centre.x + Math.cos(ang) * r, endCam.y + (startCam.y - endCam.y) * s + Math.sin(Math.PI * s) * 4,
      centre.z + Math.sin(ang) * r);
    look.copy(endLook).lerp(startLook, s);
  }

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const rv = (id: string) => Math.max(0, (u[`${id}_react`]?.value as number) ?? 0);
      const vis = (id: string) => ((u[`${id}_visible`]?.value as number) ?? 1) > 0.5;
      const beat = Math.pow(Math.sin(((u.iBeat.value as number) % 1) * Math.PI * 2) * 0.5 + 0.5, 6)
                 * (u.iCamReact.value as number);

      linColour(u.daylight_color.value, cD);
      linColour(u.searchlight_color.value, cL);
      linColour(u.synths_color.value, cS);
      linColour(u.haze_color.value, cH);

      // Daylight: the sun, and the sky's light with it.
      const day = Math.min(2, rv('daylight'));
      wind.uTime.value = t;
      const bright = Math.max(cD.r, cD.g, cD.b) * day;
      const night = Math.min(1, Math.max(0, 1 - (bright - 0.12) / 0.45)) * Math.min(1, Math.max(0, 1 - ((cH.r + cH.g + cH.b) / 3 - 0.01) / 0.12));
      sun.color.copy(cD);
      sun.intensity = day * 3.3;
      skyU.uTint.value.copy(cH);
      skyU.uSunC.value.copy(cD).multiplyScalar(Math.min(1.5, day));
      skyU.uNight.value = night;
      square.night.value = night * 1.6;
      square.bulbs.color.setRGB(1, 0.62, 0.3).multiplyScalar(0.05 + night * 9);
      (scene as any).environmentIntensity = 0.1 + day * 0.95;
      wind.uWind.value = vis('growth') ? rv('growth') : 0;

      // Synths powered up.
      const glow = vis('synths') ? rv('synths') * (1 + beat * 1.2) : 0;
      for (const m of synthMats) m.emissive.copy(cS).multiplyScalar(glow * 1.1);
      for (const l of pools) { l.color.copy(cS); l.intensity = glow * 2.2; }

      // Haze.
      hazeU.uDens.value = vis('haze') ? 0.0006 + rv('haze') * 0.008 : 0;
      hazeU.uHazeC.value.copy(cH).multiplyScalar(0.65);
      hazeU.uSunC.value.copy(cD).multiplyScalar(day * 1.1);
      const po = vis('pollen') ? rv('pollen') : 0;
      pollen.visible = po > 0.01;
      pollenU.uCol.value.copy(cD).multiplyScalar(po * (0.25 + day) * 1.3);

      bloom.strength = 0.08 + rv('bloom') * 0.4 + beat * 0.15;
      cine.ao = vis('ao') ? rv('ao') : 0;
      cine.lens = vis('lens') ? rv('lens') * 0.5 : 0;
      cine.shafts = cine.lens * 0.5;

      // --- Camera. -----------------------------------------------------------------
      const route = Math.floor(Math.min(1.999, Math.max(0, rv('route'))) * ROUTES.length / 2);
      const orbit = u.iCamOrbit.value as number;
      const dist = Math.min(3, Math.max(0.35, u.iCamDist.value as number));
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(110, Math.max(30, u.iCamFov.value as number));

      if (route === 0) {
        // The flight; the rig's orbit scrubs along it.
        tour(t + orbit * 4);
      } else if (route === 1) {
        // Hold on one synth for two bars, drifting through its hover, then cut.
        const beats = (u.iBeat.value as number) / INSPECT_BEATS;
        const stop = fl.stops[((Math.floor(beats) % fl.stops.length) + fl.stops.length) % fl.stops.length];
        const local = beats - Math.floor(beats);
        const f = (stop.frame - 1 + local * HOVER_FRAMES) / fl.step;
        sample(fl.cam, f, pos);
        sample(fl.look, f, look);
        // Pull back or lean in with the rig's distance, along the line of sight.
        a.copy(pos).sub(look);
        pos.copy(look).add(a.multiplyScalar(0.6 + 0.4 * dist));
        pos.y += hgt * 0.4;
      } else {
        // High over the site, circling.
        const ang = orbit + t * 0.04;
        const r = 9 + 7 * dist;
        pos.set(centre.x + Math.cos(ang) * r, box.max.y + 4 + hgt * 3, centre.z + Math.sin(ang) * r);
        look.set(centre.x, box.min.y + (box.max.y - box.min.y) * 0.3, centre.z);
      }

      // Clear of the pines, where the camera is not on its planned flight.
      if (route === 2 || (route === 0 && onBridge)) {
        let low = pos.y;
        for (const c of square.crowns) {
          const d = Math.hypot(pos.x - c.x, pos.z - c.z);
          low = Math.max(low, pos.y + (c.y + 7 - pos.y) * (1 - THREE.MathUtils.smoothstep(d, 5, 14)));
        }
        pos.y += (low - pos.y) * (route === 2 ? 1 : onBridge);
      }

      // The drone holding itself in the air.
      const dr = vis('drift') ? rv('drift') : 0;
      b.set(Math.sin(t * 1.31) + Math.sin(t * 2.7 + 1.2) * 0.4,
            Math.sin(t * 1.73 + 0.4) + Math.sin(t * 3.1) * 0.3,
            Math.cos(t * 1.07 + 2.0) + Math.sin(t * 2.3 + 0.7) * 0.4).multiplyScalar(0.04 * dr);
      pos.add(b);
      look.addScaledVector(b, 0.6);
      pos.y += beat * 0.03 * dr;

      camera.position.copy(pos);
      camera.lookAt(look);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      for (const l of leaves) l.mesh.count = Math.ceil(l.n * Math.min(1, Math.max(0.35, 1.25 - l.at.distanceTo(pos) / 26)));
      pollenU.uEye.value.copy(pos);
      lights[0].pos.copy(pos).addScaledVector(sunDir, 200);
      lights[0].color.copy(cD);
      lights[0].k = Math.min(1.5, day) * 0.8 * (1 - skyU.uNight.value);

      // The searchlight rides under the drone and looks where it looks.
      spot.position.copy(pos).y -= 0.15;
      spot.target.position.copy(look);
      spot.color.copy(cL);
      spot.intensity = vis('searchlight') ? rv('searchlight') * 24 * (1 + beat * 1.5) : 0;
      hazeU.uSpotP.value.copy(spot.position);
      hazeU.uSpotD.value.copy(look).sub(spot.position).normalize();
      hazeU.uSpotC.value.copy(cL).multiplyScalar(spot.intensity * 0.2);
    },
    render(r, rt) {
      // The sky's light, taken again when its colour has settled.
      const key = cH.getHexString() + cD.getHexString() + Math.round(skyU.uNight.value * 4);
      if (key !== envKey && envWait-- <= 0) {
        envKey = key; envWait = 20;
        const was = skyU.uSunC.value.clone();
        // The sun itself lights the scene as a lamp; here only the glow round it.
        skyU.uSunC.value.copy(cD).multiplyScalar(0.12);
        const tint = skyU.uTint.value.clone(), gy = (tint.r + tint.g + tint.b) / 3;
        skyU.uTint.value.lerp(new THREE.Color(gy, gy, gy), 0.75);
        envGround.color.copy(cD).multiplyScalar(0.2).lerp(cH, 0.25);
        envRT?.dispose();
        envRT = pmrem.fromScene(envScene, 0, 0.1, 200);
        scene.environment = envRT.texture;
        skyU.uSunC.value.copy(was); skyU.uTint.value.copy(tint);
      }
      cinema.render(r, rt, cine);
      sunU.tSun.value = sun.shadow.map?.texture ?? blank;
      haze.render(r, camera, cinema.depth, rt);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      bloom.setSize(W, H); cinema.setSize(W, H); haze.setSize(W, H);
      pollenU.uPx.value = H;
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  return runtime;
}

const bufferShader = `
// Neapolis is a scene shader: Buffer A is the GLB scene, rendered in three.js
// (shaders/scene-neapolis.ts). Edit the image pass to regrade it.
precision highp float;
varying vec2 vUv;
void main(){ gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }
`;

/* The image pass: tone map, a little lens, grain — and, with the HUD shown, a
 * drone's on-screen display: frame brackets, a crosshair, a blinking REC. */
const imageShader = `${imageHead}
${hdImageHead}
uniform float hud_react;
uniform float hud_visible;
uniform vec3 hud_color;

void main(){
  vec3 c = hdFinish(hdTone(pow(hdScene(vUv, 1.0) * 1.12, vec3(1.22))), 0.4, 0.022);

  if(hud_visible > 0.5){
    vec3 hc = hud_color;
    float a = clamp(hud_react, 0.0, 1.0);
    vec2 px = vUv * iResolution.xy;
    float lw = max(1.0, iResolution.y / 540.0);
    // Corner brackets.
    vec2 q = abs(vUv - 0.5);
    vec2 e = vec2(0.44, 0.42);
    float inB = step(q.x, e.x) * step(q.y, e.y);
    float corner = step(e.x - 0.05, q.x) * step(e.y - 0.07, q.y);
    vec2 dpx = (e - q) * iResolution.xy;
    float edge = min(1.0, step(dpx.x, lw) + step(dpx.y, lw));
    float m = inB * corner * edge;
    // Crosshair: a gap in the middle.
    vec2 cp = px - iResolution.xy * 0.5;
    float ch = (step(abs(cp.y), lw * 0.6) * step(6.0 * lw, abs(cp.x)) * step(abs(cp.x), 22.0 * lw))
             + (step(abs(cp.x), lw * 0.6) * step(6.0 * lw, abs(cp.y)) * step(abs(cp.y), 22.0 * lw));
    m = max(m, min(ch, 1.0));
    // Horizon ticks at the sides.
    float tick = step(abs(cp.y), lw * 0.6) * step(0.30 * iResolution.x, abs(cp.x)) * step(abs(cp.x), 0.33 * iResolution.x);
    m = max(m, tick);
    c = mix(c, hc, m * a * 0.85);
    // REC: a red dot top left, blinking once a second.
    vec2 p = vUv * iResolution.xy / iResolution.y;
    float dot1 = smoothstep(0.014, 0.010, length(p - vec2(0.09, 0.89)));
    c = mix(c, vec3(1.0, 0.12, 0.08), dot1 * step(0.5, fract(iTime)) * a);
  }
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const neapolis: ShaderDef = {
  id: 'neapolis',
  name: 'Neapolis',
  description:
    'A scene shader: a drone checks on synthesizers left out in the ruins of the Greek walls of Neapolis. ' +
    'Models, all CC-BY-4.0 on Sketchfab: "Neapolis Greek Walls" by artfletch; "Gary\'s Synthesizer" by Fredrik (kird3rf); ' +
    '"Moog Grandmother Semi-Modular Analog Synthesizer" by gozdemrl; "SYNTHGEN-V1 O2" by AL3K; "TR-808" by VictorBorgions; ' +
    '"Synthesizer" by Michael Perez (pixelflygraphics).',
  bufferShader,
  imageShader,
  scene: { url: 'scenes/neapolis.glb', setup: setupNeapolis },
  palettes: [
    { name: 'Afternoon', colors: { daylight: '#fff1e0', searchlight: '#ffffff', synths: '#ffd9a8', haze: '#a9b8cc', hud: '#e8f4ff' } },
    { name: 'Golden hour', colors: { daylight: '#ffc98a', searchlight: '#fff0d0', synths: '#ff9a40', haze: '#d49a6a', hud: '#ffe7c2' } },
    { name: 'Night sweep', colors: { daylight: '#3a4a7a', searchlight: '#e8f0ff', synths: '#7ab8ff', haze: '#070a14', hud: '#9cffb0' } },
    { name: 'Darkwave', colors: { daylight: '#4a2a5a', searchlight: '#ff2a6a', synths: '#ff3d8a', haze: '#0d0610', hud: '#ff6aa0' } },
    { name: 'Thermal', colors: { daylight: '#2a1a12', searchlight: '#ff7a1a', synths: '#ffd23a', haze: '#120804', hud: '#ffffff' } },
  ],
  elements: [
    {
      id: 'route',
      name: 'Route',
      description: 'Fly the planned tour of the five synths, hold on one synth at a time (cutting every two bars), or circle high over the site.',
      defaultBand: 'none',
      defaultAmount: 0,
      defaultLevel: 1 / ROUTES.length,
      canHide: false,
      defaultVisible: true,
      options: ROUTES,
    },
    {
      id: 'daylight',
      name: 'Daylight',
      description: 'The sun and the sky\'s light on everything. Pull it down for night and let the searchlight work.',
      defaultBand: 'none',
      defaultAmount: 0,
      defaultLevel: 1,
      canHide: false,
      defaultVisible: true,
      defaultColor: '#fff1e0',
    },
    {
      id: 'searchlight',
      name: 'Searchlight',
      description: "The drone's light on whatever it is looking at. On the kick, it flares.",
      defaultBand: 'low',
      defaultAmount: 0.5,
      defaultLevel: 0.15,
      canHide: true,
      defaultVisible: true,
      defaultColor: '#ffffff',
    },
    {
      id: 'synths',
      name: 'Synths',
      description: 'The panels lighting up as if the synths were powered on. On the mids, they pulse with the music.',
      defaultBand: 'mid',
      defaultAmount: 0.5,
      defaultLevel: 0.05,
      canHide: true,
      defaultVisible: true,
      defaultColor: '#ffd9a8',
    },
    {
      id: 'drift',
      name: 'Drift',
      description: 'How much the drone wobbles holding itself in the air.',
      defaultBand: 'high',
      defaultAmount: 0.4,
      defaultLevel: 0.6,
      canHide: true,
      defaultVisible: true,
    },
    {
      id: 'haze',
      name: 'Haze',
      description: 'Fog colour and density, and the sky behind the site. Hide for clear air.',
      defaultBand: 'none',
      defaultAmount: 0.2,
      defaultLevel: 0.2,
      canHide: true,
      defaultVisible: true,
      defaultColor: '#a9b8cc',
    },
    {
      id: 'bloom',
      name: 'Bloom',
      description: 'How far the light spills.',
      defaultBand: 'low',
      defaultAmount: 0.4,
      defaultLevel: 0.3,
      canHide: false,
      defaultVisible: true,
    },
    { id: 'growth', name: 'Wind', description: 'The wind in the ivy and the grass. Hide it for a still day.', defaultBand: 'mid', defaultAmount: 0.4, defaultLevel: 0.4, canHide: true, defaultVisible: true },
    { id: 'pollen', name: 'Pollen', description: 'What floats in the sunlight, drifting past the drone.', defaultBand: 'high', defaultAmount: 0.5, defaultLevel: 0.4, canHide: true, defaultVisible: true },
    lensElement,
    aoElement,
    {
      id: 'hud',
      name: 'HUD',
      description: "A drone's on-screen display over the picture: frame brackets, crosshair, horizon ticks, a blinking REC.",
      defaultBand: 'none',
      defaultAmount: 0,
      defaultLevel: 0.8,
      canHide: true,
      defaultVisible: false,
      defaultColor: '#e8f4ff',
    },
  ],
};
