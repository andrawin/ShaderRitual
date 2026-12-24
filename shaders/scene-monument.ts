/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Props, materials and sky from Poly Haven (CC0, polyhaven.com); the Lada is
 * "Old Car - VAZ 2107" by Arkady Gribachev, CC-BY-4.0. Prepared by
 * tools/prep-soviet.mjs. The architecture, the goths and the rest are built here.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { bolt, hash, imageHead, linColour, makeBeams, makeGate, option, react, sceneBuffer, shown } from './scene-kit';
import {
  animateGoth, boxUV, cinemaElements, clothes, feedAudio, glowTexture, ground, loadSky, makeGoth, makeLada, makeLamp, makeRain,
  materialOf, panelBlock, sovietImage, takePart, weathered, windowUniforms, type Goth,
} from './soviet-kit';
import { Cinema, Mirror, type CinemaLight } from './soviet-cinema';

/*
 * "Monument" — a scene shader: a Soviet modernist plaza in the rain, at night.
 *
 * A giant concrete head looks out from its stepped plinth; behind it a pylon
 * rises with a red star on top. A flying-saucer congress hall squats to one
 * side; a block across the square spells ДОМ КУЛЬТУРЫ in red neon on its
 * roof, letters flickering, some dead. The granite is wet and shines, the
 * rain rings it with ripples; red flags whip on their poles. Goths dance in
 * front of the monument in the headlights of a parked Lada, a boombox on the
 * steps; two shelter under umbrellas. Searchlights sweep the cloud; lightning
 * comes down on the hard hits.
 */

const VIEWS = ['Plaza', 'Low', 'Monument', 'Crane'];
const GRADES = ['Colour', 'Cold', 'Noir'];
const SIGN = 'ДОМ КУЛЬТУРЫ';

/** A neon letter: a red glow drawn on a canvas, as a plane. */
function neonLetter(ch: string) {
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 160;
  const g = cv.getContext('2d')!;
  g.font = 'bold 128px Arial';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = '#ffffff';
  g.shadowBlur = 14;
  g.lineWidth = 9;
  g.strokeStyle = '#ffffff';
  g.strokeText(ch, 64, 84);
  const t = new THREE.CanvasTexture(cv);
  const m = new THREE.MeshBasicMaterial({ map: t, color: 0xff2020, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  return new THREE.Mesh(new THREE.PlaneGeometry(2.4, 3), m);
}

/** A five-pointed star, extruded. */
function starGeometry(r: number, depth: number) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const rr = i % 2 ? r * 0.42 : r;
    if (i) s.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else s.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, 0, -depth / 2);
}

/** A flag that waves in its vertex shader. */
function flag(color: number, windUni: { value: number }, timeUni: { value: number }) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windUni;
    sh.uniforms.uT = timeUni;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;\nuniform float uT;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float along = uv.x;
        float amp = along * (0.25 + uWind * 0.6);
        transformed.z += sin(along * 7.0 - uT * (3.0 + uWind * 6.0) + uv.y * 2.0) * amp;
        transformed.y -= along * along * 0.4 * (1.0 - min(1.0, uWind));`);
  };
  m.customProgramCacheKey = () => 'flag';
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.2, 24, 8).translate(1.8, 0, 0), m);
  mesh.castShadow = true;
  return mesh;
}

function setupMonument(root: THREE.Object3D, renderer: THREE.WebGLRenderer): SceneRuntime {
  const scene = new THREE.Scene();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const glow = glowTexture();

  const granite = materialOf(root, 'granite_tile_04', 0x9a9a98);
  const facade = materialOf(root, 'concrete_tile_facade', 0xb0aca4);
  const panels = materialOf(root, 'concrete_panels', 0xa8a49c);
  const raw = materialOf(root, 'concrete_wall_006', 0x9c988f);
  for (const m of [facade, panels, raw]) weathered(m);
  const cl = clothes(root);
  const mirror = new Mirror(0);

  // The plaza: wet granite, ringed by the rain.
  const wetUni = { uWet: { value: 0.8 }, uRipple: { value: 0.5 }, uT: { value: 0 }, tRefl: { value: mirror.target.texture }, uTexMat: { value: mirror.textureMatrix } };
  granite.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, wetUni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP;\nvarying vec4 vRefl;\nuniform mat4 uTexMat;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRefl = uTexMat * vec4(vWP, 1.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP;
        varying vec4 vRefl;
        uniform sampler2D tRefl;
        uniform float uWet;
        uniform float uRipple;
        uniform float uT;
        float rh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        // Rings spreading where drops land: one drop per half-metre cell, each
        // on its own clock.
        vec2 ripples(vec2 p){
          vec2 acc = vec2(0.0);
          for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 c = floor(p) + vec2(float(i), float(j));
            vec2 o = c + vec2(rh(c), rh(c + 7.1));
            float ph = fract(uT * (0.7 + rh(c + 3.3) * 0.6) + rh(c + 9.9));
            vec2 d = p - o;
            float r = length(d);
            float ring = sin((r - ph * 1.2) * 28.0) * smoothstep(0.0, 0.1, ph * 1.2 - r + 0.12) * (1.0 - ph) * smoothstep(0.6, 0.0, r);
            acc += d / max(r, 1e-3) * ring;
          }
          return acc;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Wet: the stone goes nearly glossy, darker; puddles in the low tiles.
        float puddle = smoothstep(0.45, 0.7, rh(floor(vWP.xz * 0.25)) * 0.6 + 0.3);
        roughnessFactor = mix(roughnessFactor, 0.12, uWet * (0.6 + 0.4 * puddle));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 rpOff = ripples(vWP.xz * 2.0) * uRipple * uWet * 0.35;
        normal = normalize(normal + (viewMatrix * vec4(rpOff.x, 0.0, rpOff.y, 0.0)).xyz);`)
      .replace('#include <opaque_fragment>', `
        {
          // The mirror: the square reflected in the wet stone, broken up by
          // the ripples, strongest in the puddles and at grazing angles.
          vec4 ruv = vRefl;
          ruv.xy += rpOff * 0.5 * ruv.w;
          vec3 refl = texture2DProj(tRefl, ruv).rgb;
          float fres = 0.15 + 0.85 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
          outgoingLight += refl * uWet * (0.3 + 0.7 * puddle) * fres;
        }
        #include <opaque_fragment>`)
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 1.0 - uWet * 0.45;');
  };
  granite.customProgramCacheKey = () => 'wet-granite';
  const plaza = new THREE.Mesh(ground(400, 400, 1.3, 1), granite);
  plaza.receiveShadow = true;
  scene.add(plaza);

  // The monument: stepped plinth, pylon with its star, the head.
  const monument = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const w = 22 - i * 4, h = 0.6 + (i === 3 ? 3.2 : 0);
    const step = new THREE.Mesh(boxUV(new THREE.BoxGeometry(w, h, w * 0.7), 2), raw);
    step.position.y = i * 0.6 + h / 2;
    step.castShadow = step.receiveShadow = true;
    monument.add(step);
  }
  const pylon = new THREE.Mesh(boxUV(new THREE.CylinderGeometry(2.2, 4.2, 46, 4, 1), 3), facade);
  pylon.rotation.y = Math.PI / 4;
  pylon.position.set(0, 23, -7);
  pylon.castShadow = true;
  monument.add(pylon);
  const starMat = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1010, emissiveIntensity: 2, roughness: 0.4, metalness: 0.5 });
  const star = new THREE.Mesh(starGeometry(3.2, 0.8), starMat);
  star.position.set(0, 49.5, -7);
  monument.add(star);
  const starLight = new THREE.PointLight(0xff1010, 0, 40, 1.6);
  starLight.position.set(0, 49, -5);
  monument.add(starLight);
  const bust = takePart(root, 'M:marble_bust_01', 30);
  if (bust) {
    // In weathered concrete, not marble.
    bust.traverse((o: any) => { if (o.isMesh) { const m = raw.clone(); m.color.set(0x5a5650); o.material = m; } });
    bust.position.set(0, 4.4, -1.5);
    monument.add(bust);
  }
  monument.position.set(0, 0, -30);
  scene.add(monument);

  // The congress hall: a saucer on a drum, off to the left.
  const hall = new THREE.Group();
  const drum = new THREE.Mesh(boxUV(new THREE.CylinderGeometry(16, 18, 9, 48, 1), 3), panels);
  drum.position.y = 4.5;
  const saucer = new THREE.Mesh(new THREE.CylinderGeometry(26, 15, 6, 64, 1), raw);
  saucer.position.y = 12;
  const lid = new THREE.Mesh(new THREE.SphereGeometry(16, 48, 12, 0, Math.PI * 2, 0, Math.PI / 2.6), raw);
  lid.position.y = 13.5;
  lid.scale.y = 0.45;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(26.05, 26.05, 1.2, 64, 1, true), new THREE.MeshBasicMaterial({ color: 0xffb060 }));
  band.position.y = 13.2;
  for (const m of [drum, saucer, lid]) { m.castShadow = m.receiveShadow = true; }
  hall.add(drum, saucer, lid, band);
  const tower = new THREE.Mesh(boxUV(new THREE.BoxGeometry(5, 60, 5), 3), facade);
  tower.position.set(22, 30, 6);
  tower.castShadow = true;
  hall.add(tower);
  const star2 = new THREE.Mesh(starGeometry(2.6, 0.6), starMat);
  star2.position.set(22, 62, 6);
  hall.add(star2);
  hall.position.set(-70, 0, -50);
  hall.rotation.y = 0.5;
  scene.add(hall);

  // The house of culture across the square, its sign on the roof.
  const wu = windowUniforms();
  const lampModel = takePart(root, 'M:industrial_wall_lamp', 1);
  const dk = panelBlock({ cols: 16, floors: 7, concrete: panels, uniforms: wu, seed: 7, lamp: lampModel });
  dk.position.set(45, 0, -38);
  dk.rotation.y = -0.6;
  scene.add(dk);
  const letters: THREE.Mesh[] = [];
  const sign = new THREE.Group();
  [...SIGN].forEach((ch, i) => {
    if (ch === ' ') return;
    const l = neonLetter(ch);
    l.position.set((i - (SIGN.length - 1) / 2) * 2.3, 0, 0);
    sign.add(l);
    letters.push(l);
  });
  sign.position.set(0, 7 * 2.8 + 0.6 + 2.6, 6.3);
  dk.add(sign);
  const signLight = new THREE.PointLight(0xff2020, 0, 45, 1.5);
  signLight.position.set(0, 20, 10);
  dk.add(signLight);
  // More blocks behind, in the rain.
  for (let i = 0; i < 7; i++) {
    const b = panelBlock({ cols: 10 + Math.floor(hash(i) * 10), floors: 9 + (i % 3) * 4, concrete: panels, uniforms: wu, seed: 20 + i });
    const a = -0.4 + i * 0.35;
    b.position.set(Math.sin(a) * 160, 0, -Math.cos(a) * 160 - 20);
    b.rotation.y = -a;
    scene.add(b);
  }

  // Flags, lamps, props.
  const windUni = { value: 0.4 }, timeUni = { value: 0 };
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3c3e, roughness: 0.5, metalness: 0.8 });
  for (const x of [-16, -8, 8, 16]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 14, 8), poleMat);
    pole.position.set(x, 7, -16);
    const f = flag(0xb00000, windUni, timeUni);
    f.position.set(x, 12.6, -16);
    scene.add(pole, f);
  }
  const lamps: ReturnType<typeof makeLamp>[] = [];
  for (const [x, z, ry, sh] of [[-24, -10, 0.6, 0], [24, -10, -0.6, 1], [-24, 18, 2.4, 0], [24, 18, -2.4, 0], [0, 30, Math.PI, 0]] as const) {
    const l = makeLamp(raw, glow, !!sh);
    l.g.position.set(x, 0, z);
    l.g.rotation.y = ry;
    scene.add(l.g);
    lamps.push(l);
  }
  const put = (name: string, x: number, z: number, ry = 0, s = 1) => {
    const o = takePart(root, name, s);
    if (!o) return null;
    o.position.set(x, 0, z);
    o.rotation.y = ry;
    scene.add(o);
    return o;
  };
  put('M:concrete_road_barrier_02', 28, 6, 0.3);
  put('M:metal_trash_can', -27, 2, 1.1);
  put('M:Barrel_01', 27, 9, 0);
  const box = put('M:boombox', 1.5, -21.8, 0.1, 1.2);
  if (box) box.position.y = 0.6;
  const poleA = takePart(root, 'M:pole_a', 1.4);
  if (poleA) for (let i = 0; i < 4; i++) { const p = i ? poleA.clone() : poleA; p.position.set(60 + i * 24, 0, 30 - i * 10); scene.add(p); }

  // The goths: five dancing at the steps, two under umbrellas, two by the car.
  const goths: Goth[] = [];
  const goth = (x: number, z: number, fx: number, fz: number, opts: { umbrella?: boolean; smoke?: boolean } = {}) => {
    const gg = makeGoth(goths.length * 1.9 + 0.7, glow, { ...opts, clothes: cl });
    gg.g.position.set(x, 0, z);
    gg.g.rotation.y = Math.atan2(fx - x, fz - z);
    scene.add(gg.g);
    goths.push(gg);
  };
  for (let i = 0; i < 5; i++) goth(-3.5 + i * 1.7 + (hash(i) - 0.5), -15 + (hash(i * 3) - 0.5) * 2, 0, 0, { umbrella: i === 1 || i === 4 });
  goth(9.5, 4, 12, 8, { smoke: true });
  goth(10.6, 3.2, 12, 8);

  // The Lada, its lights on the dancers.
  const lada = makeLada(root, glow, 0x3a0a0a);
  const headSpots: THREE.SpotLight[] = [];
  if (lada) {
    // Off to the side, angled in at the dancers.
    lada.car.position.set(12, 0, -6);
    lada.car.rotation.y = 0.93;
    scene.add(lada.car);
    for (const h of lada.heads) {
      const s = new THREE.SpotLight(0xffffff, 0, 45, 0.35, 0.6, 1.4);
      s.position.copy(h.position);
      s.target.position.copy(h.position).add(new THREE.Vector3(0, -0.4, 14));
      lada.car.add(s, s.target);
      headSpots.push(s);
    }
  }

  // Searchlights from behind the monument, and the lightning.
  const searchGeo = new THREE.ConeGeometry(7, 400, 24, 1, true).translate(0, -200, 0).rotateX(Math.PI);
  const searchMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const searches = [-40, -10, 30].map((x) => { const m = new THREE.Mesh(searchGeo, searchMat); m.position.set(x, 0, -90); scene.add(m); return m; });
  const bolts = makeBeams(30, 0.6, 3.5);
  scene.add(bolts.group);
  const boltPts = Array.from({ length: 31 }, () => new THREE.Vector3());

  const rain = makeRain(9000);
  scene.add(rain.lines);
  const hemi = new THREE.HemisphereLight(0x7a88a8, 0x14100c, 0.35);
  scene.add(hemi);
  scene.background = new THREE.Color(0x0a0a10);
  scene.fog = new THREE.FogExp2(0x0a0a10, 0.01);
  // Low: the sky photo is full of street lights, which the wet stone would
  // smear white across the square; the mirror gives the real reflections.
  loadSky('scenes/hdri/modern_buildings_night_1k.hdr', renderer, scene, 0.12);

  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 1500);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 0.8);
  const cinema = new Cinema(scene, camera);
  cinema.collectGlows();
  const shafts: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  let cineOpts = { ao: 1, focus: 20, aperture: 0, lens: 0, shafts: 0, lights: shafts, clear: new THREE.Color() };
  const tmpV = new THREE.Vector3();
  const cN = new THREE.Color(), cS = new THREE.Color(), cR = new THREE.Color(), cL = new THREE.Color(), cH = new THREE.Color(), cC = new THREE.Color(), cB = new THREE.Color();
  const look = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  let lastWall = -1, pulse = 0, lastBeat = -1, flash = 0, beam = 0, strikeAt = -10;
  const neonGate = makeGate(0.8, 0.06), thunderGate = makeGate(0.75, 0.05), searchGate = makeGate(0.65, 1.5), headGate = makeGate(0.85, 0.08);
  let neonRises = 0, thunderRises = 0, headRises = 0, neonFlash = 0;
  const dead = letters.map((_, i) => hash(i * 4.4) < 0.15);

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const now = performance.now() / 1000;
      const wdt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      const beatF = u.iBeat.value as number;
      if (Math.floor(beatF) !== lastBeat) { lastBeat = Math.floor(beatF); pulse = 1; }
      pulse *= Math.exp(-wdt * 6);
      linColour(u.neon_color.value, cN);
      linColour(u.star_color.value, cS);
      linColour(u.searchlights_color.value, cR);
      linColour(u.lamps_color.value, cL);
      linColour(u.haze_color.value, cH);
      linColour(u.car_color.value, cC);
      linColour(u.lightning_color.value, cB);

      // Neon: steady glow, flaring on the kick; a few letters dead or dying.
      const nv = shown(u, 'neon') ? react(u, 'neon') : 0;
      neonGate.update(nv);
      if (neonGate.rises !== neonRises) { neonRises = neonGate.rises; neonFlash = 1; }
      neonFlash *= Math.exp(-wdt * 8);
      letters.forEach((l, i) => {
        const k = Math.floor(now * (6 + i));
        const on = dead[i] ? (hash(k * 1.7 + i) > 0.8 ? 0.6 : 0.03) : hash(k * 0.9 + i * 3.1) > 0.03 ? 1 : 0.2;
        (l.material as THREE.MeshBasicMaterial).color.copy(cN).multiplyScalar(Math.min(1.3, nv) * on * (1.4 + neonFlash * 1.5));
      });
      signLight.color.copy(cN);
      signLight.intensity = Math.min(1.3, nv) * (80 + neonFlash * 120);

      // The star, breathing with the low end.
      const sv = shown(u, 'star') ? react(u, 'star') : 0;
      starMat.emissive.copy(cS);
      starMat.emissiveIntensity = sv * (1.5 + pulse * 1.5);
      starLight.color.copy(cS);
      starLight.intensity = sv * 120;
      wu.uTime.value = now;
      wu.uLit.value = 0.3;
      wu.uVU.value = shown(u, 'meter') ? Math.min(1, react(u, 'meter')) : 0;
      (wu.uBands.value as THREE.Vector4).set(0.5 + 0.5 * Math.sin(now * 2), 0.5 + 0.5 * Math.sin(now * 2.7), 0.5 + 0.5 * Math.sin(now * 3.3), pulse);
      feedAudio(u, wu);
      (wu.uFog.value as THREE.Color).copy(cH);
      wu.uFogD.value = (scene.fog as THREE.FogExp2).density;

      // Lamps.
      const lv = shown(u, 'lamps') ? react(u, 'lamps') : 0;
      const rv = shown(u, 'rain') ? react(u, 'rain') : 0;
      lamps.forEach((l, i) => {
        const on = hash(Math.floor(now * (4 + i * 2)) * 1.3 + i) > 0.05 ? 1 : 0.15;
        l.light.color.copy(cL);
        l.light.intensity = lv * on * 80;
        (l.bulb.material as THREE.SpriteMaterial).color.copy(cL).multiplyScalar(lv * on * 1.1);
        (l.cone.material as THREE.MeshBasicMaterial).color.copy(cL);
        (l.cone.material as THREE.MeshBasicMaterial).opacity = lv * on * (0.005 + rv * 0.012);
      });

      // Rain on the stone.
      rain.uniforms.uTime.value = now;
      rain.uniforms.uCenter.value.copy(camera.position);
      const wv = shown(u, 'flags') ? react(u, 'flags') : 0;
      rain.uniforms.uVel.value.set(-wv * 5, -18, wv * 1.5);
      rain.uniforms.uColor.value.copy(cL).lerp(new THREE.Color(0.7, 0.75, 0.9), 0.6).multiplyScalar(0.35);
      rain.uniforms.uAmount.value = Math.min(1.5, rv);
      rain.lines.visible = rv > 0.02;
      wetUni.uT.value = now;
      wetUni.uWet.value = Math.min(1, 0.35 + rv * 0.8);
      wetUni.uRipple.value = Math.min(1.5, rv);
      windUni.value = wv;
      timeUni.value = now;

      // Searchlights, up for the full sections.
      const srv = shown(u, 'searchlights') ? react(u, 'searchlights') : 0;
      const sOn = searchGate.update(srv);
      searchMat.color.copy(cR);
      searchMat.opacity = sOn * 0.07;
      searches.forEach((m, i) => {
        m.rotation.set(-0.15 - 0.25 * Math.sin(now * 0.27 + i * 2), 0, 0.45 * Math.sin(now * (0.2 + i * 0.06) + i));
        m.visible = sOn > 0.01;
      });

      // Lightning on the hard hits, not more than one in 6 s.
      const lgv = shown(u, 'lightning') ? react(u, 'lightning') : 0;
      thunderGate.update(lgv);
      if (thunderGate.rises !== thunderRises) {
        thunderRises = thunderGate.rises;
        if (now - strikeAt > 6) { strikeAt = now; flash = 1; }
      }
      flash *= Math.exp(-wdt * 7);
      const fl = flash * (hash(Math.floor(now * 24)) > 0.3 ? 1 : 0.3);
      hemi.intensity = 0.35 + fl * 4;
      hemi.color.copy(cB);
      if (now - strikeAt < 0.45) {
        a.set(-40 + hash(strikeAt) * 120, 260, -160);
        b.set(a.x + 30, 0, -150);
        bolt(a, b, strikeAt, now, 0.0001, 0.12, boltPts);
        for (let i = 0; i < 30; i++) bolts.set(i, boltPts[i], boltPts[i + 1], cB, fl * 3);
        bolts.done();
      }
      bolts.group.visible = now - strikeAt < 0.45;

      // The goths dance.
      const dance = shown(u, 'goths') ? react(u, 'goths') : 0;
      for (const m of goths) { m.g.visible = shown(u, 'goths'); animateGoth(m, t, beatF, pulse, dance); }

      // The Lada's lights.
      const cv = shown(u, 'car') ? react(u, 'car') : 0;
      headGate.update(cv);
      if (headGate.rises !== headRises) { headRises = headGate.rises; beam = 1; }
      beam *= Math.exp(-wdt * 5);
      if (lada) {
        for (const h of lada.heads) { (h.material as THREE.SpriteMaterial).color.copy(cC).multiplyScalar(Math.min(1.2, cv) * (0.6 + beam)); h.scale.setScalar(0.45 + beam * 0.4); }
        for (const tl of lada.tails) (tl.material as THREE.SpriteMaterial).color.setRGB(1, 0, 0).multiplyScalar(Math.min(1, cv) * 0.9);
        for (const s of headSpots) { s.color.copy(cC); s.intensity = Math.min(1.2, cv) * 45 * (1 + beam); }
      }

      const fog = scene.fog as THREE.FogExp2;
      fog.color.copy(cH);
      fog.density = shown(u, 'haze') ? 0.004 + react(u, 'haze') * 0.025 + rv * 0.004 : 0.002;
      (scene.background as THREE.Color).copy(cH).lerp(cB, Math.min(1, fl * 0.5));
      bloom.strength = 0.12 + react(u, 'bloom') * 0.4 + fl * 0.3;

      // The camera.
      const view = option(u, 'view', VIEWS.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(25, (u.iCamFov.value as number) || 50));
      if (view === 1) {
        // Low, near the wet stone, the dancers against the monument.
        camera.position.set(Math.sin(t * 0.06 + orbit) * 6, 0.45 + hgt, 2 * dist);
        look.set(0, 3, -20);
      } else if (view === 2) {
        // Looking up at the head.
        camera.position.set(Math.sin(t * 0.05 + orbit) * 9, 1.6 + hgt, -12 * dist);
        look.set(0, 16, -32);
      } else if (view === 3) {
        // A crane shot, rising and falling across the square.
        const a2 = t * 0.03 + orbit;
        camera.position.set(Math.sin(a2) * 55 * dist, 14 + Math.sin(t * 0.07) * 8 + hgt * 10, Math.cos(a2) * 40 * dist);
        look.set(0, 8, -25);
      } else {
        const a2 = t * 0.035 + orbit;
        camera.position.set(Math.sin(a2) * 32 * dist, 5 + hgt * 5, 14 + Math.cos(a2) * 16 * dist);
        look.set(0, 6, -20);
      }
      camera.lookAt(look);
      camera.updateProjectionMatrix();

      // The finish: occlusion, focus on what the view looks at, the lens.
      const lens = shown(u, 'lens') ? react(u, 'lens') : 0;
      const sources: [THREE.Vector3, THREE.Color, number][] = [
        [star.getWorldPosition(tmpV).clone(), cS, sv * 0.8],
        [signLight.getWorldPosition(tmpV).clone(), cN, Math.min(1.3, nv) * (0.6 + neonFlash)],
        [lada ? lada.heads[0].getWorldPosition(tmpV).clone() : tmpV.clone(), cC, lada ? Math.min(1.2, cv) * (0.6 + beam) : 0],
        [lamps[1].bulb.getWorldPosition(tmpV).clone(), cL, lv * 0.8],
      ];
      sources.forEach(([p, c, k], i) => { shafts[i].pos.copy(p); shafts[i].color.copy(c); shafts[i].k = k; });
      cineOpts = {
        ao: shown(u, 'ao') ? react(u, 'ao') : 0,
        focus: camera.position.distanceTo(look),
        aperture: shown(u, 'focus') ? react(u, 'focus') : 0,
        lens: lens * 0.6, shafts: lens * 0.6, lights: shafts, clear: (scene.background as THREE.Color).clone(),
      };
    },
    render(r, rt) {
      mirror.update(r, scene, camera, [plaza, rain.lines], scene.background as THREE.Color);
      cinema.render(r, rt, cineOpts);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      bloom.setSize(W, H);
      cinema.setSize(W, H);
      mirror.setSize(W, H);
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  return runtime;
}

export const monument: ShaderDef = {
  id: 'monument',
  name: 'Monument',
  description:
    'A scene shader: a Soviet modernist plaza in the rain at night. A giant concrete head under a red star, a saucer congress hall, ДОМ КУЛЬТУРЫ in red neon, ' +
    'wet granite rippling with rain, goths dancing in a Lada\'s headlights, searchlights and lightning. Props and sky: Poly Haven (CC0). Car: "Old Car - VAZ 2107" by Arkady Gribachev, CC-BY-4.0.',
  bufferShader: sceneBuffer('Monument', 'scene-monument.ts'),
  imageShader: sovietImage(imageHead),
  scene: { url: 'scenes/monument.glb', setup: setupMonument },
  palettes: [
    { name: 'Red Star', colors: { neon: '#ff2020', star: '#ff1010', searchlights: '#cfe0ff', lamps: '#ffb070', lightning: '#d8e4ff', car: '#fff0d0', haze: '#0e0c14' } },
    { name: 'Cold Wave', colors: { neon: '#4ad8ff', star: '#ff2040', searchlights: '#e0f0ff', lamps: '#c8e4ff', lightning: '#ffffff', car: '#e8f4ff', haze: '#080e16' } },
    { name: 'Gothic', colors: { neon: '#c01040', star: '#900010', searchlights: '#e8e0ff', lamps: '#d8c8ff', lightning: '#e0d8ff', car: '#f0e8ff', haze: '#0c0812' } },
    { name: 'Agitprop', colors: { neon: '#ffd21a', star: '#ff2a1a', searchlights: '#fff0c0', lamps: '#ffb347', lightning: '#fff8e0', car: '#fff0c8', haze: '#140c06' } },
    { name: 'Acid Rain', colors: { neon: '#9cff1a', star: '#ff2a6a', searchlights: '#c8ffd8', lamps: '#b6ff7a', lightning: '#e0ffc0', car: '#f0ffe8', haze: '#08120a' } },
  ],
  elements: [
    { id: 'view', name: 'View', description: 'Circle the plaza, crouch by the wet stone, look up at the head, or ride a crane across the square.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / VIEWS.length, canHide: false, defaultVisible: true, options: VIEWS },
    { id: 'neon', name: 'Neon Sign', description: 'ДОМ КУЛЬТУРЫ in neon on the roof: colour and glow; it flares on the hard kicks. Some letters are dead, some dying.', defaultBand: 'sig1', defaultAmount: 0.5, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ff2020' },
    { id: 'star', name: 'Red Star', description: 'The stars on the pylon and the tower, breathing with the low end.', defaultBand: 'low', defaultAmount: 0.5, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#ff1010' },
    { id: 'meter', name: 'Block Meter', description: 'The house of culture\'s windows as a spectrum analyser, low on the left, lit from the ground up.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'searchlights', name: 'Searchlights', description: 'Searchlights sweeping the cloud from behind the monument, up for the full sections (the signal past 0.65, held a second and a half).', defaultBand: 'mid', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#cfe0ff' },
    { id: 'lightning', name: 'Lightning', description: 'Lightning behind the blocks and the sky flashing, on the hard hits; not more than one in six seconds.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#d8e4ff' },
    { id: 'rain', name: 'Rain', description: 'How hard it rains; the granite goes wet and ripples. More with the hats.', defaultBand: 'high', defaultAmount: 0.6, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'goths', name: 'Goths', description: 'The dancers at the steps: from standing to swaying, nodding and swinging with the beat.', defaultBand: 'low', defaultAmount: 0.5, defaultLevel: 0.45, canHide: true, defaultVisible: true },
    { id: 'car', name: 'Lada', description: 'The Lada\'s headlights on the dancers; full beam on the hard kicks.', defaultBand: 'sig1', defaultAmount: 0.5, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#fff0d0' },
    { id: 'lamps', name: 'Street Lamps', description: 'Lamps round the square, stuttering.', defaultBand: 'mid', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ffb070' },
    { id: 'flags', name: 'Flags & Wind', description: 'How hard the wind whips the flags and slants the rain.', defaultBand: 'mid', defaultAmount: 0.5, defaultLevel: 0.3, canHide: false, defaultVisible: true },
    { id: 'haze', name: 'Haze', description: 'The air: its colour and how thick.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.3, canHide: true, defaultVisible: true, defaultColor: '#0e0c14' },
    ...cinemaElements(),
    { id: 'grade', name: 'Grade', description: 'Colour, Cold (drained, blue in the shadows), or Noir (black and white, hard).', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / GRADES.length, canHide: false, defaultVisible: true, options: GRADES },
    { id: 'grain', name: 'Grain', description: 'Film grain.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills; it flares with the lightning.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: false, defaultVisible: true },
  ],
};
