/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The character is "RUSTHOWL // The Bonebound Renegade" by Atahan3D, the
 * land "Death Valley - Terrain" by artfromheath and "HELL ARENA" by 3DMAN,
 * all CC-BY-4.0; props and ground from Poly Haven (CC0). Rigged, animated
 * and built by tools/build-hell.py, packed by tools/prep-hell.mjs.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { hash, imageHead, linColour, makeGate, option, react, sceneBuffer, shown } from './scene-kit';
import { byName, glowTexture, materialOf, takePart } from './soviet-kit';
import { Cinema, type CinemaLight } from './soviet-cinema';

/*
 * "Bonebound" — a scene shader: a skeleton in a spiked leather jacket walks
 * through hell, and keeps walking.
 *
 * He stays put and the land comes to him, as in Trassa: through an iron gate,
 * past a lava pit ringed with horns, over rock bridges with lava running
 * under them, beneath the ribs of some enormous dead thing, between cliffs,
 * dead trees and weapons left standing in the ground, by fire cages on iron
 * posts. The ground is cracked red earth with lava in the cracks; mountains
 * of black rock stand either side with lava in their valleys; a volcano
 * smokes on the horizon under a sky the colour of a wound.
 *
 * The music blows it up: the kick throws eruptions out of the ground near
 * him (fireball, shockwave, glowing rocks, a flash, the camera shaken), the
 * big hits bring meteors down, the full sections set the volcano off. His
 * eyes burn with the kick; his footfalls crack the ground.
 */

const VIEWS = ['Chase', 'Side', 'Front', 'Low', 'Crane', 'Epic'];
const GRADES = ['Inferno', 'Ash', 'Mono'];
const L = 480; // the loop, metres
// How fast a planted foot moves back in the walk, m/s at normal pace (measured
// from the animation): the ground moves at this, so the feet do not skate.
const STRIDE = 1.05;

/* ------------------------------ Shaders ------------------------------- */

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const skyFragment = /* glsl */ `
uniform float uTime;
uniform vec3 uTop;
uniform vec3 uGlow;
uniform vec3 uFlash;
uniform float uDist;
varying vec3 vDir;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * n2(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }
void main(){
  vec3 d = normalize(vDir);
  float y = clamp(d.y, -0.2, 1.0);
  // Low cloud, boiling: lit from beneath by the lava, darker where thick.
  vec2 p = d.xz / max(0.12, d.y + 0.15) * 1.3 + vec2(0.0, -uDist * 0.004);
  float c = fbm(p + vec2(uTime * 0.02, uTime * 0.012) + fbm(p * 1.7 - uTime * 0.03) * 0.8);
  float under = pow(1.0 - y, 3.0);
  vec3 col = mix(uGlow * 1.2, uTop, pow(max(y, 0.0), 0.5));
  col = mix(col, col * 0.35, smoothstep(0.35, 0.75, c));
  col += uGlow * under * 0.6 * smoothstep(0.3, 0.7, c);
  col += uFlash * (0.4 + 0.6 * smoothstep(0.4, 0.8, c));
  gl_FragColor = vec4(col, 1.0);
}`;

/**
 * A fireball's puff: a camera-facing quad. Noise eats the edge; the colour
 * runs white, yellow, orange, red, then soot as it ages; emissive past 1 so
 * the bloom takes it. Alpha-blended, so the smoke darkens what is behind.
 */
const puffVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const puffFragment = /* glsl */ `
uniform float uAge;   // 0..1 over the puff's life
uniform float uSeed;
uniform float uTime;
uniform vec3 uFire;
uniform float uHeat;  // how hot at birth (fireball 1, smoke 0)
varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n2(p); p *= 2.1; a *= 0.5; } return s; }
void main(){
  vec2 q = vUv - 0.5;
  float r = length(q) * 2.0;
  vec2 sp = q * 3.0 + uSeed * 17.0;
  float n = fbm(sp + vec2(0.0, -uTime * 0.6) + fbm(sp * 1.6 + uTime * 0.4) * 0.9);
  float edge = 1.0 - smoothstep(0.35, 1.0, r + (n - 0.5) * 0.9);
  float a = edge * (1.0 - smoothstep(0.55, 1.0, uAge));
  // Temperature: high at birth and in the middle, falling with age.
  float t = clamp(uHeat * (1.25 - uAge * 1.6) + (1.0 - r) * 0.5 * uHeat - (n - 0.5) * 0.5, 0.0, 1.5);
  vec3 soot = vec3(0.025, 0.02, 0.018) * (0.6 + n);
  vec3 col = soot;
  col = mix(col, uFire * vec3(0.5, 0.12, 0.04) * 2.0, smoothstep(0.15, 0.45, t));
  col = mix(col, uFire * 4.0, smoothstep(0.45, 0.85, t));
  col = mix(col, vec3(6.0, 5.2, 3.6), smoothstep(0.95, 1.3, t));
  gl_FragColor = vec4(col * a, a * (0.55 + 0.45 * smoothstep(0.1, 0.6, n)));
}`;

/** A shockwave on the ground: a bright thin ring racing outward, fading. */
const ringFragment = /* glsl */ `
uniform float uAge;
uniform vec3 uFire;
varying vec2 vUv;
void main(){
  float r = length(vUv - 0.5) * 2.0;
  float w = 0.06 + uAge * 0.12;
  float ring = smoothstep(w, 0.0, abs(r - 0.92)) + smoothstep(0.9, 0.0, r) * 0.25 * (1.0 - uAge);
  float a = ring * (1.0 - uAge) * (1.0 - uAge);
  gl_FragColor = vec4(uFire * 3.0 * a, a);
}`;

/** A meteor's trail: a stretched glow, bright at the head. */
const trailFragment = /* glsl */ `
uniform vec3 uFire;
uniform float uLife;
varying vec2 vUv;
void main(){
  float across = 1.0 - abs(vUv.x - 0.5) * 2.0;
  float along = vUv.y;
  float a = pow(across, 3.0) * pow(along, 2.2) * uLife;
  gl_FragColor = vec4((uFire * 3.0 + vec3(2.0, 1.6, 1.0) * pow(along, 8.0)) * a, a);
}`;

/** Embers rising and ash falling, in a box that follows the camera. */
const motesVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform vec3 uCenter;
uniform vec3 uBox;
uniform vec3 uVel;
uniform float uPx;
uniform float uSize;
varying float vSeed;
varying float vFade;
void main(){
  vSeed = aSeed;
  vec3 p = position + uVel * uTime * (0.6 + aSeed * 0.8) + vec3(sin(uTime * 0.7 + aSeed * 40.0), 0.0, cos(uTime * 0.5 + aSeed * 30.0)) * 0.6;
  p = uCenter + mod(p - uCenter + uBox * 0.5, uBox) - uBox * 0.5;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vFade = smoothstep(1.0, 4.0, -mv.z);
  gl_PointSize = uSize * (0.5 + aSeed) * uPx / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const motesFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uAmount;
uniform float uTime;
varying float vSeed;
varying float vFade;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.2, d) * vFade * uAmount * (0.6 + 0.4 * sin(uTime * (3.0 + vSeed * 9.0) + vSeed * 50.0));
  gl_FragColor = vec4(uColor * a, a);
}`;

/* ------------------------------ Explosions ---------------------------- */

interface Blast { t0: number; pos: THREE.Vector3; size: number; puffs: { m: THREE.Mesh; dir: THREE.Vector3; delay: number; life: number; heat: number; s: number }[]; ring: THREE.Mesh; live: boolean }

/** A pool of explosions: puffs, a shockwave, glowing debris, a flash. */
class Blasts {
  readonly group = new THREE.Group();
  private pool: Blast[] = [];
  private lights: THREE.PointLight[] = [];
  private debris: THREE.InstancedMesh;
  private dPos: THREE.Vector3[] = [];
  private dVel: THREE.Vector3[] = [];
  private dLife: number[] = [];
  private dNext = 0;
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  readonly fire = new THREE.Color(1, 0.45, 0.12);
  shake = 0;

  constructor(n = 10) {
    const quad = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < n; i++) {
      const puffs = Array.from({ length: 14 }, (_, k) => {
        const m = new THREE.Mesh(quad, new THREE.ShaderMaterial({
          uniforms: { uAge: { value: 0 }, uSeed: { value: Math.random() }, uTime: { value: 0 }, uFire: { value: this.fire }, uHeat: { value: 1 } },
          vertexShader: puffVertex, fragmentShader: puffFragment, transparent: true, depthWrite: false,
          blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        }));
        m.visible = false; m.frustumCulled = false; m.renderOrder = 5 + k;
        this.group.add(m);
        return { m, dir: new THREE.Vector3(), delay: 0, life: 1, heat: 1, s: 1 };
      });
      const ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
        uniforms: { uAge: { value: 0 }, uFire: { value: this.fire } }, vertexShader: puffVertex, fragmentShader: ringFragment,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      ring.visible = false;
      this.group.add(ring);
      this.pool.push({ t0: -99, pos: new THREE.Vector3(), size: 1, puffs, ring, live: false });
    }
    for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xff7a2a, 0, 70, 1.6); this.lights.push(l); this.group.add(l); }
    const N = 260;
    this.debris = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.22, 0), new THREE.MeshStandardMaterial({ color: 0x1a1210, roughness: 0.8, emissive: 0xff5a10, emissiveIntensity: 2.5 }), N);
    this.debris.frustumCulled = false;
    for (let i = 0; i < N; i++) { this.dPos.push(new THREE.Vector3(0, -99, 0)); this.dVel.push(new THREE.Vector3()); this.dLife.push(0); this.debris.setMatrixAt(i, this.m4.makeScale(0, 0, 0)); }
    this.group.add(this.debris);
  }

  /** Set one off at pos (world), of a size (1 an eruption, 2+ a meteor). */
  boom(pos: THREE.Vector3, size: number, now: number) {
    const b = this.pool.reduce((a, c) => (c.t0 < a.t0 ? c : a));
    b.t0 = now; b.pos.copy(pos); b.size = size; b.live = true;
    b.puffs.forEach((p, k) => {
      const smoke = k >= 9;
      p.dir.set((Math.random() - 0.5) * 1.6, 0.6 + Math.random() * (smoke ? 1.6 : 1.1), (Math.random() - 0.5) * 1.6).multiplyScalar(size);
      p.delay = smoke ? 0.15 + Math.random() * 0.25 : Math.random() * 0.08;
      p.life = smoke ? 2.6 + Math.random() * 1.6 : 0.9 + Math.random() * 0.6;
      p.heat = smoke ? 0.25 : 1.0;
      p.s = (smoke ? 4.5 : 3.2 + Math.random() * 2) * size;
      (p.m.material as THREE.ShaderMaterial).uniforms.uSeed.value = Math.random();
    });
    const l = this.lights.reduce((a, c) => (c.intensity < a.intensity ? c : a));
    l.position.copy(pos).setY(pos.y + 2 * size);
    l.intensity = 1500 * size;
    l.distance = 50 * size;
    for (let i = 0; i < 26 * size; i++) {
      const k = this.dNext; this.dNext = (this.dNext + 1) % this.dPos.length;
      this.dPos[k].copy(pos).setY(pos.y + 0.5);
      this.dVel[k].set((Math.random() - 0.5) * 14, 6 + Math.random() * 14, (Math.random() - 0.5) * 14).multiplyScalar(Math.sqrt(size));
      this.dLife[k] = 2.5 + Math.random();
    }
    this.shake = Math.max(this.shake, Math.min(1.5, size * 0.8));
  }

  update(now: number, dt: number, cam: THREE.Camera, scroll: number) {
    for (const b of this.pool) {
      const age = now - b.t0;
      b.pos.z += scroll; // the ground moves under him, and the blasts with it
      if (!b.live) continue;
      let any = false;
      for (const p of b.puffs) {
        const a = (age - p.delay) / p.life;
        if (a < 0 || a > 1) { p.m.visible = false; if (a < 0) any = true; continue; }
        any = true;
        p.m.visible = true;
        const ease = 1 - Math.pow(1 - Math.min(1, a * 1.3), 3);
        p.m.position.copy(b.pos).addScaledVector(p.dir, ease * 2.2 + a * (p.heat < 0.5 ? 3 : 0.6));
        p.m.position.y += a * a * 3 * b.size;
        p.m.quaternion.copy(cam.quaternion);
        p.m.scale.setScalar(p.s * (0.35 + ease * 0.9 + a * 0.4));
        const u = (p.m.material as THREE.ShaderMaterial).uniforms;
        u.uAge.value = a; u.uTime.value = now; u.uHeat.value = p.heat;
      }
      const ra = age / 0.7;
      b.ring.visible = ra < 1;
      if (ra < 1) {
        b.ring.position.copy(b.pos).setY(0.15);
        b.ring.scale.setScalar(2 + ra * 22 * b.size);
        (b.ring.material as THREE.ShaderMaterial).uniforms.uAge.value = ra;
      }
      if (!any && ra >= 1) b.live = false;
    }
    for (const l of this.lights) { l.intensity *= Math.exp(-dt * 6); l.position.z += scroll; }
    for (let i = 0; i < this.dPos.length; i++) {
      if (this.dLife[i] <= 0) continue;
      this.dLife[i] -= dt;
      this.dVel[i].y -= 18 * dt;
      this.dPos[i].addScaledVector(this.dVel[i], dt);
      this.dPos[i].z += scroll;
      if (this.dPos[i].y < 0.1) { this.dPos[i].y = 0.1; this.dVel[i].multiplyScalar(0.35); this.dVel[i].y *= -0.4; }
      const s = this.dLife[i] > 0 ? 0.5 + (i % 7) * 0.25 : 0;
      this.q.setFromEuler(new THREE.Euler(now * (i % 5), now * (i % 3), 0));
      this.debris.setMatrixAt(i, this.m4.compose(this.dPos[i], this.q, this.v.setScalar(s)));
    }
    this.debris.instanceMatrix.needsUpdate = true;
    this.shake *= Math.exp(-dt * 5);
  }
}

/* -------------------------------- Scene -------------------------------- */

function setupBonebound(root: THREE.Object3D, renderer: THREE.WebGLRenderer): SceneRuntime {
  const scene = new THREE.Scene();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const glow = glowTexture();
  const wrap = (s: number, d: number) => { let v = (((s - d) % L) + L) % L; if (v > L * 0.8) v -= L; return v; };

  // The light of the place: a red sky and lava below, for reflections too.
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec3 vP; void main(){ float y = normalize(vP).y; vec3 c = mix(vec3(1.6, 0.45, 0.12), vec3(0.08, 0.02, 0.02), smoothstep(-0.1, 0.6, y)); c += vec3(2.2, 0.6, 0.12) * smoothstep(0.0, -0.4, y); gl_FragColor = vec4(c, 1.0); }',
  })));
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
  (scene as any).environmentIntensity = 0.3;

  // ---- The Bonebound.
  const rig = takePart(root, 'Rig', 1, false);
  const mixer = rig ? new THREE.AnimationMixer(rig) : null;
  const clip = THREE.AnimationClip.findByName((root as any).animations || [], 'Walk');
  const walk = mixer && clip ? mixer.clipAction(clip) : null;
  walk?.play();
  let head: THREE.Object3D | null = null;
  const feet: THREE.Object3D[] = [], toes: THREE.Object3D[] = [], soles: THREE.Object3D[] = [];
  if (rig) {
    rig.rotation.y = Math.PI; // he faces -z, the way the land comes from
    rig.traverse((o: any) => {
      if (o.isSkinnedMesh) {
        o.frustumCulled = false;
        const m = o.material as THREE.MeshStandardMaterial;
        m.envMapIntensity = 0.8;
        m.side = THREE.FrontSide;
      }
      if (o.isBone && /^Head$/.test(o.name)) head = o;
      if (o.isBone && /^Foot[._]?[LR]$/.test(o.name)) feet.push(o);
      if (o.isBone && /^Toe[._]?[LR]$/.test(o.name)) toes.push(o);
    });
    scene.add(rig);
    // The soles: a heel on each foot, a toe tip on each toe, placed at rest
    // (model space, glTF axes: the feet point to +z) in their bones' frames.
    // Each frame the lowest of them is set on the ground.
    rig.updateMatrixWorld(true);
    const mark = (bone: THREE.Object3D, x: number, y: number, z: number) => {
      const m = new THREE.Object3D();
      const w = rig.localToWorld(new THREE.Vector3(x, y, z));
      bone.worldToLocal(w);
      m.position.copy(w);
      bone.add(m);
      soles.push(m);
    };
    feet.forEach((f) => { const x = new THREE.Vector3(); f.getWorldPosition(x); rig.worldToLocal(x); mark(f, x.x, 0.012, x.z - 0.09); });
    toes.forEach((t) => { const x = new THREE.Vector3(); t.getWorldPosition(x); rig.worldToLocal(x); mark(t, x.x, 0.012, x.z + 0.085); });
  }
  // His eyes: two coals in the sockets, and their light.
  const eyeMat = new THREE.SpriteMaterial({ map: glow, color: 0xff3a10, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const eyes = [-1, 1].map(() => new THREE.Sprite(eyeMat));
  const eyeLight = new THREE.PointLight(0xff3a10, 0, 4, 2);
  if (head) {
    const h = head as THREE.Object3D;
    rig!.updateMatrixWorld(true);
    eyes.forEach((e, i) => {
      // Sockets: 3.5 cm either side, 9 cm in front of the skull's middle,
      // at its rest height (1.88 m), placed in the head bone's own frame.
      const w = new THREE.Vector3((i ? 1 : -1) * 0.036, 1.875, -0.095);
      rig!.localToWorld(w.set(w.x, w.y, -w.z));
      h.worldToLocal(w);
      e.position.copy(w);
      e.scale.setScalar(0.07);
      h.add(e);
    });
    eyeLight.position.copy(eyes[0].position).lerp(eyes[1].position, 0.5);
    h.add(eyeLight);
  }

  // ---- The ground: cracked red earth with lava in the cracks, a path of
  // burnt earth, lava channels where the bridges are. World-space UVs that
  // scroll with the walk.
  const cracked = materialOf(root, 'cracked_red_ground', 0x8a6a5a);
  const burnt = materialOf(root, 'burned_ground_01');
  const groundUni = {
    uDist: { value: 0 }, uLava: { value: new THREE.Color(1, 0.3, 0.05) }, uGlow: { value: 1 }, uPulse: { value: 0 }, uTime: { value: 0 },
    tPath: { value: burnt.map }, tRock: { value: materialOf(root, 'dark_rock').map }, uStep: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  const H = /* glsl */ `
    uniform float uDist;
    float gh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + vec2(1, 1)), f.x), f.y); }
    float gfbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * gn(p); p *= 2.07; a *= 0.5; } return s; }
    // Where the lava channels cross: track positions 180 and 380 on a ${L} m loop.
    float channel(float s){ float a = mod(s - 180.0, ${L.toFixed(1)}); a = min(a, ${L.toFixed(1)} - a); float b = mod(s - 380.0, ${L.toFixed(1)}); b = min(b, ${L.toFixed(1)} - b); return 1.0 - smoothstep(4.0, 7.0, min(a, b)); }
    // Lava cracks: the edges of Voronoi cells (F2 - F1 small).
    float cracks(vec2 x){
      vec2 n = floor(x), f = fract(x); float F1 = 8.0, F2 = 8.0;
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 r = g + vec2(gh(n + g), gh(n + g + 19.7)) - f;
        float d = dot(r, r);
        if (d < F1) { F2 = F1; F1 = d; } else if (d < F2) F2 = d;
      }
      return sqrt(F2) - sqrt(F1);
    }
    float ridge(vec2 p){ return pow(1.0 - abs(gn(p) * 2.0 - 1.0), 3.0); }
    float height(vec2 w){
      float side = smoothstep(4.0, 22.0, abs(w.x));
      // The path itself is flat (he walks on it); bumps start at its edge.
      float hgt = gfbm(w * 0.05) * 4.0 * side + gfbm(w * 0.4) * 0.35 * smoothstep(3.5, 6.5, abs(w.x)) + side * side * 2.5;
      hgt += side * (ridge(w * 0.09) * 3.5 + ridge(w * 0.31 + 4.0) * 0.9);
      hgt -= channel(w.y) * 3.2 * (1.0 - smoothstep(30.0, 60.0, abs(w.x)));
      return hgt;
    }`;
  cracked.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, groundUni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${H}\nvarying vec2 vW;`)
      .replace('#include <beginnormal_vertex>', `
        vec4 wp0 = modelMatrix * vec4(position, 1.0);
        vec2 w0 = vec2(wp0.x, -wp0.z + uDist);
        float e = 0.4;
        vec3 objectNormal = normalize(vec3(height(w0 - vec2(e, 0.0)) - height(w0 + vec2(e, 0.0)), 2.0 * e, -(height(w0 - vec2(0.0, e)) - height(w0 + vec2(0.0, e)))));
        #ifdef USE_TANGENT
        vec3 objectTangent = vec3(1.0, 0.0, 0.0);
        #endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed.y += height(w0);
        vW = w0;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        // (uv_vertex runs before the normal chunk: its own world position.)
        vec4 wpu = modelMatrix * vec4(position, 1.0);
        vec2 wuv = vec2(wpu.x, wpu.z - uDist) / 4.0;
        #ifdef USE_MAP
        vMapUv = wuv;
        #endif
        #ifdef USE_NORMALMAP
        vNormalMapUv = wuv;
        #endif
        #ifdef USE_ROUGHNESSMAP
        vRoughnessMapUv = wuv;
        #endif
        #ifdef USE_METALNESSMAP
        vMetalnessMapUv = wuv;
        #endif
        #ifdef USE_AOMAP
        vAoMapUv = wuv;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${H}\nvarying vec2 vW;\nuniform vec3 uLava;\nuniform float uGlow;\nuniform float uPulse;\nuniform float uTime;\nuniform sampler2D tPath;\nuniform sampler2D tRock;\nuniform vec4 uStep;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float onPath = 1.0 - smoothstep(2.2, 4.2, abs(vW.x + sin(vW.y * 0.03) * 0.8));
        float side = smoothstep(4.0, 22.0, abs(vW.x));
        vec3 pathCol = texture2D(tPath, vW / 3.0).rgb * vec3(0.4, 0.33, 0.3);
        vec3 rockCol = texture2D(tRock, vW / 6.0).rgb * vec3(0.28, 0.22, 0.2);
        float crackLum = dot(diffuseColor.rgb, vec3(0.333));
        // Red earth, gone dark; black rock on the rises; the path burnt.
        vec3 earth = diffuseColor.rgb * vec3(0.32, 0.2, 0.17);
        float rise = smoothstep(1.0, 3.5, height(vW)) * side;
        diffuseColor.rgb = mix(mix(earth, rockCol, rise), pathCol, onPath);
        float chan = channel(vW.y) * (1.0 - smoothstep(30.0, 60.0, abs(vW.x)));
        // The crack network, big cells and small, fading where it wanders off.
        float wander = smoothstep(0.3, 0.7, gfbm(vW * 0.06 + vec2(0.0, uTime * 0.015)));
        // Warped, so the cells are not a honeycomb; widths vary; whole patches
        // have none.
        vec2 wq = vW + vec2(gfbm(vW * 0.11), gfbm(vW * 0.11 + 5.2)) * 6.0;
        float wid = 0.03 + 0.07 * gn(vW * 0.2 + 3.0);
        float cBig = (1.0 - smoothstep(0.0, wid, cracks(wq * 0.22))) * smoothstep(0.32, 0.6, gfbm(vW * 0.035 + 11.0));
        float cSmall = (1.0 - smoothstep(0.0, wid * 0.6, cracks(wq * 0.9 + 7.0))) * 0.55 * smoothstep(0.45, 0.7, gfbm(vW * 0.09 + 2.0));
        float crackNet = max(cBig, cSmall * wander) * (0.3 + 0.7 * wander) * (1.0 - onPath * 0.7) * (1.0 - rise * 0.5);
        diffuseColor.rgb *= 1.0 - crackNet * 0.8;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          // Lava in the cracks (the dark lines of the texture), more away
          // from the path and in a slow wandering pattern; brighter on the
          // low end; channels run molten; each footfall cracks the ground.
          float flow = 0.6 + 0.4 * sin(vW.y * 0.6 - uTime * 1.5 + gfbm(vW * 0.3) * 6.0);
          float step0 = smoothstep(1.6, 0.0, length(vW - uStep.xy)) * uStep.z;
          float throb = 0.75 + 0.25 * sin(uTime * 1.3 + gfbm(vW * 0.2) * 9.0);
          vec3 lava = uLava * crackNet * (1.2 + wander * 2.4) * throb * uGlow * (1.0 + uPulse * 2.0);
          lava += uLava * step0 * 5.0 * max(cSmall, cBig);
          lava += mix(uLava * 2.2, vec3(3.0, 1.6, 0.5), flow * 0.4) * chan * (0.8 + 0.4 * gfbm(vW * 0.5 - vec2(0.0, uTime * 0.4))) * smoothstep(-1.0, -2.6, height(vW));
          totalEmissiveRadiance += lava;
        }`);
  };
  cracked.customProgramCacheKey = () => 'hell-ground';
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 700, 240, 420).rotateX(-Math.PI / 2).translate(0, 0, -250), cracked);
  ground.receiveShadow = true;
  scene.add(ground);

  // ---- The mountains: Death Valley, darkened to basalt, lava in its valleys.
  const valley = takePart(root, 'Valley', 1, false);
  const valleys: { o: THREE.Object3D; s: number; x: number; r: number }[] = [];
  const lavaUni = { uLava: groundUni.uLava, uGlow: groundUni.uGlow, uPulse: groundUni.uPulse };
  if (valley) {
    valley.traverse((o: any) => {
      if (!o.isMesh) return;
      const m = o.material as THREE.MeshStandardMaterial;
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, lavaUni);
        // World height: the packed positions are quantized, scaled by the node.
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = (modelMatrix * vec4(transformed, 1.0)).y + 4.0;');
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vH;\nuniform vec3 uLava;\nuniform float uGlow;\nuniform float uPulse;')
          .replace('#include <map_fragment>', `#include <map_fragment>
            float lum = dot(diffuseColor.rgb, vec3(0.333));
            diffuseColor.rgb = vec3(lum) * vec3(0.32, 0.2, 0.17) * 0.8;`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            totalEmissiveRadiance += uLava * smoothstep(1.6, 0.2, vH) * smoothstep(0.25, 0.1, lum) * 2.5 * uGlow * (1.0 + uPulse);`);
      };
      m.customProgramCacheKey = () => 'hell-valley';
      o.receiveShadow = true;
      o.castShadow = false;
    });
    // Ranges either side, a copy every 300 m, turned so they do not repeat.
    for (let i = 0; i < 4; i++) {
      const o = i ? valley.clone() : valley;
      scene.add(o);
      const r = i * Math.PI / 2;
      let x = i < 2 ? -175 : 175;
      o.rotation.y = r; o.position.set(x, -4, 0); o.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(o);
      if (x > 0 && b.min.x < 26) x += 26 - b.min.x;
      if (x < 0 && b.max.x > -26) x -= b.max.x + 26;
      valleys.push({ o, s: (i % 2) * 300, x, r });
    }
  }

  // ---- Set pieces along the loop.
  type Placed = { o: THREE.Object3D; s: number; x: number; y: number };
  const placed: Placed[] = [];
  // Everything brought in turns to hell's stone: dark, a little red.
  const hellish = (o: THREE.Object3D, tint = new THREE.Color(0.32, 0.24, 0.22)) => o.traverse((m: any) => {
    if (!m.isMesh || m.userData.hellish) return;
    m.material = (m.material as THREE.MeshStandardMaterial).clone();
    (m.material as THREE.MeshStandardMaterial).color.multiply(tint);
    m.userData.hellish = true;
  });
  /**
   * Place something on the loop. Unless gap is 0 (the gate, the bridges, the
   * ribs, which he goes through or over), its footprint is pushed sideways
   * until it keeps `gap` metres from the middle of the path.
   */
  const put = (o: THREE.Object3D | null, s: number, x: number, ry = 0, scale = 1, y = 0, gap = 4.8) => {
    if (!o) return null;
    o.rotation.y = ry;
    o.scale.multiplyScalar(scale);
    scene.add(o);
    if (gap > 0) {
      o.position.set(x, y, 0);
      o.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(o);
      if (x >= 0 && b.min.x < gap) x += gap - b.min.x;
      else if (x < 0 && b.max.x > -gap) x -= b.max.x + gap;
    }
    placed.push({ o, s, x, y });
    return o;
  };
  /** A prop scaled to a height, or (long) to its longest side. */
  const sized = (name: string, height: number, long = false) => {
    const o = takePart(root, name, 1);
    if (!o) return null;
    const sz = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
    o.scale.setScalar(height / Math.max(long ? Math.max(sz.x, sz.y, sz.z) : sz.y, 0.01));
    return o;
  };
  // The gate stands open: each door turned on its outer hinge, away from him.
  const gate = sized('M:large_iron_gate', 9);
  if (gate) {
    const swing = (name: string, hingeX: number, ang: number) => {
      const d = byName(gate, name);
      if (!d || !d.parent) return;
      const pv = new THREE.Group();
      pv.position.set(hingeX, 0, 0);
      d.parent.add(pv);
      d.position.x -= hingeX;
      pv.add(d);
      pv.rotation.y = ang;
    };
    swing('large_iron_gate_right_door', 1.43, -1.95);
    swing('large_iron_gate_left_door', -1.43, 1.95);
    const bolt = byName(gate, 'large_iron_gate_bolt');
    if (bolt) bolt.visible = false;
  }
  put(gate, 30, 0, 0, 1, 0, 0);
  const arena = takePart(root, 'Arena', 1, false);
  put(arena, 110, -36, 0.4);
  arena?.traverse((o: any) => { if (o.isMesh) { const m = o.material as THREE.MeshStandardMaterial; m.emissive = new THREE.Color(1, 0.35, 0.08); m.emissiveMap = m.map; m.emissiveIntensity = 0.6; } });
  const bridge = takePart(root, 'Bridge', 1, false);
  if (bridge) {
    const rock = materialOf(root, 'dark_rock', 0x6a5a52);
    rock.map?.repeat.set(3, 6); rock.normalMap?.repeat.set(3, 6); rock.roughnessMap?.repeat.set(3, 6);
    bridge.traverse((o: any) => { if (o.isMesh) { o.material = rock; o.castShadow = o.receiveShadow = true; } });
    put(bridge, 180, 0, 0, 1, 0, 0); put(bridge.clone(), 380, 0, 0, 1, 0, 0);
  }
  // The ribs: old bone, pitted and grimed, a bumpy surface from noise.
  const ribs = takePart(root, 'Ribcage', 1, false);
  ribs?.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = new THREE.MeshStandardMaterial({ color: 0x8a7a66, roughness: 0.78, vertexColors: true });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vBP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBP = position;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vBP;
          float bh(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
          float bn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(bh(i), bh(i + vec3(1,0,0)), f.x), mix(bh(i + vec3(0,1,0)), bh(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(bh(i + vec3(0,0,1)), bh(i + vec3(1,0,1)), f.x), mix(bh(i + vec3(0,1,1)), bh(i + vec3(1,1,1)), f.x), f.y), f.z); }
          float bf(vec3 p){ return bn(p) * 0.5 + bn(p * 2.3) * 0.3 + bn(p * 5.7) * 0.2; }`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          float grime = bf(vBP * 0.35);
          float pits = smoothstep(0.62, 0.8, bn(vBP * 3.1));
          diffuseColor.rgb *= mix(0.35, 1.05, grime) * (1.0 - pits * 0.5) * vec3(1.0, 0.94, 0.86);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          {
            float e = 0.05;
            vec3 g = vec3(bf((vBP + vec3(e,0,0)) * 1.7) - bf((vBP - vec3(e,0,0)) * 1.7), bf((vBP + vec3(0,e,0)) * 1.7) - bf((vBP - vec3(0,e,0)) * 1.7), bf((vBP + vec3(0,0,e)) * 1.7) - bf((vBP - vec3(0,0,e)) * 1.7));
            normal = normalize(normal - (viewMatrix * vec4(g * 1.6, 0.0)).xyz);
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(0.55, 0.95, grime);');
    };
    m.customProgramCacheKey = () => 'hell-bone';
    o.material = m;
  });
  put(ribs, 262, 0, 0, 1, 0, 0);
  for (const [name, s, x, h, r] of [['M:rock_face_01', 70, 28, 22, 2.2], ['M:namaqualand_cliff_02', 150, -30, 26, 0.3], ['M:rock_face_02', 222, 34, 20, -2.6], ['M:rock_face_01', 330, -32, 24, 1], ['M:namaqualand_cliff_02', 440, 30, 22, 3.6]] as const) {
    const src = byName(root, name) ? sized(name, h) : null;
    if (src) hellish(src, new THREE.Color(0.22, 0.15, 0.13));
    put(src, s, x, r, 1, 0, 7);
  }
  const rockSrc = ['M:moon_rock_01', 'M:moon_rock_03', 'M:moon_rock_05', 'M:boulder_01'].map((n) => { const o = sized(n, 1); if (o) hellish(o, new THREE.Color(0.14, 0.11, 0.1)); return o; });
  for (let i = 0; i < 46; i++) {
    const src = rockSrc[i % rockSrc.length];
    if (!src) continue;
    const side = i % 2 ? 1 : -1;
    put(src.clone(), (i * 61.3) % L, side * (7 + hash(i * 2.1) * 34), hash(i) * 6, 0.8 + hash(i * 3.3) * hash(i * 1.1) * 5, -0.2);
  }
  // Fallen dead trunks, 6-9 m long, lying about.
  const treeSrc = ['M:dead_tree_trunk', 'M:dead_tree_trunk_02'].map((n) => { const o = sized(n, 7, true); if (o) hellish(o, new THREE.Color(0.3, 0.22, 0.2)); return o; });
  for (let i = 0; i < 16; i++) {
    const src = treeSrc[i % 2];
    if (src) put(src.clone(), (i * 97.7 + 20) % L, (i % 2 ? 1 : -1) * (8 + hash(i * 5.1) * 16), hash(i * 7) * 6, 0.85 + hash(i * 1.9) * 0.45, -0.15);
  }
  for (const [n, s, x, rz] of [['M:ornate_war_hammer', 96, 5.2, 0.4], ['M:ornate_medieval_mace', 302, -5.5, -0.5], ['M:ornate_war_hammer', 420, -6, -0.3]] as const) {
    const o = sized(n, 3.2);
    if (o) { o.rotation.z = rz; put(o, s, x, 1.2, 1, -0.4); }
  }
  // Fire cages on iron posts along the path; the nearest few cast light.
  const cageSrc = sized('M:caged_hanging_light', 0.9);
  const iron = new THREE.MeshStandardMaterial({ color: 0x15110f, roughness: 0.55, metalness: 0.85 });
  const cages: { g: THREE.Group; flame: THREE.Sprite; s: number; x: number }[] = [];
  for (let i = 0; i < 16; i++) {
    const g = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 5, 8), iron);
    post.position.y = 2.5;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.08, 0.08), iron);
    arm.position.set(0.6, 4.9, 0);
    g.add(post, arm);
    if (cageSrc) { const c = cageSrc.clone(); c.position.set(1.15, 3.85, 0); g.add(c); }
    const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff6a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    flame.position.set(1.15, 4.2, 0);
    g.add(flame);
    g.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
    const side = i % 2 ? 1 : -1;
    g.rotation.y = side > 0 ? Math.PI : 0;
    scene.add(g);
    cages.push({ g, flame, s: i * 30 + 12, x: side * 5.2 });
  }
  const cageLights = Array.from({ length: 4 }, () => { const l = new THREE.PointLight(0xff6a1a, 0, 22, 1.7); scene.add(l); return l; });

  // ---- The volcano on the horizon, and its plume.
  const volGeo = new THREE.ConeGeometry(220, 150, 96, 24, true);
  const vp = volGeo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < vp.count; i++) {
    const x = vp.getX(i), y = vp.getY(i), z = vp.getZ(i);
    const k = 1 + (hash(Math.floor(Math.atan2(z, x) * 12) + Math.floor(y / 10) * 31) - 0.5) * 0.12;
    vp.setXYZ(i, x * k, y > 70 ? 70 + (y - 70) * 0.2 : y, z * k);
  }
  volGeo.computeVertexNormals();
  const volcano = new THREE.Mesh(volGeo, new THREE.MeshStandardMaterial({ color: 0x0c0807, roughness: 0.95, emissive: 0xff3a08, emissiveIntensity: 0 }));
  volcano.position.set(-170, 50, -620);
  scene.add(volcano);
  const crater = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff5010, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  crater.position.set(-170, 128, -620);
  crater.scale.set(160, 60, 1);
  scene.add(crater);

  // ---- Explosions, meteors, embers and ash.
  const blasts = new Blasts(10);
  scene.add(blasts.group);
  const trailMat = new THREE.ShaderMaterial({ uniforms: { uFire: { value: blasts.fire }, uLife: { value: 0 } }, vertexShader: puffVertex, fragmentShader: trailFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const trail = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0), trailMat);
  trail.visible = false;
  trail.frustumCulled = false;
  scene.add(trail);
  let meteor: { from: THREE.Vector3; to: THREE.Vector3; t0: number } | null = null;
  const motes = (count: number, color: number, size: number) => {
    const pos = new Float32Array(count * 3), seed = new Float32Array(count);
    for (let i = 0; i < count; i++) { pos.set([(Math.random() - 0.5) * 60, Math.random() * 30, (Math.random() - 0.5) * 60], i * 3); seed[i] = Math.random(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const uniforms = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(60, 30, 60) }, uVel: { value: new THREE.Vector3() }, uPx: { value: 500 }, uSize: { value: size }, uColor: { value: new THREE.Color(color) }, uAmount: { value: 1 } };
    const p = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms, vertexShader: motesVertex, fragmentShader: motesFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    p.frustumCulled = false;
    scene.add(p);
    return { p, uniforms };
  };
  const embers = motes(2500, 0xff7a2a, 0.09);
  const ash = motes(3500, 0x5a5250, 0.06);
  (ash.p.material as THREE.ShaderMaterial).blending = THREE.NormalBlending;

  // ---- Light and air.
  const hemi = new THREE.HemisphereLight(0x5a1a14, 0x2a0a04, 0.35);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xff9a5a, 1.3);
  key.position.set(-30, 40, -20);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 150 });
  key.shadow.bias = -0.0005;
  key.shadow.normalBias = 0.04;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0x9aa0c0, 0.55); // a cold edge on him, from behind
  rim.position.set(10, 12, 30);
  scene.add(rim);
  const skyUni = { uTime: { value: 0 }, uTop: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uFlash: { value: new THREE.Color() }, uDist: { value: 0 } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), new THREE.ShaderMaterial({ uniforms: skyUni, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false }));
  sky.renderOrder = -1;
  scene.add(sky);
  scene.fog = new THREE.FogExp2(0x200806, 0.006);

  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 4000);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.8, 0.6, 0.85);
  const cinema = new Cinema(scene, camera);
  cinema.collectGlows();
  const shafts: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  let cineOpts = { ao: 1, focus: 6, aperture: 0, lens: 0, shafts: 0, lights: shafts, clear: new THREE.Color() };
  const cF = new THREE.Color(), cLv = new THREE.Color(), cE = new THREE.Color(), cH = new THREE.Color();
  const look = new THREE.Vector3(), tmp = new THREE.Vector3(), camTarget = new THREE.Vector3(), camPos = new THREE.Vector3();
  let support = 0; // what he stands on: 0, or up on a bridge's arch
  let lastWall = -1, dist = 0, lastBeat = -1, pulse = 0, eyeFlash = 0, volcanoT = 0, flash = 0, lastStep = 0, bufH = 512;
  const kickGate = makeGate(0.75, 0.05), bigGate = makeGate(0.8, 0.05), volGate = makeGate(0.65, 1.5), eyeGate = makeGate(0.8, 0.05);
  let kickRises = 0, bigRises = 0, eyeRises = 0, lastBoom = -9, lastMeteor = -9, lastVolBomb = 0;

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const now = performance.now() / 1000;
      const dt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      const beatF = u.iBeat.value as number;
      if (Math.floor(beatF) !== lastBeat) { lastBeat = Math.floor(beatF); pulse = 1; }
      pulse *= Math.exp(-dt * 6);
      linColour(u.explosions_color.value, cF);
      linColour(u.lava_color.value, cLv);
      linColour(u.eyes_color.value, cE);
      linColour(u.sky_color.value, cH);

      // ---- Walking: the cycle's pace sets how fast the land comes.
      const pace = 0.45 + Math.min(2, react(u, 'speed')) * 0.9;
      if (walk) walk.timeScale = pace;
      mixer?.update(dt);
      const step = STRIDE * pace * dt;
      dist += step;
      // Stand on what is under him: the flat path, or a bridge's arch.
      support = 0;
      if (rig) {
        for (const b of [180, 380]) { const dz = wrap(b, dist); if (Math.abs(dz) < 8) support = Math.max(support, 0.92 * Math.cos((dz / 8) * Math.PI / 2)); }
        rig.updateMatrixWorld(true);
        let low = Infinity;
        for (const m of soles) low = Math.min(low, m.getWorldPosition(tmp).y - rig.position.y);
        if (low < Infinity) rig.position.y = support - low;
      }
      // Footfalls: when a foot comes down, the ground cracks under it.
      const phase = walk ? (walk.time / (clip?.duration || 1)) % 1 : 0;
      const k = Math.floor(phase * 2);
      if (k !== lastStep) {
        lastStep = k;
        const f = feet[k % Math.max(1, feet.length)];
        if (f) { f.getWorldPosition(tmp); groundUni.uStep.value.set(tmp.x, -tmp.z + dist, 1, 0); }
      }
      groundUni.uStep.value.z *= Math.exp(-dt * 2.5);

      // ---- The land, placed on the loop.
      groundUni.uDist.value = dist;
      groundUni.uTime.value = now;
      for (const p of placed) p.o.position.set(p.x, p.y, -wrap(p.s, dist));
      for (const v of valleys) {
        let z = (((v.s - dist) % 600) + 600) % 600; if (z > 450) z -= 600;
        v.o.position.set(v.x, -4, -z - 40);
        v.o.rotation.y = v.r;
      }
      // Cages: flames flicker; the four nearest ahead give light.
      const fl = shown(u, 'fire') ? react(u, 'fire') : 0;
      const near = cages.map((c) => { c.g.position.set(c.x, 0, -wrap(c.s, dist)); return c; }).sort((a, b) => Math.abs(a.g.position.z + 8) - Math.abs(b.g.position.z + 8));
      cages.forEach((c, i) => {
        const f = 0.8 + 0.2 * Math.sin(now * 13 + i) * Math.sin(now * 7.1 + i * 2);
        (c.flame.material as THREE.SpriteMaterial).color.copy(cF).multiplyScalar(fl * f * 2.2);
        c.flame.scale.setScalar(0.9 + fl * 0.6);
      });
      cageLights.forEach((l, i) => {
        const c = near[i];
        c.flame.getWorldPosition(l.position);
        l.color.copy(cF);
        l.intensity = fl * 60 * (0.85 + 0.15 * Math.sin(now * 11 + i));
      });

      // ---- Lava, and the low end in it.
      const lv = shown(u, 'lava') ? react(u, 'lava') : 0;
      groundUni.uLava.value.copy(cLv);
      groundUni.uGlow.value = lv;
      groundUni.uPulse.value = pulse * 0.6 + flash * 0.5;

      // ---- Explosions on the kick: out of the ground near him, ahead.
      const ex = shown(u, 'explosions') ? react(u, 'explosions') : 0;
      kickGate.update(ex);
      if (kickGate.rises !== kickRises) {
        kickRises = kickGate.rises;
        if (now - lastBoom > 0.45) {
          lastBoom = now;
          const side = Math.random() < 0.5 ? -1 : 1;
          blasts.boom(tmp.set(side * (4 + Math.random() * 11), 0, -(4 + Math.random() * 26)), 1.1 + Math.random() * 0.7 * Math.min(1.5, ex), now);
          flash = Math.max(flash, 0.5);
        }
      }
      // Meteors on the big hits: down from the sky, a bigger blast.
      const mv = shown(u, 'meteors') ? react(u, 'meteors') : 0;
      bigGate.update(mv);
      if (bigGate.rises !== bigRises) {
        bigRises = bigGate.rises;
        if (!meteor && now - lastMeteor > 2.5) {
          lastMeteor = now;
          const to = new THREE.Vector3((Math.random() - 0.5) * 50, 0, -(25 + Math.random() * 60));
          meteor = { from: to.clone().add(new THREE.Vector3(60 * (Math.random() - 0.5), 140, -80)), to, t0: now };
        }
      }
      if (meteor) {
        const a = (now - meteor.t0) / 0.75;
        meteor.to.z += step; meteor.from.z += step;
        if (a >= 1) {
          blasts.boom(meteor.to, 2.2, now);
          flash = 1;
          meteor = null;
          trail.visible = false;
        } else {
          const head = tmp.copy(meteor.from).lerp(meteor.to, a * a);
          const dir = new THREE.Vector3().subVectors(meteor.to, meteor.from).normalize();
          // A quad from the head back along the path, turned to face the camera.
          const zA = new THREE.Vector3().subVectors(camera.position, head).normalize();
          const yA = dir.clone().addScaledVector(zA, -dir.dot(zA)).normalize();
          const xA = new THREE.Vector3().crossVectors(yA, zA);
          trail.visible = true;
          trail.position.copy(head);
          trail.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xA, yA, zA));
          trail.scale.set(3.5, 40, 1);
          trailMat.uniforms.uLife.value = 1;
        }
      }
      // The volcano for the full sections: the crater flares, bombs land far off.
      const vv = shown(u, 'volcano') ? react(u, 'volcano') : 0;
      const vOn = volGate.update(vv);
      volcanoT += (vOn - volcanoT) * Math.min(1, dt * 2);
      (crater.material as THREE.SpriteMaterial).color.copy(cLv).multiplyScalar(0.6 + volcanoT * 3 + pulse * volcanoT);
      (volcano.material as THREE.MeshStandardMaterial).emissiveIntensity = volcanoT * 0.25;
      if (volcanoT > 0.5 && now - lastVolBomb > 0.9) {
        lastVolBomb = now;
        blasts.boom(new THREE.Vector3(-170 + (Math.random() - 0.5) * 80, 120 + Math.random() * 40, -620 + dist * 0), 6 + Math.random() * 4, now);
      }
      blasts.fire.copy(cF);
      blasts.update(now, dt, camera, step);
      flash *= Math.exp(-dt * 4);

      // ---- His eyes: burning, flaring with the kick.
      const ev = shown(u, 'eyes') ? react(u, 'eyes') : 0;
      eyeGate.update(ev);
      if (eyeGate.rises !== eyeRises) { eyeRises = eyeGate.rises; eyeFlash = 1; }
      eyeFlash *= Math.exp(-dt * 5);
      eyeMat.color.copy(cE).multiplyScalar(Math.min(1.5, ev) * (1.5 + eyeFlash * 3));
      eyes.forEach((e) => e.scale.setScalar(0.06 + eyeFlash * 0.05));
      eyeLight.color.copy(cE);
      eyeLight.intensity = Math.min(1.5, ev) * (1 + eyeFlash * 3) * 1.5;

      // ---- Sky, air, embers, ash.
      const hz = shown(u, 'sky') ? react(u, 'sky') : 0;
      skyUni.uTime.value = now;
      skyUni.uDist.value = dist;
      skyUni.uTop.value.copy(cH).multiplyScalar(0.1);
      skyUni.uGlow.value.copy(cH).lerp(cLv, 0.3).multiplyScalar(0.45 + volcanoT * 0.3);
      skyUni.uFlash.value.copy(cF).multiplyScalar(flash * 0.4);
      const fog = scene.fog as THREE.FogExp2;
      fog.color.copy(cH).multiplyScalar(0.22);
      fog.density = 0.002 + hz * 0.012;
      hemi.color.copy(cH).multiplyScalar(0.8);
      hemi.groundColor.copy(cLv).multiplyScalar(0.25 + lv * 0.2);
      hemi.intensity = 0.3 + flash * 2;
      key.color.copy(cLv).lerp(new THREE.Color(1, 0.85, 0.7), 0.6);
      const em = shown(u, 'embers') ? react(u, 'embers') : 0;
      for (const [m, amt, vel] of [[embers, em, new THREE.Vector3(0.6, 2.2, step / Math.max(dt, 1e-3))], [ash, shown(u, 'ash') ? react(u, 'ash') : 0, new THREE.Vector3(0.4, -0.7, step / Math.max(dt, 1e-3))]] as const) {
        m.uniforms.uTime.value = now;
        m.uniforms.uCenter.value.copy(camera.position);
        m.uniforms.uVel.value.copy(vel);
        m.uniforms.uAmount.value = Math.min(1.5, amt as number);
        m.uniforms.uPx.value = bufH / (2 * Math.tan((camera.fov * Math.PI) / 360));
        m.p.visible = (amt as number) > 0.01;
      }
      (embers.uniforms.uColor.value as THREE.Color).copy(cF).multiplyScalar(2);
      bloom.strength = 0.35 + react(u, 'bloom') * 0.6 + flash * 0.4;

      // ---- The camera, with the blasts' shake.
      const view = option(u, 'view', VIEWS.length);
      const orbit = u.iCamOrbit.value as number;
      const dd = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(20, (u.iCamFov.value as number) || 45));
      if (view === 1) { camTarget.set(7.5 * dd, 1.5 + hgt, -0.6 + Math.sin(t * 0.1) * 0.8); look.set(0, 1.25, -0.8); }
      else if (view === 2) { camTarget.set(Math.sin(t * 0.15) * 1.2, 1.55 + hgt, -5.2 * dd); look.set(0, 1.55, 0); }
      else if (view === 3) { camTarget.set(1.6, 0.35 + hgt, -3.4 * dd); look.set(0, 1.85, 0); }
      else if (view === 4) { const a = t * 0.05 + orbit; camTarget.set(Math.sin(a) * 18 * dd, 9 + hgt * 4 + Math.sin(t * 0.07) * 3, Math.cos(a) * 18 * dd); look.set(0, 1.2, -4); }
      else if (view === 5) { camTarget.set(-14 * dd, 4 + hgt * 3, -26 * dd); look.set(0, 2.2, -4); }
      else { camTarget.set(0.9 + Math.sin(t * 0.13) * 0.4, 2.2 + hgt, 4.4 * dd); look.set(0, 1.4, -4); }
      // The cameras ride up with him onto the bridges.
      camTarget.y += support; look.y += support;
      camPos.lerp(camTarget, lastWall < 0 || camPos.lengthSq() === 0 ? 1 : Math.min(1, dt * 3));
      const sk = blasts.shake * (shown(u, 'shake') ? react(u, 'shake') : 0) * 0.35;
      camera.position.copy(camPos).add(tmp.set(Math.sin(now * 53) * sk, Math.sin(now * 61 + 1) * sk, 0));
      // A little sway with the gait, as a hand-held camera would.
      camera.position.y += Math.sin(phase * Math.PI * 4) * 0.025;
      camera.lookAt(look);
      camera.updateProjectionMatrix();
      sky.position.copy(camera.position);
      key.target.position.set(0, 0, -6);
      key.position.set(-30, 40, -26);

      // ---- The finish.
      const lens = shown(u, 'lens') ? react(u, 'lens') : 0;
      const nb = blasts.group.children.find((c: any) => c.isPointLight && c.intensity > 1) as THREE.PointLight | undefined;
      const src: [THREE.Vector3, THREE.Color, number][] = [
        [eyes[0].getWorldPosition(new THREE.Vector3()), cE, Math.min(1.5, ev) * (0.4 + eyeFlash)],
        [nb ? nb.position.clone() : new THREE.Vector3(), cF, nb ? Math.min(2, nb.intensity / 1500) : 0],
        [crater.position.clone(), cLv, volcanoT],
        [near[0].flame.getWorldPosition(new THREE.Vector3()), cF, fl * 0.5],
      ];
      src.forEach(([p, c, kk], i) => { shafts[i].pos.copy(p); shafts[i].color.copy(c); shafts[i].k = kk; });
      cineOpts = {
        ao: shown(u, 'ao') ? react(u, 'ao') : 0,
        focus: camera.position.distanceTo(tmp.set(0, 1.4, 0)),
        aperture: shown(u, 'focus') ? react(u, 'focus') : 0,
        lens: lens * 0.6, shafts: lens * 0.9, lights: shafts, clear: new THREE.Color(0, 0, 0),
      };
    },
    render(r, rt) {
      cinema.render(r, rt, cineOpts);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), Hh = Math.max(1, Math.floor(h));
      camera.aspect = W / Hh;
      camera.updateProjectionMatrix();
      bloom.setSize(W, Hh);
      cinema.setSize(W, Hh);
      bufH = Hh;
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  (runtime as any).seek = (d: number) => { dist = d; };
  (runtime as any).walk = { mixer, action: walk, rig, soles };
  return runtime;
}

/** The image pass: heat haze rising, a filmic curve, the grade, grain. */
const hellImage = `${imageHead}
uniform float heat_react;
uniform float heat_visible;
uniform float grade_react;
uniform float grain_react;
uniform float grain_visible;
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }
void main(){
  vec2 uv = vUv;
  // Heat haze: the air wobbling upward, strongest low in the frame.
  float hz = heat_visible * heat_react * 0.0045 * (1.2 - uv.y);
  vec2 p = uv * vec2(iResolution.x / iResolution.y, 1.0) * 9.0;
  uv += hz * vec2(hn(p + vec2(0.0, -iTime * 2.2)) - 0.5, hn(p * 1.3 + vec2(3.1, -iTime * 2.8)) - 0.5);
  vec2 d = uv - 0.5;
  float ca = 0.003 * dot(d, d) * 4.0;
  vec3 c = fxaaHDR(iChannel0, uv);
  float fr = smoothstep(0.15, 0.5, length(d));
  if (fr > 0.0) { c.r = mix(c.r, texture2D(iChannel0, uv + d * ca).r, fr); c.b = mix(c.b, texture2D(iChannel0, uv - d * ca).b, fr); }
  c = pow(aces(c * 1.1), vec3(1.0 / 2.2));
  float mode = floor(clamp(grade_react, 0.0, 1.999) * 1.5);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  if (mode > 1.5) {
    // Mono: black and white, the fire left red.
    float red = smoothstep(0.1, 0.4, c.r - max(c.g, c.b) * 0.9);
    c = mix(vec3(smoothstep(0.02, 0.9, l)), c * vec3(1.2, 0.5, 0.4), red);
  } else if (mode > 0.5) {
    // Ash: drained to grey, only the hottest light keeping its colour.
    c = mix(vec3(l), c, 0.3 + 0.7 * smoothstep(0.6, 1.0, l));
  } else {
    // Inferno: deep blacks, the reds pushed, a little teal in the shadows.
    c = c * vec3(1.05, 0.98, 0.94) + vec3(-0.01, 0.006, 0.02) * (1.0 - l);
    c = mix(c, c * c * 1.4, 0.15);
  }
  c *= 1.0 - 0.6 * smoothstep(0.35, 0.95, length(d * vec2(1.0, 0.85)) * 1.3);
  c += (grain(vUv * iResolution.xy) - 0.5) * grain_visible * grain_react * 0.1;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const bonebound: ShaderDef = {
  id: 'bonebound',
  name: 'Bonebound',
  description:
    'A scene shader: a skeleton in a spiked leather jacket walks through hell, the land coming to him: an iron gate, a lava pit, rock bridges over lava, ' +
    'the ribs of a dead giant, black mountains with lava in their valleys. The kick blows the ground up, the big hits bring meteors, the full sections wake the volcano. ' +
    'Character: "RUSTHOWL // The Bonebound Renegade" by Atahan3D; land: "Death Valley - Terrain" by artfromheath, "HELL ARENA" by 3DMAN (all CC-BY-4.0); props: Poly Haven (CC0).',
  bufferShader: sceneBuffer('Bonebound', 'scene-bonebound.ts'),
  imageShader: hellImage,
  scene: { url: 'scenes/hell.glb', setup: setupBonebound },
  palettes: [
    { name: 'Inferno', colors: { explosions: '#ff7a2a', lava: '#ff4a0a', eyes: '#ff3a10', sky: '#5a140c' } },
    { name: 'Brimstone', colors: { explosions: '#ffb03a', lava: '#ff7a10', eyes: '#ffe04a', sky: '#3a2410' } },
    { name: 'Hellfrost', colors: { explosions: '#6ac8ff', lava: '#2a8aff', eyes: '#9ae8ff', sky: '#0c1a2a' } },
    { name: 'Witchfire', colors: { explosions: '#9cff4a', lava: '#4aff2a', eyes: '#c8ff5a', sky: '#122a0c' } },
    { name: 'Blood Moon', colors: { explosions: '#ff2a3a', lava: '#d0001a', eyes: '#ff0a2a', sky: '#2a0408' } },
  ],
  elements: [
    { id: 'view', name: 'View', description: 'Behind him, beside him, in front as he comes on, low and looking up, a crane over the land, or wide on the landscape.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / VIEWS.length, canHide: false, defaultVisible: true, options: VIEWS },
    { id: 'speed', name: 'Pace', description: 'How fast he walks, from a slow menace to a march; the land comes at his pace.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: false, defaultVisible: true },
    { id: 'explosions', name: 'Explosions', description: 'The ground erupting near him on the kick: a fireball, a shockwave, glowing rocks, a flash; colour of the fire.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#ff7a2a' },
    { id: 'meteors', name: 'Meteors', description: 'Meteors falling on the big hits (the snare past 0.8), a bigger blast where they land; not more than one in 2.5 s.', defaultBand: 'sig2', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'volcano', name: 'Volcano', description: 'The volcano on the horizon waking for the full sections (the signal past 0.65, held 1.5 s): the crater flares and throws fire.', defaultBand: 'mid', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'lava', name: 'Lava', description: 'The lava in the cracks, the channels and the mountains\' valleys: its colour, and how bright; it pulses with the beat.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ff4a0a' },
    { id: 'eyes', name: 'Eyes', description: 'The coals in his sockets: colour, and how they flare with the kick.', defaultBand: 'sig1', defaultAmount: 0.6, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#ff3a10' },
    { id: 'fire', name: 'Fire Cages', description: 'The fire cages on their posts along the path, and the light they throw.', defaultBand: 'mid', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'embers', name: 'Embers', description: 'Embers rising on the hot air; more with the hats.', defaultBand: 'high', defaultAmount: 0.6, defaultLevel: 0.4, canHide: true, defaultVisible: true },
    { id: 'ash', name: 'Ash', description: 'Ash coming down.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'sky', name: 'Sky & Haze', description: 'The colour of the sky and the air, and how thick the haze.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.35, canHide: true, defaultVisible: true, defaultColor: '#5a140c' },
    { id: 'shake', name: 'Shake', description: 'How hard the blasts shake the camera.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1, canHide: true, defaultVisible: true },
    { id: 'heat', name: 'Heat Haze', description: 'The air wobbling over the ground.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'ao', name: 'Ambient Occlusion', description: 'Contact shadows where things meet. Hide it to save the graphics card some work.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1, canHide: true, defaultVisible: true },
    { id: 'focus', name: 'Depth of Field', description: 'Focus on him, the rest going soft. Off by default.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.3, canHide: true, defaultVisible: false },
    { id: 'lens', name: 'Lens', description: 'Light shafts from the fire and the blasts, lens ghosts and a streak; they flare on the kick.', defaultBand: 'sig1', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'grade', name: 'Grade', description: 'Inferno (deep blacks, hot reds), Ash (grey, only the fire in colour), or Mono (black and white, the fire left red).', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / GRADES.length, canHide: false, defaultVisible: true, options: GRADES },
    { id: 'grain', name: 'Grain', description: 'Film grain.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.4, canHide: true, defaultVisible: true },
    { id: 'bloom', name: 'Bloom', description: 'How far the fire\'s light spills; it flares with the blasts.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: false, defaultVisible: true },
  ],
};
