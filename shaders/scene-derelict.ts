/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Model: "Factory - 20mm" by mark_mgs
 * https://sketchfab.com/3d-models/factory-20mm-a4dce08a4aa647ccae2dcd77752de201
 * licensed CC-BY-4.0. Prepared by tools/prep-factory.mjs.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { hash, imageHead, linColour, makeGate, makeMotes, option, react, sceneBuffer, shown } from './scene-kit';

/*
 * "Derelict" — a scene shader: an abandoned factory, as a laser scan.
 *
 * The model is a point cloud, 1.3 million points of a real factory hall,
 * 65 m long. Points suit a ruin: the building is there and not there. Dark
 * and cold until something lights it — a torch from the camera, which shows
 * the scan's own colours, fluorescent tubes that stutter under the roof, and
 * the LiDAR sweep that races down the hall on the kick, as if the place were
 * being scanned again. On big hits the points blow apart and settle back;
 * the decay makes them drop out, as if the building were crumbling.
 *
 * Elements:
 *   route   -> Walk (the length of the hall at eye height, and back),
 *              Drone (above the floor, under the roof) or Ghost (round the
 *              whole building from outside)
 *   torch   -> the camera's torch: colour and reach
 *   scan    -> the LiDAR sweep down the hall, a new one on the kick
 *   lamps   -> fluorescent tubes flickering under the roof
 *   memory  -> what the dark leaves of the building: colour and how much
 *   shatter -> points blown apart on the hits, settling back
 *   decay   -> points dropping out, the place crumbling
 *   dust    -> dust in the air
 *   points  -> point size
 *   haze    -> fog colour and density
 *   bloom   -> how far the light spills
 */

const ROUTES = ['Walk', 'Drone', 'Ghost'];
const LAMPS = 10;

const pointVertex = /* glsl */ `
attribute vec4 color;
uniform float uTime;
uniform float uPx;
uniform float uSize;
uniform vec3 uTorchPos;
uniform vec3 uTorchDir;
uniform float uTorch;
uniform vec3 uTorchCol;
uniform float uScanR;
uniform vec3 uScanO;
uniform float uScan;
uniform vec3 uScanCol;
uniform vec3 uLampPos[${LAMPS}];
uniform float uLampOn[${LAMPS}];
uniform vec3 uLampCol;
uniform float uLamps;
uniform vec3 uMemCol;
uniform float uMem;
uniform float uShatter;
uniform float uShatterT;
uniform float uDecay;
uniform vec3 uFogCol;
uniform float uFog;
varying vec3 vC;
// An integer hash: sin() of an index in the millions is past float precision
// and comes back as noise or NaN, which collapsed the whole cloud.
float hu(uint x){
  x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u;
  return float(x) * (1.0 / 4294967295.0);
}
void main(){
  vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
  vec3 n = normalize(mat3(modelMatrix) * normal);
  uint id = uint(gl_VertexID);
  float r1 = hu(id);
  float r2 = hu(id + 0x9e3779b9u);
  float r3 = hu(id * 3u + 0x7f4a7c15u);

  // Shatter: blown out along the normal and a little sideways, then
  // settling back as the hit dies away.
  vec3 kick = n + (vec3(r1, r2, r3) - 0.5) * 1.6;
  wp += kick * uShatter * (0.15 + 0.85 * r1) * 0.9;
  wp.y += uShatter * uShatter * (r2 - 0.3) * 0.6;

  // The scan's own colour, in linear light.
  vec3 albedo = pow(color.rgb, vec3(2.2));
  float grey = dot(albedo, vec3(0.3, 0.55, 0.15));

  // Torch: a cone from the camera, falling off with distance.
  vec3 tp = wp - uTorchPos;
  float td = length(tp);
  float cone = smoothstep(0.86, 0.985, dot(tp / max(td, 1e-3), uTorchDir));
  float lit = cone * uTorch * 3.2 / (1.0 + td * td * 0.12) * (0.35 + 0.65 * max(dot(n, -tp / max(td, 1e-3)), 0.0) + 0.3);
  vec3 c = albedo * uTorchCol * lit;

  // The memory of the place: its shape, cold and faint.
  c += uMemCol * (0.35 + grey * 2.5) * uMem;

  // Fluorescent tubes.
  for (int i = 0; i < ${LAMPS}; i++) {
    vec3 d = uLampPos[i] - wp;
    float l2 = dot(d, d);
    c += albedo * uLampCol * uLampOn[i] * uLamps * 3.5 / (1.0 + l2 * 0.35) * (0.4 + 0.6 * max(dot(n, d * inversesqrt(l2)), 0.0));
  }

  // The LiDAR pulse: a shell of light racing out from the scanner, a bright
  // edge and a fading wake inside it.
  float dz = length(wp - uScanO) - uScanR;
  float edge = exp(-dz * dz * 1.2);
  float wake = dz < 0.0 ? exp(dz * 0.18) * 0.4 : 0.0;
  c += uScanCol * (edge * 3.0 + wake) * uScan;

  // Fog, toward its colour.
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  float f = 1.0 - exp(-(-mv.z) * uFog);
  c = mix(c, uFogCol, f);

  // Decay: points dropping out, more of them the more it is up.
  float gone = step(1.0 - uDecay * 0.8, hu(id * 7u + uint(floor(uTime * (3.0 + r2 * 5.0)))));
  vC = c;
  float size = uSize * (1.0 + edge * uScan * 1.5) * (1.0 + uShatter * 0.5);
  gl_PointSize = gone > 0.5 ? 0.0 : clamp(size * uPx / max(-mv.z, 0.05), 1.0, 7.0);
  gl_Position = projectionMatrix * mv;
}`;

const pointFragment = /* glsl */ `
varying vec3 vC;
void main(){
  vec2 q = gl_PointCoord - 0.5;
  if (dot(q, q) > 0.25) discard;
  gl_FragColor = vec4(vC, 1.0);
}`;

function setupDerelict(root: THREE.Object3D): SceneRuntime {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0, 0, 0);
  scene.add(root);
  root.updateMatrixWorld(true);

  let cloud: THREE.Points | null = null;
  root.traverse((o: any) => { if (o.isPoints && !cloud) cloud = o; });
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const mid = box.getCenter(new THREE.Vector3());
  // The hall runs along its longest side.
  const alongX = size.x > size.z;

  const lampCol = new THREE.Color();
  const uniforms: Record<string, { value: any }> = {
    uTime: { value: 0 }, uPx: { value: 500 }, uSize: { value: 0.05 },
    uTorchPos: { value: new THREE.Vector3() }, uTorchDir: { value: new THREE.Vector3(0, 0, -1) },
    uTorch: { value: 1 }, uTorchCol: { value: new THREE.Color(1, 1, 1) },
    uScanR: { value: 0 }, uScanO: { value: new THREE.Vector3() }, uScan: { value: 0 }, uScanCol: { value: new THREE.Color() },
    uLampPos: { value: Array.from({ length: LAMPS }, () => new THREE.Vector3()) },
    uLampOn: { value: new Array(LAMPS).fill(0) }, uLampCol: { value: lampCol }, uLamps: { value: 1 },
    uMemCol: { value: new THREE.Color() }, uMem: { value: 0.3 },
    uShatter: { value: 0 }, uShatterT: { value: 0 }, uDecay: { value: 0 },
    uFogCol: { value: new THREE.Color() }, uFog: { value: 0.02 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: pointVertex, fragmentShader: pointFragment,
  });
  if (cloud) {
    (cloud as THREE.Points).material = mat;
    (cloud as THREE.Points).frustumCulled = false;
  }

  // Tubes hang under the roof, down the middle of the hall.
  const lampPos = uniforms.uLampPos.value as THREE.Vector3[];
  const len = alongX ? size.x : size.z;
  for (let i = 0; i < LAMPS; i++) {
    const s = (i + 0.5) / LAMPS - 0.5;
    const side = (hash(i * 3.3) - 0.5) * (alongX ? size.z : size.x) * 0.5;
    lampPos[i].set(alongX ? mid.x + s * len : mid.x + side, box.max.y - size.y * 0.12, alongX ? mid.z + side : mid.z + s * len);
  }
  const lampSeed = Array.from({ length: LAMPS }, (_, i) => hash(i * 7.1));

  const dust = makeMotes(box.clone().expandByScalar(-0.5), 2500);
  scene.add(dust.points);

  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 300);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.45, 0.5);
  const cT = new THREE.Color(), cS = new THREE.Color(), cL = new THREE.Color(), cM = new THREE.Color(), cH = new THREE.Color();
  const look = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  // Hits play out in real time: the scene's clock slows when the music is quiet.
  let lastWall = -1;
  let scanStart = -10;
  let lastBeat = -1;
  let pulse = 0;
  let shatter = 0;
  // A sweep or a shatter is a hit on its signal: each time it comes up.
  const scanGate = makeGate(0.5, 0.05), shatterGate = makeGate(0.75, 0.05);
  let scanRises = 0, shatterRises = 0, shatterAt = -10;
  let bufH = 512;

  // A point along the hall's length, s from 0 to 1, at a height and an offset across.
  const hall = (s: number, y: number, across: number, out: THREE.Vector3) => {
    const a = (s - 0.5) * len;
    return alongX ? out.set(mid.x + a, y, mid.z + across) : out.set(mid.x + across, y, mid.z + a);
  };

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const beatF = u.iBeat.value as number;
      const now = performance.now() / 1000;
      const wdt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      // A flash on each beat of the tempo, whatever the camera is doing.
      const bi = Math.floor(beatF);
      if (bi !== lastBeat) { lastBeat = bi; pulse = 1; }
      pulse *= Math.exp(-wdt * 6);
      const beat = pulse;
      uniforms.uTime.value = t;
      linColour(u.torch_color.value, cT);
      linColour(u.scan_color.value, cS);
      linColour(u.lamps_color.value, cL);
      linColour(u.memory_color.value, cM);
      linColour(u.haze_color.value, cH);

      (uniforms.uTorchCol.value as THREE.Color).copy(cT);
      uniforms.uTorch.value = shown(u, 'torch') ? react(u, 'torch') : 0;
      (uniforms.uMemCol.value as THREE.Color).copy(cM);
      uniforms.uMem.value = react(u, 'memory') * 0.35;

      // The pulse: a new one each time the scan signal hits, but not more
      // than one a bar (2.2 s), out to the far end of the hall in three
      // seconds. On "Jago Kandang" the Kick passes a half on most beats.
      const sv = shown(u, 'scan') ? react(u, 'scan') : 0;
      scanGate.update(sv);
      if (scanGate.rises !== scanRises) {
        scanRises = scanGate.rises;
        if (now - scanStart > 2.2) scanStart = now;
      }
      const run = (now - scanStart) / 3.0;
      uniforms.uScanR.value = run * len * 0.9;
      uniforms.uScan.value = run < 1.1 ? Math.min(1.5, 0.4 + sv) * (1 - Math.max(0, run - 0.8) / 0.3) : 0;
      (uniforms.uScanCol.value as THREE.Color).copy(cS);

      // Tubes: each stutters on its own, more and longer on the hits.
      const lv = shown(u, 'lamps') ? react(u, 'lamps') : 0;
      const on = uniforms.uLampOn.value as number[];
      for (let i = 0; i < LAMPS; i++) {
        const k = Math.floor(now * (6 + lampSeed[i] * 10));
        const flick = hash(k * 1.7 + i * 13.3) > 0.55 - lv * 0.4 ? 1 : 0.08;
        on[i] = flick * (0.5 + 0.5 * Math.sin(t * 0.3 + i)) + beat * lampSeed[i];
      }
      lampCol.copy(cL);
      uniforms.uLamps.value = lv;

      // Shatter: a hit blows the points apart; they settle over a second.
      const shv = shown(u, 'shatter') ? react(u, 'shatter') : 0;
      shatterGate.update(shv);
      shatter *= Math.exp(-wdt * 2.5);
      if (shatterGate.rises !== shatterRises) {
        shatterRises = shatterGate.rises;
        // Not more than one in 4 s, or the building never stands.
        if (now - shatterAt > 4) {
          shatterAt = now;
          shatter = Math.max(shatter, 0.5 + Math.min(1, shv - 0.75));
        }
      }
      uniforms.uShatter.value = Math.min(1.5, shatter);
      uniforms.uDecay.value = shown(u, 'decay') ? Math.min(1, react(u, 'decay')) : 0;
      uniforms.uSize.value = 0.01 + react(u, 'points') * 0.035;

      dust.points.visible = shown(u, 'dust');
      dust.uniforms.uTime.value = t;
      dust.uniforms.uRise.value = 0.02;
      dust.uniforms.uSize.value = 14;
      dust.uniforms.uColor.value.copy(cT).multiplyScalar(react(u, 'dust') * 0.25 * uniforms.uTorch.value + 0.02)
        .add(cS.clone().multiplyScalar(uniforms.uScan.value * 0.05));

      (uniforms.uFogCol.value as THREE.Color).copy(cH);
      uniforms.uFog.value = shown(u, 'haze') ? 0.002 + react(u, 'haze') * 0.03 : 0;
      (scene.background as THREE.Color).copy(cH).multiplyScalar(shown(u, 'haze') ? 1 : 0);
      bloom.strength = 0.15 + react(u, 'bloom') * 0.6 + beat * 0.2;

      // The camera.
      const route = option(u, 'route', ROUTES.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(110, Math.max(30, (u.iCamFov.value as number) || 70));
      const across = alongX ? size.z : size.x;
      if (route === 2) {
        // Ghost: round the whole building, from outside.
        const ang = t * 0.06 + orbit;
        const R = Math.max(size.x, size.z) * 0.75 * dist;
        camera.position.set(mid.x + Math.sin(ang) * R, box.max.y + size.y * (1.2 + hgt), mid.z + Math.cos(ang) * R);
        look.copy(mid);
      } else {
        // Walk or fly the length of the hall and back.
        const speed = route === 1 ? 0.018 : 0.012;
        const ph = (t * speed + orbit * 0.05) % 2;
        const s = 0.08 + 0.84 * (ph < 1 ? ph : 2 - ph);
        const dir = ph < 1 ? 1 : -1;
        const y = route === 1 ? box.min.y + size.y * 0.62 : box.min.y + 1.7 + hgt;
        hall(s, y, Math.sin(t * 0.17) * across * 0.12, camera.position);
        hall(s + dir * 0.05, y - (route === 1 ? 1.2 : 0.1), Math.sin(t * 0.17 + 1.2) * across * 0.35, look);
        if (route === 0) camera.position.y += Math.sin(t * 5.2) * 0.03;
      }
      camera.lookAt(look);
      camera.updateProjectionMatrix();
      (uniforms.uTorchPos.value as THREE.Vector3).copy(camera.position);
      // The scanner: the camera inside; the middle of the building from outside.
      if (run > 1.1 || now - scanStart < 0.05) (uniforms.uScanO.value as THREE.Vector3).copy(route === 2 ? mid : camera.position);
      camera.getWorldDirection(fwd);
      (uniforms.uTorchDir.value as THREE.Vector3).copy(fwd);
      uniforms.uPx.value = bufH / (2 * Math.tan((camera.fov * Math.PI) / 360));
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
  (runtime as any).info = { box, alongX };
  return runtime;
}

const imageShader = `${imageHead}
void main(){
  vec2 d = vUv - 0.5;
  vec3 c = texture2D(iChannel0, vUv).rgb;
  c = pow(aces(c * 1.15), vec3(1.0 / 2.2));
  // Grimy: crushed blacks, a heavy vignette, film grain.
  c = smoothstep(0.015, 1.0, c);
  c *= 1.0 - 0.6 * smoothstep(0.3, 0.95, length(d * vec2(1.0, 0.8)) * 1.3);
  c += (grain(vUv * iResolution.xy) - 0.5) * 0.05;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const derelict: ShaderDef = {
  id: 'derelict',
  name: 'Derelict',
  description:
    'A scene shader: an abandoned factory as a laser scan, 1.3 million points, lit by a torch, stuttering tubes and a LiDAR sweep on the kick. ' +
    'Model: "Factory - 20mm" by mark_mgs (sketchfab.com/mark_mgs), CC-BY-4.0.',
  bufferShader: sceneBuffer('Derelict', 'scene-derelict.ts'),
  imageShader,
  scene: { url: 'scenes/factory.glb', setup: setupDerelict },
  palettes: [
    { name: 'Night shift', colors: { torch: '#fff1d6', scan: '#3dffb0', lamps: '#d8f0ff', memory: '#2a4a7a', haze: '#020305' } },
    { name: 'Sodium', colors: { torch: '#ffd9a0', scan: '#ff7a1a', lamps: '#ffb347', memory: '#4a2a10', haze: '#070402' } },
    { name: 'Survey', colors: { torch: '#ffffff', scan: '#ff2a6a', lamps: '#9fd8ff', memory: '#3a1a4a', haze: '#030206' } },
    { name: 'Toxic', colors: { torch: '#e8ffc8', scan: '#b6ff1a', lamps: '#7dff4a', memory: '#14401a', haze: '#020502' } },
    { name: 'Blueprint', colors: { torch: '#cfe8ff', scan: '#22e6ff', lamps: '#ffffff', memory: '#1a5aff', haze: '#01030a' } },
  ],
  elements: [
    { id: 'route', name: 'Route', description: 'Walk the length of the hall at eye height and back, fly it under the roof, or circle the whole building from outside like a ghost.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / ROUTES.length, canHide: false, defaultVisible: true, options: ROUTES },
    { id: 'torch', name: 'Torch', description: 'The camera\'s torch: colour, and how far it reaches. Where it lands, the scan shows its own colours.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.8, canHide: true, defaultVisible: true, defaultColor: '#fff1d6' },
    { id: 'scan', name: 'LiDAR Scan', description: 'A sweep racing down the hall, lighting the points it passes. A new one starts when the signal hits (passes a half), not more than one a bar. Put it on the Kick.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#3dffb0' },
    { id: 'lamps', name: 'Tubes', description: 'Fluorescent tubes stuttering under the roof; the signal keeps them on longer, and they flash on the beat.', defaultBand: 'mid', defaultAmount: 0.8, defaultLevel: 0.25, canHide: true, defaultVisible: true, defaultColor: '#d8f0ff' },
    { id: 'memory', name: 'Memory', description: 'What the dark leaves of the building: its shape, cold and faint. Colour, and how much.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: false, defaultVisible: true, defaultColor: '#2a4a7a' },
    { id: 'shatter', name: 'Shatter', description: 'On the hard hits (the signal past 0.75) the points blow apart and settle back, not more than once in four seconds. On the Snare by default, so it comes with the drums and not in the breaks.', defaultBand: 'sig2', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'decay', name: 'Decay', description: 'Points dropping out, the building crumbling. More of the signal, more of them gone.', defaultBand: 'high', defaultAmount: 0.3, defaultLevel: 0.1, canHide: true, defaultVisible: true },
    { id: 'dust', name: 'Dust', description: 'Dust hanging in the air, caught in the torch.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'points', name: 'Points', description: 'Point size: small for a fine scan, big for a solid, chunky one.', defaultBand: 'none', defaultAmount: 0.2, defaultLevel: 0.4, canHide: false, defaultVisible: true },
    { id: 'haze', name: 'Haze', description: 'Fog colour and density. Hide for clear air.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.3, canHide: true, defaultVisible: true, defaultColor: '#020305' },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills; it swells on the kick.', defaultBand: 'sig1', defaultAmount: 0.3, defaultLevel: 0.4, canHide: false, defaultVisible: true },
  ],
};
