/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Models, all licensed CC-BY-4.0 (links in README > Credits):
 *   "Old Car - VAZ 2107" by Arkady Gribachev; "American Road through Tunnel"
 *   by jimbogies; "Unfinished/ abandoned building in Riga" by Viesturs
 *   Dille; "Abandoned building" by Metazeon; "Road" by aesre938;
 *   "Post-apocalyptic buildings" by Helindu. Prepared by tools/prep-trassa.mjs.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { bolt, hash, imageHead, linColour, makeBeams, makeGate, option, react, sceneBuffer, shown, wob } from './scene-kit';

/*
 * "Trassa" — a scene shader: a road trip through the ruins after the Cold War.
 *
 * A rusted Lada drives an endless road across a dead country. Ruins pass —
 * an unfinished Soviet block, a gutted office, skeletal towers, a checkpoint
 * of containers — and the road dives through a tunnel under a hill. Poles
 * carry sagging wires the length of it; sodium lamps stutter; the signs are
 * kilometre posts, radiation warnings and the zone. On the horizon cooling
 * towers steam, a radio mast blinks and searchlights sweep the sky. Day,
 * dusk with a synthwave sun, or night; rain, thunder and wind on the music;
 * and the picture shot on Super 8, or taped off the telly on VHS.
 *
 * The car never moves: the world scrolls past it, and the landmarks come
 * round again on a loop, out of the fog.
 */

const VIEWS = ['Chase', 'Side', 'Hood', 'Aerial', 'Roadside'];
const TIMES = ['Day', 'Dusk', 'Night', 'Cycle'];
const FILMS = ['Super 8', 'VHS', 'Clean'];
const LOOP = 900; // metres before the landmarks come round again
const BEHIND = 120; // how far behind the car things go before they wrap
const ROAD_W = 7;
const TILE = 7; // metres of road per texture repeat
const POLE_GAP = 40;
const LAMP_GAP = 80;
const RAIN = 3000;
const DUST = 900;
const LANDMARKS = 16; // buildings round the loop, the four models used again and again
const BEND_MAX = 600; // the road curves out to here, then runs on straight

/* ------------------------------ Time of day ---------------------------- */

interface Sky { top: THREE.Color; horizon: THREE.Color; sunCol: THREE.Color; sunEl: number; amb: number; ambSky: THREE.Color; ambGround: THREE.Color; key: number; lamps: number; stars: number }
const C = (h: number) => new THREE.Color(h);
// Day, dusk, night: washed-out 70s daylight, a synthwave sunset, a cold night.
const SKIES: Sky[] = [
  { top: C(0x6f8fb0), horizon: C(0xd8cbb0), sunCol: C(0xfff0d0), sunEl: 0.55, amb: 1.1, ambSky: C(0xbfd0e0), ambGround: C(0x6a5a40), key: 2.2, lamps: 0, stars: 0 },
  { top: C(0x1a0a3a), horizon: C(0xff5a5a), sunCol: C(0xff7a3d), sunEl: 0.06, amb: 0.55, ambSky: C(0x8a4a9a), ambGround: C(0x40202a), key: 1.4, lamps: 0.6, stars: 0.3 },
  { top: C(0x02040c), horizon: C(0x101828), sunCol: C(0x9fb4ff), sunEl: 0.4, amb: 0.18, ambSky: C(0x34446a), ambGround: C(0x0a0a10), key: 0.35, lamps: 1, stars: 1 },
];
function skyAt(tod: number, out: Sky) {
  // tod 0..2 between day, dusk and night.
  const i = Math.min(1, Math.floor(tod));
  const f = Math.min(1, Math.max(0, tod - i));
  const a = SKIES[i], b = SKIES[i + 1];
  out.top.copy(a.top).lerp(b.top, f);
  out.horizon.copy(a.horizon).lerp(b.horizon, f);
  out.sunCol.copy(a.sunCol).lerp(b.sunCol, f);
  out.ambSky.copy(a.ambSky).lerp(b.ambSky, f);
  out.ambGround.copy(a.ambGround).lerp(b.ambGround, f);
  out.sunEl = a.sunEl + (b.sunEl - a.sunEl) * f;
  out.amb = a.amb + (b.amb - a.amb) * f;
  out.key = a.key + (b.key - a.key) * f;
  out.lamps = a.lamps + (b.lamps - a.lamps) * f;
  out.stars = a.stars + (b.stars - a.stars) * f;
}

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
const skyFragment = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunCol;
uniform vec3 uSunDir;
uniform float uSun;
uniform float uSynth;
uniform float uStars;
uniform float uFlash;
uniform vec3 uFlashCol;
uniform float uTime;
varying vec3 vDir;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec3 d = normalize(vDir);
  float y = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uTop, pow(y, 0.55));
  // Below the horizon: the haze colour, so the ground fades into it.
  if (d.y < 0.0) c = uHorizon * 0.9;
  // The sun or moon. At dusk it is the synthwave sun: big, striped.
  float s = dot(d, uSunDir);
  float r = acos(clamp(s, -1.0, 1.0));
  float size = mix(0.035, 0.12, uSynth);
  float disc = smoothstep(size, size * 0.92, r);
  if (uSynth > 0.01) {
    // Bands cut out of the lower half, thinner toward the top.
    float v = (d.y - uSunDir.y) / size;
    float band = step(0.5, fract(v * 7.0 + uTime * 0.35));
    float cut = v < 0.15 ? mix(1.0, band, smoothstep(0.15, -0.6, v) * 0.9 + 0.1) : 1.0;
    disc *= mix(1.0, cut, uSynth);
    // Its colour runs from yellow at the top to pink at the bottom.
    vec3 sc = mix(uSunCol, vec3(1.0, 0.85, 0.3), clamp(v * 0.6 + 0.5, 0.0, 1.0));
    c = mix(c, sc * 2.2, disc * uSun);
  } else {
    c = mix(c, uSunCol * 3.0, disc * uSun);
  }
  c += uSunCol * pow(max(s, 0.0), 32.0) * 0.5 * uSun;
  // Stars, flickering.
  vec2 g = floor(vec2(atan(d.z, d.x) * 180.0, d.y * 300.0));
  float st = step(0.9965, h21(g)) * smoothstep(0.05, 0.3, d.y);
  c += vec3(st) * uStars * (0.6 + 0.4 * sin(uTime * 3.0 + h21(g + 7.0) * 30.0));
  // Lightning lights the whole sky.
  c += uFlashCol * uFlash * (0.4 + 0.6 * smoothstep(-0.1, 0.4, d.y));
  gl_FragColor = vec4(c, 1.0);
}`;

/* ------------------------------ Particles ------------------------------ */

// Rain: streaks in a box that travels with the camera, falling and blown
// back by the wind and the car's speed.
const rainVertex = /* glsl */ `
attribute float aEnd;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uVel;
uniform float uLen;
varying float vA;
void main(){
  vec3 p = position;
  // Each drop falls through the box and wraps round.
  p += uVel * uTime;
  p = mod(p - uCenter + uBox * 0.5, uBox) + uCenter - uBox * 0.5;
  // The top end of a streak trails back along its velocity.
  p -= normalize(uVel) * uLen * aEnd;
  vA = 1.0 - aEnd * 0.8;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const rainFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAmount;
varying float vA;
void main(){ gl_FragColor = vec4(uColor * vA * uAmount, 1.0); }`;

/* ------------------------------ Road ---------------------------------- */

/** A texture from the road model's materials, by name. */
function mapOf(root: THREE.Object3D, name: string): THREE.Texture | null {
  let t: THREE.Texture | null = null;
  root.traverse((o: any) => {
    if (t || !o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m?.name === name && m.map) { t = m.map; break; }
  });
  return t;
}
function tiled(src: THREE.Texture | null, rx: number, ry: number) {
  if (!src) return null;
  const t = src.clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** A sign face drawn on a canvas. */
function signTexture(kind: number): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 256;
  const g = cv.getContext('2d')!;
  g.fillStyle = 'rgba(0,0,0,0)';
  g.clearRect(0, 0, 256, 256);
  if (kind === 0) {
    // Radiation: a yellow triangle with the trefoil.
    g.fillStyle = '#e8c21a'; g.strokeStyle = '#111'; g.lineWidth = 14;
    g.beginPath(); g.moveTo(128, 14); g.lineTo(244, 230); g.lineTo(12, 230); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#111';
    for (let i = 0; i < 3; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
      g.beginPath(); g.moveTo(128, 160); g.arc(128, 160, 52, a - 0.5, a + 0.5); g.closePath(); g.fill();
    }
    g.fillStyle = '#e8c21a'; g.beginPath(); g.arc(128, 160, 14, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#111'; g.beginPath(); g.arc(128, 160, 9, 0, Math.PI * 2); g.fill();
  } else if (kind === 1) {
    // A kilometre plate.
    g.fillStyle = '#f2f0e6'; g.fillRect(28, 40, 200, 176);
    g.strokeStyle = '#111'; g.lineWidth = 8; g.strokeRect(32, 44, 192, 168);
    g.fillStyle = '#111'; g.font = 'bold 84px Arial'; g.textAlign = 'center';
    g.fillText(String(400 + Math.floor(Math.random() * 500)), 128, 160);
  } else if (kind === 2) {
    // The zone.
    g.fillStyle = '#b3241a'; g.fillRect(8, 56, 240, 144);
    g.strokeStyle = '#f2f0e6'; g.lineWidth = 8; g.strokeRect(16, 64, 224, 128);
    g.fillStyle = '#f2f0e6'; g.font = 'bold 64px Arial'; g.textAlign = 'center';
    g.fillText('ЗОНА', 128, 130);
    g.font = 'bold 26px Arial'; g.fillText('ВЪЕЗД ЗАПРЕЩЁН', 128, 172);
  } else {
    // A speed limit.
    g.fillStyle = '#f2f0e6'; g.beginPath(); g.arc(128, 128, 112, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#c4261c'; g.lineWidth = 26; g.beginPath(); g.arc(128, 128, 98, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#111'; g.font = 'bold 96px Arial'; g.textAlign = 'center'; g.fillText('70', 128, 162);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft round glow, for lamps and lenses. */
function glowTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(cv);
}

/* ------------------------------- Setup -------------------------------- */

function setupTrassa(root: THREE.Object3D): SceneRuntime {
  const scene = new THREE.Scene();
  root.updateMatrixWorld(true);
  const part = (name: string) => root.getObjectByName(name) ?? null;

  /** Take a part out of the file, scaled, its footprint centred and its base on the ground. */
  const place = (name: string, scale: number) => {
    const o = part(name);
    if (!o) return null;
    o.removeFromParent();
    const g = new THREE.Group();
    o.position.set(0, 0, 0);
    o.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o);
    const c = b.getCenter(new THREE.Vector3());
    o.position.set(-c.x, -b.min.y, -c.z);
    g.add(o);
    g.scale.setScalar(scale);
    scene.add(g);
    return g;
  };
  const roadSrc = part('Road');
  const roadMap = mapOf(root, 'Road');
  const gravelMap = mapOf(root, 'Gravel');
  const grassMap = mapOf(root, 'Grass');

  // The car, nose to -z, at the origin.
  const car = place('Car', 0.01)!;
  car.rotation.y = Math.PI;
  const carBox = new THREE.Box3().setFromObject(car);
  const carLen = carBox.getSize(new THREE.Vector3()).z;
  car.traverse((o: any) => { if (o.isMesh) { o.castShadow = false; } });
  car.position.x = ROAD_W * 0.22; // keeping right, as it drives toward -z

  // Landmarks: the four buildings, used again and again round the loop, on
  // both sides, at their own distance from the road, angle and size. The
  // copies share geometry and textures, so they cost draw calls, not memory.
  // (The road model's tunnel hill is a thin shell of grass, which reads as a
  // wing from outside; only its road textures are used.)
  roadSrc?.removeFromParent();
  const templates = [
    { g: place('Riga', 0.01), weight: 1, alongRoad: false },
    { g: place('Building', 0.1), weight: 1.3, alongRoad: false },
    { g: place('Ruins', 2.6), weight: 1.3, alongRoad: false },
    { g: place('Props', 1.1), weight: 0.5, alongRoad: true },
  ].filter((tp) => tp.g) as { g: THREE.Group; weight: number; alongRoad: boolean }[];
  const marks: { g: THREE.Group; d: number; x: number; ry: number }[] = [];
  const used = new Set<number>();
  const totalW = templates.reduce((sum, tp) => sum + tp.weight, 0);
  for (let i = 0; i < LANDMARKS && templates.length; i++) {
    // Each model once first, then a weighted draw.
    let k = i < templates.length ? i : 0;
    if (i >= templates.length) {
      let r = hash(i * 4.7 + 0.3) * totalW;
      while (k < templates.length - 1 && r > templates[k].weight) { r -= templates[k].weight; k++; }
    }
    const tp = templates[k];
    const g = used.has(k) ? tp.g.clone() : tp.g;
    if (g !== tp.g) scene.add(g);
    used.add(k);
    g.scale.multiplyScalar(0.85 + hash(i * 2.9) * 0.35);
    g.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
    const side = hash(i * 6.1 + 1) > 0.5 ? 1 : -1;
    const reach = tp.alongRoad ? size.x / 2 : Math.hypot(size.x, size.z) / 2;
    const x = side * (ROAD_W / 2 + (tp.alongRoad ? 5 : 10) + reach + (tp.alongRoad ? 0 : hash(i * 3.3) * 45));
    const ry = tp.alongRoad ? 0 : hash(i * 8.3) * Math.PI * 2;
    marks.push({ g, d: (i + 0.5) * (LOOP / LANDMARKS) + (hash(i * 5.3) - 0.5) * 18, x, ry });
  }

  // Bends and hills, the arcade way: the road, its shoulders and the ground
  // curve away ahead in their vertex shader, x and y growing with the square
  // of the distance; everything else is placed on the same curve.
  const bendUni = { uBend: { value: new THREE.Vector3(0, 0, BEND_MAX) } };
  const bendVertex = (sh: THREE.WebGLProgramParametersWithUniforms) => {
    sh.uniforms.uBend = bendUni.uBend;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uBend;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        vec3 bw = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float bs = clamp(-bw.z, 0.0, uBend.z);
        transformed += inverse(mat3(modelMatrix)) * vec3(uBend.x * bs * bs, uBend.y * bs * bs, 0.0);
      }`);
  };

  // The endless road: the road model's own lane texture, scrolled.
  const roadTex = tiled(roadMap, 1, 1);
  const lineUni = { uLine: { value: new THREE.Color(0, 0, 0) } };
  const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.85, metalness: 0.0, color: 0x9a9a9a });
  roadMat.customProgramCacheKey = () => 'trassa-road';
  roadMat.onBeforeCompile = (sh) => {
    bendVertex(sh);
    sh.uniforms.uLine = lineUni.uLine;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uLine;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      // The painted dashes: the brightest parts of the lane texture glow.
      float paint = smoothstep(0.42, 0.62, dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15)));
      totalEmissiveRadiance += uLine * paint;`);
  };
  const ROAD_LEN = LOOP + BEHIND;
  // Two lanes, side by side, each a tile wide.
  const lanes: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    // In 5 m pieces, so no triangle reaches far behind the camera.
    const geo = new THREE.PlaneGeometry(ROAD_W / 2, ROAD_LEN, 1, Math.round(ROAD_LEN / 5));
    geo.rotateX(-Math.PI / 2);
    const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * (ROAD_LEN / TILE));
    const m = new THREE.Mesh(geo, roadMat);
    m.position.set((s * ROAD_W) / 4, 0.01, BEHIND - ROAD_LEN / 2);
    // The left lane is the texture mirrored, so the dashes meet in the middle.
    if (s < 0) m.scale.x = -1;
    scene.add(m);
    lanes.push(m);
  }
  // Gravel shoulders, and the wasteland.
  const gravelTex = tiled(gravelMap, 1, ROAD_LEN / 3);
  const shoulderMat = new THREE.MeshStandardMaterial({ map: gravelTex, roughness: 1, color: 0x8a8278 });
  shoulderMat.onBeforeCompile = bendVertex;
  shoulderMat.customProgramCacheKey = () => 'trassa-bend';
  for (const s of [-1, 1]) {
    const geo = new THREE.PlaneGeometry(3, ROAD_LEN, 1, Math.round(ROAD_LEN / 5));
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, shoulderMat);
    m.position.set(s * (ROAD_W / 2 + 1.5), 0.005, BEHIND - ROAD_LEN / 2);
    scene.add(m);
  }
  const groundTex = tiled(grassMap, 300, 300);
  // Dried out: the grass texture tinted to dead straw.
  const groundMat = new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1, color: 0xd8c08a });
  groundMat.onBeforeCompile = bendVertex;
  groundMat.customProgramCacheKey = () => 'trassa-bend';
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000, 120, 120).rotateX(-Math.PI / 2), groundMat);
  ground.position.y = -0.02;
  scene.add(ground);

  // Telegraph poles down the right, with sagging wires to the next one.
  const poles: { g: THREE.Group; d: number }[] = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a2e24, roughness: 0.9 });
  const wireMat = new THREE.LineBasicMaterial({ color: 0x111111 });
  for (let i = 0; i < LOOP / POLE_GAP; i++) {
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 9, 6), poleMat);
    post.position.y = 4.5;
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.12), poleMat);
    bar.position.y = 8.4;
    g.add(post, bar);
    for (const wx of [-0.9, 0, 0.9]) {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k <= 16; k++) {
        const s = k / 16;
        pts.push(new THREE.Vector3(wx, 8.5 - Math.sin(Math.PI * s) * 1.1, -s * POLE_GAP));
      }
      g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
    }
    g.position.x = ROAD_W / 2 + 4;
    g.rotation.z = (hash(i * 3.3) - 0.5) * 0.08; // leaning, unmaintained
    scene.add(g);
    poles.push({ g, d: i * POLE_GAP });
  }

  // Sodium lamps down the left, a pool of light under each.
  const glowTex = glowTexture();
  const lamps: { g: THREE.Group; d: number; head: THREE.Sprite; pool: THREE.Mesh; seed: number; x: number }[] = [];
  const lampPostMat = new THREE.MeshStandardMaterial({ color: 0x6a6a66, roughness: 0.8 });
  const poolGeo = new THREE.CircleGeometry(4.5, 24).rotateX(-Math.PI / 2);
  for (let i = 0; i < LOOP / LAMP_GAP; i++) {
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 8, 0.22), lampPostMat);
    post.position.y = 4;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.16, 0.2), lampPostMat);
    arm.position.set(1.1, 7.9, 0);
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    head.position.set(2.2, 7.75, 0);
    head.scale.setScalar(2.2);
    const pool = new THREE.Mesh(poolGeo, new THREE.MeshBasicMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    pool.position.set(2.2, 0.03, 0);
    g.add(post, arm, head, pool);
    g.position.x = -(ROAD_W / 2 + 2);
    scene.add(g);
    lamps.push({ g, d: i * LAMP_GAP + 17, head, pool, seed: hash(i * 7.7), x: g.position.x });
  }

  // Signs: radiation, kilometre posts, the zone, a speed limit.
  const signs: { g: THREE.Group; d: number; x: number }[] = [];
  const signPostMat = new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.7 });
  for (let i = 0; i < 6; i++) {
    const kind = [1, 0, 3, 1, 2, 0][i];
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6), signPostMat);
    post.position.y = 1.2;
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), new THREE.MeshStandardMaterial({ map: signTexture(kind), transparent: true, alphaTest: 0.1, roughness: 0.6, side: THREE.DoubleSide }));
    face.position.y = 2.6;
    g.add(post, face);
    const right = i % 2 === 0;
    g.position.x = right ? ROAD_W / 2 + 1.6 : -(ROAD_W / 2 + 1.6);
    g.rotation.z = (hash(i * 9.1) - 0.5) * 0.14;
    scene.add(g);
    signs.push({ g, d: 60 + i * 150, x: g.position.x });
  }

  // The horizon: cooling towers steaming, a radio mast, searchlights. Far
  // enough that they never come any nearer.
  const farMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
  const tower = new THREE.LatheGeometry(
    Array.from({ length: 12 }, (_, i) => {
      const y = i / 11;
      return new THREE.Vector2(38 * (0.62 + 0.38 * Math.pow(Math.abs(y - 0.72) / 0.72, 1.6)), y * 120);
    }), 32);
  const towers = new THREE.Group();
  for (const [x, z] of [[-620, -1500], [-470, -1620]]) {
    const m = new THREE.Mesh(tower, farMat);
    m.position.set(x, 0, z);
    towers.add(m);
  }
  scene.add(towers);
  // Steam from the towers: soft billboards rising and drifting.
  const steam: THREE.Sprite[] = [];
  const steamMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, depthWrite: false, fog: false, opacity: 0.35 });
  for (let i = 0; i < 24; i++) {
    const s = new THREE.Sprite(steamMat);
    scene.add(s);
    steam.push(s);
  }
  const mast = new THREE.Group();
  const mastBody = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 4, 260, 4, 1, true), farMat);
  mastBody.position.y = 130;
  mast.add(mastBody);
  const beacons: THREE.Sprite[] = [];
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff0000, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    b.position.y = 60 + i * 66;
    b.scale.setScalar(26);
    mast.add(b);
    beacons.push(b);
  }
  mast.position.set(520, 0, -1350);
  scene.add(mast);
  // Searchlights: long beams from behind the horizon, sweeping.
  const searchGeo = new THREE.ConeGeometry(18, 900, 24, 1, true);
  searchGeo.translate(0, -450, 0);
  searchGeo.rotateX(Math.PI);
  const searchMat = new THREE.MeshBasicMaterial({ map: null, color: 0xffffff, transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const searches: THREE.Mesh[] = [];
  for (const x of [-300, 160, 640]) {
    const m = new THREE.Mesh(searchGeo, searchMat);
    m.position.set(x, 0, -1300);
    scene.add(m);
    searches.push(m);
  }

  // The car's lights: real spots for the road, glows for the lenses, and a
  // beam you can see in rain and haze.
  const front = -carLen / 2 + 0.15;
  const heads: THREE.SpotLight[] = [];
  const lenses: THREE.Sprite[] = [];
  const beams: THREE.Mesh[] = [];
  const beamGeo = new THREE.ConeGeometry(2.2, 18, 20, 1, true);
  // Tip at the lamp, opening forward (-z).
  beamGeo.translate(0, -9, 0);
  beamGeo.rotateX(Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  for (const sx of [-0.55, 0.55]) {
    const s = new THREE.SpotLight(0xffffff, 0, 90, 0.42, 0.55, 1.4);
    s.position.set(car.position.x + sx, 0.72, front);
    s.target.position.set(car.position.x + sx * 2, 0, front - 30);
    scene.add(s, s.target);
    heads.push(s);
    const lens = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    lens.position.set(car.position.x + sx, 0.72, front - 0.05);
    lens.scale.setScalar(0.9);
    scene.add(lens);
    lenses.push(lens);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.copy(s.position);
    beam.rotation.x = -0.05;
    scene.add(beam);
    beams.push(beam);
  }
  const back = carLen / 2 - 0.1;
  const tails: THREE.Sprite[] = [];
  for (const sx of [-0.6, 0.6]) {
    const t = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff0000, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    t.position.set(car.position.x + sx, 0.78, back + 0.05);
    t.scale.setScalar(0.7);
    scene.add(t);
    tails.push(t);
  }
  const tailLight = new THREE.PointLight(0xff0000, 0, 9, 1.8);
  tailLight.position.set(car.position.x, 0.8, back + 0.8);
  scene.add(tailLight);

  // Sun or moon, the sky's own light, and the lightning.
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  scene.add(hemi, sun, sun.target);
  const skyUni = {
    uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSunCol: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3(0, 0.3, -1) }, uSun: { value: 1 }, uSynth: { value: 0 }, uStars: { value: 0 },
    uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color() }, uTime: { value: 0 },
  };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2500, 48, 24), new THREE.ShaderMaterial({
    uniforms: skyUni, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false, fog: false,
  }));
  sky.renderOrder = -1;
  scene.add(sky);
  const bolts = makeBeams(40, 1.2, 7);
  scene.add(bolts.group);
  const boltPts = Array.from({ length: 31 }, () => new THREE.Vector3());

  // Rain.
  const rPos = new Float32Array(RAIN * 2 * 3);
  const rEnd = new Float32Array(RAIN * 2);
  for (let i = 0; i < RAIN; i++) {
    const x = (Math.random() - 0.5) * 60, y = Math.random() * 30, z = (Math.random() - 0.5) * 60;
    for (let k = 0; k < 2; k++) { rPos.set([x, y, z], (i * 2 + k) * 3); rEnd[i * 2 + k] = k; }
  }
  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(rPos, 3));
  rGeo.setAttribute('aEnd', new THREE.BufferAttribute(rEnd, 1));
  const rainUni = {
    uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(60, 30, 60) },
    uVel: { value: new THREE.Vector3(0, -14, 0) }, uLen: { value: 0.6 }, uColor: { value: new THREE.Color() }, uAmount: { value: 0 },
  };
  const rain = new THREE.LineSegments(rGeo, new THREE.ShaderMaterial({
    uniforms: rainUni, vertexShader: rainVertex, fragmentShader: rainFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  rain.frustumCulled = false;
  scene.add(rain);
  // Wind: dust and ash streaming across, the same way.
  const dPos = new Float32Array(DUST * 3);
  for (let i = 0; i < DUST; i++) dPos.set([(Math.random() - 0.5) * 80, Math.random() * 12, (Math.random() - 0.5) * 80], i * 3);
  const dGeo = new THREE.BufferGeometry();
  dGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  const dustMat = new THREE.PointsMaterial({ map: glowTex, size: 0.18, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0.5 });
  const dust = new THREE.Points(dGeo, dustMat);
  dust.frustumCulled = false;
  scene.add(dust);

  // Old 3D: every vertex snapped to a coarse screen grid, as the consoles of
  // the 90s did for want of precision, so the geometry wobbles as it moves;
  // and textures sampled blocky.
  const snapUni = { uSnap: { value: new THREE.Vector2(0, 0) } };
  const snapped = new Set<THREE.Material>();
  const retroTex = new Set<THREE.Texture>();
  scene.traverse((o: any) => {
    if (!(o.isMesh || o.isLine)) return;
    for (const m of (Array.isArray(o.material) ? o.material : [o.material]) as THREE.Material[]) {
      if (!m || snapped.has(m) || (m as any).isShaderMaterial) continue;
      snapped.add(m);
      for (const k of ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
        const tx = (m as any)[k] as THREE.Texture | undefined;
        if (tx) retroTex.add(tx);
      }
      const prev = m.onBeforeCompile.bind(m);
      const prevKey = m.customProgramCacheKey.bind(m);
      m.onBeforeCompile = (sh, r) => {
        prev(sh, r);
        sh.uniforms.uSnap = snapUni.uSnap;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nuniform vec2 uSnap;')
          .replace('#include <project_vertex>', `#include <project_vertex>
          // Only in front of the camera: a vertex behind it divides by a depth
          // near zero, lands anywhere, and folds its triangle across the screen.
          if (uSnap.x > 0.0 && gl_Position.w > 1.0) gl_Position.xy = floor(gl_Position.xy / gl_Position.w * uSnap + 0.5) / uSnap * gl_Position.w;`);
      };
      m.customProgramCacheKey = () => prevKey() + '|snap';
      m.needsUpdate = true;
    }
  });
  let retroBlocky = false;

  scene.fog = new THREE.FogExp2(0x000000, 0.004);
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 6000);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.5, 0.6);

  const skyNow: Sky = { top: new THREE.Color(), horizon: new THREE.Color(), sunCol: new THREE.Color(), sunEl: 0, amb: 0, ambSky: new THREE.Color(), ambGround: new THREE.Color(), key: 0, lamps: 0, stars: 0 };
  const cH = new THREE.Color(), cT = new THREE.Color(), cR = new THREE.Color(), cL = new THREE.Color(), cY = new THREE.Color();
  const cN = new THREE.Color(), cS = new THREE.Color(), cB = new THREE.Color(), cU = new THREE.Color(), cZ = new THREE.Color();
  const v = new THREE.Vector3(), look = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  let D = 0, lastT = -1, lastWall = -1, pulse = 0, lastBeat = -1;
  let flash = 0, strikeAt = -10, strikeX = 0, strikeZ = 0, todCycle = 0;
  const headGate = makeGate(0.85, 0.08), thunderGate = makeGate(0.75, 0.05), searchGate = makeGate(0.65, 1.5);
  let thunderRises = 0, highBeam = 0, headRises = 0;
  // The road's shape ahead: x and y offsets growing with the square of the
  // distance (out to BEND_MAX, then straight on), and its heading there.
  let kx = 0, ky = 0;
  const bs = (z: number) => Math.min(BEND_MAX, Math.max(0, -z));
  const bendX = (z: number) => kx * bs(z) * bs(z);
  const bendY = (z: number) => ky * bs(z) * bs(z);
  const heading = (z: number) => Math.atan(2 * kx * bs(z));
  /** Put an object on the road's curve at z, x across from its middle. */
  const onRoad = (g: THREE.Object3D, z: number, x: number, ry: number) => {
    g.position.set(x + bendX(z), bendY(z), z);
    g.rotation.y = ry - heading(z);
  };
  const wrapZ = (d: number) => {
    const s = (((d - D) % LOOP) + LOOP) % LOOP;
    return BEHIND - s;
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
      skyAt(tod, skyNow);
      linColour(u.haze_color.value, cH);
      linColour(u.sun_color.value, cU);
      const night = Math.min(1, Math.max(0, tod - 1));
      const dusk = 1 - Math.abs(tod - 1);

      // Speed: the car's pace, pushed by the music; the scene's clock slows
      // with the quiet, and so does the car.
      const sp = 8 + react(u, 'speed') * 30;
      D += sp * dt;
      for (const l of lanes) {
        const tex = (l.material as THREE.MeshStandardMaterial).map;
        if (tex) tex.offset.y = (D / TILE) % 1;
      }
      if (gravelTex) gravelTex.offset.y = (D / 3) % 1;
      if (groundTex) groundTex.offset.y = (D / 10) % 1;
      // Bends and hills, drifting as the car drives: how winding is the
      // Turns element; hills come with it, gentler.
      const turns = react(u, 'turns');
      kx = (0.0003 + 0.0024 * Math.min(1.5, turns)) * wob(D / 420 + 3.7);
      ky = 0.00022 * Math.min(1.5, turns) * wob(D / 260 + 41.3);
      bendUni.uBend.value.set(kx, ky, BEND_MAX);
      for (const m of marks) {
        const z = wrapZ(m.d);
        onRoad(m.g, z, m.x, m.ry);
        m.g.visible = z > -750; // the far ones are lost in the haze anyway
      }
      for (const p of poles) onRoad(p.g, wrapZ(p.d), ROAD_W / 2 + 4, 0);
      for (const s of signs) onRoad(s.g, wrapZ(s.d), s.x, 0);

      // Sky, sun, ambient.
      const ele = skyNow.sunEl;
      const sunDir = v.set(-0.35, ele, -1).normalize();
      skyUni.uSunDir.value.copy(sunDir);
      // The haze tints the air most at dusk and night; by day it is pale.
      const hz = 0.08 + 0.3 * Math.min(1, tod);
      skyUni.uTop.value.copy(skyNow.top).lerp(cH, hz * 0.4);
      skyUni.uHorizon.value.copy(skyNow.horizon).lerp(cH, hz);
      skyUni.uSunCol.value.copy(skyNow.sunCol).lerp(cU, dusk);
      skyUni.uSynth.value = shown(u, 'sun') ? Math.max(0, dusk) : 0;
      skyUni.uSun.value = shown(u, 'sun') ? Math.min(1.5, react(u, 'sun') + 0.4) : 0;
      skyUni.uStars.value = skyNow.stars;
      skyUni.uTime.value = t;
      hemi.color.copy(skyNow.ambSky);
      hemi.groundColor.copy(skyNow.ambGround);
      hemi.intensity = skyNow.amb;
      sun.color.copy(skyNow.sunCol);
      sun.intensity = skyNow.key;
      sun.position.copy(sunDir).multiplyScalar(100);
      const fog = scene.fog as THREE.FogExp2;
      // The fog is the sky at the horizon, sunlit a little, so the ground
      // melts into it with no line.
      fog.color.copy(skyUni.uHorizon.value).lerp(skyUni.uSunCol.value, 0.12 * skyUni.uSun.value);
      fog.density = shown(u, 'haze') ? 0.0015 + react(u, 'haze') * 0.012 : 0.0006;
      farMat.color.copy(skyUni.uHorizon.value).multiplyScalar(0.35 + 0.25 * (1 - night));

      // Headlights: brighter at night; full beam flashes on the hits.
      const hv = shown(u, 'headlights') ? react(u, 'headlights') : 0;
      headGate.update(hv);
      if (headGate.rises !== headRises) { headRises = headGate.rises; highBeam = 1; }
      highBeam *= Math.exp(-wdt * 5);
      linColour(u.headlights_color.value, cL);
      const hk = Math.min(1.2, hv) * (0.25 + 0.75 * Math.max(night, dusk * 0.6)) * (1 + highBeam * 1.5);
      for (const s of heads) { s.color.copy(cL); s.intensity = hk * 120; s.angle = 0.42 + highBeam * 0.15; }
      const onHood = option(u, 'view', VIEWS.length) === 2;
      for (const l of lenses) {
        (l.material as THREE.SpriteMaterial).color.copy(cL).multiplyScalar(0.6 + hk * 1.6);
        l.scale.setScalar(0.7 + highBeam * 1.2);
        l.visible = !onHood; // from the bonnet they would fill the frame
      }
      for (const bm of beams) bm.visible = !onHood;
      beamMat.color.copy(cL);
      beamMat.opacity = hk * (0.03 + react(u, 'rain') * 0.05 + react(u, 'haze') * 0.03);
      // Tail lights: they glow, and brake on the beat.
      linColour(u.taillights_color.value, cT);
      const tv = shown(u, 'taillights') ? react(u, 'taillights') : 0;
      for (const tl of tails) { (tl.material as THREE.SpriteMaterial).color.copy(cT).multiplyScalar(tv * (1.2 + pulse * 1.5)); tl.scale.setScalar(0.6 + pulse * 0.4); }
      tailLight.color.copy(cT);
      tailLight.intensity = tv * (2 + pulse * 4);
      // The car rides the bumps, and the bass.
      car.position.y = Math.sin(t * 13) * 0.008 + Math.sin(t * 7.1) * 0.006 + react(u, 'speed') * 0.004 * Math.sin(t * 31) + pulse * 0.025 * Math.min(1, hv);
      car.rotation.z = Math.sin(t * 1.3) * 0.004 - kx * 25;
      car.rotation.y = Math.PI - heading(-10) * 0.5;
      heads.forEach((s, i) => s.target.position.set(car.position.x + (i ? 1.1 : -1.1) + bendX(front - 30), bendY(front - 30), front - 30));

      // The road lines glow with the kick.
      linColour(u.roadlines_color.value, cR);
      lineUni.uLine.value.copy(cR).multiplyScalar(shown(u, 'roadlines') ? react(u, 'roadlines') * 1.8 : 0);
      // Wet when it rains.
      const rv = shown(u, 'rain') ? react(u, 'rain') : 0;
      roadMat.roughness = 0.85 - Math.min(1, rv) * 0.6;

      // Sodium lamps: on at night, stuttering, some of them dead.
      linColour(u.lamps_color.value, cY);
      const lv = shown(u, 'lamps') ? react(u, 'lamps') : 0;
      for (const L of lamps) {
        onRoad(L.g, wrapZ(L.d), L.x, 0);
        const dead = L.seed < 0.2;
        const k = Math.floor(now * (4 + L.seed * 9));
        const on = dead ? (hash(k * 1.3 + L.seed * 50) > 0.85 ? 0.7 : 0) : hash(k * 2.1 + L.seed * 31) > 0.12 - lv * 0.1 ? 1 : 0.15;
        const kk = on * lv * skyNow.lamps * (1 + pulse * 0.3);
        (L.head.material as THREE.SpriteMaterial).color.copy(cY).multiplyScalar(kk * 2.2);
        (L.pool.material as THREE.MeshBasicMaterial).color.copy(cY).multiplyScalar(kk * 0.5);
      }

      // Rain, blown by the wind and the speed.
      const wv = shown(u, 'wind') ? react(u, 'wind') : 0;
      rainUni.uTime.value = now;
      rainUni.uCenter.value.copy(camera.position);
      rainUni.uVel.value.set(-wv * 6, -16, sp * 0.6);
      rainUni.uLen.value = 0.5 + sp * 0.02;
      rainUni.uColor.value.copy(skyNow.ambSky).multiplyScalar(0.25 + night * 0.15).add(cZ.copy(cL).multiplyScalar(hk * 0.15));
      rainUni.uAmount.value = Math.min(1.5, rv);
      rain.visible = rv > 0.02;
      // Dust and ash, streaming past on the wind.
      for (let i = 0; i < DUST; i++) {
        dPos[i * 3] -= (wv * 9 + 1) * wdt;
        dPos[i * 3 + 2] += sp * wdt;
        dPos[i * 3 + 1] += Math.sin(now * 2 + i) * 0.01;
        if (dPos[i * 3] < -40) dPos[i * 3] += 80;
        if (dPos[i * 3 + 2] > 40) dPos[i * 3 + 2] -= 80;
      }
      dGeo.getAttribute('position').needsUpdate = true;
      dust.position.set(camera.position.x, 0, camera.position.z);
      dustMat.color.copy(skyNow.ambSky).multiplyScalar(0.4 + 0.4 * (1 - night)).lerp(cL, night * 0.3);
      dustMat.opacity = Math.min(0.8, wv * 0.6);
      dust.visible = wv > 0.03;

      // Steam off the cooling towers, bent by the wind.
      steam.forEach((s, i) => {
        const tw = i % 2;
        const life = (now * 0.05 + i / steam.length) % 1;
        const base = tw ? [-470, -1620] : [-620, -1500];
        s.position.set(base[0] + life * (40 + wv * 120) + Math.sin(i * 3.1) * 10, 120 + life * 140, base[1] + Math.cos(i) * 10);
        s.scale.setScalar(60 + life * 140);
        s.material.color.copy(skyNow.horizon).lerp(cZ.setRGB(1, 1, 1), 0.3).multiplyScalar(0.8 + skyNow.amb * 0.2);
      });
      steamMat.opacity = 0.18 * (1 - night * 0.5);

      // The mast's beacons blink with the hats.
      linColour(u.beacons_color.value, cB);
      const bv = shown(u, 'beacons') ? react(u, 'beacons') : 0;
      beacons.forEach((bc, i) => {
        const on = Math.sin(now * 3.1 + i * 0.4) > 0 ? 1 : 0.1;
        (bc.material as THREE.SpriteMaterial).color.copy(cB).multiplyScalar(on * bv * 1.5);
      });
      mast.visible = true;

      // Searchlights sweep the sky in the full sections.
      const sv = shown(u, 'searchlights') ? react(u, 'searchlights') : 0;
      const sOn = searchGate.update(sv);
      linColour(u.searchlights_color.value, cS);
      searchMat.color.copy(cS);
      searchMat.opacity = sOn * 0.09 * (0.5 + 0.5 * night + dusk * 0.3);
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
      skyUni.uFlash.value = fl * 1.4;
      skyUni.uFlashCol.value.copy(cN);
      hemi.intensity += fl * 1.5;
      if (sAge < 0.45) {
        a.set(strikeX, 700, strikeZ);
        b.set(strikeX + 80, 0, strikeZ);
        bolt(a, b, strikeAt, now, 0.0001, 0.12, boltPts);
        for (let i = 0; i < 30; i++) bolts.set(i, boltPts[i], boltPts[i + 1], cN, fl * 3);
        bolts.done();
      }
      bolts.group.visible = sAge < 0.45;

      bloom.strength = 0.25 + react(u, 'bloom') * 0.5 + fl * 0.3;

      // Retro: the snap grid matches the image pass's pixel grid.
      const rv3 = shown(u, 'retro') ? Math.min(1, react(u, 'retro')) : 0;
      if (rv3 > 0.01) {
        const rows = (u.iResolution.value.y as number) * (1 - rv3) + 150 * rv3;
        snapUni.uSnap.value.set((rows * camera.aspect) / 2, rows / 2);
      } else snapUni.uSnap.value.set(0, 0);
      const blocky = rv3 > 0.3;
      if (blocky !== retroBlocky) {
        retroBlocky = blocky;
        for (const tx of retroTex) {
          tx.magFilter = blocky ? THREE.NearestFilter : THREE.LinearFilter;
          tx.minFilter = blocky ? THREE.NearestMipmapNearestFilter : THREE.LinearMipmapLinearFilter;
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
        // Side: tracking alongside, low.
        camera.position.set(cx - 5.5 * dist + sway * 0.3, 1.1 + hgt, -0.6 + Math.sin(t * 0.2) * 1.5 + orbit);
        look.set(cx, 0.8, -0.8);
      } else if (view === 2) {
        // Hood: over the bonnet, down the road.
        camera.position.set(cx + 0.3, 1.5, front + 0.45);
        look.set(cx + 0.3 + Math.sin(t * 0.3) * 0.5 + bendX(front - 40), 0.9 + bendY(front - 40), front - 40);
        camera.position.y += Math.sin(t * 13) * 0.006;
      } else if (view === 3) {
        // Aerial: a drone up and behind.
        camera.position.set(cx + Math.sin(t * 0.07 + orbit) * 14, 28 * dist + hgt * 10, 26 * dist + Math.cos(t * 0.07) * 6);
        look.set(cx + bendX(-25), bendY(-25), -25);
      } else if (view === 4) {
        // Roadside: standing at the side of the road as the car comes and goes.
        const ph = ((D * 0.6) % 220) / 220;
        const rz = -110 + ph * 220;
        camera.position.set(cx + 6.5 + bendX(rz), 1.5 + hgt + bendY(rz), rz);
        look.set(cx, 0.8, 0);
      } else {
        // Chase: behind and above, swaying.
        camera.position.set(cx + sway, 2.4 + hgt * 2, back + 6.5 * dist);
        look.set(cx + sway * 0.3 + bendX(-30) * 0.4, 1.0 + bendY(-30) * 0.4, -12);
      }
      camera.lookAt(look);
      camera.rotation.z += Math.sin(t * 0.5) * 0.004;
      camera.updateProjectionMatrix();
      sky.position.copy(camera.position);
    },
    render(r, rt) {
      r.setRenderTarget(rt);
      r.setClearColor(0x000000, 1);
      r.clear(true, true, false);
      r.render(scene, camera);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      bloom.setSize(W, H);
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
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
    vec3 y = tex(uv);
    vec3 ch = (tex(uv - vec2(0.006, 0.0)) + tex(uv - vec2(0.012, 0.0)) + tex(uv + vec2(0.002, 0.0))) / 3.0;
    float l = dot(y, vec3(0.3, 0.55, 0.15));
    float lc = dot(ch, vec3(0.3, 0.55, 0.15));
    c = vec3(l) + (ch - vec3(lc)) * 1.25;
    c += band * h21(uv * iResolution.xy + fr) * 0.35;
  } else {
    c = tex(uv);
  }
  c = pow(aces(c * 1.1), vec3(1.0 / 2.2));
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
  c *= 1.0 - (mode < 0.5 ? 0.65 : 0.4) * smoothstep(0.3, 0.95, length(d * vec2(1.0, 0.8)) * 1.3);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const trassa: ShaderDef = {
  id: 'trassa',
  name: 'Trassa',
  description:
    'A scene shader: a road trip through the ruins after the Cold War, a Lada on an endless road, day, dusk or night, rain, thunder and wind on the music, on Super 8 or VHS. ' +
    'Models (CC-BY-4.0): "Old Car - VAZ 2107" by Arkady Gribachev, "American Road through Tunnel" by jimbogies, "Unfinished/ abandoned building in Riga" by Viesturs Dille, ' +
    '"Abandoned building" by Metazeon, "Road" by aesre938, "Post-apocalyptic buildings" by Helindu.',
  bufferShader: sceneBuffer('Trassa', 'scene-trassa.ts'),
  imageShader,
  scene: { url: 'scenes/trassa.glb', setup: setupTrassa },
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
    { id: 'rain', name: 'Rain', description: 'Rain, blown back by the speed; the road goes wet and shines. More of it with the hats.', defaultBand: 'high', defaultAmount: 0.9, defaultLevel: 0.1, canHide: true, defaultVisible: true },
    { id: 'thunder', name: 'Thunder', description: 'Lightning on the horizon and the sky flashing, on the hard hits (the signal past 0.75); not more than one in six seconds.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#d8c8ff' },
    { id: 'wind', name: 'Wind', description: 'Dust and ash streaming across the road, the rain slanting, the steam bending.', defaultBand: 'mid', defaultAmount: 0.8, defaultLevel: 0.15, canHide: true, defaultVisible: true },
    { id: 'searchlights', name: 'Searchlights', description: 'Air-defence searchlights sweeping the sky from behind the horizon, up for the full sections (the signal past 0.65, held a second and a half).', defaultBand: 'mid', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#9fd0ff' },
    { id: 'beacons', name: 'Mast Beacons', description: 'Red beacons blinking up the radio mast, brighter with the hats.', defaultBand: 'high', defaultAmount: 0.8, defaultLevel: 0.4, canHide: true, defaultVisible: true, defaultColor: '#ff1a1a' },
    { id: 'sun', name: 'Sun', description: 'The sun by day, the moon by night, and at dusk the striped synthwave sun. Colour, and how bright.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.7, canHide: true, defaultVisible: true, defaultColor: '#ff3d7f' },
    { id: 'haze', name: 'Haze', description: 'The air: its colour, mixed into the sky, and how thick it is. Hide for clear air.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.3, canHide: true, defaultVisible: true, defaultColor: '#3a1a4a' },
    { id: 'retro', name: 'Retro 3D', description: 'Old 3D graphics, as the consoles of the 90s drew them: a low resolution, wobbling geometry snapped to the pixel grid, blocky textures and a short, dithered colour depth. More is cruder. Hide for a modern render.', defaultBand: 'none', defaultAmount: 0.2, defaultLevel: 0.75, canHide: true, defaultVisible: true },
    { id: 'film', name: 'Film', description: 'Super 8 (faded stock, weaving in the gate, red halation, dust), VHS (smeared colour, wobble, tracking noise), or clean.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / FILMS.length, canHide: false, defaultVisible: true, options: FILMS },
    { id: 'grain', name: 'Grain', description: 'Film grain, or tape noise.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'leaks', name: 'Light Leaks', description: 'Warm flares bleeding in from the edge of the frame, on the kick.', defaultBand: 'sig1', defaultAmount: 0.25, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#ff6a2a' },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills; it flares with the lightning.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.45, canHide: false, defaultVisible: true },
  ],
};
