/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/*
 * The current-gen finish for the Soviet scenes, after the scene renders and
 * before bloom and the grade:
 *
 *   GTAO          contact shadows wherever things meet: under the sills, at
 *                 the foot of a wall, round a boot in the snow
 *   depth of field  focused on a distance, the rest going soft
 *   light shafts  rays streaming from the lamps, the star, the headlights
 *   lens          ghosts mirrored across the frame from the brightest
 *                 lights, and a blue anamorphic streak through them
 *
 * And a planar mirror for wet ground: the scene drawn again from under the
 * plaza, for real reflections of the neon, the lamps and the dancers.
 */

const fxVertex = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const fxFragment = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uRes;
uniform float uNear;
uniform float uFar;
uniform float uFocus;
uniform float uAperture;
uniform float uLens;
uniform float uShafts;
uniform vec2 uLightPos[4];
uniform vec3 uLightCol[4];
uniform float uLightK[4];
uniform float uComic;
uniform float uInk;
uniform float uAction;
uniform float uSeed;
uniform float uHatch;
varying vec2 vUv;
float viewZ(vec2 uv){
  float z = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
float coc(float z){ return clamp(abs(z - uFocus) / max(z, 0.1) * uAperture * 0.9, 0.0, 1.0); }
float hashC(float n){ return fract(sin(n * 91.7) * 43758.5453); }
void main(){
  vec2 uv = vUv;
  vec3 c = texture2D(tColor, uv).rgb;
  float z = viewZ(uv);
  if (uComic > 0.0) {
    // Comic: ink. Outlines where the depth jumps, crease lines where it bends
    // (near things only), detail lines where the light changes hard; action
    // lines in from the frame's edges on the kick. Ink is written as -8, which
    // no light can be, so the image shader can find it after the bloom.
    vec2 px = uInk * max(1.0, uRes.y / 640.0) / uRes;
    float zl = viewZ(uv - vec2(px.x, 0.0)), zr = viewZ(uv + vec2(px.x, 0.0));
    float zd = viewZ(uv - vec2(0.0, px.y)), zu = viewZ(uv + vec2(0.0, px.y));
    float sil = max(max(abs(zl - z), abs(zr - z)), max(abs(zu - z), abs(zd - z))) / max(min(min(zl, zr), min(zu, min(zd, z))), 0.1);
    float crease = (abs(zl + zr - 2.0 * z) + abs(zu + zd - 2.0 * z)) / max(z, 0.1);
    // Selective, as in a Spider-Verse frame: silhouettes, and creases only on what is close.
    float ink = step(0.12, sil) + step(0.02, crease) * (1.0 - smoothstep(6.0, 14.0, z));
    // Out of focus is out of register, not blurred: the red and the blue
    // plates slip apart, more the further from the focus.
    float mis = clamp(abs(z - uFocus) / max(z, 0.1), 0.0, 1.0) * 3.5 * max(1.0, uRes.y / 640.0);
    vec2 mo = vec2(1.0, 0.35) * mis / uRes;
    c = vec3(texture2D(tColor, uv + mo).r, c.g, texture2D(tColor, uv - mo).b);
    if (uHatch > 0.0 && z < uFar * 0.5) {
      // Hatching in the shadows of near things, cross-hatched in the darkest;
      // the strokes wobble a little, as a pen's do.
      float Lh = dot(c, vec3(0.3, 0.59, 0.11));
      float sp = max(5.0, uRes.y / 150.0);
      vec2 f = gl_FragCoord.xy + vec2(sin(gl_FragCoord.y * 0.045), sin(gl_FragCoord.x * 0.037)) * 1.6;
      float d1 = abs(fract((f.x * 0.8 + f.y) / sp) - 0.5);
      float d2 = abs(fract((f.x * 0.8 - f.y) / sp) - 0.5);
      float near = 1.0 - smoothstep(40.0, 140.0, z);
      float k1 = (1.0 - smoothstep(0.012, 0.012 + 0.09 * uHatch, Lh)) * near;
      float k2 = (1.0 - smoothstep(0.004, 0.004 + 0.03 * uHatch, Lh)) * near;
      ink += step(0.08, k1) * step(d1, 0.05 + 0.12 * k1) + step(0.08, k2) * step(d2, 0.04 + 0.1 * k2);
    }
    if (uAction > 0.0) {
      vec2 q = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
      float a = atan(q.y, q.x) / 6.28318 * 140.0;
      float k = floor(a);
      float w = abs(fract(a) - 0.5) * 2.0;
      float on = step(0.55, hashC(k + uSeed)) * step(w, 0.35 + 0.3 * hashC(k * 3.1 + uSeed));
      ink += on * step(0.32 + 0.25 * hashC(k * 7.7 + uSeed) + (1.0 - uAction) * 0.5, length(q));
    }
    gl_FragColor = ink > 0.5 ? vec4(-8.0, -8.0, -8.0, 1.0) : vec4(c, 1.0);
    return;
  }
  // Depth of field: a golden-angle gather, each tap weighted by its own blur
  // so a sharp subject does not smear over a soft background.
  float r0 = coc(z);
  if (r0 > 0.03) {
    vec3 acc = c; float ws = 1.0;
    for (int i = 0; i < 24; i++) {
      float fi = float(i) + 0.5;
      float rr = sqrt(fi / 24.0) * r0 * 12.0;
      float a = fi * 2.39996;
      vec2 o = vec2(cos(a), sin(a)) * rr / uRes;
      float w = coc(viewZ(uv + o));
      acc += texture2D(tColor, uv + o).rgb * w;
      ws += w;
    }
    c = acc / ws;
  }
  // Light shafts: march toward each light, gathering what is brighter than
  // white, falling off along the way and away from the light.
  for (int l = 0; l < 4; l++) {
    if (uLightK[l] <= 0.0) continue;
    vec2 dir = uLightPos[l] - uv;
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 20; i++) {
      float s = float(i) / 20.0;
      vec3 p = texture2D(tColor, uv + dir * s).rgb;
      acc += max(p - 1.0, 0.0) * (1.0 - s);
    }
    c += acc / 20.0 * uLightCol[l] * uLightK[l] * uShafts * smoothstep(0.9, 0.0, length(dir * vec2(uRes.x / uRes.y, 1.0)));
  }
  // Lens: ghosts mirrored through the centre, and a blue streak.
  if (uLens > 0.0) {
    vec2 g = vec2(1.0) - uv;
    vec2 gd = (vec2(0.5) - g) * 0.55;
    vec3 gh = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 p = g + gd * float(i);
      float fall = 1.0 - smoothstep(0.0, 0.75, length(vec2(0.5) - p));
      gh += max(texture2D(tColor, p).rgb - 1.5, 0.0) * fall * mix(vec3(1.0, 0.5, 0.3), vec3(0.3, 0.6, 1.0), float(i) / 3.0);
    }
    vec3 st = vec3(0.0);
    for (int i = -12; i <= 12; i++) {
      st += max(texture2D(tColor, uv + vec2(float(i) * 7.0 / uRes.x, 0.0)).rgb - 2.0, 0.0) * (1.0 - abs(float(i)) / 13.0);
    }
    c += (gh * 0.12 + st * vec3(0.3, 0.5, 1.0) * 0.035) * uLens;
  }
  gl_FragColor = vec4(c, 1.0);
}`;

export interface CinemaLight { pos: THREE.Vector3; color: THREE.Color; k: number }

export class Cinema {
  private beauty: THREE.WebGLRenderTarget;
  private aoOut: THREE.WebGLRenderTarget;
  private gtao: GTAOPass;
  private fx: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  /** Glows and particles: hidden from the occlusion pass, which would read them as solid. */
  private glows: THREE.Object3D[] = [];
  private v = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    const depthTexture = new THREE.DepthTexture(4, 4);
    // Four samples a pixel: smooth edges on cables, fronds and rails.
    this.beauty = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthTexture, depthBuffer: true, samples: 4 });
    this.aoOut = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    this.gtao = new GTAOPass(scene, camera, 4, 4);
    this.gtao.output = GTAOPass.OUTPUT.Default;
    this.gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.4, thickness: 1.2, scale: 1.4, samples: 16 });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    this.fx = new THREE.ShaderMaterial({
      vertexShader: fxVertex, fragmentShader: fxFragment, depthTest: false, depthWrite: false,
      uniforms: {
        tColor: { value: null }, tDepth: { value: depthTexture }, uRes: { value: new THREE.Vector2(4, 4) },
        uNear: { value: 0.1 }, uFar: { value: 1000 }, uFocus: { value: 20 }, uAperture: { value: 0 },
        uLens: { value: 0 }, uShafts: { value: 0 },
        uLightPos: { value: [0, 1, 2, 3].map(() => new THREE.Vector2()) },
        uLightCol: { value: [0, 1, 2, 3].map(() => new THREE.Color()) },
        uLightK: { value: [0, 0, 0, 0] },
        uComic: { value: 0 }, uInk: { value: 1 }, uAction: { value: 0 }, uSeed: { value: 0 }, uHatch: { value: 0 },
      },
    });
    this.quad = new FullScreenQuad(this.fx);
  }

  /** The frame's depth, for a pass that follows (the haze). */
  get depth(): THREE.DepthTexture { return this.beauty.depthTexture!; }

  /** How far, in the scene's own units, occlusion reaches. */
  occlusion(radius: number, scale = 1.4) { this.gtao.updateGtaoMaterial({ radius, distanceExponent: 1.4, thickness: radius * 1.33, scale, samples: 16 }); }

  /** Find the scene's glows (additive or point sprites), once it is built. */
  collectGlows() {
    this.glows = [];
    this.scene.traverse((o: any) => {
      const m = o.material as THREE.Material | undefined;
      // And anything marked far (a skyline kilometres off), whose depth the occlusion pass misreads as a crease.
      if (o.isSprite || o.isPoints || o.isLine || o.userData.far || (m && (m.blending === THREE.AdditiveBlending || m.transparent))) this.glows.push(o);
    });
  }

  setSize(w: number, h: number) {
    this.beauty.setSize(w, h);
    this.aoOut.setSize(w, h);
    this.gtao.setSize(w, h);
    (this.fx.uniforms.uRes.value as THREE.Vector2).set(w, h);
  }

  /**
   * Render the scene and finish it into `out`. `ao` scales the occlusion
   * (0 skips it); `aperture` 0 turns depth of field off.
   */
  render(r: THREE.WebGLRenderer, out: THREE.WebGLRenderTarget, opts: {
    ao: number; focus: number; aperture: number; lens: number; shafts: number; lights: CinemaLight[]; clear: THREE.Color;
    /** Comic ink (Tropis): line width in pixels at 640 lines, and the kick's action lines 0..1 with their seed. */
    comic?: { ink: number; action: number; seed: number; hatch?: number };
  }) {
    r.setRenderTarget(this.beauty);
    r.setClearColor(opts.clear, 1);
    r.clear(true, true, false);
    r.render(this.scene, this.camera);
    let src = this.beauty.texture;
    if (opts.ao > 0.01) {
      // The occlusion pass draws the scene twice more; shadows don't change.
      const auto = r.shadowMap.autoUpdate;
      r.shadowMap.autoUpdate = false;
      const was = this.glows.map((o) => o.visible);
      for (const o of this.glows) o.visible = false;
      this.gtao.blendIntensity = Math.min(1, opts.ao);
      this.gtao.render(r, this.aoOut, this.beauty);
      this.glows.forEach((o, i) => { o.visible = was[i]; });
      r.shadowMap.autoUpdate = auto;
      src = this.aoOut.texture;
    }
    const u = this.fx.uniforms;
    u.tColor.value = src;
    u.uNear.value = this.camera.near;
    u.uFar.value = this.camera.far;
    u.uFocus.value = opts.focus;
    u.uAperture.value = opts.aperture;
    u.uLens.value = opts.lens;
    u.uShafts.value = opts.shafts;
    u.uComic.value = opts.comic ? 1 : 0;
    if (opts.comic) { u.uInk.value = opts.comic.ink; u.uAction.value = opts.comic.action; u.uSeed.value = opts.comic.seed; u.uHatch.value = opts.comic.hatch ?? 0; }
    for (let i = 0; i < 4; i++) {
      const L = opts.lights[i];
      if (!L || L.k <= 0) { u.uLightK.value[i] = 0; continue; }
      this.v.copy(L.pos).project(this.camera);
      const behind = this.v.z > 1;
      (u.uLightPos.value[i] as THREE.Vector2).set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5);
      (u.uLightCol.value[i] as THREE.Color).copy(L.color);
      u.uLightK.value[i] = behind ? 0 : L.k;
    }
    r.setRenderTarget(out);
    this.quad.render(r);
  }
}

/**
 * A planar mirror at y = height, for wet ground: the scene drawn again from
 * a camera reflected through the plane, into a texture the ground's own
 * material samples (distorted by its ripples, mixed in by its wetness).
 */
export class Mirror {
  readonly target: THREE.WebGLRenderTarget;
  readonly textureMatrix = new THREE.Matrix4();
  private cam = new THREE.PerspectiveCamera();
  private d = new THREE.Vector3();
  constructor(public height = 0) {
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
  }
  setSize(w: number, h: number) { this.target.setSize(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2))); }
  update(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[], clear: THREE.Color) {
    const c = this.cam;
    c.copy(camera);
    c.position.y = 2 * this.height - camera.position.y;
    camera.getWorldDirection(this.d);
    this.d.y *= -1;
    c.up.set(camera.up.x, -camera.up.y, camera.up.z);
    c.lookAt(this.d.add(c.position));
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);
    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    for (const o of hide) o.visible = false;
    r.setRenderTarget(this.target);
    r.setClearColor(clear, 1);
    r.clear(true, true, false);
    r.render(scene, c);
    for (const o of hide) o.visible = true;
    r.shadowMap.autoUpdate = auto;
  }
}
