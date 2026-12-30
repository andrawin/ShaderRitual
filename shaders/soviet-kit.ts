/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { hash } from './scene-kit';
import { loadSceneGLB } from '../scene-loader';

/*
 * Pieces shared by the Soviet post-punk scenes (Mikrorayon, Monument):
 * materials out of the scene file, an HDR sky for light and reflections,
 * prefab panel blocks with windows that light to the music, goths, Soviet
 * street lamps, the Lada with proper paint, snow and rain.
 */

/* ----------------------------- Materials ------------------------------- */

/**
 * A node by the name the prep gave it. The glTF loader strips characters
 * it reserves for animation paths (the ':' in "M:barrel_stove" among them),
 * so look under both spellings.
 */
export function byName(root: THREE.Object3D, name: string) {
  return root.getObjectByName(name) ?? root.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name)) ?? null;
}

/**
 * A Poly Haven material from the scene file (on a swatch named "T:<id>"),
 * as a standard material tiled every `tile` metres. World-space UVs come
 * from the geometry, so set them with boxUV or planeUV.
 */
export function materialOf(root: THREE.Object3D, id: string, tint = 0xffffff): THREE.MeshStandardMaterial {
  let src: THREE.MeshStandardMaterial | null = null;
  byName(root, `T:${id}`)?.traverse((o: any) => { if (!src && o.isMesh) src = o.material; });
  const m = (src ? (src as THREE.MeshStandardMaterial).clone() : new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.9 }));
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'] as const) {
    const t = m[k];
    if (t) { m[k] = t.clone(); m[k]!.wrapS = m[k]!.wrapT = THREE.RepeatWrapping; m[k]!.anisotropy = 8; m[k]!.needsUpdate = true; }
  }
  m.color.multiply(new THREE.Color(tint));
  return m;
}

/**
 * Weather a concrete material: dark rain streaks running down the walls,
 * grime along the foot of them, and (with snow) white on every surface that
 * faces up. Works in world space, so every copy of a block weathers
 * differently.
 */
export function weathered(m: THREE.MeshStandardMaterial, opts: { snow?: boolean } = {}) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWW;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
        vec4 wwp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
        wwp = instanceMatrix * wwp;
        #endif
        vWW = (modelMatrix * wwp).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWW;
        float wh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float wn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(wh(i), wh(i + vec2(1, 0)), f.x), mix(wh(i + vec2(0, 1)), wh(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          // Streaks: long in y, narrow in x and z; grime at the foot.
          float across = vWW.x * 1.9 + vWW.z * 1.9;
          float streak = smoothstep(0.55, 0.95, wn(vec2(across, vWW.y * 0.07)) * wn(vec2(across * 0.3, vWW.y * 0.4 + 3.0)) * 1.6);
          float grime = smoothstep(2.2, 0.0, vWW.y) * (0.6 + 0.4 * wn(vWW.xz * 0.8));
          float blot = smoothstep(0.62, 0.9, wn(vWW.xy * 0.18 + vWW.zy * 0.18));
          diffuseColor.rgb *= 1.0 - streak * 0.38 - grime * 0.32 - blot * 0.18;
        }`)
      .replace('#include <normal_fragment_maps>', opts.snow ? `#include <normal_fragment_maps>
        {
          vec3 wn2 = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          float cover = smoothstep(0.55, 0.85, wn2.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), cover * 0.88);
        }` : '#include <normal_fragment_maps>');
  };
  m.customProgramCacheKey = () => (opts.snow ? 'weathered-snow' : 'weathered');
  return m;
}

/** Box UVs in metres / tile, so a material tiles evenly on every face. */
export function boxUV(geo: THREE.BufferGeometry, tile: number) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i));
    if (ny > 0.5) uv.setXY(i, x / tile, z / tile);
    else if (nx > 0.5) uv.setXY(i, z / tile, y / tile);
    else uv.setXY(i, x / tile, y / tile);
  }
  uv.needsUpdate = true;
  return geo;
}

/** A ground plane (x/z) with UVs in metres / tile. */
export function ground(w: number, d: number, tile: number, segs = 1) {
  const g = new THREE.PlaneGeometry(w, d, segs, segs).rotateX(-Math.PI / 2);
  return boxUV(g, tile);
}

/** The night sky as image-based light: loads in the background. */
export function loadSky(url: string, renderer: THREE.WebGLRenderer, scene: THREE.Scene, intensity: number) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  new RGBELoader().load(new URL(url, document.baseURI).href, (tex) => {
    const env = pmrem.fromEquirectangular(tex).texture;
    tex.dispose();
    pmrem.dispose();
    scene.environment = env;
    (scene as any).environmentIntensity = intensity;
  });
}

/**
 * Take a part out of the file: scaled, its footprint centred, its base on the
 * ground; or, with centre false, as built (the Blender pieces have their
 * origins where the app expects them).
 */
export function takePart(root: THREE.Object3D, name: string, scale = 1, centre = true): THREE.Group | null {
  const o = byName(root, name);
  if (!o) return null;
  o.removeFromParent();
  if (centre) {
    o.position.set(0, 0, 0);
    o.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o);
    const c = b.getCenter(new THREE.Vector3());
    o.position.set(-c.x, -b.min.y, -c.z);
  }
  // Uncentred, the node keeps its transform: packing stores each mesh's
  // offset and scale there (quantization), so it is part of the shape.
  const g = new THREE.Group();
  g.add(o);
  g.scale.setScalar(scale);
  g.traverse((m: any) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

/* ---------------------------- Panel blocks ----------------------------- */

const windowVertex = /* glsl */ `
attribute vec4 aCell;   // column, row, columns, rows
attribute float aSeed;
varying vec4 vCell;
varying float vSeed;
varying vec2 vUv;
varying vec3 vW;
void main(){
  vCell = aCell; vSeed = aSeed; vUv = uv;
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const windowFragment = /* glsl */ `
uniform float uTime;
uniform float uLit;      // how many are lit at rest, 0..1
uniform float uVU;       // the facade as a meter, 0..1
uniform vec4 uBands;     // low, mid, high, beat pulse
uniform vec3 uWarm;
uniform vec3 uTV;
uniform vec3 uFog;
uniform float uFogD;
uniform sampler2D uAudio; // the live spectrum, row 0 (log frequency)
uniform float uAudioOn;
varying vec4 vCell;
varying float vSeed;
varying vec2 vUv;
varying vec3 vW;
float h(float n){ return fract(sin(n * 91.7) * 43758.5453); }
void main(){
  // Frame and mullion: the glass sits inside a dark frame, split in two.
  vec2 q = abs(vUv - 0.5);
  float frame = step(0.44, max(q.x, q.y * 0.95)) + step(abs(vUv.x - 0.42), 0.02);
  float lit = step(vSeed, uLit);
  // A few are television blue, flickering.
  float tv = step(0.8, h(vSeed * 13.1)) * lit;
  float flick = 0.55 + 0.45 * sin(uTime * (9.0 + h(vSeed) * 17.0) + vSeed * 40.0) * sin(uTime * 3.1 + vSeed * 9.0);
  // The meter: each column of windows a slice of the spectrum, low on the
  // left, lit from the ground up to its level. Without audio, the three
  // bands in turn.
  float band = mod(vCell.x, 3.0);
  float level = band < 0.5 ? uBands.x : (band < 1.5 ? uBands.y : uBands.z);
  if (uAudioOn > 0.5) level = pow(texture2D(uAudio, vec2(0.03 + 0.8 * (vCell.x + 0.5) / vCell.z, 0.25)).r, 1.3);
  float meter = step(vCell.y / vCell.w, level * 1.05) * uVU;
  vec3 warm = uWarm * (0.75 + 0.5 * h(vSeed * 7.7)) * (1.0 + uBands.w * 0.4);
  // Curtains: folds across the lit ones, drawn back at the sides in some.
  float folds = 0.78 + 0.22 * sin(vUv.x * (38.0 + h(vSeed * 3.3) * 30.0));
  float open = step(0.5, h(vSeed * 5.1)) * smoothstep(0.32, 0.18, abs(vUv.x - 0.5));
  warm *= mix(folds, 1.15, open);
  vec3 c = mix(warm, uTV * (0.5 + flick), tv) * max(lit, 0.0);
  c = mix(c, uWarm * 2.2 + uBands.w * 0.6, meter);
  // Dark glass, a faint cold sheen of the sky in it.
  vec3 glass = vec3(0.015, 0.018, 0.025) + vec3(0.02, 0.025, 0.04) * (1.0 - vUv.y);
  c = max(c, glass);
  c *= 1.0 - frame * 0.92;
  float f = 1.0 - exp(-length(vW - cameraPosition) * uFogD);
  gl_FragColor = vec4(mix(c, uFog, f), 1.0);
}`;

export interface Block { group: THREE.Group; uniforms: Record<string, { value: any }> }

/**
 * A prefab panel block, as built across the Soviet Union: a slab of
 * cols x floors windows on its long faces, balconies on every other
 * column, a parapet, an entrance with a lamp, a lift housing on the roof.
 * Its windows share uniforms so the scene drives them all at once.
 */
export function panelBlock(opts: {
  cols: number; floors: number; depth?: number; concrete: THREE.Material; balcony?: THREE.Material;
  uniforms: Record<string, { value: any }>; seed: number; lamp?: THREE.Object3D | null;
}): THREE.Group {
  const { cols, floors, concrete, uniforms, seed } = opts;
  const depth = opts.depth ?? 12;
  const W = cols * 3.2, H = floors * 2.8 + 0.6;
  const g = new THREE.Group();
  const body = new THREE.Mesh(boxUV(new THREE.BoxGeometry(W, H, depth), 2.8), concrete);
  body.position.y = H / 2;
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  const parapet = new THREE.Mesh(boxUV(new THREE.BoxGeometry(W + 0.3, 0.9, depth + 0.3), 2.8), concrete);
  parapet.position.y = H + 0.45;
  g.add(parapet);
  const lift = new THREE.Mesh(boxUV(new THREE.BoxGeometry(4, 3, 5), 2.8), concrete);
  lift.position.set((hash(seed) - 0.5) * W * 0.5, H + 1.5, 0);
  g.add(lift);
  // Windows on both long faces.
  const n = cols * floors * 2;
  const win = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.5, 1.55), new THREE.ShaderMaterial({
    uniforms, vertexShader: windowVertex, fragmentShader: windowFragment,
  }), n);
  const cell = new Float32Array(n * 4), sd = new Float32Array(n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
  let k = 0;
  for (const side of [1, -1]) {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), side > 0 ? 0 : Math.PI);
    for (let r = 0; r < floors; r++) for (let c = 0; c < cols; c++) {
      p.set((c - (cols - 1) / 2) * 3.2 * side, 0.6 + r * 2.8 + 1.4, side * (depth / 2 + 0.03));
      win.setMatrixAt(k, m4.compose(p, q, s));
      cell.set([c, r, cols, floors], k * 4);
      sd[k] = hash(seed * 31.7 + k * 1.37);
      k++;
    }
  }
  win.geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cell, 4));
  win.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(sd, 1));
  win.frustumCulled = false;
  g.add(win);
  // Sills under every window.
  const sill = new THREE.InstancedMesh(boxUV(new THREE.BoxGeometry(1.8, 0.07, 0.3), 1), concrete, n);
  let sk = 0;
  for (const side of [1, -1]) for (let r = 0; r < floors; r++) for (let c = 0; c < cols; c++) {
    p.set((c - (cols - 1) / 2) * 3.2 * side, 0.6 + r * 2.8 + 0.58, side * (depth / 2 + 0.15));
    sill.setMatrixAt(sk++, m4.compose(p, new THREE.Quaternion(), s));
  }
  sill.castShadow = sill.receiveShadow = true;
  g.add(sill);
  // Balconies every other column from the 2nd floor: a slab, and a parapet
  // each family painted or glazed its own way, long ago.
  const bm = opts.balcony ?? concrete;
  const slab = new THREE.InstancedMesh(boxUV(new THREE.BoxGeometry(2.9, 0.16, 1.25), 1.4), bm, cols * floors);
  const front = new THREE.InstancedMesh(boxUV(new THREE.BoxGeometry(2.9, 1.0, 0.07), 1.4), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.15 }), cols * floors);
  const paints = [0x8a8f88, 0x6e7f8e, 0x7f8a6a, 0x9a8a6a, 0x8e6a5a, 0x9a9890, 0x5a6a7a];
  const col = new THREE.Color();
  let bk = 0;
  for (let r = 1; r < floors; r++) for (let c = 0; c < cols; c += 2) {
    p.set((c - (cols - 1) / 2) * 3.2, 0.6 + r * 2.8 - 0.08, depth / 2 + 0.62);
    slab.setMatrixAt(bk, m4.compose(p, new THREE.Quaternion(), s));
    p.set((c - (cols - 1) / 2) * 3.2, 0.6 + r * 2.8 + 0.5, depth / 2 + 1.22);
    front.setMatrixAt(bk, m4.compose(p, new THREE.Quaternion(), s));
    front.setColorAt(bk, col.set(paints[Math.floor(hash(seed * 7 + bk * 1.3) * paints.length)]));
    bk++;
  }
  slab.count = front.count = bk;
  for (const m of [slab, front]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  // Television aerials crowding the roof.
  const aerials = 6 + Math.floor(hash(seed * 2.2) * 12);
  const mast = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.025, 0.03, 2.6, 4), new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.5, metalness: 0.8 }), aerials * 4);
  let ak = 0;
  for (let i = 0; i < aerials; i++) {
    const ax = (hash(seed * 3.1 + i) - 0.5) * (W - 2), az = (hash(seed * 4.7 + i) - 0.5) * (depth - 2);
    p.set(ax, H + 1.3, az);
    mast.setMatrixAt(ak++, m4.compose(p, new THREE.Quaternion(), s));
    for (let k = 0; k < 3; k++) {
      p.set(ax, H + 1.8 + k * 0.35, az);
      q.setFromEuler(new THREE.Euler(0, hash(seed + i) * 3, Math.PI / 2));
      mast.setMatrixAt(ak++, m4.compose(p, q, new THREE.Vector3(1, 0.45 - k * 0.1, 1)));
    }
  }
  mast.count = ak;
  g.add(mast);
  // The entrance: a dark door under a slab canopy, a lamp over it.
  const door = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.2), new THREE.MeshStandardMaterial({ color: 0x1a1612, roughness: 0.7, metalness: 0.4 }));
  door.position.set(0, 1.1, -depth / 2 - 0.02);
  door.rotation.y = Math.PI;
  const canopy = new THREE.Mesh(boxUV(new THREE.BoxGeometry(2.6, 0.18, 1.3), 1.4), concrete);
  canopy.position.set(0, 2.7, -depth / 2 - 0.65);
  g.add(door, canopy);
  if (opts.lamp) {
    const l = opts.lamp.clone();
    l.position.set(0, 2.95, -depth / 2 - 0.12);
    l.rotation.y = Math.PI;
    g.add(l);
  }
  (g as any).size = { W, H, depth };
  return g;
}

/* ---------------------- The Blender-built pieces ---------------------- */

const hdWindowVertex = /* glsl */ `
attribute vec2 uv1;      // the window's place: column, floor (fractions; stairwells + 2)
varying vec2 vUv;
varying vec2 vCell;
varying float vSeed;
varying vec3 vW;
varying vec3 vN;
void main(){
  vUv = uv;
  vCell = vec2(uv1.x, 1.0 - uv1.y); // glTF flips v
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  // One seed per window and per copy of the building.
  vec3 o = modelMatrix[3].xyz;
  vSeed = fract(sin(dot(vec3(uv1 * vec2(53.17, 97.31), dot(o, vec3(0.0137, 0.0071, 0.0193))), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const hdWindowFragment = /* glsl */ `
uniform float uTime;
uniform float uLit;
uniform float uVU;
uniform vec4 uBands;
uniform vec3 uWarm;
uniform vec3 uTV;
uniform vec3 uFog;
uniform float uFogD;
uniform sampler2D uAudio;
uniform float uAudioOn;
uniform sampler2D uRooms;  // eight rooms, 4 x 2: lamps, curtains, plants, a telly
varying vec2 vUv;
varying vec2 vCell;
varying float vSeed;
varying vec3 vW;
varying vec3 vN;
float h(float n){ return fract(sin(n * 91.7) * 43758.5453); }
void main(){
  bool stair = vCell.y > 1.5;
  vec2 cell = vec2(vCell.x, stair ? vCell.y - 2.0 : vCell.y);
  vec3 V = normalize(cameraPosition - vW);
  float fres = pow(1.0 - abs(dot(V, vN)), 4.0);
  // Unlit: dark glass, the sky's glow sliding over it.
  vec3 glass = vec3(0.008, 0.009, 0.012) + (uFog * 1.6 + vec3(0.02, 0.025, 0.035)) * (0.25 + 0.75 * fres) * (0.6 + 0.4 * sin(vW.y * 0.7 + vW.x * 0.3));
  vec3 c = glass;
  if (stair) {
    // The stairwells: cold tubes, most of them working, one or two dying.
    float on = step(0.3, h(vSeed * 3.7));
    float dying = step(0.85, h(vSeed * 8.1)) * step(0.6, fract(sin(floor(uTime * 9.0) * 12.9 + vSeed * 77.0) * 4375.5));
    c = max(c, vec3(0.62, 0.78, 0.7) * on * (1.0 - dying) * (0.8 + 0.2 * vUv.y));
  } else {
    float lit = step(vSeed, uLit);
    float tv = step(0.8, h(vSeed * 13.1)) * lit;
    float flick = 0.55 + 0.45 * sin(uTime * (9.0 + h(vSeed) * 17.0) + vSeed * 40.0) * sin(uTime * 3.1 + vSeed * 9.0);
    float room = floor(h(vSeed * 5.3) * 8.0);
    vec2 ruv = vec2((mod(room, 4.0) + 0.05 + vUv.x * 0.9) / 4.0, (floor(room / 4.0) + 0.05 + vUv.y * 0.9) / 2.0);
    vec3 r = texture2D(uRooms, ruv).rgb;
    vec3 tint = uWarm / max(max(uWarm.r, uWarm.g), max(uWarm.b, 0.01));
    vec3 warm = r * mix(vec3(1.0), tint, 0.65) * 3.2 * (0.75 + 0.5 * h(vSeed * 7.7)) * (1.0 + uBands.w * 0.4);
    vec3 lc = mix(warm, uTV * (0.4 + flick) * (0.5 + r.g), tv);
    // The meter: each column a slice of the spectrum, lit from the ground up.
    float level = uAudioOn > 0.5 ? pow(texture2D(uAudio, vec2(0.03 + 0.8 * cell.x, 0.25)).r, 1.3)
      : (mod(floor(cell.x * 12.0), 3.0) < 0.5 ? uBands.x : (mod(floor(cell.x * 12.0), 3.0) < 1.5 ? uBands.y : uBands.z));
    float meter = step(cell.y, level * 1.05) * uVU;
    c = max(c, lc * lit);
    c = mix(c, uWarm * 2.4 + uBands.w * 0.6, meter);
    c += vec3(0.03) * fres;
  }
  float f = 1.0 - exp(-length(vW - cameraPosition) * uFogD);
  gl_FragColor = vec4(mix(c, uFog, f), 1.0);
}`;

/**
 * Dress the Blender-built pieces in the scene file, once: shadows, the
 * windows (one material, lit room by room and as the meter), snow on every
 * concrete surface that faces up (or just the weathering, in the rain).
 * Returns the materials by their names in the file, for the scene to drive.
 */
export function dressHD(root: THREE.Object3D, wu: Record<string, { value: any }>, opts: { snow: boolean }) {
  let windows: THREE.ShaderMaterial | null = null;
  const done = new Set<THREE.Material>();
  const byMat = new Map<string, THREE.MeshStandardMaterial[]>();
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    const m = o.material as THREE.MeshStandardMaterial;
    const name = (m.name || '').split('.')[0];
    if (name === 'Window') {
      windows ??= new THREE.ShaderMaterial({ uniforms: { ...wu, uRooms: { value: m.map } }, vertexShader: hdWindowVertex, fragmentShader: hdWindowFragment });
      o.material = windows;
      o.castShadow = false;
      return;
    }
    if (!done.has(m)) {
      done.add(m);
      if (!byMat.has(name)) byMat.set(name, []);
      byMat.get(name)!.push(m);
      if (/^(Panel|Plaster|Concrete|Brick|Tar|Granite|PaintedConcrete|Floor)$/.test(name)) weathered(m, { snow: opts.snow });
      if (m.aoMap) m.aoMapIntensity = 1;
    }
  });
  return byMat;
}

/** Feed the live spectrum to windows: the layer's iAudio, unless it is the 1x1 stand-in. */
export function feedAudio(u: Record<string, { value: any }>, w: Record<string, { value: any }>) {
  const tex = u.iAudio?.value as THREE.Texture | undefined;
  const on = !!tex && (tex.image as any)?.width > 1;
  w.uAudio.value = tex ?? null;
  w.uAudioOn.value = on ? 1 : 0;
}

export function windowUniforms() {
  return {
    uTime: { value: 0 }, uLit: { value: 0.35 }, uVU: { value: 0 }, uBands: { value: new THREE.Vector4() },
    uWarm: { value: new THREE.Color(1.0, 0.62, 0.3) }, uTV: { value: new THREE.Color(0.35, 0.5, 1.0) },
    uFog: { value: new THREE.Color() }, uFogD: { value: 0.01 },
    uAudio: { value: null as THREE.Texture | null }, uAudioOn: { value: 0 },
  };
}

/* -------------------------------- Cast -------------------------------- */

/**
 * The six characters both scenes share (public/scenes/goths.glb, from
 * tools/build-goths.py): Kryptane, Vexa, Shadow Wraith, Nocturne Hunter,
 * Riffmaw, Kazvoren, each on a spine rig. Their three moves - Idle, and Sway
 * and Nod added on top - are keyed once and play on any of them: the bone
 * prefixes are stripped and only rotations kept. The root never moves: the
 * feet hang from it, so they stay where they stand.
 */
export type CastId = 'kryptane' | 'vexa' | 'shadow-wraith' | 'nocturne-hunter' | 'riffmaw' | 'kazvoren';
export interface Actor { g: THREE.Group; mixer: THREE.AnimationMixer; idle: THREE.AnimationAction; sway: THREE.AnimationAction; nod: THREE.AnimationAction; off: number; calm: number }

export async function loadCast() {
  const root = await loadSceneGLB('scenes/goths.glb');
  const strip = (n: string) => n.replace(/^[A-Za-z]{2}_/, '');
  const clips: Record<string, THREE.AnimationClip> = {};
  for (const c of ((root as any).animations || []) as THREE.AnimationClip[]) {
    const tracks = c.tracks
      .map((t) => { const k = t.clone(); k.name = strip(k.name); return k; })
      .filter((t) => t.name.endsWith('.quaternion'));
    let clip = new THREE.AnimationClip(c.name, c.duration, tracks);
    // Sway and Nod are moves added over the idle, measured from a still frame.
    if (c.name === 'Sway') clip = THREE.AnimationUtils.makeClipAdditive(clip, 0, undefined, 24);
    if (c.name === 'Nod') clip = THREE.AnimationUtils.makeClipAdditive(clip, 22, undefined, 24);
    clips[c.name] = clip;
  }
  const src: Record<string, THREE.Object3D> = {};
  for (const id of ['kryptane', 'vexa', 'shadow-wraith', 'nocturne-hunter', 'riffmaw', 'kazvoren']) {
    const o = byName(root, `G:${id}`);
    if (o) { o.removeFromParent(); src[id] = o; }
  }
  return {
    /** A new copy of one of them, its own skeleton and moves. */
    spawn(id: CastId, seed = 0): Actor | null {
      const s = src[id];
      if (!s || !clips.Idle) return null;
      const o = cloneSkinned(s);
      o.traverse((m: any) => {
        if (m.isBone) m.name = strip(m.name);
        if (m.isMesh) { m.castShadow = m.receiveShadow = true; m.frustumCulled = false; }
      });
      const g = new THREE.Group();
      g.add(o);
      const mixer = new THREE.AnimationMixer(g);
      const idle = mixer.clipAction(clips.Idle);
      const sway = mixer.clipAction(clips.Sway);
      const nod = mixer.clipAction(clips.Nod);
      sway.blendMode = nod.blendMode = THREE.AdditiveAnimationBlendMode;
      for (const a of [idle, sway, nod]) a.play();
      sway.timeScale = nod.timeScale = 0;
      idle.time = hash(seed * 3.7) * clips.Idle.duration;
      return { g, mixer, idle, sway, nod, off: (hash(seed * 1.3) - 0.5) * 0.2, calm: id === 'kazvoren' ? 0.4 : 1 };
    },
  };
}

/**
 * The height of whatever is under a point (the ground, a platform, a step),
 * from a ray cast down at it: the highest of five, the soles' spread.
 */
export function standHeight(scene: THREE.Scene, x: number, z: number, exclude?: THREE.Object3D) {
  scene.updateMatrixWorld(true);
  const solids: THREE.Object3D[] = [];
  scene.traverse((o: any) => {
    if (!o.isMesh || o.isSprite || !o.visible) return;
    const m = o.material as THREE.Material;
    if (m && (m.transparent || (m as any).isShaderMaterial)) return;
    let p: THREE.Object3D | null = o;
    while (p) { if (p === exclude) return; p = p.parent; }
    solids.push(o);
  });
  const ray = new THREE.Raycaster();
  let top = 0;
  for (const [dx, dz] of [[0, 0], [0.15, 0.12], [-0.15, 0.12], [0.15, -0.12], [-0.15, -0.12]]) {
    // From knee height: floors, platforms and steps count; roofs do not.
    ray.set(new THREE.Vector3(x + dx, 1, z + dz), new THREE.Vector3(0, -1, 0));
    ray.far = 1.5;
    const hit = ray.intersectObjects(solids, false)[0];
    if (hit) top = Math.max(top, hit.point.y);
  }
  return top;
}

/**
 * One frame of an actor: always the idle; with `dance` the sway (a bar,
 * on the beat) and the nod (every beat) laid over it.
 */
export function animateActor(a: Actor, dt: number, beat: number, dance: number) {
  const d = Math.min(1.2, Math.max(0, dance));
  const b = beat + a.off;
  a.sway.setEffectiveWeight(d * a.calm);
  a.nod.setEffectiveWeight(Math.min(1, d * 1.1));
  a.sway.time = (((b % 4) + 4) % 4) / 4 * a.sway.getClip().duration;
  a.nod.time = (((b % 2) + 2) % 2) / 2 * a.nod.getClip().duration;
  a.mixer.update(dt);
}

/* ------------------------------- Goths -------------------------------- */

export interface Goth { g: THREE.Group; body: THREE.Group; head: THREE.Object3D; armL: THREE.Object3D; armR: THREE.Object3D; seed: number; ember?: THREE.Sprite; umbrella?: THREE.Object3D }

/** A soft round glow, for embers and lamps. */
export function glowTexture(): THREE.Texture {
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

/**
 * A goth: long dark coat, boots, a pale face, backcombed or long black hair;
 * some with an umbrella, some smoking. Built of a few shapes, meant to read
 * in the dark, in the snow, as a figure.
 */
/**
 * What the goths wear, out of the scene file's cloth: wool or velvet coats
 * with a sheen, black leather with a gloss. Shared by every figure.
 */
export function clothes(root: THREE.Object3D) {
  const tex = (id: string, rep: number) => {
    const m = materialOf(root, id);
    for (const k of ['map', 'normalMap', 'roughnessMap'] as const) m[k]?.repeat.set(rep, rep);
    return m;
  };
  const wool = tex('poly_wool_herringbone', 6), velvet = tex('velour_velvet', 5), leather = tex('leather_white', 4);
  const coat = (src: THREE.MeshStandardMaterial, color: number, sheen: number) => new THREE.MeshPhysicalMaterial({
    map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, color, roughness: 0.9,
    sheen: 1, sheenRoughness: 0.55, sheenColor: new THREE.Color(sheen), normalScale: new THREE.Vector2(0.6, 0.6),
  });
  return {
    coats: [coat(wool, 0x1a1a1e, 0x2a2a34), coat(velvet, 0x14060a, 0x5a1a2a), coat(wool, 0x0e0e12, 0x22222a), coat(velvet, 0x0a0a10, 0x2a2a4a)],
    leather: new THREE.MeshPhysicalMaterial({ map: leather.map, normalMap: leather.normalMap, color: 0x0a0a0a, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.25 }),
    skin: new THREE.MeshPhysicalMaterial({ color: 0xe2d6d0, roughness: 0.5, sheen: 0.4, sheenColor: new THREE.Color(0xffd8d0) }),
    hair: new THREE.MeshPhysicalMaterial({ color: 0x040404, roughness: 0.55, sheen: 1, sheenRoughness: 0.3, sheenColor: new THREE.Color(0x30303a) }),
    makeup: new THREE.MeshStandardMaterial({ color: 0x050205, roughness: 0.6 }),
  };
}
export type Clothes = ReturnType<typeof clothes>;

export function makeGoth(seed: number, glow: THREE.Texture, opts: { umbrella?: boolean; smoke?: boolean; clothes?: Clothes } = {}): Goth {
  const cl = opts.clothes;
  const coat = cl ? cl.coats[Math.floor(hash(seed * 2.7) * cl.coats.length)] : new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(0.7, 0.1, 0.03 + hash(seed) * 0.03), roughness: 0.85 });
  const leather = cl ? cl.leather : new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.32, metalness: 0.2 });
  const skin = cl ? cl.skin : new THREE.MeshStandardMaterial({ color: 0xd9cdc6, roughness: 0.55 });
  const hair = cl ? cl.hair : new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.75 });
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const tall = 0.93 + hash(seed * 3.1) * 0.14;
  // The coat, flared to the knee.
  const prof = [[0.3, 0.42], [0.27, 0.7], [0.19, 1.0], [0.2, 1.25], [0.23, 1.42], [0.13, 1.5], [0.06, 1.55]].map(([r, y]) => new THREE.Vector2(r, y));
  const coatM = new THREE.Mesh(new THREE.LatheGeometry(prof, 40), coat);
  coatM.castShadow = true;
  body.add(coatM);
  // The collar turned up against the weather, and a belt.
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.11, 0.2, 24, 1, true), coat);
  collar.position.y = 1.55;
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.195, 0.018, 6, 32), leather);
  belt.rotation.x = Math.PI / 2;
  belt.position.y = 1.02;
  body.add(collar, belt);
  // Legs and boots.
  for (const x of [-0.09, 0.09]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.45, 12), leather);
    leg.position.set(x, 0.24, 0);
    leg.castShadow = true;
    // Boots with a heavy sole.
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.26), leather);
    sole.position.set(x, 0.025, 0.04);
    g.add(leg, sole);
  }
  // Head, face and hair.
  const head = new THREE.Group();
  head.position.y = 1.67;
  const face = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), skin);
  face.scale.set(0.9, 1.12, 0.95);
  head.add(face);
  const big = hash(seed * 5.3) > 0.45;
  const mane = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 2), hair);
  mane.scale.set(big ? 1.2 : 1.0, big ? 1.05 : 0.9, big ? 1.2 : 1.05);
  mane.position.set(0, 0.04, -0.035);
  head.add(mane);
  if (big) {
    // Backcombed: spikes of hair standing out every way.
    const spike = new THREE.ConeGeometry(0.035, 0.22, 5);
    for (let i = 0; i < 26; i++) {
      const a = hash(seed * 9 + i) * Math.PI * 2, e = hash(seed * 11 + i) * 1.3 - 0.2;
      const sp = new THREE.Mesh(spike, hair);
      const dir = new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e) + 0.3, Math.sin(a) * Math.cos(e) - 0.15).normalize();
      sp.position.copy(dir).multiplyScalar(0.15).add(new THREE.Vector3(0, 0.05, -0.03));
      sp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      if (dir.z > 0.6 && dir.y < 0.3) continue; // keep the face clear
      head.add(sp);
    }
  }
  // Dark eyes and lips: the make-up reads even at a distance.
  for (const ex of [-0.035, 0.035]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.019, 8, 6), cl ? cl.makeup : hair);
    eye.position.set(ex, 0.02, 0.085);
    eye.scale.set(1.3, 0.8, 0.5);
    head.add(eye);
  }
  const lips = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.012, 0.01), new THREE.MeshStandardMaterial({ color: 0x2a0008, roughness: 0.3 }));
  lips.position.set(0, -0.05, 0.092);
  head.add(lips);
  if (!big) {
    const long = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.42, 0.08), hair);
    long.position.set(0, -0.2, -0.07);
    head.add(long);
  }
  body.add(head);
  // Arms: hands in pockets at rest, free to move.
  const arm = (x: number) => {
    const a = new THREE.Group();
    a.position.set(x, 1.42, 0);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.5, 6, 16), coat);
    sleeve.position.y = -0.3;
    sleeve.castShadow = true;
    a.add(sleeve);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), skin);
    hand.position.y = -0.6;
    a.add(hand);
    a.rotation.z = x > 0 ? -0.12 : 0.12;
    body.add(a);
    return a;
  };
  const armL = arm(-0.24), armR = arm(0.24);
  g.scale.setScalar(tall);
  const goth: Goth = { g, body, head, armL, armR, seed };
  if (opts.umbrella) {
    const u = new THREE.Group();
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.32, 10, 1, true), new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.4, side: THREE.DoubleSide }));
    canopy.position.y = 0.5;
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.95, 4), leather);
    stick.position.y = 0.05;
    u.add(canopy, stick);
    u.position.set(0.05, 1.45, 0.08);
    body.add(u);
    armR.rotation.set(-0.9, 0, -0.35);
    goth.umbrella = u;
  }
  if (opts.smoke) {
    const e = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff5a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    e.scale.setScalar(0.05);
    e.position.set(0.03, -0.06, 0.13);
    head.add(e);
    goth.ember = e;
  }
  return goth;
}

/**
 * Move a goth to the music: the post-punk shuffle. `dance` 0 stands and
 * breathes; up to 1 sways, bobs on the beat, nods and swings the arms.
 */
export function animateGoth(m: Goth, t: number, beat: number, pulse: number, dance: number) {
  const s = m.seed * 10;
  const d = Math.min(1.2, dance);
  const ph = beat * Math.PI + s;
  m.body.rotation.z = Math.sin(t * 0.7 + s) * 0.02 + Math.sin(ph) * 0.07 * d;
  m.body.rotation.y = Math.sin(t * 0.3 + s) * 0.1 + Math.sin(ph * 0.5) * 0.25 * d;
  m.body.position.y = Math.abs(Math.sin(ph)) * 0.05 * d + Math.sin(t * 1.4 + s) * 0.004;
  m.head.rotation.x = 0.08 + pulse * 0.18 * d + Math.sin(t * 0.9 + s) * 0.03;
  if (!m.umbrella) {
    m.armL.rotation.x = Math.sin(ph) * 0.6 * d;
    m.armR.rotation.x = -Math.sin(ph) * 0.6 * d;
    m.armL.rotation.z = 0.12 + d * 0.25 * (0.5 + 0.5 * Math.sin(ph * 2));
    m.armR.rotation.z = -0.12 - d * 0.25 * (0.5 + 0.5 * Math.sin(ph * 2 + 1));
  }
  if (m.ember) {
    // Drawing on it every few seconds.
    const draw = Math.max(0, Math.sin(t * 0.6 + s)) ** 6;
    (m.ember.material as THREE.SpriteMaterial).color.setRGB(1, 0.35, 0.1).multiplyScalar(0.6 + draw * 3);
    m.ember.scale.setScalar(0.04 + draw * 0.03);
  }
}

/* ---------------------------- Street lamps ----------------------------- */

/**
 * A Soviet street lamp: a tapered concrete post, a curved steel arm and a
 * sodium head; with a real light (and its shadow, if asked) and a glow.
 */
export function makeLamp(concrete: THREE.Material, glow: THREE.Texture, shadow = false, model?: THREE.Object3D | null) {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.6, metalness: 0.7 });
  if (model) {
    // The Blender lamp (Trassa's): its arm along +x, turned to reach over +z.
    const m = model.clone();
    m.rotation.y = -Math.PI / 2;
    g.add(m);
  } else {
    const post = new THREE.Mesh(boxUV(new THREE.CylinderGeometry(0.1, 0.18, 8.5, 8), 1), concrete);
    post.position.y = 4.25;
    post.castShadow = true;
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 8.4, 0), new THREE.Vector3(0, 9.2, 0.6), new THREE.Vector3(0, 9.0, 2.2));
    const arm = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.05, 6), steel);
    const head = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.5, 4, 8).rotateX(Math.PI / 2), steel);
    head.position.set(0, 8.95, 2.35);
    g.add(post, arm, head);
  }
  const bulb = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  const tip = model ? new THREE.Vector3(0, 8.76, 2.17) : new THREE.Vector3(0, 8.75, 2.4);
  bulb.position.copy(tip);
  bulb.scale.setScalar(model ? 1.1 : 1.6);
  const light = new THREE.SpotLight(0xffffff, 0, 30, 0.95, 0.6, 1.5);
  light.position.copy(tip).setY(tip.y - 0.05);
  light.target.position.set(0, 0, tip.z + 0.8);
  if (shadow) {
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.0004;
    light.shadow.radius = 4;
  }
  // The cone of light, seen in the snow and the rain.
  const coneGeo = new THREE.ConeGeometry(4.2, 8.6, 24, 1, true);
  coneGeo.translate(0, -4.3, 0);
  const cone = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  cone.position.copy(light.position);
  g.add(bulb, light, light.target, cone);
  return { g, bulb, light, cone };
}

/* -------------------------------- Car --------------------------------- */

/**
 * The Lada, metres, nose to -z, with proper paint: clearcoat over its own
 * texture, glass you can see into, chrome that shines; lamps as glows.
 */
export function makeLada(root: THREE.Object3D, glow: THREE.Texture, paint: THREE.ColorRepresentation) {
  const body = takePart(root, 'Car', 0.01);
  if (!body) return null;
  body.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshStandardMaterial;
    if (/CarBody/i.test(m.name)) {
      o.material = new THREE.MeshPhysicalMaterial({
        map: m.map, normalMap: m.normalMap, color: new THREE.Color(paint), roughness: 0.42, metalness: 0.35,
        clearcoat: 1, clearcoatRoughness: 0.12,
      });
    } else if (/Window/i.test(m.name)) {
      o.material = new THREE.MeshPhysicalMaterial({ color: 0x0a0c10, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.55 });
    } else if (/Details/i.test(m.name)) {
      m.metalness = Math.max(m.metalness, 0.6);
      m.roughness = Math.min(m.roughness, 0.35);
    }
  });
  const len = new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3()).z;
  // An unscaled rig holds the body and its lamps, in metres; the file's nose
  // is at +z, so the rig turns it round to face -z.
  const car = new THREE.Group();
  car.add(body);
  const lamps = (z: number, color: number, x: number, s: number) => [-x, x].map((sx) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    sp.position.set(sx, 0.72, z);
    sp.scale.setScalar(s);
    car.add(sp);
    return sp;
  });
  const heads = lamps(len / 2 + 0.03, 0xffffff, 0.55, 0.9);
  const tails = lamps(-len / 2 - 0.03, 0xff0000, 0.6, 0.7);
  car.rotation.y = Math.PI;
  return { car, heads, tails, len };
}

/* ------------------------------ Weather ------------------------------- */

const snowVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uWind;
uniform float uFall;
uniform float uPx;
uniform float uSize;
varying float vA;
void main(){
  vec3 p = position;
  // Falling, blown, tumbling a little; wrapped round a box on the camera.
  p.y -= uTime * uFall * (0.6 + aSeed * 0.8);
  p += uWind * uTime * (0.7 + aSeed * 0.6);
  p.x += sin(uTime * (0.7 + aSeed) + aSeed * 30.0) * 0.4;
  p.z += cos(uTime * (0.5 + aSeed) + aSeed * 17.0) * 0.4;
  p = mod(p - uCenter + uBox * 0.5, uBox) + uCenter - uBox * 0.5;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (0.6 + aSeed * 0.8) * uPx / max(-mv.z, 0.2);
  vA = smoothstep(60.0, 5.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const snowFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAmount;
varying float vA;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(uColor * smoothstep(1.0, 0.2, r) * vA * uAmount, 1.0);
}`;

/** Snow round the camera: soft flakes, falling and blown. */
export function makeSnow(count: number) {
  const pos = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos.set([(Math.random() - 0.5) * 70, Math.random() * 35, (Math.random() - 0.5) * 70], i * 3);
    seed[i] = Math.random();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  const uniforms = {
    uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(70, 35, 70) },
    uWind: { value: new THREE.Vector3() }, uFall: { value: 1.2 }, uPx: { value: 500 }, uSize: { value: 0.05 },
    uColor: { value: new THREE.Color(1, 1, 1) }, uAmount: { value: 1 },
  };
  const pts = new THREE.Points(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: snowVertex, fragmentShader: snowFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  pts.frustumCulled = false;
  return { points: pts, uniforms };
}

const rainVertex = /* glsl */ `
attribute float aEnd;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uVel;
uniform float uLen;
varying float vA;
varying float vD;
void main(){
  vec3 p = position + uVel * uTime;
  p = mod(p - uCenter + uBox * 0.5, uBox) + uCenter - uBox * 0.5;
  p -= normalize(uVel) * uLen * aEnd;
  vA = 1.0 - aEnd * 0.85;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vD = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const rainFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAmount;
varying float vA;
varying float vD;
void main(){ gl_FragColor = vec4(uColor * vA * uAmount * smoothstep(45.0, 2.0, vD), 1.0); }`;

/** Rain round the camera: streaks, slanted by the wind. */
export function makeRain(count: number) {
  const pos = new Float32Array(count * 6), end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const x = (Math.random() - 0.5) * 50, y = Math.random() * 30, z = (Math.random() - 0.5) * 50;
    pos.set([x, y, z, x, y, z], i * 6);
    end[i * 2 + 1] = 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
  const uniforms = {
    uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(50, 30, 50) },
    uVel: { value: new THREE.Vector3(0, -16, 0) }, uLen: { value: 0.7 }, uColor: { value: new THREE.Color() }, uAmount: { value: 1 },
  };
  const lines = new THREE.LineSegments(geo, new THREE.ShaderMaterial({
    uniforms, vertexShader: rainVertex, fragmentShader: rainFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  lines.frustumCulled = false;
  return { lines, uniforms };
}

/* -------------------------- Cinema elements ---------------------------- */

/** The finishing controls both scenes share. */
export const cinemaElements = () => [
  { id: 'ao', name: 'Ambient Occlusion', description: 'Contact shadows wherever things meet: under the sills, at the foot of a wall, round a boot. Hide it to save the graphics card some work.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1, canHide: true, defaultVisible: true },
  { id: 'focus', name: 'Depth of Field', description: 'Focus on the subject of the view, the rest going soft; more is a wider aperture. Off by default: the image stays crisp.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.3, canHide: true, defaultVisible: false },
  { id: 'lens', name: 'Lens', description: 'Light shafts from the lamps and lights, ghosts mirrored across the frame, a blue anamorphic streak; they flare on the kick.', defaultBand: 'sig1', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
];

/* ---------------------------- Image pass ------------------------------ */

/** The grade both scenes share: colour, cold, or noir; grain; a soft vignette. */
export const sovietImage = (imageHead: string) => `${imageHead}
uniform float grade_react;
uniform float grain_react;
uniform float grain_visible;
void main(){
  vec2 d = vUv - 0.5;
  // A touch of lens: the edges fringe red and blue.
  float ca = 0.0025 * dot(d, d) * 4.0;
  // Anti-aliased; the fringe only toward the edges, where there is one.
  vec3 c = fxaaHDR(iChannel0, vUv);
  float fr = smoothstep(0.15, 0.5, length(d));
  if (fr > 0.0) { c.r = mix(c.r, texture2D(iChannel0, vUv + d * ca).r, fr); c.b = mix(c.b, texture2D(iChannel0, vUv - d * ca).b, fr); }
  c = pow(aces(c * 1.05), vec3(1.0 / 2.2));
  float mode = floor(clamp(grade_react, 0.0, 1.999) * 1.5);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  if (mode > 1.5) {
    // Noir: black and white, hard, like a sleeve photographed in 1980.
    c = vec3(smoothstep(0.03, 0.92, l));
  } else if (mode > 0.5) {
    // Cold: drained, blue in the shadows; the lights keep a little warmth.
    c = mix(vec3(l), c, 0.35) * vec3(0.92, 0.98, 1.08) + vec3(0.0, 0.005, 0.02);
  } else {
    // Colour: a little teal in the darks, the sodium left warm.
    c = c * vec3(1.02, 1.0, 0.98) + vec3(-0.01, 0.005, 0.015) * (1.0 - l);
  }
  c *= 1.0 - 0.55 * smoothstep(0.3, 0.95, length(d * vec2(1.0, 0.8)) * 1.3);
  c += (grain(vUv * iResolution.xy) - 0.5) * grain_visible * grain_react * 0.12;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;
