# Brief: rebuild Trassa's visuals for a PS5-like look, using Blender via the Blender MCP

Meant for a Claude Code session on the user's Mac with the Blender MCP
connected. Use it. The user wants the **Trassa** scene shader to look much
closer to a current-gen (PS5) game. The current assets are scanned/Sketchfab
models that look rough, and they want them **replaced** with more beautifully
rendered objects and assets.

## First
1. Make sure the branch has the latest Trassa (`5cd3f8b` or later; this file
   arrived with it).
2. Read `shaders/scene-trassa.ts`, `shaders/scene-kit.ts`, `types.ts`
   (`SceneSpec` / `SceneRuntime`), `shader-layer.ts` (how a scene renders into
   an HDR target that the image pass then grades), `tools/prep-trassa.mjs`,
   and one other scene for patterns (`shaders/scene-engine-room.ts`).

## How Trassa works now (keep this behaviour)
- **The scene:** a post-Cold-War road trip for minimal wave, synthwave,
  gothwave and post-punk. A Lada drives an endless road through ruins, with
  day, dusk (synthwave sun) and night.
- **The car stays at the origin facing -z; the world scrolls.** Roadside
  things recycle on a 900 m loop (`LOOP`, `wrapZ`). Bends and hills are done
  arcade-style:
  - `bendVertex` bends the road, shoulders and ground in the vertex shader.
  - `onRoad` places objects on the same curve.
  - The `turns` element sets how winding the road is.
- **Keep every element id and its behaviour**, so saved settings and MIDI
  mappings keep working: `view`, `time`, `turns`, `speed`, `headlights`,
  `taillights`, `roadlines`, `lamps`, `rain`, `thunder`, `wind`,
  `searchlights`, `beacons`, `sun`, `haze`, `retro`, `film`, `grain`,
  `leaks`, `bloom`.
- **The audio triggers are tuned to the user's track "Jago Kandang"**
  (8110118); keep these:
  - Headlights flash to full beam when the Kick signal (`sig1`) is high:
    their gate is 0.85 on level + Kick × amount.
  - Thunder on Kick over 0.75, at most one every 6 s.
  - Searchlights on Mid over 0.65, held 1.5 s.
  - Rain follows High (the hi-hats); road lines glow with the Kick; beacons
    blink with High.
  - The switches are `makeGate` in `shaders/scene-kit.ts`. Hit effects use
    wall-clock time.

## What to build
### Assets (in Blender, exported to one GLB, e.g. `public/scenes/trassa-hd.glb`)
- **Sources:** prefer CC0 (Poly Haven: the Blender MCP has Poly Haven tools)
  or CC-BY. If the Blender MCP has a Sketchfab key, use Sketchfab models too.
- **Licences:** do **not** use CC-BY-NC or other non-commercial licences; the
  user performs live. Credit every CC-BY asset in README > Credits, in the
  same style as the existing entries.
- **The car:** a Soviet-era car, PBR: clearcoat paint, chrome, glass, working
  headlight and taillight meshes. You can keep the Lada ("Old Car - VAZ 2107"
  by Arkady Gribachev, CC-BY; the source is `tools/source/old-car-vaz-2107.glb`
  if present) but rebuild its materials properly, or find a better one.
- **Road:** a road tile that repeats seamlessly along its length, with PBR
  asphalt (cracks, patches, puddle masks, worn lines), gravel shoulders, and a
  verge with weeds or dry grass.
- **Roadside props:** concrete barriers, guardrails, wooden utility poles with
  insulators, Soviet street lamps, road signs, dead trees, rocks, rusted wrecks
  and barrels.
- **Buildings:** a few Soviet panel blocks and ruins (procedural in Blender is
  fine), with PBR concrete, broken windows and some lit windows.
- **Horizon:** cooling towers and a radio mast.
- **Skies:** HDR skies for day, dusk and night. Poly Haven HDRIs at 2k is
  fine; ship them as `.hdr` or `.exr` under `public/`.
- **Bake** AO or lightmaps where it helps (Cycles).
- **Name each prop's root** so the code can find it.
- **Size budget:** keep the shipped total around 40 MB. Use Meshopt and WebP
  via `@gltf-transform`, as `tools/prep-trassa.mjs` does, and commit a prep or
  export script under `tools/`.

### Rendering, in `shaders/scene-trassa.ts`
- **Image-based lighting from the HDR skies** (PMREM), crossfading by time of
  day, plus a matching sky background. You can keep the striped synthwave sun
  at dusk as an option.
- **A real-time sun or moon shadow** that follows the car. The app shares one
  `WebGLRenderer`, so enable its shadow map in `setup`.
- **Car paint:** `MeshPhysicalMaterial` with clearcoat.
- **Wet road:** rain makes it reflective (roughness down, puddles).
- **Light:** volumetric headlight beams and light shafts from the sun.
- **Image pass:** lens flares, speed-based radial motion blur (the image
  shader can read `speed_react`), and filmic tone mapping.
- **New defaults:** `retro` hidden or 0, `film` on Clean with subtle grain.
  Keep Retro 3D and Super 8/VHS as options.
- **Performance:** keep 60 fps on the Mac. Don't draw buildings beyond the
  fog, and consider instancing repeated props.

## Done when
- `./node_modules/.bin/tsc --noEmit -p .` and `./node_modules/.bin/vite build`
  pass.
- In the running app, Trassa looks clearly current-gen in every view (Chase,
  Side, Hood, Aerial, Roadside) and time of day, with the audio-reactive
  elements still working.
- Commit, then push to a new branch `claude/trassa-hd`.
- Tell the user what changed and the final asset sizes.
