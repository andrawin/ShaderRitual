/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/* The GLSL of Trassa (scene-trassa.ts): sky, land, air and lens. */

/** Metres before the land repeats. The road tile (16 m) and every texture scale divide it. */
export const LAND = 3600;
/** Metres before the roadside comes round again; divides LAND. */
export const LOOP = 900;

/**
 * Where the buildings stand along the loop: [s, x, half-length, half-width].
 * The landforms (banks, cliff, hills) flatten out round them, so nothing is
 * buried in a hillside or perched on a ridge.
 */
export const SITES: [number, number, number, number][] = [
  [120, 31, 30, 18], [178, -36, 30, 18], [262, 52, 30, 18], [742, -34, 30, 18], [330, -58, 30, 18], [150, 64, 30, 18], [228, -31, 30, 18],
  [300, 34, 30, 18], [850, 62, 30, 18], [96, -72, 30, 18], [205, 30, 30, 18], [792, 29, 30, 18], [868, -30, 30, 18],
  [560, 36, 75, 40], [640, -48, 75, 40], [500, -24, 22, 18], [348, 46, 22, 18], [700, 58, 22, 18],
];
const sitesGlsl = SITES.map(([d, x, l, w]) => `k = min(k, smoothstep(1.0, 1.7, max(min(abs(sl - ${d.toFixed(1)}), ${LOOP}.0 - abs(sl - ${d.toFixed(1)})) / ${l.toFixed(1)}, abs(p.x - ${x.toFixed(1)}) / ${w.toFixed(1)})));`).join('\n  ');

/**
 * The lie of the land: metres up at x across from the road and s along it.
 * Flat under the road, a ditch, rolling fields, then hills. trassaTerrain in
 * scene-trassa.ts is the same function: things stand on it.
 */
export const terrainGlsl = /* glsl */ `
float clearOf(vec2 p, float sl){
  float k = 1.0;
  ${sitesGlsl}
  return k;
}
float terrain(vec2 p){
  float a = abs(p.x), k = 6.2831853 / ${LOOP}.0;
  float w = smoothstep(7.0, 40.0, a);
  float h = w * (1.5 * sin(k * 3.0 * p.y + 0.031 * p.x + 1.0) + 0.8 * sin(k * 7.0 * p.y - 0.05 * p.x) + 0.35 * sin(k * 17.0 * p.y + 0.11 * p.x));
  h += smoothstep(110.0, 480.0, a) * (16.0 + 15.0 * sin(k * 2.0 * p.y + 0.004 * p.x) + 9.0 * sin(k * 5.0 * p.y - 0.011 * p.x));
  // Rolling hills beyond the town; on the open stretch the road cut through a
  // rise, its banks steep close in, and a stepped rock cliff on the right.
  // All of it flattened round the buildings.
  float sl = mod(p.y, ${LOOP}.0);
  float cf = clearOf(p, sl);
  h += cf * smoothstep(70.0, 150.0, a) * (5.0 + 4.0 * sin(k * 9.0 * p.y + 0.02 * p.x) + 2.5 * sin(k * 13.0 * p.y - 0.03 * p.x));
  float open = smoothstep(372.0, 402.0, sl) * (1.0 - smoothstep(466.0, 496.0, sl));
  h += cf * open * smoothstep(8.5, 15.0, a) * (4.5 + 2.0 * sin(k * 23.0 * p.y + 0.2 * p.x));
  float cliffW = smoothstep(380.0, 404.0, sl) * (1.0 - smoothstep(428.0, 452.0, sl));
  float cl = cf * step(0.0, p.x) * cliffW * smoothstep(19.0, 24.0, a) * (1.0 - smoothstep(45.0, 75.0, a)) * (13.0 + 4.0 * sin(k * 31.0 * p.y));
  float ct = cl / 3.2;
  h += (floor(ct) + smoothstep(0.62, 1.0, fract(ct))) * 3.2;
  float d = (a - 8.0) / 1.7;
  return h - 0.42 * exp(-d * d) - 0.05 * smoothstep(3.7, 4.6, a) + 0.03 * (1.0 - smoothstep(0.0, 3.6, a));
}`;

/* --------------------------------- Sky --------------------------------- */

// The photographed skies, graded and mixed by the time of day. They hold only
// the half above the horizon; a direction picks its texel by azimuth, turned so
// the photographed sun stands where the scene's does.
const skyCommon = /* glsl */ `
uniform sampler2D uSkyA;
uniform sampler2D uSkyB;
uniform float uMix;
uniform vec4 uTurn;      // azimuth of the sun in A and B; exposure of A and B
uniform vec4 uGradeA;    // how far each is regraded, and its saturation
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uDusk;
uniform float uFlash;
uniform vec3 uFlashCol;
vec3 photo(sampler2D t, vec3 d, float turn){
  float az = atan(d.x, -d.z);
  return textureLod(t, vec2(0.5 + (az - turn) / 6.2831853, clamp(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.004, 0.996)), 0.0).rgb;
}
vec3 graded(vec3 c, float k, float sat, float y){
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, sat);
  // Its light and shade, in the hour's own colours: the horizon's low down, the zenith's above.
  vec3 ramp = mix(uHorizon, uTop, pow(smoothstep(0.0, 0.75, y), 0.6));
  return mix(c, ramp * (0.25 + 1.5 * l / (0.55 + 0.45 * l)), k);
}
vec3 skyColour(vec3 d){
  vec3 a = graded(photo(uSkyA, d, uTurn.x) * uTurn.z, uGradeA.x, uGradeA.z, d.y);
  vec3 b = graded(photo(uSkyB, d, uTurn.y) * uTurn.w, uGradeA.y, uGradeA.w, d.y);
  vec3 c = mix(a, b, uMix);
  // At dusk the whole west burns.
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunCol * uDusk * (0.22 * pow(s, 9.0) + 0.45 * pow(s, 70.0)) * exp(-max(d.y, 0.0) * 5.0);
  c += uFlashCol * uFlash * (0.35 + 0.65 * smoothstep(-0.1, 0.5, d.y)) * (0.3 + dot(c, vec3(0.6)));
  return c;
}`;

export const quadVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** The sky as an equirectangular map, the ground under it: what lights the scene, and what the fog fades to. */
export const equirectFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uGround;
${skyCommon}
void main(){
  float p = (vUv.x - 0.5) * 6.2831853, t = (vUv.y - 0.5) * 3.14159265;
  vec3 d = vec3(cos(t) * cos(p), sin(t), cos(t) * sin(p));
  vec3 c = skyColour(vec3(d.x, max(d.y, 0.0), d.z));
  c = mix(uGround, c, smoothstep(-0.12, 0.0, d.y));
  gl_FragColor = vec4(min(c, vec3(24.0)), 1.0);
}`;

export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;
export const skyFragment = /* glsl */ `
varying vec3 vDir;
${skyCommon}
uniform float uSun;      // brightness of the disc
uniform float uSynth;    // how much it is the striped synthwave sun
uniform float uMoon;
uniform float uStars;
uniform float uTime;
uniform sampler2D uAir;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n21(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
void main(){
  vec3 d = normalize(vDir);
  vec3 up = vec3(d.x, max(d.y, 0.0), d.z);
  vec3 c = skyColour(up);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float r = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
  if (uSynth > 0.01) {
    // Big and striped, rising out of the haze: its bands widen toward the horizon.
    float size = 0.135;
    float v = (d.y - uSunDir.y) / size;
    float aa = fwidth(r) + 1e-5;
    float disc = smoothstep(size + aa, size - aa, r);
    float w = clamp(0.62 + v * 0.75, 0.0, 1.0);
    float ph = v * 6.5 + uTime * 0.12;
    float ba = fwidth(v * 6.5) + 1e-4;
    float band = smoothstep(w * 0.5 + ba, w * 0.5 - ba, abs(fract(ph) - 0.5));
    disc *= v < 0.42 ? band : 1.0;
    vec3 sc = mix(uSunCol, vec3(1.0, 0.72, 0.2), smoothstep(-0.7, 0.8, v));
    // Thin cloud drifting across the face of it.
    float veil = smoothstep(0.45, 0.8, n21(vec2(atan(d.x, -d.z) * 9.0 + uTime * 0.01, d.y * 60.0))) * 0.45;
    c = mix(c, sc * 2.3 * uSun, disc * uSynth * (1.0 - veil) * smoothstep(-0.005, 0.03, d.y));
    c += sc * uSynth * uSun * 0.16 * exp(-max(r - size, 0.0) * 9.0);
  }
  float real = (1.0 - uSynth) * uSun;
  float size = mix(0.0075, 0.013, uMoon);
  float disc = smoothstep(size, size * 0.86, r);
  float seas = mix(1.0, 0.55 + 0.6 * n21(d.xy * 260.0), uMoon);
  c += uSunCol * real * (disc * mix(90.0, 1.7, uMoon) * seas + mix(1.6, 0.05, uMoon) * exp(-r * mix(26.0, 14.0, uMoon)));
  // Stars, in the gaps between the clouds.
  vec2 g = vec2(atan(d.z, d.x) * 210.0, d.y * 330.0);
  float hh = h21(floor(g));
  float st = step(0.9955, hh) * smoothstep(0.35, 0.0, length(fract(g) - 0.5)) * smoothstep(0.05, 0.3, d.y);
  c += vec3(0.8, 0.88, 1.0) * st * uStars * (0.55 + 0.45 * sin(uTime * 2.0 + hh * 900.0)) * smoothstep(0.09, 0.02, l);
  // Into the air at the horizon.
  float az = atan(d.z, d.x) / 6.2831853 + 0.5;
  c = mix(c, textureLod(uAir, vec2(az, 0.515), 4.0).rgb, smoothstep(0.035, -0.004, d.y));
  gl_FragColor = vec4(min(c, vec3(60.0)), 1.0);
}`;

/* --------------------------------- Air --------------------------------- */

// Fog the colour of the sky behind it, so that far things melt into the sky
// whichever way the camera looks; thinner higher up.
export const airParsVertex = /* glsl */ `
#ifdef USE_FOG
varying vec3 vAir;
#endif`;
export const airVertex = /* glsl */ `
#ifdef USE_FOG
vAir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif`;
export const airParsFragment = /* glsl */ `
#ifdef USE_FOG
varying vec3 vAir;
uniform sampler2D uAir;
#endif`;
export const airFragment = /* glsl */ `
#ifdef USE_FOG
{
  float dist = length(vAir);
  float top = max(cameraPosition.y + vAir.y, 0.0);
  float dens = fogDensity * mix(1.0, 0.55, smoothstep(0.0, 70.0, top));
  float f = 1.0 - exp(-dens * dens * dist * dist * 0.55 - dens * dist * 0.45);
  #ifdef FAR_THING
  // Its feet are lost in the haze, as the hills in front of it are.
  f = mix(1.0, FAR_THING, smoothstep(25.0, 130.0, top));
  #endif
  vec3 ad = vAir / max(dist, 1e-4);
  vec3 air = textureLod(uAir, vec2(atan(ad.z, ad.x) / 6.2831853 + 0.5, 0.515 + 0.25 * max(ad.y, 0.0)), 4.0).rgb;
  gl_FragColor.rgb = mix(gl_FragColor.rgb, air, f);
}
#endif`;

/* --------------------------------- Land -------------------------------- */

export const landParsVertex = /* glsl */ `
uniform vec3 uBend;
uniform float uD;
varying vec3 vLand;
varying vec3 vWorld;
${terrainGlsl}
float bendAt(float z){ float s = clamp(-z, 0.0, uBend.z); return s * s; }`;
export const landNormal = /* glsl */ `
vec2 lp = vec2(position.x, uD - (modelMatrix * vec4(position, 1.0)).z);
float lh = terrain(lp);
vec3 objectNormal = normalize(vec3(lh - terrain(lp + vec2(0.4, 0.0)), 0.4, terrain(lp + vec2(0.0, 0.4)) - lh));`;
export const landBegin = /* glsl */ `
vec3 transformed = vec3(position);
{
  float bz = (modelMatrix * vec4(position, 1.0)).z, b = bendAt(bz);
  transformed.y += lh;
  vLand = vec3(lp, bz);
  transformed.x += uBend.x * b;
  transformed.y += uBend.y * b;
  vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
}`;

export const landParsFragment = /* glsl */ `
${terrainGlsl}
varying vec3 vLand;
varying vec3 vWorld;
uniform sampler2D tRoad; uniform sampler2D tRoadN; uniform sampler2D tRoadM;
uniform sampler2D tGravel;
uniform sampler2D tDirt;
// The extra ground, all in one texture array so it takes one texture unit
// (a Mac's GPU has 16): leaf litter, mud, rock, moss, their normals, then
// the grass, and the gravel's and the dirt's normals.
uniform highp sampler2DArray tExtra;
vec3 xc(vec2 uv, float l){ return pow(texture(tExtra, vec3(uv, l)).rgb, vec3(2.2)); }
vec3 xn(vec2 uv, float l){ return texture(tExtra, vec3(uv, l)).xyz * 2.0 - 1.0; }
uniform sampler2D tNoise;
uniform sampler2D tMirror;
uniform mat4 uMirrorM;
uniform float uMirrorOn;
uniform vec3 uLine;
uniform float uWet;
uniform float uDrops;
uniform float uClock;
uniform vec3 uCar;
uniform vec3 uWheels;    // half the track; the front and back axles
uniform vec3 uLampCol;
uniform vec4 uLamps[12];
uniform float uD;
vec3 gN; float gRough; float gPuddle; float gPaint; float gRoad; float gDamp; float gContact;
float nz(vec2 p){ return texture2D(tNoise, p).r; }
vec2 hash2(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
// Rings spreading where the drops land.
vec2 ripples(vec2 p){
  vec2 o = vec2(0.0);
  for (int i = 0; i < 2; i++) {
    vec2 q = p * (i == 0 ? 3.0 : 4.7) + float(i) * 17.3, c = floor(q), f = fract(q) - 0.5;
    vec2 h = hash2(c);
    float t = fract(uClock * 1.3 + h.x), r = length(f - (h - 0.5) * 0.4);
    float w = sin(clamp((r - t * 0.5) * 34.0, -3.14159, 3.14159)) * (1.0 - t) * smoothstep(0.5, 0.3, r) * step(h.y, uDrops);
    o += normalize(f - (h - 0.5) * 0.4 + 1e-4) * w;
  }
  return o;
}`;

export const landColour = /* glsl */ `
{
  vec2 p = vLand.xy; float a = abs(p.x);
  float n1 = nz(p / 60.0), n2 = nz(p / 12.0 + 0.37), n3 = nz(p / 2.4 + 0.71);
  // Asphalt, with crumbled edges; gravel; dry ground, with old grass in the hollows.
  float edge = 3.74 + (n2 - 0.5) * 0.5 + (n3 - 0.5) * 0.34;
  gRoad = 1.0 - smoothstep(edge - 0.05, edge + 0.05, a);
  vec2 ru = vec2((p.x + 4.0) / 8.0, -p.y / 16.0);
  vec4 rb = texture2D(tRoad, ru); vec3 rm = texture2D(tRoadM, ru).rgb; vec3 rn = texture2D(tRoadN, ru).xyz * 2.0 - 1.0;
  vec2 gu = vec2(p.x, -p.y) / 3.0;
  vec3 gb = texture2D(tGravel, gu).rgb * vec3(0.62, 0.60, 0.58), gn = xn(gu, 8.0);
  vec2 du = vec2(p.x, -p.y) / 2.0;
  vec3 db = mix(texture2D(tDirt, du).rgb, texture2D(tDirt, du.yx * 0.225 + 0.31).rgb, 0.45) * vec3(0.44, 0.42, 0.34);
  vec3 dn = xn(du, 9.0);
  vec3 gr = mix(xc(du * 0.5, 7.0), xc(du.yx * 0.125, 7.0), 0.4) * vec3(1.05, 0.86, 0.62);
  db = mix(db, gr, smoothstep(0.42, 0.62, n1 * 0.55 + n2 * 0.45) * 0.8);
  float far = smoothstep(6.0, 60.0, a);
  db *= 0.72 + 0.56 * mix(n2, n1, far);
  // Leaf litter out in the field, where the trees are; bare rock where the
  // soil is thin; mud in the ruts along the shoulder; moss in the damp.
  // Each sampled twice, turned and scaled, so it never shows its repeat.
  vec2 lu = vec2(p.x, -p.y) / 2.4;
  float leafM = smoothstep(0.5, 0.7, nz(p / 34.0 + 0.13)) * smoothstep(7.0, 13.0, a);
  float rockM = smoothstep(0.6, 0.76, nz(p / 26.0 + 0.91)) * smoothstep(9.0, 16.0, a) * (1.0 - leafM);
  float mudM = smoothstep(0.48, 0.64, nz(p / 18.0 + 0.57)) * smoothstep(3.7, 4.6, a) * (1.0 - smoothstep(6.5, 9.5, a));
  float mossM = smoothstep(0.62, 0.8, nz(p / 9.0 + 0.29)) * smoothstep(6.0, 10.0, a) * (1.0 - rockM);
  vec3 lb = mix(xc(lu, 0.0), xc(lu.yx * 0.37 + 0.5, 0.0), 0.4) * vec3(0.66, 0.56, 0.44);
  vec3 ln = xn(lu, 4.0);
  vec2 ku = vec2(p.x, -p.y) / 3.4;
  vec3 kb = mix(xc(ku, 2.0), xc(ku.yx * 0.41 + 0.2, 2.0), 0.35) * 0.62;
  vec3 kn = xn(ku, 6.0);
  vec2 mu2 = vec2(p.x, -p.y) / 2.0;
  vec3 mb = xc(mu2, 1.0) * vec3(0.5, 0.45, 0.4);
  vec3 mn = xn(mu2, 5.0);
  vec3 ob = xc(vec2(p.x, -p.y) / 1.6, 3.0) * vec3(0.55, 0.68, 0.38);
  db = mix(db, lb, leafM); dn = mix(dn, ln, leafM);
  db = mix(db, kb, rockM); dn = mix(dn, kn, rockM);
  db = mix(db, ob, mossM * 0.7);
  db = mix(db, mb, mudM); dn = mix(dn, mn, mudM);
  // Where the ground is steep - the cut banks, the cliff, the hills' flanks - it is bare rock.
  float th0 = terrain(p);
  float steep = length(vec2(terrain(p + vec2(0.6, 0.0)) - th0, terrain(p + vec2(0.0, 0.6)) - th0)) / 0.6;
  float cliffM = smoothstep(0.45, 0.95, steep);
  // On a face the rock is laid along it, not down from above, so it does not smear.
  vec2 fu = vec2(-p.y, th0) / 3.4;
  vec3 fb = xc(fu, 2.0), fn = xn(fu, 6.0);
  fb = mix(vec3(dot(fb, vec3(0.33))), fb, 0.35) * vec3(0.78, 0.72, 0.66) * (0.75 + 0.5 * n3);
  db = mix(db, fb, cliffM); dn = mix(dn, fn, cliffM);
  float g2 = smoothstep(-0.12, 0.12, a - 5.3 - (n2 - 0.5) * 2.2 - (dot(gb, vec3(0.33)) - 0.25) * 1.2);
  vec3 col = mix(gb, db, g2); vec3 nn = mix(gn, dn, g2); float rr = 0.95;
  rr = mix(rr, 0.55, mudM * g2);
  // Tyres have dragged grit onto the edge of the road.
  float grit = smoothstep(3.0, 3.75, a) * smoothstep(0.35, 0.65, n3) * 0.55;
  vec3 road = rb.rgb * (0.82 + 0.36 * n1);
  road = mix(road, gb * 0.8, grit);
  col = mix(col, road, gRoad); nn = mix(nn, rn, gRoad); rr = mix(rr, rm.g, gRoad);
  gPaint = rm.b * gRoad * (1.0 - grit);
  // Water: the low ground fills first; what is not under it goes dark and slick.
  float low = mix(0.62 + 0.3 * n2, rm.r, gRoad) + (n1 - 0.5) * 0.55 + (n2 - 0.5) * 0.22;
  float level = mix(-0.2, 0.62, uWet);
  gPuddle = smoothstep(level + 0.05, level - 0.05, low) * smoothstep(0.02, 0.2, uWet) * mix(0.75 * (1.0 - smoothstep(5.0, 9.0, a)), 1.0, gRoad);
  gDamp = clamp(uWet * 1.3, 0.0, 1.0);
  col *= mix(1.0, 0.5, gDamp * (1.0 - 0.6 * gPaint)) * mix(1.0, 0.7, gPuddle);
  rr = mix(rr, mix(0.75, 0.33 + 0.12 * n3, gRoad), gDamp);
  rr = mix(rr, 0.05, gPuddle);
  float nearby = 1.0 - smoothstep(10.0, 45.0, length(vWorld - cameraPosition));
  nn.xy *= mix(1.0, 0.35, gDamp * gRoad) * (1.0 - gPuddle);
  if (uDrops > 0.01 && nearby > 0.0) nn.xy += ripples(p) * 0.16 * nearby * max(gPuddle, gDamp * gRoad * 0.25);
  gN = normalize(nn.x * vec3(1.0, 0.0, 0.0) - nn.y * vec3(0.0, 0.0, 1.0) + max(nn.z, 0.2) * vec3(0.0, 1.0, 0.0));
  gRough = rr;
  diffuseColor.rgb = col;
}`;
export const landNormalMap = /* glsl */ `
{
  // The grain, laid over the slope of the ground.
  vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  normal = normalize((viewMatrix * vec4(normalize(vec3(gN.x + wn.x, gN.y * wn.y, gN.z + wn.z)), 0.0)).xyz);
}`;
export const landEmissive = /* glsl */ `
totalEmissiveRadiance += uLine * gPaint;
{
  // The far lamps' pools; the near lamps are real lights.
  float pool = 0.0;
  for (int i = 0; i < 12; i++) { vec2 q = vWorld.xz - uLamps[i].xy; float r2 = dot(q, q); pool += uLamps[i].z / ((1.0 + r2 / 40.0) * (1.0 + r2 / 40.0)); }
  totalEmissiveRadiance += diffuseColor.rgb * uLampCol * pool;
}`;
export const landShade = /* glsl */ `
{
  // The dark under the car.
  vec2 q = abs(vWorld.xz - uCar.xy) - vec2(0.62, 1.8);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  float ao = mix(0.12, 1.0, smoothstep(-0.25, 0.75, d));
  reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= mix(ao, 1.0, 0.3);
  reflectedLight.directDiffuse *= mix(ao, 1.0, 0.25);
  // And where the tyres press on it, which no light or reflection gets into.
  vec2 w = vec2(abs(vWorld.x - uCar.x) - uWheels.x, vWorld.z);
  w.y = min(abs(w.y - uWheels.y), abs(w.y - uWheels.z));
  float t = length(max(vec2(abs(w.x), w.y) - vec2(0.05, 0.07), 0.0));
  gContact = (1.0 - 0.8 * exp(-t * t / 0.012) - 0.18 * exp(-t * t / 0.12)) * mix(ao, 1.0, 0.45);
  // The sun in a ripple is a pixel wide and blinding; the lens would make squares of it.
  reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(5.0));
}`;
export const landMirror = /* glsl */ `
if (uMirrorOn > 0.01) {
  // The world again in the wet: sharp in a puddle, smeared down the road where it is only damp.
  float k = uMirrorOn * gDamp * max(gPuddle, gRoad * 0.55) * (1.0 - smoothstep(60.0, 170.0, -vLand.z));
  if (k > 0.003) {
    vec4 mp = uMirrorM * vec4(vWorld, 1.0);
    vec2 mu = mp.xy / mp.w;
    vec3 wn = (vec4(normal, 0.0) * viewMatrix).xyz;
    vec3 vd = normalize(cameraPosition - vWorld);
    mu += wn.xz * vec2(0.09, 0.14) * (1.0 - 0.45 * gPuddle);
    float smear = (1.0 - gPuddle) * (0.6 + gRough);
    vec3 m = vec3(0.0); float tw = 0.0;
    for (int i = 0; i < 6; i++) {
      float f = float(i) - 1.5, w = exp(-f * f * 0.16);
      m += textureLod(tMirror, mu + vec2(0.0, f * 0.022 * smear), 0.5 + 3.6 * smear).rgb * w; tw += w;
    }
    m /= tw;
    float fr = 0.025 + 0.975 * pow(1.0 - clamp(dot(vd, normalize(mix(vec3(0.0, 1.0, 0.0), wn, 0.5))), 0.0, 1.0), 5.0);
    outgoingLight -= reflectedLight.indirectSpecular * k;
    outgoingLight += min(m, vec3(12.0)) * fr * k;
  }
}
outgoingLight = (outgoingLight - totalEmissiveRadiance) * gContact + totalEmissiveRadiance;`;

/* --------------------------- Grass and spruces ------------------------- */

// Scattered things that the vertex shader sets on the land and brings round
// again itself: aPlace is x across, s along, turn, size.
export const scatterPars = /* glsl */ `
attribute vec4 aPlace;
uniform vec3 uBend;
uniform float uD;
uniform vec3 uScatter;   // period, how far behind the car, where they stop
uniform vec2 uGust;      // wind, clock
${terrainGlsl}
vec3 scatter(vec3 p, bool sway){
  float z = uScatter.y - mod(aPlace.y - uD, uScatter.x);
  float grow = aPlace.w * smoothstep(-uScatter.z, -uScatter.z * 0.72, z);
  float c = cos(aPlace.z), s = sin(aPlace.z);
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z) * grow;
  if (sway) {
    float g = sin(uGust.y * 2.3 + aPlace.x * 0.7 + z * 0.35) + 0.5 * sin(uGust.y * 5.1 + aPlace.y * 1.7);
    p.x -= (uGust.x * 0.55 + g * (0.05 + uGust.x * 0.16)) * p.y * p.y;
    // Pressed back by the car as it passes.
    p.z += p.y * p.y * 0.3 * exp(-0.05 * z * z) * step(abs(aPlace.x), 7.0);
  }
  float zz = z + p.z, bs = clamp(-z, 0.0, uBend.z);
  return vec3(aPlace.x + p.x + uBend.x * bs * bs, terrain(vec2(aPlace.x, uD - z)) + p.y - 0.02 + uBend.y * bs * bs, zz);
}`;

/* --------------------------------- Light ------------------------------- */

/** A cone of light in the air: thick along its axis, soft at its rim, gone where it meets the road. */
export const beamVertex = /* glsl */ `
varying vec3 vW; varying vec3 vNor; varying float vT; varying float vK;
#ifdef USE_INSTANCING
attribute float aOn;
#endif
uniform float uLength;
void main(){
  mat4 m = modelMatrix;
  vK = 1.0;
  #ifdef USE_INSTANCING
  m = m * instanceMatrix; vK = aOn;
  #endif
  vT = -position.y / uLength;
  vec4 w = m * vec4(position, 1.0);
  vW = w.xyz; vNor = normalize(mat3(m) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
export const beamFragment = /* glsl */ `
varying vec3 vW; varying vec3 vNor; varying float vT; varying float vK;
uniform vec3 uColor; uniform float uClock; uniform float uGroundY;
uniform sampler2D tNoise;
void main(){
  vec3 v = normalize(cameraPosition - vW);
  float rim = pow(abs(dot(normalize(vNor), v)), 1.7);
  float fall = (1.0 - vT) * (1.0 - vT) * smoothstep(0.0, 0.03, vT) / (0.25 + vT * 3.0);
  float n = texture2D(tNoise, vW.xz * 0.045 + vec2(0.0, uClock * 0.11)).r * texture2D(tNoise, vW.xy * 0.08 + vec2(uClock * 0.05)).r * 4.0;
  float close = smoothstep(0.3, 2.5, distance(cameraPosition, vW));
  gl_FragColor = vec4(uColor * vK * rim * fall * (0.35 + 0.65 * n) * smoothstep(0.0, 0.5, vW.y - uGroundY) * close, 1.0);
}`;

/* --------------------------------- Lens -------------------------------- */

/** A quarter-size picture of only the light: shafts from the sun, and the lens's streaks. */
export const raysFragment = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene; uniform vec3 uSunPos; uniform float uAspect; uniform float uStreak;
vec3 bright(vec2 p, float th){ vec3 c = min(textureLod(tScene, p, 0.0).rgb, vec3(30.0)); float l = max(c.r, max(c.g, c.b)); return c * smoothstep(th, th * 2.2, l); }
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  vec3 c = vec3(0.0);
  float j = h(gl_FragCoord.xy);
  if (uSunPos.z > 0.001) {
    vec2 d = (uSunPos.xy - vUv);
    float len = length(d * vec2(uAspect, 1.0));
    d *= min(1.0, 0.9 / max(len, 1e-3)) / 28.0;
    float w = 1.0;
    for (int i = 0; i < 28; i++) {
      vec2 p = vUv + d * (float(i) + j);
      if (p.x > 0.0 && p.x < 1.0 && p.y > 0.0 && p.y < 1.0) c += min(bright(p, 1.1), vec3(3.5)) * w;
      w *= 0.955;
    }
    c *= uSunPos.z * 0.010 * smoothstep(1.5, 0.1, len);
  }
  if (uStreak > 0.0) {
    vec3 s = vec3(0.0);
    for (int i = -12; i <= 12; i++) { float x = (float(i) + j - 0.5) / 12.0; s += min(bright(vUv + vec2(x * abs(x) * 0.22, 0.0), 5.0), vec3(12.0)) * exp(-abs(x) * 3.2); }
    c += s * vec3(0.35, 0.6, 1.0) * 0.010 * uStreak;
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/** The frame, with the light from raysFragment and the sun's ghosts laid over it. */
export const lensFragment = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene; uniform sampler2D tRays; uniform vec3 uSunPos; uniform float uAspect; uniform vec3 uFlare;
float poly(vec2 p, float r, float soft){
  float a = atan(p.y, p.x), k = 1.0471976;
  float d = cos(floor(0.5 + a / k) * k - a) * length(p);
  return smoothstep(r, r * (1.0 - soft), d);
}
void main(){
  vec3 c = texture2D(tScene, vUv).rgb;
  // One bad pixel must not reach the bloom, which would spread it over the frame.
  if (!(c.r + c.g + c.b < 1e4)) c = vec3(0.0);
  c = max(c, vec3(0.0)) + texture2D(tRays, vUv).rgb;
  if (uSunPos.z > 0.001) {
    // Is the sun behind something? Ask the frame at a few points round it.
    float seen = 0.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7854; vec2 q = uSunPos.xy + vec2(cos(a) / uAspect, sin(a)) * 0.012;
      vec3 s = textureLod(tScene, clamp(q, 0.001, 0.999), 0.0).rgb; seen += smoothstep(1.0, 2.6, max(s.r, max(s.g, s.b)));
    }
    seen *= 0.125 * uSunPos.z;
    if (seen > 0.001) {
      vec2 s = uSunPos.xy - 0.5, p = vUv - 0.5; vec2 as = vec2(uAspect, 1.0);
      vec3 f = vec3(0.0);
      f += vec3(1.0, 0.45, 0.2) * poly((p + s * 0.35) * as, 0.035, 0.25) * 0.10;
      f += vec3(0.3, 0.9, 0.6) * poly((p + s * 0.62) * as, 0.055, 0.15) * 0.05;
      f += vec3(0.4, 0.5, 1.0) * poly((p + s * 1.05) * as, 0.11, 0.12) * 0.045;
      f += vec3(1.0, 0.7, 0.4) * poly((p - s * 0.45) * as, 0.018, 0.4) * 0.12;
      float ring = length((p + s * 0.8) * as);
      f += vec3(smoothstep(0.03, 0.0, abs(ring - 0.30)), smoothstep(0.03, 0.0, abs(ring - 0.312)), smoothstep(0.03, 0.0, abs(ring - 0.324))) * 0.022;
      c += f * uFlare * seen;
    }
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/** The buildings, weathered: dirt and moss at the foot, streaks run down from the windows and the roof. */
export const weatherParsVertex = /* glsl */ `varying vec3 vWeather;`;
export const weatherVertex = /* glsl */ `
{
  vec4 wq = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  wq = instanceMatrix * wq;
  #endif
  vWeather = (modelMatrix * wq).xyz;
}`;
export const weatherParsFragment = /* glsl */ `
varying vec3 vWeather;
uniform sampler2D tWNoise;`;
export const weatherFragment = /* glsl */ `
{
  vec3 wp = vWeather;
  float h = wp.y;
  float wn1 = texture2D(tWNoise, wp.xz * 0.05 + h * 0.02).r;
  // Streaks: thin and long, falling from above, darker lower down.
  float sx = texture2D(tWNoise, vec2((wp.x + wp.z) * 0.55, h * 0.012)).r;
  float streak = smoothstep(0.56, 0.86, sx) * smoothstep(0.8, 5.0, h) * (0.6 + 0.4 * wn1);
  diffuseColor.rgb *= 1.0 - 0.34 * streak;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.85, 0.62, 0.42), streak * smoothstep(0.55, 0.8, wn1) * 0.6);
  // The foot: splashed with mud, moss climbing it where it stays damp.
  float foot = 1.0 - smoothstep(0.0, 1.4 + wn1 * 1.2, h);
  vec3 mud = vec3(0.15, 0.12, 0.09) * (0.7 + 0.6 * texture2D(tWNoise, vec2(wp.x + wp.z, h) * 0.3).r);
  diffuseColor.rgb = mix(diffuseColor.rgb, mud, foot * 0.55);
  float moss = foot * smoothstep(0.42, 0.66, texture2D(tWNoise, wp.xz * 0.18 + 0.3).r);
  vec3 mossC = vec3(0.12, 0.17, 0.07) * (0.6 + 0.8 * texture2D(tWNoise, vec2(wp.x + wp.z, h) * 0.9 + 0.5).r);
  diffuseColor.rgb = mix(diffuseColor.rgb, mossC, moss * 0.7);
}`;
