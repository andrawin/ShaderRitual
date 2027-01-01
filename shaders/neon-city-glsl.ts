/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/* GLSL for Neon City (scene-neon-city.ts). */

/** The baked light in the air: sky, neon A, neon B, lamps. */
export const lightPars = /* glsl */ `
uniform highp sampler3D tLight;
uniform vec3 uNeonA;
uniform vec3 uNeonB;
uniform vec3 uLamp;
uniform vec3 uSkyLight;
uniform vec3 uCeil;      // layer 0's height, the span, the power
vec4 lightAt(vec3 p){
  vec3 q = vec3((p.x + 52.0) / 104.0, (pow(clamp((p.y - uCeil.x) / uCeil.y, 0.0, 1.0), 1.0 / uCeil.z) * 39.0 + 0.5) / 40.0, (p.z + 52.0) / 104.0);
  vec4 l = texture(tLight, q.xzy);
  float inside = step(max(abs(p.x), abs(p.z)), 52.0);
  l = mix(vec4(1.0, 0.0, 0.0, 0.0), l * l, inside);
  return l;
}
vec3 neonAt(vec3 p){ vec4 l = lightAt(p); return l.g * uNeonA + l.b * uNeonB + l.a * uLamp; }
vec3 airLight(vec3 p){ vec4 l = lightAt(p); return l.r * uSkyLight + l.g * uNeonA + l.b * uNeonB + l.a * uLamp; }`;

export const cityPars = /* glsl */ `
precision highp sampler3D;
varying vec3 vWP;
flat varying vec3 vON;
varying vec2 vWall;
flat varying vec2 vSize;
flat varying vec2 vSeed;
varying vec4 vRefl;
uniform vec3 uSignA;
uniform vec3 uSignB;
uniform float uTime;
uniform float uWinK;
uniform float uWinDens;
uniform float uGround;
uniform float uClipY;
uniform float uWet;
uniform float uRain;
uniform float uBeat;
uniform sampler2D tNoise;
uniform sampler2D tStreets;
uniform highp sampler2DArray tLayC;
uniform highp sampler2DArray tLayN;
uniform vec3 uLayMean[5];
uniform sampler2D tRefl;
uniform vec4 uRoad;      // half the road, the pavement, mirror on
${lightPars}
float h1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float h3(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }

vec3 cEmit;      // light the surface gives off
float cRough, cMetal, cMirror, cGlass;
vec3 cAlb;
vec3 cN;

/** A Poly Haven surface at a point of a wall or the ground: grain round 1, and its normal and gloss. */
vec3 grainOf(int l, vec2 uv, out vec3 rel){
  rel = texture(tLayN, vec3(uv, float(l))).rgb;
  rel.xy = rel.xy * 2.0 - 1.0;
  return clamp(pow(texture(tLayC, vec3(uv, float(l))).rgb, vec3(2.2)) / uLayMean[l], 0.0, 3.0);
}

vec3 roomLight(float h){
  return h < 0.50 ? vec3(1.0, 0.62, 0.30) : h < 0.72 ? vec3(1.0, 0.80, 0.56) : h < 0.93 ? vec3(0.62, 0.80, 1.0) : h < 0.965 ? uSignA * 0.8 : uSignB * 0.8;
}

/** What is behind a pane: a ray into a room of its own, lit or not. */
vec3 room(vec2 f, vec2 cs, vec3 dir, float h, float hc){
  // dir: along the wall, up, into the wall. The room is a cell wide and high, and as deep as it is wide.
  float deep = cs.x * 1.3;
  vec3 o = vec3(f * cs, 0.0);
  vec3 inv = 1.0 / (abs(dir) + 1e-4);
  float tx = (dir.x > 0.0 ? cs.x - o.x : o.x) * inv.x;
  float ty = (dir.y > 0.0 ? cs.y - o.y : o.y) * inv.y;
  float tz = deep * inv.z;
  float t = min(min(tx, ty), tz);
  vec3 p = (o + dir * t) / vec3(cs, deep);
  vec3 c = roomLight(hc);
  float fall = 0.35 + 0.65 * (1.0 - p.z);
  vec3 col;
  if (t == ty && dir.y > 0.0) {
    // The ceiling, its light fitting.
    float strip = smoothstep(0.16, 0.10, abs(p.x - 0.5)) * smoothstep(0.42, 0.36, abs(p.z - 0.5));
    col = c * (0.35 + strip * 3.0);
  } else if (t == ty) col = c * vec3(0.16, 0.12, 0.10);
  else {
    float wallH = t == tz ? p.x : p.z;
    col = c * (0.32 + 0.38 * smoothstep(0.1, 1.0, p.y));
    // Furniture and people, as shapes against the wall.
    float k = floor(wallH * 9.0 + h * 7.0);
    col *= mix(1.0, 0.16, step(p.y, 0.08 + 0.40 * h3(vec3(k, h * 91.0, 3.0))) * step(0.45, h3(vec3(k, h * 37.0, 5.0))));
  }
  return col * fall;
}

/** A shop: a bright ceiling, a tiled floor, shelves of things along the back, someone at the counter. */
vec3 shopRoom(vec2 o2, vec2 cs, vec3 dir, float h, vec3 tone){
  float deep = 0.42;
  vec3 o = vec3(o2, 0.0), inv = 1.0 / (abs(dir) + 1e-4);
  float tx = (dir.x > 0.0 ? cs.x - o.x : o.x) * inv.x, ty = (dir.y > 0.0 ? cs.y - o.y : o.y) * inv.y, tz = deep * inv.z;
  float t = min(min(tx, ty), tz);
  vec3 p = o + dir * t;
  vec3 lamp = mix(vec3(1.0, 0.9, 0.76), tone / max(max(tone.r, max(tone.g, tone.b)), 0.01), 0.45);
  vec3 c;
  if (t == ty && dir.y > 0.0) c = lamp * (0.5 + 2.6 * step(0.35, fract(p.z * 9.0)) * step(fract(p.z * 9.0), 0.65) * step(0.06, p.x) * step(p.x, cs.x - 0.06));
  else if (t == ty) { vec2 q = floor(p.xz * 26.0); c = lamp * mix(0.10, 0.30, mod(q.x + q.y, 2.0)); }
  else {
    float a = t == tz ? p.x : p.z + 3.0;
    vec2 g = vec2(a * 62.0, p.y * 27.0), q = floor(g), f = fract(g);
    float r = h3(vec3(q, h * 53.0)), r2 = h3(vec3(q.yx, h * 71.0));
    vec3 item = mix(vec3(0.45), 0.5 + 0.5 * cos(6.2831 * (r2 + vec3(0.0, 0.33, 0.67))), 0.45) * 0.62;
    c = lamp * mix(vec3(0.10), max(item, 0.05) * (0.3 + 0.7 * r), step(f.y, 0.35 + 0.45 * r) * step(0.1, f.x) * step(0.2, r));
    c *= step(0.06, f.y) * 0.9 + 0.2;
    c = mix(c, lamp * 0.75, step(0.17, p.y));
  }
  c *= 0.5 + 0.5 * (1.0 - p.z / deep);
  // Whoever is in there, halfway back.
  float tp = 0.16 * inv.z;
  vec3 b = o + dir * tp;
  float px = (h3(vec3(h * 99.0, floor(uTime * 0.08 + h * 9.0), 2.0)) * 0.7 + 0.15) * cs.x;
  vec2 e = vec2(b.x - px, b.y);
  float body = max(step(length((e - vec2(0.0, 0.118)) * vec2(1.0, 0.85)), 0.011), step(abs(e.x), 0.019 * smoothstep(0.112, 0.085, e.y) + 0.002) * step(e.y, 0.108));
  return mix(c, lamp * 0.035, body * step(tp, t) * step(0.0, b.y));
}

uniform sampler2D tSigns;
/** A shop's name over its front. */
float shopSign(float x, float y, float i, float w, float run){
  if (run < 0.0) x = 1.0 - x;
  x = (x - 0.5) * (w / 0.077) / 4.0 + 0.5;
  vec2 uv = vec2(clamp(x, 0.01, 0.99), clamp(y, 0.03, 0.97));
  vec3 s = texture2D(tSigns, vec2(0.5 + mod(i, 2.0) * 0.25, 1.0 - (floor(i / 2.0) + 1.0) * 0.125) + uv * vec2(0.25, 0.125)).rgb;
  return (s.r * 2.2 + s.g * 0.5) * step(abs(x - 0.5), 0.49) + 0.06;
}

/** A wall: panels, panes, rooms behind them, strips of neon, shops at the foot. */
void facade(vec3 N, vec3 V, float dist){
  float seed = vSeed.x, kind = vSeed.y;
  vec2 W = vSize;
  float s1 = h1(seed * 31.0 + 1.0), s2 = h1(seed * 57.0 + 2.0), s3 = h1(seed * 91.0 + 3.0);
  vec2 cell = s1 < 0.3 ? vec2(0.30, 0.28) : s1 < 0.55 ? vec2(0.22, 0.27) : s1 < 0.8 ? vec2(0.55, 0.29) : vec2(0.40, 0.34);
  if (kind > 3.5) cell *= 3.4;      // the far shore is coarser: it is never near
  vec2 n = max(vec2(1.0), floor(W / cell + 0.5));
  cell = W / n;
  vec2 q = vWall / cell, id = floor(min(q, n - 0.001)), f = fract(q);
  vec2 fw = max(fwidth(q), 1e-5);
  float far = smoothstep(0.28, 0.85, max(fw.x, fw.y));
  float style = s1;
  // The pane's share of its cell: glass towers, punched holes, ribbons, slots.
  vec2 lo = style < 0.3 ? vec2(0.035, 0.05) : style < 0.55 ? vec2(0.22, 0.24) : style < 0.8 ? vec2(0.0, 0.30) : vec2(0.10, 0.14);
  vec2 hi = style < 0.3 ? vec2(0.965, 0.93) : style < 0.55 ? vec2(0.78, 0.86) : style < 0.8 ? vec2(1.0, 0.80) : vec2(0.90, 0.82);
  vec2 a = smoothstep(lo - fw, lo + fw, f) * (1.0 - smoothstep(hi - fw, hi + fw, f));
  float pane = a.x * a.y;
  float area = (hi.x - lo.x) * (hi.y - lo.y);
  float window = mix(pane, area, far);

  // The wall itself: concrete, dark metal or tile, stained by the rain.
  vec3 stone = s2 < 0.35 ? vec3(0.085, 0.082, 0.085) : s2 < 0.6 ? vec3(0.045, 0.05, 0.062) : s2 < 0.8 ? vec3(0.11, 0.095, 0.085) : vec3(0.06, 0.07, 0.07);
  vec4 nz = texture2D(tNoise, vWall * vec2(0.9, 0.12) + seed * 7.0);
  vec4 nf = texture2D(tNoise, vWall * 1.7 + seed * 3.0);
  float stain = 0.55 + 0.9 * nz.g * (0.6 + 0.8 * nf.b);
  int sf0 = s2 < 0.35 ? 0 : s2 < 0.6 ? 1 : s2 < 0.8 ? 2 : 0;
  vec3 rel;
  vec3 gr = grainOf(sf0, vWall / (sf0 == 0 ? 0.62 : sf0 == 1 ? 0.5 : 0.17), rel);
  cAlb = stone * 1.25 * stain * (sf0 == 2 ? gr * vec3(1.5, 0.85, 0.7) : vec3(dot(gr, vec3(0.333))));
  float seam = (1.0 - smoothstep(0.0, 0.03 + fw.y, abs(f.y - 0.02))) * (1.0 - far);
  cAlb *= 1.0 - 0.6 * seam;
  cRough = mix(0.45 + 0.4 * rel.b, 0.30 + 0.2 * rel.b, uWet * (0.4 + 0.6 * nz.r));
  cMetal = s2 > 0.35 && s2 < 0.6 ? 0.6 : 0.0;

  // Lit or not: by the cell, and by the floor; whole floors work late.
  float key = floor(seed * 913.0) + floor(abs(vON.x) * 3.0 + abs(vON.z) * 7.0 + 0.5) * 17.0;
  float hL = h3(vec3(id, key)), hc = h3(vec3(id.yx + 3.7, key + 7.0)), hF = h3(vec3(id.y * 1.7, 5.0, key));
  float dens = clamp(uWinDens * (0.45 + 1.1 * s3) * (hF > 0.86 ? 2.4 : 1.0), 0.0, 0.92);
  float lit = step(1.0 - dens, hL);
  float flick = hc > 0.985 ? step(0.35, h1(floor(uTime * 9.0) + hL * 91.0)) : 1.0;
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), N));
  // Along the wall as the UV runs, which may be either way.
  float run = sign(dot(dFdx(vWP), T) * dFdx(vWall.x) + dot(dFdy(vWP), T) * dFdy(vWall.x));
  vec3 D = -V;
  vec3 dir = vec3(dot(D, T) * run, D.y, max(-dot(D, N), 0.02));
  vec3 inside = vec3(0.0);
  float blind = step(0.62, h3(vec3(id, key + 21.0))) * (0.25 + 0.75 * h3(vec3(id, key + 23.0)));
  if (far < 1.0 && lit > 0.0) {
    inside = room(f, cell, dir, hL, hc);
    // A blind, drawn part of the way.
    float y = 1.0 - (f.y - lo.y) / (hi.y - lo.y);
    inside = mix(inside, roomLight(hc) * 0.22 * (0.75 + 0.25 * sin(f.y * 90.0) * (1.0 - smoothstep(0.02, 0.06, fw.y))) * (0.6 + 0.7 * f.y), step(y, blind));
  }
  // Mullions, and no two rooms equally bright.
  float mull = cell.x > 0.34 ? smoothstep(0.010, 0.010 + fw.x, abs(fract(f.x * 2.0) - 0.0) * 0.5) * smoothstep(0.010, 0.010 + fw.x, (1.0 - fract(f.x * 2.0)) * 0.5) : 1.0;
  float bright = 0.22 + 1.5 * pow(h3(vec3(id.yx, key + 31.0)), 2.2);
  vec3 glow = inside * lit * pane * flick * mull * bright * 1.5;
  vec3 avg = mix(vec3(1.0, 0.72, 0.44), vec3(0.72, 0.82, 1.0), s2) * dens * area * 0.36;
  // Out there each window is less than a pixel: a lit facade's average, uneven by the floor.
  avg *= 0.55 + 0.9 * h3(vec3(floor(id / vec2(3.0, 2.0)), key));
  cEmit = mix(glow, avg, far) * uWinK;
  cGlass = window;
  cAlb = mix(cAlb, vec3(0.012, 0.014, 0.02), window);
  cRough = mix(cRough, 0.07 + 0.05 * nf.a, window * (1.0 - far * 0.6));
  cMetal = mix(cMetal, 0.0, window);
  // Panes are never quite flat: each one tips its reflection a little.
  cN = normalize(N + (T * (hL - 0.5) + vec3(0.0, 1.0, 0.0) * (hc - 0.5)) * 0.045 * pane * (1.0 - far) + (T * run * rel.x + vec3(0.0, rel.y, 0.0)) * 0.9 * (1.0 - window));

  // Shops along the pavement.
  float foot = vWP.y - uGround;
  if (kind < 1.5 && foot < 0.36 && W.x > 0.4) {
    float sw = W.x / max(1.0, floor(W.x / 0.62 + 0.5));
    float si = floor(vWall.x / sw), sf = fract(vWall.x / sw);
    float sh = h3(vec3(si, key, 11.0));
    float fx = fwidth(vWall.x / sw);
    float open = step(0.42, sh);
    float front = smoothstep(0.05 - fx, 0.05 + fx, sf) * (1.0 - smoothstep(0.95 - fx, 0.95 + fx, sf)) * step(0.02, foot) * (1.0 - smoothstep(0.24, 0.25, foot));
    vec3 sc = sh < 0.6 ? vec3(1.0, 0.66, 0.34) : sh < 0.76 ? vec3(0.7, 0.9, 1.0) : sh < 0.88 ? uSignA * 0.8 : uSignB * 0.8;
    vec3 shop = shopRoom(vec2(sf * sw, foot), vec2(sw, 0.25), dir, sh, sc);
    float band = smoothstep(0.255, 0.262, foot) * (1.0 - smoothstep(0.325, 0.332, foot)) * step(0.03, sf) * step(sf, 0.97);
    vec3 shut = vec3(0.05) * (0.6 + 0.4 * step(0.5, fract(foot * 60.0)));
    cAlb = mix(cAlb, mix(shut, vec3(0.02), open), front);
    cEmit = mix(cEmit, shop * 1.25 * open, front) * (1.0 - band) + sc * band * open * shopSign(sf, (foot - 0.255) / 0.077, floor(h3(vec3(si, key, 17.0)) * 15.99), sw, run);
    cGlass = mix(cGlass, open, front);
    cRough = mix(cRough, 0.12, front * open);
  }

  // Neon drawn on some of the towers: tubes up the corners, bands round the floors, a crown.
  if (kind < 0.5 && W.y > 1.2) {
    vec3 nc = s3 < 0.5 ? uSignA : uSignB;
    float e = min(vWall.x, W.x - vWall.x), px = max(fwidth(vWall.x), 1e-4), py = max(fwidth(vWall.y), 1e-4);
    float tube = 0.0;
    if (s2 > 0.78) tube += (1.0 - smoothstep(0.02, 0.02 + px, abs(e - 0.045))) * min(1.0, 0.03 / px);
    if (s2 < 0.13) { float b = abs(fract((W.y - vWall.y) / 1.9) - 0.06) * 1.9; tube += (1.0 - smoothstep(0.018, 0.018 + py, b)) * min(1.0, 0.03 / py); }
    if (s1 > 0.72) tube += (1.0 - smoothstep(0.03, 0.03 + py, abs(W.y - vWall.y - 0.06))) * min(1.0, 0.05 / py);
    cEmit += nc * min(tube, 1.0) * 1.5;
  }
}

/** The street: asphalt, lines, pavement, puddles. */
void street(vec3 N, vec2 p){
  vec3 m = texture2D(tStreets, vec2((p.x + 52.0) / 104.0, 1.0 - (p.y + 52.0) / 104.0)).rgb;
  float road = m.r * 2.0, wall = m.g * 2.0;
  vec4 n = texture2D(tNoise, p * 0.11), nf = texture2D(tNoise, p * 1.9);
  float px = max(length(fwidth(p)), 1e-4);
  float isRoad = 1.0 - smoothstep(uRoad.x - px, uRoad.x + px, road);
  float isWalk = (1.0 - isRoad) * (1.0 - smoothstep(uRoad.x + uRoad.y, uRoad.x + uRoad.y + px, road));
  vec3 relA, relP;
  vec3 asphalt = vec3(0.034, 0.035, 0.038) * grainOf(3, p / 0.42, relA) * (0.6 + 0.8 * n.g);
  vec3 slab = vec3(0.060, 0.058, 0.057) * grainOf(4, p / 0.34, relP) * (0.55 + 0.9 * n.b);
  vec3 yard = slab * 0.62;
  vec3 rl = mix(relP, relA, isRoad);
  cAlb = mix(mix(yard, slab, isWalk), asphalt, isRoad);
  // Paint: a dashed middle, solid edges, worn.
  float worn = smoothstep(0.25, 0.6, nf.a * 0.6 + n.r * 0.5);
  float along = sin((p.x + p.y) * 9.0) + sin((p.x - p.y) * 9.0);
  float mid = (1.0 - smoothstep(0.012, 0.012 + px, road)) * step(0.0, along);
  float edge = 1.0 - smoothstep(0.009, 0.009 + px, abs(road - uRoad.x + 0.06));
  cAlb = mix(cAlb, vec3(0.42, 0.40, 0.36), max(mid, edge * 0.7) * isRoad * worn * min(1.0, 0.03 / px));
  float curb = 1.0 - smoothstep(0.012, 0.012 + px, abs(road - uRoad.x));
  cAlb = mix(cAlb, vec3(0.16), curb * 0.7);
  float puddle = smoothstep(0.50, 0.62, n.r * 0.65 + n.g * 0.35 + isRoad * 0.03 - curb * 0.05);
  cMirror = uWet * mix(0.42 + 0.58 * puddle, 0.30 + 0.5 * puddle, isWalk);
  cRough = mix(0.85, mix(0.34, 0.05, puddle), uWet);
  cAlb *= 1.0 - 0.45 * uWet;
  cMetal = 0.0; cGlass = 0.0;
  cEmit = vec3(0.0);
  vec2 rip = (texture2D(tNoise, p * 2.6 + uTime * 0.07).rg - texture2D(tNoise, p * 2.6 - uTime * 0.09 + 0.5).rg) * 0.06 * uRain;
  vec2 grit = vec2(rl.x, -rl.y) * (1.0 - puddle * 0.95) * mix(0.55, 0.3, uWet);
  cN = normalize(vec3(rip.x + grit.x, 1.0, rip.y + grit.y));
}

/** Roofs, plant, ledges. */
void roof(vec3 N, vec2 p){
  vec4 n = texture2D(tNoise, p * 0.35 + vSeed.x * 9.0), nf = texture2D(tNoise, p * 2.3);
  float s = h1(vSeed.x * 57.0 + 2.0);
  cAlb = mix(vec3(0.045, 0.046, 0.05), vec3(0.085, 0.08, 0.075), s) * (0.5 + n.g * 0.8 + nf.b * 0.3);
  if (vSeed.y > 2.5 && vSeed.y < 3.5) {
    // Plant: louvres and a dark top.
    float l = abs(N.y) < 0.5 ? 0.45 + 0.55 * step(0.45, fract(vWP.y * 42.0)) : 0.8;
    cAlb = vec3(0.11, 0.115, 0.12) * mix(l, 0.72, smoothstep(0.005, 0.02, fwidth(vWP.y))) * (0.7 + 0.6 * n.r);
  }
  float pool = smoothstep(0.52, 0.64, n.r) * uWet * step(0.7, N.y);
  cRough = mix(mix(0.8, 0.42, uWet), 0.06, pool);
  cMetal = 0.0; cGlass = 0.0; cMirror = 0.0;
  cEmit = vec3(0.0);
  cN = N;
}`;

/** In main(), at the top. */
export const cityClip = /* glsl */ `if (vWP.y < uClipY) discard;`;

export const citySurface = /* glsl */ `
  vec3 cNg = vON;
  vec3 cV = normalize(cameraPosition - vWP);
  if (dot(cNg, cV) < 0.0) cNg = -cNg;
  float cDist = distance(cameraPosition, vWP);
  cMirror = 0.0;
  bool isStreet = vSeed.y > 1.5 && vSeed.y < 2.5 && cNg.y > 0.5;
  if (isStreet) street(cNg, vWP.xz);
  else if (abs(cNg.y) < 0.4 && vSize.x > 0.34 && vSize.y > 0.34 && (vSeed.y < 1.5 || vSeed.y > 3.5)) facade(cNg, cV, cDist);
  else roof(cNg, vWP.xz);
  diffuseColor.rgb = cAlb;`;

/** In place of the real-time lights' diffuse: the light in the air at the wall. */
export const cityLight = /* glsl */ `
  #include <lights_fragment_end>
  {
    vec3 P = vWP + cNg * 0.24;
    vec3 L = airLight(P);
    // Softer where the wall faces away from the light: a second look, a step further out.
    vec3 L2 = airLight(vWP + cNg * 0.9);
    float up = 0.55 + 0.45 * cNg.y;
    reflectedLight.directDiffuse = vec3(0.0);
    reflectedLight.indirectDiffuse = cAlb * (0.6 * L + 0.4 * L2 + uSkyLight * lightAt(P).r * (up - 0.55));
    // Glossy things show the neon in the air they reflect.
    vec3 R = reflect(-cV, cN);
    float fr = 0.04 + 0.96 * pow(1.0 - clamp(dot(cN, cV), 0.0, 1.0), 5.0);
    vec3 near = neonAt(vWP + cNg * 0.1 + R * 0.7) * 0.5 + neonAt(vWP + cNg * 0.1 + R * 2.2) * 0.5;
    float open = lightAt(vWP + cNg * 0.2 + R * 1.5).r;
    reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * mix(0.12, 1.0, open) + near * mix(fr, 1.0, 0.06) * (1.0 - cRough) * 1.3;
    if (cMirror > 0.0 && uRoad.z > 0.5) {
      vec4 q = vRefl;
      q.xy += cN.xz * vec2(0.5, 1.2) * q.w * 0.35;
      // Rough wet asphalt smears what it reflects, most of all downwards.
      vec3 m = vec3(0.0);
      float smear = mix(0.045, 0.006, smoothstep(0.34, 0.05, cRough));
      for (int i = 0; i < 5; i++) { vec2 o = vec2(0.0, (float(i) - 1.5) * smear); m += textureLod(tRefl, q.xy / q.w + o, mix(3.2, 0.6, smoothstep(0.34, 0.05, cRough))).rgb; }
      float f = 0.05 + 0.95 * pow(1.0 - clamp(dot(cNg, cV), 0.0, 1.0), 4.0);
      reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, min(m * 0.2, vec3(12.0)) * (0.25 + 0.75 * f) * 1.1, cMirror);
    }
  }`;

/* ------------------------------ The water ------------------------------- */

export const waterVertex = /* glsl */ `
varying vec3 vWP;
varying vec4 vRefl;
uniform mat4 uTexMat;
void main(){
  vWP = (modelMatrix * vec4(position, 1.0)).xyz;
  vRefl = uTexMat * vec4(vWP, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWP, 1.0);
}`;
export const waterFragment = /* glsl */ `
precision highp float;
varying vec3 vWP;
varying vec4 vRefl;
uniform sampler2D tRefl;
uniform sampler2D tNoise;
uniform float uTime;
uniform vec3 uDeep;
void main(){
  vec3 d = cameraPosition - vWP;
  float dist = length(d);
  vec3 V = d / dist;
  vec2 p = vWP.xz;
  // Three sheets of ripples, each smaller and quicker, fading as they get finer than a pixel.
  float px = length(fwidth(p));
  vec2 n = (texture2D(tNoise, p * 0.021 + uTime * 0.006).rg - 0.5) * 0.9 * (1.0 - smoothstep(2.0, 10.0, px))
         + (texture2D(tNoise, p * 0.083 - uTime * vec2(0.012, 0.007)).gb - 0.5) * 0.8 * (1.0 - smoothstep(0.5, 2.5, px))
         + (texture2D(tNoise, p * 0.34 + uTime * vec2(0.02, -0.017)).rg - 0.5) * 0.55 * (1.0 - smoothstep(0.1, 0.5, px));
  vec3 N = normalize(vec3(n.x * 0.16, 1.0, n.y * 0.16));
  float f = 0.03 + 0.97 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  vec2 q = vRefl.xy / vRefl.w + n * vec2(0.018, 0.075);
  vec3 r = vec3(0.0);
  for (int i = 0; i < 6; i++) r += textureLod(tRefl, q + vec2(0.0, (float(i) - 2.5) * 0.016), 1.4).rgb;
  gl_FragColor = vec4(mix(uDeep, min(r / 6.0, vec3(10.0)), f * 0.92), 1.0);
}`;

/* -------------------------------- The sky -------------------------------- */

export const skyFragment = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uHaze;
uniform vec3 uGlowA;
uniform vec3 uGlowB;
uniform sampler2D tNoise;
uniform float uTime;
void main(){
  vec3 d = normalize(vDir);
  float y = max(d.y, 0.0);
  vec3 c = mix(uHaze * 1.1, uHaze * 0.16 + vec3(0.0015, 0.002, 0.004), pow(y, 0.45));
  // Low cloud, lit from underneath by the city: one colour on one side, one on the other.
  vec2 p = d.xz / (y + 0.16);
  float n = texture2D(tNoise, p * 0.045 + uTime * 0.0011).r * 0.6 + texture2D(tNoise, p * 0.13 - uTime * 0.0016).g * 0.4;
  float cl = smoothstep(0.40, 0.78, n) * smoothstep(0.0, 0.10, d.y);
  float side = 0.5 + 0.5 * sin(atan(d.z, d.x) * 2.0 + 0.6);
  vec3 under = mix(uGlowA, uGlowB, side);
  c += cl * (under * 0.95 + uHaze * 0.8) * (0.25 + 0.75 * exp(-y * 2.6));
  c += under * 1.5 * exp(-y * 6.0) + under * 0.5 * exp(-y * 2.2);
  gl_FragColor = vec4(c, 1.0);
}`;
export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`;

/* --------------------------------- Signs --------------------------------- */

export const signVertex = /* glsl */ `
attribute vec4 aSign;     // kind, group, seed
varying vec2 vUv;
varying vec4 vS;
varying vec3 vWP;
varying float vFace;
varying vec2 vDim;
void main(){
  vUv = uv; vS = aSign;
  vFace = abs(normal.z);
  vDim = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
  vWP = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWP, 1.0);
}`;
export const signFragment = /* glsl */ `
precision highp float;
precision highp sampler3D;
varying vec2 vUv;
varying vec4 vS;
varying vec3 vWP;
varying float vFace;
varying vec2 vDim;
uniform sampler2D tSigns;
uniform sampler2D tNoise;
uniform sampler2D uAudio;
uniform sampler2D tCap;
uniform float uAudioOn;
uniform vec4 uCap;        // on, aspect, mirrored
uniform float uTime;
uniform float uBeat;
uniform float uClipY;
uniform vec3 uSignA;
uniform vec3 uSignB;
${lightPars}
float h1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec4 cellTex(float kind, float i, vec2 uv){
  uv = clamp(uv, 0.004, 0.996);
  vec2 o = kind < 0.5 ? vec2(mod(i, 8.0) * 0.0625, 0.5 - floor(i / 8.0) * 0.5) + uv * vec2(0.0625, 0.5)
                      : vec2(0.5 + mod(i, 2.0) * 0.25, 1.0 - (floor(i / 2.0) + 1.0) * 0.125) + uv * vec2(0.25, 0.125);
  return texture2D(tSigns, o);
}
/** A screen on a tower: the music, a face of light, words going by, or the camera. */
vec3 screen(vec2 uv, float seed, vec3 a, vec3 b){
  float asp = vDim.x / vDim.y;
  float t = uTime + seed * 50.0;
  float mode = floor(h1(floor(t / 12.0) + seed * 7.0) * 4.0);
  if (uCap.x > 0.5 && h1(seed * 3.3) < 0.55) {
    vec2 c = uv - 0.5; float r = asp / max(uCap.y, 0.01);
    c = c * (r > 1.0 ? vec2(1.0, 1.0 / r) : vec2(r, 1.0)) + 0.5;
    if (uCap.z > 0.5) c.x = 1.0 - c.x;
    return pow(texture2D(tCap, c).rgb, vec3(2.2)) * 2.2;
  }
  if (mode < 0.5) {
    // The spectrum, as towers of blocks.
    vec2 g = vec2(floor(18.0 * clamp(asp, 0.5, 2.0)), 16.0), q = floor(uv * g), f = fract(uv * g);
    float lv = uAudioOn > 0.5 ? pow(texture2D(uAudio, vec2(0.03 + 0.8 * (q.x + 0.5) / g.x, 0.25)).r, 1.3) : 0.25 + 0.5 * texture2D(tNoise, vec2(q.x * 0.071, t * 0.11)).r + uBeat * 0.2;
    float on = step((q.y + 0.5) / g.y, lv) * step(0.12, f.x) * step(0.18, f.y);
    return mix(a, b, uv.y) * on * 1.6 + a * 0.03;
  }
  if (mode < 1.5) {
    // Rings closing on a bright eye, pushed out by the kick.
    vec2 c = (uv - 0.5) * vec2(asp, 1.0);
    float r = length(c), w = sin(r * 26.0 - t * 2.2 - uBeat * 3.0);
    return mix(a, b, 0.5 + 0.5 * sin(atan(c.y, c.x) * 3.0 + t)) * smoothstep(0.0, 0.5, w) * exp(-r * 2.2) * 1.8 + b * smoothstep(0.10, 0.05, r) * 2.0;
  }
  if (mode < 2.5) {
    // A product nobody needs: a slow gradient, a bar of light, type scrolling along the foot.
    vec3 c = mix(a, b, smoothstep(0.0, 1.0, uv.y + 0.25 * sin(uv.x * 4.0 + t * 0.7))) * 0.55;
    c += vec3(1.0) * pow(max(0.0, 1.0 - abs(uv.x + uv.y * 0.3 - fract(t * 0.16) * 1.8 + 0.2) * 9.0), 2.0) * 0.8;
    if (uv.y < 0.28) { float x = uv.x * asp * 0.28 / 0.28 * 0.9 + t * 0.14; c = a * 0.05 + b * 1.5 * cellTex(1.0, floor(mod(x, 16.0)), vec2(fract(x), uv.y / 0.28)).r; }
    return c;
  }
  // Big type, tearing now and then.
  float tear = step(0.92, h2(vec2(floor(uv.y * 14.0), floor(t * 7.0))));
  vec2 q = vec2(fract(uv.x + tear * 0.13), fract(uv.y * max(1.0, floor(4.0 / asp + 0.5)) * 1.0));
  vec4 s = cellTex(1.0, floor(h1(floor(t / 3.0) + seed) * 16.0), q);
  return mix(a, b, step(0.5, h1(floor(t / 3.0)))) * (s.r * 2.0 + s.g * 0.5 + 0.03);
}
void main(){
  if (vWP.y < uClipY) discard;
  vec3 a = vS.y < 0.5 ? uSignA : uSignB, b = vS.y < 0.5 ? uSignB : uSignA;
  vec3 c = vec3(0.02) * airLight(vWP);
  if (vFace > 0.5) {
    if (vS.x > 1.5) {
      vec3 s = screen(vUv, vS.z, a, b);
      // The screen's own pixels, when near enough to see them.
      vec2 g = vUv * vDim * 42.0, w = fwidth(g);
      float grid = mix(smoothstep(0.5, 0.25, length(fract(g) - 0.5)) * 1.9, 1.0, smoothstep(0.25, 0.7, max(w.x, w.y)));
      vec2 e = min(vUv, 1.0 - vUv) * vDim;
      c += s * grid * step(0.03, min(e.x, e.y)) * (0.9 + uBeat * 0.5);
    } else {
      float i = floor(vS.z * 15.99);
      vec4 s = cellTex(vS.x, i, vUv);
      // Some stutter; one in a dozen is dying.
      float h = h1(vS.z * 77.0), k = 1.0;
      if (h > 0.92) k = step(0.3, h1(floor(uTime * 12.0) + h * 99.0)) * (0.4 + 0.6 * step(0.4, h1(floor(uTime * 0.7) + h * 9.0)));
      else k = 0.94 + 0.06 * sin(uTime * 50.0 + h * 90.0);
      vec3 white = mix(a, vec3(max(a.r, max(a.g, a.b))), 0.55);
      c += (white * s.r * 2.6 + a * s.g * 0.9 + a * s.b * 0.05) * k * (1.0 + uBeat * 0.9);
    }
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/* -------------------------------- Traffic -------------------------------- */

export const carVertex = /* glsl */ `
varying vec3 vWP;
varying vec3 vN;
varying vec3 vL;
void main(){
  vL = position; vN = mat3(instanceMatrix) * normal;
  vWP = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWP, 1.0);
}`;
export const carFragment = /* glsl */ `
precision highp float;
precision highp sampler3D;
varying vec3 vWP;
varying vec3 vN;
varying vec3 vL;
uniform float uClipY;
${lightPars}
void main(){
  if (vWP.y < uClipY) discard;
  vec3 N = normalize(vN), V = normalize(cameraPosition - vWP), R = reflect(-V, N);
  float f = 0.06 + 0.94 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
  vec3 c = vec3(0.02) * airLight(vWP + N * 0.1) + airLight(vWP + R * 0.8) * f * 0.6;
  // Lamps: a bar of white across the nose, a bar of red across the tail; the cabin's glass.
  float y = vL.y, w = abs(vL.x);
  c += step(0.455, vL.z) * smoothstep(0.03, 0.01, abs(y - 0.30)) * (0.25 + 0.75 * smoothstep(0.24, 0.32, w)) * step(w, 0.46) * vec3(8.0, 7.6, 6.6);
  c += step(vL.z, -0.455) * smoothstep(0.03, 0.01, abs(y - 0.36)) * step(w, 0.46) * vec3(6.5, 0.18, 0.10);
  gl_FragColor = vec4(c, 1.0);
}`;

/** Glows: lamps and headlights, seen from in front of them. */
export const glowVertex = /* glsl */ `
attribute vec3 aCol;
attribute vec4 aDir;      // facing (w: how strictly), size in col's length
uniform float uPx;
uniform float uClipY;
varying vec3 vC;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * w;
  float d = max(-mv.z, 0.05);
  float f = mix(1.0, smoothstep(0.0, 0.7, dot(aDir.xyz, normalize(cameraPosition - w.xyz))), aDir.w);
  float s = uPx * 0.34 / d;
  // Smaller than two pixels it dims instead of shrinking.
  vC = aCol * f * min(1.0, s * s / 6.0) * smoothstep(0.25, 1.2, d);
  gl_PointSize = clamp(s, 2.4, 90.0);
  gl_Position = w.y < uClipY || f <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
}`;
export const glowFragment = /* glsl */ `
precision highp float;
varying vec3 vC;
void main(){
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = max(0.0, 1.0 - r);
  gl_FragColor = vec4(vC * (a * a * a * 0.8 + smoothstep(0.24, 0.05, r) * 1.6), 1.0);
}`;

/* ---------------------------------- Haze ---------------------------------- */

export const air = /* glsl */ `
${lightPars}
uniform vec3 uHaze;
uniform float uDens;
uniform sampler2D tNoise;
uniform float uTime;
uniform vec4 uBeamP[3];
uniform vec4 uBeamD[3];
uniform vec3 uBeamC;
uniform float uGlowK;
vec4 air(vec3 p, vec3 dir){
  float h = max(p.y, 0.0);
  float n = texture2D(tNoise, p.xz * 0.018 + vec2(uTime * 0.004, p.y * 0.03)).r;
  float d = uDens * (exp(-h * 0.115) * (0.45 + 1.1 * n) + 0.10);
  vec4 l = lightAt(p);
  vec3 c = uHaze * (0.45 + 0.55 * l.r) * 1.4 + (l.g * uNeonA + l.b * uNeonB) * uGlowK + l.a * uLamp * 0.5 * uGlowK;
  vec3 s = c * d;
  return vec4(s, d);
}
/** Searchlights from the roofs: how near each passes to the sight line, and for how long. */
vec3 beams(vec3 eye, vec3 dir, float far){
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    vec3 B = uBeamD[i].xyz, w = eye - uBeamP[i].xyz;
    float b = dot(dir, B), d = dot(dir, w), e = dot(B, w), k = max(1.0 - b * b, 0.004);
    float s = clamp((b * e - d) / k, 0.0, far), a = max(e + b * s, 0.0);
    vec3 q = w + dir * s - B * a;
    float r = 0.22 + a * 0.03, x = length(q) / r;
    sum += uBeamC * uBeamP[i].w * exp(-x * x * 2.5) * min(r / sqrt(k), 14.0) * exp(-a * 0.02) * step(0.001, a) * exp(-s * uDens * 0.3);
  }
  return sum;
}`;
