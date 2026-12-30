/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Props, materials and sky from Poly Haven (CC0, polyhaven.com); the Lada is
 * "Old Car - VAZ 2107" by Arkady Gribachev, CC-BY-4.0. Prepared by
 * tools/prep-soviet.mjs. The blocks, the bus stop, the kiosk, the garages, the
 * playground rocket and the heating mains are modelled and their occlusion
 * baked in Blender by tools/build-soviet.py. The people are Atahan3D's
 * characters (CC-BY-4.0), rigged by tools/build-goths.py.
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { hash, imageHead, linColour, makeGate, option, react, sceneBuffer, shown } from './scene-kit';
import {
  animateActor, byName, cinemaElements, standHeight, dressHD, feedAudio, glowTexture, ground, loadCast, loadSky, makeLada, makeLamp, makeSnow,
  materialOf, sovietImage, takePart, weathered, windowUniforms, type Actor, type CastId,
} from './soviet-kit';
import { Cinema, type CinemaLight } from './soviet-cinema';
import { loadSceneGLB } from '../scene-loader';

/*
 * "Mikrorayon" — a scene shader: a Soviet housing estate on a winter night.
 *
 * Panel blocks stand round a snowed-in courtyard, their windows warm, some
 * blue with the television; given the music, a block's facade becomes a
 * spectrum analyser, each column of windows a slice of it, lighting from the
 * ground up. In the courtyard goths stand round a burning barrel, and sway;
 * one waits at the concrete bus stop with a boombox. Heating pipes cross the
 * snow on their supports and steam on the kick. A Lada idles with its lights
 * on; another car sleeps under a tarp; a television lies in the snow,
 * flickering. Sodium lamps, snow, wind.
 */

const VIEWS = ['Courtyard', 'Bus Stop', 'Window', 'Drift'];
const GRADES = ['Colour', 'Cold', 'Noir'];
const SPARKS = 300;

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const skyFragment = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uGlow;
varying vec3 vDir;
void main(){
  // Low cloud, lit orange from below by the city.
  float y = clamp(vDir.y, 0.0, 1.0);
  vec3 c = mix(uGlow, uTop, pow(y, 0.45));
  gl_FragColor = vec4(c, 1.0);
}`;

async function setupMikrorayon(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  // Poly Haven extras and Trassa's bare trees (tools/prep-extras.mjs).
  const [cast, extra] = await Promise.all([loadCast(), loadSceneGLB('scenes/mikrorayon-extra.glb').catch(() => null)]);
  const scene = new THREE.Scene();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const glow = glowTexture();

  const concrete = materialOf(root, 'concrete_wall_008', 0xa8a49c);
  const snow = materialOf(root, 'snow_02', 0xdfe6f0);
  const road = materialOf(root, 'asphalt_snow');
  const tiles = materialOf(root, 'floor_tiles_09', 0xc8c4bc);
  // Weathered: rain streaks and grime, and snow on everything that faces up.
  weathered(concrete, { snow: true });
  // The Blender pieces: windows lit room by room, snow on the sills and canopies.
  const wu = windowUniforms();
  const hd = dressHD(root, wu, { snow: true });

  // The snow: two kinds blended, wind-blown and fresh; paths trampled grey
  // between the entrances, the fire and the bus stop; ice where it melted
  // and froze again, catching the lamps.
  const exMat = (id: string) => { let m: THREE.MeshStandardMaterial | null = null; extra?.traverse((o: any) => { if (!m && o.isMesh && o.material.name === id) m = o.material; }); return m as THREE.MeshStandardMaterial | null; };
  // The paths trodden into the snow with the road's own slush; the extra snow for the drifts.
  const snow2 = exMat('snow_03'), trod = road;
  const PATHS = [[-8, 18, 5, -2], [5, -2, 0, -23], [5, -2, -26, 0], [5, -2, 27, -4], [-26, 0, -30, 14], [0, -23, -16, -17]];
  if (snow2?.map && trod?.map) {
    for (const t of [snow2.map, trod.map, trod.normalMap]) if (t) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
    const su = { tSnow2: { value: snow2.map }, tTrod: { value: trod.map }, tTrodN: { value: trod.normalMap ?? trod.map }, uPaths: { value: PATHS.map(([a, b, c, d]) => new THREE.Vector4(a, b, c, d)) } };
    const prior = snow.onBeforeCompile.bind(snow);
    snow.onBeforeCompile = (sh, r) => {
      prior(sh, r);
      Object.assign(sh.uniforms, su);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSnowW;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSnowW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vSnowW; uniform sampler2D tSnow2; uniform sampler2D tTrod; uniform sampler2D tTrodN; uniform vec4 uPaths[${PATHS.length}];
        float sh2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float sn2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(sh2(i), sh2(i + vec2(1, 0)), f.x), mix(sh2(i + vec2(0, 1)), sh2(i + vec2(1, 1)), f.x), f.y); }
        float segD(vec2 p, vec2 a, vec2 b){ vec2 ab = b - a; float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0); return length(p - a - ab * t); }
        float gTrod; float gIce;`)
        .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 q = vSnowW.xz;
          float wind = smoothstep(0.35, 0.7, sn2(q * 0.06) * 0.7 + sn2(q * 0.31) * 0.3);
          diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(tSnow2, q / 3.2).rgb * vec3(0.9, 0.93, 1.0), wind * 0.7);
          float d = 1e3;
          for (int i = 0; i < ${PATHS.length}; i++) d = min(d, segD(q, uPaths[i].xy, uPaths[i].zw));
          gTrod = 1.0 - smoothstep(0.5, 1.4 + sn2(q * 0.5) * 0.8, d);
          gTrod *= 0.55 + 0.45 * sn2(q * 1.7);
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, texture2D(tTrod, q / 3.0).rgb, 0.7) * vec3(0.7, 0.72, 0.78), gTrod);
          gIce = smoothstep(0.7, 0.82, sn2(q * 0.11 + 7.3)) * (0.4 + 0.6 * gTrod);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.2, 0.26), gIce * 0.7);
        }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix(roughnessFactor, 0.85, gTrod); roughnessFactor = mix(roughnessFactor, 0.05, gIce);');
    };
    snow.customProgramCacheKey = () => 'mk-snow-paths';
    snow.needsUpdate = true;
  }

  // The ground: snow, a road along the front, the pavement of Soviet tiles.
  const field = new THREE.Mesh(ground(400, 400, 4, 2), snow);
  field.receiveShadow = true;
  scene.add(field);
  const roadM = new THREE.Mesh(ground(400, 8, 5), road);
  roadM.position.set(0, 0.01, 24);
  roadM.receiveShadow = true;
  const walk = new THREE.Mesh(ground(400, 3, 1), tiles);
  walk.position.set(0, 0.02, 18.5);
  walk.receiveShadow = true;
  scene.add(roadM, walk);

  // The blocks, their entrances to the courtyard: a nine-storey slab at the
  // back, a twelve on the left, a sixteen-storey tower on the right, more
  // behind in the haze. Each a copy; the windows differ by where it stands.
  const kinds = { A: takePart(root, 'Block_A', 1, false), B: takePart(root, 'Block_B', 1, false), T: takePart(root, 'Block_T', 1, false) };
  const block = (k: keyof typeof kinds, x: number, z: number, ry: number) => {
    const src = kinds[k];
    if (!src) return;
    const b = src.clone();
    b.position.set(x, 0, z);
    b.rotation.y = ry;
    scene.add(b);
  };
  block('A', 0, -30, 0);
  block('B', -38, -4, Math.PI / 2);
  block('T', 36, -6, -Math.PI / 2);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 1.6 - Math.PI * 1.3;
    const r = 95 + hash(i * 3.1) * 70;
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.8 - 20;
    block((['A', 'B', 'T', 'A', 'T'] as const)[i % 5], x, z, Math.atan2(-x, -z));
  }
  const piece = (name: string, x: number, z: number, ry = 0) => {
    const o = takePart(root, name, 1, false);
    if (!o) return null;
    o.position.set(x, 0, z);
    o.rotation.y = ry;
    scene.add(o);
    return o;
  };
  // The bus stop by the road, its mosaic to the courtyard, a goth waiting in
  // it with a boombox; a news kiosk; lock-up garages behind the fence; the
  // playground rocket; benches by the entrances.
  piece('BusStop', -8, 19.5);
  piece('Kiosk', -21, 16.6);
  piece('Garages', -17, -19);
  piece('Rocket', 15, -12, 0.4);
  const bench = takePart(root, 'Bench', 1, false);
  if (bench) for (const [x, z] of [[-14, -20.6], [4.2, -20.6], [-28.4, 4.5]]) { const b2 = bench.clone(); b2.position.set(x, 0, z); if (x < -20) b2.rotation.y = Math.PI / 2; scene.add(b2); }

  // Lamps along the road and one in the courtyard (that one casts shadows).
  const lamps: ReturnType<typeof makeLamp>[] = [];
  const lampModel = takePart(root, 'Lamp', 1, false);
  for (const [x, z, ry, sh] of [[-28, 20.5, Math.PI, 0], [-2, 20.5, Math.PI, 0], [24, 20.5, Math.PI, 0], [4, -12, 0.4, 1]] as const) {
    const l = makeLamp(concrete, glow, !!sh, lampModel);
    l.g.position.set(x, 0, z);
    l.g.rotation.y = ry;
    scene.add(l.g);
    lamps.push(l);
  }

  // Props: the fire barrel, the bin, tyres, a barrier, a hydrant, a TV in the
  // snow, the poles with their wires, a fenced corner.
  const put = (name: string, x: number, z: number, ry = 0, s = 1) => {
    const o = takePart(root, name, s);
    if (!o) return null;
    o.position.set(x, 0, z);
    o.rotation.y = ry;
    scene.add(o);
    return o;
  };
  const barrel = put('M:barrel_stove', 5, -2, 0, 1.2);
  // From the extras: bare trees round the courtyard and along the pavement,
  // snow on their branches; benches, boxes, bags, a crate, a jerrycan.
  const fromExtra = (name: string) => {
    const o = extra ? byName(extra, name) : null;
    if (!o) return null;
    o.removeFromParent();
    const g = new THREE.Group();
    g.add(o);
    g.traverse((m: any) => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } });
    return g;
  };
  const snowTop = (m: THREE.MeshStandardMaterial) => {
    const c = m.clone();
    c.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec3 wnS = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.97), smoothstep(0.25, 0.7, wnS.y));
        }`);
    };
    c.customProgramCacheKey = () => 'mk-snow-top';
    return c;
  };
  const trees = ['Tree_A', 'Tree_B', 'Tree_C'].map(fromExtra);
  trees.forEach((t) => t?.traverse((m: any) => { if (m.isMesh) m.material = snowTop(m.material); }));
  const TREES: [number, number][] = [[-32, 15.6], [3, 15.4], [14, 15.8], [29, 15.5], [-26, -12], [24, 4], [8, -22], [26, -17], [-31, 8], [-5, -14], [18, -2], [-16, 9]];
  TREES.forEach(([x, z], i) => {
    const src = trees[i % 3];
    if (!src) return;
    const t = i < 3 ? src : src.clone();
    t.position.set(x, 0, z);
    t.rotation.y = hash(i * 5.1) * Math.PI * 2;
    t.scale.setScalar(0.85 + hash(i * 2.7) * 0.4);
    scene.add(t);
  });
  const ex = (name: string, x: number, z: number, ry = 0, s = 1) => {
    const o = fromExtra(name);
    if (!o) return null;
    o.position.set(x, 0, z); o.rotation.y = ry; o.scale.setScalar(s);
    o.traverse((m: any) => { if (m.isMesh) m.material = snowTop(m.material); });
    scene.add(o);
    return o;
  };
  const exBench = fromExtra('M:painted_wooden_bench');
  if (exBench) for (const [x, z, r] of [[9, -21, 0], [-24, -17, 0.3], [20, 12.5, Math.PI]]) { const b3 = exBench.clone(); b3.position.set(x, 0, z); b3.rotation.y = r; b3.traverse((m: any) => { if (m.isMesh) m.material = snowTop(m.material); }); scene.add(b3); }
  ex('M:cardboard_box_01', -19.6, 15.2, 0.4, 1.1);
  ex('M:trashbag', -15.4, -8.4, 1.2);
  ex('M:trashbag', -14.6, -9.8, 2.6);
  ex('M:wooden_crate_01', -18.4, -16.8, 0.3);
  ex('M:metal_jerrycan', 6.4, -1.0, 1.8);
  put('M:metal_trash_can', -14, -9, 0.6);
  const tyre = takePart(root, 'M:old_tyre', 1);
  if (tyre) for (const [x, z, r] of [[-15.5, -7.2, 0], [-15.8, -6.6, 1.2]]) { const t = tyre.clone(); t.position.set(x, 0, z); t.rotation.set(0, r, Math.PI / 2 * (x < -15.6 ? 1 : 0)); scene.add(t); }
  put('M:concrete_road_barrier', -20, -12, 0.2);
  put('M:fire_hydrant', 12, 17.2, 0);
  const tv = put('M:Television_01', -11, -5, 2.4, 1.4);
  put('M:covered_car', -20, 4, 1.4);
  const boombox = put('M:boombox', -8.6, 18.8, 0.2, 1);
  if (boombox) boombox.position.y = 0.52;
  const poleA = takePart(root, 'M:pole_a', 1.35), poleB = takePart(root, 'M:pole_b', 1.35);
  const poles: THREE.Object3D[] = [];
  for (let i = 0; i < 7; i++) {
    const src = i % 2 ? poleB : poleA;
    if (!src) continue;
    const p = i < 2 ? src : src.clone();
    p.position.set(-60 + i * 22, 0, 27.5);
    p.rotation.y = Math.PI / 2;
    scene.add(p);
    poles.push(p);
  }
  // Wires, sagging between the poles' tops.
  const wireMat = new THREE.LineBasicMaterial({ color: 0x0a0a0a });
  for (let i = 0; i < poles.length - 1; i++) for (const dz of [-0.55, 0.55]) {
    const a = poles[i].position, b = poles[i + 1].position;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 20; k++) { const s = k / 20; pts.push(new THREE.Vector3(a.x + (b.x - a.x) * s, 7.9 - Math.sin(Math.PI * s) * 0.9, a.z + dz)); }
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
  }
  const fence = takePart(root, 'M:fence', 1), post = takePart(root, 'M:fence_post', 1);
  if (fence && post) for (let i = 0; i < 9; i++) {
    const f = i ? fence.clone() : fence;
    f.position.set(-26 + i * 1.95, 0, -14);
    scene.add(f);
    const p2 = i ? post.clone() : post;
    p2.position.set(-27 + i * 1.95, 0, -14);
    scene.add(p2);
  }
  // The heating mains, arched where the path crosses them.
  piece('Pipes', -26, -13);

  // The people: four round the fire (Kazvoren squatting at it), Riffmaw
  // with his bass at the bus stop, two by the car.
  const goths: Actor[] = [];
  const goth = (id: CastId, x: number, z: number, faceX: number, faceZ: number) => {
    const a = cast.spawn(id, goths.length + 1.7);
    if (!a) return;
    // Standing on what is there: the ground, or the bus stop's platform.
    a.g.position.set(x, standHeight(scene, x, z), z);
    a.g.rotation.y = Math.atan2(faceX - x, faceZ - z);
    scene.add(a.g);
    goths.push(a);
  };
  (['kazvoren', 'kryptane', 'nocturne-hunter', 'shadow-wraith'] as CastId[]).forEach((id, i) => {
    const a = (i / 4) * Math.PI * 2 + 0.4, r = id === 'kazvoren' ? 1.45 : 1.25;
    goth(id, 5 + Math.cos(a) * r, -2 + Math.sin(a) * r, 5, -2);
  });
  goth('riffmaw', -7.2, 19.3, -6, 30);
  goth('vexa', 12.5, 9.6, 14, 6);
  goth('kryptane', 11.3, 10.5, 14, 6);

  // The Lada, idling with its lights on.
  const lada = makeLada(root, glow, 0x2a3a52);
  const headSpots: THREE.SpotLight[] = [];
  if (lada) {
    lada.car.position.set(15, 0, 9);
    lada.car.rotation.y = Math.PI / 2 + 0.3;
    scene.add(lada.car);
    for (const h of lada.heads) {
      const s = new THREE.SpotLight(0xffffff, 0, 40, 0.45, 0.5, 1.4);
      s.position.copy(h.position);
      s.target.position.copy(h.position).add(new THREE.Vector3(0, -0.6, 12));
      lada.car.add(s, s.target);
      headSpots.push(s);
    }
  }

  // The fire: flames, its light, and sparks going up.
  const fireLight = new THREE.PointLight(0xff6a1a, 0, 18, 1.6);
  fireLight.position.set(5, 1.6, -2);
  scene.add(fireLight);
  const flames = Array.from({ length: 5 }, (_, i) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xff6a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.position.set(5 + (hash(i) - 0.5) * 0.25, 1.25 + i * 0.12, -2 + (hash(i + 3) - 0.5) * 0.25);
    scene.add(s);
    return s;
  });
  const sPos = new Float32Array(SPARKS * 3), sVel = new Float32Array(SPARKS * 3), sLife = new Float32Array(SPARKS);
  const sGeo = new THREE.BufferGeometry();
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
  const sparkMat = new THREE.PointsMaterial({ map: glow, size: 0.09, color: 0xffa050, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const sparks = new THREE.Points(sGeo, sparkMat);
  sparks.frustumCulled = false;
  scene.add(sparks);
  let sNext = 0;
  // The TV's glow.
  const tvLight = new THREE.PointLight(0x6a8cff, 0, 7, 1.8);
  if (tv) { tvLight.position.copy(tv.position).add(new THREE.Vector3(0.5, 0.5, 0.5)); scene.add(tvLight); }
  const tvGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0x6a8cff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  if (tv) { tvGlow.position.copy(tv.position).add(new THREE.Vector3(0.25, 0.45, 0.3)); tvGlow.scale.setScalar(1.4); scene.add(tvGlow); }
  // Steam off the pipes' arch.
  const steam = Array.from({ length: 16 }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0 }));
    scene.add(s);
    return { s, age: 99 };
  });

  // Snow, and the sky's own light.
  const flakes = makeSnow(15000);
  scene.add(flakes.points);
  const hemi = new THREE.HemisphereLight(0x8a98b8, 0x1a1410, 0.4);
  scene.add(hemi);
  const skyUni = { uTop: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({ uniforms: skyUni, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false }));
  sky.renderOrder = -1;
  scene.add(sky);
  scene.fog = new THREE.FogExp2(0x000000, 0.01);
  loadSky('scenes/hdri/night_bridge_1k.hdr', renderer, scene, 0.55);

  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 2000);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 0.75);
  const cinema = new Cinema(scene, camera);
  cinema.collectGlows();
  const shafts: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  let cineOpts = { ao: 1, focus: 20, aperture: 0, lens: 0, shafts: 0, lights: shafts, clear: new THREE.Color() };
  const tmpV = new THREE.Vector3();
  const cW = new THREE.Color(), cT = new THREE.Color(), cF = new THREE.Color(), cL = new THREE.Color(), cH = new THREE.Color(), cC = new THREE.Color();
  const look = new THREE.Vector3();
  let lastWall = -1, pulse = 0, lastBeat = -1, flash = 0, bufH = 512;
  const sparkGate = makeGate(0.75, 0.05), steamGate = makeGate(0.7, 0.05), headGate = makeGate(0.85, 0.08);
  let sparkRises = 0, steamRises = 0, headRises = 0;

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const now = performance.now() / 1000;
      const wdt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      const beatF = u.iBeat.value as number;
      if (Math.floor(beatF) !== lastBeat) { lastBeat = Math.floor(beatF); pulse = 1; }
      pulse *= Math.exp(-wdt * 6);

      linColour(u.windows_color.value, cW);
      linColour(u.tv_color.value, cT);
      linColour(u.fire_color.value, cF);
      linColour(u.lamps_color.value, cL);
      linColour(u.haze_color.value, cH);
      linColour(u.car_color.value, cC);

      // Windows: how many are lit, and the meter.
      wu.uTime.value = now;
      wu.uLit.value = Math.min(1, react(u, 'windows'));
      (wu.uWarm.value as THREE.Color).copy(cW);
      (wu.uTV.value as THREE.Color).copy(cT);
      wu.uVU.value = shown(u, 'meter') ? Math.min(1, react(u, 'meter')) : 0;
      (wu.uBands.value as THREE.Vector4).set(0.5 + 0.5 * Math.sin(now * 2), 0.5 + 0.5 * Math.sin(now * 2.7), 0.5 + 0.5 * Math.sin(now * 3.3), pulse);
      feedAudio(u, wu);
      (wu.uFog.value as THREE.Color).copy(cH);
      wu.uFogD.value = (scene.fog as THREE.FogExp2).density;

      // Lamps: sodium, stuttering a little, more on the signal.
      const lv = shown(u, 'lamps') ? react(u, 'lamps') : 0;
      lamps.forEach((l, i) => {
        const k = Math.floor(now * (5 + i * 3));
        const on = hash(k * 1.3 + i * 7.1) > 0.06 + (i === 1 ? 0.25 : 0) ? 1 : 0.1;
        l.light.color.copy(cL);
        l.light.intensity = lv * on * 260;
        (l.bulb.material as THREE.SpriteMaterial).color.copy(cL).multiplyScalar(lv * on * 1.1);
        (l.cone.material as THREE.MeshBasicMaterial).color.copy(cL);
        (l.cone.material as THREE.MeshBasicMaterial).opacity = lv * on * (0.008 + react(u, 'snow') * 0.012);
      });

      // The lamps over the entrances follow the street lamps; the kiosk and
      // the open garage are lit like the windows.
      for (const m of hd.get('EntryLamp') ?? []) { m.emissive.copy(cL); m.emissiveIntensity = lv * 2.5; }
      for (const m of hd.get('Lobby') ?? []) { m.emissive.copy(cW); m.emissiveIntensity = 0.9 + wu.uLit.value * 0.6; }

      // The fire: taller and brighter with the low end; sparks on the kick.
      const fv = shown(u, 'fire') ? react(u, 'fire') : 0;
      const fl = 0.75 + 0.25 * Math.sin(now * 13) * Math.sin(now * 7.3);
      fireLight.color.copy(cF);
      fireLight.intensity = fv * fl * 40;
      flames.forEach((s, i) => {
        (s.material as THREE.SpriteMaterial).color.copy(cF).multiplyScalar(fv * (1.5 - i * 0.2) * fl);
        s.scale.setScalar((0.7 - i * 0.08) * (0.8 + fv * 0.6) * (0.9 + 0.2 * Math.sin(now * (9 + i) + i)));
        s.position.y = 1.15 + i * (0.12 + fv * 0.08) + Math.sin(now * 6 + i) * 0.03;
      });
      sparkGate.update(fv);
      if (sparkGate.rises !== sparkRises) {
        sparkRises = sparkGate.rises;
        for (let i = 0; i < 40; i++) {
          const k = sNext; sNext = (sNext + 1) % SPARKS;
          sPos.set([5 + (Math.random() - 0.5) * 0.3, 1.3, -2 + (Math.random() - 0.5) * 0.3], k * 3);
          sVel.set([(Math.random() - 0.5) * 0.8, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 0.8], k * 3);
          sLife[k] = 1 + Math.random();
        }
      }
      const wv = shown(u, 'wind') ? react(u, 'wind') : 0;
      for (let i = 0; i < SPARKS; i++) {
        if (sLife[i] <= 0) { sPos[i * 3 + 1] = -10; continue; }
        sLife[i] -= wdt;
        sVel[i * 3] += wv * 1.5 * wdt;
        for (let k = 0; k < 3; k++) sPos[i * 3 + k] += sVel[i * 3 + k] * wdt;
      }
      sGeo.getAttribute('position').needsUpdate = true;
      sparkMat.color.copy(cF).multiplyScalar(1.5);

      // The TV in the snow.
      const tvv = shown(u, 'tv') ? react(u, 'tv') : 0;
      const flick = 0.5 + 0.5 * Math.sin(now * 23) * Math.sin(now * 7.7 + 1);
      tvLight.color.copy(cT);
      tvLight.intensity = tvv * flick * 6;
      (tvGlow.material as THREE.SpriteMaterial).color.copy(cT).multiplyScalar(tvv * (0.6 + flick));

      // Steam off the pipes' arch, in bursts on the kick.
      const stv = shown(u, 'steam') ? react(u, 'steam') : 0;
      steamGate.update(stv);
      if (steamGate.rises !== steamRises) {
        steamRises = steamGate.rises;
        for (const p of steam) if (p.age > 3) { p.age = Math.random() * 0.3; break; }
      }
      steam.forEach((p, i) => {
        p.age += wdt;
        const a = p.age;
        p.s.position.set(-26 + Math.sin(i) * 0.4 + a * wv * 1.5, 5.4 + a * 1.6, -13 + Math.cos(i * 2) * 0.6);
        p.s.scale.setScalar(0.8 + a * 2.2);
        (p.s.material as THREE.SpriteMaterial).opacity = a < 3 ? 0.35 * (1 - a / 3) * Math.min(1, stv + 0.2) : 0;
        (p.s.material as THREE.SpriteMaterial).color.copy(cL).lerp(new THREE.Color(1, 1, 1), 0.5).multiplyScalar(0.6);
      });

      // The goths sway; dance is how much.
      const dance = shown(u, 'goths') ? react(u, 'goths') : 0;
      for (const m of goths) { m.g.visible = shown(u, 'goths'); animateActor(m, wdt, beatF, dance); }

      // The Lada's lights, full beam on the hard kicks.
      const cv = shown(u, 'car') ? react(u, 'car') : 0;
      headGate.update(cv);
      if (headGate.rises !== headRises) { headRises = headGate.rises; flash = 1; }
      flash *= Math.exp(-wdt * 5);
      if (lada) {
        for (const h of lada.heads) { (h.material as THREE.SpriteMaterial).color.copy(cC).multiplyScalar(Math.min(1.2, cv) * (1 + flash * 2)); h.scale.setScalar(0.7 + flash); }
        for (const tl of lada.tails) (tl.material as THREE.SpriteMaterial).color.setRGB(1, 0, 0).multiplyScalar(Math.min(1, cv) * 0.9);
        for (const s of headSpots) { s.color.copy(cC); s.intensity = Math.min(1.2, cv) * 90 * (1 + flash * 1.5); }
      }

      // Snow, and the wind.
      const sv = shown(u, 'snow') ? react(u, 'snow') : 0;
      flakes.uniforms.uTime.value = now;
      flakes.uniforms.uCenter.value.copy(camera.position);
      flakes.uniforms.uWind.value.set(wv * 4, 0, wv * 1.2);
      flakes.uniforms.uFall.value = 0.9 + wv * 0.3;
      flakes.uniforms.uAmount.value = Math.min(1.5, sv) * 0.9;
      flakes.uniforms.uColor.value.copy(cL).lerp(new THREE.Color(0.8, 0.85, 1), 0.6).multiplyScalar(0.55);
      flakes.points.visible = sv > 0.01;

      // Sky and haze: low cloud lit from below.
      const fog = scene.fog as THREE.FogExp2;
      fog.color.copy(cH);
      fog.density = shown(u, 'haze') ? 0.004 + react(u, 'haze') * 0.03 + sv * 0.006 : 0.002;
      skyUni.uTop.value.copy(cH).multiplyScalar(0.4);
      skyUni.uGlow.value.copy(cH).lerp(cL, 0.25).multiplyScalar(1.3);
      bloom.strength = 0.12 + react(u, 'bloom') * 0.4 + flash * 0.2;

      // The camera.
      const view = option(u, 'view', VIEWS.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(25, (u.iCamFov.value as number) || 50));
      if (view === 1) {
        camera.position.set(-1.5 + Math.sin(t * 0.08) * 2.5, 1.5 + hgt, 27 * dist);
        look.set(-7.5, 1.6, 18);
      } else if (view === 2) {
        // Just outside a seventh-floor window of the block on the left.
        camera.position.set(-29.4, 21 + hgt * 5, -6.4 + Math.sin(t * 0.05) * 1.2);
        look.set(5, 0.5, -1);
        camera.position.x += Math.sin(t * 1.3) * 0.02;
      } else if (view === 3) {
        const x = ((t * 1.2 + orbit * 10) % 120) - 60;
        camera.position.set(x, 1.7 + hgt, 30 * dist);
        look.set(x * 0.6, 4, -10);
      } else {
        const a = t * 0.04 + orbit;
        camera.position.set(Math.sin(a) * 28 * dist + 2, 7 + hgt * 5, Math.cos(a) * 22 * dist);
        look.set(2, 3, -2);
      }
      camera.lookAt(look);
      camera.updateProjectionMatrix();
      sky.position.copy(camera.position);

      // The finish: occlusion, focus on what the view looks at, the lens.
      const lens = shown(u, 'lens') ? react(u, 'lens') : 0;
      const sources: [THREE.Vector3, THREE.Color, number][] = [
        [fireLight.getWorldPosition(tmpV).clone(), cF, fv * 0.8],
        [lamps[3].bulb.getWorldPosition(tmpV).clone(), cL, lv],
        [lamps[1].bulb.getWorldPosition(tmpV).clone(), cL, lv * 0.7],
        [lada ? lada.heads[0].getWorldPosition(tmpV).clone() : tmpV.clone(), cC, lada ? Math.min(1.2, cv) * (1 + flash) : 0],
      ];
      sources.forEach(([p, c, k], i) => { shafts[i].pos.copy(p); shafts[i].color.copy(c); shafts[i].k = k; });
      cineOpts = {
        ao: shown(u, 'ao') ? react(u, 'ao') : 0,
        focus: camera.position.distanceTo(look),
        aperture: shown(u, 'focus') ? react(u, 'focus') : 0,
        lens: lens * 0.6, shafts: lens * 0.6, lights: shafts, clear: new THREE.Color(0, 0, 0),
      };
      flakes.uniforms.uPx.value = bufH / (2 * Math.tan((camera.fov * Math.PI) / 360));
    },
    render(r, rt) {
      cinema.render(r, rt, cineOpts);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      bloom.setSize(W, H);
      cinema.setSize(W, H);
      bufH = H;
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  return runtime;
}

export const mikrorayon: ShaderDef = {
  id: 'mikrorayon',
  name: 'Mikrorayon',
  description:
    'A scene shader: a Soviet housing estate on a winter night. Panel blocks whose windows become a spectrum analyser, goths round a burning barrel, ' +
    'a concrete bus stop, steaming heating pipes, a Lada idling, snow. Props and sky: Poly Haven (CC0). Car: "Old Car - VAZ 2107" by Arkady Gribachev, CC-BY-4.0.',
  bufferShader: sceneBuffer('Mikrorayon', 'scene-mikrorayon.ts'),
  imageShader: sovietImage(imageHead),
  scene: { url: 'scenes/mikrorayon.glb', setup: setupMikrorayon },
  palettes: [
    { name: 'Sodium', colors: { windows: '#ffb070', tv: '#6a8cff', fire: '#ff6a1a', lamps: '#ff9a40', car: '#fff0d0', haze: '#2a1e1a' } },
    { name: 'Siberia', colors: { windows: '#d8e8ff', tv: '#8ad0ff', fire: '#ff8a3a', lamps: '#c8e0ff', car: '#e8f4ff', haze: '#141c28' } },
    { name: 'Red Square', colors: { windows: '#ff3a2a', tv: '#ff2a5a', fire: '#ff3a1a', lamps: '#ff5a3a', car: '#ffd0c0', haze: '#200808' } },
    { name: 'Plattenbau', colors: { windows: '#ffe8a0', tv: '#a0ffd0', fire: '#ffb040', lamps: '#d8ff9a', car: '#f0ffe0', haze: '#121a10' } },
    { name: 'Polaroid', colors: { windows: '#ffd8b0', tv: '#c0a0ff', fire: '#ff9a6a', lamps: '#ffc8a0', car: '#fff8f0', haze: '#2a2028' } },
  ],
  elements: [
    { id: 'view', name: 'View', description: 'Circle the courtyard, wait at the bus stop, look down from a window, or drift along the road.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / VIEWS.length, canHide: false, defaultVisible: true, options: VIEWS },
    { id: 'windows', name: 'Windows', description: 'How many windows are lit at rest, and their colour. A few are blue with the television.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.35, canHide: false, defaultVisible: true, defaultColor: '#ffb070' },
    { id: 'meter', name: 'Block Meter', description: 'The facades as a spectrum analyser: each column of windows a slice of the sound, low on the left, lit from the ground up. Its level is how strongly.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'tv', name: 'Television', description: 'The colour of the television light, in the windows and from the set dumped in the snow, flickering.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.7, canHide: true, defaultVisible: true, defaultColor: '#6a8cff' },
    { id: 'fire', name: 'Fire Barrel', description: 'The fire the goths stand round: taller and brighter with the low end; sparks fly up on the hard kicks.', defaultBand: 'sig1', defaultAmount: 0.5, defaultLevel: 0.55, canHide: true, defaultVisible: true, defaultColor: '#ff6a1a' },
    { id: 'goths', name: 'Goths', description: 'The figures: from standing and breathing to swaying, nodding and swinging with the beat. Hide to empty the courtyard.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.3, canHide: true, defaultVisible: true },
    { id: 'lamps', name: 'Street Lamps', description: 'Sodium lamps, stuttering; one is nearly dead.', defaultBand: 'mid', defaultAmount: 0.3, defaultLevel: 0.75, canHide: true, defaultVisible: true, defaultColor: '#ff9a40' },
    { id: 'car', name: 'Lada', description: 'The Lada idling with its lights on; full beam on the hard kicks.', defaultBand: 'sig1', defaultAmount: 0.5, defaultLevel: 0.55, canHide: true, defaultVisible: true, defaultColor: '#fff0d0' },
    { id: 'steam', name: 'Steam', description: 'Steam bursting from the heating pipes\' arch on the kick.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'snow', name: 'Snow', description: 'How hard it snows; more with the hats.', defaultBand: 'high', defaultAmount: 0.5, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'wind', name: 'Wind', description: 'Blowing the snow, the sparks and the steam.', defaultBand: 'mid', defaultAmount: 0.5, defaultLevel: 0.2, canHide: true, defaultVisible: true },
    { id: 'haze', name: 'Haze', description: 'The air: its colour (and the low cloud\'s), and how thick.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.3, canHide: true, defaultVisible: true, defaultColor: '#2a1e1a' },
    ...cinemaElements(),
    { id: 'grade', name: 'Grade', description: 'Colour, Cold (drained, blue in the shadows), or Noir (black and white, hard).', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / GRADES.length, canHide: false, defaultVisible: true, options: GRADES },
    { id: 'grain', name: 'Grain', description: 'Film grain.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: false, defaultVisible: true },
  ],
};
