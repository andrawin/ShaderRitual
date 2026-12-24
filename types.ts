/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import type { Object3D, WebGLRenderer, WebGLRenderTarget } from 'three';

/**
 * What a visual element can be wired to: one of the three fixed bands, or the
 * id of one of the user's audio signals (see AudioSignal).
 */
export type Band = 'none' | 'low' | 'mid' | 'high' | (string & {});

/**
 * A named audio signal, TouchDesigner-style: a frequency range you draw on the
 * spectrum, shaped into a 0..1 control value. Anywhere a band can be chosen,
 * a signal can be too, and any numeric setting can be modulated by one.
 */
export interface AudioSignal {
  /** Stable id; what bands and modulations refer to. Never low/mid/high/none. */
  id: string;
  name: string;
  color: string;
  /** Frequency range, Hz. */
  lo: number;
  hi: number;
  /**
   * Auto-level: track the signal's own recent floor and peak and scale
   * between them, so it uses the full 0..1 whatever the room or mix.
   */
  auto: boolean;
  /** Multiplier after levelling. */
  gain: number;
  /** Anything under this (0..1) reads as 0; the rest is stretched to 0..1. */
  gate: number;
  /** Seconds to rise to a new level, and to fall away from one. */
  attack: number;
  release: number;
  /** Response curve: above 1 makes hits punchier, below 1 softer. */
  curve: number;
  /**
   * follow:  the value follows the level, with Attack and Release.
   * trigger: each detected hit fires an envelope, rising over Attack and
   *          falling away over Release, however long the sound lasts.
   */
  mode: 'follow' | 'trigger';
  /** How easily a hit is detected, 0..1: higher catches quieter hits. */
  onset: number;
  /** A one-shot action fired on each hit ('' for none), e.g. '!camCut'. */
  action: string;
  /**
   * Where the signal comes from. audio (the default): a frequency range of
   * the mic. event: notes and messages from Strudel, SuperCollider or any OSC
   * sender, through the relay; Range, Auto-level, Gate and Hit sensitivity do
   * not apply.
   */
  kind?: 'audio' | 'event';
  /**
   * Which events count (event signals). Space-separated, all must hold.
   * `s=bd` a parameter equal to a value (`s=bd|sd`, `s=hh*`), `/sr/kick` an
   * OSC address, `strudel:` / `sc:` / `dirt:` only from that sender, a bare word any
   * parameter equal to it, `*` everything.
   */
  match?: string;
  /**
   * The parameter whose number becomes the value (event signals): in
   * Trigger mode each pulse's height, in Follow mode the level itself (a
   * knob sent from SuperCollider, say). Empty: gain, velocity, amp or the
   * first number, and 1 if there is none.
   */
  key?: string;
}

/** One note or message from a live-coding environment, as the relay forwards it. */
export interface LiveEvent {
  /**
   * strudel (straight from the Strudel REPL), sc (any OSC message, usually
   * SuperCollider), dirt (SuperDirt's /dirt/play, forwarded from SuperCollider).
   */
  src: string;
  /** OSC address, or '' from Strudel. */
  address: string;
  /** The event's parameters: Strudel's hap value, or OSC key/value pairs. */
  params: Record<string, any>;
  /** Milliseconds until it sounds (the sender schedules ahead). */
  delay: number;
}

/** One signal driving one numeric setting. */
export interface Modulation {
  id: string;
  /** A signal id, or low / mid / high. */
  source: string;
  /** Dotted config path of the setting, e.g. postfx.rgbShift.amount. */
  target: string;
  /**
   * -1..1: at full signal, how far the setting moves across its range, up
   * or (negative) down from where its own control sits.
   */
  depth: number;
}

export interface AudioConfig {
  signals: AudioSignal[];
  mods: Modulation[];
  /**
   * Milliseconds added to every live event before it lands, to line the
   * picture up with the sound (a projector or audio interface that lags).
   */
  eventOffset?: number;
}

/** Per-element audio-reactive allocation + visibility. */
export interface ElementSetting {
  band: Band;
  amount: number;
  /** Manual baseline added to the reactive value (drive by hand / MIDI / LFO). */
  level: number;
  visible: boolean;
  /** For colour elements: the picked colour, as sRGB hex. */
  color?: string;
  /**
   * For menu elements (View and the like): step to the next option on its
   * own. 'b2' / 'b4' / 'b8' / 'b16': every so many bars at the camera tempo;
   * 'hit': on the first Kick hit at least two bars after the last change.
   * Absent or 'off': only by hand.
   */
  cycle?: string;
}

/** Saved settings for a single shader (keyed by element id). */
export interface ShaderSetting {
  elements: Record<string, ElementSetting>;
}

/**
 * How the virtual camera is driven, independent of per-element reactivity:
 *   manual -> a steady orbit at `orbitSpeed`
 *   bpm    -> tempo-locked jump-cuts + drift derived from `bpm`
 *   audio  -> orbit speed / framing pushed by an audio band
 */
export type CameraMode = 'manual' | 'bpm' | 'audio';

/** Global camera / motion rig shared by every shader. */
export interface CameraConfig {
  mode: CameraMode;
  /** Beats per minute used by `bpm` mode (and the on-beat pulse uniform). */
  bpm: number;
  /** Continuous orbit speed (rad/s) for manual / audio modes. */
  orbitSpeed: number;
  /** Distance multiplier around the shader's native framing (1 = default). */
  distance: number;
  /** Normalised height offset (-1..1); each shader scales it to its world. */
  height: number;
  /** Field of view in degrees. */
  fov: number;
  /** Band that drives `audio` mode. */
  audioBand: Band;
  /** Strength of the audio / bpm modulation. */
  reactAmount: number;
  /** 0..1 — how wild the tempo-locked jump-cuts get in `bpm` mode. */
  cutChance: number;
}

/**
 * Audio-gated motion: animation time advances at `idle + level * gain` where
 * `level` is the live audio energy. With `audioGated` on, the scene calms (or
 * freezes, at idle 0) when no sound is coming in.
 */
export interface MotionConfig {
  audioGated: boolean;
  /** Baseline time speed when silent (0 = freeze). */
  idle: number;
  /** How much audio energy accelerates time. */
  gain: number;
}

/** How an overlay layer is blended over the base shader. */
export type BlendMode = 'add' | 'screen' | 'mix';

/**
 * A second shader rendered on top of the active one. Use the overlay shader's
 * per-element hide toggles to keep only the part you want (e.g. just Mandala's
 * light columns); under add/screen its dark areas drop out.
 */
export interface LayerConfig {
  enabled: boolean;
  shader: string;
  blend: BlendMode;
  opacity: number;
}

/** A single global post-process filter. The assigned band pushes the amount. */
export interface FxSetting {
  on: boolean;
  /** 0..1 strength; the shader maps it to the filter's real parameter. */
  amount: number;
  band: Band;
}

/** The available global post-process filters (applied to the final image). */
export type FxName =
  | 'pixelate'
  | 'edge'
  | 'posterize'
  | 'rgbShift'
  | 'scanlines'
  | 'glitch'
  | 'mosaic'
  | 'datamosh';

export type PostFXConfig = Record<FxName, FxSetting>;

/**
 * Camera FX: the live capture feed (a camera, or a shared window) reshaping
 * whatever shader is running. Applied straight after the shader, so the clip,
 * text and post-FX all land on top of the result.
 */
export type CamFxName = 'silhouette' | 'displace' | 'colourise' | 'trails';

/**
 * The strobe: a flash over the finished picture, every shader. It runs while
 * `on` (or while the Hold button or the S key is held), clocked by `drive`;
 * a one-shot Flash fires regardless.
 */
export interface StrobeConfig {
  on: boolean;
  /**
   * free   -> flashes at `rate` per second
   * tempo  -> one flash every `division` beats, at the Camera · Motion tempo
   * hits   -> one flash on each hit of `source`
   * gate   -> flashes at `rate` while `source` is above `threshold`
   */
  drive: 'free' | 'tempo' | 'hits' | 'gate';
  /** Flashes per second, 1..15 (free, gate and Hold). */
  rate: number;
  /** Beats per flash (tempo): 0.25, 0.5, 1, 2 or 4. */
  division: number;
  source: Band;
  threshold: number;
  /** white, a colour, a blackout, or the picture inverted. */
  style: 'white' | 'colour' | 'black' | 'invert';
  color: string;
  /** 0..1: how hard each flash hits. */
  intensity: number;
  /** How long each flash lasts, in milliseconds (10..250). */
  length: number;
}

export interface CamFxConfig {
  silhouette: FxSetting;
  displace: FxSetting;
  colourise: FxSetting;
  trails: FxSetting;
  /** Silhouette: the shader shows around you instead of inside you. */
  invert: boolean;
  /** Silhouette: how bright the camera has to be to count as you, 0..1. */
  key: number;
}

/** What a part reacts to when its band fires (MeshRitual engine). */
export type ReactTarget = 'scale' | 'emissive' | 'explode' | 'rotate';
/** Per-mesh part allocation. */
export interface PartSetting {
  band: Band;
  amount: number;
  target: ReactTarget;
  visible: boolean;
}
/** Lightweight part descriptor surfaced to the UI. */
export interface PartInfo {
  id: string;
  name: string;
}
export type BeatAction = 'burst' | 'implode' | 'pulse' | 'alternate';
/** Fracture physics sub-config (burst / fall / tumble). */
export interface PhysicsConfig {
  enabled: boolean;
  gravity: number;
  burstStrength: number;
  spin: number;
  restitution: number;
  floor: boolean;
  beatBand: Band;
  beatThreshold: number;
  beatAction: BeatAction;
  implodeStrength: number;
}
/** Fracture (shatter) sub-config. */
export interface FractureConfig {
  fragments: number;
  explodeBand: Band;
  explodeAmount: number;
  spinBand: Band;
  spinAmount: number;
  scaleBand: Band;
  scaleAmount: number;
  distribute: boolean;
  visible: boolean;
  physics: PhysicsConfig;
}
/**
 * How the model moves on the beat. All are tempo-locked; `spin` is the classic
 * turntable rotation and `none` holds it still.
 */
export type ModelMotion = 'none' | 'spin' | 'bob' | 'sway' | 'orbit' | 'tumble';

/** Shared-window screen-capture projection. */
/**
 * How the captured screen is mixed with the shader underneath it. `normal` is
 * a plain cross-fade at the layer's opacity; the rest are the usual compositing
 * operators, evaluated per channel against the finished shader image.
 */
export type CaptureBlend =
  | 'normal'
  | 'screen'
  | 'add'
  | 'multiply'
  | 'overlay'
  | 'difference'
  | 'lighten'
  | 'darken';

/** What the capture layer shows: a shared window or tab, or a camera. */
export type CaptureSource = 'screen' | 'camera';

export interface CaptureConfig {
  source: CaptureSource;
  /** The camera's deviceId; empty for the browser's default camera. */
  cameraId: string;
  /** Flip the picture left to right, so a camera facing you acts as a mirror. */
  mirror: boolean;
  opacity: number;
  scale: number;
  /** Where the capture sits: filling the frame, or a centred inset. */
  mode: 'background' | 'floating';
  blend: CaptureBlend;
  reactive: boolean;
  reactiveBand: Band;
  visible: boolean;
  /**
   * Max captured frames uploaded to the GPU per second. Each upload costs a
   * full-resolution texture transfer, so this is the main capture cost knob.
   */
  fps: number;
}

/**
 * What a beat trigger does to the playhead.
 *   off       -> the clip plays straight through
 *   retrigger -> jumps back to the start of the slice it is in (a stutter)
 *   jump      -> draws the next slice from a shuffled bag
 *   ladder    -> walks that same bag as a run
 *
 * Jump and Ladder both draw without replacement: a pass plays every slice
 * exactly once, and the order is reshuffled on each loop, so the clip is
 * covered evenly without repeating the same sequence every time round.
 */
export type VideoSliceMode = 'off' | 'retrigger' | 'jump' | 'ladder';

/** How a clip is fitted to a frame of a different shape. */
export type VideoFit = 'cover' | 'contain' | 'stretch';

/**
 * How the clip is matted into the shader under it.
 *   off     -> the clip covers its whole rectangle
 *   luma    -> it shows only where the shader is bright, so it lands on the
 *              lit form and the background stays shader
 *   lumaInv -> the inverse: the clip fills the empty space around the form
 */
export type VideoSurface = 'off' | 'luma' | 'lumaInv';

/**
 * A user-loaded video clip, composited with the shader *before* global post-FX
 * so every filter applies to it. The file itself is never read into memory —
 * it is held as an object URL and streamed off disk by the browser, which is
 * what makes multi-gigabyte clips workable — so it lives only in the window
 * that opened it and is not persisted or relayed.
 */
export interface VideoConfig {
  visible: boolean;
  opacity: number;
  blend: CaptureBlend;
  fit: VideoFit;
  /** Matte the clip into the shader's own image instead of over it. */
  surface: VideoSurface;
  /** Luminance the matte cuts at, and how soft that cut is. */
  surfaceThreshold: number;
  surfaceSoftness: number;
  /**
   * How far the shader image's own gradient bends the clip's UVs. Without it
   * the clip is a flat cut-out of the form; with it, it runs along the
   * contours and reads as painted on the surface.
   */
  warp: number;
  /** Zoom around the centre, on top of the fit. */
  scale: number;
  loop: boolean;
  playing: boolean;
  /** Playback rate before audio is added. 1 is the clip's own speed. */
  speed: number;
  /** Band that pushes the rate, and how hard. */
  speedBand: Band;
  speedAmount: number;
  /** The clip is cut into this many equal slices for beat triggering. */
  slices: number;
  /**
   * How far the cut points slide each pass, as a fraction of a slice. At 0 the
   * clip is always chopped in the same places, so a pass replays the same
   * fragments in a new order; above that, every pass is cut out of different
   * material. Reseeded whenever Jump / Ladder reshuffle.
   */
  sliceDrift: number;
  sliceMode: VideoSliceMode;
  /** Beats between triggers. 0.25 = sixteenths, 4 = one bar. */
  sliceDiv: number;
  /**
   * Max frames uploaded to the GPU per second. Each upload is a full-resolution
   * texture transfer, so this is the layer's main cost knob — same as capture.
   */
  fps: number;
}

/**
 * A user-uploaded GLB model rendered as a 3D overlay, with the MeshRitual
 * engine (per-part allocation / fracture / physics / capture). The model data
 * and the per-part map live only in memory; the rest persists.
 */
export interface ModelConfig {
  visible: boolean;
  scale: number;
  opacity: number;
  posX: number;
  posY: number;
  posZ: number;
  /** Movement tempo in beats per minute; 0 = follow the global camera BPM. */
  bpm: number;
  /** Which tempo-locked movement to play. */
  motion: ModelMotion;
  /** Depth / travel of the movement (1 = default). */
  motionAmount: number;
  /**
   * Render resolution of the whole 3D overlay layer (model + screen capture)
   * as a fraction of the screen, 0.25..1. Drop it on large displays — the 3D
   * pass is the expensive one once a model is loaded.
   */
  quality: number;
  /** Whole / per-mesh parts / shattered fracture. */
  mode: 'none' | 'parts' | 'fracture';
  /** Per-part settings keyed by part id (rebuilt per loaded model). */
  parts: Record<string, PartSetting>;
  fracture: FractureConfig;
  capture: CaptureConfig;
}

/** Longest paragraph the text layer will take. */
export const TEXT_MAX = 800;

/**
 * How a paragraph arrives on screen. All six run off one progress value, so
 * they can be beat-locked or driven by hand the same way.
 *   type   -> typed out a character at a time, with a caret
 *   word   -> a word at a time
 *   fade   -> the whole block fades up, holds, and fades out
 *   wipe   -> revealed by a soft edge travelling across it
 *   scroll -> a credits roll, bottom to top
 *   glitch -> lines tear and split into colour, then settle
 */
export type TextEffect = 'type' | 'word' | 'fade' | 'wipe' | 'scroll' | 'glitch';

export type TextAlign = 'left' | 'center' | 'right';

/**
 * A paragraph composited over the shader, in front of the video clip and
 * *before* the post filters — so datamosh, glitch and the rest chew on the
 * text as well as the image.
 *
 * The glyphs are laid out once into an offscreen canvas and uploaded only when
 * the words or their layout change. Everything that moves is a uniform, so a
 * paragraph typing itself out costs no more per frame than one standing still.
 */
export interface TextConfig {
  visible: boolean;
  /** The paragraph. Clamped to TEXT_MAX characters. */
  content: string;
  effect: TextEffect;
  opacity: number;
  blend: CaptureBlend;
  /** Cap height as a fraction of frame height. */
  size: number;
  color: string;
  align: TextAlign;
  /** Centre of the block, -1..1 of the frame. */
  posX: number;
  posY: number;
  lineHeight: number;
  /** Width the paragraph wraps at, as a fraction of the frame. */
  wrap: number;
  /** How long one run takes, in beats, at the tempo in Camera · Motion. */
  beats: number;
  /** Run again from the start when it finishes. */
  loop: boolean;
  /** Hold at the end instead of clearing (ignored when looping). */
  hold: boolean;
  /** Band that pushes the effect along, and how hard. */
  band: Band;
  amount: number;
}

/** Top-level persisted configuration. */
export interface ShaderRitualConfig {
  activeShader: string;
  /** Internal render-resolution multiplier (0.25..1) over the display's
   *  device pixels. Lower it to cut GPU load on big / external displays. */
  renderScale: number;
  fftSmoothing: number;
  sensitivity: { low: number; mid: number; high: number };
  thresholds: { low: number; mid: number; high: number };
  camera: CameraConfig;
  motion: MotionConfig;
  overlay: LayerConfig;
  video: VideoConfig;
  text: TextConfig;
  postfx: PostFXConfig;
  camfx: CamFxConfig;
  strobe: StrobeConfig;
  audio: AudioConfig;
  model: ModelConfig;
  shaders: Record<string, ShaderSetting>;
}

/**
 * One controllable element inside a shader. The renderer auto-creates two
 * uniforms per element: `<id>_react` (band value * amount) and
 * `<id>_visible` (1.0 / 0.0).
 */
export interface ShaderElement {
  id: string;
  name: string;
  description: string;
  defaultBand: Band;
  defaultAmount: number;
  /** Default manual baseline (added to the band-driven value). */
  defaultLevel?: number;
  canHide: boolean;
  defaultVisible: boolean;
  /**
   * Makes this a colour element. The renderer also feeds <id>_color (vec3,
   * sRGB as picked) and the panel shows a picker; <id>_react still arrives
   * and is meant as the colour's intensity, so a band can pulse it.
   */
  defaultColor?: string;
  /**
   * Makes this a menu element. The panel shows a dropdown of these names, and
   * choosing one sets the level to the middle of that option's slice of the
   * 0..2 range — so the level is still what MIDI drives, and a knob sweeps
   * through the options in order. Shaders read the option as
   * floor(clamp(react, 0, 1.999) * N / 2).
   */
  options?: string[];
}

/**
 * A shader whose Buffer A is a 3D scene rather than GLSL. The scene module
 * owns its own camera, lights and rendering; the layer hands it the element
 * uniforms every frame and an HDR target to draw into, and the shader's image
 * pass then grades that target exactly as it would a GLSL buffer — so post-FX,
 * overlays, video, text, capture and live coding of the image pass all carry
 * on working over it.
 */
export interface SceneRuntime {
  /** Called each frame before render, with the layer's live uniforms. */
  update(u: Record<string, { value: any }>): void;
  /** Draw into target: linear HDR, depth-buffered, already sized. */
  render(renderer: WebGLRenderer, target: WebGLRenderTarget): void;
  resize?(width: number, height: number): void;
}

export interface SceneSpec {
  /** The GLB, as a URL relative to the app (files under public/ are served from the root). */
  url: string;
  /** Build the scene around the loaded model and return its runtime; a promise, if it has more to load. */
  setup(root: Object3D, renderer: WebGLRenderer): SceneRuntime | Promise<SceneRuntime>;
}

/** A named set of colours for a shader's colour elements, keyed by element id. */
export interface Palette {
  name: string;
  colors: Record<string, string>;
}

/** A registered Shadertoy-style multi-pass shader. */
export interface ShaderDef {
  id: string;
  name: string;
  description: string;
  /** Buffer A fragment shader (rendered to an offscreen target). */
  bufferShader: string;
  /**
   * Optional Buffer B fragment shader, exposed to Buffer A as `iChannel1`
   * (repeat-wrapped). Rendered once per shader build — use it for static
   * helper textures such as tiling noise.
   */
  bufferBShader?: string;
  /** Image fragment shader (samples Buffer A via iChannel0, draws to screen). */
  imageShader: string;
  /**
   * When true the buffer passes are compiled as GLSL ES 3.00 (`#version 300 es`)
   * for WebGL2 features such as uint / bit ops. The image pass stays ES 1.00.
   */
  glsl3?: boolean;
  elements: ShaderElement[];
  /** Preset colour sets, shown as one-press buttons above the elements. */
  palettes?: Palette[];
  /**
   * Makes this a scene shader: Buffer A is the GLB scene below instead of
   * bufferShader, which is then only a placeholder for the code panel.
   */
  scene?: SceneSpec;
}

/** Live audio band readout (post-sensitivity raw + post-gate values). */
export interface Bands {
  low: number;
  mid: number;
  high: number;
  rawLow: number;
  rawMid: number;
  rawHigh: number;
  /** The user's audio signals, by id. */
  [signal: string]: number;
}
