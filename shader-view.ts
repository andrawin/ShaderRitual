/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { LitElement, css, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { decompose, type Part } from './decompose';
import { fracture, type Fragment } from './fracture';
import { SignalEngine, applyModulation } from './audio-signals';
import { CameraRig } from './camera';
import { ShaderLayer, hexToRgb } from './shader-layer';
import { commonVertex } from './shaders/common';

/** Whether the capture feed is shown mirrored: a camera with Mirror on. */
function captureMirrored(config: any): boolean {
  const c = config?.model?.capture;
  return !!c && c.source === 'camera' && !!c.mirror;
}
import { getShader } from './shader-registry';
import type { Bands, LiveEvent, PartInfo, ShaderRitualConfig } from './types';

const BLEND_INDEX: Record<string, number> = { add: 0, screen: 1, mix: 2 };

/** Must match blendLayer() below. Shared by the capture and video layers. */
const CAPTURE_BLEND_INDEX: Record<string, number> = {
  normal: 0, screen: 1, add: 2, multiply: 3,
  overlay: 4, difference: 5, lighten: 6, darken: 7,
};

/** Must match the uEffect chain in the text pass. */
const TEXT_EFFECT_INDEX: Record<string, number> = {
  type: 0, word: 1, fade: 2, wipe: 3, scroll: 4, glitch: 5,
};

/* Per-channel compositing operators, layer (b) over what is under it (a). */
const blendGLSL = `
vec3 blendLayer(vec3 a, vec3 b, int m){
  if(m == 1) return 1. - (1. - a) * (1. - b);                    // screen
  if(m == 2) return a + b;                                        // add
  if(m == 3) return a * b;                                        // multiply
  if(m == 4) return mix(2. * a * b,                               // overlay
                        1. - 2. * (1. - a) * (1. - b),
                        step(vec3(0.5), a));
  if(m == 5) return abs(a - b);                                   // difference
  if(m == 6) return max(a, b);                                    // lighten
  if(m == 7) return min(a, b);                                    // darken
  return b;                                                       // normal
}
`;

const compositeShader = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tBase;
uniform sampler2D tOverlay;
uniform float uOverlay;
uniform float uOpacity;
uniform int uBlend;
void main(){
  vec3 b = texture2D(tBase, vUv).xyz;
  if(uOverlay < 0.5){ gl_FragColor = vec4(b, 1.); return; }
  vec3 o = texture2D(tOverlay, vUv).xyz;
  vec3 r;
  if(uBlend == 0) r = b + o * uOpacity;
  else if(uBlend == 1) r = 1. - (1. - b) * (1. - o * uOpacity);
  else r = mix(b, o, uOpacity);
  gl_FragColor = vec4(clamp(r, 0., 1.), 1.);
}
`;

// Global post-FX: each u* is a 0..1 strength (0 = off). Applied to the final
// composited image. FrameRitual-style filters for extra nuance.
const postShader = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tPrev;
uniform vec3 iResolution;
uniform float iTime;
uniform float uPixelate;
uniform float uEdge;
uniform float uPosterize;
uniform float uRgb;
uniform float uScan;
uniform float uGlitch;
uniform float uMosaic;
uniform float uMosh;

/* ---------------------------------------------------------------
 * Glitch — block swap / static / colour banding, adapted from a
 * Shadertoy original that drove its probability from a raymarched
 * mask. Here the probability comes from scene luminance instead, so
 * the glitch clusters on the bright parts of whatever is playing.
 * ------------------------------------------------------------- */

float rnd(vec2 co){ return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453); }
float rnd1(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * .1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float aspect(){ return iResolution.x / iResolution.y; }
vec2 pToUv(vec2 p){ return p / (2.0 * vec2(aspect(), 1.0)) + 0.5; }
vec2 uvToP(vec2 uv){ return (uv - 0.5) * 2.0 * vec2(aspect(), 1.0); }

vec2 glitchCoord(vec2 p, vec2 gridSize){
  vec2 coord = floor(p / gridSize) * gridSize;
  coord += gridSize * 0.5;
  return coord;
}

/** Probability that a region glitches: brighter scene -> more likely. */
float glitchProb(vec2 p){
  vec2 uv = clamp(pToUv(p), 0.0, 1.0);
  vec3 c = texture2D(tScene, uv).rgb;
  return clamp(dot(c, vec3(.299, .587, .114)) * 1.6, 0.0, 1.0);
}

/** vec3(seed.xy, prob) — the original's GlitchSeed struct, flattened. */
vec3 glitchSeed(vec2 p, float speed, float t){
  float seedTime = floor(t * speed);
  vec2 seed = vec2(1. + mod(seedTime / 100., 100.), 1. + mod(seedTime, 100.)) / 100.;
  seed += p;
  return vec3(seed, glitchProb(p));
}

float shouldApply(vec3 s){
  float v = mix(mix(rnd(s.xy), 1., s.z - .5), 0., (1. - s.z) * .5);
  return floor(v + 0.5); // ES 1.00 has no round()
}

vec4 swapCoords(vec2 seed, vec2 groupSize, vec2 subGrid, vec2 blockSize){
  vec2 r2 = vec2(rnd(seed), rnd(seed + .1));
  vec2 range = subGrid - (blockSize - 1.);
  vec2 coord = floor(r2 * range) / subGrid;
  vec2 bottomLeft = coord * groupSize;
  vec2 realBlockSize = (groupSize / subGrid) * blockSize;
  vec2 topRight = bottomLeft + realBlockSize;
  topRight -= groupSize / 2.;
  bottomLeft -= groupSize / 2.;
  return vec4(bottomLeft, topRight);
}
float isInBlock(vec2 pos, vec4 block){
  vec2 a = sign(pos - block.xy);
  vec2 b = sign(block.zw - pos);
  return min(sign(a.x + a.y + b.x + b.y - 3.), 0.);
}
vec2 moveDiff(vec2 pos, vec4 swapA, vec4 swapB){
  return (swapB.xy - swapA.xy) * isInBlock(pos, swapA);
}
void swapBlocks(inout vec2 xy, vec2 groupSize, vec2 subGrid, vec2 blockSize, vec2 seed, float apply){
  vec2 groupOffset = glitchCoord(xy, groupSize);
  vec2 pos = xy - groupOffset;
  vec4 swapA = swapCoords(seed * groupOffset, groupSize, subGrid, blockSize);
  vec4 swapB = swapCoords(seed * (groupOffset + .1), groupSize, subGrid, blockSize);
  pos += moveDiff(pos, swapA, swapB) * apply;
  pos += moveDiff(pos, swapB, swapA) * apply;
  xy = pos + groupOffset;
}

void glitchSwap(inout vec2 p, float t, float scale){
  float speed = 5.;
  vec3 seed;
  float apply;

  seed = glitchSeed(glitchCoord(p, vec2(.6) * scale), speed, t);
  apply = shouldApply(seed);
  swapBlocks(p, vec2(.6) * scale, vec2(2), vec2(1), seed.xy, apply);

  seed = glitchSeed(glitchCoord(p, vec2(.8) * scale), speed, t);
  apply = shouldApply(seed);
  swapBlocks(p, vec2(.8) * scale, vec2(3), vec2(1), seed.xy, apply);

  vec2 gs = vec2(.2) * scale;
  seed = glitchSeed(glitchCoord(p, gs), speed, t);
  float apply2 = shouldApply(seed);
  swapBlocks(p, gs, vec2(6), vec2(1), seed.xy + 1., apply * apply2);
  swapBlocks(p, gs, vec2(6), vec2(1), seed.xy + 2., apply * apply2);
  swapBlocks(p, gs, vec2(6), vec2(1), seed.xy + 3., apply * apply2);

  gs = vec2(1.2, .2) * scale;
  seed = glitchSeed(glitchCoord(p, gs), speed, t);
  apply = shouldApply(seed);
  swapBlocks(p, gs, vec2(9, 2), vec2(3, 1), seed.xy, apply);
}

void glitchStatic(inout vec2 p, float t, float scale){
  vec2 groupSize = vec2(.5, .125) * scale;
  float grainSize = .2 * scale;
  vec3 a = glitchSeed(glitchCoord(p, groupSize), 5., t);
  a.z *= .5;
  if(shouldApply(a) == 1.){
    vec3 b = glitchSeed(glitchCoord(p, vec2(grainSize)), 5., t);
    vec2 offset = vec2(rnd(b.xy), rnd(b.xy + .1));
    offset = floor(offset * 2. - 1. + 0.5);
    p += offset * 2.0 * scale;
  }
}

void glitchColor(vec2 p, inout vec3 color, float t, float scale){
  vec2 groupSize = vec2(.75, .125) * scale;
  vec3 seed = glitchSeed(glitchCoord(p, groupSize), 5., t);
  seed.z *= .3;
  if(shouldApply(seed) == 1.){
    vec2 co = mod(p, groupSize) / groupSize * vec2(0., 6.);
    float a = max(co.x, co.y);
    color *= min(floor(mod(a, 2.)), 1.) * 3.5;
  }
}

void main(){
  vec2 uv = vUv;

  // Glitch displaces the sampling coordinate before anything else reads it.
  if(uGlitch > 0.001){
    float g = clamp(uGlitch, 0., 1.);
    float t = iTime * 0.35;
    float scale = mix(1.2, 0.35, g); // smaller groups -> busier glitch
    vec2 p = uvToP(uv);
    glitchSwap(p, t, scale);
    glitchStatic(p, t, scale * 0.5);
    uv = pToUv(p);
  }
  if(uPixelate > 0.001){
    float blk = max(mix(1.0, 90.0, clamp(uPixelate, 0., 1.)), 1.0);
    vec2 bs = vec2(blk) / iResolution.xy;
    uv = (floor(uv / bs) + 0.5) * bs;
  }
  vec3 col;
  if(uRgb > 0.001){
    vec2 o = vec2(uRgb * 18.0, 0.0) / iResolution.xy;
    col.r = texture2D(tScene, uv + o).r;
    col.g = texture2D(tScene, uv).g;
    col.b = texture2D(tScene, uv - o).b;
  } else {
    col = texture2D(tScene, uv).rgb;
  }
  if(uEdge > 0.001){
    vec2 t = 1.0 / iResolution.xy;
    vec3 dx = abs(texture2D(tScene, uv + vec2(t.x, 0.)).rgb - texture2D(tScene, uv - vec2(t.x, 0.)).rgb);
    vec3 dy = abs(texture2D(tScene, uv + vec2(0., t.y)).rgb - texture2D(tScene, uv - vec2(0., t.y)).rgb);
    float edge = clamp(length(dx + dy) * 6.0, 0., 1.);
    col = mix(col, vec3(edge), clamp(uEdge, 0., 1.));
  }
  if(uPosterize > 0.001){
    float lv = mix(16.0, 2.0, clamp(uPosterize, 0., 1.));
    col = floor(col * lv + 0.5) / lv;
  }
  if(uScan > 0.001){
    float sl = 0.5 + 0.5 * sin(vUv.y * iResolution.y * 3.14159);
    col *= 1.0 - clamp(uScan, 0., 1.) * (1.0 - sl);
  }

  // Glitch colour banding, applied after shading like the original.
  if(uGlitch > 0.001){
    float g = clamp(uGlitch, 0., 1.);
    glitchColor(uvToP(uv), col, iTime * 0.35, mix(1.2, 0.35, g));
  }

  /* Mosaic Shuffle (Leon Denise): each tile drags the previous frame along a
   * quantised direction, and tiles respawn from the live image at random, so
   * the picture smears into shuffling blocks. Needs the feedback texture. */
  if(uMosaic > 0.001){
    float m = clamp(uMosaic, 0., 1.);
    float unit = 1.0 / iResolution.y;
    float mt = iTime * 10.0;
    float index = floor(mt);
    float mask = hash12(floor(vUv * rnd1(index + 78.) * 32.) + index);
    float a = 6.283 * floor(rnd1(index * 72.) * 4.) / 4.;
    vec2 dir = vec2(cos(a), sin(a));
    vec2 offset = mask * dir * unit * (10.0 * m) * hash12(floor(vUv * 16.));
    vec3 prev = texture2D(tPrev, vUv - offset).rgb;
    // Respawn threshold eases off as the amount rises -> longer smears.
    bool spawn = hash12(floor(vUv * rnd1(index + 78.) * 8.) + index) > mix(0.55, 0.92, m);
    bool cold = dot(prev, prev) < 1e-5; // first frame / just switched on
    col = (spawn || cold) ? col : mix(col, prev, m);
  }

  /* Datamosh: what a video file looks like when the I-frames are cut out and
   * the P-frames are left to apply their motion vectors to whatever happens to
   * be on screen. Blocks drag the previous frame along their own vector and
   * never get corrected, so the picture bleeds and stretches until the next
   * "keyframe" resets it. Needs the feedback texture, like Mosaic. */
  if(uMosh > 0.001){
    float d = clamp(uMosh, 0., 1.);
    // Codec-sized macroblocks. Bigger blocks at low amounts read as a soft
    // drift; small ones at high amounts as the picture coming apart.
    float bs = mix(56.0, 14.0, d);
    vec2 blocks = max(iResolution.xy / bs, vec2(2.0));
    vec2 bid = floor(vUv * blocks);

    // The group of pictures: every so often a keyframe lands and the smear
    // starts over. Without this it washes out to a single colour within
    // seconds, which is a mush rather than a mosh.
    float gop = floor(iTime * mix(0.35, 1.8, d));
    float keyed = hash12(bid * 0.37 + gop * 5.13);

    float ang = 6.2831853 * hash12(bid * 1.7 + gop * 3.1);
    float len = (0.35 + hash12(bid + gop * 13.7)) * d * 0.035;
    vec2 mv = vec2(cos(ang), sin(ang)) * len;

    vec3 prev = texture2D(tPrev, vUv + mv).rgb;
    // Chroma lags luma — the tell that says codec damage rather than a trail.
    float cl = d * 0.02;
    vec3 bleed = vec3(texture2D(tPrev, vUv + mv * 1.0 + vec2(cl, 0.)).r,
                      prev.g,
                      texture2D(tPrev, vUv + mv * 1.0 - vec2(cl, 0.)).b);
    prev = mix(prev, bleed, 0.75);

    // Blocks below the threshold refuse to take the new frame at all: that is
    // a P-frame with no I-frame behind it. The rest re-key from the live image.
    //
    // The ceilings matter more than they look. Push persistence to ~0.99 and
    // the picture is technically still moshing but has bled almost all its
    // light away within a second — each frame is mostly a resample of the last,
    // and repeated resampling diffuses towards the scene mean, which on these
    // shaders is nearly black. Holding it at 0.93 keeps enough of the live
    // image coming through to stay projectable at full amount.
    float keep = step(keyed, mix(0.35, 0.88, d)) * mix(0.5, 0.93, d);
    bool cold2 = dot(prev, prev) < 1e-5;
    col = cold2 ? col : mix(col, prev, keep);
  }

  gl_FragColor = vec4(clamp(col, 0., 1.), 1.);
}
`;

/**
 * Renders the active shader (and an optional overlay shader composited on top)
 * via {@link ShaderLayer}. Per-element + camera uniforms are refreshed every
 * frame from the live audio bands and the global motion/camera rig.
 */
@customElement('shader-ritual-view')
export class ShaderRitualView extends LitElement {
  private renderer!: THREE.WebGLRenderer;
  private camera!: THREE.OrthographicCamera;
  private canvas!: HTMLCanvasElement;

  private errorSink = { error: '' };
  private baseLayer!: ShaderLayer;
  private overlayLayer!: ShaderLayer;
  private baseTarget!: THREE.WebGLRenderTarget;
  private overlayTarget!: THREE.WebGLRenderTarget;
  private compositeScene!: THREE.Scene;
  private compositeUniforms!: Record<string, { value: any }>;
  private overlayShaderId = '';

  // Global post-FX pass (composite -> sceneTarget -> post -> screen).
  private sceneTarget!: THREE.WebGLRenderTarget;
  private postScene!: THREE.Scene;
  private postUniforms!: Record<string, { value: any }>;

  // Mosaic feedback (previous post output) + a plain copy pass to the screen.
  private feedRead!: THREE.WebGLRenderTarget;
  private feedWrite!: THREE.WebGLRenderTarget;
  private copyScene!: THREE.Scene;
  private copyUniforms!: Record<string, { value: any }>;

  // Reduced-resolution pass for the 3D overlay (model + screen capture).
  private modelTarget!: THREE.WebGLRenderTarget;
  private modelBlitScene!: THREE.Scene;
  private modelBlitUniforms!: Record<string, { value: any }>;
  private lastModelQuality = 1;
  private contextLost = false;

  // User-uploaded GLB model overlay (rendered on top with a perspective camera).
  private modelScene!: THREE.Scene;
  private modelCamera!: THREE.PerspectiveCamera;
  private modelHolder: THREE.Group | null = null; // transform group (scale/pos/rot)
  private modelRootObj: THREE.Object3D | null = null; // the loaded gltf scene (centred)
  private modelMats: THREE.Material[] = [];
  private modelBaseScale = 1;
  private modelMeshCount = 0;
  private modelTriCount = 0;
  private modelPhase = 0; // elapsed beats, drives the tempo-locked motion
  private modelRadius = 1; // model-local bounding radius (physics + framing)

  // MeshRitual engine: per-mesh parts + fracture shards + physics.
  private modelParts: Part[] = [];
  private partMap = new Map<string, Part>();
  private fractureGroup: THREE.Group | null = null;
  private modelFragments: Fragment[] = [];
  private fractureMaterials: THREE.MeshStandardMaterial[] = [];
  private fragmentCount = 0;
  private gltfLoader = new GLTFLoader();

  // Physics simulation state.
  private prevBeatVal = 0;
  private lastBeat = 0;
  private imploding = false;
  private beatToggle = false;
  private pulseImplodeAt = 0;
  private physicsWasEnabled = false;
  private readonly IDENTITY = new THREE.Quaternion();
  private tmpVec = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion(); // scratch (avoids per-frame allocation)
  private partsPosed = false; // parts carry an animated pose that needs resetting
  private lastAppliedOpacity = -1; // skip the material opacity loop when unchanged
  private opacityMatCount = -1;

  // Screen capture. Composited as its own full-screen pass rather than as a
  // plane in the 3D scene: a blend mode has to be evaluated against the
  // finished shader image, and inside the overlay scene the only thing behind
  // it is a transparent target, against which screen/multiply/overlay all
  // collapse back to normal. This also keeps the capture at full resolution
  // when the 3D layer is running reduced.
  // Video clip layer. Composited before global post-FX so every filter applies
  // to it, and driven by its own beat clock for slicing.
  private videoSrc!: THREE.WebGLRenderTarget;
  private videoScene!: THREE.Scene;

  // Text layer. The glyphs live in a 2D canvas uploaded only when the words or
  // their layout change; the effects are all uniforms over that one image.
  private textSrc!: THREE.WebGLRenderTarget;
  private textScene!: THREE.Scene;
  private textUniforms!: Record<string, { value: any }>;
  private textCanvas: HTMLCanvasElement | null = null;
  private textCtx: CanvasRenderingContext2D | null = null;
  private textTexture: THREE.CanvasTexture | null = null;
  private textSig = '';
  private textBeat = 0;
  private videoUniforms!: Record<string, { value: any }>;
  private videoTexture: THREE.Texture | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private videoUrl: string | null = null;
  private videoFrameReady = false;
  private videoPlayPending = false;
  private lastVideoUpload = 0;
  private videoBeat = 0;        // elapsed beats on the tempo clock
  private lastSliceTick = -1;   // which trigger window we are in
  private sliceIndex = 0;       // the slice currently being played
  private sliceBag: number[] = []; // shuffled draw order for jump / ladder
  private sliceBagAt = 0;       // how far through that order we are
  private slicePhase = 0;       // 0..1 of a slice: where the cuts fall this pass

  private captureSrc!: THREE.WebGLRenderTarget;
  // Camera FX: the shader lands in camSrc, and the camfx pass reshapes it with
  // the capture feed. Motion is found at low resolution: each new camera frame
  // is compared with the last (camPrev), and the difference piles up in a
  // decaying trail buffer, ping-ponged between trailRead and trailWrite.
  private camSrc!: THREE.WebGLRenderTarget;
  private camPrev!: THREE.WebGLRenderTarget;
  private trailRead!: THREE.WebGLRenderTarget;
  private trailWrite!: THREE.WebGLRenderTarget;
  private camFxUniforms!: Record<string, { value: any }>;
  private camFxScene!: THREE.Scene;
  private motionUniforms!: Record<string, { value: any }>;
  private motionScene!: THREE.Scene;
  private camCopyUniforms!: Record<string, { value: any }>;
  private camCopyScene!: THREE.Scene;
  private motionSeenUpload = 0;
  private captureScene!: THREE.Scene;
  private captureUniforms!: Record<string, { value: any }>;
  private captureTexture: THREE.Texture | null = null;
  private captureVideo: HTMLVideoElement | null = null;
  private _captureStream: MediaStream | null = null;
  private captureFrameReady = false; // a new video frame is waiting to upload
  private lastCaptureUpload = 0;
  // Capture watchdog (see watchCapture).
  private captureLastFrame = 0; // when the capture video last delivered a frame
  private captureFrameCount = 0;
  private captureStallStep = 0;
  private captureWatchAt = 0;
  private captureArm: (() => void) | null = null; // re-arms the frame callback

  private lastFrame = performance.now();
  private animTime = 0;
  private cameraRig = new CameraRig();
  private lastBands: Bands = { low: 0, mid: 0, high: 0, rawLow: 0, rawMid: 0, rawHigh: 0 };

  @property({ type: Object }) config!: ShaderRitualConfig;
  /**
   * This frame's config: the stored one with every audio modulation applied.
   * Everything that draws reads this; only the panel's edits change config.
   */
  private frameConfig: ShaderRitualConfig | null = null;
  private get cfg(): ShaderRitualConfig {
    return this.frameConfig ?? this.config;
  }
  private signals = new SignalEngine();
  /** Shared with every layer: the live audio, and the Text feature's words. */
  private audioData = new Uint8Array(512 * 2 * 4);
  private audioTex = (() => {
    const t = new THREE.DataTexture(this.audioData, 512, 2, THREE.RGBAFormat);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  })();
  private plainCanvas: HTMLCanvasElement | null = null;
  private plainTex: THREE.CanvasTexture | null = null;
  private plainKey = '';

  @property()
  set inputNode(node: AudioNode) {
    this.signals.attach(node);
  }

  static styles = css`
    canvas {
      width: 100% !important;
      height: 100% !important;
      position: absolute;
      inset: 0;
      display: block;
    }
  `;

  getBandData() {
    return this.lastBands;
  }

  /** The live spectrum on the signal editor's log axis, 0..1 per point. */
  getSpectrum(points = 160): number[] | null {
    return this.signals ? this.signals.spectrum(points) : null;
  }

  /** A note or message from Strudel / SuperCollider, for the event signals. */
  pushEvent(ev: LiveEvent) {
    this.signals.push(ev, this.config.audio?.eventOffset || 0);
  }

  /** Hits detected so far, by signal id (counters). */
  getSignalHits(): Record<string, number> {
    return this.signals ? this.signals.hits : {};
  }

  /* ---------------------------- Strobe ---------------------------- */

  private strobeHold = false;
  private strobeFlashAt = -1;
  private strobeHitSeen = -1;
  private strobeHitAt = -1;
  private strobeLevel = 0;
  private strobeScene: THREE.Scene | null = null;
  private strobeMat: THREE.ShaderMaterial | null = null;

  /** One flash now (a pad, a click). */
  strobeFlash() {
    this.strobeFlashAt = performance.now();
  }

  /** Strobe at the free rate while held (the Hold button, the S key). */
  setStrobeHold(on: boolean) {
    this.strobeHold = on;
  }

  /** This frame's flash, 0..1, or 0. */
  private strobeAmount(): number {
    const s = this.config.strobe;
    if (!s) return 0;
    const now = performance.now();
    const len = Math.min(250, Math.max(10, s.length));
    const rate = Math.min(15, Math.max(1, s.rate));
    // A flash is square, with a short tail so it reads as light, not a cut.
    const pulse = (age: number) => (age < 0 ? 0 : age < len ? 1 : Math.max(0, 1 - (age - len) / (len * 0.6)));
    // Hit counting runs always, so switching to Hits does not fire at once.
    const hits = this.signals ? this.signals.hits[s.source] ?? 0 : 0;
    if (this.strobeHitSeen >= 0 && hits > this.strobeHitSeen) this.strobeHitAt = now;
    this.strobeHitSeen = hits;

    let v = pulse(now - this.strobeFlashAt);
    const free = (r: number) => pulse(((now / 1000) % (1 / r)) * 1000);
    if (this.strobeHold) v = Math.max(v, free(rate));
    if (s.on) {
      if (s.drive === 'free') v = Math.max(v, free(rate));
      else if (s.drive === 'tempo') {
        const bpm = this.config.camera?.bpm || 120;
        const period = (60 / bpm) * Math.max(0.25, s.division);
        v = Math.max(v, pulse(((now / 1000) % period) * 1000));
      } else if (s.drive === 'hits') v = Math.max(v, pulse(now - this.strobeHitAt));
      else if (s.drive === 'gate') {
        const lvl = (this.lastBands as any)[s.source] || 0;
        if (lvl > s.threshold) v = Math.max(v, free(rate));
      }
    }
    return v * Math.min(1, Math.max(0, s.intensity));
  }

  /** Draw the flash over everything on screen. */
  private renderStrobe() {
    const a = this.strobeAmount();
    this.strobeLevel = a;
    if (a <= 0.002) return;
    const s = this.config.strobe;
    if (!this.strobeScene) {
      this.strobeMat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color() }, uAmount: { value: 0 } },
        vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: 'uniform vec3 uColor; uniform float uAmount; void main(){ gl_FragColor = vec4(uColor, uAmount); }',
        depthTest: false,
        depthWrite: false,
        transparent: true,
      });
      this.strobeScene = new THREE.Scene();
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.strobeMat);
      quad.frustumCulled = false;
      this.strobeScene.add(quad);
    }
    const m = this.strobeMat!;
    const u = m.uniforms;
    u.uAmount.value = a;
    if (s.style === 'invert') {
      // result = (1 - dst) * a + dst * (1 - a)
      m.blending = THREE.CustomBlending;
      m.blendEquation = THREE.AddEquation;
      m.blendSrc = THREE.OneMinusDstColorFactor;
      m.blendDst = THREE.OneMinusSrcAlphaFactor;
      u.uColor.value.setRGB(a, a, a);
    } else {
      m.blending = THREE.NormalBlending;
      if (s.style === 'black') u.uColor.value.setRGB(0, 0, 0);
      else if (s.style === 'colour') u.uColor.value.set(s.color || '#ffffff');
      else u.uColor.value.setRGB(1, 1, 1);
    }
    m.needsUpdate = true;
    this.renderer.setRenderTarget(null);
    this.renderer.autoClear = false;
    this.renderer.render(this.strobeScene!, this.camera);
    this.renderer.autoClear = true;
  }

  /** The strobe's flash this frame, for the panel's indicator. */
  getStrobeLevel() {
    return this.strobeLevel;
  }

  /** Cut the camera rig to a new framing now. */
  cameraCut() {
    this.cameraRig.cut();
  }

  /** Each signal's level before shaping, for the editor's meters. */
  getSignalLevels(): Record<string, number> {
    return this.signals ? this.signals.levels : {};
  }

  /* ----------------- Live-coding delegates to the base layer -----------------
   * Guarded: baseLayer is only built in firstUpdated(), and the controller's
   * own updated() can reach these before this element has ever rendered. The
   * callers already fall back to the registry's source when they get nothing,
   * so returning undefined is the right answer — throwing here aborts the
   * controller's render and takes the canvas with it.
   */
  getActiveSource() {
    return this.baseLayer?.getActiveSource();
  }
  applySource(buffer: string, image: string) {
    return this.baseLayer?.applySource(buffer, image, this.camera) ?? null;
  }
  resetSource() {
    this.baseLayer?.resetSource(this.camera);
  }
  getUniformSnapshot() {
    return this.baseLayer?.getUniformSnapshot();
  }

  protected firstUpdated() {
    this.canvas = this.shadowRoot!.querySelector('canvas')!;
    this.init();
  }

  updated(changed: Map<string, any>) {
    // The stored config, not last frame's modulated copy of it: this is about
    // the edit that just came in.
    if (changed.has('config')) this.frameConfig = null;
    if (changed.has('config') && this.renderer) {
      if (this.config.activeShader !== this.baseLayer.currentShaderId) {
        this.baseLayer.build(this.config.activeShader);
        this.resize();
        this.baseLayer.renderBufferB(this.camera);
      }
      // Re-apply the internal render resolution when the scale changes.
      if ((this.config.renderScale ?? 1) !== this.lastRenderScale) {
        this.lastRenderScale = this.config.renderScale ?? 1;
        this.resize();
      }
      // Refresh part / fracture visibility on config edits (mode, per-part
      // hide, fracture toggle) instead of recomputing it every frame.
      if (this.modelHolder) this.applyMode();
    }
  }

  private lastRenderScale = 1;

  private init() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.debug.onShaderError = (gl, _program, _vs, fs) => {
      this.errorSink.error = (gl.getShaderInfoLog(fs) || '').trim() || 'Shader compile error';
    };
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const opts = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    };
    this.baseTarget = new THREE.WebGLRenderTarget(1, 1, opts);
    this.overlayTarget = new THREE.WebGLRenderTarget(1, 1, opts);
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, opts);
    // Mosaic feedback: the post pass reads the previous frame from one target
    // while writing the next into the other, then the result is copied out.
    this.feedRead = new THREE.WebGLRenderTarget(1, 1, opts);
    this.feedWrite = new THREE.WebGLRenderTarget(1, 1, opts);
    this.copyUniforms = { tSrc: { value: null } };
    this.copyScene = new THREE.Scene();
    this.copyScene.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.RawShaderMaterial({
          uniforms: this.copyUniforms,
          vertexShader: commonVertex,
          fragmentShader: `
precision highp float;
varying vec2 vUv;
uniform sampler2D tSrc;
void main(){ gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.); }`,
        }),
      ),
    );

    this.initCamFx(opts);

    // Screen capture: the finished image goes into captureSrc, and this pass
    // blends the captured frame over it and writes the result to the screen.
    this.captureSrc = new THREE.WebGLRenderTarget(1, 1, opts);
    this.captureUniforms = {
      tScreen: { value: this.captureSrc.texture },
      tCap: { value: null },
      uOpacity: { value: 1 },
      uBlend: { value: 0 },
      uScale: { value: 1 },
      uPlace: { value: 0 },
      uCapAspect: { value: 16 / 9 },
      uScreenAspect: { value: 16 / 9 },
      uMirror: { value: 0 },
      uCover: { value: 0 },
    };
    this.captureScene = new THREE.Scene();
    this.captureScene.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.RawShaderMaterial({
          uniforms: this.captureUniforms,
          vertexShader: commonVertex,
          fragmentShader: `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScreen;
uniform sampler2D tCap;
uniform float uOpacity;
uniform float uScale;
uniform float uPlace;
uniform float uCapAspect;
uniform float uScreenAspect;
uniform float uMirror;
uniform float uCover;
uniform int uBlend;
${blendGLSL}

void main(){
  vec3 base = texture2D(tScreen, vUv).rgb;

  vec2 cuv;
  float mask;
  if(uPlace < 0.5){
    // Fills the frame, scaled about the centre. Above 1 it crops in; below 1
    // it pulls back and the surround is left as shader.
    cuv = (vUv - 0.5) / max(uScale, 0.001) + 0.5;
    if(uCover > 0.5){
      // A camera is cropped to fill rather than stretched: a face pulled to
      // the projector's shape reads as wrong in a way a shared window does not.
      float r = uScreenAspect / max(uCapAspect, 0.001);
      cuv = (cuv - 0.5) * (r > 1. ? vec2(1., 1. / r) : vec2(r, 1.)) + 0.5;
    }
    mask = step(0., cuv.x) * step(cuv.x, 1.) * step(0., cuv.y) * step(cuv.y, 1.);
  } else {
    // A centred inset at the capture's own aspect, so a 16:9 share is not
    // stretched to whatever the projector happens to be.
    float hh = clamp(uScale * 0.22, 0.03, 0.5);
    float hw = hh * uCapAspect / max(uScreenAspect, 0.001);
    vec2 d = abs(vUv - 0.5);
    mask = step(d.x, hw) * step(d.y, hh);
    cuv = (vUv - 0.5) / vec2(2. * hw, 2. * hh) + 0.5;
  }

  if(uMirror > 0.5) cuv.x = 1. - cuv.x;
  vec3 cap = texture2D(tCap, cuv).rgb;
  vec3 mixed = clamp(blendLayer(base, cap, uBlend), 0., 1.);
  gl_FragColor = vec4(mix(base, mixed, uOpacity * mask), 1.);
}`,
          depthTest: false,
          depthWrite: false,
        }),
      ),
    );

    // Video clip: the shader image goes into videoSrc and this pass blends the
    // clip over it. It runs *before* post-FX — that is the whole point, and the
    // reason it is a separate pass from capture rather than sharing one.
    // Text: sits between the clip and the post filters, so the filters chew on
    // the words as well as the picture. Everything the effects do is a uniform
    // over one uploaded image — see redrawText() for what the channels hold.
    this.textSrc = new THREE.WebGLRenderTarget(1, 1, opts);
    this.textUniforms = {
      tScene: { value: this.textSrc.texture },
      tText: { value: null },
      uOpacity: { value: 1 },
      uBlend: { value: 0 },
      uColor: { value: new THREE.Color(1, 1, 1) },
      uProg: { value: 0 },
      uEffect: { value: 0 },
      uHold: { value: 0 },
      uTime: { value: 0 },
      uOffset: { value: new THREE.Vector2(0, 0) },
    };
    this.textScene = new THREE.Scene();
    this.textScene.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.RawShaderMaterial({
          uniforms: this.textUniforms,
          vertexShader: commonVertex,
          fragmentShader: `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tText;
uniform float uOpacity;
uniform vec3 uColor;
uniform float uProg;
uniform float uEffect;
uniform float uHold;
uniform float uTime;
uniform vec2 uOffset;
uniform int uBlend;
${blendGLSL}

float rndT(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main(){
  vec3 base = texture2D(tScene, vUv).rgb;
  float prog = clamp(uProg, 0.0, 1.0);

  vec2 uv = vUv - uOffset;
  float alpha = 1.0;
  float severity = 0.0;

  // Scroll moves the sampling window rather than the glyphs, so the layout on
  // screen is still exactly the one that was uploaded.
  if(uEffect > 3.5 && uEffect < 4.5) uv.y -= prog * 2.0 - 1.0;

  // Glitch tears whole lines sideways, and settles as the run completes.
  if(uEffect > 4.5){
    severity = 1.0 - smoothstep(0.5, 1.0, prog);
    float ln = floor(uv.y * 28.0);
    float j = rndT(vec2(ln, floor(uTime * 12.0)));
    uv.x += (j - 0.5) * 0.22 * severity * step(0.45, j + severity * 0.4);
  }

  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  vec4 t = texture2D(tText, uv);
  // b is glyph coverage; r is the reveal ramp, flat per character or per word,
  // recovered by dividing out the coverage the antialiasing multiplied in.
  float cov = t.b;
  float order = t.r / max(t.b, 0.004);
  vec3 cov3 = vec3(cov);
  vec3 tint = uColor;

  if(uEffect < 1.5){
    // type / word — same ramp, baked per character or per word on the canvas.
    alpha = 1.0 - smoothstep(prog, prog + 0.008, order);
    // The character at the cursor runs hot. That is what a caret is for, and it
    // costs nothing next to drawing one.
    tint = uColor * (1.0 + smoothstep(prog - 0.025, prog, order) * 1.9);
  } else if(uEffect < 2.5){
    alpha = smoothstep(0.0, 0.22, prog);
  } else if(uEffect < 3.5){
    alpha = smoothstep(uv.x - 0.07, uv.x + 0.07, prog * 1.15);
  } else if(uEffect < 4.5){
    alpha = 1.0;
  } else {
    // Channels split apart while it is torn, and come back together.
    float sp = 0.012 * severity;
    cov3 = vec3(texture2D(tText, uv + vec2(sp, 0.0)).b,
                cov,
                texture2D(tText, uv - vec2(sp, 0.0)).b);
    alpha = 1.0 - step(0.93, rndT(vec2(floor(uv.y * 28.0), floor(uTime * 9.0) + 3.7))) * severity;
  }

  // Unless it is asked to hold, a run clears at the end — otherwise a looping
  // paragraph snaps from full to empty on the restart.
  if(uHold < 0.5) alpha *= 1.0 - smoothstep(0.9, 1.0, prog);

  vec3 a3 = cov3 * (alpha * uOpacity * inside);
  vec3 mixed = clamp(blendLayer(base, tint, uBlend), 0.0, 1.0);
  gl_FragColor = vec4(mix(base, mixed, clamp(a3, 0.0, 1.0)), 1.0);
}`,
        }),
      ),
    );

    this.videoSrc = new THREE.WebGLRenderTarget(1, 1, opts);
    this.videoUniforms = {
      tScene: { value: this.videoSrc.texture },
      tVid: { value: null },
      uOpacity: { value: 1 },
      uBlend: { value: 0 },
      uScale: { value: 1 },
      uFit: { value: 0 },
      uVidAspect: { value: 16 / 9 },
      uScreenAspect: { value: 16 / 9 },
      uSurface: { value: 0 },
      uThresh: { value: 0.35 },
      uSoft: { value: 0.25 },
      uWarp: { value: 0 },
      uTexel: { value: new THREE.Vector2(1 / 1920, 1 / 1080) },
    };
    this.videoScene = new THREE.Scene();
    this.videoScene.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.RawShaderMaterial({
          uniforms: this.videoUniforms,
          vertexShader: commonVertex,
          fragmentShader: `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tVid;
uniform float uOpacity;
uniform float uScale;
uniform float uFit;
uniform float uVidAspect;
uniform float uScreenAspect;
uniform float uSurface;
uniform float uThresh;
uniform float uSoft;
uniform float uWarp;
uniform vec2 uTexel;
uniform int uBlend;
${blendGLSL}

float lumaOf(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }

void main(){
  vec3 base = texture2D(tScene, vUv).rgb;

  // How much of the clip the screen shows, per axis. r < 1 is a clip narrower
  // than the frame; cover fills and crops the long axis, contain fits the
  // whole thing and leaves the shader showing in the bars.
  float r = uVidAspect / max(uScreenAspect, 0.001);
  vec2 sc = vec2(1.0);
  if(uFit < 0.5)      sc = r < 1.0 ? vec2(1.0, r) : vec2(1.0 / r, 1.0);
  else if(uFit < 1.5) sc = r < 1.0 ? vec2(1.0 / r, 1.0) : vec2(1.0, r);
  sc /= max(uScale, 0.01);

  vec2 vuv = (vUv - 0.5) * sc + 0.5;

  // Warp: push the sampling point along the shader image's own gradient, so
  // the clip runs with the form's contours instead of lying flat across them.
  // Four extra taps, so it is skipped entirely at zero.
  if(uWarp > 0.0001){
    float lx = lumaOf(texture2D(tScene, vUv + vec2(uTexel.x, 0.)).rgb)
             - lumaOf(texture2D(tScene, vUv - vec2(uTexel.x, 0.)).rgb);
    float ly = lumaOf(texture2D(tScene, vUv + vec2(0., uTexel.y)).rgb)
             - lumaOf(texture2D(tScene, vUv - vec2(0., uTexel.y)).rgb);
    vuv += vec2(lx, ly) * uWarp;
  }

  float mask = step(0., vuv.x) * step(vuv.x, 1.) * step(0., vuv.y) * step(vuv.y, 1.);

  // Surface: matte the clip into the shader rather than over it. The shader's
  // own luminance is the only shape information available here — there is no
  // depth or id buffer — and for these shaders, which are lit forms on near
  // black, it is a good stand-in for the form itself.
  if(uSurface > 0.5){
    float m = smoothstep(uThresh - uSoft, uThresh + uSoft, lumaOf(base));
    mask *= uSurface > 1.5 ? 1.0 - m : m;
  }

  vec3 clip = texture2D(tVid, vuv).rgb;
  vec3 mixed = clamp(blendLayer(base, clip, uBlend), 0., 1.);
  gl_FragColor = vec4(mix(base, mixed, uOpacity * mask), 1.);
}`,
          depthTest: false,
          depthWrite: false,
        }),
      ),
    );

    // The 3D overlay (model + capture) can render at a fraction of the screen
    // resolution and be blitted up — the big win on large displays.
    this.modelTarget = new THREE.WebGLRenderTarget(1, 1, opts);
    this.modelBlitUniforms = { tModel: { value: this.modelTarget.texture } };
    this.modelBlitScene = new THREE.Scene();
    this.modelBlitScene.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.RawShaderMaterial({
          uniforms: this.modelBlitUniforms,
          vertexShader: commonVertex,
          fragmentShader: `
precision highp float;
varying vec2 vUv;
uniform sampler2D tModel;
void main(){
  vec4 c = texture2D(tModel, vUv);
  if(c.a <= 0.001) discard;
  // Lit materials are encoded to sRGB on the way out, but only when the
  // renderer is drawing to the screen. Into a plain render target they land
  // linear, and this pass is a raw shader that three converts nothing for — so
  // without this the whole 3D layer came out dark at any quality below 1.
  vec3 lo = c.rgb * 12.92;
  vec3 hi = pow(c.rgb, vec3(0.41666)) * 1.055 - 0.055;
  gl_FragColor = vec4(mix(hi, lo, step(c.rgb, vec3(0.0031308))), c.a);
}`,
          transparent: true,
          depthTest: false,
          depthWrite: false,
        }),
      ),
    );

    this.baseLayer = new ShaderLayer(this.renderer, this.errorSink);
    this.overlayLayer = new ShaderLayer(this.renderer, this.errorSink);
    this.baseLayer.build(this.cfg.activeShader);

    // Final composite pass: base + optional overlay -> screen.
    this.compositeUniforms = {
      tBase: { value: this.baseTarget.texture },
      tOverlay: { value: this.overlayTarget.texture },
      uOverlay: { value: 0 },
      uOpacity: { value: 1 },
      uBlend: { value: 0 },
    };
    this.compositeScene = new THREE.Scene();
    this.compositeScene.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.RawShaderMaterial({
          uniforms: this.compositeUniforms,
          vertexShader: commonVertex,
          fragmentShader: compositeShader,
        }),
      ),
    );

    // Global post-FX pass.
    this.postUniforms = {
      tScene: { value: this.sceneTarget.texture },
      tPrev: { value: null },
      iResolution: { value: new THREE.Vector3(1, 1, 1) },
      iTime: { value: 0 },
      uPixelate: { value: 0 },
      uEdge: { value: 0 },
      uPosterize: { value: 0 },
      uRgb: { value: 0 },
      uScan: { value: 0 },
      uGlitch: { value: 0 },
      uMosaic: { value: 0 },
      uMosh: { value: 0 },
    };
    this.postScene = new THREE.Scene();
    this.postScene.add(
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.RawShaderMaterial({
          uniforms: this.postUniforms,
          vertexShader: commonVertex,
          fragmentShader: postShader,
        }),
      ),
    );

    // 3D model overlay (perspective camera + lights).
    this.modelScene = new THREE.Scene();
    this.modelCamera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.modelCamera.position.set(0, 0, 3.2);
    // Camera lives in the scene graph so a camera-attached capture plane renders.
    this.modelScene.add(this.modelCamera);
    const amb = new THREE.AmbientLight(0xffffff, 0.9);
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(2, 3, 4);
    const rim = new THREE.DirectionalLight(0x88aaff, 0.5);
    rim.position.set(-3, -1, -2);
    this.modelScene.add(amb, key, rim);

    // Support Draco- and Meshopt-compressed GLBs (very common in exports).
    // The decoder ships with the app rather than coming off a CDN: a laptop at
    // a venue is routinely offline, and a missing decoder means a Draco model
    // simply never appears.
    const draco = new DRACOLoader();
    draco.setDecoderPath(new URL('draco/', document.baseURI).href);
    this.gltfLoader.setDRACOLoader(draco);
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);

    // A lost GL context (starting a screen share, a GPU switch, waking from
    // sleep) otherwise leaves the canvas dead until a reload. Ride it out and
    // rebuild the render targets when it comes back.
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.resize();
      this.baseLayer.renderBufferB(this.camera);
      this.overlayShaderId = ''; // force the overlay layer to rebuild
      this.lastAppliedOpacity = -1; // re-apply model material state
    });

    this.resize();
    this.baseLayer.renderBufferB(this.camera);
    window.addEventListener('resize', () => this.resize());
    this.renderLoop();
  }

  private resize() {
    if (!this.renderer) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Effective device pixels, scaled by the render-scale knob. Re-read the
    // live devicePixelRatio so moving to an external display (different DPR)
    // recomputes the backing-store size instead of ballooning it.
    const scale = Math.min(1, Math.max(0.25, this.cfg?.renderScale ?? 1));
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio) * scale);
    this.renderer.setSize(w, h);
    const dpr = this.renderer.getPixelRatio();
    const pw = Math.floor(w * dpr);
    const ph = Math.floor(h * dpr);
    this.baseTarget.setSize(pw, ph);
    this.overlayTarget.setSize(pw, ph);
    this.captureSrc.setSize(pw, ph);
    this.camSrc.setSize(pw, ph);
    this.videoSrc.setSize(pw, ph);
    this.textSrc.setSize(pw, ph);
    this.sceneTarget.setSize(pw, ph);
    this.feedRead.setSize(pw, ph);
    this.feedWrite.setSize(pw, ph);
    const mq = Math.min(1, Math.max(0.25, this.cfg?.model?.quality ?? 1));
    this.lastModelQuality = mq;
    this.modelTarget.setSize(Math.max(1, Math.floor(pw * mq)), Math.max(1, Math.floor(ph * mq)));
    this.baseLayer.resize(pw, ph);
    this.overlayLayer.resize(pw, ph);
    (this.postUniforms.iResolution.value as THREE.Vector3).set(pw, ph, 1);
    if (this.modelCamera) {
      this.modelCamera.aspect = w / h;
      this.modelCamera.updateProjectionMatrix();
    }
  }

  /** Load a GLB/GLTF from an ArrayBuffer; centres + normalises it, decomposes
   *  it into parts, and dispatches `parts-changed` for the host UI.
   *  Resolves to '' on success or an error message on failure. */
  loadModel(buffer: ArrayBuffer): Promise<string> {
    return new Promise((resolve) => {
      try {
        this.gltfLoader.parse(
          buffer,
          '',
          (gltf) => {
            try {
              this.disposeModel();
              const root = gltf.scene;

              // Count what actually arrived, and clear the two ways a model
              // loads fine yet never draws.
              let meshes = 0;
              let tris = 0;
              root.traverse((o: any) => {
                if (!o.isMesh || !o.geometry) return;
                meshes++;
                const g = o.geometry;
                const n = g.index ? g.index.count : g.attributes?.position?.count || 0;
                tris += Math.floor(n / 3);
                // A bounding volume that is wrong in the file is enough for
                // three to cull the mesh out of frame. Recompute it — and for a
                // single centred overlay there is nothing to gain by culling at
                // all, so stop doing it.
                g.computeBoundingSphere?.();
                g.computeBoundingBox?.();
                o.frustumCulled = false;
                // Inverted winding is common in exports, and back-face culling
                // then hides the model completely. One overlay model can afford
                // to be double-sided.
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                for (const m of mats) if (m) m.side = THREE.DoubleSide;
              });
              if (!meshes) {
                resolve('No meshes in this file — it may hold only cameras, lights or empty nodes');
                return;
              }
              this.modelMeshCount = meshes;
              this.modelTriCount = tris;

              // Centre at origin and record a normalising base scale (fit ~1.6 units).
              const box = new THREE.Box3().setFromObject(root);
              const center = box.getCenter(new THREE.Vector3());
              const size = box.getSize(new THREE.Vector3());
              const sphere = box.getBoundingSphere(new THREE.Sphere());
              this.modelRadius = Math.max(sphere.radius, 1e-3);
              root.position.sub(center);
              this.modelBaseScale = 1.6 / (Math.max(size.x, size.y, size.z) || 1);

              const holder = new THREE.Group();
              this.modelHolder = holder;
              this.modelRootObj = root;
              holder.add(root);
              this.modelScene.add(holder);

              // Decompose into addressable parts (model already centred at origin).
              this.modelParts = decompose(root, new THREE.Vector3(0, 0, 0));
              this.partMap.clear();
              this.modelMats = [];
              for (const p of this.modelParts) {
                this.partMap.set(p.id, p);
                for (const m of p.materials) this.modelMats.push(m);
              }

              this.dispatchEvent(
                new CustomEvent<PartInfo[]>('parts-changed', {
                  detail: this.modelParts.map((p) => ({ id: p.id, name: p.name })),
                  bubbles: true,
                  composed: true,
                }),
              );

              this.fragmentCount = 0;
              this.syncFracture();
              this.applyMode();
              resolve('');
            } catch (e: any) {
              resolve(e?.message || 'Error placing model');
            }
          },
          (err: any) => resolve(err?.message || 'Could not parse (Draco/KTX2 textures unsupported?)'),
        );
      } catch (e: any) {
        resolve(e?.message || 'Loader error');
      }
    });
  }

  removeModel() {
    this.disposeModel();
  }

  /** What the loaded model actually contains, for the UI. */
  modelInfo(): { meshes: number; tris: number } | null {
    if (!this.modelHolder) return null;
    return { meshes: this.modelMeshCount, tris: this.modelTriCount };
  }

  private disposeModel() {
    if (this.modelHolder) {
      this.modelScene.remove(this.modelHolder);
      this.modelHolder.traverse((o) => {
        const mesh = o as THREE.Mesh;
        mesh.geometry?.dispose?.();
        const m = mesh.material;
        if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => mm.dispose());
      });
    }
    for (const m of this.fractureMaterials) m.dispose();
    this.modelHolder = null;
    this.modelRootObj = null;
    this.modelParts = [];
    this.partMap.clear();
    this.fractureGroup = null;
    this.modelFragments = [];
    this.fractureMaterials = [];
    this.fragmentCount = 0;
    this.modelMats = [];
    this.dispatchEvent(
      new CustomEvent<PartInfo[]>('parts-changed', { detail: [], bubbles: true, composed: true }),
    );
  }

  /** Rebuild fracture fragments when the requested count (or mode) changes. */
  private syncFracture() {
    const holder = this.modelHolder;
    const root = this.modelRootObj;
    if (!holder || !root || !this.modelParts.length) return;
    const want = this.cfg.model.mode === 'fracture'
      ? Math.max(2, Math.round(this.cfg.model.fracture.fragments))
      : 0;
    if (want === this.fragmentCount && (want === 0 || this.fractureGroup)) {
      this.applyMode();
      return;
    }
    // Tear down old fracture group.
    if (this.fractureGroup) {
      holder.remove(this.fractureGroup);
      this.fractureGroup.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      this.fractureGroup = null;
      this.modelFragments = [];
      for (const m of this.fractureMaterials) m.dispose();
      this.fractureMaterials = [];
    }
    if (want > 0) {
      // Reset parts to rest so fracture reads the model at rest, then build in
      // the holder's identity frame (so fragments are captured model-local).
      for (const p of this.modelParts) {
        p.mesh.position.copy(p.basePosition);
        p.mesh.scale.copy(p.baseScale);
        p.mesh.quaternion.copy(p.baseQuaternion);
      }
      const savedPos = holder.position.clone();
      const savedScale = holder.scale.clone();
      const savedRot = holder.rotation.clone();
      holder.position.set(0, 0, 0);
      holder.scale.setScalar(1);
      holder.rotation.set(0, 0, 0);
      holder.updateWorldMatrix(true, true);
      const built = fracture(root, new THREE.Vector3(), want);
      holder.position.copy(savedPos);
      holder.scale.copy(savedScale);
      holder.rotation.copy(savedRot);
      this.fractureGroup = built.group;
      this.modelFragments = built.fragments;
      this.fractureMaterials = built.materials;
      holder.add(this.fractureGroup);
    }
    this.fragmentCount = want;
    this.applyMode();
  }

  /** Show the decomposed parts or the fracture group depending on mode. */
  private applyMode() {
    const md = this.cfg.model;
    const showParts = md.mode !== 'fracture';
    for (const p of this.modelParts) {
      p.mesh.visible = showParts && (md.mode === 'none' || (md.parts[p.id]?.visible ?? true));
    }
    if (this.fractureGroup) this.fractureGroup.visible = !showParts && md.fracture.visible;
  }

  /** 0..1 effective strength of a post-FX filter (band pushes the amount). */
  private fxAmount(name: keyof ShaderRitualConfig['postfx']) {
    const s = this.cfg.postfx?.[name];
    if (!s || !s.on) return 0;
    const bv = s.band === 'none' ? 0 : (this.lastBands as any)[s.band] || 0;
    return Math.min(1.2, s.amount + bv);
  }

  private ensureOverlay() {
    const ov = this.cfg.overlay;
    if (ov.enabled && this.overlayShaderId !== ov.shader) {
      this.overlayShaderId = ov.shader;
      this.overlayLayer.build(ov.shader);
      const dpr = this.renderer.getPixelRatio();
      this.overlayLayer.resize(
        Math.floor(window.innerWidth * dpr),
        Math.floor(window.innerHeight * dpr),
      );
      this.overlayLayer.renderBufferB(this.camera);
    }
  }

  private rafId = 0;

  connectedCallback() {
    super.connectedCallback();
    // Resume the loop after a reconnect (init/firstUpdated only runs once).
    if (this.renderer && !this.rafId) this.rafId = requestAnimationFrame(this.renderLoop);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private renderLoop = () => {
    this.rafId = requestAnimationFrame(this.renderLoop);
    if (!this.renderer || this.contextLost) return;

    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (this.captureVideo) this.watchCapture(now);

    this.frameConfig = null;
    if (this.signals) {
      // Every band is a signal now, Low / Mid / High included.
      const b: Bands = { low: 0, mid: 0, high: 0, rawLow: 0, rawMid: 0, rawHigh: 0 };
      this.signals.update(this.config.audio?.signals || [], dt, b);
      b.rawLow = this.signals.levels.low ?? 0;
      b.rawMid = this.signals.levels.mid ?? 0;
      b.rawHigh = this.signals.levels.high ?? 0;
      this.lastBands = b;
    }
    if (this.signals.listening) {
      this.signals.fillAudioTexture(this.audioData, 512);
      this.audioTex.needsUpdate = true;
    }
    // Then the modulations, for everything below to read.
    this.frameConfig = applyModulation(this.config, this.config.audio?.mods || [], this.lastBands);

    // Audio-gated animation clock + shared camera rig.
    const m = this.cfg.motion;
    const energy = Math.max(this.lastBands.low, this.lastBands.mid, this.lastBands.high);
    const speed = m && m.audioGated ? m.idle + energy * m.gain : 1;
    const motionDt = dt * speed;
    this.animTime += motionDt;
    const time = this.animTime;
    const cam = this.cameraRig.update(motionDt, time, this.cfg.camera, this.lastBands);

    // Work out which optional passes are actually needed this frame. When the
    // overlay is off and every post-FX filter is idle (the common case), we
    // skip the composite + post passes entirely and draw the base image
    // straight to the screen — 2 full-screen passes instead of 4.
    const ov = this.cfg.overlay;
    const px = this.fxAmount('pixelate');
    const ed = this.fxAmount('edge');
    const po = this.fxAmount('posterize');
    const rg = this.fxAmount('rgbShift');
    const sc = this.fxAmount('scanlines');
    const gl = this.fxAmount('glitch');
    const mo = this.fxAmount('mosaic');
    const dm = this.fxAmount('datamosh');
    const anyPost = px + ed + po + rg + sc + gl + mo + dm > 0.001;
    const needComposite = ov.enabled;

    const baseDef = getShader(this.cfg.activeShader);
    const baseCfg = this.cfg.shaders[baseDef.id]?.elements || {};
    this.baseLayer.setUniforms(time, cam, this.lastBands, baseCfg);

    // Hand the clip to the shader itself, so a shader that maps video onto its
    // own geometry can do so. Deliberately not gated on video.visible: turning
    // the full-screen layer off is exactly how you get the clip *only* on the
    // geometry, which is the point.
    const vEl = this.videoEl;
    const vAspect = vEl && vEl.videoHeight > 0 ? vEl.videoWidth / vEl.videoHeight : 16 / 9;
    this.baseLayer.setVideo(this.videoTexture || null, vAspect);
    const capMirror = captureMirrored(this.cfg);
    const cAspect = this.captureAspect();
    this.baseLayer.setCapture(this.captureTexture || null, cAspect, capMirror);
    const plain = this.plainText();
    this.baseLayer.setShared(this.audioTex, plain);

    // Screen capture is composited last, and it needs the finished image as a
    // texture to blend against — so while it is up, every pass that would
    // normally end at the screen ends in captureSrc instead. Decided here
    // because it changes the destination of all of them.
    const mdl = this.cfg.model;
    const capOn = !!this.captureTexture && !!mdl?.capture?.visible && mdl.capture.opacity > 0;
    const outRT = capOn ? this.captureSrc : (null as any);

    // The clip sits between the shader and post-FX, so post applies to it.
    // afterVideo is where the clip pass writes; beforeVideo is where the
    // shader has to land so the clip pass has something to read.
    // The text layer sits between the clip and post-FX for the same reason, so
    // the chain is: shader -> clip -> text -> post -> capture -> model, and
    // each stage lands wherever the next one is going to read from.
    const vcfg = this.cfg.video;
    const tcfg = this.cfg.text;
    const vidOn = !!this.videoTexture && !!vcfg?.visible && vcfg.opacity > 0;
    const txtOn = !!tcfg?.visible && tcfg.opacity > 0 && !!tcfg.content.trim();
    const afterText = anyPost ? this.sceneTarget : outRT;
    const afterVideo = txtOn ? this.textSrc : afterText;
    const beforeVideo = vidOn ? this.videoSrc : afterVideo;
    if (this.videoEl) this.driveVideo(dt, this.lastBands);

    // Camera FX come first after the shader, so everything downstream treats
    // the reshaped image as the shader's own.
    const cf = this.camFxAmounts();
    const camFxOn = !!this.captureTexture && cf.sil + cf.disp + cf.col + cf.trail > 0.001;
    const shaderOut = camFxOn ? this.camSrc : beforeVideo;

    if (!needComposite && !anyPost) {
      // Fast path: base image straight out.
      this.baseLayer.render(this.camera, shaderOut);
    } else if (!needComposite) {
      // Post only: base -> post -> out.
      this.baseLayer.render(this.camera, shaderOut);
    } else {
      // Overlay compositing needed: base + overlay -> composite.
      this.baseLayer.render(this.camera, this.baseTarget);
      this.compositeUniforms.uOverlay.value = 1;
      this.ensureOverlay();
      const ovDef = getShader(ov.shader);
      const ovCfg = this.cfg.shaders[ovDef.id]?.elements || {};
      this.overlayLayer.setUniforms(time, cam, this.lastBands, ovCfg);
      this.overlayLayer.setVideo(this.videoTexture || null, vAspect);
      this.overlayLayer.setCapture(this.captureTexture || null, cAspect, capMirror);
      this.overlayLayer.setShared(this.audioTex, plain);
      this.overlayLayer.render(this.camera, this.overlayTarget);
      this.compositeUniforms.uOpacity.value = ov.opacity;
      this.compositeUniforms.uBlend.value = BLEND_INDEX[ov.blend] ?? 0;
      // Composite -> sceneTarget (if post follows) or straight to screen.
      this.renderer.setRenderTarget(shaderOut);
      this.renderer.render(this.compositeScene, this.camera);
    }

    if (camFxOn) {
      this.renderCamFx(dt, time, cf, cAspect, capMirror);
      this.renderer.setRenderTarget(beforeVideo);
      this.renderer.render(this.camFxScene, this.camera);
    } else if (this.trailRead) {
      this.motionSeenUpload = 0;
    }

    // Clip over the shader, before post-FX picks the result up.
    if (vidOn) {
      this.applyVideo();
      this.renderer.setRenderTarget(afterVideo);
      this.renderer.render(this.videoScene, this.camera);
    }

    // Words over that, still before post-FX.
    if (txtOn) {
      const size = this.renderer.getSize(new THREE.Vector2());
      this.applyText(dt, this.lastBands, size.x, size.y);
      this.renderer.setRenderTarget(afterText);
      this.renderer.render(this.textScene, this.camera);
    }

    // Global post-FX -> screen (only when a filter is active).
    if (anyPost) {
      this.postUniforms.uPixelate.value = px;
      this.postUniforms.uEdge.value = ed;
      this.postUniforms.uPosterize.value = po;
      this.postUniforms.uRgb.value = rg;
      this.postUniforms.uScan.value = sc;
      this.postUniforms.uGlitch.value = gl;
      this.postUniforms.uMosaic.value = mo;
      this.postUniforms.uMosh.value = dm;
      this.postUniforms.iTime.value = time;

      if (mo > 0.001 || dm > 0.001) {
        // Mosaic and datamosh need the previous post output: render into the
        // write target,
        // copy that to the screen, then swap so it becomes next frame's source.
        this.postUniforms.tPrev.value = this.feedRead.texture;
        this.renderer.setRenderTarget(this.feedWrite);
        this.renderer.render(this.postScene, this.camera);
        this.renderer.setRenderTarget(outRT);
        this.copyUniforms.tSrc.value = this.feedWrite.texture;
        this.renderer.render(this.copyScene, this.camera);
        const tmp = this.feedRead;
        this.feedRead = this.feedWrite;
        this.feedWrite = tmp;
      } else {
        this.renderer.setRenderTarget(outRT);
        this.renderer.render(this.postScene, this.camera);
      }
    }

    // Capture over the finished image, in its own blend mode, at full
    // resolution regardless of what the 3D layer is running at. The model
    // overlay draws on top of this.
    if (capOn) {
      this.applyCapture(this.lastBands);
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.captureScene, this.camera);
    }

    // 3D overlay scene, drawn on top of the post-processed image and on top of
    // the capture layer. Only the uploaded model lives here now — capture is
    // its own full-screen pass — and all per-frame work is skipped without one.
    const md = this.cfg.model;
    const modelUp = !!this.modelHolder && !!md && md.visible && md.opacity > 0.004;

    if (modelUp) {
      // Rebuild fracture shards if the mode / fragment count changed — or if
      // the group went missing while the count still matches (a config sync or
      // a reload can leave the two out of step, which would render nothing).
      const wantFrag = md.mode === 'fracture' ? Math.max(2, Math.round(md.fracture.fragments)) : 0;
      if (wantFrag !== this.fragmentCount || (wantFrag > 0 && !this.fractureGroup)) {
        this.syncFracture();
      }

      const physicsActive =
        md.mode === 'fracture' && md.fracture.physics.enabled && !!this.fractureGroup;
      // Reset shards to rest the first frame physics is switched on.
      if (physicsActive && !this.physicsWasEnabled) this.reset();
      this.physicsWasEnabled = md.mode === 'fracture' && md.fracture.physics.enabled;

      this.modelHolder.visible = true;
      this.modelHolder.scale.setScalar(md.scale * this.modelBaseScale);
      if (physicsActive) {
        // Physics needs a still, upright frame so gravity stays "down".
        this.modelHolder.position.set(md.posX, md.posY, md.posZ);
        this.modelHolder.rotation.set(0, 0, 0);
      } else {
        // The Movement dropdown is what decides whether the model moves; the
        // BPM field only sets the rate, falling back to the global camera tempo
        // so choosing a movement does something without a second setting.
        // Real time, not the audio-gated clock: a tempo the user typed should
        // run at that tempo whether or not audio is coming in.
        const beat = md.bpm > 0 ? md.bpm : this.cfg.camera?.bpm || 120;
        if (md.motion !== 'none') this.modelPhase += dt * (beat / 60); // beats
        this.applyModelMotion(md);
      }

      // Opacity applies to every part / fragment material — only re-applied when
      // it (or the active material set) actually changes, not every frame.
      const allMats = this.fractureGroup && md.mode === 'fracture' ? this.fractureMaterials : this.modelMats;
      if (md.opacity !== this.lastAppliedOpacity || allMats.length !== this.opacityMatCount) {
        for (const mat of allMats) {
          (mat as any).transparent = md.opacity < 0.999;
          (mat as any).opacity = md.opacity;
          (mat as any).depthWrite = md.opacity > 0.99;
        }
        this.lastAppliedOpacity = md.opacity;
        this.opacityMatCount = allMats.length;
      }

      if (md.mode === 'parts') {
        this.animateParts(this.lastBands, motionDt);
        this.partsPosed = true;
      } else if (md.mode === 'fracture') {
        if (physicsActive) {
          this.detectBeat(this.lastBands);
          if (this.pulseImplodeAt && now >= this.pulseImplodeAt) {
            this.implode();
            this.pulseImplodeAt = 0;
          }
          this.animateFracturePhysics(this.lastBands, dt);
        } else {
          this.animateFracture(this.lastBands, motionDt);
        }
      } else if (this.partsPosed) {
        // Left Parts mode: animateParts had been rewriting each mesh every
        // frame, so without this they stay frozen in their last pose and the
        // model looks stuck / deformed.
        for (const p of this.modelParts) {
          p.mesh.position.copy(p.basePosition);
          p.mesh.scale.copy(p.baseScale);
          p.mesh.quaternion.copy(p.baseQuaternion);
          for (const m of p.materials) m.emissiveIntensity = 0;
        }
        this.partsPosed = false;
      }

    } else if (this.modelHolder) {
      this.modelHolder.visible = false;
    }

    if (modelUp) {
      const mq = Math.min(1, Math.max(0.25, md?.quality ?? 1));
      if (mq !== this.lastModelQuality) this.resize();

      if (mq >= 0.999) {
        // Full resolution: draw straight over the screen image.
        this.renderer.autoClear = false;
        this.renderer.clearDepth();
        this.renderer.render(this.modelScene, this.modelCamera);
        this.renderer.autoClear = true;
      } else {
        // Reduced resolution: render the 3D layer to its own transparent
        // target, then blit it over the screen (cheap on large displays).
        const prevAlpha = this.renderer.getClearAlpha();
        this.renderer.setClearAlpha(0);
        this.renderer.setRenderTarget(this.modelTarget);
        this.renderer.clear(true, true, false);
        this.renderer.render(this.modelScene, this.modelCamera);
        this.renderer.setRenderTarget(null);
        this.renderer.setClearAlpha(prevAlpha);

        this.renderer.autoClear = false;
        this.renderer.render(this.modelBlitScene, this.camera);
        this.renderer.autoClear = true;
      }
    }

    // Last of all: the strobe, over the picture, the capture and the model.
    this.renderStrobe();
  };

  /* ----------------------- Model animation ----------------------- */

  /**
   * Tempo-locked model movement. `modelPhase` counts elapsed beats, so every
   * mode lands on the beat: a quarter turn, one full bob, one swing.
   */
  private applyModelMotion(md: ShaderRitualConfig['model']) {
    const h = this.modelHolder!;
    const p = this.modelPhase;
    const amt = md.motionAmount ?? 1;

    h.position.set(md.posX, md.posY, md.posZ);
    h.rotation.set(0, 0, 0);

    switch (md.motion) {
      case 'none':
        break; // held at rest — position/rotation already reset above
      case 'bob':
        // Floats up and down, one cycle every two beats, with a soft nod.
        h.position.y += Math.sin(p * Math.PI) * 0.35 * amt;
        h.rotation.x = Math.sin(p * Math.PI + 1.2) * 0.12 * amt;
        h.rotation.y = p * Math.PI * 0.12; // slow drift so it never reads static
        break;
      case 'sway':
        // Pendulum rock, like a hanging sign.
        h.rotation.z = Math.sin(p * Math.PI) * 0.45 * amt;
        h.position.x += Math.sin(p * Math.PI) * 0.25 * amt;
        break;
      case 'orbit': {
        // Circles the frame, keeping the same face toward the centre.
        const a = p * Math.PI * 0.5;
        h.position.x += Math.cos(a) * 0.6 * amt;
        h.position.z += Math.sin(a) * 0.6 * amt;
        h.rotation.y = -a;
        break;
      }
      case 'tumble':
        // Off-axis rotation on all three axes at unrelated rates.
        h.rotation.x = p * Math.PI * 0.31;
        h.rotation.y = p * Math.PI * 0.5;
        h.rotation.z = p * Math.PI * 0.17;
        break;
      case 'spin':
      default:
        h.rotation.y = p * Math.PI * 0.5; // a quarter turn per beat
        break;
    }
  }

  private animateParts(bands: Bands, dt: number) {
    const k = this.modelRadius;
    for (const part of this.modelParts) {
      const s = this.cfg.model.parts[part.id];
      if (!part.mesh.visible) continue;

      part.mesh.position.copy(part.basePosition);
      part.mesh.scale.copy(part.baseScale);
      part.mesh.quaternion.copy(part.baseQuaternion);
      for (const m of part.materials) m.emissiveIntensity = 0;

      const v = !s || s.band === 'none' ? 0 : ((bands as any)[s.band] || 0) * s.amount;
      if (v <= 0 && s?.target !== 'rotate') continue;

      switch (s?.target) {
        case 'scale':
          part.mesh.scale.copy(part.baseScale).multiplyScalar(1 + v);
          break;
        case 'explode':
          part.mesh.position.copy(part.basePosition).addScaledVector(part.explodeDir, v * k * 0.6);
          break;
        case 'emissive':
          for (const m of part.materials) m.emissiveIntensity = v * 2.5;
          break;
        case 'rotate':
          part.spin += v * dt * 4;
          part.mesh.quaternion.copy(part.baseQuaternion);
          part.mesh.rotateY(part.spin);
          break;
      }
    }
  }

  private animateFracture(bands: Bands, dt: number) {
    if (!this.fractureGroup) return;
    const f = this.cfg.model.fracture;
    const k = this.modelRadius;
    const val = (b: string, amt: number) => (b === 'none' ? 0 : (bands as any)[b] * amt);

    for (const frag of this.modelFragments) {
      const explodeBand = f.distribute ? frag.band : f.explodeBand;
      const scaleBand = f.distribute ? frag.band : f.scaleBand;

      const ex = val(explodeBand, f.explodeAmount);
      const sc = val(scaleBand, f.scaleAmount);
      const sp = val(f.spinBand, f.spinAmount);

      frag.mesh.position.copy(frag.base).addScaledVector(frag.dir, ex * k * (0.6 + frag.phase * 0.8));
      frag.mesh.scale.setScalar(1 + sc);
      frag.spin += sp * dt * (2 + frag.phase * 3);
      frag.mesh.quaternion.setFromAxisAngle(frag.axis, frag.spin);
    }
    // Fragments keep their original colour — no audio-reactive emissive glow.
  }

  /* --------------------------- Physics --------------------------- */

  /** Fire an action on the rising edge of the trigger band past its threshold. */
  private detectBeat(bands: Bands) {
    const p = this.cfg.model.fracture.physics;
    const v = (bands as any)[p.beatBand] ?? 0;
    const now = performance.now();
    if (v > p.beatThreshold && this.prevBeatVal <= p.beatThreshold && now - this.lastBeat > 120) {
      this.lastBeat = now;
      switch (p.beatAction) {
        case 'burst':
          this.burst();
          break;
        case 'implode':
          this.implode();
          break;
        case 'pulse':
          this.burst();
          this.pulseImplodeAt = now + 350;
          break;
        case 'alternate':
          this.beatToggle = !this.beatToggle;
          this.beatToggle ? this.burst() : this.implode();
          break;
      }
    }
    this.prevBeatVal = v;
  }

  /** Launch every fragment outward + upward with random tumble. */
  burst() {
    if (!this.modelFragments.length) return;
    const p = this.cfg.model.fracture.physics;
    const r = this.modelRadius;
    this.imploding = false;
    for (const f of this.modelFragments) {
      f.resting = false;
      const lateral = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.3, Math.random() - 0.5).multiplyScalar(0.5 * r);
      f.vel.copy(f.dir).multiplyScalar(p.burstStrength * r * (1.2 + f.phase)).add(lateral);
      f.vel.y += p.burstStrength * r * 0.8;
      f.angVel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(p.spin * (1 + f.phase) * 3);
    }
  }

  /** Spring every fragment back toward its rest position. */
  implode() {
    if (!this.modelFragments.length) return;
    this.imploding = true;
    for (const f of this.modelFragments) f.resting = false;
  }

  /** Instantly snap all fragments back to rest. */
  reset() {
    this.imploding = false;
    this.pulseImplodeAt = 0;
    for (const f of this.modelFragments) {
      f.mesh.position.copy(f.base);
      f.mesh.quaternion.copy(this.IDENTITY);
      f.mesh.scale.setScalar(1);
      f.vel.set(0, 0, 0);
      f.angVel.set(0, 0, 0);
      f.resting = true;
    }
  }

  private animateFracturePhysics(bands: Bands, dt: number) {
    if (!this.fractureGroup) return;
    const f2 = this.cfg.model.fracture;
    const p = f2.physics;
    const r = this.modelRadius;
    const g = p.gravity * r * 3.0;
    const floorY = -r;
    const val = (b: string, amt: number) => (b === 'none' ? 0 : (bands as any)[b] * amt);

    let active = 0;

    for (const f of this.modelFragments) {
      // Scale stays audio-reactive even while the body simulates.
      const scaleBand = f2.distribute ? f.band : f2.scaleBand;
      const sc = val(scaleBand, f2.scaleAmount);
      f.mesh.scale.setScalar(1 + sc);

      if (f.resting && !this.imploding) continue;
      active++;

      if (this.imploding) {
        this.tmpVec.copy(f.base).sub(f.mesh.position);
        f.vel.addScaledVector(this.tmpVec, p.implodeStrength * dt);
        f.vel.multiplyScalar(Math.max(0, 1 - 4 * dt));
        f.mesh.position.addScaledVector(f.vel, dt);
        f.mesh.quaternion.slerp(this.IDENTITY, Math.min(1, 6 * dt));
        f.angVel.multiplyScalar(Math.max(0, 1 - 6 * dt));
        if (this.tmpVec.length() < 0.02 * r && f.vel.length() < 0.05 * r) {
          f.mesh.position.copy(f.base);
          f.mesh.quaternion.copy(this.IDENTITY);
          f.vel.set(0, 0, 0);
          f.angVel.set(0, 0, 0);
          f.resting = true;
        }
      } else {
        f.vel.y -= g * dt;
        f.vel.multiplyScalar(Math.max(0, 1 - 0.2 * dt)); // mild air drag
        f.mesh.position.addScaledVector(f.vel, dt);

        const sp = f.angVel.length();
        if (sp > 1e-5) {
          this.tmpQuat.setFromAxisAngle(this.tmpVec.copy(f.angVel).normalize(), sp * dt);
          f.mesh.quaternion.premultiply(this.tmpQuat);
        }

        if (p.floor && f.mesh.position.y < floorY) {
          f.mesh.position.y = floorY;
          f.vel.y *= -p.restitution;
          f.vel.x *= 0.78;
          f.vel.z *= 0.78;
          f.angVel.multiplyScalar(0.78);
          if (Math.abs(f.vel.y) < 0.05 * r) f.vel.y = 0;
          if (f.vel.lengthSq() < (0.01 * r) * (0.01 * r)) {
            f.vel.set(0, 0, 0);
            f.angVel.multiplyScalar(0.5);
            f.resting = true;
          }
        }
      }
    }

    if (this.imploding && active === 0) this.imploding = false;
  }

  /* ------------------------- Video clip -------------------------- */

  /**
   * Load a clip. The file is handed to the video element as an object URL, not
   * read into an ArrayBuffer: the browser then streams it off disk, so the cost
   * is independent of file size and a multi-gigabyte clip is no different from
   * a small one. Reading it into memory — which is how the GLB path works — is
   * what would put a ceiling on this.
   */
  async setVideoFile(file: File): Promise<string> {
    this.clearVideo();
    const url = URL.createObjectURL(file);
    this.videoUrl = url;
    const v = document.createElement('video');
    v.muted = true;            // the audio rig is the analyser's, not the clip's
    v.playsInline = true;
    v.loop = this.cfg?.video?.loop ?? true;
    v.preload = 'auto';
    v.src = url;
    // Deliberately NOT published to this.videoEl yet. The render loop drives
    // whatever is in there every frame, and driving an element that is still
    // loading means play() races the load and the metadata events never land.

    // Bounded. A container the browser will neither decode nor reject fires
    // neither event, and without a deadline the caller waits on it forever —
    // the panel sits on "Loading…" with no way back.
    const ok = await new Promise<string>((resolve) => {
      let settled = false;
      const done = (err: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        v.removeEventListener('loadedmetadata', onOk);
        v.removeEventListener('error', onErr);
        resolve(err);
      };
      const onOk = () => done('');
      const onErr = () =>
        done(v.error?.message || 'Could not decode this file — try H.264 MP4 or WebM');
      const timer = setTimeout(
        () => done('Timed out reading this file — the browser may not support its codec'),
        20000,
      );
      v.addEventListener('loadedmetadata', onOk);
      v.addEventListener('error', onErr);
      // Metadata can already be in before the listeners attach on a fast local
      // file, and loadedmetadata does not re-fire for a late subscriber.
      if (v.readyState >= 1) done('');
    });
    if (ok) {
      URL.revokeObjectURL(url);
      this.videoUrl = null;
      return ok;
    }

    await this.resolveDuration(v);
    this.videoEl = v;   // loaded and measured: safe for the render loop now

    try {
      if (this.cfg?.video?.playing !== false) await v.play();
    } catch (e) {}

    // Same throttled-upload trick as capture: Three re-uploads a VideoTexture
    // on every render by default, which for a full-resolution clip is the most
    // expensive thing in the frame.
    const tex = new THREE.VideoTexture(v);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    this.videoTexture = tex;
    this.videoUniforms.tVid.value = tex;

    const anyV = v as any;
    const hasRvfc = typeof anyV.requestVideoFrameCallback === 'function';
    this.videoFrameReady = !hasRvfc;
    if (hasRvfc) {
      const onFrame = () => {
        if (this.videoEl !== v) return; // clip replaced
        this.videoFrameReady = true;
        anyV.requestVideoFrameCallback(onFrame);
      };
      anyV.requestVideoFrameCallback(onFrame);
    }
    (tex as any).update = () => {
      if (v.readyState < v.HAVE_CURRENT_DATA) return;
      if (hasRvfc && !this.videoFrameReady) return;
      const fps = Math.min(60, Math.max(1, this.cfg?.video?.fps || 30));
      const nowMs = performance.now();
      if (nowMs - this.lastVideoUpload < 1000 / fps) return;
      this.lastVideoUpload = nowMs;
      this.videoFrameReady = false;
      tex.needsUpdate = true;
    };
    return '';
  }

  /**
   * Some containers carry no duration in their header and report Infinity
   * until the playhead has actually been to the end — everything MediaRecorder
   * writes, and plenty of WebM in the wild. Beat slicing needs a real duration,
   * so it is forced out once here rather than failing silently later. MP4
   * carries it in the moov atom, so this costs nothing for the common case.
   */
  private async resolveDuration(v: HTMLVideoElement): Promise<void> {
    if (isFinite(v.duration) && v.duration > 0) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(poll);
        v.removeEventListener('durationchange', onChange);
        resolve();
      };
      const onChange = () => {
        if (isFinite(v.duration) && v.duration > 0) finish();
      };
      const timer = setTimeout(finish, 2000);
      // Polled too, for the same reason the metadata wait is.
      const poll = setInterval(onChange, 100);
      v.addEventListener('durationchange', onChange);
      try {
        v.currentTime = 1e7; // seeks to the end, which is what publishes it
      } catch (e) {
        finish();
      }
    });
    try {
      v.currentTime = 0;
    } catch (e) {}
  }

  clearVideo() {
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.removeAttribute('src');
      this.videoEl.load();
      this.videoEl = null;
    }
    if (this.videoTexture) {
      this.videoTexture.dispose();
      this.videoTexture = null;
    }
    if (this.videoUrl) {
      // Without this the browser keeps the whole file alive for the life of
      // the document, which for a 4 GB clip matters.
      URL.revokeObjectURL(this.videoUrl);
      this.videoUrl = null;
    }
    if (this.videoUniforms) this.videoUniforms.tVid.value = null;
    this.lastSliceTick = -1;
    this.sliceIndex = 0;
    this.sliceBag = [];
    this.sliceBagAt = 0;
    this.slicePhase = 0;
    this.videoPlayPending = false;
  }

  /** Duration / dimensions for the UI, or null when nothing is loaded. */
  videoInfo(): { duration: number; width: number; height: number } | null {
    const v = this.videoEl;
    if (!v) return null;
    return {
      duration: isFinite(v.duration) ? v.duration : 0,
      width: v.videoWidth,
      height: v.videoHeight,
    };
  }

  /**
   * Per-frame clip driving: playback rate from a band, and the beat-locked
   * slice trigger.
   *
   * The beat clock runs on real time rather than the audio-gated animation
   * clock, for the same reason the model's movement does — a tempo the user
   * typed should run at that tempo whether or not sound is coming in.
   */
  private driveVideo(dt: number, bands: Bands) {
    const v = this.videoEl;
    const cfg = this.cfg.video;
    if (!v || !cfg) return;

    // One play() attempt in flight at a time. A clip that cannot start — no
    // decodable frames, autoplay refused — otherwise gets a fresh rejected
    // promise every frame, which is enough on its own to wedge the tab.
    if (cfg.playing && v.paused && !this.videoPlayPending) {
      this.videoPlayPending = true;
      v.play()
        .catch(() => {})
        .then(() => {
          this.videoPlayPending = false;
        });
    } else if (!cfg.playing && !v.paused) {
      v.pause();
    }
    if (v.loop !== cfg.loop) v.loop = cfg.loop;

    // Rate. Browsers refuse rates outside roughly 0.06..16 and behave badly at
    // the extremes, so this is clamped well inside that.
    const band = cfg.speedBand !== 'none' ? (bands as any)[cfg.speedBand] || 0 : 0;
    const rate = Math.min(4, Math.max(0.1, (cfg.speed || 1) + band * (cfg.speedAmount || 0)));
    if (Math.abs(v.playbackRate - rate) > 0.01) {
      try {
        v.playbackRate = rate;
      } catch (e) {}
    }

    // The beat clock keeps running even with the auto trigger off, so turning
    // it on lands on the next division rather than wherever the phase happens
    // to be — and hand-fired triggers do not disturb it.
    const bpm = this.cfg.camera?.bpm > 0 ? this.cfg.camera.bpm : 120;
    this.videoBeat += dt * (bpm / 60);
    const div = Math.max(0.0625, cfg.sliceDiv || 1);
    const tick = Math.floor(this.videoBeat / div);
    const crossed = tick !== this.lastSliceTick;
    this.lastSliceTick = tick;

    if (cfg.sliceMode === 'off' || !crossed) return;
    this.videoTrigger(cfg.sliceMode, true);
  }

  /**
   * Draw the next slice from a shuffled bag. A pass plays every slice exactly
   * once, and the order is reshuffled the moment the bag runs dry — so the clip
   * keeps covering all of itself without settling into one fixed sequence, and
   * the next time round it comes out in a different order.
   *
   * `avoidRepeat` stops a pass opening on the slice the previous one closed
   * with: back to back, the same slice twice reads as a trigger that missed
   * rather than as a new figure. Jump leaves that off — an occasional double is
   * part of its character; Ladder, which is meant to read as a walk, does not.
   */
  private nextBagSlice(n: number, avoidRepeat: boolean): number {
    if (this.sliceBag.length !== n || this.sliceBagAt >= this.sliceBag.length) {
      const last = this.sliceBag.length
        ? this.sliceBag[this.sliceBag.length - 1]
        : -1;
      const bag: number[] = [];
      for (let i = 0; i < n; i++) bag.push(i);
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const t = bag[i];
        bag[i] = bag[j];
        bag[j] = t;
      }
      if (avoidRepeat && n > 1 && bag[0] === last) {
        const t = bag[0];
        bag[0] = bag[n - 1];
        bag[n - 1] = t;
      }
      this.sliceBag = bag;
      this.sliceBagAt = 0;
      // Move the cuts too. Shuffling the order alone replays the same handful
      // of fragments forever — only their sequence changes, which after a loop
      // or two reads as the same thing again. Sliding the grid means each pass
      // is cut out of different material.
      this.slicePhase = Math.random();
    }
    return this.sliceBag[this.sliceBagAt++];
  }

  /**
   * Where slice `i` starts, in seconds. The grid is offset by the pass's drift
   * and wraps at the end of the clip — the material is continuous, so a slice
   * that runs off the end simply picks up again at the top.
   */
  private sliceStart(i: number, n: number, dur: number): number {
    const len = dur / n;
    return ((i * len + this.sliceOffset(len)) % dur + dur) % dur;
  }

  /** How far this pass's cuts have slid, in seconds. */
  private sliceOffset(len: number): number {
    const drift = Math.min(1, Math.max(0, this.cfg.video?.sliceDrift ?? 0));
    return this.slicePhase * drift * len;
  }

  /**
   * Move the playhead one slice. Shared by the beat clock and by the hand-fired
   * trigger buttons, so a pad and the automatic mode do exactly the same thing.
   *
   *   retrigger -> back to the start of the slice the playhead is in (stutter)
   *   jump      -> the next slice out of a shuffled bag
   *   ladder    -> the same bag, walked as a run and reshuffled every loop
   *   next/prev -> step through them in strict order (the deterministic run)
   *   home      -> back to the top of the clip, and a fresh shuffle
   */
  videoTrigger(
    kind: 'retrigger' | 'jump' | 'next' | 'prev' | 'ladder' | 'home',
    fromClock = false,
  ) {
    const v = this.videoEl;
    const cfg = this.cfg.video;
    if (!v || !cfg) return;
    const dur = v.duration;
    if (!isFinite(dur) || dur <= 0) return;
    // The beat clock will not stack a seek on top of one still in flight — on a
    // large file that is how the playhead ends up permanently behind the music.
    // A hand-fired trigger overrides instead: someone hitting a pad expects it
    // to do something, and retargeting a seek that has not landed is cheap.
    if (fromClock && v.seeking) return;

    const n = Math.max(1, Math.round(cfg.slices || 1));
    const len = dur / n;
    // Which slice the playhead is in, measured on the drifted grid rather than
    // on the clip — otherwise a stutter would cut somewhere the pass never does.
    const rel = (((v.currentTime - this.sliceOffset(len)) % dur) + dur) % dur;
    const here = Math.min(n - 1, Math.floor(rel / len));

    if (kind === 'home') {
      // Home means start over: the top of the clip, on the unshifted grid, with
      // a fresh shuffle behind it.
      this.sliceIndex = 0;
      this.sliceBag = [];
      this.sliceBagAt = 0;
      this.slicePhase = 0;
    } else if (kind === 'jump') {
      this.sliceIndex = this.nextBagSlice(n, false);
    } else if (kind === 'ladder') {
      this.sliceIndex = this.nextBagSlice(n, true);
    } else if (kind === 'next') {
      this.sliceIndex = (this.sliceIndex + 1) % n;
    } else if (kind === 'prev') {
      this.sliceIndex = (this.sliceIndex - 1 + n) % n;
    } else {
      // retrigger stays in the slice the playhead is actually in, so the
      // stutter follows the clip rather than pinning it to wherever it started.
      this.sliceIndex = here;
    }

    const target = Math.min(dur - 0.05, this.sliceStart(this.sliceIndex, n, dur));
    // fastSeek lands on the nearest keyframe instead of decoding to an exact
    // frame. For slicing that is the right trade — the difference between a
    // tight trigger and a visible hitch on a big file.
    const anyV = v as any;
    if (typeof anyV.fastSeek === 'function') anyV.fastSeek(target);
    else v.currentTime = target;
  }

  /** Restart the paragraph from the top. Shared by the button and MIDI. */
  textTrigger() {
    this.textBeat = 0;
  }

  /**
   * Lay the paragraph out into the offscreen canvas.
   *
   * The canvas carries three things at once, which is what lets every effect
   * run as a uniform afterwards:
   *   b -> glyph coverage, the antialiased mask
   *   r -> the reveal ramp, flat across a character (or a whole word, in word
   *        mode), so the shader can ask "has this glyph's turn come yet"
   *   g -> the same ramp per line, for effects that want to move line by line
   *
   * The background is opaque black rather than transparent, which is the trick
   * that makes the ramp readable: an antialiased edge blends r and b toward
   * zero by the same coverage factor, so r/b gives the flat value back exactly.
   * With a transparent background the premultiplication would have to be
   * guessed at.
   */
  /**
   * The Text feature's words set plainly for shaders and scenes (iText):
   * white on clear, wrapped and sized to fill a 1024x512 canvas, redrawn only
   * when the words or alignment change. Null when there are no words. It does
   * not depend on the text layer being shown, so a scene can carry the words
   * with the full-screen text hidden.
   */
  private plainText(): THREE.Texture | null {
    const cfg = this.config.text;
    const content = (cfg?.content || '').trim();
    if (!content) return null;
    const key = content + '|' + cfg.align;
    if (key === this.plainKey && this.plainTex) return this.plainTex;
    this.plainKey = key;
    const W = 1024, H = 512, pad = 48;
    if (!this.plainCanvas) {
      this.plainCanvas = document.createElement('canvas');
      this.plainCanvas.width = W;
      this.plainCanvas.height = H;
    }
    const ctx = this.plainCanvas.getContext('2d')!;
    const font = (px: number) => `700 ${px}px "Helvetica Neue", Arial, "Segoe UI", sans-serif`;
    const layout = (px: number) => {
      ctx.font = font(px);
      const lines: string[] = [];
      for (const para of content.split('\n')) {
        let line = '';
        for (const word of para.split(' ')) {
          const next = line ? line + ' ' + word : word;
          if (line && ctx.measureText(next).width > W - pad * 2) {
            lines.push(line);
            line = word;
          } else line = next;
        }
        lines.push(line);
      }
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
      return { lines, fits: lines.length * px * 1.15 <= H - pad * 2 && widest <= W - pad * 2 };
    };
    // The largest size that fits.
    let lo = 12, hi = 220;
    while (hi - lo > 2) {
      const mid = (lo + hi) / 2;
      if (layout(mid).fits) lo = mid;
      else hi = mid;
    }
    const { lines } = layout(lo);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = cfg.align === 'left' ? 'left' : cfg.align === 'right' ? 'right' : 'center';
    const x = cfg.align === 'left' ? pad : cfg.align === 'right' ? W - pad : W / 2;
    const lh = lo * 1.15;
    const y0 = H / 2 - ((lines.length - 1) * lh) / 2;
    lines.forEach((l, i) => ctx.fillText(l, x, y0 + i * lh));
    if (!this.plainTex) {
      this.plainTex = new THREE.CanvasTexture(this.plainCanvas);
      this.plainTex.colorSpace = THREE.SRGBColorSpace;
    }
    this.plainTex.needsUpdate = true;
    return this.plainTex;
  }

  private redrawText(w: number, h: number) {
    const cfg = this.cfg.text;
    if (!this.textCanvas) {
      this.textCanvas = document.createElement('canvas');
      this.textCtx = this.textCanvas.getContext('2d');
    }
    const ctx = this.textCtx;
    if (!ctx) return;
    if (this.textCanvas.width !== w || this.textCanvas.height !== h) {
      this.textCanvas.width = w;
      this.textCanvas.height = h;
      this.textTexture?.dispose();
      this.textTexture = null;
    }

    const px = Math.max(6, cfg.size * h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.font = `600 ${px}px "Helvetica Neue", Arial, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    // Wrap on words, honouring any newlines the user typed.
    const maxW = Math.max(px * 2, cfg.wrap * w);
    const lines: string[] = [];
    for (const para of cfg.content.split('\n')) {
      const words = para.split(' ');
      let line = '';
      for (const word of words) {
        const next = line ? line + ' ' + word : word;
        if (line && ctx.measureText(next).width > maxW) {
          lines.push(line);
          line = word;
        } else {
          line = next;
        }
      }
      lines.push(line);
    }

    const lh = px * Math.max(0.8, cfg.lineHeight);
    const blockH = lines.length * lh;
    // The block is centred; position is applied as a uniform offset so moving
    // it does not cost an upload.
    let y = h * 0.5 - blockH * 0.5 + px * 0.8;

    // Reveal order is counted over the whole paragraph, so the pace is even.
    const totalChars = Math.max(1, cfg.content.length);
    let wordCount = 0;
    for (const ch of cfg.content) if (ch === ' ' || ch === '\n') wordCount++;
    wordCount = Math.max(1, wordCount + 1);
    const byWord = cfg.effect === 'word';

    let charSeen = 0;
    let wordSeen = 0;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const lineW = ctx.measureText(line).width;
      let x = (w - lineW) * 0.5;
      if (cfg.align === 'left') x = (w - maxW) * 0.5;
      else if (cfg.align === 'right') x = (w + maxW) * 0.5 - lineW;
      const lineOrder = lines.length > 1 ? li / (lines.length - 1) : 0;

      for (let ci = 0; ci < line.length; ci++) {
        const ch = line[ci];
        const order = byWord
          ? wordSeen / Math.max(1, wordCount - 1)
          : charSeen / Math.max(1, totalChars - 1);
        if (ch !== ' ') {
          const r = Math.round(Math.min(1, order) * 255);
          const g = Math.round(lineOrder * 255);
          ctx.fillStyle = `rgb(${r}, ${g}, 255)`;
          ctx.fillText(ch, x, y);
        }
        x += ctx.measureText(ch).width;
        charSeen++;
        if (ch === ' ') wordSeen++;
      }
      // The wrap consumed a space, and the newline counts as a word break.
      charSeen++;
      wordSeen++;
      y += lh;
    }

    if (!this.textTexture) {
      this.textTexture = new THREE.CanvasTexture(this.textCanvas);
      this.textTexture.minFilter = THREE.LinearFilter;
      this.textTexture.magFilter = THREE.LinearFilter;
      this.textTexture.generateMipmaps = false;
      this.textTexture.wrapS = THREE.ClampToEdgeWrapping;
      this.textTexture.wrapT = THREE.ClampToEdgeWrapping;
    }
    this.textTexture.needsUpdate = true;
    this.textUniforms.tText.value = this.textTexture;
  }

  /**
   * Advance the run and feed the text pass. The paragraph is re-laid-out only
   * when the words or their layout change — not when it moves, recolours, or
   * types itself out.
   */
  private applyText(dt: number, bands: Bands, w: number, h: number) {
    const cfg = this.cfg.text;
    const cw = Math.min(1920, Math.max(256, Math.round(w)));
    const ch = Math.max(144, Math.round(cw * (h / Math.max(1, w))));
    const sig = [cfg.content, cfg.effect, cfg.size, cfg.align, cfg.lineHeight, cfg.wrap, cw, ch]
      .join('|');
    if (sig !== this.textSig) {
      this.redrawText(cw, ch);
      this.textSig = sig;
    }

    // Beat-locked, so a paragraph lands with the music rather than drifting.
    const bpm = this.cfg.camera?.bpm > 0 ? this.cfg.camera.bpm : 120;
    const band = cfg.band !== 'none' ? (bands as any)[cfg.band] || 0 : 0;
    this.textBeat += dt * (bpm / 60) * (1 + band * (cfg.amount || 0));
    const beats = Math.max(0.25, cfg.beats || 8);
    let prog = this.textBeat / beats;
    if (cfg.loop) prog -= Math.floor(prog);
    else prog = Math.min(1, prog);

    // As picked, not linearised: this pass writes its colour out raw.
    const rgb = hexToRgb(cfg.color || '#ffffff', new THREE.Vector3());
    (this.textUniforms.uColor.value as THREE.Color).setRGB(rgb.x, rgb.y, rgb.z, THREE.LinearSRGBColorSpace);
    this.textUniforms.uOpacity.value = cfg.opacity;
    this.textUniforms.uBlend.value = CAPTURE_BLEND_INDEX[cfg.blend] ?? 0;
    this.textUniforms.uEffect.value = TEXT_EFFECT_INDEX[cfg.effect] ?? 0;
    this.textUniforms.uHold.value = cfg.hold && !cfg.loop ? 1 : 0;
    this.textUniforms.uProg.value = prog;
    this.textUniforms.uTime.value = performance.now() * 0.001;
    (this.textUniforms.uOffset.value as THREE.Vector2).set(cfg.posX * 0.5, cfg.posY * 0.5);
  }

  /** Feed the video pass its framing, opacity and blend for this frame. */
  private applyVideo() {
    const cfg = this.cfg.video;
    const v = this.videoEl;
    if (!cfg || !v) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    const va = v.videoHeight > 0 ? v.videoWidth / v.videoHeight : 16 / 9;
    this.videoUniforms.uOpacity.value = cfg.opacity;
    this.videoUniforms.uScale.value = Math.max(0.05, cfg.scale || 1);
    this.videoUniforms.uFit.value = cfg.fit === 'stretch' ? 2 : cfg.fit === 'contain' ? 1 : 0;
    this.videoUniforms.uBlend.value = CAPTURE_BLEND_INDEX[cfg.blend] ?? 0;
    this.videoUniforms.uVidAspect.value = va;
    this.videoUniforms.uScreenAspect.value = size.y > 0 ? size.x / size.y : 16 / 9;
    this.videoUniforms.uSurface.value =
      cfg.surface === 'lumaInv' ? 2 : cfg.surface === 'luma' ? 1 : 0;
    this.videoUniforms.uThresh.value = cfg.surfaceThreshold;
    this.videoUniforms.uSoft.value = Math.max(0.001, cfg.surfaceSoftness);
    this.videoUniforms.uWarp.value = cfg.warp;
    this.videoUniforms.uTexel.value.set(1 / Math.max(1, size.x), 1 / Math.max(1, size.y));
  }

  /* ----------------------- Screen capture ------------------------ */

  /** Wire a getDisplayMedia or camera stream (or null) into the capture plane. */
  setCaptureStream(stream: MediaStream | null) {
    if (this._captureStream === stream) return;
    this._captureStream = stream;
    if (this.renderer) this.initCapture();
  }

  private async initCapture() {
    this.captureFrameReady = false;
    if (this.captureVideo) {
      this.captureVideo.pause();
      this.captureVideo.srcObject = null;
      this.captureVideo.remove();
      this.captureVideo = null;
    }
    if (this.captureTexture) {
      this.captureTexture.dispose();
      this.captureTexture = null;
    }
    if (this._captureStream) {
      // Before the video is visible to the watchdog, with two seconds' grace:
      // a camera can take a moment to send its first frame, and that is not
      // a stall.
      this.captureLastFrame = performance.now() + 2000;
      const video = document.createElement('video');
      video.srcObject = this._captureStream;
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      // On the page, if all but invisible: Chrome can throttle or pause a
      // video that is not in the document, which froze the camera after a
      // few minutes. Two pixels in the corner, fully transparent to clicks.
      video.setAttribute('aria-hidden', 'true');
      video.style.cssText =
        'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1;';
      document.body.appendChild(video);
      this.captureVideo = video;
      try {
        await video.play();
      } catch (e) {}
      // Keep VideoTexture (Three's video upload path), but throttle it: by
      // default it re-uploads the whole frame every render, even when the
      // shared window is static. Overriding update() — which Three calls once
      // per frame — lets us decide when the texture actually goes dirty.
      const tex = new THREE.VideoTexture(video);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      this.captureTexture = tex;
      this.captureUniforms.tCap.value = tex;

      // requestVideoFrameCallback tells us a genuinely new frame arrived, so a
      // static shared window costs nothing. Without it, fall back to the
      // fps throttle alone.
      const v = video as any;
      const hasRvfc = typeof v.requestVideoFrameCallback === 'function';
      this.captureFrameReady = !hasRvfc;
      this.captureArm = null;
      if (hasRvfc) {
        let id = 0;
        const onFrame = () => {
          if (this.captureVideo !== video) return; // stream replaced
          this.captureFrameReady = true;
          this.captureLastFrame = performance.now();
          this.captureStallStep = 0;
          id = v.requestVideoFrameCallback(onFrame);
        };
        // Re-arming cancels the pending callback first, so the chain never
        // doubles up.
        this.captureArm = () => {
          if (id) v.cancelVideoFrameCallback?.(id);
          id = v.requestVideoFrameCallback(onFrame);
        };
        this.captureArm();
      }

      (tex as any).update = () => {
        if (video.readyState < video.HAVE_CURRENT_DATA) return;
        if (hasRvfc && !this.captureFrameReady) return; // no new frame to upload
        const fps = Math.min(60, Math.max(1, this.cfg?.model?.capture?.fps || 30));
        const nowMs = performance.now();
        if (nowMs - this.lastCaptureUpload < 1000 / fps) return;
        this.lastCaptureUpload = nowMs;
        this.captureFrameReady = false;
        tex.needsUpdate = true;
      };
    } else {
      this.captureUniforms.tCap.value = null;
    }
  }

  /**
   * Keeps a live camera from freezing on its last frame. A camera sends
   * frames all the time, so a long silence on a live track means something
   * stalled: Chrome paused the hidden video, the frame callbacks stopped, or
   * the camera went quiet. Each step is tried once before the next:
   * resume and re-arm, then rebuild the video, then ask for the camera to be
   * reopened (every 10s while it stays silent). A shared window is only
   * resumed if paused: one that does not change sends no frames at all.
   */
  private watchCapture(now: number) {
    if (now - this.captureWatchAt < 500) return;
    this.captureWatchAt = now;
    const video = this.captureVideo;
    const track = this._captureStream?.getVideoTracks()[0];
    if (!video || !track || track.readyState !== 'live') return; // ended: main stops it
    if (video.paused) video.play().catch(() => {});
    if (!this.captureArm) {
      // No frame callbacks in this browser: count decoded frames instead.
      const n = (video as any).getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
      if (n !== this.captureFrameCount) {
        this.captureFrameCount = n;
        this.captureLastFrame = now;
        this.captureStallStep = 0;
      }
    }
    if ('displaySurface' in track.getSettings()) return; // a screen share
    const quiet = now - this.captureLastFrame;
    if (this.captureStallStep === 0 && quiet > 1500) {
      console.warn('[capture] camera quiet for 1.5s: resuming the video');
      this.captureStallStep = 1;
      this.captureArm?.();
    } else if (this.captureStallStep === 1 && quiet > 3500) {
      console.warn('[capture] camera still quiet: rebuilding the video');
      this.captureStallStep = 2;
      this.initCapture(); // same stream, fresh element; resets the clock
    } else if (this.captureStallStep >= 2 && quiet > (this.captureStallStep === 2 ? 3500 : 10000)) {
      console.warn('[capture] camera still quiet: reopening it');
      this.captureStallStep = 3;
      this.captureLastFrame = now; // wait a while before asking again
      this.dispatchEvent(new CustomEvent('capture-stalled', { bubbles: true, composed: true }));
    }
  }

  private captureAspect(): number {
    const w = this.captureVideo?.videoWidth || 16;
    const h = this.captureVideo?.videoHeight || 9;
    return h > 0 ? w / h : 16 / 9;
  }

  /* ------------------------- Camera FX --------------------------- */

  private initCamFx(opts: THREE.RenderTargetOptions) {
    this.camSrc = new THREE.WebGLRenderTarget(1, 1, opts);
    // Motion runs at a fixed low resolution: it only has to find where things
    // moved, and the result is smoothed by the trail and the linear filter.
    const lo = { ...opts, type: THREE.HalfFloatType };
    this.camPrev = new THREE.WebGLRenderTarget(320, 180, lo);
    this.trailRead = new THREE.WebGLRenderTarget(320, 180, lo);
    this.trailWrite = new THREE.WebGLRenderTarget(320, 180, lo);
    const quad = (uniforms: Record<string, { value: any }>, fragmentShader: string) => {
      const sc = new THREE.Scene();
      sc.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.RawShaderMaterial({
        uniforms, vertexShader: commonVertex, fragmentShader, depthTest: false, depthWrite: false,
      })));
      return sc;
    };

    this.camCopyUniforms = { tSrc: { value: null } };
    this.camCopyScene = quad(this.camCopyUniforms, `
precision highp float;
varying vec2 vUv;
uniform sampler2D tSrc;
void main(){ gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.); }`);

    this.motionUniforms = {
      tCam: { value: null },
      tPrevCam: { value: this.camPrev.texture },
      tTrailPrev: { value: this.trailRead.texture },
      uDecay: { value: 0.9 },
      uFresh: { value: 0 },
    };
    this.motionScene = quad(this.motionUniforms, `
precision highp float;
varying vec2 vUv;
uniform sampler2D tCam;
uniform sampler2D tPrevCam;
uniform sampler2D tTrailPrev;
uniform float uDecay;
uniform float uFresh;
float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
void main(){
  // Camera noise flickers a few levels frame to frame; only real movement
  // gets past the smoothstep.
  float d = abs(luma(texture2D(tCam, vUv).rgb) - luma(texture2D(tPrevCam, vUv).rgb));
  float m = smoothstep(0.035, 0.16, d) * uFresh;
  float t = max(m, texture2D(tTrailPrev, vUv).r * uDecay);
  gl_FragColor = vec4(t, t, t, 1.);
}`);

    this.camFxUniforms = {
      tScene: { value: this.camSrc.texture },
      tCam: { value: null },
      tTrail: { value: this.trailRead.texture },
      uCamAspect: { value: 16 / 9 },
      uScreenAspect: { value: 16 / 9 },
      uMirror: { value: 0 },
      uSil: { value: 0 },
      uInvert: { value: 0 },
      uKey: { value: 0.35 },
      uDisp: { value: 0 },
      uCol: { value: 0 },
      uTrail: { value: 0 },
      iTime: { value: 0 },
    };
    this.camFxScene = quad(this.camFxUniforms, `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform sampler2D tCam;
uniform sampler2D tTrail;
uniform float uCamAspect;
uniform float uScreenAspect;
uniform float uMirror;
uniform float uSil;
uniform float uInvert;
uniform float uKey;
uniform float uDisp;
uniform float uCol;
uniform float uTrail;
uniform float iTime;

float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }

// The camera, cropped to fill the frame (never stretched) and mirrored if set.
vec2 camUv(vec2 uv){
  float r = uScreenAspect / max(uCamAspect, 0.001);
  vec2 c = (uv - 0.5) * (r > 1. ? vec2(1., 1. / r) : vec2(r, 1.)) + 0.5;
  if(uMirror > 0.5) c.x = 1. - c.x;
  return c;
}
float camL(vec2 c){ return luma(texture2D(tCam, c).rgb); }

void main(){
  vec2 cuv = camUv(vUv);
  float l = camL(cuv);

  // Displace: the camera's edges push the shader's pixels across them, and
  // its brightness drifts them, so a figure shows as a ripple in the shader.
  vec2 uv = vUv;
  if(uDisp > 0.){
    vec2 e = vec2(2.5 / 640., 2.5 / 360.);
    float gx = camL(cuv + vec2(e.x, 0.)) - camL(cuv - vec2(e.x, 0.));
    float gy = camL(cuv + vec2(0., e.y)) - camL(cuv - vec2(0., e.y));
    if(uMirror > 0.5) gx = -gx;
    vec2 drift = vec2(sin(iTime * 0.7 + l * 6.), cos(iTime * 0.9 + l * 5.)) * (l - 0.2);
    uv += (vec2(gx, gy) * 0.4 + drift * 0.04) * uDisp;
  }
  vec3 scene = texture2D(tScene, uv).rgb;
  vec3 col = scene;

  // Colourise: the camera's light and shade, coloured by the shader — each
  // tone takes its colour from a different part of the shader's own frame.
  if(uCol > 0.){
    vec3 tone = texture2D(tScene, mix(uv, vec2(l, 1. - l), 0.55)).rgb;
    vec3 painted = (tone * 0.75 + scene * 0.45) * (0.08 + 1.5 * l);
    col = mix(col, painted, uCol);
  }

  // Silhouette: the shader only where the camera is bright (you, lit), or
  // only where it is dark, inverted.
  if(uSil > 0.){
    float m = smoothstep(uKey - 0.07, uKey + 0.07, l);
    if(uInvert > 0.5) m = 1. - m;
    col = mix(col, col * m, uSil);
  }

  // Trails: what moved stays lit and glows a little; what is still fades out.
  if(uTrail > 0.){
    float t = texture2D(tTrail, cuv).r;
    col = mix(col, col * min(1., t * 1.4) + scene * t * t * 0.35, uTrail);
  }

  gl_FragColor = vec4(col, 1.);
}`);
  }

  /** Each camera effect's strength this frame, with its band pushing it. */
  private camFxAmounts() {
    const c = this.cfg.camfx;
    const amt = (s: { on: boolean; amount: number; band: string } | undefined) => {
      if (!s || !s.on) return 0;
      const bv = s.band === 'none' ? 0 : (this.lastBands as any)[s.band] || 0;
      return Math.min(1.2, s.amount + bv);
    };
    return {
      sil: amt(c?.silhouette),
      disp: amt(c?.displace),
      col: amt(c?.colourise),
      trail: amt(c?.trails),
    };
  }

  private renderCamFx(
    dt: number,
    time: number,
    cf: { sil: number; disp: number; col: number; trail: number },
    camAspect: number,
    mirror: boolean,
  ) {
    const c = this.cfg.camfx;
    const tex = this.captureTexture!;
    const size = this.renderer.getSize(new THREE.Vector2());

    if (cf.trail > 0.001) {
      // Sample the camera once here so a frame due for upload goes up now; a
      // new upload means a new frame to compare against the last one.
      const before = this.lastCaptureUpload;
      this.motionUniforms.tCam.value = tex;
      this.motionUniforms.tPrevCam.value = this.camPrev.texture;
      this.motionUniforms.tTrailPrev.value = this.trailRead.texture;
      // Longer trails as the amount goes up: half-life 0.2s to about 1.2s.
      const half = 0.2 + Math.min(1, cf.trail) * 1.0;
      this.motionUniforms.uDecay.value = Math.pow(0.5, dt / half);
      // The first frame after a (re)start has nothing to compare against.
      this.motionUniforms.uFresh.value = this.motionSeenUpload ? 1 : 0;
      this.renderer.setRenderTarget(this.trailWrite);
      this.renderer.render(this.motionScene, this.camera);
      const swap = this.trailRead;
      this.trailRead = this.trailWrite;
      this.trailWrite = swap;
      if (this.lastCaptureUpload !== before || !this.motionSeenUpload) {
        this.motionSeenUpload = this.lastCaptureUpload || 1;
        this.camCopyUniforms.tSrc.value = tex;
        this.renderer.setRenderTarget(this.camPrev);
        this.renderer.render(this.camCopyScene, this.camera);
      }
    }

    const u = this.camFxUniforms;
    u.tCam.value = tex;
    u.tTrail.value = this.trailRead.texture;
    u.uCamAspect.value = camAspect;
    u.uScreenAspect.value = size.y > 0 ? size.x / size.y : 16 / 9;
    u.uMirror.value = mirror ? 1 : 0;
    u.uSil.value = cf.sil;
    u.uInvert.value = c.invert ? 1 : 0;
    u.uKey.value = c.key;
    u.uDisp.value = cf.disp;
    u.uCol.value = cf.col;
    u.uTrail.value = cf.trail;
    u.iTime.value = time;
  }

  /** Feed the capture pass its framing, opacity and blend for this frame. */
  private applyCapture(bands: Bands) {
    const c = this.cfg.model.capture;
    if (!c) return;
    const react = c.reactive ? 1 + ((bands as any)[c.reactiveBand] || 0) * 0.2 : 1;
    const size = this.renderer.getSize(new THREE.Vector2());
    this.captureUniforms.uOpacity.value = c.opacity;
    this.captureUniforms.uScale.value = Math.max(0.05, c.scale * react);
    this.captureUniforms.uPlace.value = c.mode === 'floating' ? 1 : 0;
    this.captureUniforms.uBlend.value = CAPTURE_BLEND_INDEX[c.blend] ?? 0;
    this.captureUniforms.uMirror.value = c.source === 'camera' && c.mirror ? 1 : 0;
    this.captureUniforms.uCover.value = c.source === 'camera' ? 1 : 0;
    this.captureUniforms.uCapAspect.value = this.captureAspect();
    this.captureUniforms.uScreenAspect.value = size.y > 0 ? size.x / size.y : 16 / 9;
  }

  protected render() {
    return html`<canvas></canvas>`;
  }
}
