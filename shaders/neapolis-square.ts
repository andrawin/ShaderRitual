/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import * as THREE from 'three';
import { remaster, type Layers } from './hd-kit';
import { hash } from './scene-kit';

/*
 * The square the Greek walls of Neapolis lie open in: paving round the pit,
 * walls down its sides, a ring of Neapolitan house fronts with shutters and
 * balconies, street lamps and umbrella pines. The scan stops at the edge of
 * the dig; this is what stands beyond it. Nothing here moves.
 */

export const GROUND = 5.9;
/** The dig's outline, along the back of its walls. */
const PIT: [number, number][] = [
  [-12.95, -14.6], [-0.9, -13.0], [0.7, -11.9], [-0.4, -6.2], [1.8, -5.9], [13.6, -2.7], [13.0, 2.7], [11.9, 7.0],
  [9.5, 8.5], [10.2, 10.6], [9.7, 14.3], [-12.95, 10.35],
];
/** How far outside the west and south walls a point is: there the scan trails off in rags. */
export const outside = (x: number, z: number) => Math.max(-13.0 - x, (z - 10.5 - (x + 12.95) * 0.174) * 0.985);

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), c3 = new THREE.Color();

/** A surface on an instanced mesh: where it is, and which way it faces, come from the instance. */
const instanced = (more = '') => (sh: { vertexShader: string; fragmentShader: string }) => {
  sh.vertexShader = sh.vertexShader
    .replace('vSurfP = (modelMatrix * vec4(transformed, 1.0)).xyz;', 'vSurfP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;')
    .replace('vSurfN = mat3(modelMatrix) * objectNormal;', 'vSurfN = normalize(mat3(instanceMatrix) * (objectNormal / vec3(dot(instanceMatrix[0], instanceMatrix[0]), dot(instanceMatrix[1], instanceMatrix[1]), dot(instanceMatrix[2], instanceMatrix[2]))));');
  if (more) sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `${more}\n#include <roughnessmap_fragment>`);
};

/** Boxes gathered up, then drawn in one go. */
class Boxes {
  private m: number[] = [];
  private c: number[] = [];
  add(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, col: THREE.Color, pitch = 0) {
    q.setFromEuler(e.set(pitch, yaw, 0, 'YXZ'));
    this.m.push(...m4.compose(p.set(x, y, z), q, s.set(w, h, d)).elements);
    this.c.push(col.r, col.g, col.b);
  }
  mesh(mat: THREE.Material, shadow = true) {
    const o = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, this.m.length / 16);
    (o.instanceMatrix.array as Float32Array).set(this.m);
    o.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.c), 3);
    o.castShadow = shadow; o.receiveShadow = true; o.frustumCulled = false;
    return o;
  }
}

const PLASTER = ['#c98a4e', '#c26a4a', '#d8b27a', '#b5523c', '#d9c3a0', '#c99a5c', '#a9654a', '#d2a06a'];
const SHUTTER = ['#24392c', '#2b4436', '#4a3a2a', '#31403f', '#5a5346'];

export function buildSquare(scene: THREE.Scene, L: Layers, noise: THREE.Texture) {
  const night = { value: 0 };

  /* ---- Ground, and the sides of the pit. ---- */
  const shape = new THREE.Shape([[-95, -95], [95, -95], [95, 95], [-95, 95]].map(([x, z]) => new THREE.Vector2(x, z)));
  shape.holes.push(new THREE.Path(PIT.map(([x, z]) => new THREE.Vector2(x, z)).reverse()));
  const gGeo = new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2);
  // Laid flat it faces down: turn it over.
  { const ix = gGeo.index!.array; for (let i = 0; i < ix.length; i += 3) { const k = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = k; } gGeo.computeVertexNormals(); }
  const paving = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  remaster(paving, L, { layer: 'concrete_pavers_02', tile: 2.1, own: 1, relief: 1.0, gloss: 1, tint: new THREE.Color(0.44, 0.56, 0.70), rough: -0.1 }, 'neap-ground', (sh) => {
    sh.uniforms.tNoise = { value: noise };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tNoise;').replace('#include <roughnessmap_fragment>', `
      { float n = texture2D(tNoise, vSurfP.xz * 0.035).g, n2 = texture2D(tNoise, vSurfP.xz * 0.21).r;
        diffuseColor.rgb *= 0.6 + 0.8 * n * (0.6 + 0.8 * n2);
        // Bands of pale stone across the square.
        vec2 b = abs(fract(vSurfP.xz / 7.6 + 0.5) - 0.5) * 7.6;
        vec2 fw = fwidth(vSurfP.xz) + 0.01;
        vec2 bb = (1.0 - smoothstep(0.25 - fw * 0.5, 0.25 + fw, b)) * min(vec2(1.0), 0.5 / fw);
        float band = max(bb.x, bb.y);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.30, 0.285, 0.25) * (0.55 + 0.7 * n2) * (0.5 + 4.0 * dot(surfC, vec3(0.333))), band * 0.85); }
      #include <roughnessmap_fragment>`);
  });
  const ground = new THREE.Mesh(gGeo, paving);
  ground.position.y = GROUND;
  ground.receiveShadow = true;
  scene.add(ground);

  const skirt: number[] = [];
  PIT.forEach((a, i) => {
    const b = PIT[(i + 1) % PIT.length];
    skirt.push(a[0], GROUND + 0.02, a[1], b[0], GROUND + 0.02, b[1], b[0], -0.6, b[1], a[0], GROUND + 0.02, a[1], b[0], -0.6, b[1], a[0], -0.6, a[1]);
  });
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(skirt), 3));
  sGeo.computeVertexNormals();
  const rock = new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  remaster(rock, L, { layer: 'rock_wall_10', tile: 3, own: 1, relief: 1.1, gloss: 1, tint: new THREE.Color(1.5, 1.75, 1.9) }, 'neap-rock');
  const sides = new THREE.Mesh(sGeo, rock);
  sides.receiveShadow = true;
  scene.add(sides);
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), rock);
  bed.position.y = -0.4;
  scene.add(bed);

  /* ---- Houses. ---- */
  const walls = new Boxes(), stone = new Boxes(), wood = new Boxes(), glass = new Boxes(), iron = new Boxes(), tiles = new Boxes();
  const cream = new THREE.Color('#b9ab92'), dark = new THREE.Color('#14161a'), black = new THREE.Color(0.02, 0.022, 0.024), clay = new THREE.Color('#9a5a3c');
  const house = (x: number, z: number, yaw: number, w: number, floors: number, seed: number, detail: boolean) => {
    const r = (k: number) => hash(seed * 13.7 + k * 3.31), ux = Math.cos(yaw), uz = -Math.sin(yaw), nx = Math.sin(yaw), nz = Math.cos(yaw);
    const G = 4.4, F = 3.7, h = G + floors * F + 0.9, deep = 11;
    // u along the front, v up, n out of it.
    const put = (b: Boxes, u: number, v: number, n: number, bw: number, bh: number, bd: number, col: THREE.Color, turn = 0) =>
      b.add(x + ux * u + nx * n, GROUND + v, z + uz * u + nz * n, bw, bh, bd, yaw + turn, col);
    const col = c3.set(PLASTER[Math.floor(r(1) * PLASTER.length)]).multiplyScalar(0.85 + r(2) * 0.3).clone();
    const leaf = new THREE.Color(SHUTTER[Math.floor(r(3) * SHUTTER.length)]);
    put(walls, 0, h / 2, -deep / 2, w, h, deep, col);
    put(stone, 0, G / 2 - 0.1, 0.03, w + 0.02, G - 0.2, 0.1, c3.copy(cream).multiplyScalar(0.62 + r(4) * 0.3).clone());
    put(stone, 0, G, 0.1, w + 0.1, 0.26, 0.3, cream);
    put(stone, 0, h - 0.5, 0.16, w + 0.3, 0.22, 0.5, cream); put(stone, 0, h - 0.24, 0.3, w + 0.6, 0.3, 0.8, cream);
    put(tiles, 0, h + 0.02, 0.2, w + 0.8, 0.12, 1.0, clay); put(tiles, 0, h + 0.1, -deep / 2, w, 0.1, deep, clay);
    for (const k of [-1, 1]) put(stone, (k * (w - 0.5)) / 2, h / 2, 0.05, 0.5, h, 0.12, cream);
    const cols = Math.max(2, Math.floor((w - 1.2) / 3.1)), step = (w - 1.4) / cols;
    for (let i = 0; i < cols; i++) {
      const u = (i - (cols - 1) / 2) * step, kind = r(20 + i);
      // Street level: shopfronts half shuttered, a doorway, an arch.
      const dw = kind < 0.4 ? 1.7 : 2.0, dh = kind < 0.4 ? 3.1 : 2.8;
      put(stone, u, dh / 2 + 0.1, 0.1, dw + 0.44, dh + 0.3, 0.14, c3.copy(cream).multiplyScalar(0.8).clone());
      put(kind < 0.55 ? wood : glass, u, dh / 2, 0.14, dw, dh, 0.1, kind < 0.55 ? c3.copy(leaf).multiplyScalar(0.8).clone() : dark);
      if (kind >= 0.55 && detail) put(iron, u, dh * 0.82, 0.24, dw, dh * 0.36, 0.06, new THREE.Color(0.25, 0.26, 0.27));
      for (let f = 0; f < floors; f++) {
        const v0 = G + f * F + 0.42, tall = f < floors - 1 || r(5) > 0.5, wh = tall ? 2.45 : 1.7, v = v0 + (tall ? 0 : 0.75) + wh / 2, k = r(40 + i * 7 + f * 3.3);
        put(stone, u, v, 0.05, 1.62, wh + 0.34, 0.12, cream); put(stone, u, v + wh / 2 + 0.3, 0.14, 1.9, 0.14, 0.34, cream);
        put(glass, u, v, 0.09, 1.2, wh, 0.1, dark);
        put(wood, u, v, 0.15, 0.06, wh, 0.05, cream); put(wood, u, v + wh * 0.18, 0.15, 1.2, 0.05, 0.05, cream);
        // Shutters: folded back, ajar, or shut against the sun.
        if (k < 0.22) for (const sd of [-1, 1]) put(wood, u + sd * 0.31, v, 0.17, 0.6, wh, 0.05, leaf);
        else { const a = 0.08 + r(60 + i * 3 + f) * 0.5; for (const sd of [-1, 1]) put(wood, u + sd * (0.62 + Math.cos(a) * 0.3), v, 0.16 + Math.sin(a) * 0.3, 0.6, wh, 0.05, leaf, -sd * a); }
        if (!detail || !tall || r(80 + i + f * 2) < 0.35) continue;
        // A balcony: slab, brackets, rails; pots and washing on some.
        put(stone, u, v0 - 0.1, 0.5, 2.3, 0.14, 1.0, cream);
        for (const sd of [-1, 1]) put(stone, u + sd * 0.8, v0 - 0.3, 0.25, 0.14, 0.3, 0.5, cream);
        put(iron, u, v0 + 0.95, 0.97, 2.3, 0.05, 0.05, black); put(iron, u, v0 + 0.06, 0.97, 2.3, 0.04, 0.04, black);
        for (const sd of [-1, 1]) put(iron, u + sd * 1.14, v0 + 0.95, 0.5, 0.05, 0.05, 0.95, black);
        for (let b = 0; b < 16; b++) put(iron, u + (b / 15 - 0.5) * 2.26, v0 + 0.5, 0.97, 0.022, 0.9, 0.022, black);
        for (const sd of [-1, 1]) for (let b = 1; b < 5; b++) put(iron, u + sd * 1.14, v0 + 0.5, 0.1 + b * 0.18, 0.022, 0.9, 0.022, black);
        if (k > 0.45) for (let b = 0; b < 3; b++) {
          const pu = u - 0.8 + b * 0.75 + r(90 + b + i) * 0.1;
          put(tiles, pu, v0 + 0.1, 0.78, 0.26, 0.24, 0.24, clay); put(wood, pu, v0 + 0.36, 0.8, 0.34, 0.34, 0.3, c3.setRGB(0.05, 0.13 + r(b + i) * 0.07, 0.03).clone(), r(b) * 1.5);
        }
        if (k > 0.8) for (let b = 0; b < 4; b++) put(wood, u - 0.85 + b * 0.56, v0 + 0.55, 1.03, 0.44, 0.6 + r(b * 3 + f) * 0.4, 0.015, c3.setHSL(r(b * 7 + f + i), 0.25, 0.72).clone());
      }
    }
    // On the roof: a stair head, chimneys, aerials.
    put(walls, (r(6) - 0.5) * w * 0.5, h + 1.2, -4 - r(7) * 3, 3, 2.4, 3, col);
    for (let i = 0; i < 3; i++) { const u = (r(10 + i) - 0.5) * w * 0.85, d = -1.5 - r(15 + i) * 7; put(walls, u, h + 0.7, d, 0.6, 1.4, 0.6, col); put(iron, u + 1, h + 1.6, d, 0.035, 3.2, 0.035, black); put(iron, u + 1, h + 2.9, d, 0.9, 0.03, 0.03, black); }
  };
  const row = (x0: number, z0: number, yaw: number, widths: number[], seed: number, detail = true) => {
    const total = widths.reduce((a, b) => a + b, 0);
    let u = -total / 2;
    widths.forEach((w, i) => { const c = u + w / 2; house(x0 + Math.cos(yaw) * c, z0 - Math.sin(yaw) * c, yaw, w + 0.02 + (i % 2) * 0.02, 3 + Math.floor(hash(seed + i * 2.3) * 2.6), seed + i, detail); u += w; });
  };
  const R = 38;
  row(0, -R, 0, [17, 14, 19, 15], 1); row(0, R, Math.PI, [15, 18, 13, 18], 11);
  row(-R, 0, Math.PI / 2, [16, 13, 17, 14], 21); row(R, 0, -Math.PI / 2, [14, 17, 15, 16], 31);
  // Behind them, the next streets, seen through the corners and over the roofs.
  row(0, -R - 27, 0, [22, 24, 21, 25, 22], 41, false); row(0, R + 27, Math.PI, [24, 21, 25, 20, 23], 51, false);
  row(-R - 27, 0, Math.PI / 2, [21, 24, 23, 22, 22], 61, false); row(R + 27, 0, -Math.PI / 2, [23, 22, 24, 21, 22], 71, false);

  const plaster = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
  remaster(plaster, L, { layer: 'white_plaster_rough_01', tile: 4.2, grain: 0.7, relief: 0.5, gloss: 0.3 }, 'neap-plaster', (sh) => {
    sh.uniforms.tNoise = { value: noise };
    instanced(`{
        vec2 h = abs(vSurfN.x) > 0.5 ? vSurfP.zy : vSurfP.xy;
        float n = texture2D(tNoise, h * vec2(0.11, 0.02)).g, n2 = texture2D(tNoise, h * 0.07).r, y = vSurfP.y - ${GROUND.toFixed(1)};
        // Sun-bleached, rain-streaked, and lost in patches down to the render.
        diffuseColor.rgb *= 0.72 + 0.56 * n2;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.55, 0.52, 0.48), smoothstep(0.5, 0.75, n) * 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.30, 0.25) * (0.7 + 0.6 * n), smoothstep(0.60, 0.63, texture2D(tNoise, h * 0.045 + 0.3).b * 0.6 + n2 * 0.4));
      }`)(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tNoise;');
  });
  const trim = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  remaster(trim, L, { layer: 'white_plaster_rough_01', tile: 1.6, grain: 0.6, relief: 0.4, gloss: 0.3 }, 'neap-trim', instanced());
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55 });
  paint.onBeforeCompile = (sh) => {
    // Louvres.
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vY;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvY = (instanceMatrix * vec4(position, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vY;').replace('#include <map_fragment>', `
      { float k = vY * 15.0, w = fwidth(k); diffuseColor.rgb *= mix(0.45 + 0.75 * smoothstep(0.0, 0.7, fract(k)), 0.82, smoothstep(0.25, 0.8, w)); }`);
  };
  const pane = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, metalness: 0, envMapIntensity: 1.6 });
  pane.onBeforeCompile = (sh) => {
    // Somebody home, after dark.
    sh.uniforms.uNight = night;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nflat varying float vRoom; varying vec2 vQ;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vRoom = fract(sin(dot(floor(instanceMatrix[3].xyz * 2.0), vec3(12.99, 78.23, 37.72))) * 43758.55); vQ = position.xy;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nflat varying float vRoom; varying vec2 vQ; uniform float uNight;').replace('#include <emissivemap_fragment>', `
      { float on = step(0.52, vRoom), c = smoothstep(0.1, 0.5, abs(vQ.x) + 0.12 * sin(vQ.x * 60.0));
        totalEmissiveRadiance += mix(vec3(1.0, 0.56, 0.22), vec3(0.75, 0.85, 1.0), step(0.93, vRoom)) * on * uNight * (0.35 + 0.65 * c) * (0.5 + 0.7 * smoothstep(-0.5, 0.5, vQ.y)) * (0.4 + fract(vRoom * 17.0)); }`);
  };
  const metal = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.4 });
  const tile = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 });
  scene.add(walls.mesh(plaster), stone.mesh(trim), wood.mesh(paint), glass.mesh(pane, false), iron.mesh(metal), tiles.mesh(tile, false));

  /* ---- Street lamps. ---- */
  const bulbs = new THREE.MeshBasicMaterial({ color: 0 });
  const posts = new Boxes(), heads: number[][] = [];
  for (const [x, z] of [[-19, -17], [-19, 2], [-18, 18], [2, 21], [17, 18], [21, 2], [16, -14], [3, -19]]) {
    posts.add(x, GROUND + 0.35, z, 0.36, 0.7, 0.36, 0.4, black); posts.add(x, GROUND + 2.3, z, 0.11, 4.0, 0.11, 0.4, black);
    posts.add(x, GROUND + 4.25, z, 0.3, 0.07, 0.3, 0.4, black); posts.add(x, GROUND + 4.86, z, 0.42, 0.08, 0.42, 0.4, black); posts.add(x, GROUND + 4.98, z, 0.16, 0.18, 0.16, 0.4, black);
    for (const a of [0, 1, 2, 3]) posts.add(x + Math.cos(a * 1.571 + 0.385) * 0.2, GROUND + 4.55, z + Math.sin(a * 1.571 + 0.385) * 0.2, 0.025, 0.58, 0.025, 0.4, black);
    heads.push([x, GROUND + 4.55, z]);
  }
  // Bollards along the dig, benches facing it.
  const plank = new THREE.Color('#5a3a26'), pale = new THREE.Color('#8f887a'), seats = new Boxes();
  PIT.forEach((a, i) => {
    const b = PIT[(i + 1) % PIT.length], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz), ox = dz / len, oz = -dx / len;
    // A coping along the edge.
    seats.add((a[0] + b[0]) / 2 - ox * 0.18, GROUND - 0.1, (a[1] + b[1]) / 2 - oz * 0.18, len + 0.5, 0.9 + (i % 2) * 0.01, 0.85, Math.atan2(-dz, dx), pale);
    if (len < 4) return;
    for (let k = 1.2; k < len - 0.6; k += 2.4) { const x = a[0] + (dx * k) / len + ox * 2.4, z = a[1] + (dz * k) / len + oz * 2.4; seats.add(x, GROUND + 0.34, z, 0.22, 0.68, 0.22, 0.6, pale); seats.add(x, GROUND + 0.72, z, 0.27, 0.09, 0.27, 0.6, pale); }
    if (len < 7) return;
    for (let k = 3.5; k < len - 2; k += 6.5) {
      const x = a[0] + (dx * k) / len + ox * 5, z = a[1] + (dz * k) / len + oz * 5, yaw = Math.atan2(-dz, dx);
      for (let j = 0; j < 4; j++) seats.add(x + ox * (j * 0.13 - 0.2), GROUND + 0.46, z + oz * (j * 0.13 - 0.2), 1.9, 0.045, 0.1, yaw, plank);
      for (const sd of [-0.75, 0.75]) posts.add(x + (dx / len) * sd, GROUND + 0.22, z + (dz / len) * sd, 0.07, 0.44, 0.5, yaw, black);
    }
  });
  scene.add(posts.mesh(metal), seats.mesh(trim));
  const bulb = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 12, 8), bulbs, heads.length);
  heads.forEach(([x, y, z], i) => bulb.setMatrixAt(i, m4.makeTranslation(x, y, z)));
  bulb.frustumCulled = false;
  scene.add(bulb);

  /* ---- Umbrella pines. ---- */
  const needles = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 256;
    const g = c.getContext('2d')!;
    for (let k = 0; k < 26; k++) {
      const x = 128 + (hash(k * 1.3) - 0.5) * 170, y = 128 + (hash(k * 2.7) - 0.5) * 170, R1 = 24 + hash(k * 5.1) * 30;
      for (let i = 0; i < 46; i++) {
        const a = hash(k * 31 + i * 1.7) * 6.283, l = R1 * (0.6 + 0.4 * hash(i * 3.3 + k)), v = 60 + hash(i * 7.9 + k) * 90;
        g.strokeStyle = `rgb(${v * 0.66},${v * 0.8},${v * 0.42})`; g.lineWidth = 1.8;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
      }
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
  })();
  const needleMat = new THREE.MeshStandardMaterial({ map: needles, alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.75, envMapIntensity: 0.7 });
  // Needles fold away from a camera that comes too close.
  needleMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      transformed *= smoothstep(5.0, 11.0, distance(cameraPosition, (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz));`);
  };
  const trees: [number, number, number, number][] = [[-25, 10, 9.5, 1], [-21, 24, 11, 1.1], [6, 27, 10, 1], [23, 20, 11.5, 1.15], [27, 9, 9.5, 0.95], [24, -15, 11, 1.1], [9, -24, 10, 1], [-7, -27, 11.5, 1.1]];
  const PER = 300;
  const crown = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.5, 1.5), needleMat, trees.length * PER);
  const bark = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
  remaster(bark, L, { layer: 'rock_pitted_mossy', tile: 1.1, own: 1, relief: 1.2, gloss: 0.5, tint: new THREE.Color(0.17, 0.16, 0.17) }, 'neap-rock');
  const limb = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number) => {
    const len = a.distanceTo(b), g = new THREE.CylinderGeometry(r1, r0, len, 9, 1, true);
    g.translate(0, len / 2, 0);
    const o = new THREE.Mesh(g, bark);
    o.position.copy(a); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    o.castShadow = o.receiveShadow = true;
    scene.add(o);
  };
  const up = new THREE.Vector3(), n = new THREE.Vector3();
  const crowns: THREE.Vector3[] = [];   // the middle of each one's top
  trees.forEach(([x, z, h, k], t) => {
    const lean = (hash(t * 3.7) - 0.5) * 1.6, lean2 = (hash(t * 9.1) - 0.5) * 1.6;
    const foot = new THREE.Vector3(x, GROUND - 0.1, z), knee = new THREE.Vector3(x + lean * 0.4, GROUND + h * 0.45, z + lean2 * 0.4), fork = new THREE.Vector3(x + lean, GROUND + h * 0.78, z + lean2);
    crowns.push(new THREE.Vector3(fork.x, fork.y + h * 0.16 + 2.1 * k, fork.z));
    limb(foot, knee, 0.36 * k, 0.27 * k); limb(knee, fork, 0.27 * k, 0.2 * k);
    for (let i = 0; i < 9; i++) { const a = i * 2.4 + t, rr = (1.6 + hash(i * 1.9 + t) * 2) * k; limb(fork, up.set(fork.x + Math.cos(a) * rr, fork.y + h * 0.16 + hash(i + t) * 0.5, fork.z + Math.sin(a) * rr).clone(), 0.1 * k, 0.035); }
    for (let i = 0; i < PER; i++) {
      // A shallow dome, denser at its skin, its underside nearly flat.
      const a = hash(i * 1.7 + t * 50) * 6.283, rr = Math.sqrt(hash(i * 3.1 + t * 50)), R1 = 4.4 * k * (0.9 + 0.2 * Math.sin(a * 3 + t));
      const top = Math.sqrt(Math.max(0, 1 - rr * rr)) * 1.9 * k, v = hash(i * 5.3 + t * 50);
      p.set(fork.x + Math.cos(a) * rr * R1, fork.y + h * 0.16 + top * (v < 0.6 ? 0.85 + 0.25 * v : v - 0.5), fork.z + Math.sin(a) * rr * R1);
      n.set(Math.cos(a) * rr * 0.9, 0.5 + hash(i * 7.7) * 0.8, Math.sin(a) * rr * 0.9).add(up.set(hash(i * 2.9) - 0.5, hash(i * 4.9) - 0.5, hash(i * 6.1) - 0.5).multiplyScalar(1.1)).normalize();
      q.setFromUnitVectors(up.set(0, 0, 1), n);
      const sz = k * (0.8 + hash(i * 8.3) * 0.6);
      crown.setMatrixAt(t * PER + i, m4.compose(p, q, s.set(sz, sz, sz)));
      const shade = 0.55 + 0.75 * hash(i * 9.7) * (v < 0.6 ? 1 : 0.6);
      crown.setColorAt(t * PER + i, c3.setRGB(shade, shade * (0.95 + 0.1 * hash(i)), shade * 0.9));
    }
  });
  crown.castShadow = crown.receiveShadow = true;
  crown.frustumCulled = false;
  scene.add(crown);

  return { night, bulbs, lamps: heads, crowns };
}
