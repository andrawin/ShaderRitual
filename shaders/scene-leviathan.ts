/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Model: "animal company - Megalodon Dead End Control Room" by Romeo rios vr (rrios2027)
 * https://sketchfab.com/3d-models/animal-company-megalodon-dead-end-control-room-e8e4db6b6048444d802fcd6574c172f9
 * licensed CC-BY-4.0. Prepared by tools/prep-scenes.py, then remodelled by
 * tools/build-leviathan-hd.py. Surfaces from Poly Haven, CC0 (tools/pack-layers.py).
 */
import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { SceneRuntime, ShaderDef } from '../types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Cinema, Mirror, type CinemaLight } from './soviet-cinema';
import { Haze, aoElement, hdImageHead, lensElement, loadLayers, noiseTexture, remaster } from './hd-kit';
import { Walker, beatPulse, hash, imageHead, linColour, option, react, sceneBuffer, shown } from './scene-kit';

/*
 * "Leviathan" — a scene shader: a control room built inside a dead megalodon.
 * Server racks and desks stand on deck plate between the ribs, cables run up
 * into the carcass, and everything is a little bloody.
 *
 * The model was low-poly. tools/build-leviathan-hd.py rounds out its bones and
 * guts, hangs a heart from the spine, and strings gut and sinew about; here the
 * flesh is given veins and a wet skin, the racks are built new, unit by unit,
 * the deck carries blood enough to mirror the room, and rotating beacons on
 * the walls sweep shadows through it all.
 *
 * Elements:
 *   route   -> Walk (a loop between the racks), Ribs (from the floor, looking
 *              up into the rib cage, turning), or Overseer (high, looking down)
 *   alarm   -> the rotating beacons: colour, and how hard they burn; they
 *              chase each other round the walls and kick on the beat
 *   flesh   -> the carcass itself glowing from inside, like a heartbeat; the
 *              heart beats with it
 *   servers -> the rack lights and the one live screen
 *   board   -> the whiteboards: with words in the Text feature, they are wiped
 *              and the words written up in marker (the old drawing a ghost);
 *              ink colour, and how much it glows
 *   spores  -> motes drifting up through the air
 *   crunch  -> pixelation and dither in the image pass, for the old look
 *   haze    -> fog colour and density
 *   work    -> cold tubes slung from the spine, one of them failing
 *   blood   -> how much of it stands on the deck
 *   bloom   -> how far the light spills
 *   lens, ao -> the finish
 */

const ROUTES = ['Walk', 'Ribs', 'Overseer'];
// A loop at eye height, planned in Blender (tools/walk-plan.py), glTF axes.
const PATH: number[][] = [[-7.02, -2.49, -6.88], [-5.68, -2.49, -7.29], [-3.98, -2.49, -7.31], [-2.55, -2.49, -7.61], [-1.29, -2.49, -8.09], [0.34, -2.48, -8.19], [1.97, -2.35, -8.09], [3.22, -2.06, -7.61], [4.66, -1.96, -7.31], [6.15, -2.01, -7.3], [6.26, -2.01, -7.19], [5.71, -1.98, -6.4], [6.07, -2.21, -5.22], [6.36, -2.46, -3.73], [6.38, -2.49, -1.98], [6.67, -2.49, -0.5], [7.04, -2.49, 0.69], [6.67, -2.49, 1.89], [6.38, -2.49, 3.37], [6.38, -2.46, 5.12], [6.56, -2.26, 6.49], [6.17, -2.26, 6.9], [4.64, -2.46, 6.91], [2.92, -2.49, 6.91], [1.31, -2.47, 6.99], [0.45, -2.43, 7.08], [0.33, -2.47, 6.01], [-0.07, -2.49, 4.67], [-1.4, -2.49, 4.26], [-3.11, -2.49, 4.25], [-4.73, -2.49, 4.36], [-5.6, -2.49, 5.23], [-6.0, -2.49, 6.38], [-6.47, -2.49, 5.9], [-6.56, -2.49, 4.25], [-6.56, -2.49, 2.47], [-6.65, -2.49, 0.79], [-7.12, -2.49, -0.5], [-7.41, -2.49, -1.98], [-7.42, -2.49, -3.75], [-7.41, -2.49, -5.51]];

const FLOOR = -4.09;
/** The beacons: on the lamp brackets the model has on its walls, in the order they chase. */
const BEACONS: number[][] = [[-8.35, 2.45, -2.45], [-2.45, 2.45, -8.45], [2.45, 2.45, -8.45], [8.35, 2.45, -2.45], [8.35, 2.45, 2.35], [2.45, 2.45, 8.45], [-2.45, 2.45, 8.45], [-8.35, 2.45, 2.35]];
/** Which of them light the room, with shadows; the rest are seen turning. */
const KEYS = [1, 4, 6];

/* ---- Racks: one box per unit, drawn up close in the shader. ---- */
const rackVertex = (s: string) => s
  .replace('#include <common>', `#include <common>
    attribute vec4 aUnit;    // kind, seed, live, -
    flat varying vec4 vUnit;
    varying vec3 vBox;       // metres from the unit's lower left front corner
    varying vec3 vSize;
    varying vec3 vBN;`)
  .replace('#include <begin_vertex>', `#include <begin_vertex>
    vUnit = aUnit;
    vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vBox = (position + 0.5) * vSize;
    vBN = normal;`);
const rackPars = `#include <common>
  flat varying vec4 vUnit;
  varying vec3 vBox;
  varying vec3 vSize;
  varying vec3 vBN;
  uniform float uTime;
  uniform vec3 uLed;
  uniform float uLedK;
  uniform sampler2D tNoise;
  vec3 rackEmit;
  float rackGloss;
  float rh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float rbox(vec2 p, vec2 b){ vec2 d = abs(p) - b; return max(d.x, d.y); }
  /** A light: on, blinking or idle, by its own hash. */
  float led(float h, float live){
    float r = mix(0.6, 7.0, fract(h * 17.3));
    float b = step(0.45, rh(vec2(floor(uTime * r + h * 40.0), h * 91.0)));
    return h < 0.25 ? 1.0 : h < 0.25 + 0.55 * live + 0.15 ? b : 0.0;
  }
  /** A unit's front: colour, height (for relief), lights. */
  void rackFace(vec2 p, vec2 s, float kind, float seed, float live, out vec3 col, out float h){
    float w = fwidth(p.x) + fwidth(p.y), aa = w * 0.7 + 1e-4;
    col = vec3(0.022, 0.024, 0.027) * (0.8 + 0.5 * seed); h = 0.0;
    vec2 c = p - s * 0.5;
    // Ears with their screws, and a handle either side.
    float ear = step(s.x * 0.5 - 0.055, abs(c.x));
    vec2 sc = vec2(s.x * 0.5 - 0.028 - abs(c.x), abs(c.y) - s.y * 0.5 + 0.035);
    float screw = smoothstep(0.011 + aa, 0.011, length(sc));
    col = mix(col, vec3(0.045, 0.047, 0.05), ear); h += ear * 0.3 + screw * 0.5; col = mix(col, vec3(0.3), screw * ear);
    float inner = 1.0 - ear;
    vec2 q = vec2(p.x - 0.07, p.y);
    float W = s.x - 0.14;
    if (kind < 0.5) {
      // Drives: bays in rows, each with a latch and two lights.
      float rows = max(1.0, floor(s.y / 0.115)), cols = rows > 1.5 ? 4.0 : 8.0;
      vec2 g = vec2(q.x / W * cols, (q.y - 0.012) / (s.y - 0.024) * rows), id = floor(g), f = fract(g), cell = vec2(W / cols, (s.y - 0.024) / rows);
      vec2 m = (f - 0.5) * cell;
      float in1 = smoothstep(aa, -aa, rbox(m, cell * 0.5 - 0.005)) * inner;
      float mesh = step(0.5, fract(m.x * 130.0 + 0.5 * step(0.5, fract(m.y * 65.0)))) * step(0.5, fract(m.y * 130.0));
      float fade = smoothstep(0.006, 0.0025, w);
      col = mix(vec3(0.006), vec3(0.06, 0.062, 0.066) * mix(0.55, mix(0.25, 1.0, mesh), fade), in1); h += in1 * 0.8;
      float latch = smoothstep(aa, -aa, rbox(m - vec2(-cell.x * 0.5 + 0.022, 0.0), vec2(0.008, cell.y * 0.34))) * in1;
      col = mix(col, rh(id + seed * 7.0) < 0.12 ? vec3(0.35, 0.03, 0.02) : vec3(0.18, 0.19, 0.2), latch); h += latch * 0.5;
      for (int i = 0; i < 2; i++) {
        float d = length(m - vec2(cell.x * 0.5 - 0.018, cell.y * (i == 0 ? 0.22 : -0.02)));
        float k = led(rh(id * 3.1 + seed * 31.0 + float(i) * 5.7), live);
        rackEmit += uLed * (smoothstep(0.006 + aa, 0.004, d) * 9.0 + exp(-d * 60.0) * 0.35) * k * in1 * min(1.0, 0.006 / w + 0.15);
      }
    } else if (kind < 1.5) {
      // A switch: two rows of ports, link lights over each.
      float n = 12.0;
      vec2 g = vec2(q.x / (W * 0.72) * n, (q.y / s.y) * 2.0), id = floor(g), f = fract(g) - 0.5;
      float on = step(q.x, W * 0.72) * step(0.0, q.x);
      vec2 m = f * vec2(W * 0.72 / n, s.y * 0.5);
      float port = smoothstep(aa, -aa, rbox(m + vec2(0.0, 0.006), vec2(0.019, s.y * 0.14))) * on;
      col = mix(vec3(0.05, 0.055, 0.06), vec3(0.003), port); col = mix(col, vec3(0.045), ear); h -= port;
      for (int i = 0; i < 2; i++) {
        float d = length(m - vec2(i == 0 ? -0.011 : 0.011, s.y * 0.19));
        float k = led(rh(id * 1.7 + seed * 53.0 + float(i) * 3.3), live);
        rackEmit += mix(uLed, vec3(1.0, 0.5, 0.08), float(i) * step(0.7, rh(id + 9.0))) * (smoothstep(0.005 + aa, 0.003, d) * 9.0 + exp(-d * 70.0) * 0.3) * k * on * min(1.0, 0.005 / w + 0.15);
      }
      // And a readout, scrolling.
      vec2 r = vec2(q.x - W * 0.77, q.y - s.y * 0.2);
      vec2 rs = vec2(W * 0.2, s.y * 0.6);
      float scr = step(0.0, r.x) * step(r.x, rs.x) * step(0.0, r.y) * step(r.y, rs.y);
      vec2 ch = floor(vec2(r.x * 170.0, r.y * 90.0 - floor(uTime * (1.0 + seed * 3.0))));
      col = mix(col, vec3(0.004), scr);
      rackEmit += uLed * scr * (0.12 + 1.6 * step(0.55, rh(ch)) * step(0.25, rh(vec2(floor(ch.x / 3.0), ch.y)))) * (0.35 + 0.65 * live);
    } else if (kind < 2.5) {
      // Fans behind a grille.
      float n = floor(W / (s.y * 0.95));
      vec2 f = vec2(fract(q.x / W * n) - 0.5, q.y / s.y - 0.5) * vec2(W / n, s.y);
      float R = min(W / n, s.y) * 0.45, r = length(f), a = atan(f.y, f.x), id = floor(q.x / W * n);
      float disc = smoothstep(aa, -aa, r - R) * inner;
      float blade = smoothstep(0.0, 0.5, sin(a * 7.0 + r * 30.0 - uTime * 25.0 * (0.6 + rh(vec2(id, seed)))));
      float ring = smoothstep(0.004 + aa, 0.002, abs(fract(r * 45.0) - 0.5) / 45.0) ;
      col = mix(col, mix(vec3(0.002), vec3(0.02), blade), disc); col = mix(col, vec3(0.16), ring * disc * 0.8); h += ring * disc - disc * 0.6;
    } else if (kind < 3.5) {
      // Slots.
      float k = q.y / 0.024, f = abs(fract(k) - 0.5), sl = smoothstep(0.22, 0.30, f) * step(0.01, q.x) * step(q.x, W - 0.01) * inner;
      sl *= step(0.02, abs(fract(q.x / W * 3.0) - 0.5) - 0.0 < 0.47 ? 1.0 : 0.0);
      col = mix(col, vec3(0.003), sl * smoothstep(0.03, 0.008, w)); h -= sl;
    } else {
      // Blank plate, with a label.
      float lb = smoothstep(aa, -aa, rbox(c - vec2(W * 0.28, 0.0), vec2(0.07, min(0.022, s.y * 0.3))));
      col = mix(col * 1.6, vec3(0.5, 0.48, 0.42) * (0.5 + 0.5 * step(0.4, fract(c.y * 110.0))), lb);
      float d = length(c - vec2(-W * 0.42, 0.0)), k = led(rh(vec2(seed * 77.0, 3.0)), live);
      rackEmit += uLed * smoothstep(0.008 + aa, 0.005, d) * 9.0 * k;
    }
  }`;
const rackColor = `
  rackEmit = vec3(0.0); rackGloss = 0.5;
  {
    vec3 c; float h = 0.0;
    bool face = vBN.z > 0.5 && vUnit.x > -0.5;
    if (face) rackFace(vBox.xy, vSize.xy, floor(vUnit.x + 0.5), vUnit.y, vUnit.z, c, h);
    else { vec2 p = abs(vBN.x) > 0.5 ? vBox.zy : abs(vBN.y) > 0.5 ? vBox.xz : vBox.xy; c = diffuseColor.rgb; 
      if (abs(vBN.x) > 0.5 && vSize.y > 1.5) {
        // Side panels: a seam, and louvres top and bottom.
        float w = fwidth(p.x) + fwidth(p.y), m = p.x - vSize.z * 0.5, y = p.y - vSize.y * 0.5, lv = (0.5 - abs(fract(p.y / 0.045) - 0.5)) * 0.045;
        float on = step(abs(m), 0.27) * step(0.82, abs(y)) * step(abs(y), 1.22);
        c *= 1.0 - 0.85 * smoothstep(0.004 + w, 0.004, abs(abs(m) - 0.40)) - 0.7 * smoothstep(0.004 + w, 0.004, abs(y));
        c = mix(c, mix(vec3(0.004), c * 1.8, smoothstep(0.006, 0.016, lv)), on * smoothstep(0.03, 0.01, w));
      } }
    // What has dried on it: run down from above, thicker at the foot.
    vec3 wp = vSurfP;
    bool flat1 = abs(vSurfN.y) > 0.7;
    vec2 q = flat1 ? wp.xz : abs(vSurfN.x) > abs(vSurfN.z) ? wp.zy : wp.xy;
    float n = texture2D(tNoise, q * (flat1 ? vec2(0.5) : vec2(0.55, 0.07))).g, n2 = texture2D(tNoise, q * 0.35).r;
    float bl = smoothstep(0.56, 0.66, n * 0.6 + n2 * 0.5 + 0.06 * smoothstep(-2.6, -4.0, wp.y));
    float g = dot(surfC, vec3(0.333)) / dot(uLayMean, vec3(0.333));
    diffuseColor.rgb = mix(c * (0.7 + 0.5 * g), vec3(0.075, 0.004, 0.003), bl * 0.85);
    rackEmit *= 1.0 - bl * 0.8;
    rackGloss = mix(0.38 + 0.25 * g, 0.24, bl);
    vec3 dx = dFdx(vBox), dy = dFdy(vBox);
    surfNW *= 0.35;
    if (face) { float dhx = dFdx(h), dhy = dFdy(h); vec3 T = normalize(dFdx(wp) * dy.y - dFdy(wp) * dx.y), B = vec3(0.0, 1.0, 0.0); vec2 gr = vec2(dhx * dy.y - dhy * dx.y, dhy * dx.x - dhx * dy.x) / max(abs(dx.x * dy.y - dx.y * dy.x), 1e-9); gr = clamp(gr * 0.004, -0.8, 0.8); surfNW -= T * sign(dx.x * dy.y - dx.y * dy.x) * gr.x + B * gr.y; }
  }`;

/* ---- Flesh, shared by everything that was alive. ---- */
const fleshPars = `#include <common>
  uniform sampler2D tNoise;
  uniform vec3 uPulse;
  uniform float uTime;
  float fVein; float fWet;
  vec4 tri(vec3 p, vec3 w){ return texture2D(tNoise, p.zy) * w.x + texture2D(tNoise, p.xz + 0.37) * w.y + texture2D(tNoise, p.xy + 0.71) * w.z; }`;
const fleshColor = (kind: 'gut' | 'bone' | 'wall') => `
  {
    vec3 p = vSurfP;
    vec4 n = tri(p * 0.09, surfW), m = tri(p * 0.33 + n.r * 0.10, surfW);
    float l = dot(surfC, vec3(0.333)) / dot(uLayMean, vec3(0.333));
    // Veins: where the noise crosses its middle, big ones and small.
    vec4 f = tri(p * 1.1 + (m.rgb - 0.5) * 0.12, surfW);
    float v1 = smoothstep(0.030, 0.004, abs(m.r - 0.5)), v2 = smoothstep(0.045, 0.01, abs(f.g - 0.5)) * 0.55;
    fVein = max(v1, v2 * smoothstep(0.40, 0.58, m.b));
    ${kind === 'bone' ? `
    vec3 c = mix(vec3(0.56, 0.47, 0.34), vec3(0.40, 0.29, 0.18), smoothstep(0.35, 0.7, n.g)) * (0.55 + 0.5 * l);
    float raw = smoothstep(0.50, 0.60, n.r * 0.6 + m.g * 0.45);
    c = mix(c, vec3(0.20, 0.014, 0.010) * (0.5 + 0.7 * l), raw * 0.92);
    c = mix(c, vec3(0.10, 0.006, 0.008), fVein * 0.5 * (1.0 - raw));
    fWet = mix(0.42, 0.14, raw); fVein *= 0.15 + 0.85 * raw;` : `
    vec3 c = mix(vec3(0.135, 0.010, 0.010), vec3(0.27, 0.045, 0.034), smoothstep(0.38, 0.62, n.g * 0.5 + m.g * 0.5));
    c = mix(c, vec3(0.055, 0.006, 0.014), smoothstep(0.52, 0.66, f.b * 0.45 + m.a * 0.55) * 0.7);           // bruised
    c = mix(c, vec3(0.40, 0.24, 0.12), smoothstep(0.55, 0.64, m.b * 0.6 + f.r * 0.4) * 0.6);   // fat
    c = mix(c, vec3(0.030, 0.002, 0.008), fVein * 0.8);
    c *= 0.35 + 0.75 * min(l, 1.8);
    fWet = 0.08 + 0.34 * smoothstep(0.35, 0.65, f.a);`}
    ${kind === 'wall' ? 'c = mix(c, diffuseColor.rgb * 0.6, 0.35);' : ''}
    diffuseColor.rgb = c;
  }`;

const bloodFloor = `
  {
    vec2 p = vSurfP.xz;
    vec4 n = texture2D(tNoise, p * 0.07 + 0.15), nf = texture2D(tNoise, p * 0.6);
    float l = dot(surfC, vec3(0.333)) / dot(uLayMean, vec3(0.333));
    diffuseColor.rgb = vec3(0.075, 0.072, 0.068) * (0.35 + 0.75 * l) * mix(vec3(1.0), vec3(0.85, 0.42, 0.22), smoothstep(0.45, 0.65, n.b * 0.6 + nf.r * 0.4));
    float k = n.r * 0.72 + nf.g * 0.14 + 0.13 * uBlood;
    film = smoothstep(0.34, 0.50, k) * smoothstep(0.0, 0.2, uBlood);
    pool = smoothstep(0.515, 0.56, k) * smoothstep(0.0, 0.2, uBlood);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.004, 0.003), film * 0.75);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.040, 0.001, 0.001), pool);
  }`;

/** Light in the air: the beacons' turning beams, the flesh's glow, the desk lamp. */
const air = /* glsl */ `
uniform vec3 uBeacon[8];
uniform vec3 uBeaconD[8];
uniform float uBeaconK[8];
uniform vec3 uAlarm;
uniform vec3 uHazeC;
uniform vec3 uHeartP;
uniform vec3 uHeartC;
uniform vec3 uDeskP;
uniform vec3 uDeskC;
uniform float uDens;
uniform float uTime;
uniform sampler2D tNoise;
vec4 air(vec3 p, vec3 dir){
  float n = texture2D(tNoise, p.xz * 0.06 + vec2(uTime * 0.008, p.y * 0.06)).r + texture2D(tNoise, p.zy * 0.13 - uTime * 0.01).g;
  float d = uDens * (0.25 + 0.75 * n * n) * (1.0 + 0.9 * smoothstep(-1.8, -4.0, p.y));
  vec3 s = uHazeC;
  for (int i = 0; i < 8; i++) {
    vec3 l = p - uBeacon[i];
    float r2 = dot(l, l), c = dot(l, uBeaconD[i]) / sqrt(r2 + 1e-4);
    // Two beams, back to back, and the glow of the lamp itself.
    float b = smoothstep(0.93, 0.985, abs(c));
    s += uAlarm * uBeaconK[i] * (b * 1.5 / (1.6 + r2 * 0.35) + 0.05 / (0.15 + r2));
  }
  vec3 h = p - uHeartP;
  s += uHeartC / (2.0 + dot(h, h));
  vec3 k = p - uDeskP;
  s += uDeskC * smoothstep(0.1, 0.8, -k.y / length(k)) / (0.15 + dot(k, k));
  return vec4(s * d, d * 0.8);
}`;

const sporeVertex = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uPx;
uniform vec3 uColor;
varying vec3 vC;
void main(){
  vec3 p = position;
  p.x += sin(uTime * 0.13 + aSeed * 30.0) * 0.35;
  p.z += cos(uTime * 0.11 + aSeed * 23.0) * 0.35;
  p.y = -4.0 + mod(p.y + 4.0 + uTime * 0.25 * (0.4 + aSeed), 13.0);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = max(-mv.z, 0.05), s = uPx * (0.004 + 0.008 * aSeed * aSeed) / d;
  gl_PointSize = clamp(s, 1.6, 22.0);
  gl_Position = projectionMatrix * mv;
  vC = uColor * (0.35 + 0.65 * fract(aSeed * 91.7)) * (0.6 + 0.4 * sin(uTime * (0.8 + aSeed) + aSeed * 40.0)) * min(1.0, s * s / 3.0) * smoothstep(0.25, 0.9, d);
}`;
const sporeFragment = /* glsl */ `
varying vec3 vC;
void main(){ gl_FragColor = vec4(vC * smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5)), 1.0); }`;

async function setupLeviathan(root: THREE.Object3D, renderer: THREE.WebGLRenderer): Promise<SceneRuntime> {
  const scene = new THREE.Scene();
  const L = await loadLayers('scenes/hd', ['metal_plate', 'box_profile_metal_sheet', 'rusty_metal_02', 'coral_mud_01', 'brown_leather'], 8);
  const noise = noiseTexture();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.add(root);
  root.updateMatrixWorld(true);

  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  blank.needsUpdate = true;
  const time = { value: 0 };
  const board = { uBoardText: { value: blank as THREE.Texture }, uBoardOn: { value: 0 }, uInk: { value: new THREE.Color() }, uInkGlow: { value: 0 }, uBoardTime: time };
  const pulse = { value: new THREE.Color() };
  const ledU = { uLed: { value: new THREE.Color() }, uLedK: { value: 1 } };
  const blink: THREE.MeshStandardMaterial[] = [];

  /** Veined, wet, and lit from inside along its veins. */
  const flesh = (kind: 'gut' | 'bone' | 'wall', map?: THREE.Texture | null) => {
    const m = new THREE.MeshPhysicalMaterial({ map: map ?? null, roughness: 0.5, clearcoat: kind === 'bone' ? 0.35 : 0.9, clearcoatRoughness: 0.12, envMapIntensity: 0.9, side: THREE.DoubleSide });
    remaster(m, L, kind === 'bone' ? { layer: 'coral_mud_01', tile: 1.7, grain: 1, relief: 0.45 } : { layer: 'brown_leather', tile: 0.45, grain: 1, relief: 1.1 }, `lev-${kind}`, (sh) => {
      Object.assign(sh.uniforms, { tNoise: { value: noise }, uPulse: pulse, uTime: time });
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', fleshPars)
        .replace('#include <roughnessmap_fragment>', `${fleshColor(kind)}\n#include <roughnessmap_fragment>`)
        .replace('#include <normal_fragment_maps>', `{
            // The veins stand out of it.
            vec3 a = dFdx(vSurfP), b = dFdy(vSurfP), nn = normalize(vSurfN); float hx = dFdx(fVein), hy = dFdy(fVein);
            vec3 r1 = cross(b, nn), r2 = cross(nn, a); float det = dot(a, r1);
            surfNW -= clamp((r1 * hx + r2 * hy) * sign(det) / max(abs(det), 1e-7) * 0.008, -0.5, 0.5);
          }
          #include <normal_fragment_maps>
          roughnessFactor = clamp(fWet + 0.25, 0.05, 1.0);`)
        .replace('#include <clearcoat_normal_fragment_maps>', '#include <clearcoat_normal_fragment_maps>\nclearcoatNormal = normalize(mix(clearcoatNormal, normal, 0.75));')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          {
            float th = pow(1.0 - clamp(abs(dot(normalize(vSurfN), normalize(cameraPosition - vSurfP))), 0.0, 1.0), 2.5);
            totalEmissiveRadiance += uPulse * (diffuseColor.rgb * ${kind === 'bone' ? '0.10' : '0.22'} + fVein * ${kind === 'bone' ? '0.10' : '0.30'} + th * ${kind === 'bone' ? '0.02' : '0.09'});
          }`);
    });
    return m;
  };
  const gut = flesh('gut'), bone = flesh('bone');

  // --- What the model brings. --------------------------------------------------------
  let racks: { m: number[]; k: string; b: number }[] = [], heart: THREE.Object3D | null = null;
  const drop: THREE.Object3D[] = [], seen = new Set<THREE.Material>();
  const trussMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.25, side: THREE.DoubleSide, envMapIntensity: 0.8 });
  remaster(trussMat, L, { layer: 'box_profile_metal_sheet', tile: 2.4, own: 1, relief: 1, gloss: 0.7, tint: new THREE.Color(0.30, 1.6, 1.7) }, 'lev-wall', (sh) => {
    sh.uniforms.tNoise = { value: noise };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tNoise;\nfloat wallBlood;').replace('#include <roughnessmap_fragment>', `
      {
        vec2 h = abs(vSurfN.x) > 0.5 ? vSurfP.zy : abs(vSurfN.y) > 0.5 ? vSurfP.xz : vSurfP.xy;
        float n = texture2D(tNoise, h * vec2(0.35, 0.035)).g, n2 = texture2D(tNoise, h * 0.09).r, n3 = texture2D(tNoise, h * 0.5).b;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.045, 0.02) * (0.5 + n3), smoothstep(0.45, 0.62, n2 * 0.7 + n3 * 0.35) * 0.85);
        wallBlood = smoothstep(0.54, 0.64, n * 0.65 + n2 * 0.4);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.004, 0.003), wallBlood * 0.9);
      }
      #include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.17, wallBlood);`);
  });
  // The stains in the model's own small textures are a blur: taken out, and new ones put on.
  const stains = (sh: any) => {
    sh.uniforms.tNoise = { value: noise };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tNoise;\nfloat stain;').replace('#include <roughnessmap_fragment>', `
      {
        vec3 c = diffuseColor.rgb; float y = max(c.g, c.b), red = smoothstep(0.1, 0.5, (c.r - y) / max(c.r, 1e-3)) * step(c.g, c.b * 2.2);
        diffuseColor.rgb = mix(c, vec3(mix(y, c.r, 0.45)) * vec3(1.0, 0.95, 0.88), red * 0.85);
        vec3 p = vSurfP * 0.7;
        vec4 n = texture2D(tNoise, p.zy * vec2(1.0, 0.45)) * surfW.x + texture2D(tNoise, p.xz) * surfW.y + texture2D(tNoise, p.xy * vec2(1.0, 0.45)) * surfW.z;
        float k = n.r * 0.65 + n.g * 0.3 + n.b * 0.05;
        stain = smoothstep(0.545, 0.565, k);
        diffuseColor.rgb = mix(diffuseColor.rgb * mix(1.0, 0.75, smoothstep(0.48, 0.56, k)), vec3(0.090, 0.004, 0.003), stain * 0.9);
      }
      #include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.2, stain);`);
  };
  root.traverse((o: any) => {
    if (typeof o.userData?.racks === 'string') racks = JSON.parse(o.userData.racks);
    if (!o.isMesh) return;
    const m = o.material as THREE.MeshStandardMaterial, name = m.name || '';
    o.castShadow = o.receiveShadow = true;
    if (/Floor/.test(o.name + (o.parent?.name ?? '')) || /Deckplate/.test(name)) { drop.push(o); return; }
    if (/^Flesh|MegalodonGuts/.test(name)) { o.material = gut; if (/Heart/.test(name)) heart = o; if (/Sinew/.test(name)) o.castShadow = false; return; }
    if (/^Bone/.test(name)) { o.material = bone; return; }
    if (/^CircuitGuts/.test(name)) { o.material = flesh('wall', m.map); o.castShadow = false; return; }
    if (/^BackstageTruss/.test(name)) { o.material = trussMat; return; }
    if (seen.has(m)) return;
    seen.add(m);
    m.metalness = 0.1; m.roughness = 0.5; m.envMapIntensity = 0.8;
    m.roughnessMap = m.metalnessMap = null;
    if (m.map) m.map.anisotropy = 8;
    if (/Whiteboard/.test(name)) {
      m.roughness = 0.28;
      m.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, board);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform sampler2D uBoardText;\nuniform float uBoardOn;\nuniform vec3 uInk;\nuniform float uInkGlow;\nuniform float uBoardTime;\nfloat inkMask = 0.0;')
          .replace('#include <map_fragment>', `#include <map_fragment>
#ifdef USE_MAP
diffuseColor.rgb *= 0.8;
if(uBoardOn > 0.5){
  // Marker: the words a little shaky, as if written by hand.
  vec2 tu = vec2(vMapUv.x, 1.0 - vMapUv.y);
  tu += vec2(sin(tu.y * 90.0) * 0.0015, sin(tu.x * 70.0 + 1.3) * 0.002);
  inkMask = texture2D(uBoardText, tu).a;
  vec3 wiped = mix(vec3(0.68, 0.69, 0.7), diffuseColor.rgb, 0.12);
  diffuseColor.rgb = mix(wiped, uInk * 0.6, inkMask);
}
#endif`)
          .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uInk * inkMask * uInkGlow;');
      };
      m.customProgramCacheKey = () => 'leviathan-board';
      return;
    }
    if (/Display_On/.test(name)) {
      // Its test card is 128 pixels across: drawn up with hard edges.
      const src = m.map!.image as CanvasImageSource & { width: number; height: number }, c = document.createElement('canvas');
      c.width = c.height = 1024;
      const g = c.getContext('2d')!;
      g.imageSmoothingEnabled = false; g.drawImage(src, 0, 0, 1024, 1024);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace; t.flipY = m.map!.flipY; t.wrapS = m.map!.wrapS; t.wrapT = m.map!.wrapT; t.anisotropy = 8;
      m.map = m.emissiveMap = t;
      m.color.setRGB(0.05, 0.05, 0.05); m.emissive = new THREE.Color(0, 0, 0); m.roughness = 0.1;
      blink.push(m);
      return;
    }
    const shiny = /Display_Off/.test(name), metal = /^Metal|Truss|Bulkhead|DeskLamp|ServerEquipment|Fishing|PVCDetails/.test(name);
    if (shiny) { m.color.setRGB(0.01, 0.01, 0.012); m.roughness = 0.08; return; }
    if (/^Metal/.test(name)) m.color.setRGB(0.35, 0.36, 0.37);
    m.metalness = metal ? 0.45 : 0.05;
    remaster(m, L, { layer: 'rusty_metal_02', tile: 1.3, grain: metal ? 0.55 : 0.4, relief: 0.3, gloss: 0.5, rough: -0.2 }, 'lev-stained', stains);
  });
  for (const o of drop) o.parent?.remove(o);

  // --- Racks. ---------------------------------------------------------------------------
  {
    const M: number[] = [], U: number[] = [], C: number[] = [], base = new THREE.Matrix4(), loc = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const cable: THREE.BufferGeometry[] = [];
    const sc = new THREE.Vector3(), rot = new THREE.Quaternion(), org = new THREE.Vector3();
    racks.forEach((r, i) => {
      // A cabinet's own frame, in metres: x across, y up, z out of its front.
      new THREE.Matrix4().fromArray(r.m).decompose(org, rot, sc);
      base.compose(org, rot, s.set(1, 1, 1));
      const W = sc.x - 0.015, H = sc.y - 0.01, D = sc.z - 0.02, h = (k: number) => hash(i * 17.3 + k * 2.71);
      const put = (x: number, y: number, z: number, w: number, hh: number, d: number, kind: number, g: number, e = 0) => {
        loc.compose(p.set(x, y, z), q.identity(), s.set(w, hh, d)).premultiply(base);
        M.push(...loc.elements); U.push(kind, h(U.length), r.b ? 1 : 0.25, e); C.push(g, g * 1.03, g * 1.06);
      };
      const F = D / 2;
      if (H < 1.6) { put(0, H / 2, 0, W, H, D, 3, 0.02); return; }
      // Posts, top, foot, sides, back.
      for (const sx of [-1, 1]) for (const z of [F - 0.03, -F + 0.03]) put(sx * (W / 2 - 0.03), H / 2, z, 0.06, H, 0.06, -1, 0.035);
      put(0, H - 0.03, 0, W, 0.06, D, -2, 0.03); put(0, 0.05, 0, W, 0.1, D, -2, 0.03);
      for (const sx of [-1, 1]) put(sx * (W / 2 - 0.018), H / 2, 0, 0.012, H - 0.1, D - 0.1, -2, 0.045);
      put(0, H / 2, -F + 0.02, W - 0.1, H - 0.1, 0.012, -2, 0.02);
      // Units from the foot up, some pulled out a little, some missing.
      let y = 0.12, k = 0;
      while (y < H - 0.16) {
        k++;
        const c = h(k * 3.1), kind = c < 0.34 ? 0 : c < 0.55 ? 1 : c < 0.68 ? 2 : c < 0.84 ? 3 : 4;
        const u = Math.min(H - 0.08 - y, [0.25, 0.125, 0.25, 0.19, 0.125][kind] * (kind === 0 && h(k * 5.9) > 0.5 ? 1.5 : 1));
        if (u < 0.07) break;
        if (h(k * 7.7) > 0.07) { const out = h(k * 9.1) > 0.93 ? 0.16 : 0; put(0, y + u / 2, out - 0.05 + 0.005 * h(k), W - 0.13, u - 0.008, D - 0.14, kind, 0.03); 
          if (kind === 0) for (const sx of [-1, 1]) { put(sx * (W / 2 - 0.095), y + u / 2, F - 0.085 + out, 0.014, u * 0.6, 0.012, -2, 0.2); }
        }
        // Patch leads, off the switches.
        if (kind === 1 && h(k * 4.3) > 0.25) for (let j = 0; j < 4; j++) {
          const a = (h(k + j * 1.9) - 0.5) * W * 0.7, b = h(k + j * 3.7) > 0.5 ? W / 2 - 0.05 : -W / 2 + 0.05, drop1 = 0.1 + h(k + j * 2.3) * 0.5, y0 = y + u * 0.5;
          const y1 = Math.max(0.1, y0 - drop1);
          const pts = [[a, y0, F - 0.11], [a, y0 - 0.05, F + 0.005], [a + (b - a) * 0.25, y0 + (y1 - y0) * 0.75, F + 0.03], [a + (b - a) * 0.6, y1, F + 0.035], [b - Math.sign(b) * 0.03, y0 + (y1 - y0) * 0.85, F + 0.02], [b, y0 + (y1 - y0) * 0.4, F + 0.005], [b, y0 - 0.02, F - 0.03]].map((v) => new THREE.Vector3(...(v as [number, number, number])).applyMatrix4(base));
          const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 36, 0.0075, 6), col = [[0.25, 0.02, 0.02], [0.02, 0.05, 0.22], [0.28, 0.2, 0.02], [0.05, 0.05, 0.05]][Math.floor(h(k + j * 6.1) * 4)], n = g.getAttribute('position').count, arr = new Float32Array(n * 3);
          for (let v = 0; v < n; v++) arr.set(col, v * 3);
          g.setAttribute('color', new THREE.BufferAttribute(arr, 3)); g.deleteAttribute('uv');
          cable.push(g);
        }
        y += u;
      }
    });
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.35, roughness: 0.45, envMapIntensity: 0.9 });
    remaster(mat, L, { layer: 'rusty_metal_02', tile: 0.9, grain: 0, relief: 0.3, gloss: 0 }, 'lev-rack', (sh) => {
      Object.assign(sh.uniforms, ledU, { uTime: time, tNoise: { value: noise } });
      sh.vertexShader = rackVertex(sh.vertexShader
        .replace('vSurfP = (modelMatrix * vec4(transformed, 1.0)).xyz;', 'vSurfP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;')
        .replace('vSurfN = mat3(modelMatrix) * objectNormal;', 'vSurfN = normalize(mat3(instanceMatrix) * (objectNormal / (vSize * vSize)));'));
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', rackPars)
        .replace('#include <roughnessmap_fragment>', `${rackColor}\n#include <roughnessmap_fragment>\nroughnessFactor = rackGloss;`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += rackEmit * uLedK;');
    });
    geo.setAttribute('aUnit', new THREE.InstancedBufferAttribute(new Float32Array(U), 4));
    const mesh = new THREE.InstancedMesh(geo, mat, M.length / 16);
    (mesh.instanceMatrix.array as Float32Array).set(M);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(C), 3);
    mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
    scene.add(mesh);
    // The leads in one piece.
    if (cable.length) {
      const P: number[] = [], Nn: number[] = [], Cc: number[] = [], I: number[] = [];
      for (const g of cable) { const o = P.length / 3; P.push(...(g.getAttribute('position').array as any)); Nn.push(...(g.getAttribute('normal').array as any)); Cc.push(...(g.getAttribute('color').array as any)); for (const k of g.index!.array as any) I.push(k + o); g.dispose(); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3)); g.setIndex(I);
      const o = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, envMapIntensity: 0.8 }));
      o.receiveShadow = true;
      scene.add(o);
    }
  }

  // --- The deck, and what stands on it. ----------------------------------------------------
  const mirror = new Mirror(FLOOR);
  mirror.target.texture.generateMipmaps = true;
  mirror.target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const floorU = { tRefl: { value: blank as THREE.Texture }, uTexMat: { value: mirror.textureMatrix }, tNoise: { value: noise }, uBlood: { value: 0.6 }, uTime: time };
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.35, envMapIntensity: 0.6 });
  remaster(floorMat, L, { layer: 'metal_plate', tile: 1.5, grain: 0, relief: 1, gloss: 0.8, rough: -0.1 }, 'lev-floor', (sh) => {
    Object.assign(sh.uniforms, floorU);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uTexMat;\nvarying vec4 vRefl;').replace('#include <fog_vertex>', '#include <fog_vertex>\nvRefl = uTexMat * vec4(vSurfP, 1.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tRefl; uniform sampler2D tNoise; uniform float uBlood; uniform float uTime;\nvarying vec4 vRefl;\nfloat film; float pool;')
      .replace('#include <roughnessmap_fragment>', `${bloodFloor}\n#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor, 0.22, film), 0.05, pool);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - max(film * 0.7, pool);')
      .replace('#include <normal_fragment_maps>', 'surfNW *= (1.0 - 0.45 * film) * (1.0 - 0.97 * pool);\n#include <normal_fragment_maps>')
      .replace('#include <opaque_fragment>', `
        {
          vec2 rip = (texture2D(tNoise, vSurfP.xz * 0.9 + uTime * 0.012).rg - 0.5) * 0.010 * pool + surfNW.xz * 0.05 * (1.0 - pool);
          vec4 q = vRefl; q.xy += rip * q.w;
          float g = 1.0 - clamp(normalize(cameraPosition - vSurfP).y, 0.0, 1.0), fr = 0.04 + 0.85 * pow(g, 3.0);
          vec3 m = textureLod(tRefl, q.xy / q.w, mix(3.8, 0.2, pool)).rgb;
          outgoingLight = outgoingLight * (1.0 - 0.5 * pool) + min(m, vec3(20.0)) * mix(0.12 + 0.35 * film, 1.0, pool) * max(fr, 0.10 * pool) * mix(vec3(1.0), vec3(1.0, 0.72, 0.70), pool);
        }
        #include <opaque_fragment>`);
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(19.4, 19.4).rotateX(-Math.PI / 2), floorMat);
  floor.position.y = FLOOR;
  floor.receiveShadow = true;
  scene.add(floor);

  // Steel against the walls: posts, rails, pipes and a tray of cable.
  const steel = new THREE.MeshStandardMaterial({ color: 0x3a3d3e, roughness: 0.45, metalness: 0.5, envMapIntensity: 0.9 });
  remaster(steel, L, { layer: 'rusty_metal_02', tile: 1.1, grain: 0.8, relief: 0.3, gloss: 0.5 }, 'lev-prop');
  const frame: THREE.BufferGeometry[] = [];
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number) => { frame.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z)); };
  const rod = (r: number, l: number, x: number, y: number, z: number, ax: 'x' | 'y' | 'z') => { const g = new THREE.CylinderGeometry(r, r, l, 12); if (ax === 'x') g.rotateZ(Math.PI / 2); if (ax === 'z') g.rotateX(Math.PI / 2); frame.push(g.translate(x, y, z)); };
  for (const sd of [-1, 1]) {
    for (let k = -4; k <= 4; k++) {
      const a = k * 2.3;
      for (const o of [-0.07, 0.07]) { bar(0.16, 6.9, 0.02, sd * 9.4, -0.65, a + o); bar(0.02, 6.9, 0.16, a + o, -0.65, sd * 9.4); }
      bar(0.02, 6.9, 0.14, sd * 9.4, -0.65, a); bar(0.14, 6.9, 0.02, a, -0.65, sd * 9.4);
    }
    for (const [y, r] of [[2.05, 0.06], [1.88, 0.035], [-0.9, 0.03]]) { rod(r, 18.8, sd * 9.28, y, 0, 'z'); rod(r, 18.8, 0, y, sd * 9.28, 'x'); }
    bar(0.3, 0.02, 18.6, sd * 9.15, 1.72, 0); bar(18.6, 0.02, 0.3, 0, 1.72, sd * 9.15);
  }
  for (const [x, y, z] of BEACONS) {
    frame.push(new THREE.CylinderGeometry(0.17, 0.19, 0.09, 20).translate(x, y - 0.09, z));
    for (let k = 0; k < 4; k++) frame.push(new THREE.TorusGeometry(0.19, 0.008, 6, 20, Math.PI).rotateY(k * 0.785).translate(x, y - 0.05, z));
  }
  {
    const o = new THREE.Mesh(mergeGeometries(frame)!, steel);
    o.castShadow = o.receiveShadow = true;
    scene.add(o);
  }

  // --- Light. ------------------------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xffffff, 0x301010, 0.2);
  scene.add(hemi);
  // The desk lamp, the one warm light in the place.
  const DESK = new THREE.Vector3(-2.9, -2.02, 5.5);
  const desk = new THREE.SpotLight(0xffc98a, 22, 9, 1.15, 0.6, 1.7);
  desk.position.copy(DESK); desk.target.position.set(-2.95, FLOOR, 5.0);
  scene.add(desk, desk.target);
  const deskFill = new THREE.PointLight(0xffc98a, 0.8, 7, 1.5);
  deskFill.position.set(-2.6, -1.5, 3.9);
  scene.add(deskFill);

  // Work lights, slung from the spine on chains: cold tubes, one of them failing.
  const TUBES: [number, number, number, number][] = [[6.6, 4.6, -1.2, 0.15], [-6.4, 4.5, 2.2, -0.25], [-0.6, 4.7, -6.6, 1.5]];
  const tubes = TUBES.map(([x, y, z, rot], i) => {
    const g = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: 0 });
    for (const o of [-0.09, 0.09]) { const t = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.1, 10).rotateX(Math.PI / 2), mat); t.position.set(o, -0.05, 0); g.add(t); }
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 2.3), steel); tray.castShadow = true; g.add(tray);
    for (const o of [-0.9, 0.9]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 5, 6), steel); c.position.set(0, 2.5, o); g.add(c); }
    g.position.set(x, y, z); g.rotation.set(i === 2 ? 0.16 : 0, rot, 0);
    scene.add(g);
    // Down on the racks, and up off everything into the ribs.
    const d = new THREE.SpotLight(0xffffff, 0, 16, 1.2, 0.8, 1.5), up = new THREE.PointLight(0xffffff, 0, 12, 1.5);
    d.position.set(x, y - 0.15, z); d.target.position.set(x, FLOOR, z); up.position.set(x, y + 0.9, z);
    if (i === 0) { d.castShadow = true; d.shadow.mapSize.set(1024, 1024); d.shadow.camera.near = 0.3; d.shadow.camera.far = 14; d.shadow.bias = -0.002; d.shadow.normalBias = 0.03; }
    scene.add(d, d.target, up);
    return { d, up, mat };
  });
  // What the racks' own lights throw into the aisles.
  const spill = [[6.4, -1.8, 2.5], [6.3, -1.8, -4], [1.2, -1.8, -3.2], [-6, -1.5, -7.2], [5, -1.5, 7.1], [-7.2, -1.5, 7.6]].map((p) => { const l = new THREE.PointLight(0xffffff, 0, 5.5, 1.6); l.position.set(p[0], p[1], p[2]); scene.add(l); return l; });

  // Beacons: a bracket, a cage, the lamp turning in it.
  const domeMat = new THREE.MeshBasicMaterial({ color: 0 });
  const beacons = BEACONS.map(([x, y, z], i) => {
    const at = new THREE.Vector3(x, y, z), d = new THREE.Mesh(new THREE.SphereGeometry(0.13, 20, 14, 0, 6.3, 0, Math.PI * 0.6), domeMat.clone());
    d.scale.y = 1.5; d.position.copy(at); scene.add(d);
    return { at, mat: d.material as THREE.MeshBasicMaterial, dir: new THREE.Vector3(1, 0, 0), phase: i * 0.785, k: 0 };
  });
  const keys = KEYS.map((i) => {
    const l = new THREE.SpotLight(0xffffff, 0, 26, 0.62, 0.75, 1.15);
    l.position.copy(beacons[i].at); l.position.y += 0.02;
    l.castShadow = true;
    l.shadow.mapSize.set(1024, 1024);
    l.shadow.camera.near = 0.35; l.shadow.camera.far = 26;
    l.shadow.bias = -0.002; l.shadow.normalBias = 0.03; l.shadow.radius = 3;
    scene.add(l, l.target);
    return { l, b: beacons[i] };
  });
  // Round the walk, what the beacons leave on the walls as they pass.
  const washes = [0, 7, 14, 21, 28, 35].map((i) => {
    const l = new THREE.PointLight(0xffffff, 0, 11, 1.6);
    l.position.set(PATH[i][0], PATH[i][1] + 2.4, PATH[i][2]);
    scene.add(l);
    return { l, phase: i * 0.9 };
  });
  const HEART = new THREE.Vector3(0.5, 5.1, 5.0);
  const glowLight = new THREE.PointLight(0xffffff, 0, 26, 1.3);
  glowLight.position.copy(HEART).y -= 1.9;
  const glow2 = new THREE.PointLight(0xffffff, 0, 24, 1.3);
  glow2.position.set(-3, 6, -4.5);
  scene.add(glowLight, glow2);

  // --- Spores. -------------------------------------------------------------------------------
  const NS = 1600, sp = new Float32Array(NS * 3), ss = new Float32Array(NS);
  for (let i = 0; i < NS; i++) { sp.set([(hash(i * 1.1) - 0.5) * 19, hash(i * 2.3) * 13, (hash(i * 3.7) - 0.5) * 19], i * 3); ss[i] = hash(i * 5.9); }
  const sporeGeo = new THREE.BufferGeometry();
  sporeGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  sporeGeo.setAttribute('aSeed', new THREE.BufferAttribute(ss, 1));
  const sporeU = { uTime: time, uPx: { value: 500 }, uColor: { value: new THREE.Color() } };
  const spores = new THREE.Points(sporeGeo, new THREE.ShaderMaterial({ uniforms: sporeU, vertexShader: sporeVertex, fragmentShader: sporeFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  spores.frustumCulled = false;
  scene.add(spores);

  // --- Air, camera, finish. --------------------------------------------------------------------
  const hazeU = {
    uBeacon: { value: beacons.map((b) => b.at) }, uBeaconD: { value: beacons.map((b) => b.dir) }, uBeaconK: { value: beacons.map(() => 0) }, uAlarm: { value: new THREE.Color() },
    uHazeC: { value: new THREE.Color() }, uHeartP: { value: HEART }, uHeartC: { value: new THREE.Color() }, uDeskP: { value: DESK }, uDeskC: { value: new THREE.Color(1, 0.55, 0.22).multiplyScalar(0.5) }, uDens: { value: 0.03 }, uTime: time, tNoise: { value: noise },
  };
  const haze = new Haze(air, hazeU, 26, 1.3);
  haze.reach = 30;
  scene.background = new THREE.Color(0, 0, 0);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 80);
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.5, 1.0);
  const cinema = new Cinema(scene, camera);
  cinema.occlusion(0.7, 1.35);
  cinema.collectGlows();
  const lights: CinemaLight[] = [0, 1, 2, 3].map(() => ({ pos: new THREE.Vector3(), color: new THREE.Color(), k: 0 }));
  const cine = { ao: 1, focus: 5, aperture: 0, lens: 0, shafts: 0, lights, clear: new THREE.Color(0, 0, 0) };
  const cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cube = new THREE.CubeCamera(0.3, 40, cubeRT);
  cube.position.set(6.4, -0.6, 1);
  scene.add(cube);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT: THREE.WebGLRenderTarget | null = null, envKey = '', envSeen = '', envWait = 0;

  const walker = new Walker(PATH);
  const cA = new THREE.Color(), cF = new THREE.Color(), cS = new THREE.Color(), cH = new THREE.Color(), cW = new THREE.Color();
  const target = new THREE.Vector3(), v = new THREE.Vector3();
  const heartScale = (heart as THREE.Object3D | null)?.scale.clone() ?? new THREE.Vector3(1, 1, 1);

  const runtime: SceneRuntime = {
    update(u) {
      const t = u.iTime.value as number;
      const beat = Math.min(2, beatPulse(u));
      time.value = t;
      linColour(u.alarm_color.value, cA);
      linColour(u.flesh_color.value, cF);
      linColour(u.servers_color.value, cS);
      linColour(u.haze_color.value, cH);

      // Beacons, chasing each other round.
      const av = shown(u, 'alarm') ? react(u, 'alarm') : 0;
      const kick = av * (1 + beat * 1.0);
      beacons.forEach((b, i) => {
        const a = t * 2.1 + b.phase;
        b.dir.set(Math.cos(a), -0.30, Math.sin(a)).normalize();
        b.k = kick * (0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(t * 1.4 - i * 0.785), 2));
        hazeU.uBeaconK.value[i] = b.k;
        // Full in the eye as the beam comes past.
        const face = Math.abs(v.copy(camera.position).sub(b.at).normalize().dot(b.dir));
        b.mat.color.copy(cA).multiplyScalar(0.15 + b.k * (2.2 + 16 * Math.pow(face, 10)));
      });
      hazeU.uAlarm.value.copy(cA);
      for (const { l, b } of keys) {
        l.color.copy(cA); l.intensity = b.k * 100;
        // Of its two beams, the one that is in the room.
        const inward = b.dir.x * -b.at.x + b.dir.z * -b.at.z > 0 ? 1 : -1;
        l.target.position.copy(l.position).add(v.set(b.dir.x * inward, -0.36, b.dir.z * inward));
      }
      for (const w of washes) {
        const sweep = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 1.4 - w.phase), 3);
        w.l.color.copy(cA); w.l.intensity = kick * 2.4 * sweep;
      }

      // Flesh: two quick thumps and a rest, plus whatever the band gives.
      const fv = react(u, 'flesh');
      const ph = (t * 0.9) % 1;
      const thump = Math.exp(-ph * 9) + 0.7 * Math.exp(-Math.abs(ph - 0.22) * 14);
      const glow = fv * (0.25 + 0.75 * Math.min(1, thump)) + beat * 0.3 * fv;
      pulse.value.copy(cF).multiplyScalar(glow * 0.95);
      glowLight.color.copy(cF); glowLight.intensity = glow * 11;
      glow2.color.copy(cF); glow2.intensity = glow * 7;
      hazeU.uHeartC.value.copy(cF).multiplyScalar(glow * 1.6);
      if (heart) { const s = 1 + Math.min(0.16, (0.05 * thump + 0.05 * beat) * (0.5 + fv)); (heart as THREE.Object3D).scale.set(heartScale.x * s, heartScale.y * (1 + (s - 1) * 0.5), heartScale.z * s); }

      // The boards: the Text feature's words, when there are any.
      const textOn = ((u.iTextOn?.value as number) ?? 0) > 0.5;
      board.uBoardOn.value = textOn ? 1 : 0;
      board.uBoardText.value = textOn ? (u.iText.value as THREE.Texture) : blank;
      linColour(u.board_color.value, board.uInk.value);
      board.uInkGlow.value = react(u, 'board') * 1.4 * (0.85 + 0.15 * Math.sin(t * 31) * Math.sin(t * 17));
      const sv = react(u, 'servers');
      const flick = 0.85 + 0.15 * Math.sin(t * 13) * Math.sin(t * 7.3);
      ledU.uLed.value.copy(cS);
      ledU.uLedK.value = sv * 1.6 * flick;
      for (const m of blink) m.emissive.copy(cS).lerp(v3White, 0.5).multiplyScalar(sv * 1.8 * flick);

      for (const l of spill) { l.color.copy(cS); l.intensity = sv * 2.2 * flick; }
      // The tubes: cold, and one of them on its way out.
      const wv = shown(u, 'work') ? react(u, 'work') : 0;
      linColour(u.work_color.value, cW);
      tubes.forEach(({ d, up, mat }, i) => {
        const n = hash(Math.floor(t * 11) + i * 7), bad = i === 1 ? (hash(Math.floor(t * 0.9)) > 0.45 ? 1 : n > 0.5 ? 0.9 : 0.06) : 1, k = wv * bad * (1 + beat * 0.25);
        mat.color.copy(cW).multiplyScalar(0.02 + k * 9);
        d.color.copy(cW); d.intensity = k * 95; up.color.copy(cW); up.intensity = k * 42;
      });

      spores.visible = shown(u, 'spores');
      sporeU.uColor.value.copy(cF).lerp(cA, 0.4).multiplyScalar(react(u, 'spores') * (0.5 + beat) * 1.1);

      hemi.color.copy(cA).lerp(cF, 0.5).lerp(v3White, 0.35);
      hemi.intensity = 0.06 + 0.10 * kick + 0.1 * glow;
      (scene as any).environmentIntensity = 0.35 + 0.5 * Math.min(1.5, kick);
      hazeU.uDens.value = shown(u, 'haze') ? 0.006 + react(u, 'haze') * 0.085 : 0;
      hazeU.uHazeC.value.copy(cH).multiplyScalar(1.1);
      (scene.background as THREE.Color).copy(cH).multiplyScalar(0.5);
      cine.clear.copy(scene.background as THREE.Color);
      floorU.uBlood.value = shown(u, 'blood') ? react(u, 'blood') : 0;
      bloom.strength = 0.1 + react(u, 'bloom') * 0.42 + beat * 0.16;
      cine.ao = shown(u, 'ao') ? react(u, 'ao') : 0;
      cine.lens = shown(u, 'lens') ? react(u, 'lens') * 0.5 : 0;
      cine.shafts = 0;
      KEYS.concat(5).forEach((i, k) => { lights[k].pos.copy(beacons[i].at); lights[k].color.copy(cA); lights[k].k = Math.min(1.2, beacons[i].k) * 0.35; });

      const route = option(u, 'route', ROUTES.length);
      const orbit = u.iCamOrbit.value as number;
      const dist = Math.min(3, Math.max(0.35, u.iCamDist.value as number));
      const hgt = u.iCamHeight.value as number;
      camera.fov = Math.min(110, Math.max(30, u.iCamFov.value as number));
      if (route === 0) {
        walker.place(camera, t * 0.55 + orbit * 2, t);
        camera.position.y += Math.sin(t * 5) * 0.02 + hgt * 0.4;
      } else if (route === 1) {
        // Lying between the racks, looking up as the ribs turn overhead.
        const a = orbit + t * 0.06;
        camera.position.set(0.3, FLOOR + Math.max(0.35, 0.6 + hgt), 5.6);
        target.set(0.3 + Math.sin(a) * 3, FLOOR + 7, 5.6 + Math.cos(a) * 3);
        camera.up.set(Math.sin(a), 0.2, Math.cos(a)).normalize();
        camera.lookAt(target);
        camera.up.set(0, 1, 0);
      } else {
        const a = orbit + t * 0.05;
        const r = Math.min(8.6, 5.5 * dist);
        camera.position.set(Math.sin(a) * r, Math.min(4.1, Math.max(2.35, 2.9 + hgt * 1.4)), Math.cos(a) * r);
        target.set(-Math.sin(a) * 4, FLOOR + 0.5, -Math.cos(a) * 4);
        camera.lookAt(target);
      }
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    },
    render(r, rt) {
      // The room's own light, to reflect: taken again when a colour has settled.
      const key = [cA, cF, cS, cH, cW].map((c) => c.getHexString()).join();
      if (key !== envSeen) { envSeen = key; envWait = envRT ? 12 : 0; }
      if (key !== envKey && envWait-- <= 0) {
        envKey = key;
        floorU.tRefl.value = blank;
        scene.environment = null;
        const was = washes.map((w) => w.l.intensity), auto = r.shadowMap.autoUpdate, s = spores.visible;
        for (const w of washes) { w.l.color.copy(cA); w.l.intensity = 4; }
        spores.visible = false;
        // Shadows once, not for each of its six sides.
        r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = true;
        cube.update(r, scene);
        r.shadowMap.autoUpdate = auto; spores.visible = s;
        washes.forEach((w, i) => { w.l.intensity = was[i]; });
        envRT?.dispose();
        envRT = pmrem.fromCubemap(cubeRT.texture);
        scene.environment = envRT.texture;
      }
      floorU.tRefl.value = blank;
      const s = spores.visible;
      mirror.update(r, scene, camera, [floor, spores], cine.clear);
      spores.visible = s;
      floorU.tRefl.value = mirror.target.texture;
      cinema.render(r, rt, cine);
      haze.render(r, camera, cinema.depth, rt);
      bloom.render(r, null as any, rt, 0, false);
    },
    resize(w, h) {
      const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      sporeU.uPx.value = H;
      bloom.setSize(W, H); cinema.setSize(W, H); mirror.setSize(W, H); haze.setSize(W, H);
    },
  };
  (runtime as any).scene = scene;
  (runtime as any).camera = camera;
  return runtime;
}
const v3White = new THREE.Color(1, 1, 1);

/* Tone map, then the crunch: big pixels, an ordered dither down to a few
 * levels a channel, and a vignette. */
const imageShader = `${imageHead}
${hdImageHead}
uniform float crunch_react;
uniform float crunch_visible;
float bayer2(vec2 a){ a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer(vec2 p){ return bayer2(0.5 * p) * 0.25 + bayer2(p) - 0.5; }
void main(){
  float k = crunch_visible > 0.5 ? clamp(crunch_react, 0.0, 2.0) : 0.0;
  // Pixel rows on screen: full resolution at 0, 240 at 1, 96 at 2.
  float rows = mix(iResolution.y, mix(240.0, 96.0, clamp(k - 1.0, 0.0, 1.0)), clamp(k, 0.0, 1.0));
  vec2 cells = vec2(rows * iResolution.x / iResolution.y, rows);
  vec2 uv = k > 0.01 ? (floor(vUv * cells) + 0.5) / cells : vUv;
  vec3 c = k > 0.01 ? texture2D(iChannel0, uv).rgb : hdScene(vUv, 1.0);
  c = hdTone(pow(c * 1.3, vec3(1.12)));
  if(k > 0.01){
    float levels = mix(48.0, 10.0, clamp(k, 0.0, 1.0));
    c = floor(c * levels + 0.5 + bayer(vUv * cells) * clamp(k, 0.0, 1.0)) / levels;
  }
  gl_FragColor = vec4(hdFinish(c, 0.55, 0.03), 1.0);
}
`;

export const leviathan: ShaderDef = {
  id: 'leviathan',
  name: 'Leviathan',
  description:
    'A scene shader: a control room built inside a dead megalodon, alarm lamps chasing round the racks and the carcass glowing like a heartbeat. ' +
    'Model: "animal company - Megalodon Dead End Control Room" by Romeo rios vr (sketchfab.com/rrios2027), CC-BY-4.0.',
  bufferShader: sceneBuffer('Leviathan', 'scene-leviathan.ts'),
  imageShader,
  scene: { url: 'scenes/leviathan-hd.glb', setup: setupLeviathan },
  palettes: [
    { name: 'Dead end', colors: { alarm: '#ff2a1a', flesh: '#ff5a3c', servers: '#5dff9a', board: '#ff2a1a', haze: '#120608', work: '#bcd8ff' } },
    { name: 'Abyss', colors: { alarm: '#1f6bff', flesh: '#19d3c5', servers: '#bfe4ff', board: '#19d3c5', haze: '#030a14', work: '#d8f4ff' } },
    { name: 'Bile', colors: { alarm: '#b6ff1a', flesh: '#e8ff5a', servers: '#ff3d8a', board: '#b6ff1a', haze: '#0a1004', work: '#eaffc4' } },
    { name: 'Autopsy', colors: { alarm: '#f2f6ff', flesh: '#ff9a9a', servers: '#ffb238', board: '#c0101a', haze: '#0c0c10', work: '#ffffff' } },
    { name: 'Ultraviolet', colors: { alarm: '#8a2bff', flesh: '#ff2bd6', servers: '#22e6ff', board: '#ff2bd6', haze: '#0a0414', work: '#b8a8ff' } },
  ],
  elements: [
    { id: 'route', name: 'Route', description: 'Walk the loop between the racks, lie on the deck looking up into the ribs, or watch from above.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 1 / ROUTES.length, canHide: false, defaultVisible: true, options: ROUTES },
    { id: 'alarm', name: 'Alarm', description: 'Rotating beacons chasing each other round the walls, sweeping shadows across the room. On the kick, they slam.', defaultBand: 'low', defaultAmount: 0.8, defaultLevel: 0.7, canHide: true, defaultVisible: true, defaultColor: '#ff2a1a' },
    { id: 'flesh', name: 'Flesh', description: 'The ribs and guts glowing from inside, on a heartbeat of their own plus whatever you feed them.', defaultBand: 'low', defaultAmount: 0.6, defaultLevel: 0.5, canHide: false, defaultVisible: true, defaultColor: '#ff5a3c' },
    { id: 'servers', name: 'Servers', description: 'The rack lights and the one screen still on.', defaultBand: 'high', defaultAmount: 0.8, defaultLevel: 0.6, canHide: false, defaultVisible: true, defaultColor: '#5dff9a' },
    { id: 'board', name: 'Whiteboard', description: 'The two whiteboards. Type words into the Text feature and they are wiped and written up in marker (hide the full-screen text if you only want them here). Ink colour, and how much it glows.', defaultBand: 'mid', defaultAmount: 0.5, defaultLevel: 0.5, canHide: false, defaultVisible: true, defaultColor: '#ff2a1a' },
    { id: 'spores', name: 'Spores', description: 'Motes drifting up through the carcass.', defaultBand: 'mid', defaultAmount: 0.5, defaultLevel: 0.5, canHide: true, defaultVisible: true },
    { id: 'crunch', name: 'Crunch', description: 'Chunky pixels and dither, for a PS1 look. 0 is clean; past 1 it gets brutal.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0, canHide: true, defaultVisible: true },
    { id: 'haze', name: 'Haze', description: 'Fog colour and density. Hide for clear air.', defaultBand: 'none', defaultAmount: 0.3, defaultLevel: 0.4, canHide: true, defaultVisible: true, defaultColor: '#120608' },
    { id: 'work', name: 'Work lights', description: 'Cold tubes slung from the spine, one of them failing. Colour and brightness; hide them and only the alarm is left.', defaultBand: 'mid', defaultAmount: 0.3, defaultLevel: 0.5, canHide: true, defaultVisible: true, defaultColor: '#bcd8ff' },
    { id: 'blood', name: 'Blood', description: 'How much of it stands on the deck, with the room upside down in it. Hide for a dry deck.', defaultBand: 'none', defaultAmount: 0, defaultLevel: 0.6, canHide: true, defaultVisible: true },
    { id: 'bloom', name: 'Bloom', description: 'How far the light spills.', defaultBand: 'low', defaultAmount: 0.5, defaultLevel: 0.6, canHide: false, defaultVisible: true },
    lensElement,
    aoElement,
  ],
};
