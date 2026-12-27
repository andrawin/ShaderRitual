/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import type {
  CamFxConfig,
  StrobeConfig,
  CameraConfig,
  ModelConfig,
  MotionConfig,
  PostFXConfig,
  ShaderDef,
  VideoConfig,
  TextConfig,
  ShaderRitualConfig,
  ShaderSetting,
} from './types';
import { defaultAudio, mergeAudio } from './audio-signals';
import { TEXT_MAX } from './types';
import { sanctum } from './shaders/sanctum';
import { cathedral } from './shaders/cathedral';
import { phantom } from './shaders/phantom';
import { mandala } from './shaders/mandala';
import { cosa } from './shaders/cosa';
import { thunder } from './shaders/thunder';
import { pulsar } from './shaders/pulsar';
import { alive } from './shaders/alive';
import { chrome } from './shaders/chrome';
import { siren } from './shaders/siren';
import { plasma } from './shaders/plasma';
import { tardigrade } from './shaders/tardigrade';
import { truchet } from './shaders/truchet';
import { horizon } from './shaders/horizon';
import { valley } from './shaders/valley';
import { electric } from './shaders/electric';
import { machina } from './shaders/machina';
import { moire } from './shaders/moire';
import { shards } from './shaders/shards';
import { waveform } from './shaders/waveform';
import { pralina } from './shaders/pralina';
import { leangleang } from './shaders/leangleang';
import { jalurmerah } from './shaders/jalurmerah';
import { jagokandang } from './shaders/jagokandang';
import { embong } from './shaders/embong';
import { journey } from './shaders/journey';
import { polyframe } from './shaders/polyframe';
import { beacon } from './shaders/beacon';
import { verdigris } from './shaders/verdigris';
import { maelstrom } from './shaders/maelstrom';
import { awakening } from './shaders/awakening';
import { revelry } from './shaders/revelry';
import { extraction } from './shaders/extraction';
import { lullaby } from './shaders/lullaby';
import { miasma } from './shaders/miasma';
import { cinder } from './shaders/cinder';
import { nucleus } from './shaders/nucleus';
import { quarry } from './shaders/quarry';
import { blight } from './shaders/blight';
import { ember } from './shaders/ember';
import { bloom } from './shaders/bloom';
import { fallout } from './shaders/fallout';
import { wrath } from './shaders/wrath';
import { ocean } from './shaders/ocean';
import { kodok } from './shaders/kodok';
import { vitrine } from './shaders/vitrine';
import { lwTerrain } from './shaders/lw-terrain';
import { lwStrands } from './shaders/lw-strands';
import { lwBurst } from './shaders/lw-burst';
import { lwContour } from './shaders/lw-contour';
import { lwWeave } from './shaders/lw-weave';
import { lwHalftone } from './shaders/lw-halftone';
import { neonCity } from './shaders/scene-neon-city';
import { office } from './shaders/scene-office';
import { neapolis } from './shaders/scene-neapolis';
import { leviathan } from './shaders/scene-leviathan';
import { gutFarm } from './shaders/scene-gut-farm';
import { seawall } from './shaders/scene-seawall';
import { engineRoom } from './shaders/scene-engine-room';
import { mandeg } from './shaders/scene-mandeg';
import { derelict } from './shaders/scene-derelict';
import { substation } from './shaders/scene-substation';
import { trassa } from './shaders/scene-trassa';
import { mikrorayon } from './shaders/scene-mikrorayon';
import { monument } from './shaders/scene-monument';
import { bonebound } from './shaders/scene-bonebound';
import { reaktor } from './shaders/scene-reaktor';
import { tropis } from './shaders/scene-tropis';

/** All registered shaders. Add new shaders here. */
export const SHADERS: ShaderDef[] = [
  sanctum,
  cathedral,
  phantom,
  mandala,
  cosa,
  thunder,
  pulsar,
  alive,
  chrome,
  siren,
  plasma,
  tardigrade,
  truchet,
  horizon,
  valley,
  electric,
  machina,
  moire,
  shards,
  waveform,
  pralina,
  leangleang,
  jalurmerah,
  jagokandang,
  embong,
  journey,
  polyframe,
  beacon,
  verdigris,
  maelstrom,
  ocean,
  kodok,
  vitrine,
  // The Odyssey suite — six scenes of one story, in order.
  awakening,
  revelry,
  extraction,
  lullaby,
  miasma,
  cinder,
  // Pralina variants — one abstract companion per Odyssey scene, same order.
  nucleus,
  bloom,
  quarry,
  fallout,
  blight,
  ember,
  wrath,
  // Linework — after a pack of vector "technological background" shapes.
  lwTerrain,
  lwStrands,
  lwBurst,
  lwContour,
  lwWeave,
  lwHalftone,
  // Scene shaders: Buffer A is a GLB scene rather than GLSL.
  neonCity,
  office,
  neapolis,
  leviathan,
  gutFarm,
  seawall,
  engineRoom,
  mandeg,
  derelict,
  substation,
  trassa,
  mikrorayon,
  monument,
  bonebound,
  reaktor,
  tropis,
];

/** Fresh camera / motion rig defaults. */
export function defaultCamera(): CameraConfig {
  return {
    mode: 'bpm',
    bpm: 128,
    orbitSpeed: 0.3,
    distance: 1.0,
    height: 0.0,
    fov: 60,
    audioBand: 'low',
    reactAmount: 1.5,
    cutChance: 0.5,
  };
}

export function getShader(id: string): ShaderDef {
  return SHADERS.find((s) => s.id === id) || SHADERS[0];
}

/** Fresh audio-gated motion defaults (gentle drift when silent). */
export function defaultMotion(): MotionConfig {
  return { audioGated: true, idle: 0.12, gain: 1.2 };
}

/** Merge a saved post-FX config over the defaults, per filter. */
function mergePostFX(base: PostFXConfig, saved: any): PostFXConfig {
  if (!saved || typeof saved !== 'object') return base;
  const out = { ...base } as PostFXConfig;
  (Object.keys(base) as (keyof PostFXConfig)[]).forEach((k) => {
    if (saved[k]) out[k] = { ...base[k], ...saved[k] };
  });
  return out;
}

/**
 * Fresh 3D-model overlay defaults, including the full MeshRitual engine
 * (per-part allocation / fracture / physics / screen-capture).
 */
export function defaultModel(): ModelConfig {
  return {
    visible: true,
    scale: 1,
    opacity: 1,
    posX: 0,
    posY: 0,
    posZ: 0,
    bpm: 0,
    motion: 'spin',
    motionAmount: 1,
    quality: 1,
    mode: 'none',
    parts: {},
    fracture: {
      fragments: 40,
      explodeBand: 'low',
      explodeAmount: 1.0,
      spinBand: 'high',
      spinAmount: 1.0,
      scaleBand: 'mid',
      scaleAmount: 0.5,
      distribute: true,
      visible: true,
      physics: {
        enabled: false,
        gravity: 1.0,
        burstStrength: 1.0,
        spin: 2.0,
        restitution: 0.4,
        floor: true,
        beatBand: 'low',
        beatThreshold: 0.4,
        beatAction: 'pulse',
        implodeStrength: 6.0,
      },
    },
    capture: {
      source: 'screen',
      cameraId: '',
      mirror: true,
      opacity: 0.85,
      scale: 1.0,
      mode: 'background',
      blend: 'normal',
      reactive: true,
      reactiveBand: 'low',
      visible: true,
      fps: 30,
    },
  };
}

/**
 * Fresh video-clip defaults. Slicing is off and the rate is flat: a clip
 * should play as itself until it is asked not to.
 */
export function defaultVideo(): VideoConfig {
  return {
    visible: true,
    opacity: 1,
    blend: 'normal',
    fit: 'cover',
    surface: 'off',
    surfaceThreshold: 0.35,
    surfaceSoftness: 0.25,
    warp: 0,
    scale: 1,
    loop: true,
    playing: true,
    speed: 1,
    speedBand: 'none',
    speedAmount: 0.6,
    slices: 8,
    sliceDrift: 1,
    sliceMode: 'off',
    sliceDiv: 1,
    fps: 30,
  };
}

/**
 * Fresh text-layer defaults. Nothing is typed yet, so the layer draws nothing
 * whatever its settings say; one bar per run is a sensible tempo to land on.
 */
export function defaultText(): TextConfig {
  return {
    visible: true,
    content: '',
    effect: 'type',
    opacity: 1,
    blend: 'normal',
    size: 0.07,
    color: '#ffffff',
    align: 'center',
    posX: 0,
    posY: 0,
    lineHeight: 1.35,
    wrap: 0.8,
    beats: 8,
    loop: true,
    hold: false,
    band: 'none',
    amount: 0.5,
  };
}

/** Fresh global post-FX defaults (all off). */
export function defaultStrobe(): StrobeConfig {
  return {
    on: false,
    drive: 'tempo',
    rate: 8,
    division: 1,
    source: 'low',
    threshold: 0.6,
    style: 'white',
    color: '#ffffff',
    intensity: 1,
    length: 40,
  };
}

export function defaultCamFx(): CamFxConfig {
  return {
    silhouette: { on: false, amount: 1.0, band: 'none' },
    displace: { on: false, amount: 0.5, band: 'none' },
    colourise: { on: false, amount: 0.8, band: 'none' },
    trails: { on: false, amount: 0.7, band: 'none' },
    invert: false,
    key: 0.35,
  };
}

function mergeCamFx(base: CamFxConfig, saved: any): CamFxConfig {
  if (!saved || typeof saved !== 'object') return base;
  const out: any = { ...base };
  for (const k of ['silhouette', 'displace', 'colourise', 'trails'] as const) {
    out[k] = { ...base[k], ...(saved[k] || {}) };
  }
  if (typeof saved.invert === 'boolean') out.invert = saved.invert;
  if (Number.isFinite(saved.key)) out.key = Math.min(1, Math.max(0, saved.key));
  return out;
}

export function defaultPostFX(): PostFXConfig {
  return {
    pixelate: { on: false, amount: 0.4, band: 'none' },
    edge: { on: false, amount: 0.6, band: 'none' },
    posterize: { on: false, amount: 0.5, band: 'none' },
    rgbShift: { on: false, amount: 0.4, band: 'none' },
    scanlines: { on: false, amount: 0.5, band: 'none' },
    glitch: { on: false, amount: 0.5, band: 'none' },
    mosaic: { on: false, amount: 0.5, band: 'none' },
    datamosh: { on: false, amount: 0.5, band: 'none' },
  };
}

/**
 * Merge a saved model config over the defaults. The per-part map is always
 * reset (parts are rebuilt when a model is decomposed), and the fracture /
 * physics / capture sub-objects merge deeply so new fields get defaults.
 */
function mergeModel(base: ModelConfig, saved: any): ModelConfig {
  if (!saved || typeof saved !== 'object') return base;
  return {
    ...base,
    ...saved,
    quality: Math.min(1, Math.max(0.25, Number(saved.quality) || base.quality)),
    parts: {}, // rebuilt per loaded model
    fracture: {
      ...base.fracture,
      ...(saved.fracture || {}),
      physics: { ...base.fracture.physics, ...(saved.fracture?.physics || {}) },
    },
    capture: { ...base.capture, ...(saved.capture || {}) },
  };
}

/** Build the per-shader element settings from a shader's declared defaults. */
function defaultShaderSetting(def: ShaderDef): ShaderSetting {
  const elements: ShaderSetting['elements'] = {};
  for (const el of def.elements) {
    elements[el.id] = {
      band: el.defaultBand,
      amount: el.defaultAmount,
      level: el.defaultLevel ?? 0,
      visible: el.defaultVisible,
    };
    if (el.defaultColor) elements[el.id].color = el.defaultColor;
  }
  return { elements };
}

/** Fresh configuration covering every registered shader. */
export function defaultConfig(): ShaderRitualConfig {
  const shaders: Record<string, ShaderSetting> = {};
  for (const def of SHADERS) shaders[def.id] = defaultShaderSetting(def);
  return {
    activeShader: SHADERS[0].id,
    renderScale: 1,
    fftSmoothing: 0.7,
    sensitivity: { low: 1.5, mid: 1.5, high: 2.5 },
    thresholds: { low: 0.15, mid: 0.15, high: 0.15 },
    camera: defaultCamera(),
    motion: defaultMotion(),
    overlay: { enabled: false, shader: 'pulsar', blend: 'add', opacity: 1 },
    video: defaultVideo(),
    text: defaultText(),
    postfx: defaultPostFX(),
    camfx: defaultCamFx(),
    strobe: defaultStrobe(),
    audio: defaultAudio(),
    model: defaultModel(),
    shaders,
  };
}

/**
 * Merge a (possibly stale) saved config over current registry defaults so new
 * shaders / elements always appear with sane defaults.
 */
export function sanitizeConfig(saved: any): ShaderRitualConfig {
  const base = defaultConfig();
  if (!saved || typeof saved !== 'object') return base;

  const merged: ShaderRitualConfig = {
    ...base,
    ...saved,
    sensitivity: { ...base.sensitivity, ...(saved.sensitivity || {}) },
    thresholds: { ...base.thresholds, ...(saved.thresholds || {}) },
    camera: { ...base.camera, ...(saved.camera || {}) },
    motion: { ...base.motion, ...(saved.motion || {}) },
    overlay: { ...base.overlay, ...(saved.overlay || {}) },
    video: { ...base.video, ...(saved.video || {}) },
    text: { ...base.text, ...(saved.text || {}) },
    postfx: mergePostFX(base.postfx, saved.postfx),
    camfx: mergeCamFx(base.camfx, saved.camfx),
    // A strobe never starts running from a saved session: it waits to be
    // switched on, whatever it was doing when the page closed.
    strobe: { ...base.strobe, ...(saved.strobe || {}), on: false },
    audio: mergeAudio(base.audio, saved.audio),
    model: mergeModel(base.model, saved.model),
    shaders: { ...base.shaders },
  };
  merged.renderScale = Math.min(1, Math.max(0.25, Number(merged.renderScale) || 1));
  // A saved config is whatever was in storage, so the cap is enforced on the
  // way in as well as in the editor.
  merged.text.content = String(merged.text.content ?? '').slice(0, TEXT_MAX);

  for (const def of SHADERS) {
    const savedShader = saved.shaders?.[def.id];
    const baseShader = base.shaders[def.id];
    const elements = { ...baseShader.elements };
    for (const el of def.elements) {
      const savedEl = savedShader?.elements?.[el.id];
      if (savedEl) elements[el.id] = { ...elements[el.id], ...savedEl };
      // A colour comes back from storage as whatever was saved; anything that
      // is not a #rrggbb string would reach the shader as black.
      if (el.defaultColor && !/^#[0-9a-fA-F]{6}$/.test(String(elements[el.id].color))) {
        elements[el.id].color = el.defaultColor;
      }
    }
    merged.shaders[def.id] = { elements };
  }

  if (!SHADERS.some((s) => s.id === merged.activeShader)) {
    merged.activeShader = base.activeShader;
  }
  if (!SHADERS.some((s) => s.id === merged.overlay.shader)) {
    merged.overlay = { ...merged.overlay, shader: base.overlay.shader };
  }
  return merged;
}
