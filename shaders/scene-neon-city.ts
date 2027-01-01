/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { Cinema, Mirror, type CinemaLight } from './soviet-cinema';
import { feedAudio, makeRain } from './soviet-kit';
import { Haze, aoElement, hdImageHead, lensElement, loadLayers, noiseTexture, pixels, texture } from './hd-kit';
import { Walker, beatPulse, hash, imageHead, linColour, option, react, sceneBuffer, shown } from './scene-kit';
import * as G from './neon-city-glsl';

/*
 * "Neon City" — a scene shader: a cyberpunk city on an island in a bay, at
 * night, in the wet.
 *
 * The towers are the GLB model the scene always had. The model is towers on a
 * bare slab, so tools/build-neon-city-hd.py builds the rest round them: streets
 * (halfway between the towers, by their own geometry), low blocks packed into
 * the free ground, plant on the roofs, some nine hundred neon signs on walls
 * with open air in front of them, street lamps, lanes for the traffic, and a
 * skyline across the water. It is drawn in the shader
 * (neon-city-glsl.ts), over five surfaces from Poly Haven:
 *
 *   - every wall knows its own size, so its window grid fits it: glass, punched
 *     concrete, ribbons or slots by the building, each lit pane a ray cast into
 *     a room of its own, with a ceiling light, furniture and blinds, faded to a
 *     facade's average where a window is smaller than a pixel;
 *   - shops along the pavements; tubes of neon up some of the towers;
 *   - streets with lines, kerbs, paving and puddles, mirroring the signs over them.
 *
 * Light. The build also works out, for every point of the air, how much sky it
 * sees and how much of each neon group and of the street lamps reaches it,
 * shadowed by the buildings and bounced once. That volume is the only light:
 * walls, streets, cars and the haze read it, tinted live by the Neon and Glow
 * colours, so the neon pools in the streets and hangs in the fog above them.
 *
 * Elements: see the list at the foot of the file. `route` to `bloom` are the
 * scene's original seven, doing what they always did.
 */

const ROUTES = ['Orbit', 'Flyover', 'Skyline'];

interface Layout {
  ground: number; roadHalf: number; walk: number;
  light: { nx: number; ny: number; half: number; y0: number; span: number; pow: number; scale: number[] };
  roads: number[][]; air: number[]; drive: number[]; signs: number[]; lamps: number[];
}

const DIR = 'scenes/neon';

/** The light volume, out of its sheet of tiles: four channels of forty layers. */
async function lightVolume(L: Layout['light']) {
  const { data, w } = await pixels(`${DIR}/light.webp`);
  const { nx, ny } = L;
  const out = new Uint8Array(nx * nx * ny * 4);
  for (let c = 0; c < 4; c++) for (let k = 0; k < ny; k++) {
    const i = c * ny + k, ox = (i % 16) * nx, oy = Math.floor(i / 16) * nx;
    for (let z = 0; z < nx; z++) {
      let s = ((oy + z) * w + ox) * 4, d = ((k * nx + z) * nx) * 4 + c;
      for (let x = 0; x < nx; x++, s += 4, d += 4) out[d] = data[s];
    }
  }
  const t = new THREE.Data3DTexture(out, nx, nx, ny);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

async function setupNeonCity(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  const scene = new THREE.Scene();
  let layout: Layout | null = null;
  const part: Record<string, any> = {};
  root.traverse((o: any) => {
    if (typeof o.userData?.sr === 'string') layout = JSON.parse(o.userData.sr);
    if (o.geometry) part[o.name] = o;
  });
  if (!layout || !part.City) throw new Error('neon-city-hd.glb has no layout');
  const lay: Layout = layout;
  const GROUND = lay.ground;
  const [light, streets, signTex, heights, layers] = await Promise.all([
    lightVolume(lay.light), texture(`${DIR}/streets.webp`, { aniso: 8 }), texture(`${DIR}/signs.webp`, { aniso: 8 }), pixels(`${DIR}/streets.webp`, 260, 260),
    loadLayers('scenes/hd', ['concrete_wall_008', 'box_profile_metal_sheet', 'factory_brick', 'asphalt_02', 'concrete_pavers_02']),
  ]);
  const noise = noiseTexture();
  noise.anisotropy = 4;

  /** How high the city stands at a point: the tallest thing within a pixel or two. */
  const roofAt = (x: number, z: number) => {
    const i = Math.min(259, Math.max(0, Math.round((x + 52) * 2.5))), j = Math.min(259, Math.max(0, Math.round((z + 52) * 2.5)));
    let h = 0;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
      const k = (Math.min(259, Math.max(0, j + a)) * 260 + Math.min(259, Math.max(0, i + b))) * 4 + 2;
      h = Math.max(h, heights.data[k]);
    }
    return (h / 255) * 36;
  };

  /** A height clear of every roof round about, changing smoothly as the camera moves. */
  const clearOf = (x: number, z: number, reach: number) => {
    let top = 0, sum = 0;
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
      const g = Math.exp(-(i * i + j * j) * 0.22);
      top += Math.pow(roofAt(x + (i * reach) / 3, z + (j * reach) / 3), 6) * g; sum += g;
    }
    return Math.pow(top / sum, 1 / 6) * 1.25 + 2.5;
  };

  /* Shared by everything that is drawn. */
  const mirror = new Mirror(GROUND);
  mirror.target.texture.generateMipmaps = true;
  mirror.target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  const uni = {
    tLight: { value: light }, tNoise: { value: noise }, tStreets: { value: streets }, tRefl: { value: mirror.target.texture },
    uNeonA: { value: new THREE.Color() }, uNeonB: { value: new THREE.Color() }, uLamp: { value: new THREE.Color() }, uSkyLight: { value: new THREE.Color() },
    uCeil: { value: new THREE.Vector3(lay.light.y0, lay.light.span, lay.light.pow) },
    uTime: { value: 0 }, uWinK: { value: 1 }, uWinDens: { value: 0.4 }, uGround: { value: GROUND }, uClipY: { value: -1e3 },
    uWet: { value: 1 }, uRain: { value: 1 }, uBeat: { value: 0 }, uTexMat: { value: mirror.textureMatrix },
    uRoad: { value: new THREE.Vector4(lay.roadHalf, lay.walk, 1, 0) },
    uHaze: { value: new THREE.Color() }, uGlowA: { value: new THREE.Color() }, uGlowB: { value: new THREE.Color() },
    uSignA: { value: new THREE.Color() }, uSignB: { value: new THREE.Color() },
    tSigns: { value: signTex }, uAudio: { value: blank as THREE.Texture | null }, uAudioOn: { value: 0 }, tCap: { value: blank as THREE.Texture }, uCap: { value: new THREE.Vector4(0, 1.78, 0, 0) },
    tLayC: { value: layers.color }, tLayN: { value: layers.relief }, uLayMean: { value: layers.mean },
    uDeep: { value: new THREE.Color() }, uPx: { value: 500 },
  };

  /* The city. */
  const cityMat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xffffff });
  cityMat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 aWall;
        attribute vec2 aSize;
        attribute vec2 aSeed;
        varying vec3 vWP; flat varying vec3 vON; varying vec2 vWall; flat varying vec2 vSize; flat varying vec2 vSeed; varying vec4 vRefl;
        uniform mat4 uTexMat;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vON = objectNormal; vWall = aWall; vSize = aSize; vSeed = aSeed; vRefl = uTexMat * vec4(vWP, 1.0);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${G.cityPars}`)
      .replace('#include <clipping_planes_fragment>', G.cityClip)
      .replace('#include <map_fragment>', G.citySurface)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cMetal;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(cN, 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = cEmit;')
      .replace('#include <lights_fragment_end>', G.cityLight);
  };
  cityMat.customProgramCacheKey = () => 'neon-city-hd';
  const bodies: THREE.Mesh[] = [];
  for (const name of ['City', 'Far']) {
    const g = part[name].geometry as THREE.BufferGeometry;
    for (const [from, to] of [['uv', 'aWall'], ['uv1', 'aSize'], ['uv2', 'aSeed']]) { g.setAttribute(to, g.getAttribute(from)); g.deleteAttribute(from); }
    const m = new THREE.Mesh(g, cityMat);
    m.userData.far = name === 'Far';
    scene.add(m);
    bodies.push(m);
  }
  const edgeMat = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
  const edges = new THREE.LineSegments(part.Lines.geometry, edgeMat);
  scene.add(edges);

  /* The bay. */
  const water = new THREE.Mesh(new THREE.CircleGeometry(420, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ uniforms: uni, vertexShader: G.waterVertex, fragmentShader: G.waterFragment }));
  water.position.y = 0.02;
  water.userData.far = true;
  scene.add(water);

  /* The sky. */
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.ShaderMaterial({ uniforms: uni, vertexShader: G.skyVertex, fragmentShader: G.skyFragment, side: THREE.BackSide, depthWrite: false }));
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  sky.userData.far = true;
  scene.add(sky);

  /* The signs. */
  const nS = lay.signs.length / 10;
  const signGeo = new THREE.BoxGeometry(1, 1, 1);
  const aSign = new Float32Array(nS * 4);
  const signs = new THREE.InstancedMesh(signGeo, new THREE.ShaderMaterial({ uniforms: uni, vertexShader: G.signVertex, fragmentShader: G.signFragment }), nS);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < nS; i++) {
    const [x, y, z, nx, nz, w, h, kind, group, seed] = lay.signs.slice(i * 10, i * 10 + 10);
    // A blade hangs edge-on to its wall; a board or a screen lies along it.
    q.setFromAxisAngle(up, Math.atan2(nx, nz) + (kind === 0 ? Math.PI / 2 : 0));
    signs.setMatrixAt(i, m4.compose(v1.set(x, y, z), q, v2.set(w, h, kind === 0 ? 0.05 : 0.06)));
    aSign.set([kind, group, seed, 0], i * 4);
  }
  signGeo.setAttribute('aSign', new THREE.InstancedBufferAttribute(aSign, 4));
  signs.frustumCulled = false;
  scene.add(signs);

  /* The traffic: along the streets, and along the lanes in the air. */
  const roads = lay.roads.map((r) => {
    const n = r.length / 2, s = [0];
    for (let i = 1; i < n; i++) s.push(s[i - 1] + Math.hypot(r[i * 2] - r[i * 2 - 2], r[i * 2 + 1] - r[i * 2 - 1]));
    return { r, s, len: s[n - 1] };
  }).filter((r) => r.len > 1.2);
  const total = roads.reduce((a, r) => a + r.len, 0);
  const N_ROAD = 1000, N_AIR = 260, N_CAR = N_ROAD + N_AIR;
  const cars: { road: number; at: number; v: number; dir: number; y: number }[] = [];
  for (let i = 0; i < N_ROAD; i++) {
    let k = hash(i * 3.1 + 0.3) * total, j = 0;
    while (j < roads.length - 1 && k > roads[j].len) k -= roads[j++].len;
    cars.push({ road: j, at: k, v: 0.5 + hash(i * 1.7) * 0.5, dir: hash(i * 5.3) < 0.5 ? 1 : -1, y: 0 });
  }
  const lanes = lay.air.length / 5;
  for (let i = 0; i < N_AIR; i++) cars.push({ road: -1 - (i % lanes), at: hash(i * 2.9) * 124, v: 4.5 + hash(i * 7.7) * 2.5, dir: i % (lanes * 2) < lanes ? 1 : -1, y: (hash(i * 9.1) - 0.5) * 0.5 });
  // A wedge of a car: its side in profile, drawn across; narrower at the top.
  const side: [number, number][] = [[-0.5, 0.12], [-0.5, 0.40], [-0.44, 0.46], [-0.26, 0.48], [-0.10, 0.70], [0.10, 0.70], [0.28, 0.46], [0.47, 0.36], [0.5, 0.30], [0.5, 0.12]];
  const merged = new THREE.BufferGeometry();
  {
    const P: number[] = [];
    const half = (y: number) => (y > 0.5 ? 0.36 : 0.48);
    const at = (k: number, s: number): [number, number, number] => { const [z, y] = side[k]; return [s * half(y), y, z]; };
    for (let k = 0; k < side.length; k++) {
      const k2 = (k + 1) % side.length, a = at(k, -1), b = at(k, 1), c = at(k2, 1), d = at(k2, -1);
      P.push(...a, ...d, ...c, ...a, ...c, ...b);
    }
    for (const s of [-1, 1]) for (let k = 1; k < side.length - 1; k++) {
      const a = at(0, s), b = at(k, s), c = at(k + 1, s);
      P.push(...(s > 0 ? [...a, ...b, ...c] : [...a, ...c, ...b]));
    }
    merged.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    merged.computeVertexNormals();
  }
  const carMesh = new THREE.InstancedMesh(merged, new THREE.ShaderMaterial({ uniforms: uni, vertexShader: G.carVertex, fragmentShader: G.carFragment, side: THREE.DoubleSide }), N_CAR);
  carMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  carMesh.frustumCulled = false;
  scene.add(carMesh);
  const nL = lay.lamps.length / 4;
  const glowPoints = (n: number) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aDir', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    const p = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { ...uni, uGain: { value: 1 } }, vertexShader: G.glowVertex, fragmentShader: G.glowFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    p.frustumCulled = false;
    scene.add(p);
    return p;
  };
  const carGlow = glowPoints(N_CAR * 2);
  for (const k of ['position', 'aDir']) (carGlow.geometry.getAttribute(k) as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < N_CAR; i++) {
    const c = carGlow.geometry.getAttribute('aCol') as THREE.BufferAttribute;
    c.setXYZ(i * 2, 1.5, 1.4, 1.15); c.setXYZ(i * 2 + 1, 1.5, 0.06, 0.03);
  }

  /* The street lamps: posts, and their light. */
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.018, 1, 0.018), new THREE.ShaderMaterial({ uniforms: uni, vertexShader: G.carVertex, fragmentShader: G.carFragment }), nL * 2);
  const lampGlow = glowPoints(nL);
  for (let i = 0; i < nL; i++) {
    const [x, z, nx, nz] = lay.lamps.slice(i * 4, i * 4 + 4);
    posts.setMatrixAt(i * 2, m4.compose(v1.set(x, GROUND + 0.32, z), q.identity(), v2.set(1, 0.64, 1)));
    q.setFromUnitVectors(up, v2.set(-nx, 0, -nz).normalize());
    posts.setMatrixAt(i * 2 + 1, m4.compose(v1.set(x - nx * 0.08, GROUND + 0.64, z - nz * 0.08), q, v2.set(1, 0.17, 1)));
    (lampGlow.geometry.getAttribute('position') as THREE.BufferAttribute).setXYZ(i, x - nx * 0.15, GROUND + 0.62, z - nz * 0.15);
  }
  posts.frustumCulled = false;
  scene.add(posts);

  /* Rain, in the city's scale: a storey is a quarter of a unit. */
  const rain = makeRain(5200);
  rain.uniforms.uBox.value.set(12, 8, 12);
  rain.uniforms.uVel.value.set(0.5, -5.2, 0.3);
  rain.uniforms.uLen.value = 0.16;
  scene.add(rain.lines);

  /* Reflections: the sky and the two neons, rebuilt when a colour changes. */
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null, envKey = '';
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), sky.material);
  envScene.add(envSky);
  const panels = [0, 1].map(() => new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const panel = (m: number, a: number, y: number, w: number, h: number) => {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), panels[m]);
    p.position.set(Math.cos(a) * 20, y, Math.sin(a) * 20);
    p.lookAt(0, y, 0);
    envScene.add(p);
  };
  for (let i = 0; i < 12; i++) panel(i % 2, i * 0.5236 + hash(i) * 0.3, -1 + hash(i * 3.3) * 7, 0.6 + hash(i * 1.9) * 2.2, 1.5 + hash(i * 2.7) * 5);

  /* Haze, with the searchlights in it. */
  const beamP = [0, 1, 2].map(() => new THREE.Vector4()), beamD = [0, 1, 2].map(() => new THREE.Vector4());
  const spots = [[-3, 3], [22, -28], [-32, 6]].map(([x, z]) => new THREE.Vector3(x, roofAt(x, z), z));
  const hazeUni = {
    tLight: uni.tLight, uNeonA: uni.uNeonA, uNeonB: uni.uNeonB, uLamp: uni.uLamp, uSkyLight: uni.uSkyLight, uCeil: uni.uCeil, tNoise: uni.tNoise, uTime: uni.uTime, uHaze: uni.uHaze,
    uDens: { value: 0.01 }, uBeamP: { value: beamP }, uBeamD: { value: beamD }, uBeamC: { value: new THREE.Color() }, uGlowK: { value: 1 },
  };
  const haze = new Haze(G.air, hazeUni, 26, 1.9, 2, true);
  haze.reach = 420;

  /* Camera and finish. */
  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.08, 900);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 1.0);
  const cinema = new Cinema(scene, camera);
  cinema.occlusion(0.55, 1.2);
  cinema.collectGlows();
  const shafts: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  const cine = { ao: 1, focus: 20, aperture: 0, lens: 0, shafts: 0, lights: shafts, clear: new THREE.Color(0, 0, 0) };
  const drive = new Walker(Array.from({ length: lay.drive.length / 2 }, (_, i) => [lay.drive[i * 2], GROUND + 0.3, lay.drive[i * 2 + 1]]));
  const cA = new THREE.Color(), cB = new THREE.Color(), cE = new THREE.Color(), cH = new THREE.Color();
  const target = new THREE.Vector3(), fwd = new THREE.Vector3();
  const LAMP = new THREE.Color(1.0, 0.62, 0.32);
  const scale = lay.light.scale;
  let traffic = 0, lastT = 0, mirrorOn = true;

  const placeCars = (t: number, dt: number, k: number, glow: number) => {
    const pos = carGlow.geometry.getAttribute('position') as THREE.BufferAttribute, dir = carGlow.geometry.getAttribute('aDir') as THREE.BufferAttribute;
    const nR = Math.round(N_ROAD * Math.min(1, k)), nA = Math.round(N_AIR * Math.min(1, k));
    for (let i = 0; i < N_CAR; i++) {
      const c = cars[i];
      c.at += c.v * dt * (c.road < 0 ? 1 : 0.9);
      const on = i < N_ROAD ? i < nR : i - N_ROAD < nA;
      let x = 0, y = -50, z = 0, dx = 0, dz = 1, s = 0.0001;
      if (on && c.road >= 0) {
        // To the end of its street, then it turns into another.
        let rd = roads[c.road];
        if (c.at > rd.len) { c.at = 0; c.road = Math.floor(hash(i * 1.31 + t) * roads.length); c.dir = hash(i * 3.7 + t) < 0.5 ? 1 : -1; rd = roads[c.road]; }
        const d = c.dir > 0 ? c.at : rd.len - c.at;
        let j = 1;
        while (j < rd.s.length - 1 && rd.s[j] < d) j++;
        const f = (d - rd.s[j - 1]) / Math.max(1e-4, rd.s[j] - rd.s[j - 1]), a = (j - 1) * 2;
        dx = (rd.r[a + 2] - rd.r[a]) * c.dir; dz = (rd.r[a + 3] - rd.r[a + 1]) * c.dir;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l; dz /= l;
        x = rd.r[a] + (rd.r[a + 2] - rd.r[a]) * f - dz * 0.19; z = rd.r[a + 1] + (rd.r[a + 3] - rd.r[a + 1]) * f + dx * 0.19;
        y = GROUND + 0.005;
        s = 0.155 * Math.min(1, c.at * 4, (rd.len - c.at) * 4);
      } else if (on) {
        const a = (-1 - c.road) * 5, A = lay.air;
        const f = (((c.at / 124) % 1) + 1) % 1, g = c.dir > 0 ? f : 1 - f;
        dx = (A[a + 2] - A[a]) * c.dir; dz = (A[a + 3] - A[a + 1]) * c.dir;
        const l = Math.hypot(dx, dz);
        dx /= l; dz /= l;
        x = A[a] + (A[a + 2] - A[a]) * g - dz * 0.3; z = A[a + 1] + (A[a + 3] - A[a + 1]) * g + dx * 0.3;
        y = A[a + 4] + c.y + c.dir * 0.3;
        s = 0.2 * Math.min(1, f * 20, (1 - f) * 20);
      }
      // Nothing drives through the camera.
      if (Math.abs(x - camera.position.x) + Math.abs(z - camera.position.z) + Math.abs(y - camera.position.y) < 0.75) s = 0.0001;
      q.setFromAxisAngle(up, Math.atan2(dx, dz));
      carMesh.setMatrixAt(i, m4.compose(v1.set(x, y, z), q, v2.set(s, s, s * 2.3)));
      const hx = dx * s * 1.18, hz = dz * s * 1.18, w = s > 0.01 ? 1 : 0;
      pos.setXYZ(i * 2, x + hx, w ? y + s * 0.3 : -90, z + hz); pos.setXYZ(i * 2 + 1, x - hx, w ? y + s * 0.3 : -90, z - hz);
      dir.setXYZW(i * 2, dx, 0.12, dz, 1); dir.setXYZW(i * 2 + 1, -dx, 0.12, -dz, 1);
    }
    pos.needsUpdate = dir.needsUpdate = carMesh.instanceMatrix.needsUpdate = true;
    void glow;
  };

  const runtime: SceneRuntime & { scene?: THREE.Scene } = {
    update(u) {
      const t = u.iTime.value as number;
      const dt = Math.min(0.1, Math.max(0, t - lastT));
      lastT = t;
      const beat = Math.min(2, beatPulse(u));
      linColour(u.neon_color.value, cA);
      linColour(u.glow_color.value, cB);
      linColour(u.edges_color.value, cE);
      linColour(u.haze_color.value, cH);
      uni.uTime.value = t;
      uni.uBeat.value = Math.min(1, beat);

      // Neon: the signs of each group, and the light of theirs the city is standing in.
      const na = react(u, 'neon') * (0.92 + 0.08 * Math.sin(t * 1.7)), nb = react(u, 'glow') * (0.92 + 0.08 * Math.sin(t * 1.3 + 2));
      const kick = 1 + beat * 0.6;
      uni.uSignA.value.copy(cA).multiplyScalar(1.35 * na);
      uni.uSignB.value.copy(cB).multiplyScalar(1.35 * nb);
      uni.uNeonA.value.copy(cA).multiplyScalar(1.9 * scale[1] * na * kick);
      uni.uNeonB.value.copy(cB).multiplyScalar(1.9 * scale[2] * nb * kick);
      uni.uLamp.value.copy(LAMP).multiplyScalar(1.5 * scale[3]);
      uni.uGlowA.value.copy(cA).multiplyScalar(0.11 * na);
      uni.uGlowB.value.copy(cB).multiplyScalar(0.11 * nb);
      feedAudio(u, uni);
      if (!uni.uAudio.value) uni.uAudio.value = blank;
      const cap = ((u.iCaptureOn?.value as number) ?? 0) > 0.5;
      uni.tCap.value = cap ? (u.iCapture.value as THREE.Texture) : blank;
      uni.uCap.value.set(cap ? 1 : 0, (u.iCaptureAspect?.value as number) || 16 / 9, (u.iCaptureMirror?.value as number) || 0, 0);

      const w = react(u, 'windows');
      uni.uWinK.value = 1.15 * Math.pow(w, 0.8);
      uni.uWinDens.value = Math.min(0.85, 0.08 + w * 0.26);

      edges.visible = shown(u, 'edges');
      edgeMat.color.copy(cE).multiplyScalar(react(u, 'edges') * (1 + beat * 0.8) * 1.1);

      // The air, and the night above it, in the haze's colour.
      const hz = shown(u, 'haze') ? react(u, 'haze') : 0;
      uni.uHaze.value.copy(cH).multiplyScalar(0.85).addScalar(0.001);
      uni.uSkyLight.value.copy(cH).multiplyScalar(2.6).add(cE.setRGB(0.035, 0.045, 0.075));
      uni.uDeep.value.copy(cH).multiplyScalar(0.12);
      hazeUni.uDens.value = 0.0012 + hz * 0.019;
      hazeUni.uGlowK.value = 1;

      const wet = shown(u, 'rain') ? Math.min(1, react(u, 'rain')) : 0;
      uni.uWet.value = wet > 0 ? 0.55 + 0.45 * Math.min(1, wet * 1.6) : 0.12;
      uni.uRain.value = wet;
      rain.lines.visible = wet > 0.02;

      // Traffic, with the lamps of each car; on the kick the lights surge.
      const tr = shown(u, 'traffic') ? react(u, 'traffic') : 0;
      carMesh.visible = carGlow.visible = tr > 0.01;
      traffic = tr;

      // Searchlights, on the full sections.
      const beams = shown(u, 'beams') ? react(u, 'beams') : 0;
      hazeUni.uBeamC.value.copy(cB).lerp(cE.setRGB(1, 1, 1), 0.6);
      for (let i = 0; i < 3; i++) {
        beamP[i].set(spots[i].x, spots[i].y, spots[i].z, beams * 0.10 * kick);
        const a = t * (0.13 + i * 0.03) + i * 2.1, e = 0.95 + 0.25 * Math.sin(t * 0.17 + i);
        beamD[i].set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e), 0);
      }

      bloom.strength = 0.10 + react(u, 'bloom') * 0.34 + beat * 0.16;
      cine.ao = shown(u, 'ao') ? react(u, 'ao') : 0;
      cine.lens = shown(u, 'lens') ? react(u, 'lens') * 0.6 : 0;
      cine.shafts = 0;

      // Camera on the shared rig, along the chosen route.
      const route = option(u, 'route', ROUTES.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = Math.min(3, Math.max(0.35, u.iCamDist.value as number));
      const hgt = Math.min(1.5, Math.max(-1.5, u.iCamHeight.value as number));
      camera.fov = Math.min(110, Math.max(20, u.iCamFov.value as number));
      camera.near = 0.2;
      if (shown(u, 'drive')) {
        // Down in the streets, at the wheel.
        camera.near = 0.03;
        hazeUni.uDens.value *= 0.42;
        hazeUni.uGlowK.value = 0.42;
        bloom.strength *= 0.7;
        drive.place(camera, t * (0.9 + react(u, 'drive') * 1.4) + orbit * 3, t, 0.05, 3);
        camera.position.y = GROUND + Math.max(0.1, 0.24 + hgt * 0.2);
        mirror.height = GROUND;
        cine.focus = 4;
      } else if (route === 0) {
        const r = 46 * dist;
        camera.position.set(Math.sin(orbit) * r, 0, -Math.cos(orbit) * r);
        camera.position.y = Math.max(clearOf(camera.position.x, camera.position.z, 5), 25 + hgt * 24);
        // Close in, it looks down on the middle less steeply than over it.
        target.set(-Math.sin(orbit) * 8, 6, Math.cos(orbit) * 8);
        camera.lookAt(target);
        mirror.height = GROUND;
      } else if (route === 1) {
        // A figure of eight over the rooftops, and between the tallest, looking ahead and down.
        const a = t * 0.045 + orbit * 0.2;
        const at = (k: number) => v1.set(Math.sin(k) * 32 * dist, 0, Math.sin(k * 2) * 18 * dist);
        let top = 0, sum = 0;
        for (let i = -6; i <= 6; i++) { at(a + i * 0.035); const g = Math.exp(-i * i * 0.08), h = Math.max(11, roofAt(v1.x, v1.z) + 2.4); top += Math.pow(h, 8) * g; sum += g; }
        const y = Math.pow(top / sum, 1 / 8) + Math.max(0.6, 1.5 + hgt * 9);
        at(a);
        camera.position.set(v1.x, y, v1.z);
        at(a + 0.3);
        target.set(v1.x, y - 5.2, v1.z);
        camera.lookAt(target);
        // Bank into the turns.
        camera.rotateZ(-Math.cos(a) * Math.sin(a * 2) * 0.12);
        mirror.height = GROUND;
      } else {
        // Low over the bay, the skyline and its reflection.
        const r = Math.max(58, 84 * dist); // never ashore
        camera.position.set(Math.sin(orbit) * r, Math.max(0.5, 2.4 + hgt * 12), -Math.cos(orbit) * r);
        target.set(0, 14.5, 0);
        camera.lookAt(target);
        mirror.height = 0.02;
      }
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      mirrorOn = uni.uWet.value > 0.2 || mirror.height < 1;
      uni.uRoad.value.z = mirrorOn && mirror.height > 1 ? 1 : 0;
      placeCars(t, dt, traffic, kick);

      rain.uniforms.uTime.value = t;
      camera.getWorldDirection(fwd);
      rain.uniforms.uCenter.value.copy(camera.position).addScaledVector(fwd, 4.5);
      rain.uniforms.uAmount.value = wet;
      rain.uniforms.uColor.value.copy(cH).multiplyScalar(0.6).addScalar(0.025).add(cE.copy(cA).add(cB).multiplyScalar(0.018));

      // The env follows the colours.
      const key = [cA, cB, cH].map((c) => c.getHexString()).join();
      if (key !== envKey) {
        envKey = key;
        panels[0].color.copy(cA).multiplyScalar(1.5);
        panels[1].color.copy(cB).multiplyScalar(1.5);
        envRT?.dispose();
        envRT = pmrem.fromScene(envScene, 0.01, 0.1, 100);
        scene.environment = envRT.texture;
      }
    },
    render(r, rt) {
      if (mirrorOn) {
        uni.uClipY.value = mirror.height + 0.012;
        uni.tRefl.value = blank; // it cannot read what it is being drawn into
        mirror.update(r, scene, camera, [water, rain.lines, edges], cine.clear);
        rain.lines.visible = uni.uRain.value > 0.02;
        edges.visible = edgeMat.color.r + edgeMat.color.g + edgeMat.color.b > 0.001;
        uni.tRefl.value = mirror.target.texture;
        uni.uClipY.value = -1e3;
      }
      cinema.render(r, rt, cine);
      haze.render(r, camera, cinema.depth, rt);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), Hh = Math.max(1, Math.floor(h));
      camera.aspect = W / Hh;
      camera.updateProjectionMatrix();
      uni.uPx.value = Hh;
      bloom.setSize(W, Hh);
      cinema.setSize(W, Hh);
      mirror.setSize(W, Hh);
      haze.setSize(W, Hh);
    },
  };
  // The lamps never change but for where they are seen from.
  for (let i = 0; i < nL; i++) {
    (lampGlow.geometry.getAttribute('aCol') as THREE.BufferAttribute).setXYZ(i, LAMP.r * 2.2, LAMP.g * 2.2, LAMP.b * 2.2);
  }
  void bodies;
  runtime.scene = scene;
  return runtime;
}

const bufferShader = sceneBuffer('Neon City', 'scene-neon-city.ts');

/* The image pass: anti-aliased, filmic, a soft vignette and a little grain. */
const imageShader = `${imageHead}
${hdImageHead}
void main(){
  vec3 c = hdTone(hdScene(vUv, 1.0) * 1.05);
  gl_FragColor = vec4(hdFinish(c, 0.5, 0.028), 1.0);
}
`;

export const neonCity: ShaderDef = {
  id: 'neon_city',
  name: 'Neon City',
  description:
    'A scene shader: a cyberpunk city on an island in the rain — rooms behind the windows, neon signs pooling light in wet streets and hanging in the haze, traffic on the ground and in the air.',
  bufferShader,
  imageShader,
  scene: { url: 'scenes/neon-city-hd.glb', setup: setupNeonCity },
  palettes: [
    { name: 'Neon', colors: { neon: '#ff2bd6', glow: '#22e6ff', edges: '#36f0ff', haze: '#140a2e' } },
    { name: 'Blade', colors: { neon: '#ff8a1f', glow: '#1fd2c2', edges: '#ffb35c', haze: '#1a1208' } },
    { name: 'Toxic', colors: { neon: '#8dff2a', glow: '#b04dff', edges: '#8dff2a', haze: '#0b1a0c' } },
    { name: 'Ice', colors: { neon: '#bfe4ff', glow: '#3d7bff', edges: '#e8f6ff', haze: '#0a1424' } },
    { name: 'Inferno', colors: { neon: '#ff2a1a', glow: '#ff9a1f', edges: '#ff4a2a', haze: '#1f0605' } },
  ],
  elements: [
    {
      id: 'route',
      name: 'Route',
      description:
        'Where the camera goes: an orbit round the city, a figure of eight over the rooftops, or low outside it looking up at the skyline.',
      defaultBand: 'none',
      defaultAmount: 0,
      defaultLevel: 1 / ROUTES.length,
      canHide: false,
      defaultVisible: true,
      options: ROUTES,
    },
    {
      id: 'neon',
      name: 'Neon',
      description: 'The first neon colour and how hard its lights burn in the streets.',
      defaultBand: 'low',
      defaultAmount: 0.8,
      defaultLevel: 1.0,
      canHide: false,
      defaultVisible: true,
      defaultColor: '#ff2bd6',
    },
    {
      id: 'glow',
      name: 'Glow',
      description: 'The second neon colour, on the lights between the first.',
      defaultBand: 'mid',
      defaultAmount: 0.7,
      defaultLevel: 1.0,
      canHide: false,
      defaultVisible: true,
      defaultColor: '#22e6ff',
    },
    {
      id: 'windows',
      name: 'Windows',
      description: 'How many windows are lit and how brightly. Up, the city comes alive.',
      defaultBand: 'high',
      defaultAmount: 0.4,
      defaultLevel: 1.0,
      canHide: false,
      defaultVisible: true,
    },
    {
      id: 'edges',
      name: 'Outlines',
      description: 'The buildings traced in light. Put it on the hats and the city flashes its wireframe.',
      defaultBand: 'high',
      defaultAmount: 0.3,
      defaultLevel: 0.05,
      canHide: true,
      defaultVisible: true,
      defaultColor: '#36f0ff',
    },
    {
      id: 'haze',
      name: 'Haze',
      description: 'Fog colour and density. Hide for clear air all the way out.',
      defaultBand: 'none',
      defaultAmount: 0.3,
      defaultLevel: 1.0,
      canHide: true,
      defaultVisible: true,
      defaultColor: '#140a2e',
    },
    {
      id: 'bloom',
      name: 'Bloom',
      description: 'How far the light spills into the air around it.',
      defaultBand: 'low',
      defaultAmount: 0.5,
      defaultLevel: 1.0,
      canHide: false,
      defaultVisible: true,
    },
    { id: 'rain', name: 'Rain', description: 'Rain in the air and how wet the streets are: they mirror the neon. Hide for a dry night.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'traffic', name: 'Traffic', description: 'How many cars are out, in the streets and in the lanes between the towers.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.9, canHide: true, defaultVisible: true },
    { id: 'beams', name: 'Searchlights', description: 'Three searchlights sweeping the haze from the roofs. Put them on the full sections.', defaultBand: 'mid', defaultAmount: 0.5, defaultLevel: 0.35, canHide: true, defaultVisible: true },
    { id: 'drive', name: 'Street Drive', description: 'Show it to take the camera off its route and down into the streets, driving a loop under the signs; the level is the speed.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.5, canHide: true, defaultVisible: false },
    lensElement,
    aoElement,
  ],
};
