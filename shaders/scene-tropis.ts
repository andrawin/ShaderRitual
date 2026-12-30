/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The terminal, the buses, the food carts, the shophouses, the monument, the
 * stadium and the palms are modelled and their occlusion baked in Blender by
 * tools/build-tropis.py; props, materials and sky from Poly Haven (CC0),
 * packed by tools/prep-soviet.mjs. The people are Atahan3D's characters
 * (CC-BY-4.0), rigged by tools/build-goths.py. From Sketchfab, all CC-BY-4.0,
 * packed by tools/prep-tropis-kit.mjs: "Torino 2022" by FrankFkN, "Toyota
 * Avanza" by Nieve5677, "Gerobak Lumpia" by billionlioe, "Asian Themed Low
 * Poly Night City Buildings" by 99.Miles, and the towers of "Jakarta, Java,
 * Indonesia" by jack.simmons (buildings © OpenStreetMap contributors, ODbL).
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { bolt, hash, imageHead, linColour, makeBeams, makeGate, option, react, sceneBuffer, shown } from './scene-kit';
import {
  animateActor, byName, cinemaElements, dressHD, feedAudio, glowTexture, ground, loadCast, loadSky, makeLamp, makeRain,
  materialOf, standHeight, takePart, weathered, windowUniforms, type Actor, type CastId,
} from './soviet-kit';
import { Cinema, Mirror, type CinemaLight } from './soviet-cinema';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadSceneGLB } from '../scene-loader';

/*
 * "Tropis" — a scene shader: tropical Soviet. Jakarta, two in the morning.
 *
 * A city bus terminal under slab canopies on round columns, its tube lights
 * buzzing, TERMINAL BLOK M in red neon over the ticket windows, an LED board
 * reading out the regulations in formal Indonesian. The last minibuses idle
 * in the bays, lit inside. Across the road a row of shophouses, shutters
 * down, the shop signs lightboxes; food carts on the pavement, steam rising,
 * a few people round the bakso. At the roundabout a farmer-soldier and a
 * mother offering rice, in bronze, in the Soviet manner; beyond, the great
 * ring roof of a stadium. Coconut palms, sodium light, moths, heavy air, wet
 * asphalt, and a storm somewhere out over the sea.
 */

const VIEWS = ['Peron', 'Warung', 'Tugu', 'Jalan', 'Atas', 'Kota'];
/** The sound words that burst on the kicks. */
const SFX = ['DUAR!', 'JEDER!', 'DOR!', 'BRAK!', 'CETAR!', 'DUG!'];

/**
 * The comic finish: the ink from the cinema pass (marked -8) laid in solid;
 * the light in flat bands, punchy, the shadows a deep indigo rather than
 * black, halftone dots through them; off-white paper with its fibres; a
 * black panel border and a white gutter.
 */
const comicImage = (head: string) => `${head}
uniform float grain_react;
uniform float grain_visible;
float hp(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 page(vec2 uv){
  vec2 P = uv * iResolution.xy;
  vec3 raw = texture2D(iChannel0, uv).rgb;
  vec3 paper = vec3(0.96, 0.93, 0.85) * (0.97 + 0.03 * hp(floor(P / 3.0)));
  vec3 inkC = vec3(0.035, 0.03, 0.06);
  vec3 c;
  if (min(raw.r, min(raw.g, raw.b)) < -2.0) {
    c = inkC;
  } else {
    c = pow(aces(max(raw, 0.0) * 1.25), vec3(1.0 / 2.2));
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    // Punchy, then the film's colours: each tone pulled toward its place on
    // a map from indigo through purple and hot pink to yellow, the thing's own
    // colour kept in part.
    c = clamp(mix(vec3(l), c, 1.7), 0.0, 1.0);
    vec3 gm = l < 0.3 ? mix(vec3(0.07, 0.04, 0.22), vec3(0.36, 0.1, 0.55), l / 0.3)
            : l < 0.6 ? mix(vec3(0.36, 0.1, 0.55), vec3(1.0, 0.24, 0.55), (l - 0.3) / 0.3)
            : l < 0.85 ? mix(vec3(1.0, 0.24, 0.55), vec3(1.0, 0.82, 0.28), (l - 0.6) / 0.25)
            : mix(vec3(1.0, 0.82, 0.28), vec3(1.0, 0.97, 0.88), (l - 0.85) / 0.15);
    float own = clamp((max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))) * 1.6, 0.0, 1.0);
    c = mix(c, gm * (0.7 + 0.6 * l), 0.42 * (1.0 - own * 0.55));
    float band = (floor(l * 4.0) + smoothstep(0.82, 1.0, fract(l * 4.0))) / 4.0;
    c *= (band + 0.06) / (l + 0.06);
    // The shadows keep the colour of the thing, pushed to violet, and never
    // fall to black: a red car is a deep red-violet, not a dark blob.
    vec3 sh = max(c * vec3(0.6, 0.4, 1.0) * 1.6, vec3(0.07, 0.04, 0.2));
    c = mix(sh, c, smoothstep(0.0, 0.25, band));
    // Halftone: dots on a 45-degree screen, bigger the darker.
    float cell = max(3.0, iResolution.y / 270.0);
    vec2 g = mat2(0.7071, -0.7071, 0.7071, 0.7071) * P / cell;
    float r = length(fract(g) - 0.5);
    float shade = 1.0 - smoothstep(0.06, 0.42, l);
    float dotR = 0.5 * sqrt(shade);
    float dots = smoothstep(dotR + 0.05, dotR - 0.05, r) * step(0.05, shade);
    // The dots printed in a cool tint of the colour under them, not black.
    c = mix(c, c * vec3(0.5, 0.36, 0.72) + vec3(0.02, 0.0, 0.05), dots * 0.75);
    // Bright and flat: lighter dots of the colour itself (Ben-Day), on the paper.
    float hi = smoothstep(0.6, 0.85, l) * (1.0 - smoothstep(0.92, 1.0, l));
    float bd = smoothstep(0.32, 0.26, length(fract(P / (cell * 0.8)) - 0.5));
    c = mix(c, mix(paper, c, 0.55 + 0.45 * bd), hi * 0.5);
    c *= mix(vec3(1.0), paper, 0.25);
  }
  return c;
}
// FXAA on the finished page, so the ink, the dots and the hatching are smoothed too.
float pl(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 pageAA(vec2 uv){
  vec2 rcp = 1.0 / iResolution.xy;
  vec3 cM = page(uv);
  float lNW = pl(page(uv + vec2(-1.0, -1.0) * rcp)), lNE = pl(page(uv + vec2(1.0, -1.0) * rcp));
  float lSW = pl(page(uv + vec2(-1.0, 1.0) * rcp)), lSE = pl(page(uv + vec2(1.0, 1.0) * rcp));
  float lM = pl(cM);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < max(0.05, lMax * 0.125)) return cM;
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
  float red = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
  dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + red), vec2(-6.0), vec2(6.0)) * rcp;
  vec3 a = 0.5 * (page(uv - dir / 6.0) + page(uv + dir / 6.0));
  vec3 b = a * 0.5 + 0.25 * (page(uv - dir * 0.5) + page(uv + dir * 0.5));
  float lB = pl(b);
  return (lB < lMin || lB > lMax) ? a : b;
}
void main(){
  vec2 uv = vUv;
  vec2 P = uv * iResolution.xy;
  vec3 paper = vec3(0.96, 0.93, 0.85) * (0.97 + 0.03 * hp(floor(P / 3.0)));
  vec3 inkC = vec3(0.035, 0.03, 0.06);
  vec3 c = pageAA(uv);
  // The panel: a black border, a white gutter outside it.
  vec2 e = min(uv, 1.0 - uv) * iResolution.xy;
  float edge = min(e.x, e.y), B = iResolution.y * 0.014;
  if (edge < B * 0.5) c = paper;
  else if (edge < B) c = inkC;
  c += (hp(P + fract(iTime) * 91.0) - 0.5) * grain_visible * grain_react * 0.06;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

/** A sound word on a starburst, yellow and red, inked; once per word. */
function sfxTexture(word: string, k: number) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 320;
  const g = c.getContext('2d')!;
  const rng = (i: number) => hash(i * 7.31 + k * 3.3);
  g.translate(256, 160);
  g.beginPath();
  const N = 18;
  for (let i = 0; i <= N * 2; i++) {
    const a = (i / (N * 2)) * Math.PI * 2;
    const r = i % 2 ? 95 + rng(i) * 25 : 140 + rng(i) * 30;
    g.lineTo(Math.cos(a) * r * 1.55, Math.sin(a) * r * 0.95);
  }
  g.closePath();
  g.fillStyle = k % 2 ? '#ffe11a' : '#ffffff';
  g.fill();
  g.lineWidth = 9; g.strokeStyle = '#120a14'; g.stroke();
  g.rotate((rng(99) - 0.5) * 0.35);
  g.font = `900 ${word.length > 4 ? 92 : 118}px Impact, "Arial Black", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 16; g.strokeStyle = '#120a14'; g.strokeText(word, 0, 6);
  g.fillStyle = k % 2 ? '#e8141a' : '#1a5ae8';
  g.fillText(word, 0, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const TICKER =
  'PERHATIAN, PERHATIAN.   KEPADA PARA PENUMPANG DIMOHON UNTUK TETAP TERTIB DAN MENJAGA BARANG BAWAAN MASING-MASING.   ' +
  'BUS TERAKHIR JURUSAN BLOK M - KOTA TELAH DIBERANGKATKAN PADA PUKUL 01.45 WIB.   ' +
  'SESUAI PERATURAN DAERAH NOMOR 5 TAHUN 1984, PEDAGANG KAKI LIMA DILARANG BERJUALAN DI AREA PERON.   ' +
  'DEMI KELANCARAN BERSAMA, PENUMPANG DIHARAPKAN MENUNGGU DI BELAKANG GARIS KUNING.   ' +
  'TERIMA KASIH ATAS PERHATIAN SAUDARA-SAUDARA.          ';

/* ------------------------------- Shaders ------------------------------- */

const skyVertex = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const skyFragment = /* glsl */ `
uniform vec3 uTop;
uniform vec3 uGlow;
uniform vec3 uFlash;
uniform float uTime;
varying vec3 vDir;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
void main(){
  // Low, heavy cloud, lit orange from below by the city; the storm lights it from inside.
  float y = clamp(vDir.y, 0.0, 1.0);
  vec2 q = vDir.xz / max(0.12, vDir.y) * 1.4 + vec2(uTime * 0.01, 0.0);
  float cl = n2(q) * 0.55 + n2(q * 2.3) * 0.3 + n2(q * 5.1) * 0.15;
  vec3 c = mix(uGlow, uTop, pow(y, 0.4)) * (0.7 + 0.6 * cl);
  c += uFlash * smoothstep(0.35, 0.9, cl) * (1.0 - y * 0.5);
  gl_FragColor = vec4(c, 1.0);
}`;

/** Lit panels from the build: each knows its place (uv1), and the app draws it. */
const panelVertex = /* glsl */ `
attribute vec2 uv1;
varying vec2 vUv;
varying vec2 vCell;
varying vec3 vW;
varying float vSeed;
void main(){
  vUv = uv;
  vCell = vec2(uv1.x, 1.0 - uv1.y);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vec3 o = modelMatrix[3].xyz;
  vSeed = fract(sin(dot(vec3(vCell * vec2(53.17, 97.31), dot(o, vec3(0.0137, 0.0071, 0.0193))), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const panelFragment = /* glsl */ `
uniform float uTime;
uniform float uLevel;
uniform float uKick;
uniform float uChase;
uniform float uMeter;
uniform vec2 uRange;
uniform vec3 uColor;
uniform vec4 uBands;
uniform sampler2D uAudio;
uniform float uAudioOn;
uniform vec3 uFog;
uniform float uFogD;
varying vec2 vUv;
varying vec2 vCell;
varying vec3 vW;
varying float vSeed;
float h(float n){ return fract(sin(n * 91.7) * 43758.5453); }
float spec(float x){
  return uAudioOn > 0.5 ? texture2D(uAudio, vec2(0.02 + 0.8 * x, 0.25)).r : (x < 0.33 ? uBands.x : (x < 0.66 ? uBands.y : uBands.z));
}
void main(){
  vec3 c = vec3(0.0);
#ifdef TUBE
  // Most work; a few are dead, one or two dying; on the beat a pulse runs
  // down the platforms, and the kick lights them all.
  float dead = step(0.94, h(vSeed * 3.1));
  float dying = step(0.86, h(vSeed * 7.3)) * step(0.5, h(floor(uTime * (8.0 + h(vSeed) * 9.0)) + vSeed * 50.0));
  float d = abs(fract(vCell.x - uChase + 0.5) - 0.5);
  float run = exp(-d * d * 140.0);
  float hum = 0.94 + 0.06 * sin(uTime * 314.0 + vSeed * 9.0);
  c = uColor * (1.0 - dead) * (1.0 - dying * 0.9) * hum * (0.8 + 0.2 * sin(3.14159 * vUv.x)) * (1.0 + run * uMeter * 2.5 + uKick * 1.5);
#endif
#ifdef BUSWIN
  // Inside the bus: fluorescent, the seat backs, a few heads.
  float seat = step(vUv.y, 0.38) * step(0.12, fract(vUv.x * 2.0)) * step(fract(vUv.x * 2.0), 0.88);
  float head = step(0.62, h(vSeed * 4.1)) * step(length((vUv - vec2(0.5, 0.48)) * vec2(1.0, 1.4)), 0.16);
  float shoulders = step(0.62, h(vSeed * 4.1)) * step(vUv.y, 0.38) * step(abs(vUv.x - 0.5), 0.3);
  float lit = step(0.15, h(vSeed * 9.7));
  c = uColor * (0.55 + 0.45 * vUv.y) * (1.0 - 0.75 * max(seat, max(head, shoulders))) * lit * (1.0 + uBands.x * 0.5);
#endif
#ifdef CART
  // The glass case: a lamp at the top, bowls and noodles stacked below, the gas flame flickering.
  float flick = 0.85 + 0.15 * sin(uTime * 13.0 + vSeed * 20.0) * sin(uTime * 7.3);
  float bowls = step(vUv.y, 0.4) * step(0.3, fract(vUv.x * 5.0)) * (0.5 + 0.5 * step(fract(vUv.y * 7.0), 0.6));
  c = uColor * (0.35 + 1.1 * smoothstep(0.2, 1.0, vUv.y)) * flick * (1.0 - bowls * 0.55) * (1.0 + uKick * 0.6);
#endif
#ifdef LIGHTBOX
  // The shop signs: each its own tint, a few dying; across the row, the spectrum.
  float x = clamp((vW.x - uRange.x) / uRange.y, 0.0, 1.0);
  float shop = floor(x * 16.0);
  float t = h(shop * 1.7);
  vec3 tint = t < 0.3 ? vec3(1.0) : t < 0.55 ? vec3(1.0, 0.92, 0.55) : t < 0.75 ? vec3(1.0, 0.55, 0.45) : t < 0.9 ? vec3(0.6, 1.0, 0.7) : vec3(0.6, 0.8, 1.0);
  float dyingS = step(0.88, h(shop * 5.3)) * step(0.55, h(floor(uTime * 7.0) + shop));
  float lv = spec((shop + 0.5) / 16.0);
  c = uColor * tint * (0.45 + 1.4 * lv * uMeter) * (1.0 - dyingS * 0.85) * (0.85 + 0.15 * vUv.y);
#endif
#ifdef DEST
  // A dot-matrix board: dim amber dots, the lit ones are the label in front of it.
  vec2 g = fract(vUv * vec2(90.0, 9.0)) - 0.5;
  c = uColor * 0.05 * smoothstep(0.45, 0.3, length(g));
#endif
#ifdef FLOOD
  c = uColor * 2.0;
#endif
  c *= uLevel;
  float dist = length(vW - cameraPosition) * uFogD;
  gl_FragColor = vec4(mix(c, uFog, 1.0 - exp(-dist * dist)), 1.0);
}`;

/** The LED board: the text as a texel per dot, drawn as round dots, scrolling. */
const tickerVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const tickerFragment = /* glsl */ `
uniform sampler2D uText;
uniform float uOff;
uniform float uW;
uniform float uCols;
uniform float uLevel;
uniform vec3 uColor;
varying vec2 vUv;
void main(){
  vec2 g = vec2(vUv.x * uCols + uOff, vUv.y * 16.0);
  vec2 cell = floor(g);
  float d = smoothstep(0.44, 0.28, length(fract(g) - 0.5));
  float on = texture2D(uText, vec2((mod(cell.x, uW) + 0.5) / uW, (cell.y + 0.5) / 16.0)).r;
  gl_FragColor = vec4(uColor * (on * 1.8 + 0.035) * d * uLevel, 1.0);
}`;

/** Motes round a point: moths at the lamps, steam over the carts. */
const motesVertex = /* glsl */ `
attribute vec4 aSeed;   // origin index, three phases
uniform vec3 uOrigins[16];
uniform float uTime;
uniform float uSpeed;
uniform float uPx;
uniform float uSize;
varying float vA;
void main(){
  vec3 o = uOrigins[int(aSeed.x)];
#ifdef STEAM
  float life = fract(uTime * (0.25 + aSeed.y * 0.2) + aSeed.z);
  vec3 p = o + vec3(sin(aSeed.w * 6.28 + uTime * 0.7) * 0.25 * life + life * 0.4, life * 2.4, cos(aSeed.w * 6.28) * 0.2 * life);
  vA = life * (1.0 - life) * 4.0;
  float s = uSize * (0.4 + life * 1.6);
#else
  float t = uTime * uSpeed;
  float r = 0.35 + aSeed.w * 1.1;
  vec3 p = o + vec3(sin(t * (2.1 + aSeed.y * 3.0) + aSeed.z * 6.3) * r, sin(t * (1.7 + aSeed.z * 2.0) + aSeed.y * 9.0) * r * 0.6 - 0.4, cos(t * (2.6 + aSeed.w * 2.5) + aSeed.y * 4.0) * r);
  vA = 1.0;
  float s = uSize;
#endif
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = s * uPx / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const motesFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uLevel;
varying float vA;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
#ifdef STEAM
  float a = smoothstep(1.0, 0.0, d) * vA * uLevel * 0.18;
#else
  float a = smoothstep(1.0, 0.2, d) * uLevel;
#endif
  gl_FragColor = vec4(uColor * a, a);
}`;

/** The city's towers, far off: windows lit floor by floor, through the haze. */
const towerVertex = /* glsl */ `
varying vec3 vW;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const towerFragment = /* glsl */ `
uniform float uLit;
uniform float uBeat;
uniform float uTime;
uniform vec3 uWarm;
uniform vec3 uCool;
uniform vec3 uFog;
uniform float uFogD;
varying vec3 vW;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 c = vec3(0.012, 0.012, 0.015);
  if (abs(n.y) < 0.5) {
    // Along the wall, and up it: a window every 3.2 m, a floor every 3.6.
    vec2 t = normalize(vec2(-n.z, n.x));
    vec2 g = vec2(dot(vW.xz, t) / 3.2, vW.y / 3.6);
    vec2 cell = floor(g), f = fract(g);
    float pane = step(0.18, f.x) * step(f.x, 0.82) * step(0.25, f.y) * step(f.y, 0.85);
    float floorLit = step(0.86, h2(vec2(cell.y, floor(dot(vW.xz, vec2(0.013, 0.017))))));
    // Some windows change on the beat, so the city twinkles in time.
    float seed = h2(cell + floor(uBeat) * step(0.85, h2(cell * 1.3)) * 0.37);
    float lit = max(step(seed, uLit), floorLit);
    vec3 tint = h2(cell + 3.1) < 0.7 ? uWarm : uCool;
    vec3 win = tint * pane * lit * (0.6 + 0.6 * h2(cell + 9.2)) * 1.6;
    // Far off a window is smaller than a pixel: the wall's average glow instead.
    float px = max(length(fwidth(g)), 1e-4);
    vec3 avg = mix(uWarm, uCool, 0.3) * 0.36 * (uLit + 0.14) * 1.6;
    c += mix(win, avg, smoothstep(0.35, 0.9, px));
  }
  float d = length(vW - cameraPosition) * uFogD * 0.15;
  gl_FragColor = vec4(mix(c, uFog, 1.0 - exp(-d * d)), 1.0);
}`;

function tickerTexture() {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = 'bold 13px monospace';
  g.font = font;
  const w = Math.min(4096, Math.ceil(g.measureText(TICKER).width) + 8);
  c.width = w;
  c.height = 16;
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, 16);
  g.font = font;
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(TICKER, 0, 8.5);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return { t, w };
}

/* -------------------------------- Scene -------------------------------- */

/** Spider-Verse rims: magenta on one side, cyan on the other, and a little lift so a thing never sinks into the ink. */
const rimUni = { uRimA: { value: new THREE.Color(1, 0.2, 0.6) }, uRimB: { value: new THREE.Color(0.2, 0.85, 1) }, uRimK: { value: 1 } };
function rimify(m: THREE.MeshStandardMaterial, k: number, lift: number, key: string) {
  const prior = m.onBeforeCompile.bind(m);
  const priorKey = m.customProgramCacheKey.bind(m);
  m.onBeforeCompile = (sh, r) => {
    prior(sh, r);
    Object.assign(sh.uniforms, rimUni);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimA;\nuniform vec3 uRimB;\nuniform float uRimK;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 nv = normalize(normal);
          float rimF = pow(1.0 - clamp(dot(nv, normalize(vViewPosition)), 0.0, 1.0), 2.4);
          vec3 rimC = mix(uRimA, uRimB, smoothstep(-0.25, 0.25, nv.x));
          totalEmissiveRadiance += rimC * rimF * uRimK * ${k.toFixed(2)} + diffuseColor.rgb * ${lift.toFixed(3)};
        }`);
  };
  m.customProgramCacheKey = () => `${priorKey()}|rim-${key}`;
  m.needsUpdate = true;
}

async function setupTropis(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  const [cast, kit] = await Promise.all([loadCast().catch(() => null), loadSceneGLB('scenes/tropis-kit.glb').catch(() => null)]);
  const fromKit = (name: string) => { const o = kit ? byName(kit, name) : null; if (!o) return null; o.removeFromParent(); return o; };
  const scene = new THREE.Scene();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const glow = glowTexture();

  const asphalt = materialOf(root, 'asphalt_02', 0x8a8884);
  const pavement = materialOf(root, 'concrete_floor_worn_001', 0xb0aa9c);
  weathered(pavement);
  const mirror = new Mirror(0);

  // The road: wet asphalt, the rain ringing it, the lights smeared in it.
  const wetUni = { uWet: { value: 0.8 }, uRipple: { value: 0.5 }, uT: { value: 0 }, tRefl: { value: mirror.target.texture }, uTexMat: { value: mirror.textureMatrix } };
  asphalt.onBeforeCompile = (sh) => {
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
        float rn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(rh(i), rh(i + vec2(1, 0)), f.x), mix(rh(i + vec2(0, 1)), rh(i + vec2(1, 1)), f.x), f.y); }
        vec2 ripples(vec2 p){
          vec2 acc = vec2(0.0);
          for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 c = floor(p) + vec2(float(i), float(j));
            vec2 o = c + vec2(rh(c), rh(c + 7.1));
            float ph = fract(uT * (0.8 + rh(c + 3.3) * 0.6) + rh(c + 9.9));
            vec2 d = p - o;
            float r = length(d);
            float ring = sin((r - ph * 1.2) * 28.0) * smoothstep(0.0, 0.1, ph * 1.2 - r + 0.12) * (1.0 - ph) * smoothstep(0.6, 0.0, r);
            acc += d / max(r, 1e-3) * ring;
          }
          return acc;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Puddles in the ruts and the dips, the rest just damp.
        float puddle = smoothstep(0.5, 0.68, rn(vWP.xz * 0.18) * 0.7 + rn(vWP.xz * 0.9) * 0.3);
        roughnessFactor = mix(roughnessFactor, 0.08, uWet * (0.45 + 0.55 * puddle));`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 rpOff = ripples(vWP.xz * 2.0) * uRipple * uWet * (0.15 + 0.3 * puddle);
        // A puddle is flat: its normal the plane's, the asphalt's grain drowned.
        normal = normalize(mix(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, puddle * uWet * 0.8) + (viewMatrix * vec4(rpOff.x, 0.0, rpOff.y, 0.0)).xyz);`)
      .replace('#include <opaque_fragment>', `
        {
          vec4 ruv = vRefl;
          ruv.xy += rpOff * 0.5 * ruv.w;
          vec3 refl = texture2DProj(tRefl, ruv).rgb;
          float fres = 0.2 + 0.8 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);
          outgoingLight += refl * uWet * (0.2 + 0.8 * puddle) * fres;
        }
        #include <opaque_fragment>`)
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 1.0 - uWet * 0.5;');
  };
  asphalt.customProgramCacheKey = () => 'wet-asphalt';
  const road = new THREE.Mesh(ground(600, 600, 4, 1), asphalt);
  road.receiveShadow = true;
  scene.add(road);
  // The pavement in front of the shophouses, the kerb, the lane markings.
  const paveGeo = new THREE.BoxGeometry(230, 0.16, 3.6);
  const pave = new THREE.Mesh(paveGeo, pavement);
  pave.position.set(0, 0.08, -9.3);
  pave.receiveShadow = true;
  scene.add(pave);
  const paint = new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.5 });
  const kerbPaint = new THREE.MeshStandardMaterial({ color: 0xd8b020, roughness: 0.5 });
  const dashes = new THREE.InstancedMesh(new THREE.BoxGeometry(3, 0.012, 0.14), paint, 40);
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < 40; i++) dashes.setMatrixAt(i, m4.makeTranslation(-60 + i * 6, 0.006, -4.6));
  dashes.receiveShadow = true;
  scene.add(dashes);
  for (const z of [-7.48]) {
    const k = new THREE.Mesh(new THREE.BoxGeometry(230, 0.165, 0.12), kerbPaint);
    k.position.set(0, 0.083, z);
    scene.add(k);
  }
  // The yellow line on each platform, as the board says.
  for (const z of [0, 10, 20]) for (const s of [-1.55, 1.55]) {
    const l = new THREE.Mesh(new THREE.BoxGeometry(64, 0.005, 0.1), kerbPaint);
    l.position.set(0, 0.245, z + s);
    scene.add(l);
  }

  // ---- The Blender pieces.
  const kinds: Record<string, THREE.ShaderMaterial> = {};
  const wu = windowUniforms();
  const panel = (k: string) => (kinds[k] ??= new THREE.ShaderMaterial({
    defines: { [k]: '' },
    uniforms: {
      uTime: { value: 0 }, uLevel: { value: 1 }, uKick: { value: 0 }, uChase: { value: 0 }, uMeter: { value: 0 }, uRange: { value: new THREE.Vector2(-36, 72) },
      uColor: { value: new THREE.Color(1, 1, 1) }, uBands: wu.uBands, uAudio: wu.uAudio, uAudioOn: wu.uAudioOn, uFog: { value: new THREE.Color() }, uFogD: { value: 0.01 },
    },
    vertexShader: panelVertex, fragmentShader: panelFragment,
  }));
  const PANELS: Record<string, string> = { Tube: 'TUBE', BusWin: 'BUSWIN', CartLamp: 'CART', Lightbox: 'LIGHTBOX', Dest: 'DEST', Flood: 'FLOOD' };
  const emissive = new Map<string, THREE.MeshStandardMaterial[]>();
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshStandardMaterial;
    const base = (m.name || '').split('.')[0];
    // The destination labels share the board's material: they are the lit dots.
    if (/_dest$/.test(o.name) || /_dest$/.test(o.parent?.name ?? '')) {
      o.material = new THREE.MeshBasicMaterial({ color: 0xffa020 });
      (o.material as any).userData = { dest: true };
      o.castShadow = false;
      return;
    }
    if (PANELS[base]) { o.material = panel(PANELS[base]); o.castShadow = false; return; }
    if (/^(Loket|Headlamp|Taillamp|Uplight)$/.test(base)) {
      if (!emissive.has(base)) emissive.set(base, []);
      if (!emissive.get(base)!.includes(m)) emissive.get(base)!.push(m);
    }
    if (/^(Canopy|Column|RukoWall|StadConcrete|Concrete|Paint[A-Z]\w+)$/.test(base) && !m.userData.weathered) { m.userData.weathered = true; weathered(m); }
  });
  dressHD(root, wu, { snow: false });
  const piece = (name: string, x: number, z: number, ry = 0, y = 0) => {
    const o = takePart(root, name, 1, false);
    if (!o) return null;
    o.position.set(x, y, z);
    o.rotation.y = ry;
    scene.add(o);
    return o;
  };
  const terminal = piece('Terminal', 0, 0);
  const letters: THREE.Mesh[] = [];
  terminal?.traverse((o: any) => {
    const m = /^Neon_(\d+)$/.exec(o.name);
    if (!m || !o.isMesh) return;
    o.material = new THREE.MeshBasicMaterial({ color: 0xff2020 });
    o.castShadow = false;
    letters[+m[1]] = o;
  });
  // The buses: an old Metromini-style one of the build's, and the BRT, its
  // livery turned from Manaus orange to Jakarta blue.
  // The buses: two of the BRT, one in each bay, each its own livery - the
  // saturated warm paint of the model (Manaus orange) turned to Jakarta blue
  // in one and Kopaja green in the other; the white and the logos left.
  const torino = fromKit('Torino');
  const brtLamps: THREE.MeshStandardMaterial[] = [];
  const brt = (x: number, z: number, livery: THREE.Color, key: string) => {
    if (!torino) return null;
    const g = new THREE.Group();
    const body = cloneSkinned(torino);
    body.rotation.y = Math.PI / 2;
    g.add(body);
    g.position.set(x, 0, z);
    body.traverse((o: any) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      const m = (o.material as THREE.MeshStandardMaterial).clone();
      o.material = m;
      if (/lataria|chapa/i.test(m.name)) {
        m.onBeforeCompile = (sh) => {
          sh.uniforms.uLivery = { value: livery };
          sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uLivery;')
            .replace('#include <map_fragment>', `#include <map_fragment>
            {
              vec3 cc = diffuseColor.rgb;
              float sat = max(cc.r, max(cc.g, cc.b)) - min(cc.r, min(cc.g, cc.b));
              float warm = smoothstep(0.25, 0.5, sat) * step(cc.b * 1.6, cc.r);
              float lum = dot(cc, vec3(0.3, 0.55, 0.15));
              diffuseColor.rgb = mix(cc, uLivery * (0.6 + lum * 1.4), warm);
            }`);
        };
        m.customProgramCacheKey = () => `brt-${key}`;
      }
      if (/_on$|luzes|itinerario_on/i.test(m.name)) brtLamps.push(m);
      else rimify(m, 0.5, 0.04, 'bus');
    });
    scene.add(g);
    return g;
  };
  const busA = brt(-8, 5.2, new THREE.Color(0.08, 0.36, 0.16), 'green');
  const busB = brt(-17, 15.1, new THREE.Color(0.05, 0.16, 0.5), 'blue');
  // The carts: the lumpia cart, four of them along the pavement.
  const CARTS: [number, number][] = [[-22, -10.3], [-6, -10.3], [10, -10.3], [26, -10.3]];
  const lumpia = fromKit('Lumpia');
  const cartBulbs: THREE.MeshStandardMaterial[] = [];
  if (lumpia) {
    lumpia.traverse((o: any) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      const m = o.material as THREE.MeshStandardMaterial;
      if (/bulb/i.test(m.name) && !cartBulbs.includes(m)) cartBulbs.push(m);
    });
    CARTS.forEach(([x, z], k) => {
      const c = k ? lumpia.clone() : lumpia;
      c.position.set(x, 0.16, z);
      c.rotation.y = -Math.PI / 2 + (hash(k * 2.7) - 0.5) * 0.2;
      scene.add(c);
    });
  }
  // Avanzas parked at the kerb, their hazards on.
  const avanza = fromKit('Avanza');
  const hazards: THREE.MeshStandardMaterial[] = [];
  if (avanza) {
    // A Blue Bird taxi blue, a red, a white: colours that hold their own in print.
    [[17.5, -6.55, 0x3a9ae0], [33.5, -6.6, 0xe8e6dc], [-15, -6.6, 0xd82a2a]].forEach(([x, z, paint], i) => {
      const car = i ? cloneSkinned(avanza) : avanza;
      car.traverse((o: any) => {
        if (!o.isMesh) return;
        o.castShadow = o.receiveShadow = true;
        const m = (o.material as THREE.MeshStandardMaterial).clone();
        if (/^body/i.test(m.name)) { m.color.set(paint); m.roughness = 0.45; m.metalness = 0.15; }
        if (/^orange/i.test(m.name)) hazards.push(m);
        if (/^(body|chrome|silver|black|gum|plate)/i.test(m.name)) rimify(m, 1.0, 0.08, 'car');
        o.material = m;
      });
      car.position.set(x, 0, z);
      car.rotation.y = -Math.PI / 2 + (hash(i * 4.1) - 0.5) * 0.05;
      scene.add(car);
    });
  }
  // The skyline: lit towers behind the shophouses, and the towers of Jakarta
  // all round, far off, none nearer than 450 m.
  const skyline = fromKit('Skyline');
  if (skyline) {
    skyline.position.set(-60, 0, -520);
    skyline.traverse((o: any) => {
      if (!o.isMesh) return;
      o.userData.far = true;
      const m = o.material as THREE.MeshStandardMaterial;
      m.fog = true;
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
          float fdK = vFogDepth * fogDensity * 0.18;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-fdK * fdK));
          #endif`);
      };
      m.customProgramCacheKey = () => 'skyline-fog';
    });
    scene.add(skyline);
  }
  const towerUni = { uLit: { value: 0.2 }, uBeat: { value: 0 }, uTime: { value: 0 }, uWarm: { value: new THREE.Color(1, 0.7, 0.4) }, uCool: { value: new THREE.Color(0.7, 0.85, 1) }, uFog: { value: new THREE.Color() }, uFogD: { value: 0.006 } };
  const avia: THREE.Vector3[] = [];
  const jak = fromKit('Jakarta');
  if (jak) {
    jak.traverse((o: any) => {
      if (!o.isMesh) return;
      const g = (o.geometry as THREE.BufferGeometry).index ? (o.geometry as THREE.BufferGeometry).toNonIndexed() : (o.geometry as THREE.BufferGeometry);
      o.updateMatrixWorld(true);
      const p = g.attributes.position, v = new THREE.Vector3(), keep: number[] = [];
      const tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      const roofs = new Map<string, THREE.Vector3>();
      for (let i = 0; i < p.count; i += 3) {
        for (let k = 0; k < 3; k++) tri[k].fromBufferAttribute(p, i + k).applyMatrix4(o.matrixWorld);
        v.copy(tri[0]).add(tri[1]).add(tri[2]).multiplyScalar(1 / 3);
        // Clear of the scene, and of the skyline behind the shophouses.
        if (Math.hypot(v.x, v.z) < 450 || (v.z < -300 && v.z > -760 && Math.abs(v.x + 60) < 620)) continue;
        for (const q of tri) keep.push(q.x, q.y, q.z);
        // A red light on the roof of each tall one.
        const up = new THREE.Vector3().subVectors(tri[1], tri[0]).cross(new THREE.Vector3().subVectors(tri[2], tri[0]));
        if (v.y > 110 && Math.abs(up.normalize().y) > 0.9) roofs.set(`${Math.round(v.x / 30)},${Math.round(v.z / 30)}`, v.clone().setY(v.y + 2));
      }
      avia.push(...roofs.values());
      const ng = new THREE.BufferGeometry();
      ng.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
      const mesh = new THREE.Mesh(ng, new THREE.ShaderMaterial({ uniforms: towerUni, vertexShader: towerVertex, fragmentShader: towerFragment }));
      mesh.frustumCulled = false;
      mesh.userData.far = true;
      scene.add(mesh);
    });
  }
  const aviaGeo = new THREE.BufferGeometry().setFromPoints(avia);
  const aviaMat = new THREE.PointsMaterial({ color: 0xff2010, size: 6, sizeAttenuation: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  scene.add(new THREE.Points(aviaGeo, aviaMat));
  piece('Ruko', 0, -11.2);
  // The packed city round it: kampung rows of narrow painted houses and the
  // rumah susun blocks, behind the shophouses, at the street's west end,
  // behind the terminal and past the ticket hall.
  const packedSrc: Record<string, THREE.Object3D | null> = {};
  for (const n of ['Kampung_A', 'Kampung_B', 'Kampung_C', 'Rusun_A', 'Rusun_B']) packedSrc[n] = takePart(root, n, 1, false);
  const PACKED: [string, number, number, number][] = [
    ['Rusun_A', -14, -27, 0], ['Rusun_B', 30, -27, 0], ['Kampung_A', -66, -28, 0], ['Kampung_C', 84, -28, 0.03], ['Kampung_B', -72, -11.2, 0],
    ['Kampung_C', -20, -45, 0.02], ['Kampung_A', 40, -46, -0.05], ['Rusun_B', -72, -48, 0.2], ['Rusun_A', 92, -50, -0.15],
    ['Kampung_A', -6, 50, Math.PI], ['Rusun_B', 46, 54, Math.PI + 0.1], ['Kampung_C', -76, 14, Math.PI / 2], ['Kampung_B', -64, 46, Math.PI],
    ['Rusun_A', -92, -42, 0.3],
  ];
  const usedPacked = new Set<string>();
  for (const [n, x, z, ry] of PACKED) {
    const src = packedSrc[n];
    if (!src) continue;
    const o = usedPacked.has(n) ? src.clone() : src;
    usedPacked.add(n);
    o.position.set(x, x < -60 && z > -15 && z < -5 ? 0.16 : 0, z);
    o.rotation.y = ry;
    scene.add(o);
  }
  // More rows: across the road further on, and behind the terminal facing it.
  const rukoSrc = byName(scene, 'Ruko')?.parent;
  if (rukoSrc) for (const [x, z, ry] of [[75, -11.2, 0], [-4, 33, Math.PI]]) {
    const r = rukoSrc.clone();
    r.position.set(x, 0, z);
    r.rotation.y = ry;
    scene.add(r);
  }
  piece('Halte', 44, -9.6, 0, 0.16);
  const TUGU = new THREE.Vector3(58, 0, 10);
  piece('Tugu', TUGU.x, TUGU.z, -0.9);
  const STADION = new THREE.Vector3(300, 0, 122);
  const stadion = piece('Stadion', STADION.x, STADION.z, 0.3);
  // Far off, the haze takes a third as much of it, and its facade is lit.
  const stadMats: THREE.MeshStandardMaterial[] = [];
  stadion?.traverse((o: any) => {
    if (o.isMesh) o.userData.far = true;
    if (!o.isMesh || !(o.material as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
    const m = (o.material as THREE.MeshStandardMaterial).clone();
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <fog_fragment>', `#ifdef USE_FOG
        float fdS = vFogDepth * fogDensity * 0.33;
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-fdS * fdS));
        #endif`);
    };
    m.customProgramCacheKey = () => 'stadion-fog';
    m.emissive.set(0xffffff);
    m.emissiveIntensity = 0;
    o.material = m;
    stadMats.push(m);
  });
  // Palms: on the pavement, behind the far platform, round the roundabout.
  const palmSrc = [0, 1, 2, 3].map((k) => takePart(root, `Palm_${k}`, 1, false));
  const PALMS: [number, number, number][] = [[-31, -10.6, 0], [-14, -10.4, 1], [18, -10.5, 2], [36, -10.6, 3], [-24, 27, 1], [-2, 27.5, 3], [21, 26.8, 0],
    [49, 4, 2], [66, 15, 0], [64, 1.5, 1], [50, 17.5, 3], [80, -10.5, 2]];
  PALMS.forEach(([x, z, k], i) => {
    const s = palmSrc[k];
    if (!s) return;
    const p = i < 4 ? s : s.clone();
    p.position.set(x, x > 45 && x < 70 ? 0.25 : z < -8 ? 0.16 : 0, z);
    p.rotation.y = hash(i * 3.7) * Math.PI * 2;
    scene.add(p);
  });

  // ---- Props.
  const put = (name: string, x: number, z: number, ry = 0, s = 1, y = 0) => {
    const o = takePart(root, name, s);
    if (!o) return null;
    o.position.set(x, y, z);
    o.rotation.y = ry;
    scene.add(o);
    return o;
  };
  const chair = takePart(root, 'M:plastic_monobloc_chair_01');
  if (chair) {
    const spots: [number, number, number][] = [[-7.4, -8.4, 2.6], [-5.2, -8.2, -2.8], [-4.2, -8.9, -1.8], [9.2, -8.4, 3.0], [11.4, -8.5, -2.4], [-21.2, -8.6, 2.2], [27.0, -8.5, -2.9], [25.2, -8.3, 2.5]];
    spots.forEach(([x, z, r], i) => { const c = i ? chair.clone() : chair; c.position.set(x, 0.16, z); c.rotation.y = r; scene.add(c); });
  }
  put('M:small_lpg_tank', -5.0, -10.5, 0.4, 1, 0.16);
  put('M:small_lpg_tank', 11.0, -10.6, 1.2, 1, 0.16);
  put('M:plastic_crate_01', -7.6, -10.6, 0.2, 1, 0.16);
  put('M:plastic_crate_01', 27.6, -10.5, 1.1, 1, 0.16);
  put('M:pot_enamel_01', -6.4, -10.25, 0, 1.2, 1.05);
  put('M:trashbag', 33, -10.8, 0.3, 1, 0.16);
  put('M:trashbag', 33.8, -10.5, 1.8, 1, 0.16);
  put('M:metal_trash_can', 30.5, -8.0, 0.4, 1, 0.16);
  put('M:WetFloorSign_01', -26, 4.2, 0.8, 1, 0.24);
  put('M:wooden_crate_01', -30.6, -1.2, 0.2, 1, 0.24);
  put('M:water_manhole_cover', 3, -5.6, 0.3);
  put('M:fern_02', 54, 9, 0, 1.6, 0.25);
  put('M:fern_02', 61, 13, 2, 1.4, 0.25);
  put('M:pachira_aquatica_01', -37.5, -10.0, 0.4, 1.4, 0.16);
  const rat = put('M:street_rat', 2.4, -7.2, 2.2, 1, 0.16);
  // Power poles along the pavement, and the city's tangle of cables: pole to
  // pole, and off to the shophouses.
  const poleA = takePart(root, 'M:pole_a', 1.3);
  if (poleA) {
    const top = new THREE.Box3().setFromObject(poleA).max.y - 0.4;
    const poles = Array.from({ length: 6 }, (_, i) => new THREE.Vector3(-50 + i * 26, 0, -10.9));
    poles.forEach((p, i) => { const o = i ? poleA.clone() : poleA; o.position.set(p.x, 0.16, p.z); scene.add(o); });
    const pts: number[] = [];
    const sag = (a: THREE.Vector3, b: THREE.Vector3, s: number) => {
      for (let k = 0; k < 16; k++) {
        const t0 = k / 16, t1 = (k + 1) / 16;
        const p0 = a.clone().lerp(b, t0).setY(a.y + (b.y - a.y) * t0 - s * 4 * t0 * (1 - t0));
        const p1 = a.clone().lerp(b, t1).setY(a.y + (b.y - a.y) * t1 - s * 4 * t1 * (1 - t1));
        pts.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
      }
    };
    for (let i = 0; i < poles.length - 1; i++) for (let w = 0; w < 5; w++) {
      const dz = (w - 2) * 0.22, dy = -(w % 3) * 0.35;
      sag(poles[i].clone().setY(top + dy).setZ(poles[i].z + dz), poles[i + 1].clone().setY(top + dy).setZ(poles[i + 1].z + dz * 0.7), 0.6 + hash(i * 5 + w) * 0.9);
    }
    for (let k = 0; k < 18; k++) {
      const p = poles[k % poles.length];
      const x = p.x + (hash(k * 3.1) - 0.5) * 16;
      sag(p.clone().setY(top - 0.3 - hash(k) * 0.8), new THREE.Vector3(x, 6.2 + hash(k * 7) * 3.5, -11.25), 0.3 + hash(k * 2.3) * 0.5);
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: 0x050505 })));
  }

  // A spanduk across the road: cloth, in the wind, the slogan in red.
  const sc = document.createElement('canvas');
  sc.width = 1024; sc.height = 128;
  const sg = sc.getContext('2d')!;
  sg.fillStyle = '#e8e2d2'; sg.fillRect(0, 0, 1024, 128);
  sg.fillStyle = '#b01010'; sg.font = 'bold 62px sans-serif'; sg.textAlign = 'center'; sg.textBaseline = 'middle';
  sg.fillText('TERTIB LALU LINTAS', 512, 40);
  sg.font = 'bold 44px sans-serif'; sg.fillText('CERMIN BUDAYA BANGSA', 512, 98);
  const banTex = new THREE.CanvasTexture(sc);
  banTex.colorSpace = THREE.SRGBColorSpace;
  const banGeo = new THREE.PlaneGeometry(5.2, 1.0, 24, 4);
  const banRest = banGeo.attributes.position.array.slice();
  const banner = new THREE.Mesh(banGeo, new THREE.MeshStandardMaterial({ map: banTex, roughness: 0.9, side: THREE.DoubleSide }));
  banner.position.set(-27, 4.4, -4.7);
  banner.rotation.y = Math.PI / 2;
  banner.castShadow = banner.receiveShadow = true;
  scene.add(banner);
  const bamboo = new THREE.MeshStandardMaterial({ color: 0x8a7a40, roughness: 0.6 });
  for (const z of [-7.3, -2.1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 5.4, 8), bamboo);
    p.position.set(-27, 2.7 + (z < -5 ? 0.16 : 0.24), z);
    p.castShadow = true;
    scene.add(p);
  }

  // ---- The LED board over the ticket windows.
  const tk = tickerTexture();
  const tickerUni = { uText: { value: tk.t }, uOff: { value: 0 }, uW: { value: tk.w }, uCols: { value: 420 }, uLevel: { value: 1 }, uColor: { value: new THREE.Color() } };
  const ticker = new THREE.Mesh(new THREE.PlaneGeometry(14, 0.55), new THREE.ShaderMaterial({ uniforms: tickerUni, vertexShader: tickerVertex, fragmentShader: tickerFragment }));
  ticker.position.set(-33.4, 3.45, 10);
  ticker.rotation.y = Math.PI / 2;
  const tickerBox = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.75, 14.4), new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.4, metalness: 0.5 }));
  tickerBox.position.set(-33.55, 3.45, 10);
  scene.add(tickerBox, ticker);

  // ---- Lights.
  const steel = new THREE.MeshStandardMaterial({ color: 0x4a4c4e, roughness: 0.5, metalness: 0.7 });
  const lamps = [-88, -72, -56, -40, -24, -8, 8, 24, 40, 56].map((x, i) => {
    const l = makeLamp(steel, glow, x === -8 || x === 24);
    l.g.position.set(x, 0.16, -7.75);
    scene.add(l.g);
    return l;
  });
  const lampTips = lamps.map((l) => l.bulb.getWorldPosition(new THREE.Vector3()));
  scene.updateMatrixWorld(true);
  lamps.forEach((l, i) => l.bulb.getWorldPosition(lampTips[i]));
  const canopyLights = [0, 10, 20].map((z, i) => {
    const p = new THREE.PointLight(0xd8ffe8, 0, 34, 1.6);
    p.position.set(i === 1 ? 4 : -8, 4.8, z);
    scene.add(p);
    return p;
  });
  const cartLights = CARTS.map(([x, z]) => {
    const p = new THREE.PointLight(0xffb060, 0, 9, 1.6);
    p.position.set(x - 0.3, 1.6, z + 0.9);
    scene.add(p);
    return p;
  });
  const busLights = [busA, busB].map((b) => {
    const p = new THREE.PointLight(0xfff0d0, 0, 9, 1.6);
    p.position.set(0, 1.9, 0);
    b?.add(p);
    return p;
  });
  // The buses' headlamps: glows and a beam down the bay.
  const nose = (_b: THREE.Object3D | null) => -6.15;
  const heads = [busA, busB].flatMap((b) => (b ? [-0.85, 0.85].map((zz) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    s.position.set(nose(b), 0.75, zz);
    s.scale.setScalar(0.7);
    b.add(s);
    return s;
  }) : []));
  const headBeams = [busA, busB].map((b) => {
    const s = new THREE.SpotLight(0xfff4e0, 0, 40, 0.45, 0.6, 1.4);
    s.position.set(nose(b) - 0.1, 0.85, 0);
    s.target.position.set(-24, 0, 0);
    b?.add(s, s.target);
    return s;
  });
  const neonLight = new THREE.PointLight(0xff2020, 0, 30, 1.5);
  neonLight.position.set(-31.5, 7.2, 10);
  scene.add(neonLight);
  // On the ground for the pedestal; on its top, at the corners, for the figures.
  const uplights = [[-3.4, -3.4, 1.0, 5], [3.4, 3.4, 1.0, 5], [-2.2, -2.0, 7.3, 10], [2.0, -2.3, 7.3, 10], [-1.8, 2.3, 7.3, 10]].map(([dx, dz, y, ty]) => {
    const s = new THREE.SpotLight(0xffd8a0, 0, 30, y > 2 ? 0.75 : 0.5, 0.5, 1.3);
    s.position.set(TUGU.x + dx, y, TUGU.z + dz);
    s.target.position.set(TUGU.x, ty, TUGU.z);
    scene.add(s, s.target);
    return s;
  });
  // The stadium's floodlights round the ring, and the glow they make in the wet air.
  const floodMat = new THREE.SpriteMaterial({ map: glow, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false });
  const floodGroup = new THREE.Group();
  floodGroup.position.copy(STADION);
  floodGroup.rotation.y = 0.3;
  for (let i = 0; i < 120; i += 3) {
    const a = (i / 120) * Math.PI * 2;
    const s = new THREE.Sprite(floodMat);
    s.position.set(150 * 0.705 * Math.cos(a), 29.3, -115 * 0.705 * Math.sin(a));
    s.scale.setScalar(7);
    floodGroup.add(s);
  }
  const dome = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  dome.position.set(0, 45, 0);
  dome.scale.set(420, 160, 1);
  floodGroup.add(dome);
  scene.add(floodGroup);
  const hemi = new THREE.HemisphereLight(0x8a6a5a, 0x1a100a, 0.45);
  scene.add(hemi);

  // ---- Moths at the lamps, steam over the carts.
  const motes = (count: number, origins: THREE.Vector3[], steam: boolean, size: number) => {
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seed.set([i % origins.length, Math.random(), Math.random(), Math.random()], i * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const o = Array.from({ length: 16 }, (_, i) => (origins[i] ?? new THREE.Vector3()).clone());
    const uni = { uOrigins: { value: o }, uTime: { value: 0 }, uSpeed: { value: 1 }, uPx: { value: 500 }, uSize: { value: size }, uColor: { value: new THREE.Color() }, uLevel: { value: 1 } };
    const p = new THREE.Points(g, new THREE.ShaderMaterial({
      defines: steam ? { STEAM: '' } : {}, uniforms: uni, vertexShader: motesVertex, fragmentShader: motesFragment,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    p.frustumCulled = false;
    scene.add(p);
    return uni;
  };
  const moths = motes(lamps.length * 22, lampTips.map((p) => p.clone().add(new THREE.Vector3(0, -0.2, 0))), false, 0.035);
  const steam = motes(CARTS.length * 40, CARTS.map(([x, z]) => new THREE.Vector3(x + 0.55, 1.15, z + 0.05)), true, 0.5);

  // ---- The people: round the bakso cart, at the bus shelter, on a platform.
  const crowd: Actor[] = [];
  const person = (id: CastId, x: number, z: number, fx: number, fz: number) => {
    const a = cast?.spawn(id, crowd.length * 1.9 + 0.4);
    if (!a) return;
    a.g.position.set(x, standHeight(scene, x, z), z);
    a.g.rotation.y = Math.atan2(fx - x, fz - z);
    a.g.traverse((o: any) => {
      if (!o.isMesh) return;
      const m = (o.material as THREE.MeshStandardMaterial).clone();
      rimify(m, 1.6, 0.12, 'cast');
      o.material = m;
    });
    scene.add(a.g);
    crowd.push(a);
  };
  person('kryptane', -7.0, -8.0, -6, -10.3);
  person('vexa', -4.9, -8.6, -6, -10.3);
  person('nocturne-hunter', 10.6, -8.0, 10, -10.3);
  person('riffmaw', 43.4, -9.2, 44, -4);
  person('shadow-wraith', -16, 11.3, -16, 0);

  // ---- Weather and sky.
  const rain = makeRain(9000);
  scene.add(rain.lines);
  const skyUni = { uTop: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() }, uFlash: { value: new THREE.Color() }, uTime: { value: 0 } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), new THREE.ShaderMaterial({ uniforms: skyUni, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false, fog: false }));
  sky.renderOrder = -1;
  scene.add(sky);
  scene.background = new THREE.Color(0x120c08);
  scene.fog = new THREE.FogExp2(0x1a120a, 0.006);
  loadSky('scenes/hdri/dresden_station_night_1k.hdr', renderer, scene, 0.1);
  const bolts = makeBeams(30, 0.8, 4);
  scene.add(bolts.group);
  const boltPts = Array.from({ length: 31 }, () => new THREE.Vector3());

  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 6000);
  // The sound words, on the camera, in front of everything.
  scene.add(camera);
  const sfxGroup = new THREE.Group();
  camera.add(sfxGroup);
  const sfxSprites = SFX.map((w, k) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: sfxTexture(w, k), transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
    sp.renderOrder = 999;
    sp.visible = false;
    sfxGroup.add(sp);
    return sp;
  });
  const sfxGate = makeGate(0.8, 0.05);
  let sfxRises = 0, sfxAt = -9, sfxK = 0, sfxLast = -9, action = 0, actionSeed = 0;
  const sfxPos = new THREE.Vector2();
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 0.8);
  const cinema = new Cinema(scene, camera);
  cinema.collectGlows();
  const shafts: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  let cineOpts = { ao: 1, focus: 20, aperture: 0, lens: 0, shafts: 0, lights: shafts, clear: new THREE.Color(), comic: { ink: 1, action: 0, seed: 0, hatch: 0 } };
  const tmpV = new THREE.Vector3(), look = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const c = () => new THREE.Color();
  const col = { neon: c(), tubes: c(), signs: c(), buses: c(), carts: c(), lamps: c(), tugu: c(), stadium: c(), lightning: c(), ticker: c(), haze: c() };
  let lastTick = -1, lastStepAt = 0, heldT = 0, heldNow = 0, heldBeat = 0;
  let lastWall = -1, pulse = 0, lastBeat = -1, kick = 0, neonFlash = 0, flash = 0, strikeAt = -10, beam = 0, puff = 0, chase = 0, tickOff = 0;
  const kickGate = makeGate(0.75, 0.05), neonGate = makeGate(0.8, 0.06), stormGate = makeGate(0.75, 0.05), floodGate = makeGate(0.65, 1.5), headGate = makeGate(0.85, 0.08);
  let kickRises = 0, neonRises = 0, stormRises = 0, headRises = 0;
  const dead = letters.map((_, i) => hash(i * 4.4) < 0.15);

  const runtime: SceneRuntime = {
    update(u) {
      const tRaw = u.iTime.value as number;
      const now = performance.now() / 1000;
      const wdt = lastWall < 0 ? 0 : Math.min(0.1, now - lastWall);
      lastWall = now;
      const beatF = u.iBeat.value as number;
      // On twos: the motion - camera, people, rain, steam, moths, cloth, the
      // board - moves only so many times a second, as drawn animation does;
      // the flashes and the hits stay on every frame, on the beat.
      const fps = shown(u, 'twos') ? 8 + react(u, 'twos') * 8 : 0;
      const tick = fps ? Math.floor(now * fps) : -1;
      const stepNew = !fps || tick !== lastTick;
      let stepDt = wdt;
      if (stepNew) { lastTick = tick; stepDt = fps ? Math.min(0.25, now - lastStepAt) : wdt; lastStepAt = now; heldT = tRaw; heldNow = now; heldBeat = beatF; }
      const t = heldT, nowS = heldNow;
      if (Math.floor(beatF) !== lastBeat) { lastBeat = Math.floor(beatF); pulse = 1; }
      pulse *= Math.exp(-wdt * 6);
      for (const [k, v] of Object.entries(col)) linColour(u[`${k}_color`].value, v);
      wu.uTime.value = now;
      (wu.uBands.value as THREE.Vector4).set(0.5 + 0.5 * Math.sin(now * 2), 0.5 + 0.5 * Math.sin(now * 2.7), 0.5 + 0.5 * Math.sin(now * 3.3), pulse);
      feedAudio(u, wu);
      const fog = scene.fog as THREE.FogExp2;
      for (const k of Object.values(kinds)) { k.uniforms.uTime.value = now; k.uniforms.uFog.value.copy(col.haze); k.uniforms.uFogD.value = fog.density; }

      // The kick: the tubes all flash, the carts' flames jump, steam puffs.
      const kv = shown(u, 'tubes') ? react(u, 'tubes') : 0;
      kickGate.update(Math.max(kv, (u.sig1?.value as number) ?? 0));
      if (kickGate.rises !== kickRises) { kickRises = kickGate.rises; kick = 1; puff = 1; }
      kick *= Math.exp(-wdt * 7);
      chase = (beatF % 4) / 4;
      if (kinds.TUBE) {
        const k = kinds.TUBE.uniforms;
        k.uColor.value.copy(col.tubes); k.uLevel.value = shown(u, 'tubes') ? 0.6 + Math.min(1, kv) * 0.6 : 0.02;
        k.uKick.value = kick * Math.min(1, kv); k.uChase.value = chase; k.uMeter.value = Math.min(1, kv);
      }
      canopyLights.forEach((p) => { p.color.copy(col.tubes); p.intensity = (shown(u, 'tubes') ? 1 : 0.02) * (40 + kick * Math.min(1, kv) * 60); });

      // Neon over the ticket hall: some letters dead or dying; it flares on the hard kicks.
      const nv = shown(u, 'neon') ? react(u, 'neon') : 0;
      neonGate.update(nv);
      if (neonGate.rises !== neonRises) { neonRises = neonGate.rises; neonFlash = 1; }
      neonFlash *= Math.exp(-wdt * 8);
      letters.forEach((l, i) => {
        if (!l) return;
        const k = Math.floor(now * (6 + i));
        const on = dead[i] ? (hash(k * 1.7 + i) > 0.8 ? 0.6 : 0.03) : hash(k * 0.9 + i * 3.1) > 0.03 ? 1 : 0.2;
        (l.material as THREE.MeshBasicMaterial).color.copy(col.neon).multiplyScalar(Math.min(1.3, nv) * on * (1.4 + neonFlash * 1.5));
      });
      neonLight.color.copy(col.neon);
      neonLight.intensity = Math.min(1.3, nv) * (50 + neonFlash * 90);
      for (const m of emissive.get('Loket') ?? []) { m.emissive.setRGB(1, 0.75, 0.42); m.emissiveIntensity = 0.9; }

      // The shop signs, the spectrum across the row; the windows above.
      const sgv = shown(u, 'signs') ? react(u, 'signs') : 0;
      if (kinds.LIGHTBOX) { const k = kinds.LIGHTBOX.uniforms; k.uColor.value.copy(col.signs); k.uLevel.value = shown(u, 'signs') ? 1 : 0.03; k.uMeter.value = Math.min(1.2, sgv); }
      wu.uLit.value = 0.22;
      wu.uVU.value = shown(u, 'meter') ? Math.min(1, react(u, 'meter')) : 0;
      (wu.uFog.value as THREE.Color).copy(col.haze);
      wu.uFogD.value = fog.density;

      // The buses: lit inside, breathing with the low end; full beam on the hard kicks.
      const bv = shown(u, 'buses') ? react(u, 'buses') : 0;
      headGate.update(bv);
      if (headGate.rises !== headRises) { headRises = headGate.rises; beam = 1; }
      beam *= Math.exp(-wdt * 5);
      if (kinds.BUSWIN) { const k = kinds.BUSWIN.uniforms; k.uColor.value.copy(col.buses); k.uLevel.value = shown(u, 'buses') ? 0.5 + Math.min(1, bv) * 0.6 : 0.03; }
      if (kinds.DEST) kinds.DEST.uniforms.uColor.value.setRGB(1, 0.6, 0.1);
      busLights.forEach((p) => { p.color.copy(col.buses); p.intensity = shown(u, 'buses') ? 6 + Math.min(1, bv) * 6 : 0; });
      for (const s of heads) { (s.material as THREE.SpriteMaterial).color.setRGB(1, 0.95, 0.85).multiplyScalar(shown(u, 'buses') ? 0.5 + beam : 0); s.scale.setScalar(0.6 + beam * 0.6); }
      for (const s of headBeams) s.intensity = shown(u, 'buses') ? 20 + beam * 60 : 0;
      for (const m of emissive.get('Headlamp') ?? []) { m.emissive.setRGB(1, 0.95, 0.85); m.emissiveIntensity = shown(u, 'buses') ? 1 + beam * 2 : 0; }
      for (const m of brtLamps) { m.emissive.setRGB(1, 0.85, 0.5); m.emissiveIntensity = shown(u, 'buses') ? 1.2 + beam : 0; }
      for (const m of emissive.get('Taillamp') ?? []) { m.emissive.setRGB(1, 0.05, 0.02); m.emissiveIntensity = shown(u, 'buses') ? 1.2 : 0; }

      // The carts: their lamps, the flames, the steam.
      const cv = shown(u, 'carts') ? react(u, 'carts') : 0;
      puff *= Math.exp(-wdt * 3);
      if (kinds.CART) { const k = kinds.CART.uniforms; k.uColor.value.copy(col.carts); k.uLevel.value = shown(u, 'carts') ? 0.8 + Math.min(1, cv) * 0.5 : 0.03; k.uKick.value = kick; }
      cartLights.forEach((p, i) => { p.color.copy(col.carts); p.intensity = shown(u, 'carts') ? (12 + Math.min(1, cv) * 8) * (0.85 + 0.15 * Math.sin(now * 13 + i * 2)) : 0; });
      for (const m of cartBulbs) { m.emissive.copy(col.carts); m.emissiveIntensity = shown(u, 'carts') ? (2.5 + Math.min(1, cv) * 1.5) * (0.85 + 0.15 * Math.sin(now * 13)) * (1 + kick * 0.5) : 0; }
      // The Avanzas' hazards, on the beat.
      for (const m of hazards) { m.emissive.setRGB(1, 0.45, 0.05); m.emissiveIntensity = (beatF % 1) < 0.5 ? 2.5 : 0; }
      steam.uTime.value = nowS;
      steam.uColor.value.copy(col.carts).lerp(new THREE.Color(1, 1, 1), 0.6);
      steam.uLevel.value = shown(u, 'carts') ? 0.5 + Math.min(1, cv) * 0.5 + puff : 0;

      // Sodium lamps, stuttering; moths round them, faster with the hats.
      const lv = shown(u, 'lamps') ? react(u, 'lamps') : 0;
      const rv = shown(u, 'rain') ? react(u, 'rain') : 0;
      lamps.forEach((l, i) => {
        const on = hash(Math.floor(now * (4 + i * 2)) * 1.3 + i) > 0.04 ? 1 : 0.15;
        l.light.color.copy(col.lamps);
        l.light.intensity = lv * on * 55;
        (l.bulb.material as THREE.SpriteMaterial).color.copy(col.lamps).multiplyScalar(lv * on * 1.2);
        (l.cone.material as THREE.MeshBasicMaterial).color.copy(col.lamps);
        (l.cone.material as THREE.MeshBasicMaterial).opacity = lv * on * (0.012 + rv * 0.012);
      });
      const mv = shown(u, 'moths') ? react(u, 'moths') : 0;
      moths.uTime.value = nowS;
      moths.uSpeed.value = 0.8 + mv * 2.5;
      moths.uColor.value.copy(col.lamps).lerp(new THREE.Color(1, 1, 1), 0.5);
      moths.uLevel.value = shown(u, 'moths') ? Math.min(1.5, 0.4 + mv) * lv : 0;
      const px = (renderer.domElement.height || 720) / (2 * Math.tan((camera.fov * Math.PI) / 360));
      moths.uPx.value = steam.uPx.value = px;

      // The monument, breathing with the low end.
      const tv = shown(u, 'tugu') ? react(u, 'tugu') : 0;
      uplights.forEach((s, i) => { s.color.copy(col.tugu); s.intensity = tv * (i < 2 ? 220 : 90) * (1 + pulse * 0.6); });
      for (const m of emissive.get('Uplight') ?? []) { m.emissive.copy(col.tugu); m.emissiveIntensity = tv * 2; }

      // The stadium's floodlights, for the full sections.
      const dv = shown(u, 'stadium') ? react(u, 'stadium') : 0;
      const fOn = floodGate.update(dv);
      floodMat.color.copy(col.stadium).multiplyScalar(0.45 + fOn * 2.2);
      (dome.material as THREE.SpriteMaterial).color.copy(col.stadium).multiplyScalar(fOn * 0.22);
      for (const m of stadMats) { m.emissive.copy(col.stadium).lerp(col.lamps, 0.5); m.emissiveIntensity = 0.025 + fOn * 0.06; }
      if (kinds.FLOOD) { kinds.FLOOD.uniforms.uColor.value.copy(col.stadium); kinds.FLOOD.uniforms.uLevel.value = 0.2 + fOn * 2; }

      // The storm out over the sea: on the hard hits, not more than one in 6 s.
      const gv = shown(u, 'lightning') ? react(u, 'lightning') : 0;
      stormGate.update(gv);
      if (stormGate.rises !== stormRises) { stormRises = stormGate.rises; if (now - strikeAt > 6) { strikeAt = now; flash = 1; } }
      flash *= Math.exp(-wdt * 6);
      const fl = flash * (hash(Math.floor(now * 22)) > 0.3 ? 1 : 0.35);
      hemi.intensity = 0.45 + fl * 3;
      hemi.color.copy(col.lightning);
      if (now - strikeAt < 0.45) {
        a.set(-120 + hash(strikeAt) * 260, 300, 260);
        b.set(a.x + 40, 0, 250);
        bolt(a, b, strikeAt, now, 0.0001, 0.12, boltPts);
        for (let i = 0; i < 30; i++) bolts.set(i, boltPts[i], boltPts[i + 1], col.lightning, fl * 3);
        bolts.done();
      }
      bolts.group.visible = now - strikeAt < 0.45;

      // Rain on the asphalt.
      rain.uniforms.uTime.value = nowS;
      rain.uniforms.uCenter.value.copy(camera.position);
      rain.uniforms.uVel.value.set(-1.5, -20, 0.8);
      rain.uniforms.uColor.value.copy(col.lamps).lerp(new THREE.Color(0.8, 0.8, 0.85), 0.5).multiplyScalar(0.3);
      rain.uniforms.uAmount.value = Math.min(1.5, rv);
      rain.lines.visible = rv > 0.02;
      wetUni.uT.value = nowS;
      wetUni.uWet.value = Math.min(1, 0.55 + rv * 0.6);
      wetUni.uRipple.value = Math.min(1.5, rv);

      // The LED board, scrolling with the tempo.
      const kk = shown(u, 'ticker') ? react(u, 'ticker') : 0;
      tickOff += wdt * (14 + kk * 30);
      if (stepNew) tickerUni.uOff.value = Math.floor(tickOff) % tk.w;
      tickerUni.uColor.value.copy(col.ticker);
      tickerUni.uLevel.value = shown(u, 'ticker') ? 0.6 + Math.min(1, kk) * 0.5 + pulse * 0.2 : 0.02;

      // The spanduk billows.
      if (stepNew) {
        const now = nowS;
        const pa = banGeo.attributes.position.array as Float32Array;
        for (let i = 0; i < pa.length; i += 3) {
          const x = banRest[i], y = banRest[i + 1];
          const edge = 1 - Math.pow(Math.abs(x) / 2.6, 4);
          pa[i + 2] = edge * (Math.sin(now * 2.3 + x * 1.7) * 0.12 + Math.sin(now * 3.7 + x * 3.1 + y) * 0.05) * (0.6 + 0.4 * (0.5 - y));
        }
        banGeo.attributes.position.needsUpdate = true;
        banGeo.computeVertexNormals();
      }

      // The rims: the element's colour on one side, its opposite on the other.
      const rk = shown(u, 'rim') ? react(u, 'rim') : 0;
      linColour(u.rim_color.value, rimUni.uRimA.value);
      { const hsl = { h: 0, s: 0, l: 0 }; rimUni.uRimA.value.getHSL(hsl); rimUni.uRimB.value.setHSL((hsl.h + 0.45) % 1, hsl.s, Math.max(0.35, hsl.l)); }
      rimUni.uRimK.value = rk * 1.6 * (1 + pulse * 0.3);

      // The people sway and nod; the rat runs off on the kick.
      const dance = shown(u, 'crowd') ? react(u, 'crowd') : 0;
      for (const m of crowd) { m.g.visible = shown(u, 'crowd'); if (stepNew) animateActor(m, stepDt, fps ? heldBeat : beatF, dance); }
      if (rat) rat.position.x = 2.4 + ((nowS * 0.6) % 30) - (((nowS * 0.6) % 30) > 15 ? 30 : 0);

      // The city: its windows, a few changing on the beat; the red lights on the roofs.
      const kyv = shown(u, 'city') ? react(u, 'city') : 0;
      towerUni.uLit.value = shown(u, 'city') ? 0.08 + kyv * 0.35 : 0;
      towerUni.uBeat.value = beatF;
      towerUni.uWarm.value.copy(col.lamps).lerp(new THREE.Color(1, 0.8, 0.55), 0.5);
      towerUni.uFog.value.copy(col.haze);
      towerUni.uFogD.value = fog.density;
      aviaMat.color.setRGB(1, 0.08, 0.04).multiplyScalar(shown(u, 'city') ? ((beatF % 2) < 0.35 ? 1.4 : 0.15) : 0);

      // The air: heavy, warm; the sky low and orange.
      fog.color.copy(col.haze);
      fog.density = shown(u, 'haze') ? 0.003 + react(u, 'haze') * 0.012 + rv * 0.002 : 0.0015;
      skyUni.uTime.value = nowS;
      skyUni.uTop.value.copy(col.haze).multiplyScalar(0.35);
      skyUni.uGlow.value.copy(col.haze).multiplyScalar(1.4).add(new THREE.Color().copy(col.lamps).multiplyScalar(0.04));
      skyUni.uFlash.value.copy(col.lightning).multiplyScalar(fl * 1.2);
      (scene.background as THREE.Color).copy(col.haze);
      bloom.strength = 0.08 + react(u, 'bloom') * 0.25 + fl * 0.3;

      // The camera.
      const view = option(u, 'view', VIEWS.length);
      const orbit = u.iCamOrbit.value as number;
      const dd = (u.iCamDist.value as number) || 1;
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(100, Math.max(25, (u.iCamFov.value as number) || 50));
      if (view === 1) {
        // At the warung, the people at the bakso cart, the terminal across the road.
        camera.position.set(-1.2 + Math.sin(t * 0.05 + orbit) * 1.6, 1.3 + hgt, -5.6 + 1.5 * (dd - 1));
        look.set(-7.5, 1.4, -9.6);
      } else if (view === 2) {
        // Up at the monument, the stadium's ring beyond.
        const a2 = Math.sin(t * 0.04 + orbit) * 0.5;
        camera.position.set(TUGU.x - 20 * dd * Math.cos(a2 + 0.4), 1.6 + hgt * 2, TUGU.z - 20 * dd * Math.sin(a2 + 0.4));
        look.set(TUGU.x, 9.5, TUGU.z);
      } else if (view === 3) {
        // Low over the wet road, drifting along it to the neon.
        const x = 20 * Math.sin(t * 0.025 + orbit);
        camera.position.set(x, 0.45 + hgt, -4.2);
        look.set(x - 18, 2.2, -1.5);
      } else if (view === 5) {
        // From the platform's edge, up across the road at the packed city: the shophouses, the kampung, the rusun.
        const x = 6 + 18 * Math.sin(t * 0.02 + orbit);
        camera.position.set(x, 1.6 + hgt * 3, -4.2 + 3 * (dd - 1));
        look.set(x - 30, 13, -30);
      } else if (view === 4) {
        // High over the terminal, a crane shot.
        const a2 = t * 0.02 + orbit;
        camera.position.set(8 + Math.sin(a2) * 55 * dd, 24 + hgt * 10 + Math.sin(t * 0.05) * 6, 6 + Math.cos(a2) * 45 * dd);
        look.set(4, 2, 4);
      } else {
        // Down the platform under the canopy, to TERMINAL BLOK M.
        const x = 4 + 22 * Math.sin(t * 0.03 + orbit);
        camera.position.set(x * dd, 1.75 + hgt, 9.3);
        look.set(-36, 4.2, 9.2);
      }
      camera.lookAt(look);
      camera.updateProjectionMatrix();

      const lens = shown(u, 'lens') ? react(u, 'lens') : 0;
      const nearest = lampTips.reduce((m, p) => (p.distanceTo(camera.position) < m.distanceTo(camera.position) ? p : m), lampTips[0]);
      const sources: [THREE.Vector3, THREE.Color, number][] = [
        [neonLight.position, col.neon, Math.min(1.3, nv) * (0.6 + neonFlash)],
        [nearest, col.lamps, lv * 0.8],
        [tmpV.set(CARTS[1][0], 1.6, CARTS[1][1]).clone(), col.carts, Math.min(1, cv) * 0.5],
        [b.copy(STADION).setY(40).clone(), col.stadium, fOn * 0.6],
      ];
      sources.forEach(([p, cc, k], i) => { shafts[i].pos.copy(p); shafts[i].color.copy(cc); shafts[i].k = k; });

      // The sound words on the kick, a different one each time, not two in 0.45 s; action lines with them.
      const xv = shown(u, 'sfx') ? react(u, 'sfx') : 0;
      sfxGate.update(xv);
      if (sfxGate.rises !== sfxRises) {
        sfxRises = sfxGate.rises;
        if (now - sfxLast > 0.45) {
          sfxLast = sfxAt = now;
          sfxK = (sfxK + 1 + Math.floor(Math.random() * (SFX.length - 1))) % SFX.length;
          const side = Math.random() < 0.5 ? -1 : 1;
          sfxPos.set(side * (0.35 + Math.random() * 0.3), (Math.random() - 0.35) * 0.5);
          action = 1;
          actionSeed = Math.random() * 100;
        }
      }
      action *= Math.exp(-wdt * 5);
      const age = now - sfxAt;
      const aspect = camera.aspect;
      const hh = 2 * Math.tan((camera.fov * Math.PI) / 360);
      sfxSprites.forEach((sp, k) => {
        sp.visible = k === sfxK && age < 0.7;
        if (!sp.visible) return;
        const pop = age < 0.09 ? (age / 0.09) * 1.2 : age < 0.16 ? 1.2 - ((age - 0.09) / 0.07) * 0.2 : 1;
        const s = hh * 0.42 * pop;
        sp.position.set(sfxPos.x * hh * aspect * 0.5, sfxPos.y * hh * 0.5, -1);
        sp.scale.set(s * 1.6, s, 1);
        sp.material.rotation = (hash(k + sfxAt) - 0.5) * 0.4;
        sp.material.opacity = age < 0.5 ? 1 : 1 - (age - 0.5) / 0.2;
      });
      cineOpts = {
        ao: shown(u, 'ao') ? react(u, 'ao') : 0,
        focus: camera.position.distanceTo(look),
        aperture: shown(u, 'focus') ? react(u, 'focus') : 0,
        lens: lens * 0.6, shafts: lens * 0.6, lights: shafts, clear: (scene.background as THREE.Color).clone(),
        comic: { hatch: shown(u, 'hatch') ? react(u, 'hatch') : 0, ink: shown(u, 'ink') ? 0.7 + react(u, 'ink') * 1.4 : 0.01, action: shown(u, 'sfx') ? action : 0, seed: actionSeed },
      };
    },
    render(r, rt) {
      mirror.update(r, scene, camera, [road, rain.lines, sfxGroup], scene.background as THREE.Color);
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

export const tropis: ShaderDef = {
  id: 'tropis',
  name: 'Tropis',
  description:
    'A scene shader: tropical Soviet. Jakarta at two in the morning: a bus terminal under concrete canopies, TERMINAL BLOK M in red neon, an LED board reading out the regulations in formal Indonesian, ' +
    'the last minibuses lit inside, shophouses with their signs as a spectrum, food carts steaming, a farmer-soldier monument at the roundabout, a stadium\'s ring roof beyond; palms, sodium light, moths, wet asphalt, a storm over the sea. ' +
    'Built in Blender; props, materials and sky: Poly Haven (CC0). People: Atahan3D, CC-BY-4.0.',
  bufferShader: sceneBuffer('Tropis', 'scene-tropis.ts'),
  imageShader: comicImage(imageHead),
  scene: { url: 'scenes/tropis.glb', setup: setupTropis },
  palettes: [
    { name: 'Spider-Verse', colors: { rim: '#ff2a8a', neon: '#ff2a6a', tubes: '#6affe6', signs: '#fff0fa', buses: '#ffe2a8', carts: '#ffb03a', lamps: '#ff8a2a', tugu: '#ffb070', stadium: '#bff4ff', lightning: '#9ef0ff', ticker: '#ff2a6a', haze: '#2a0c44' } },
    { name: 'Miles', colors: { rim: '#2a9aff', neon: '#ff1a2a', tubes: '#9ad8ff', signs: '#ffffff', buses: '#ffe8d0', carts: '#ff6a2a', lamps: '#ff3a2a', tugu: '#ff5a3a', stadium: '#d0e8ff', lightning: '#5ab0ff', ticker: '#ff1a2a', haze: '#0a0818' } },
    { name: 'Gwen', colors: { rim: '#5affd8', neon: '#ff6ac0', tubes: '#ffffff', signs: '#ffe8f6', buses: '#fff4fa', carts: '#ffb0d8', lamps: '#ffc2e0', tugu: '#ffffff', stadium: '#e8fffa', lightning: '#ffffff', ticker: '#ff6ac0', haze: '#1a2a3a' } },
    { name: 'Sodium', colors: { rim: '#ff3399', neon: '#ff2a1a', tubes: '#d8ffe8', signs: '#fff2d0', buses: '#ffe0b0', carts: '#ffb060', lamps: '#ff9a3a', tugu: '#ffd8a0', stadium: '#e8f0ff', lightning: '#e0e0ff', ticker: '#ff8a1a', haze: '#1a120a' } },
    { name: 'Monsoon', colors: { rim: '#ff4ab0', neon: '#ff3a4a', tubes: '#c8f0ff', signs: '#e8f4ff', buses: '#d8e8ff', carts: '#ffc080', lamps: '#ffb060', tugu: '#d0e0ff', stadium: '#ffffff', lightning: '#ffffff', ticker: '#ffa030', haze: '#0c1216' } },
    { name: 'Merdeka', colors: { rim: '#ff2050', neon: '#ff1010', tubes: '#ffffff', signs: '#ffffff', buses: '#fff0e0', carts: '#ffd0a0', lamps: '#ffb878', tugu: '#ffffff', stadium: '#ffffff', lightning: '#ffe0e0', ticker: '#ff2020', haze: '#160808' } },
    { name: 'Kretek', colors: { rim: '#ff7a2a', neon: '#ffb020', tubes: '#ffe8b0', signs: '#ffd890', buses: '#ffc870', carts: '#ff9a30', lamps: '#ff8a20', tugu: '#ffc060', stadium: '#ffe0a0', lightning: '#fff0c0', ticker: '#ffb020', haze: '#1c1206' } },
    { name: 'Hujan Asam', colors: { rim: '#c040ff', neon: '#9cff1a', tubes: '#c0ffd0', signs: '#d0ffb0', buses: '#d0ffc0', carts: '#ffd060', lamps: '#c8ff6a', tugu: '#b0ffd0', stadium: '#e0ffe0', lightning: '#e0ffc0', ticker: '#7aff2a', haze: '#08120a' } },
  ],
  elements: [
    { id: 'view', name: 'View', description: 'Peron: down the platform to the neon. Warung: at the bakso cart. Tugu: up at the monument, the stadium beyond. Jalan: low over the wet road. Atas: a crane over the terminal. Kota: up across the road at the packed city.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / VIEWS.length, canHide: false, defaultVisible: true, options: VIEWS },
    { id: 'tubes', name: 'Tube Lights', description: 'The canopies\' tube lights: buzzing, a few dead or dying; a pulse runs down the platforms on the beat, and the kick lights them all.', defaultBand: 'low', defaultAmount: 0.5, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#6affe6' },
    { id: 'neon', name: 'Neon Sign', description: 'TERMINAL BLOK M in red neon: it flares on the hard kicks; some letters dead, some dying.', defaultBand: 'sig1', defaultAmount: 0.5, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ff2a6a' },
    { id: 'ticker', name: 'LED Board', description: 'The announcements over the ticket windows, in formal Indonesian, scrolling faster with the music.', defaultBand: 'mid', defaultAmount: 0.4, defaultLevel: 0.4, canHide: true, defaultVisible: true, defaultColor: '#ff2a6a' },
    { id: 'signs', name: 'Shop Signs', description: 'The shophouses\' lightboxes, the spectrum across the row, low on the left.', defaultBand: 'none', defaultAmount: 0.4, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#fff0fa' },
    { id: 'meter', name: 'Window Meter', description: 'The shophouses\' upper windows as a spectrum analyser, lit from the ground up.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'buses', name: 'Buses', description: 'The last minibuses, lit inside, breathing with the low end; full beam on the hard kicks.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#ffe2a8' },
    { id: 'carts', name: 'Food Carts', description: 'The gerobak: their lamps, their flames, the steam, which puffs on the kick.', defaultBand: 'mid', defaultAmount: 0.3, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ffb03a' },
    { id: 'lamps', name: 'Sodium Lamps', description: 'The street lamps along the road, stuttering.', defaultBand: 'mid', defaultAmount: 0.3, defaultLevel: 0.65, canHide: true, defaultVisible: true, defaultColor: '#ff8a2a' },
    { id: 'moths', name: 'Moths', description: 'Moths round the lamps, faster with the hats.', defaultBand: 'high', defaultAmount: 0.6, defaultLevel: 0.4, canHide: true, defaultVisible: true },
    { id: 'tugu', name: 'Monument', description: 'The uplights on the farmer-soldier and the mother at the roundabout, breathing with the low end.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ffb070' },
    { id: 'stadium', name: 'Stadium', description: 'The ring roof\'s floodlights, lighting the wet sky, for the full sections (the signal past 0.65, held a second and a half).', defaultBand: 'mid', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#bff4ff' },
    { id: 'lightning', name: 'Storm', description: 'Lightning out over the sea, the cloud flashing, on the hard hits; not more than one in six seconds.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true, defaultColor: '#9ef0ff' },
    { id: 'rain', name: 'Rain', description: 'How hard it rains; the asphalt goes wet and ripples. More with the hats.', defaultBand: 'high', defaultAmount: 0.5, defaultLevel: 0.35, canHide: true, defaultVisible: true },
    { id: 'crowd', name: 'People', description: 'Night people at the bakso cart, the bus shelter and a platform: from standing to swaying and nodding with the beat.', defaultBand: 'low', defaultAmount: 0.4, defaultLevel: 0.35, canHide: true, defaultVisible: true },
    { id: 'city', name: 'City', description: 'Jakarta\'s towers all round, far off: how many windows are lit; a few change on every beat, and the red lights on the roofs blink with it.', defaultBand: 'low', defaultAmount: 0.3, defaultLevel: 0.4, canHide: true, defaultVisible: true },
    { id: 'haze', name: 'Humidity', description: 'The heavy air: its colour and how thick.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.35, canHide: true, defaultVisible: true, defaultColor: '#2a0c44' },
    ...cinemaElements(),
    { id: 'rim', name: 'Rim Light', description: 'The people, the cars and the buses edged in light, this colour on one side and its opposite on the other, as in a Spider-Verse frame; a little brighter on the beat.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.6, canHide: true, defaultVisible: true, defaultColor: '#ff2a8a' },
    { id: 'twos', name: 'On Twos', description: 'Drawn animation\'s stepped motion: the camera, the people, the rain and the rest move only 8 to 16 times a second (12 in the middle), the hits still on every frame. Hide it for smooth motion.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'hatch', name: 'Hatching', description: 'Ink hatching across the shadows of what is near, cross-hatched in the darkest.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'ink', name: 'Ink', description: 'How heavy the comic\'s ink lines are.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'sfx', name: 'Sound Words', description: 'DUAR! JEDER! DOR! BRAK! CETAR! DUG! - a sound word bursts onto the page on the hard kicks, with action lines.', defaultBand: 'sig1', defaultAmount: 1.0, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'grain', name: 'Grain', description: 'Film grain.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills; it flares with the lightning.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.5, canHide: false, defaultVisible: true },
  ],
};
