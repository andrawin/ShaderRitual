/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Models: "Lasers - VJ" by tamminen
 * https://sketchfab.com/3d-models/lasers-vj-c1067425a9004836b3f99d571f791255
 * licensed CC-BY-4.0; and "Rotten Brain" (tools/source/rotten-brain.glb).
 * Prepared by tools/prep-mandeg.mjs.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { beatPulse, hash, imageHead, linColour, option, react, sceneBuffer, shown } from './scene-kit';

/*
 * "Mandeg" — a scene shader after the Mandeg EP press kit (Random Brothers):
 * a brain in red and cyan, caught in a net of lasers, on black.
 *
 * It is the Mandala reworked around a real model. The Mandala's noisy orb
 * becomes the brain; its lasers stay — the triangular cage of light columns
 * stacked round the middle and the light orb orbiting through it — and its
 * frame-feedback trails stay too. Around them: the press kit's tangle of
 * red and teal beams, the VJ laser fans sweeping, and a swarm of orbs or
 * small brains. The image pass splits red from cyan like the anaglyph brain
 * on the cover, can tear rows apart (ERR.RGB; off by default) and dithers
 * to the press kit's speckle.
 *
 * Elements:
 *   view     -> Orbit (round the brain), Tumble (the Mandala's double spin),
 *               or Cover (from above, like the sleeve)
 *   brain    -> flesh colour and brightness; it flashes and swells on the beat
 *   synapse  -> the creases firing in waves; more signal, more fire
 *   rim      -> the cyan edge light (and the teal beams of the net)
 *   columns  -> the Mandala's light columns     } switched on by the signal
 *   net      -> the laser net, a new throw each time } and off in the quiet;
 *   fans     -> the VJ laser fans, sweeping        } the level keeps them on
 *   swarm    -> Orbs, Brains or Both circling the brain
 *   orbs     -> their colour; they light the brain as they pass
 *   split    -> the red/cyan split, wider on the hits
 *   tear     -> rows torn sideways (ERR.RGB); off by default
 *   trails   -> the Mandala's frame feedback, smearing the light
 *   stipple  -> the press kit's dithered speckle
 *   bloom    -> how far the light spills
 */

const VIEWS = ['Orbit', 'Tumble', 'Cover'];
const SWARM = ['Orbs', 'Brains', 'Both'];
const BRAIN_LEN = 3.0; // the brain's longest side, in scene units
const ORBS = 10;
const MINIS = 8;
const NET = 28;
const LEVELS = 11;

/* ------------------------------ The brain ------------------------------ */

const brainVertex = /* glsl */ `
attribute vec4 tangent;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vT;
varying float vTw;
varying vec3 vW;
varying vec3 vO;
void main(){
  vUv = uv;
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = m * instanceMatrix;
  #endif
  vec4 wp = m * vec4(position, 1.0);
  vW = wp.xyz;
  vO = position;
  mat3 nm = mat3(m);
  vN = normalize(nm * normal);
  vT = normalize(nm * tangent.xyz);
  vTw = tangent.w;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const brainFragment = /* glsl */ `
uniform sampler2D uMap;
uniform sampler2D uNormal;
uniform vec3 uFlesh;
uniform vec3 uSyn;
uniform vec3 uRim;
uniform float uFleshLv;
uniform float uSynLv;
uniform float uRimLv;
uniform float uPulse;
uniform float uTime;
uniform float uMini;
uniform vec3 uOrbPos[4];
uniform vec3 uOrbCol[4];
varying vec2 vUv;
varying vec3 vN;
varying vec3 vT;
varying float vTw;
varying vec3 vW;
varying vec3 vO;
void main(){
  vec3 base = texture2D(uMap, vUv).rgb;
  float lum = dot(base, vec3(0.299, 0.587, 0.114));
  vec3 tn = texture2D(uNormal, vUv).xyz * 2.0 - 1.0;
  vec3 N = normalize(vN);
  if (!gl_FrontFacing) N = -N;
  vec3 T = normalize(vT - N * dot(N, vT));
  vec3 B = cross(N, T) * vTw;
  vec3 n = normalize(T * tn.x + B * tn.y + N * tn.z);
  vec3 V = normalize(cameraPosition - vW);
  float ndv = clamp(dot(n, V), 0.0, 1.0);

  // Flesh: the texture's folds, tinted, under a soft light from above.
  float detail = smoothstep(0.03, 0.6, lum);
  vec3 L = normalize(vec3(0.25, 0.9, 0.45));
  float dif = clamp(dot(n, L) * 0.55 + 0.45, 0.0, 1.0);
  vec3 col = uFlesh * (0.1 + 0.85 * detail) * dif * uFleshLv;
  col += uFlesh * pow(clamp(dot(reflect(-V, n), L), 0.0, 1.0), 24.0) * 0.18 * uFleshLv;

  // The orbs light it as they pass.
  for (int i = 0; i < 4; i++) {
    vec3 d = uOrbPos[i] - vW;
    float l2 = dot(d, d);
    col += uOrbCol[i] * max(dot(n, d * inversesqrt(l2)), 0.0) * (0.35 + detail) / (0.4 + l2);
  }

  // Cyan edge, as on the sleeve.
  col += uRim * pow(1.0 - ndv, 2.6) * uRimLv * (1.0 + uMini * 0.4);

  // Synapses: the creases fire in waves travelling through the brain.
  float creases = smoothstep(0.32, 0.06, lum);
  vec3 o = vO * 2.2;
  float w = sin(dot(o, vec3(1.3, 0.7, 1.9)) * 2.5 - uTime * 3.1)
          + sin(length(o.xz) * 4.0 - uTime * 4.7 + o.y * 2.0)
          + sin(o.y * 5.0 + uTime * 2.3 + sin(o.x * 3.0));
  float fire = pow(clamp(w / 3.0 + 0.35, 0.0, 1.0), 5.0);
  col += uSyn * creases * fire * uSynLv * (4.0 + uMini * 1.5);
  col += uSyn * creases * uSynLv * 0.12;

  // The beat: a flash through the flesh.
  col += uFlesh * uPulse * (0.25 + detail) * 0.9;
  gl_FragColor = vec4(col, 1.0);
}`;

function brainMaterial(map: THREE.Texture | null, normal: THREE.Texture | null, mini: number) {
  return new THREE.ShaderMaterial({
    vertexShader: brainVertex,
    fragmentShader: brainFragment,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: map },
      uNormal: { value: normal },
      uFlesh: { value: new THREE.Color() },
      uSyn: { value: new THREE.Color() },
      uRim: { value: new THREE.Color() },
      uFleshLv: { value: 1 },
      uSynLv: { value: 1 },
      uRimLv: { value: 1 },
      uPulse: { value: 0 },
      uTime: { value: 0 },
      uMini: { value: mini },
      uOrbPos: { value: [0, 1, 2, 3].map(() => new THREE.Vector3(0, 99, 0)) },
      uOrbCol: { value: [0, 1, 2, 3].map(() => new THREE.Color(0, 0, 0)) },
    },
  });
}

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
function beamMaterial(sharp: number) {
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
function makeBeams(count: number, core = 0.011, halo = 0.03) {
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

/**
 * A laser's switch: on while the signal is over the threshold, held a moment
 * so it does not chatter, snapping on and fading off fast. `rises` counts the
 * times it came on, and `since` is how long ago it last did. It keeps wall
 * time, not the scene's clock, which slows when the music is quiet: a laser
 * should snap with the sound.
 */
function makeGate(threshold: number, hold = 0.12) {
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

/* -------------------------------- Orbs -------------------------------- */

const orbVertex = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
uniform float uPx;
varying vec3 vC;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPx / max(-mv.z, 0.1);
  gl_Position = projectionMatrix * mv;
  vC = aColor;
}`;
const orbFragment = /* glsl */ `
varying vec3 vC;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float core = smoothstep(0.22, 0.0, r);
  float glow = pow(max(1.0 - r, 0.0), 3.0);
  gl_FragColor = vec4(vC * (core * 3.0 + glow), 1.0);
}`;

/* ----------------------------- Feedback ------------------------------- */

const quadVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const trailFragment = /* glsl */ `
uniform sampler2D tCur;
uniform sampler2D tPrev;
uniform float uDecay;
varying vec2 vUv;
void main(){
  vec3 c = texture2D(tCur, vUv).rgb;
  // The old frame, a touch blurred, fades under the new one.
  vec2 px = 1.0 / vec2(textureSize(tPrev, 0));
  vec3 p = (texture2D(tPrev, vUv).rgb * 2.0
          + texture2D(tPrev, vUv + vec2(px.x, 0.0)).rgb + texture2D(tPrev, vUv - vec2(px.x, 0.0)).rgb
          + texture2D(tPrev, vUv + vec2(0.0, px.y)).rgb + texture2D(tPrev, vUv - vec2(0.0, px.y)).rgb) / 6.0;
  gl_FragColor = vec4(max(c, p * uDecay), 1.0);
}`;
const copyFragment = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
void main(){ gl_FragColor = texture2D(tSrc, vUv); }`;

/* ------------------------------- Setup -------------------------------- */

function setupMandeg(root: THREE.Object3D): SceneRuntime {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0, 0, 0);
  root.updateMatrixWorld(true);

  // The brain: its geometry baked to scene space, centred, BRAIN_LEN long.
  let brainSrc: THREE.Mesh | null = null;
  root.getObjectByName('Brain')?.traverse((o: any) => { if (o.isMesh && !brainSrc) brainSrc = o; });
  const lasersSrc = root.getObjectByName('Lasers') ?? null;
  const src = brainSrc as THREE.Mesh | null;
  const geo = src ? (src.geometry as THREE.BufferGeometry).clone() : new THREE.SphereGeometry(1, 64, 32);
  if (src) geo.applyMatrix4(src.matrixWorld);
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  const centre = bb.getCenter(new THREE.Vector3());
  geo.translate(-centre.x, -centre.y, -centre.z);
  geo.scale(BRAIN_LEN / Math.max(size.x, size.y, size.z), BRAIN_LEN / Math.max(size.x, size.y, size.z),
    BRAIN_LEN / Math.max(size.x, size.y, size.z));
  if (!geo.getAttribute('tangent')) {
    // A model without tangents: give the shader a constant one.
    const n = geo.getAttribute('position').count;
    geo.setAttribute('tangent', new THREE.BufferAttribute(new Float32Array(n * 4).fill(1), 4));
  }
  const srcMat = src?.material as THREE.MeshStandardMaterial | undefined;
  const brainMat = brainMaterial(srcMat?.map ?? null, srcMat?.normalMap ?? null, 0);
  const brain = new THREE.Mesh(geo, brainMat);
  scene.add(brain);

  // The small brains share its geometry.
  const miniMat = brainMaterial(srcMat?.map ?? null, srcMat?.normalMap ?? null, 1);
  const minis = new THREE.InstancedMesh(geo, miniMat, MINIS);
  minis.frustumCulled = false;
  minis.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(minis);

  // The VJ laser fans, played from the file's own animation.
  let mixer: THREE.AnimationMixer | null = null;
  const fanMats: THREE.ShaderMaterial[] = [];
  const fans = new THREE.Group();
  if (lasersSrc) {
    lasersSrc.removeFromParent();
    fans.add(lasersSrc);
    lasersSrc.traverse((o: any) => {
      if (!o.isMesh) return;
      const m = beamMaterial(0);
      fanMats.push(m);
      o.material = m;
      o.frustumCulled = false;
    });
    const clip = root.animations?.[0];
    if (clip) {
      mixer = new THREE.AnimationMixer(lasersSrc);
      mixer.clipAction(clip).play();
    }
    // Centre the rig on the brain and spread it wide, so the sheets of beams
    // sweep through and round it rather than sit to one side.
    fans.updateMatrixWorld(true);
    const fb = new THREE.Box3().setFromObject(lasersSrc);
    const fs = fb.getSize(new THREE.Vector3());
    lasersSrc.position.sub(fb.getCenter(new THREE.Vector3()));
    fans.scale.setScalar(11 / Math.max(fs.x, fs.y, fs.z, 1e-3));
  }
  scene.add(fans);

  // The Mandala's light columns, and the press kit's net.
  const columns = makeBeams(LEVELS * 3);
  const net = makeBeams(NET, 0.008, 0.025);
  scene.add(columns.group, net.group);

  // Orbs: the Mandala's light orb first, then the swarm.
  const orbPos = new Float32Array(ORBS * 3);
  const orbCol = new Float32Array(ORBS * 3);
  const orbSize = new Float32Array(ORBS);
  const orbGeo = new THREE.BufferGeometry();
  orbGeo.setAttribute('position', new THREE.BufferAttribute(orbPos, 3).setUsage(THREE.DynamicDrawUsage));
  orbGeo.setAttribute('aColor', new THREE.BufferAttribute(orbCol, 3).setUsage(THREE.DynamicDrawUsage));
  orbGeo.setAttribute('aSize', new THREE.BufferAttribute(orbSize, 1).setUsage(THREE.DynamicDrawUsage));
  const orbUniforms = { uPx: { value: 500 } };
  const orbs = new THREE.Points(orbGeo, new THREE.ShaderMaterial({
    uniforms: orbUniforms, vertexShader: orbVertex, fragmentShader: orbFragment,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  orbs.frustumCulled = false;
  scene.add(orbs);
  // Each satellite rides its own tilted ring.
  const rings = Array.from({ length: Math.max(ORBS, MINIS) + 1 }, (_, i) => ({
    r: 2.3 + hash(i * 3.1) * 1.4,
    speed: (0.25 + hash(i * 7.3) * 0.5) * (hash(i * 1.7) > 0.5 ? 1 : -1),
    phase: hash(i * 5.5) * Math.PI * 2,
    tilt: new THREE.Quaternion().setFromEuler(new THREE.Euler(
      (hash(i * 2.9) - 0.5) * 2.2, hash(i * 4.1) * Math.PI * 2, (hash(i * 6.7) - 0.5) * 2.2)),
  }));
  const ringPoint = (i: number, t: number, out: THREE.Vector3) => {
    const g = rings[i];
    const a = g.phase + t * g.speed;
    return out.set(Math.cos(a) * g.r, 0, Math.sin(a) * g.r).applyQuaternion(g.tilt);
  };

  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.05, 200);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.4, 0.7);

  // Feedback: the last frame, faded, under this one.
  const rtOpts = { type: THREE.HalfFloatType, depthBuffer: false };
  let prev = new THREE.WebGLRenderTarget(4, 4, rtOpts);
  let next = new THREE.WebGLRenderTarget(4, 4, rtOpts);
  const quad = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const trailMat = new THREE.ShaderMaterial({
    uniforms: { tCur: { value: null }, tPrev: { value: null }, uDecay: { value: 0.85 } },
    vertexShader: quadVertex, fragmentShader: trailFragment, depthTest: false, depthWrite: false,
  });
  const copyMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null } },
    vertexShader: quadVertex, fragmentShader: copyFragment, depthTest: false, depthWrite: false,
  });
  const trailScene = new THREE.Scene().add(new THREE.Mesh(quad, trailMat));
  const copyScene = new THREE.Scene().add(new THREE.Mesh(quad, copyMat));
  let trailsOn = false;
  let trailsFresh = true;

  const cB = new THREE.Color(), cS = new THREE.Color(), cR = new THREE.Color(), cC = new THREE.Color();
  const cN = new THREE.Color(), cF = new THREE.Color(), cO = new THREE.Color(), cT = new THREE.Color();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(), d = new THREE.Vector3();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3();
  const look = new THREE.Vector3();
  let lastT = 0;
  let lastWall = -1;
  let pulse = 0;
  // The lasers come on with the music and go off in the quiet.
  // Thresholds and holds mapped on "Jago Kandang" (8110118), played through
  // the app's own signals: the columns flash with the Kick, dark in the
  // breakdown; the net comes with the hats (High); the fans hold through the
  // full sections (Mid) and stay off in the thin ones.
  const colGate = makeGate(0.7, 0.1), netGate = makeGate(0.66, 0.5), fanGate = makeGate(0.65, 2.0);
  let lastBeat = -1;

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const dt = Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      const beatF = u.iBeat.value as number;
      const beat = beatPulse(u);
      const bi = Math.floor(beatF);
      if (bi !== lastBeat) { lastBeat = bi; pulse = 1; }
      pulse *= Math.exp(-dt * 7);

      linColour(u.brain_color.value, cB);
      linColour(u.synapse_color.value, cS);
      linColour(u.rim_color.value, cR);
      linColour(u.columns_color.value, cC);
      linColour(u.net_color.value, cN);
      linColour(u.fans_color.value, cF);
      linColour(u.orbs_color.value, cO);

      // The brain: flesh, edge, synapses; a flash and a swell on the beat.
      const bv = react(u, 'brain');
      const synV = shown(u, 'synapse') ? react(u, 'synapse') : 0;
      const rimV = react(u, 'rim');
      for (const [mat, mini] of [[brainMat, 0], [miniMat, 1]] as const) {
        const un = mat.uniforms;
        un.uFlesh.value.copy(cB);
        un.uSyn.value.copy(cS);
        un.uRim.value.copy(cR);
        un.uFleshLv.value = 0.4 + bv * 0.9;
        un.uSynLv.value = synV;
        un.uRimLv.value = rimV * 1.2;
        un.uPulse.value = pulse * Math.min(1, bv) * (mini ? 0.6 : 1);
        un.uTime.value = t;
      }
      brain.scale.setScalar(1 + pulse * 0.035 * Math.min(1.5, bv) + Math.sin(t * 0.9) * 0.01);
      brain.rotation.y = Math.sin(t * 0.21) * 0.25;
      brain.rotation.x = Math.sin(t * 0.17) * 0.08;

      // The swarm: orbs, small brains, or both, on their rings.
      const swarm = option(u, 'swarm', SWARM.length);
      const ov = shown(u, 'orbs') ? react(u, 'orbs') : 0;
      const showOrbs = swarm !== 1;
      const showMinis = swarm !== 0 && shown(u, 'orbs');
      const spin = t * (0.6 + ov * 0.6);
      // The Mandala's orb: a tumbling circle through the cage.
      const t2 = t * 0.9;
      p.set(Math.cos(t2), Math.sin(t2), Math.sin(t2)).multiplyScalar(2.15);
      for (let i = 0; i < ORBS; i++) {
        if (i > 0) ringPoint(i, spin, p);
        p.toArray(orbPos, i * 3);
        const on = i === 0 ? 1 : showOrbs ? 1 : 0;
        const k = (i === 0 ? 1.4 : 1.3) * ov * on * (0.7 + 0.3 * Math.sin(t * 3 + i));
        cT.copy(i === 0 ? cR : cO).multiplyScalar(k).toArray(orbCol, i * 3);
        orbSize[i] = (i === 0 ? 0.55 : 0.42) * (1 + pulse * 0.4);
        if (i < 4) {
          brainMat.uniforms.uOrbPos.value[i].copy(p);
          brainMat.uniforms.uOrbCol.value[i].copy(cT).multiplyScalar(on ? 1.6 : 0);
        }
      }
      orbs.visible = ov > 0.001;
      for (const n of ['position', 'aColor', 'aSize']) orbGeo.getAttribute(n).needsUpdate = true;
      minis.visible = showMinis;
      if (showMinis) {
        for (let i = 0; i < MINIS; i++) {
          ringPoint(i + 1, spin * 0.8 + 1.3, p);
          q.setFromEuler(new THREE.Euler(t * 0.7 + i, t * 0.9 + i * 2.1, 0));
          sv.setScalar(0.16 + hash(i * 9.1) * 0.08);
          minis.setMatrixAt(i, m4.compose(p, q, sv));
        }
        minis.instanceMatrix.needsUpdate = true;
        // Small brains glow in the orbs' colour.
        miniMat.uniforms.uFlesh.value.copy(cB).lerp(cO, 0.5);
        miniMat.uniforms.uFleshLv.value = 0.4 + bv * 0.6 + ov * 0.5;
      }

      // The Mandala's light columns: a triangle of beams, stacked level on
      // level, rising and falling with the signal; flaring on the beat.
      const cv = shown(u, 'columns') ? react(u, 'columns') : 0;
      const cOn = colGate.update(cv);
      const height = 0.4 + Math.min(1.6, cv) * 2.6;
      const turn = t * 0.12;
      for (let l = 0; l < LEVELS; l++) {
        const y = (l - (LEVELS - 1) / 2) * 0.5;
        const on = Math.max(0, Math.min(1, (height - Math.abs(y)) * 2));
        const k = cOn * (0.6 + Math.min(1.2, cv) * 0.6) * on * (1.0 + pulse * 2.0) * (0.75 + 0.25 * Math.sin(t * 7 + l * 1.3));
        for (let s = 0; s < 3; s++) {
          const ang = turn + (s * Math.PI * 2) / 3;
          const R = 2.25;
          const cx = Math.cos(ang) * R, cz = Math.sin(ang) * R;
          const tx = -Math.sin(ang), tz = Math.cos(ang);
          a.set(cx - tx * 14, y, cz - tz * 14);
          b.set(cx + tx * 14, y, cz + tz * 14);
          columns.set(l * 3 + s, a, b, cC, k);
        }
      }
      columns.done();
      columns.group.visible = cOn > 0.002;

      // The net: long beams thrown through and round the brain, a new throw
      // each time it comes on; alternating red and teal, flickering.
      const nv = shown(u, 'net') ? react(u, 'net') : 0;
      const nOn = netGate.update(nv);
      const fresh = Math.exp(-netGate.since() * 4);
      for (let i = 0; i < NET; i++) {
        const s = netGate.rises * 131 + i * 17.3;
        p.set(hash(s + 1) - 0.5, (hash(s + 2) - 0.5) * 0.8, hash(s + 3) - 0.5).multiplyScalar(3.4);
        d.set(hash(s + 4) - 0.5, (hash(s + 5) - 0.5) * 0.7, hash(s + 6) - 0.5).normalize();
        // A slow drift, so a held throw still moves.
        d.applyAxisAngle(sv.set(0, 1, 0), Math.sin(t * 0.3 + i) * 0.15);
        a.copy(p).addScaledVector(d, -16);
        b.copy(p).addScaledVector(d, 16);
        const flick = 0.55 + 0.45 * Math.sin(t * (5 + hash(s + 7) * 9) + i);
        const k = nOn * (0.5 + Math.min(1.2, nv) * 0.5) * flick * (0.7 + fresh * 1.2);
        net.set(i, a, b, i % 3 === 2 ? cR : cN, k);
      }
      net.done();
      net.group.visible = nOn > 0.002;

      // The fans: colour, and a sweep the signal drives.
      const fv = shown(u, 'fans') ? react(u, 'fans') : 0;
      const fOn = fanGate.update(fv);
      for (const m of fanMats) m.uniforms.uColor.value.copy(cF).multiplyScalar(fOn * (0.3 + Math.min(1.2, fv) * 0.25) * (1 + pulse * 0.6));
      fans.visible = fOn > 0.002;
      mixer?.update(dt * (0.4 + Math.min(2, fv) * 0.8));

      trailsOn = shown(u, 'trails') && react(u, 'trails') > 0.01;
      // How much of the last frame survives, per 1/60 s; raised to the real
      // frame time, so the smear lasts as long at 30 fps as at 120.
      const keep60 = Math.min(0.88, 0.68 + react(u, 'trails') * 0.18);
      const wall = performance.now() / 1000;
      const fdt = lastWall < 0 ? 1 / 60 : Math.min(0.1, wall - lastWall);
      lastWall = wall;
      trailMat.uniforms.uDecay.value = Math.pow(keep60, fdt * 60);
      bloom.strength = 0.1 + react(u, 'bloom') * 0.5 + beat * 0.2;

      // The camera.
      const view = option(u, 'view', VIEWS.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(25, (u.iCamFov.value as number) || 50));
      camera.up.set(0, 1, 0);
      look.set(0, 0, 0);
      if (view === 1) {
        // The Mandala's double spin: round the brain, and over it.
        p.set(0, hgt * 2, -6 * dist);
        p.applyAxisAngle(sv.set(0, 1, 0), t * 0.5 + orbit);
        p.applyAxisAngle(sv.set(0, 0, 1), t * 0.25);
        camera.up.set(0, 1, 0).applyAxisAngle(sv.set(0, 0, 1), t * 0.25);
        camera.position.copy(p);
      } else if (view === 2) {
        // The sleeve: from above and in front, swaying.
        const sway = Math.sin(t * 0.3) * 0.25 + orbit * 0.3;
        camera.position.set(Math.sin(sway) * 1.4, 4.8 * dist + hgt * 2, Math.cos(sway) * 2.2 * dist);
      } else {
        const ang = t * 0.15 + orbit;
        camera.position.set(Math.sin(ang) * 5.4 * dist, 0.6 + hgt * 3, Math.cos(ang) * 5.4 * dist);
      }
      camera.lookAt(look);
      camera.updateProjectionMatrix();
      orbUniforms.uPx.value = (prev.height || 512) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    },
    render(r, rt) {
      r.setRenderTarget(rt);
      r.setClearColor(0x000000, 1);
      r.clear(true, true, false);
      r.render(scene, camera);
      if (trailsOn) {
        if (trailsFresh) {
          r.setRenderTarget(prev);
          r.clear(true, false, false);
          trailsFresh = false;
        }
        trailMat.uniforms.tCur.value = rt.texture;
        trailMat.uniforms.tPrev.value = prev.texture;
        r.setRenderTarget(next);
        r.render(trailScene, quadCam);
        copyMat.uniforms.tSrc.value = next.texture;
        r.setRenderTarget(rt);
        r.render(copyScene, quadCam);
        const s = prev; prev = next; next = s;
      } else {
        trailsFresh = true;
      }
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      bloom.setSize(W, H);
      prev.setSize(W, H);
      next.setSize(W, H);
      trailsFresh = true;
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  (runtime as any).gates = { columns: colGate, net: netGate, fans: fanGate };
  return runtime;
}

const imageShader = `${imageHead}
uniform float split_react;
uniform float split_visible;
uniform float tear_react;
uniform float tear_visible;
uniform float stipple_react;
uniform float stipple_visible;
float h21(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5453); }
void main(){
  vec2 uv = vUv;
  float sp = split_visible * split_react;
  // ERR.RGB: on big hits, rows of the frame tear sideways.
  float tick = floor(iTime * 12.0);
  float band = floor(uv.y * 42.0);
  float hard = tear_visible * clamp(tear_react, 0.0, 1.0);
  float tear = step(1.0 - hard * 0.35, h21(vec2(band, tick)));
  uv.x += tear * (h21(vec2(band, tick + 7.0)) - 0.5) * 0.08;
  // Red one way, cyan the other, like the brain on the sleeve.
  vec2 off = vec2(0.0015 + 0.012 * sp, 0.0);
  vec3 c = vec3(texture2D(iChannel0, uv + off).r,
                texture2D(iChannel0, uv - off).g,
                texture2D(iChannel0, uv - off).b);
  c = pow(aces(c), vec3(1.0 / 2.2));
  // The press kit's speckle: the picture dithered to grit.
  float st = stipple_visible * clamp(stipple_react, 0.0, 1.0);
  float n = h21(floor(vUv * iResolution.xy / 1.5) + vec2(floor(iTime * 24.0) * 3.7, 0.0));
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(c, c * step(n, l * 1.5) * 1.4, st);
  vec2 d = vUv - 0.5;
  c *= 1.0 - 0.45 * smoothstep(0.35, 0.95, length(d * vec2(1.0, 0.85)) * 1.25);
  c += (grain(vUv * iResolution.xy) - 0.5) * 0.035;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const mandeg: ShaderDef = {
  id: 'mandeg',
  name: 'Mandeg',
  description:
    'A scene shader after the Mandeg EP press kit: a brain in red and cyan, its creases firing to the music, caught in the Mandala\'s ' +
    'light columns, a net of lasers and sweeping VJ fans, with orbs or small brains circling. ' +
    'Models: "Lasers - VJ" by tamminen (sketchfab.com/tamminen), CC-BY-4.0; "Rotten Brain".',
  bufferShader: sceneBuffer('Mandeg', 'scene-mandeg.ts'),
  imageShader,
  scene: { url: 'scenes/mandeg.glb', setup: setupMandeg },
  palettes: [
    { name: 'Mandeg', colors: { brain: '#ff5a46', synapse: '#ffe94a', rim: '#19e6d2', columns: '#39ff6a', net: '#ff1a2e', fans: '#1e64ff', orbs: '#ff2bd6' } },
    { name: 'Asam Lambung', colors: { brain: '#9cff1a', synapse: '#fff200', rim: '#00ffa0', columns: '#fff200', net: '#39ff14', fans: '#00ff9c', orbs: '#e0ff4a' } },
    { name: 'ERR.RGB', colors: { brain: '#ff2020', synapse: '#ffffff', rim: '#00a0ff', columns: '#00ff00', net: '#ff0000', fans: '#0040ff', orbs: '#ffffff' } },
    { name: 'Jogetlah', colors: { brain: '#ff2bd6', synapse: '#ffe94a', rim: '#ff8a00', columns: '#ffe94a', net: '#ff00a8', fans: '#ff5a00', orbs: '#ffe94a' } },
    { name: 'Credits', colors: { brain: '#00ff66', synapse: '#ff00b4', rim: '#fff04a', columns: '#ff00b4', net: '#00ff66', fans: '#fff04a', orbs: '#ff00b4' } },
  ],
  elements: [
    { id: 'view', name: 'View', description: 'Orbit round the brain, tumble round and over it like the Mandala, or look down on it like the sleeve.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / VIEWS.length, canHide: false, defaultVisible: true, options: VIEWS },
    { id: 'brain', name: 'Brain', description: 'Flesh colour and brightness. On the kick it flashes and swells.', defaultBand: 'sig1', defaultAmount: 0.6, defaultLevel: 0.45, canHide: false, defaultVisible: true, defaultColor: '#ff5a46' },
    { id: 'synapse', name: 'Synapses', description: 'The creases firing in waves through the brain. More signal, more fire.', defaultBand: 'mid', defaultAmount: 1.2, defaultLevel: 0.3, canHide: true, defaultVisible: true, defaultColor: '#ffe94a' },
    { id: 'rim', name: 'Edge', description: 'The cyan edge light, as on the sleeve; also the teal beams in the net and the Mandala orb.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.7, canHide: false, defaultVisible: true, defaultColor: '#19e6d2' },
    { id: 'columns', name: 'Light Columns', description: 'The Mandala\'s lasers: a triangle of beams stacked round the brain. They flash on the Kick (over 0.7), standing taller the harder it hits, and go dark when it stops. Raise the level to keep them on.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#39ff6a' },
    { id: 'net', name: 'Laser Net', description: 'Long beams thrown through and round the brain, red and teal. They come on with the hats (High over 0.66), in a new throw each time, and go when the hats drop out. Raise the level to keep them on.', defaultBand: 'high', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#ff1a2e' },
    { id: 'fans', name: 'Laser Fans', description: 'VJ laser fans sweeping round the rig. They come up for the full sections (Mid over 0.65, held two seconds) and stay off in the thin ones; the louder, the faster the sweep. Raise the level to keep them on.', defaultBand: 'mid', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#1e64ff' },
    { id: 'swarm', name: 'Swarm', description: 'What circles the brain: orbs, small brains, or both.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 5 / SWARM.length, canHide: false, defaultVisible: true, options: SWARM },
    { id: 'orbs', name: 'Orbs', description: 'Colour and glow of the swarm. The orbs light the brain as they pass. Hide to clear them away.', defaultBand: 'mid', defaultAmount: 0.8, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ff2bd6' },
    { id: 'split', name: 'RGB Split', description: 'Red one way, cyan the other, wider on the kick.', defaultBand: 'sig1', defaultAmount: 0.35, defaultLevel: 0.1, canHide: true, defaultVisible: true },
    { id: 'tear', name: 'Glitch Tear', description: 'Rows of the frame torn sideways, ERR.RGB style. Off by default: raise the level, or give it a band and an amount to tear on the hits.', defaultBand: 'low', defaultAmount: 0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'trails', name: 'Feedback Trails', description: 'The Mandala\'s frame feedback: light smearing as it moves. React lengthens the smear.', defaultBand: 'mid', defaultAmount: 0.4, defaultLevel: 0.3, canHide: true, defaultVisible: true },
    { id: 'stipple', name: 'Stipple', description: 'The press kit\'s speckle: the picture dithered to grit.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.1, canHide: true, defaultVisible: true },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills; it swells on the kick.', defaultBand: 'sig1', defaultAmount: 0.3, defaultLevel: 0.45, canHide: false, defaultVisible: true },
  ],
};
