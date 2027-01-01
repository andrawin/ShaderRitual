/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/*
 * What the remastered scenes (Neon City, Overtime, Neapolis, Leviathan) share,
 * on top of the Cinema finish in soviet-cinema.ts:
 *
 *   Haze        light in the air: a ray marched through each pixel at half
 *               size, the scene saying how thick the air is and how lit
 *   Layers      Poly Haven surfaces as two texture arrays, so a material can
 *               have any of them for two texture units (a Mac has sixteen)
 *   remaster    an old low-resolution material given one of those surfaces:
 *               grain, relief and gloss in world space over its own colours
 *   hdImage     the image pass: anti-aliasing, filmic tone, a little lens
 */

/* ------------------------------- Loading ------------------------------- */

const at = (url: string) => new URL(url, document.baseURI).href;

/** An image's raw bytes, RGBA. */
export async function pixels(url: string, w?: number, h?: number) {
  const r = await fetch(at(url));
  if (!r.ok) throw new Error(`${r.status} fetching ${url}`);
  const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = document.createElement('canvas');
  c.width = w ?? bmp.width; c.height = h ?? bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return { data: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
}

export async function texture(url: string, opts: { srgb?: boolean; repeat?: boolean; aniso?: number; flipY?: boolean } = {}) {
  const t = await new THREE.TextureLoader().loadAsync(at(url));
  if (opts.srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.flipY = opts.flipY ?? true;
  t.anisotropy = opts.aniso ?? 4;
  return t;
}

/** Tileable smooth noise, four octaves apart in the four channels. */
export function noiseTexture(N = 256) {
  const data = new Uint8Array(N * N * 4);
  const rnd = (x: number, y: number, s: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
  const layer = (f: number, s: number, x: number, y: number) => {
    const u = (x / N) * f, v = (y / N) * f, i = Math.floor(u), j = Math.floor(v);
    const a = u - i, b = v - j, sa = a * a * (3 - 2 * a), sb = b * b * (3 - 2 * b), w = (k: number) => k % f;
    return (rnd(i, j, s) * (1 - sa) + rnd(w(i + 1), j, s) * sa) * (1 - sb) + (rnd(i, w(j + 1), s) * (1 - sa) + rnd(w(i + 1), w(j + 1), s) * sa) * sb;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let c = 0; c < 4; c++) {
    const f = [4, 8, 16, 32][c];
    data[(y * N + x) * 4 + c] = 255 * (layer(f, c, x, y) * 0.55 + layer(f * 2, c + 9, x, y) * 0.28 + layer(f * 4, c + 19, x, y) * 0.17);
  }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** A soft round glow. */
export function glowSprite(power = 2) {
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const x = ((i % N) + 0.5) / N * 2 - 1, y = (Math.floor(i / N) + 0.5) / N * 2 - 1;
    const v = Math.pow(Math.max(0, 1 - Math.hypot(x, y)), power) * 255;
    data.set([v, v, v, v], i * 4);
  }
  const t = new THREE.DataTexture(data, N, N);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/* -------------------------------- Haze --------------------------------- */

const quadVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/**
 * Light in the air. The scene gives `air`: GLSL defining
 *   vec4 air(vec3 p, vec3 dir)   // light scattered per unit, and density
 * and it is marched from the eye to whatever the pixel shows (or `reach`).
 * The march is dithered, drawn at half size and smoothed back up along depth.
 */
export class Haze {
  readonly uniforms: Record<string, { value: any }>;
  reach = 100;
  private rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
  private march: FullScreenQuad;
  private lay: FullScreenQuad;
  private up: THREE.ShaderMaterial;
  constructor(air: string, uniforms: Record<string, { value: any }>, steps = 20, /** How the steps crowd towards the eye: 1 is even. */ crowd = 1.7, private div = 2, /** GLSL: vec3 beams(eye, dir, far), light added along the whole ray. */ beams = false) {
    this.uniforms = Object.assign(uniforms, {
      tDepth: { value: null }, uInvP: { value: new THREE.Matrix4() }, uCamW: { value: new THREE.Matrix4() }, uReach: { value: 100 }, uSeed: { value: 0 },
    });
    this.march = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: quadVertex, depthTest: false, depthWrite: false,
      fragmentShader: /* glsl */ `
        precision highp float;
        precision highp sampler3D;
        uniform sampler2D tDepth;
        uniform mat4 uInvP;
        uniform mat4 uCamW;
        uniform float uReach;
        uniform float uSeed;
        varying vec2 vUv;
        ${air}
        void main(){
          float d = texture2D(tDepth, vUv).x;
          vec4 v = uInvP * vec4(vec3(vUv, d) * 2.0 - 1.0, 1.0);
          v.xyz /= v.w;
          float far = min(length(v.xyz), uReach);
          vec3 dir = mat3(uCamW) * normalize(v.xyz), eye = uCamW[3].xyz;
          float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uSeed * 5.588238, vec2(0.06711056, 0.00583715))));
          vec3 sum = vec3(0.0);
          float T = 1.0, last = 0.0;
          for (int i = 0; i < ${steps}; i++) {
            float s = pow((float(i) + 1.0) / ${steps}.0, ${crowd.toFixed(2)}) * far;
            float dt = s - last;
            vec4 a = air(eye + dir * (last + dt * j), dir);
            float t = exp(-a.a * dt);
            sum += T * a.rgb * dt * (a.a > 1e-5 ? (1.0 - t) / (a.a * dt) : 1.0);
            T *= t;
            last = s;
          }
          ${beams ? 'sum += beams(eye, dir, far);' : ''}
          gl_FragColor = vec4(min(sum, vec3(60.0)), T);
        }`,
    }));
    this.up = new THREE.ShaderMaterial({
      uniforms: { tAir: { value: this.rt.texture }, tDepth: this.uniforms.tDepth, uTexel: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2() } },
      vertexShader: quadVertex, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D tAir;
        uniform sampler2D tDepth;
        uniform vec2 uTexel;
        uniform vec2 uNF;
        varying vec2 vUv;
        float lin(vec2 uv){ float z = texture2D(tDepth, uv).x; return uNF.x * uNF.y / (uNF.y - z * (uNF.y - uNF.x)); }
        void main(){
          float z = lin(vUv);
          vec4 acc = vec4(0.0);
          float w = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 o = vUv + vec2(float(x), float(y)) * uTexel;
            float k = exp(-abs(lin(o) - z) / z * 24.0) * (x == 0 && y == 0 ? 1.0 : 0.7) + 1e-4;
            acc += texture2D(tAir, o) * k;
            w += k;
          }
          gl_FragColor = acc / w;
        }`,
    });
    this.lay = new FullScreenQuad(this.up);
  }
  setSize(w: number, h: number) {
    const W = Math.max(1, Math.floor(w / this.div)), H = Math.max(1, Math.floor(h / this.div));
    this.rt.setSize(W, H);
    this.up.uniforms.uTexel.value.set(1 / W, 1 / H);
  }
  render(r: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, depth: THREE.Texture, out: THREE.WebGLRenderTarget) {
    this.uniforms.tDepth.value = depth;
    this.uniforms.uInvP.value.copy(camera.projectionMatrixInverse);
    this.uniforms.uCamW.value.copy(camera.matrixWorld);
    this.uniforms.uReach.value = this.reach;
    this.uniforms.uSeed.value = (this.uniforms.uSeed.value + 1) % 64;
    this.up.uniforms.uNF.value.set(camera.near, camera.far);
    const auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(this.rt);
    this.march.render(r);
    r.setRenderTarget(out);
    this.lay.render(r);
    r.autoClear = auto;
  }
}

/* ------------------------------- Surfaces ------------------------------ */

export interface Layers { color: THREE.DataArrayTexture; relief: THREE.DataArrayTexture; mean: THREE.Color[]; index: Record<string, number> }

/**
 * Surfaces packed by tools/pack-layers.py: <dir>/<id>_c.webp is the colour,
 * <id>_n.webp the normal's x and y and, in blue, the roughness.
 */
export async function loadLayers(dir: string, ids: string[], aniso = 8): Promise<Layers> {
  const files = await Promise.all(ids.flatMap((id) => [pixels(`${dir}/${id}_c.webp`), pixels(`${dir}/${id}_n.webp`)]));
  const { w, h } = files[0];
  const col = new Uint8Array(w * h * 4 * ids.length), rel = new Uint8Array(w * h * 4 * ids.length);
  const mean: THREE.Color[] = [];
  ids.forEach((_, i) => {
    const c = files[i * 2].data;
    col.set(c, i * w * h * 4);
    rel.set(files[i * 2 + 1].data, i * w * h * 4);
    let r = 0, g = 0, b = 0, n = 0;
    for (let k = 0; k < c.length; k += 4 * 37) { r += (c[k] / 255) ** 2.2; g += (c[k + 1] / 255) ** 2.2; b += (c[k + 2] / 255) ** 2.2; n++; }
    mean.push(new THREE.Color(r / n, g / n, b / n));
  });
  const make = (data: Uint8Array) => {
    const t = new THREE.DataArrayTexture(data, w, h, ids.length);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
    return t;
  };
  return { color: make(col), relief: make(rel), mean, index: Object.fromEntries(ids.map((id, i) => [id, i])) };
}

export interface Surface {
  /** Which layer, and how many metres one tile of it covers. */
  layer: string; tile: number;
  /** 0 keeps the material's own colour (the layer only varies it); 1 is the layer's colour, tinted by the material's average. */
  own?: number;
  /** Strength of the grain in the colour, the relief, and how far gloss follows the layer. */
  grain?: number; relief?: number; gloss?: number;
  /** Roughness added to the layer's. */
  rough?: number;
  tint?: THREE.Color;
}

export const surfacePars = /* glsl */ `
uniform highp sampler2DArray tLayC;
uniform highp sampler2DArray tLayN;
uniform vec4 uLay;      // layer, tiles per metre, own colour, grain
uniform vec4 uLay2;     // relief, gloss, rough bias
uniform vec3 uLayMean;
uniform vec3 uLayTint;
varying vec3 vSurfP;
varying vec3 vSurfN;
vec3 surfW;
vec3 surfC;
vec3 surfR;
vec3 surfNW;
void surfSample(){
  vec3 n = normalize(vSurfN);
  surfW = pow(abs(n), vec3(5.0));
  surfW /= surfW.x + surfW.y + surfW.z;
  vec3 p = vSurfP * uLay.y;
  surfC = vec3(0.0); surfR = vec3(0.0); surfNW = vec3(0.0);
  float l = uLay.x;
  // Gradients taken outside the branches, where they are defined.
  vec3 dx = dFdx(p), dy = dFdy(p);
  if (surfW.x > 0.02) { vec3 r = textureGrad(tLayN, vec3(p.zy, l), dx.zy, dy.zy).rgb; surfC += textureGrad(tLayC, vec3(p.zy, l), dx.zy, dy.zy).rgb * surfW.x; surfR += r * surfW.x; surfNW += vec3(0.0, r.y * 2.0 - 1.0, r.x * 2.0 - 1.0) * surfW.x; }
  if (surfW.y > 0.02) { vec3 r = textureGrad(tLayN, vec3(p.xz, l), dx.xz, dy.xz).rgb; surfC += textureGrad(tLayC, vec3(p.xz, l), dx.xz, dy.xz).rgb * surfW.y; surfR += r * surfW.y; surfNW += vec3(r.x * 2.0 - 1.0, 0.0, 1.0 - r.y * 2.0) * surfW.y; }
  if (surfW.z > 0.02) { vec3 r = textureGrad(tLayN, vec3(p.xy, l), dx.xy, dy.xy).rgb; surfC += textureGrad(tLayC, vec3(p.xy, l), dx.xy, dy.xy).rgb * surfW.z; surfR += r * surfW.z; surfNW += vec3(r.x * 2.0 - 1.0, r.y * 2.0 - 1.0, 0.0) * surfW.z; }
  surfC = pow(surfC, vec3(2.2));
}`;

type Shader = { uniforms: Record<string, { value: any }>; vertexShader: string; fragmentShader: string };

/**
 * Give a standard material a surface, in world space (so for things that do
 * not move). `extra` edits the shader further, after the surface is in.
 */
export function remaster(m: THREE.MeshStandardMaterial, L: Layers, s: Surface, key = '', extra?: (sh: Shader) => void) {
  const i = L.index[s.layer];
  const uni = {
    tLayC: { value: L.color }, tLayN: { value: L.relief },
    uLay: { value: new THREE.Vector4(i, 1 / s.tile, s.own ?? 0, s.grain ?? 1) },
    uLay2: { value: new THREE.Vector4(s.relief ?? 1, s.gloss ?? 1, s.rough ?? 0, 0) },
    uLayMean: { value: L.mean[i] }, uLayTint: { value: s.tint ?? new THREE.Color(1, 1, 1) },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurfP;\nvarying vec3 vSurfN;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSurfP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSurfN = mat3(modelMatrix) * objectNormal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${surfacePars}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        surfSample();
        {
          vec3 g = mix(vec3(1.0), surfC / max(uLayMean, vec3(0.004)), uLay.w);
          diffuseColor.rgb = mix(diffuseColor.rgb * min(g, vec3(3.0)), surfC * uLayTint, uLay.z);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(mix(roughnessFactor, surfR.b, uLay2.y) + uLay2.z, 0.05, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = normalize(normal + (viewMatrix * vec4(surfNW * uLay2.x, 0.0)).xyz);`);
    extra?.(sh);
  };
  m.customProgramCacheKey = () => `hd-surface-${key}`;
  m.needsUpdate = true;
  return uni;
}

/* ------------------------------ Image pass ------------------------------ */

/**
 * GLSL for the image pass, after scene-kit's imageHead: hdScene(uv) is the
 * frame anti-aliased, crisped a little, with the lens's fringe at its edges;
 * hdFinish grades what it is given (already tone-mapped) for the screen.
 */
export const hdImageHead = /* glsl */ `
vec3 hdScene(vec2 uv, float fringe){
  vec2 d = uv - 0.5;
  vec3 c = fxaaHDR(iChannel0, uv);
  // Crisp: what anti-aliasing takes off the texture, a little is put back.
  vec2 px = 1.0 / iResolution.xy;
  vec3 b = 0.25 * (texture2D(iChannel0, uv + vec2(px.x, 0.0)).rgb + texture2D(iChannel0, uv - vec2(px.x, 0.0)).rgb
                 + texture2D(iChannel0, uv + vec2(0.0, px.y)).rgb + texture2D(iChannel0, uv - vec2(0.0, px.y)).rgb);
  c = max(c + clamp((c - b) * 0.35, -0.12 * c, 0.12 * c), 0.0);
  float fr = smoothstep(0.2, 0.55, length(d)) * fringe;
  if (fr > 0.0) { c.r = mix(c.r, texture2D(iChannel0, uv + d * 0.0022).r, fr); c.b = mix(c.b, texture2D(iChannel0, uv - d * 0.0022).b, fr); }
  return c;
}
vec3 hdTone(vec3 c){ return pow(aces(c), vec3(1.0 / 2.2)); }
vec3 hdFinish(vec3 c, float vignette, float gr){
  vec2 d = vUv - 0.5;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  // Cool in the darks, a breath of warmth in the lights.
  c += vec3(-0.008, 0.002, 0.014) * (1.0 - l) * (1.0 - l) + vec3(0.010, 0.003, -0.008) * l * l;
  c *= 1.0 - vignette * smoothstep(0.3, 0.95, length(d * vec2(1.0, 0.8)) * 1.3);
  c += (grain(vUv * iResolution.xy) - 0.5) * gr * (1.0 - 0.5 * l);
  return clamp(c, 0.0, 1.0);
}`;

/** The finish elements the remastered scenes add. */
export const lensElement = { id: 'lens', name: 'Lens', description: 'Shafts of light from the lamps, ghosts across the frame and a blue streak through the brightest of them; they flare on the kick.', defaultBand: 'sig1' as const, defaultAmount: 0.3, defaultLevel: 0.4, canHide: true, defaultVisible: true };
export const aoElement = { id: 'ao', name: 'Ambient Occlusion', description: 'Contact shadows wherever things meet. Hide it to save the graphics card some work.', defaultBand: 'none' as const, defaultAmount: 0, defaultLevel: 1, canHide: true, defaultVisible: true };
