/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Models: "animal company - Megalodon Dead End Control Room" by Romeo rios vr
 * (rrios2027), CC-BY-4.0, and a server room from Five Nights at Freddy's:
 * Security Breach (Steel Wool Studios), ripped to Sketchfab; it is not
 * redistributed with this repo. Put together by tools/prep-gut-farm.py.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { Walker, beatPulse, hash, imageHead, linColour, makeMotes, option, react, sceneBuffer, shown } from './scene-kit';
import PATH from './gut-farm-path.json';

/*
 * "Gut Farm" — Leviathan, further in. Past the dead end the corridor comes
 * out through a roller door into a server hall, and the carcass has got
 * there first: blood pooled on the floor and run down the walls, guts and
 * bones dragged between the racks, the ceiling torn open to the dark, the
 * same alarm lamps chasing all the way round. On the first server island a
 * big screen plays whatever video clip is loaded.
 *
 * Elements:
 *   route   -> Walk (the hall, through the door, round the carcass and back),
 *              Screen (in front of the big screen), Ribs (on the carcass deck
 *              looking up), Overseer (high over the carcass)
 *   screen  -> the uploaded clip on the island's screen: brightness; it tears
 *              on the beat. Without a clip, dead static.
 *   alarm   -> emergency lamps all along the walk, chasing; slam on the kick
 *   flesh   -> the carcass, the dragged guts and the wet blood glowing on a
 *              heartbeat
 *   gore    -> how far the hall has gone: grime, rust and blood, and the
 *              blood's colour
 *   lamps   -> the hall's dying lights: they stutter and die back
 *   servers -> rack lights, here and in the carcass
 *   board   -> the carcass's whiteboards, written with the Text feature
 *   spores  -> motes drifting through both rooms
 *   haze    -> fog colour and density
 *   bloom   -> how far the light spills
 */

const ROUTES = ['Walk', 'Screen', 'Ribs', 'Overseer'];

/** Where the carcass sits: Leviathan's own coordinates into the hall's. */
const LEV = new THREE.Matrix4()
  .makeTranslation(15.73, 3.36, 29.73)
  .multiply(new THREE.Matrix4().makeRotationY((135 * Math.PI) / 180));
const lev = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(LEV);

const HALL_FLOOR = 0.36;
const DECK = -4.09 + 3.36;
/** The big screen: centre, and the way it faces. */
const SCREEN_C = new THREE.Vector3(2.485, 1.76, 8.5);
const SCREEN_ASPECT = 3.27 / 2.48;

/* Grime, rust and blood for every surface of the hall, from world position. */
const GORE_COMMON = /* glsl */ `
uniform float uGore;
uniform vec3 uBlood;
uniform float uBleed;
varying vec3 vGW;
varying vec3 vGN;
float goreWet = 0.0;
float gh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gn(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gh(i), gh(i + vec3(1,0,0)), f.x), mix(gh(i + vec3(0,1,0)), gh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(gh(i + vec3(0,0,1)), gh(i + vec3(1,0,1)), f.x), mix(gh(i + vec3(0,1,1)), gh(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float gfbm(vec3 p){ float a = 0.5, s = 0.0; for(int i = 0; i < 4; i++){ s += a * gn(p); p *= 2.03; a *= 0.5; } return s; }
`;
const GORE_FRAGMENT = /* glsl */ `
{
  float g = clamp(uGore, 0.0, 2.0);
  vec3 wp = vGW;
  vec3 wn = normalize(vGN);
  float k = min(1.0, g);
  // Grime and rust: the clean white and teal drained to a dirty grey-brown.
  float grime = gfbm(wp * 0.8);
  float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  vec3 dirty = vec3(lum) * vec3(0.82, 0.75, 0.68);
  dirty = mix(dirty, vec3(0.30, 0.14, 0.06) * (0.4 + lum), smoothstep(0.52, 0.72, gfbm(wp * 1.7 + 3.1)) * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, dirty, 0.8 * k);
  diffuseColor.rgb *= mix(1.0, 0.25 + 0.6 * grime, k);
  // Soot rising off the floor.
  float h = wp.y - ${HALL_FLOOR.toFixed(2)};
  diffuseColor.rgb *= mix(1.0, 0.4 + 0.6 * smoothstep(0.0, 1.8, h + (grime - 0.5)), k);
  // Blood: pools on anything facing up, runs down anything standing.
  float up = smoothstep(0.55, 0.9, wn.y);
  float side = 1.0 - abs(wn.y);
  float lo = 0.66 - 0.12 * max(0.0, g - 0.5);
  float pool = smoothstep(lo, lo + 0.03, gfbm(vec3(wp.xz * 0.22, 1.7)) + 0.16 * gn(vec3(wp.xz * 2.6, 0.0))) * up;
  float runs = smoothstep(0.62, 0.7, gn(vec3((wp.x + wp.z) * 7.0, wp.y * 0.16, 3.0)))
             * smoothstep(0.42, 0.6, gfbm(wp * 0.35 + 9.0)) * side;
  float spat = smoothstep(0.76, 0.8, gn(wp * 9.0)) * smoothstep(0.48, 0.62, gfbm(wp * 0.5 + 4.0));
  float blood = clamp((pool + runs * 0.9 + spat * 0.8) * min(1.0, g * 1.25), 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, uBlood * (0.35 + 0.45 * gn(wp * 6.0)), blood);
  goreWet = blood;
}
`;

function setupGutFarm(root: THREE.Object3D): SceneRuntime {
  const scene = new THREE.Scene();
  scene.add(root);
  root.updateMatrixWorld(true);

  const blankTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  blankTex.needsUpdate = true;
  const gore = {
    uGore: { value: 1 },
    uBlood: { value: new THREE.Color() },
    uBleed: { value: 0 },
  };
  const board = {
    uBoardText: { value: blankTex as THREE.Texture },
    uBoardOn: { value: 0 },
    uInk: { value: new THREE.Color() },
    uInkGlow: { value: 0 },
  };
  const scr = {
    uVid: { value: blankTex as THREE.Texture },
    uVidOn: { value: 0 },
    uVidAspect: { value: 16 / 9 },
    uScreen: { value: 0 },
    uTear: { value: 0 },
    uScrTime: { value: 0 },
  };
  const flesh: THREE.MeshStandardMaterial[] = [];
  const blink: THREE.MeshStandardMaterial[] = [];
  const lamps: THREE.MeshStandardMaterial[] = [];
  const seen = new Set<THREE.Material>();

  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const name = m.name || '';
    if (name === 'LensFlare' || name === 'M_LightRays001') {
      o.visible = false;
      return;
    }
    if (seen.has(m)) return;
    seen.add(m);
    m.envMapIntensity = 0;
    m.roughness = Math.max(m.roughness ?? 1, 0.7);
    m.metalness = Math.min(m.metalness ?? 0, 0.3);

    if (name === 'BigScreen') {
      // A dark glass panel; the clip comes through as its own light.
      m.color.setRGB(0.01, 0.01, 0.012);
      m.roughness = 0.35;
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, scr);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vScrUv;')
          .replace('#include <uv_vertex>', '#include <uv_vertex>\nvScrUv = uv;');
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
uniform sampler2D uVid; uniform float uVidOn; uniform float uVidAspect;
uniform float uScreen; uniform float uTear; uniform float uScrTime;
varying vec2 vScrUv;
float sh(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
          )
          .replace(
            '#include <emissivemap_fragment>',
            `#include <emissivemap_fragment>
{
  vec2 uv = vScrUv;
  // Tears: bands of the picture knocked sideways, on the beat.
  float band = floor(uv.y * 48.0);
  float tear = step(1.0 - 0.12 * uTear, sh(vec2(band, floor(uScrTime * 18.0))));
  uv.x += tear * (sh(vec2(band, 3.0)) - 0.5) * 0.12;
  // The clip, letterboxed into the panel.
  float pa = ${SCREEN_ASPECT.toFixed(4)};
  vec2 s = uVidAspect > pa ? vec2(1.0, pa / uVidAspect) : vec2(uVidAspect / pa, 1.0);
  vec2 q = (uv - 0.5) / s + 0.5;
  float inside = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
  vec3 c;
  if(uVidOn > 0.5){
    c = texture2D(uVid, q).rgb * inside;
    // Split the channels where it tore.
    c.r = mix(c.r, texture2D(uVid, q + vec2(0.012, 0.0)).r * inside, tear);
  } else {
    // No clip: dead static with a slow roll.
    float n = sh(floor(vScrUv * vec2(160.0, 120.0)) + floor(uScrTime * 24.0));
    float roll = smoothstep(0.0, 0.04, abs(fract(vScrUv.y - uScrTime * 0.15) - 0.5));
    c = vec3(n * 0.16 * roll);
  }
  c *= 0.82 + 0.18 * sin(vScrUv.y * 900.0);
  c *= 0.94 + 0.06 * sh(vec2(floor(uScrTime * 30.0), 1.0));
  totalEmissiveRadiance += c * uScreen;
}`,
          );
      };
      m.customProgramCacheKey = () => 'gutfarm-screen';
      return;
    }

    if (name.startsWith('Hall_')) {
      // The hall, gone the way of the carcass.
      m.roughness = Math.max(m.roughness ?? 1, 0.8);
      m.metalness = Math.min(m.metalness ?? 0, 0.15);
      const glow = /Lamp|SimpleEm|emisisve|Emissive/.test(name);
      if (glow) {
        m.emissiveMap = m.map ?? null;
        m.emissive = new THREE.Color(0, 0, 0);
        lamps.push(m);
      }
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, gore);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vGW;\nvarying vec3 vGN;')
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvGN = normalize(mat3(modelMatrix) * objectNormal);',
          );
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\n' + GORE_COMMON)
          .replace('#include <map_fragment>', glow ? '#include <map_fragment>' : '#include <map_fragment>\n' + GORE_FRAGMENT)
          .replace(
            '#include <roughnessmap_fragment>',
            '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.22, goreWet);',
          )
          .replace(
            '#include <emissivemap_fragment>',
            '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uBlood * goreWet * uBleed;',
          );
      };
      m.customProgramCacheKey = () => (glow ? 'gutfarm-hall-lamp' : 'gutfarm-hall');
      return;
    }

    // The carcass, as Leviathan has it.
    if (m.map) {
      m.map.magFilter = THREE.NearestFilter;
      m.map.needsUpdate = true;
    }
    if (/Whiteboard/.test(name)) {
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, board);
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            '#include <common>\nuniform sampler2D uBoardText;\nuniform float uBoardOn;\nuniform vec3 uInk;\nuniform float uInkGlow;\nfloat inkMask = 0.0;',
          )
          .replace(
            '#include <map_fragment>',
            `#include <map_fragment>
#ifdef USE_MAP
if(uBoardOn > 0.5){
  vec2 tu = vec2(vMapUv.x, 1.0 - vMapUv.y);
  tu += vec2(sin(tu.y * 90.0) * 0.0015, sin(tu.x * 70.0 + 1.3) * 0.002);
  inkMask = texture2D(uBoardText, tu).a;
  vec3 wiped = mix(vec3(0.78, 0.79, 0.8), diffuseColor.rgb, 0.12);
  diffuseColor.rgb = mix(wiped, uInk * 0.6, inkMask);
}
#endif`,
          )
          .replace(
            '#include <emissivemap_fragment>',
            '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uInk * inkMask * uInkGlow;',
          );
      };
      m.customProgramCacheKey = () => 'gutfarm-board';
    }
    if (/Bone|Guts/.test(name)) {
      m.emissiveMap = m.map;
      m.emissive = new THREE.Color(0, 0, 0);
      flesh.push(m);
    } else if (/Blink|Display_On/.test(name)) {
      m.emissiveMap = m.map;
      m.emissive = new THREE.Color(0, 0, 0);
      blink.push(m);
    }
  });

  // --- Light: Leviathan's, carried through. ---------------------------------------
  scene.add(new THREE.HemisphereLight(0x3a2630, 0x0a0506, 0.75));
  const desk = new THREE.PointLight(0xffc98a, 6, 9, 1.6);
  desk.position.copy(lev(-2.9, -2.0, 5.5));
  scene.add(desk);
  const heart = new THREE.PointLight(0xffffff, 0, 40, 1.2);
  heart.position.copy(lev(0, 7, 0));
  scene.add(heart);
  // In the hall the heartbeat comes through the door, from the guts on the floor.
  const heart2 = new THREE.PointLight(0xffffff, 0, 26, 1.3);
  heart2.position.set(0, 3.2, 12);
  scene.add(heart2);
  // Emergency lamps all round the walk.
  const alarms: { light: THREE.PointLight; phase: number }[] = [];
  const step = Math.max(6, Math.floor(PATH.length / 9));
  for (let i = 0; i < PATH.length; i += step) {
    const light = new THREE.PointLight(0xffffff, 0, 14, 1.5);
    light.position.set(PATH[i][0], PATH[i][1] + 1.3, PATH[i][2]);
    scene.add(light);
    alarms.push({ light, phase: i * 0.45 });
  }
  // The hall's last working lights, high up, failing.
  const dying: { light: THREE.PointLight; seed: number }[] = [];
  for (const [x, z, k] of [[-5, 4, 1], [5.5, -6, 2], [-1, -15, 3], [6, 14, 4]]) {
    const light = new THREE.PointLight(0xffffff, 0, 16, 1.4);
    light.position.set(x, 5.4, z);
    scene.add(light);
    dying.push({ light, seed: k * 7.31 });
  }
  // The screen throws its own light into the lobby.
  const spill = new THREE.PointLight(0xffffff, 0, 10, 1.6);
  spill.position.copy(SCREEN_C).add(new THREE.Vector3(0, 0.2, 1.4));
  scene.add(spill);

  const motes = makeMotes(new THREE.Box3(new THREE.Vector3(-14, HALL_FLOOR - 1.2, -24), new THREE.Vector3(30, 9, 44)), 2600);
  scene.add(motes.points);

  scene.fog = new THREE.FogExp2(0x120608, 0.04);
  scene.background = new THREE.Color(0x050203);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 160);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 1.0);
  const walker = new Walker(PATH);
  const cA = new THREE.Color(), cF = new THREE.Color(), cS = new THREE.Color(), cH = new THREE.Color(), cL = new THREE.Color();
  const cScr = new THREE.Color();
  const target = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const deckC = lev(0, -4.09, 0);

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const beat = beatPulse(u);
      linColour(u.alarm_color.value, cA);
      linColour(u.flesh_color.value, cF);
      linColour(u.servers_color.value, cS);
      linColour(u.haze_color.value, cH);
      linColour(u.lamps_color.value, cL);
      linColour(u.gore_color.value, gore.uBlood.value);

      const av = shown(u, 'alarm') ? react(u, 'alarm') : 0;
      for (const a of alarms) {
        const sweep = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 1.4 - a.phase), 3);
        a.light.color.copy(cA);
        a.light.intensity = av * 7 * sweep * (1 + beat * 1.5);
      }

      const fv = react(u, 'flesh');
      const ph = (t * 0.9) % 1;
      const thump = Math.exp(-ph * 9) + 0.7 * Math.exp(-Math.abs(ph - 0.22) * 14);
      const glow = fv * (0.25 + 0.75 * Math.min(1, thump)) + beat * 0.3 * fv;
      for (const m of flesh) m.emissive.copy(cF).multiplyScalar(glow * 0.55);
      heart.color.copy(cF);
      heart.intensity = glow * 30;
      heart2.color.copy(cF);
      heart2.intensity = glow * 9;
      gore.uGore.value = shown(u, 'gore') ? react(u, 'gore') * 1.25 : 0;
      gore.uBleed.value = glow * 0.35;

      // The dying lights: mostly out, stuttering back on in bursts.
      const lv = shown(u, 'lamps') ? react(u, 'lamps') : 0;
      let lampGlow = 0;
      for (const d of dying) {
        const slot = Math.floor(t * 9 + d.seed);
        const burst = hash(Math.floor(t * 0.7 + d.seed)) > 0.55 ? 1 : 0;
        const on = burst * (hash(slot) > 0.35 ? 1 : 0.08) + 0.05;
        d.light.color.copy(cL);
        d.light.intensity = lv * 9 * on;
        lampGlow += on / dying.length;
      }
      for (const m of lamps) m.emissive.copy(cL).multiplyScalar(lv * 2.2 * (0.2 + lampGlow));

      const textOn = ((u.iTextOn?.value as number) ?? 0) > 0.5;
      board.uBoardOn.value = textOn ? 1 : 0;
      board.uBoardText.value = textOn ? (u.iText.value as THREE.Texture) : blankTex;
      linColour(u.board_color.value, board.uInk.value);
      board.uInkGlow.value = react(u, 'board') * 1.4 * (0.85 + 0.15 * Math.sin(t * 31) * Math.sin(t * 17));
      const sv = react(u, 'servers');
      const flick = 0.6 + 0.4 * Math.sin(t * 13) * Math.sin(t * 7.3);
      for (const m of blink) m.emissive.copy(cS).multiplyScalar(sv * 3.2 * flick);

      // The big screen.
      const vidOn = ((u.iVideoOn?.value as number) ?? 0) > 0.5;
      scr.uVid.value = vidOn ? (u.iVideo.value as THREE.Texture) : blankTex;
      scr.uVidOn.value = vidOn ? 1 : 0;
      scr.uVidAspect.value = (u.iVideoAspect?.value as number) || 16 / 9;
      const sl = shown(u, 'screen') ? react(u, 'screen') : 0;
      scr.uScreen.value = sl * 1.6;
      scr.uTear.value = Math.min(1, beat * 1.5);
      scr.uScrTime.value = t;
      linColour(u.screen_color.value, cScr);
      spill.color.copy(cScr);
      spill.intensity = sl * (vidOn ? 5 : 1.2) * (0.85 + 0.15 * Math.sin(t * 23));

      motes.points.visible = shown(u, 'spores');
      motes.uniforms.uTime.value = t;
      motes.uniforms.uRise.value = 0.25;
      motes.uniforms.uSize.value = 14;
      motes.uniforms.uColor.value.copy(cF).lerp(cA, 0.4).multiplyScalar(react(u, 'spores') * (0.5 + beat));

      const fog = scene.fog as THREE.FogExp2;
      fog.color.copy(cH);
      fog.density = shown(u, 'haze') ? 0.01 + react(u, 'haze') * 0.07 : 0;
      (scene.background as THREE.Color).copy(cH).multiplyScalar(0.5);
      bloom.strength = 0.15 + react(u, 'bloom') * 0.6 + beat * 0.3;

      const route = option(u, 'route', ROUTES.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = Math.min(3, Math.max(0.35, u.iCamDist.value as number));
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(110, Math.max(30, u.iCamFov.value as number));
      camera.up.set(0, 1, 0);
      if (route === 0) {
        walker.place(camera, t * 0.55 + orbit * 2, t);
        camera.position.y += Math.sin(t * 5) * 0.02 + hgt * 0.4;
      } else if (route === 1) {
        // Standing in the lobby, drifting slowly across the screen.
        const a = Math.sin(t * 0.07 + orbit) * 0.5;
        // The lobby is only so deep: the camera's cuts must not push it into the racks.
        const r = 3.0 + 2.6 * Math.min(1, dist);
        camera.position.set(SCREEN_C.x + Math.sin(a) * r, HALL_FLOOR + 1.55 + hgt * 0.8 + Math.sin(t * 0.4) * 0.04, SCREEN_C.z + Math.cos(a) * r);
        target.copy(SCREEN_C).add(tmp.set(Math.sin(t * 0.11) * 0.25, 0.05, 0));
        camera.lookAt(target);
      } else if (route === 2) {
        // On the carcass deck, looking up as the ribs turn overhead.
        const a = orbit + t * 0.06;
        camera.position.copy(lev(0.3, -4.09 + 0.6 + hgt, 5.6));
        target.copy(lev(0.3 + Math.sin(a) * 3, -4.09 + 7, 5.6 + Math.cos(a) * 3));
        camera.up.copy(tmp.set(Math.sin(a), 0.2, Math.cos(a)).normalize().transformDirection(LEV));
        camera.lookAt(target);
        camera.up.set(0, 1, 0);
      } else {
        const a = orbit + t * 0.05;
        const r = 5.5 * dist;
        camera.position.set(deckC.x + Math.sin(a) * r, DECK + 6.3 + hgt * 2, deckC.z + Math.cos(a) * r);
        target.set(deckC.x - Math.sin(a) * 4, DECK + 0.5, deckC.z - Math.cos(a) * 4);
        camera.lookAt(target);
      }
      camera.updateProjectionMatrix();
    },
    render(r, rt) {
      r.setRenderTarget(rt);
      r.setClearColor(scene.background as THREE.Color, 1);
      r.clear(true, true, false);
      r.render(scene, camera);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      bloom.setSize(Math.max(1, Math.floor(w)), Math.max(1, Math.floor(h)));
    },
  };
  (runtime as any).camera = camera;
  return runtime;
}

/* Leviathan's grade without the crunch: tone map, vignette, grain. */
const imageShader = `${imageHead}
void main(){
  vec3 c = texture2D(iChannel0, vUv).rgb;
  c = pow(aces(c * 1.15), vec3(1.0 / 2.2));
  vec2 d = vUv - 0.5;
  c *= 1.0 - 0.6 * smoothstep(0.3, 0.95, length(d * vec2(1.0, 0.8)) * 1.3);
  c += (grain(vUv * iResolution.xy) - 0.5) * 0.03;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

export const gutFarm: ShaderDef = {
  id: 'gut-farm',
  name: 'Gut Farm',
  description:
    "A scene shader: Leviathan, further in. The dead end comes out through a roller door into a server hall the carcass has overrun — blood pooled and run down the walls, guts dragged between the racks, the ceiling torn open — and a big screen on the first island plays your video clip. " +
    'Models: "animal company - Megalodon Dead End Control Room" by Romeo rios vr (sketchfab.com/rrios2027), CC-BY-4.0; the hall is from Five Nights at Freddy\'s: Security Breach (Steel Wool Studios) and is not included in the repo.',
  bufferShader: sceneBuffer('Gut Farm', 'scene-gut-farm.ts'),
  imageShader,
  scene: { url: 'scenes/gut-farm.glb', setup: setupGutFarm },
  palettes: [
    { name: 'Dead end', colors: { alarm: '#ff2a1a', flesh: '#ff5a3c', gore: '#6a0606', lamps: '#d8e4ff', servers: '#5dff9a', screen: '#ffffff', board: '#ff2a1a', haze: '#120608' } },
    { name: 'Abyss', colors: { alarm: '#1f6bff', flesh: '#19d3c5', gore: '#20060a', lamps: '#9fd8ff', servers: '#bfe4ff', screen: '#9fd8ff', board: '#19d3c5', haze: '#030a14' } },
    { name: 'Bile', colors: { alarm: '#b6ff1a', flesh: '#e8ff5a', gore: '#3a4a06', lamps: '#f2ffc0', servers: '#ff3d8a', screen: '#e8ff5a', board: '#b6ff1a', haze: '#0a1004' } },
    { name: 'Autopsy', colors: { alarm: '#f2f6ff', flesh: '#ff9a9a', gore: '#7a0a10', lamps: '#ffffff', servers: '#ffb238', screen: '#ffffff', board: '#c0101a', haze: '#0c0c10' } },
    { name: 'Ultraviolet', colors: { alarm: '#8a2bff', flesh: '#ff2bd6', gore: '#2a0636', lamps: '#c9a8ff', servers: '#22e6ff', screen: '#ff2bd6', board: '#ff2bd6', haze: '#0a0414' } },
  ],
  elements: [
    { id: 'route', name: 'Route', description: 'Walk the hall, through the roller door and round the carcass; stand before the big screen; lie on the carcass deck looking up into the ribs; or watch the carcass from above.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / ROUTES.length, canHide: false, defaultVisible: true, options: ROUTES },
    { id: 'screen', name: 'Big screen', description: 'The uploaded video clip, on the screen on the first server island; it tears on the beat. Turn Video > Show off to have the clip only here. With no clip loaded, static. Colour tints the light it throws.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.75, canHide: true, defaultVisible: true, defaultColor: '#ffffff' },
    { id: 'alarm', name: 'Alarm', description: 'Emergency lamps chasing each other all round the walk, hall and carcass. On the kick, they slam.', defaultBand: 'low', defaultAmount: 0.8, defaultLevel: 0.7, canHide: true, defaultVisible: true, defaultColor: '#ff2a1a' },
    { id: 'flesh', name: 'Flesh', description: 'The carcass, the guts dragged into the hall and the wet blood, glowing on a heartbeat plus whatever you feed them.', defaultBand: 'low', defaultAmount: 0.6, defaultLevel: 0.5, canHide: false, defaultVisible: true, defaultColor: '#ff5a3c' },
    { id: 'gore', name: 'Gore', description: 'How far the hall has gone: grime, rust and blood pooled on the floor and run down the walls. Colour is the blood. Hide for the hall as it was.', defaultBand: 'none', defaultAmount: 0.2, defaultLevel: 0.8, canHide: true, defaultVisible: true, defaultColor: '#6a0606' },
    { id: 'lamps', name: 'Dying lights', description: "The hall's last lights, stuttering on and dying back.", defaultBand: 'high', defaultAmount: 0.5, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#d8e4ff' },
    { id: 'servers', name: 'Servers', description: 'The rack lights in the carcass.', defaultBand: 'high', defaultAmount: 0.8, defaultLevel: 0.6, canHide: false, defaultVisible: true, defaultColor: '#5dff9a' },
    { id: 'board', name: 'Whiteboard', description: "The carcass's whiteboards, written up with whatever is in the Text feature. Ink colour, and how much it glows.", defaultBand: 'mid', defaultAmount: 0.5, defaultLevel: 0.5, canHide: false, defaultVisible: true, defaultColor: '#ff2a1a' },
    { id: 'spores', name: 'Spores', description: 'Motes drifting through the hall and the carcass.', defaultBand: 'mid', defaultAmount: 0.5, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'haze', name: 'Haze', description: 'Fog colour and density. Hide for clear air.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.4, canHide: true, defaultVisible: true, defaultColor: '#120608' },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills.', defaultBand: 'low', defaultAmount: 0.5, defaultLevel: 0.6, canHide: false, defaultVisible: true },
  ],
};
