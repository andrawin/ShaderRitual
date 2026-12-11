/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Model: "Power Grid Facility" by Air Digital Photogrammetry
 * https://sketchfab.com/3d-models/power-grid-facility-2d5639b86cf144b48da7e04a8bf79ab1
 * licensed CC-BY-4.0. Prepared by tools/prep-power-grid.mjs.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { hash, imageHead, linColour, makeBeams, makeGate, option, react, sceneBuffer, shown } from './scene-kit';

/*
 * "Substation" — a scene shader: a photoscan of a power grid facility at
 * night, with electricity loose all over it.
 *
 * The tops of the structures — towers, insulators, the tops of the
 * transformers — are found from the model itself (the highest point in each
 * patch of ground that stands above its neighbours), and current arcs
 * between them in jagged, crackling bolts, as Sanctum's Electric does round
 * its core. On the hard hits lightning comes down onto one of them and the
 * sky flashes; sparks shower from where the arcs land; the tops glow with
 * corona. The scan's own daylight is turned down to a moonlit dimmer, and
 * the arcs light the yard as they fire.
 *
 * Elements:
 *   route    -> Orbit (round the yard), Patrol (low, between the
 *               structures) or Tower (high above, looking down)
 *   arcs     -> current arcing between the structures; on with the signal
 *   strike   -> lightning onto the yard on the hard hits, and a sky flash
 *   sparks   -> sparks showering from where the arcs land
 *   corona   -> a glow on the tops of the structures
 *   daylight -> the scan's own light, as a dimmer: moonlight by default
 *   haze     -> fog colour and density
 *   bloom    -> how far the light spills
 */

const ROUTES = ['Orbit', 'Patrol', 'Tower'];
const ANCHORS = 28;
const ARCS = 14;
const SEG = 14;
const STRIKE_SEG = 26;
const STRIKE_BRANCH = 3;
const SPARKS = 700;
const LIGHTS = 4;

/* ------------------------------ Bolts --------------------------------- */

/** Smooth 1D noise in -1..1. */
function wob(x: number) {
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
function bolt(a: THREE.Vector3, b: THREE.Vector3, seed: number, t: number, crackle: number, jag: number, out: THREE.Vector3[], sag = 0) {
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

/* ------------------------------ Sparks -------------------------------- */

const sparkVertex = /* glsl */ `
attribute float aLife;
uniform float uPx;
uniform vec3 uColor;
varying vec3 vC;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float l = clamp(aLife, 0.0, 1.0);
  gl_PointSize = l > 0.0 ? max(1.0, 0.06 * uPx / max(-mv.z, 0.1) * (0.4 + l)) : 0.0;
  gl_Position = projectionMatrix * mv;
  // White-hot when fresh, cooling to the spark colour.
  vC = mix(uColor, vec3(1.0, 0.95, 0.85) * 3.0, l * l) * l * 2.5;
}`;
const sparkFragment = /* glsl */ `
varying vec3 vC;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vC * smoothstep(1.0, 0.0, r), 1.0);
}`;

const glowVertex = /* glsl */ `
attribute float aK;
uniform float uPx;
uniform vec3 uColor;
varying vec3 vC;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aK > 0.001 ? 1.6 * uPx / max(-mv.z, 0.1) : 0.0;
  gl_Position = projectionMatrix * mv;
  vC = uColor * aK;
}`;
const glowFragment = /* glsl */ `
varying vec3 vC;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  gl_FragColor = vec4(vC * pow(max(1.0 - r, 0.0), 2.5), 1.0);
}`;

/* ------------------------------- Setup -------------------------------- */

/** The tops of the structures: patches of ground whose highest point stands
 * clear of the ground and of its neighbours. */
function findAnchors(root: THREE.Object3D, box: THREE.Box3, count: number): THREE.Vector3[] {
  const size = box.getSize(new THREE.Vector3());
  const G = 48;
  const cx = size.x / G, cz = size.z / G;
  const top = new Float32Array(G * G).fill(-Infinity);
  const low = new Float32Array(G * G).fill(Infinity);
  const topAt: (THREE.Vector3 | null)[] = new Array(G * G).fill(null);
  const v = new THREE.Vector3();
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const pos = o.geometry.getAttribute('position');
    const step = Math.max(1, Math.floor(pos.count / 60000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      const gx = Math.min(G - 1, Math.max(0, Math.floor((v.x - box.min.x) / cx)));
      const gz = Math.min(G - 1, Math.max(0, Math.floor((v.z - box.min.z) / cz)));
      const k = gz * G + gx;
      if (v.y > top[k]) { top[k] = v.y; topAt[k] = (topAt[k] || new THREE.Vector3()).copy(v); }
      if (v.y < low[k]) low[k] = v.y;
    }
  });
  // The ground: a low percentile of the cells' lowest points.
  const lows = Array.from(low).filter((x) => isFinite(x)).sort((a, b) => a - b);
  const ground = lows[Math.floor(lows.length * 0.3)] ?? box.min.y;
  const cands: { p: THREE.Vector3; h: number }[] = [];
  for (let z = 0; z < G; z++) for (let x = 0; x < G; x++) {
    const k = z * G + x;
    if (!topAt[k]) continue;
    const h = top[k] - ground;
    if (h < size.y * 0.12) continue;
    // The scan's ragged edge is trees and cut-off ground, not the yard.
    if (x < G * 0.08 || x > G * 0.92 || z < G * 0.08 || z > G * 0.92) continue;
    let peak = true;
    for (let dz = -2; dz <= 2 && peak; dz++) for (let dx = -2; dx <= 2; dx++) {
      if (!dx && !dz) continue;
      const xx = x + dx, zz = z + dz;
      if (xx < 0 || zz < 0 || xx >= G || zz >= G) continue;
      if (top[zz * G + xx] > top[k]) { peak = false; break; }
    }
    if (peak) cands.push({ p: topAt[k]!.clone(), h });
  }
  cands.sort((a, b) => b.h - a.h);
  const out: THREE.Vector3[] = [];
  const minGap = Math.max(size.x, size.z) * 0.04;
  for (const c of cands) {
    if (out.every((q) => q.distanceTo(c.p) > minGap)) out.push(c.p);
    if (out.length >= count) break;
  }
  return out;
}

function setupSubstation(root: THREE.Object3D): SceneRuntime {
  const scene = new THREE.Scene();
  scene.add(root);
  root.updateMatrixWorld(true);
  // Centred on the yard, its ground at y = 0.
  let box = new THREE.Box3().setFromObject(root);
  const c0 = box.getCenter(new THREE.Vector3());
  root.position.sub(new THREE.Vector3(c0.x, box.min.y, c0.z));
  root.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const span = Math.max(size.x, size.z);

  // The scan's photo as a dimmer (its daylight) and as colour for real light.
  const mats: THREE.MeshStandardMaterial[] = [];
  const made = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const old = o.material as THREE.MeshStandardMaterial;
    let m = made.get(old);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        map: old.map, emissiveMap: old.map, emissive: new THREE.Color(1, 1, 1),
        color: new THREE.Color(0.8, 0.8, 0.8), roughness: 0.75, metalness: 0.15, side: THREE.DoubleSide,
      });
      made.set(old, m);
      mats.push(m);
    }
    o.material = m;
  });

  const anchors = findAnchors(root, box, ANCHORS);
  if (anchors.length < 2) anchors.push(new THREE.Vector3(-span * 0.2, size.y * 0.6, 0), new THREE.Vector3(span * 0.2, size.y * 0.6, 0));
  // Each anchor's nearest few, as the pairs current can jump between.
  const pairs: [number, number][] = [];
  anchors.forEach((a, i) => {
    const near = anchors.map((b, j) => ({ j, d: a.distanceTo(b) })).filter((x) => x.j !== i)
      .sort((x, y) => x.d - y.d).slice(0, 3);
    for (const { j, d } of near) if (d < span * 0.35 && !pairs.some(([p, q]) => (p === j && q === i))) pairs.push([i, j]);
  });

  const arcs = makeBeams(ARCS * SEG, 0.05, 0.3);
  const strike = makeBeams((STRIKE_SEG + STRIKE_BRANCH * 10), 0.09, 0.6);
  scene.add(arcs.group, strike.group);
  const pts = Array.from({ length: SEG + 1 }, () => new THREE.Vector3());
  const spts = Array.from({ length: STRIKE_SEG + 1 }, () => new THREE.Vector3());
  const bpts = Array.from({ length: 11 }, () => new THREE.Vector3());

  // Corona: a soft glow on each top.
  const gPos = new Float32Array(anchors.length * 3);
  anchors.forEach((a, i) => a.toArray(gPos, i * 3));
  const gK = new Float32Array(anchors.length);
  const gGeo = new THREE.BufferGeometry();
  gGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
  gGeo.setAttribute('aK', new THREE.BufferAttribute(gK, 1).setUsage(THREE.DynamicDrawUsage));
  const gUni = { uPx: { value: 500 }, uColor: { value: new THREE.Color() } };
  const glow = new THREE.Points(gGeo, new THREE.ShaderMaterial({
    uniforms: gUni, vertexShader: glowVertex, fragmentShader: glowFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  glow.frustumCulled = false;
  scene.add(glow);

  // Sparks: a pool, simulated here.
  const sPos = new Float32Array(SPARKS * 3);
  const sVel = new Float32Array(SPARKS * 3);
  const sLife = new Float32Array(SPARKS);
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute('aLife', new THREE.BufferAttribute(sLife, 1).setUsage(THREE.DynamicDrawUsage));
  const sUni = { uPx: { value: 500 }, uColor: { value: new THREE.Color() } };
  const sparks = new THREE.Points(sGeo, new THREE.ShaderMaterial({
    uniforms: sUni, vertexShader: sparkVertex, fragmentShader: sparkFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  sparks.frustumCulled = false;
  scene.add(sparks);
  let sNext = 0;
  const spray = (at: THREE.Vector3, n: number, speed: number) => {
    for (let i = 0; i < n; i++) {
      const k = sNext;
      sNext = (sNext + 1) % SPARKS;
      at.toArray(sPos, k * 3);
      const a = Math.random() * Math.PI * 2, e = Math.random() * 0.9 + 0.1;
      sVel[k * 3] = Math.cos(a) * (1 - e) * speed;
      sVel[k * 3 + 1] = e * speed * (0.4 + Math.random());
      sVel[k * 3 + 2] = Math.sin(a) * (1 - e) * speed;
      sLife[k] = 0.6 + Math.random() * 0.6;
    }
  };

  // Arc light, and the sky's flash.
  const lights = Array.from({ length: LIGHTS }, () => {
    const l = new THREE.PointLight(0xffffff, 0, span * 0.35, 1.6);
    scene.add(l);
    return l;
  });
  const sky = new THREE.HemisphereLight(0xffffff, 0x000000, 0);
  scene.add(sky);

  scene.fog = new THREE.FogExp2(0x05070c, 0.01);
  scene.background = new THREE.Color(0x05070c);
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, span * 6);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.5, 0.35);

  // Which pairs are live; each arc holds a pair for a while, then hops.
  const live = Array.from({ length: ARCS }, (_, i) => ({ pair: i % Math.max(1, pairs.length), until: 0, seed: i * 1.37 }));
  // Arcs follow the hats (High over 0.62, held 0.3 s), as Mandeg's net does.
  const arcGate = makeGate(0.62, 0.3), strikeGate = makeGate(0.75, 0.05);
  let strikeRises = 0, strikeAt = -10, strikeTo = 0, flash = 0;
  let lastWall = -1, bufH = 512;
  const cA = new THREE.Color(), cS = new THREE.Color(), cP = new THREE.Color(), cC = new THREE.Color();
  const cD = new THREE.Color(), cH = new THREE.Color(), cK = new THREE.Color();
  const top = new THREE.Vector3(), look = new THREE.Vector3(), tmp = new THREE.Vector3();
  const ground = box.min.y;

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const now = performance.now() / 1000;
      const wdt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      linColour(u.arcs_color.value, cA);
      linColour(u.strike_color.value, cS);
      linColour(u.sparks_color.value, cP);
      linColour(u.corona_color.value, cC);
      linColour(u.daylight_color.value, cD);
      linColour(u.haze_color.value, cH);

      // The scan's own light, dimmed to a tint.
      const dl = react(u, 'daylight');
      for (const m of mats) { m.emissive.copy(cD).multiplyScalar(dl * 0.6); m.color.setScalar(0.35); }

      // Arcs: on with the signal; more of them, and wilder, the more it is up.
      const av = shown(u, 'arcs') ? react(u, 'arcs') : 0;
      const aOn = arcGate.update(av);
      const nLive = Math.max(0, Math.min(ARCS, Math.round(3 + Math.min(1.5, av) * (ARCS - 3) / 1.5)));
      const jag = 0.06 + Math.min(1.5, av) * 0.05;
      let li = 0;
      for (let i = 0; i < ARCS; i++) {
        const L = live[i];
        if (now > L.until) {
          // Hop to another pair; spit sparks where it lands.
          L.pair = Math.floor(hash(now * 13.1 + i * 7.7) * pairs.length);
          L.until = now + 0.25 + hash(now * 3.3 + i) * 1.4;
          L.seed = hash(now + i * 3.1) * 100;
          if (aOn > 0.5 && i < nLive && pairs.length) {
            const [p] = pairs[L.pair];
            if (shown(u, 'sparks')) spray(anchors[p], 6 + Math.floor(react(u, 'sparks') * 14), span * 0.012);
          }
        }
        const on = i < nLive && pairs.length ? aOn : 0;
        // Each arc flickers on and off on its own, like Sanctum's.
        const fl = hash(Math.floor(now * 14) * 1.3 + i * 9.1) > 0.3 ? 1 : 0;
        const k = on * fl * (1.8 + Math.min(1, av) * 1.2);
        if (pairs.length) {
          const [p, q] = pairs[L.pair];
          bolt(anchors[p], anchors[q], L.seed, now, 22, jag, pts, 0.04);
        }
        for (let s = 0; s < SEG; s++) arcs.set(i * SEG + s, pts[s], pts[s + 1], cA, k);
        // The brightest few light the yard.
        if (k > 0 && li < LIGHTS) {
          const l = lights[li++];
          l.position.copy(pts[SEG >> 1]);
          l.color.copy(cA);
          l.intensity = k * span * span * 0.004 * (0.6 + 0.4 * Math.random());
        }
      }
      for (; li < LIGHTS; li++) lights[li].intensity = 0;
      arcs.done();
      arcs.group.visible = aOn > 0.002;

      // Lightning: onto a top, on the hard hits.
      const sv = shown(u, 'strike') ? react(u, 'strike') : 0;
      strikeGate.update(sv);
      if (strikeGate.rises !== strikeRises) {
        strikeRises = strikeGate.rises;
        // Not more than one in 3.3 s, so a strike stays an event: mapped on
        // "Jago Kandang", where the Kick passes 0.75 up to twice a second.
        if (now - strikeAt > 3.3) {
          strikeAt = now;
          strikeTo = Math.floor(Math.random() * anchors.length);
          flash = 1;
          if (shown(u, 'sparks')) spray(anchors[strikeTo], 60, span * 0.025);
        }
      }
      const sAge = now - strikeAt;
      const sK = sAge < 0.5 ? (sAge < 0.08 ? 3.5 : 3.5 * Math.exp(-(sAge - 0.08) * 6)) * (hash(Math.floor(now * 30)) > 0.25 ? 1 : 0.3) : 0;
      if (sK > 0.01) {
        const to = anchors[strikeTo];
        top.set(to.x + (hash(strikeAt) - 0.5) * span * 0.3, to.y + size.y * 4 + span * 0.3, to.z + (hash(strikeAt + 1) - 0.5) * span * 0.3);
        bolt(top, to, strikeAt * 7, now, 0.0001, 0.14, spts);
        let n = 0;
        for (let s = 0; s < STRIKE_SEG; s++) strike.set(n++, spts[s], spts[s + 1], cS, sK);
        // A few branches forking off the main bolt.
        for (let br = 0; br < STRIKE_BRANCH; br++) {
          const from = spts[4 + Math.floor(hash(strikeAt + br) * (STRIKE_SEG - 10))];
          tmp.copy(from).add(new THREE.Vector3((hash(strikeAt * 3 + br) - 0.5) * span * 0.25, -size.y * (1 + hash(br + strikeAt)), (hash(strikeAt * 5 + br) - 0.5) * span * 0.25));
          bolt(from, tmp, strikeAt * 11 + br, now, 0.0001, 0.12, bpts);
          for (let s = 0; s < 10; s++) strike.set(n++, bpts[s], bpts[s + 1], cS, sK * 0.45);
        }
        strike.done();
      }
      strike.group.visible = sK > 0.01;
      flash *= Math.exp(-wdt * 9);
      sky.color.copy(cS);
      sky.groundColor.copy(cS).multiplyScalar(0.15);
      sky.intensity = flash * 3 * (hash(Math.floor(now * 25)) > 0.3 ? 1 : 0.4);

      // Sparks fall and cool.
      const g = span * 0.02;
      for (let i = 0; i < SPARKS; i++) {
        if (sLife[i] <= 0) continue;
        sVel[i * 3 + 1] -= g * wdt;
        for (let k = 0; k < 3; k++) sPos[i * 3 + k] += sVel[i * 3 + k] * wdt;
        if (sPos[i * 3 + 1] < ground) { sPos[i * 3 + 1] = ground; sVel[i * 3 + 1] *= -0.3; sVel[i * 3] *= 0.6; sVel[i * 3 + 2] *= 0.6; }
        sLife[i] -= wdt * 1.1;
      }
      sGeo.getAttribute('position').needsUpdate = true;
      sGeo.getAttribute('aLife').needsUpdate = true;
      sUni.uColor.value.copy(cP);
      sparks.visible = shown(u, 'sparks');

      // Corona on the tops, swelling with the signal.
      const cv = shown(u, 'corona') ? react(u, 'corona') : 0;
      for (let i = 0; i < anchors.length; i++) gK[i] = cv * (0.35 + 0.65 * Math.max(0, Math.sin(t * (1.3 + hash(i) * 2) + i * 2.1))) * 0.6;
      gGeo.getAttribute('aK').needsUpdate = true;
      gUni.uColor.value.copy(cC);
      glow.visible = cv > 0.001;

      const fog = scene.fog as THREE.FogExp2;
      fog.color.copy(cH);
      fog.density = shown(u, 'haze') ? (0.002 + react(u, 'haze') * 0.03) * (60 / span) : 0;
      // The sky lights up with the flash.
      (scene.background as THREE.Color).copy(cH).lerp(cK.copy(cS).multiplyScalar(0.25), Math.min(1, flash * 0.8));
      bloom.strength = 0.25 + react(u, 'bloom') * 0.6 + flash * 0.4;

      // The camera.
      const route = option(u, 'route', ROUTES.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(25, (u.iCamFov.value as number) || 55));
      if (route === 1) {
        // Patrol: low, weaving between the structures.
        const a = t * 0.05 + orbit;
        const r = span * 0.22 * dist * (1 + 0.35 * Math.sin(t * 0.13));
        camera.position.set(Math.sin(a) * r, size.y * (0.18 + hgt * 0.3), Math.cos(a) * r * 0.8);
        look.set(Math.sin(a + 0.6) * r * 0.6, size.y * 0.35, Math.cos(a + 0.6) * r * 0.5);
      } else if (route === 2) {
        // Tower: high above, looking down on the yard.
        const a = t * 0.03 + orbit;
        camera.position.set(Math.sin(a) * span * 0.25, size.y * 2.5 + span * 0.45 * dist, Math.cos(a) * span * 0.25);
        look.set(0, 0, 0);
      } else {
        const a = t * 0.04 + orbit;
        camera.position.set(Math.sin(a) * span * 0.36 * dist, size.y * 0.7 + span * 0.07 * (1 + hgt), Math.cos(a) * span * 0.36 * dist);
        look.set(0, size.y * 0.25, 0);
      }
      camera.lookAt(look);
      camera.updateProjectionMatrix();
      const px = bufH / (2 * Math.tan((camera.fov * Math.PI) / 360));
      sUni.uPx.value = px;
      gUni.uPx.value = px * span * 0.012;
    },
    render(r, rt) {
      r.setRenderTarget(rt);
      r.setClearColor(scene.background as THREE.Color, 1);
      r.clear(true, true, false);
      r.render(scene, camera);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      bloom.setSize(W, H);
      bufH = H;
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  (runtime as any).info = { box, anchors: anchors.length, pairs: pairs.length };
  return runtime;
}

const imageShader = `${imageHead}
void main(){
  vec2 d = vUv - 0.5;
  vec3 c = texture2D(iChannel0, vUv).rgb;
  c = pow(aces(c * 1.1), vec3(1.0 / 2.2));
  c *= 1.0 - 0.5 * smoothstep(0.35, 0.95, length(d * vec2(1.0, 0.85)) * 1.25);
  c += (grain(vUv * iResolution.xy) - 0.5) * 0.04;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const substation: ShaderDef = {
  id: 'substation',
  name: 'Substation',
  description:
    'A scene shader: a photoscanned power grid facility at night, current arcing between its towers, lightning on the hits, sparks and corona. ' +
    'Model: "Power Grid Facility" by Air Digital Photogrammetry (sketchfab.com/AirDigitalca), CC-BY-4.0.',
  bufferShader: sceneBuffer('Substation', 'scene-substation.ts'),
  imageShader,
  scene: { url: 'scenes/power-grid.glb', setup: setupSubstation },
  palettes: [
    { name: 'High voltage', colors: { arcs: '#9fd0ff', strike: '#e8f0ff', sparks: '#ffb347', corona: '#7a5cff', daylight: '#6f86b0', haze: '#05070c' } },
    { name: 'Plasma', colors: { arcs: '#ff4dff', strike: '#ffd0ff', sparks: '#ff7ad9', corona: '#00e5ff', daylight: '#4a3a6a', haze: '#08030c' } },
    { name: 'Meltdown', colors: { arcs: '#b6ff1a', strike: '#f0ffc0', sparks: '#ffe14a', corona: '#3dff8a', daylight: '#3a5a2a', haze: '#030802' } },
    { name: 'Red alert', colors: { arcs: '#ff3a2a', strike: '#ffe0d0', sparks: '#ff9a40', corona: '#ff1a4a', daylight: '#6a2a20', haze: '#0c0302' } },
    { name: 'Blackout', colors: { arcs: '#ffffff', strike: '#ffffff', sparks: '#ffd9a0', corona: '#9fb4ff', daylight: '#101418', haze: '#010102' } },
  ],
  elements: [
    { id: 'route', name: 'Route', description: 'Orbit round the yard, patrol low between the structures, or look down from a tower.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / ROUTES.length, canHide: false, defaultVisible: true, options: ROUTES },
    { id: 'arcs', name: 'Arcs', description: 'Current arcing between the tops of the structures, crackling. On while the hats play (High over 0.62); more arcs, and wilder, the louder it is. Raise the level to keep them on.', defaultBand: 'high', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#9fd0ff' },
    { id: 'strike', name: 'Lightning', description: 'Lightning onto one of the towers on the hard hits (the signal past 0.75), and the sky flashing; not more than one in 3.3 seconds. Put it on the Kick.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#e8f0ff' },
    { id: 'sparks', name: 'Sparks', description: 'Sparks showering from where the arcs land, and in a burst where lightning strikes.', defaultBand: 'mid', defaultAmount: 0.6, defaultLevel: 0.4, canHide: true, defaultVisible: true, defaultColor: '#ffb347' },
    { id: 'corona', name: 'Corona', description: 'A glow on the tops of the structures, swelling with the signal.', defaultBand: 'mid', defaultAmount: 0.8, defaultLevel: 0.2, canHide: true, defaultVisible: true, defaultColor: '#7a5cff' },
    { id: 'daylight', name: 'Daylight', description: 'The light the scan was taken in, as a dimmer and a tint: moonlight by default. Pull it down for a blackout and let the arcs light the yard.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.35, canHide: false, defaultVisible: true, defaultColor: '#6f86b0' },
    { id: 'haze', name: 'Haze', description: 'Fog colour and density. Hide for clear air.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.3, canHide: true, defaultVisible: true, defaultColor: '#05070c' },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills; it flares with the lightning.', defaultBand: 'sig1', defaultAmount: 0.3, defaultLevel: 0.45, canHide: false, defaultVisible: true },
  ],
};
