/**
 * 武陵仙境 — Wuling Dreamscape
 *
 * A serene, surreal valley of quartz-sandstone columns in the manner of
 * Zhangjiajie. Walk the forest floor and the summits, or summon the sword and
 * fly. Everything in here is generated at load time from a single seed.
 */

import * as THREE from 'three';

import { Engine } from './core/engine.js';
import { Input } from './core/input.js';
import { Audio } from './core/audio.js';
import { Hud, Loader } from './ui/hud.js';

import { createWorld } from './world/worldgen.js';
import { createSky } from './world/sky.js';
import { buildTerrain } from './world/terrainMesh.js';
import { buildPillars } from './world/pillarMesh.js';
import { buildIslands } from './world/islands.js';
import { buildUndergrowth, buildGroundCover } from './world/vegetation.js';
import { buildTrails } from './world/trails.js';
import { scatterForest } from './world/scatter.js';
import { Forest } from './world/forest.js';
import { buildObstacleField } from './world/obstacles.js';
import { planRuins, buildRuins } from './world/ruins.js';
import { planBridges, buildBridges } from './world/bridges.js';
import { buildPaddyWater } from './world/paddies.js';
import { updateWind } from './world/wind.js';
import { smoothMax } from './world/noise.js';
import { resolvePillarPenetration } from './player/physics.js';
import { buildWater } from './world/water.js';
import { buildMist, buildParticles, buildSparkles } from './world/atmosphere.js';
import { buildBirds } from './world/birds.js';
import { buildFish } from './world/fish.js';
import { WaterFx } from './world/waterfx.js';

import { PlayerController, MODE } from './player/controller.js';

const INTRO_DURATION = 8.0;
const INTRO_BLEND = 2.6;

/**
 * URL options, handy for sharing a view and for the automated tests:
 *   ?quality=low|medium|high   render budget
 *   ?seed=12345                a different valley
 *   ?nointro=1                 skip the opening camera sweep
 *   ?autostart=1               enter the world without the title screen
 */
const params = new URLSearchParams(location.search);
const SEED = Number(params.get('seed')) || 20240815;
const QUALITY = ['low', 'medium', 'high'].includes(params.get('quality'))
  ? params.get('quality')
  : 'medium';
const SKIP_INTRO = params.get('nointro') === '1';
const AUTOSTART = params.get('autostart') === '1';

const game = {
  ready: false,
  started: false,
  photoMode: false,
  muted: false,
  intro: 0,
  introActive: false,
  stats: {},
};

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

async function boot() {
  const loader = new Loader();

  try {
    const canvas = document.getElementById('scene');

    loader.progress(0.03, '点亮画布 · starting renderer');
    await nextFrame();
    const engine = new Engine(canvas, QUALITY);
    game.engine = engine;

    loader.progress(0.1, '开天辟地 · shaping the land');
    await nextFrame();
    const world = createWorld(SEED);
    game.world = world;

    loader.progress(0.18, '布云列日 · hanging the sky');
    await nextFrame();
    const sky = createSky(engine.scene);
    game.sky = sky;

    loader.progress(0.22, '踏出小径 · treading the paths');
    await nextFrame();
    const trails = buildTrails(world);
    game.trails = trails;

    loader.progress(0.28, '铺陈山谷 · laying the valley');
    await nextFrame();
    // Wider than the playable bowl so the mesh edge stays behind the rim
    // ridge and out of sight.
    const terrain = buildTerrain(world, trails, { size: 3600, segments: 576 });
    engine.scene.add(terrain.mesh);

    loader.progress(0.42, '立起千峰 · raising the columns');
    await nextFrame();
    const pillars = buildPillars(world);
    engine.scene.add(pillars.group);

    loader.progress(0.54, '悬浮仙岛 · setting the islands adrift');
    await nextFrame();
    const islands = buildIslands(world);
    engine.scene.add(islands.group);

    loader.progress(0.60, '播种成林 · seeding the forest');
    await nextFrame();
    // Ruins are planned before anything is scattered, so the forest knows
    // to keep out of their courtyards.
    const ruinPlan = planRuins(world, trails);
    world.ruinSites = ruinPlan.sites;
    const ruins = buildRuins(world, ruinPlan);
    engine.scene.add(ruins.group);

    const paddyWater = buildPaddyWater(world);
    engine.scene.add(paddyWater.group);

    const bridgeSpans = planBridges(world);
    const bridges = buildBridges(world, bridgeSpans);
    engine.scene.add(bridges.group);

    const scattered = scatterForest(world, trails, { quality: QUALITY });

    loader.progress(0.68, '生枝展叶 · growing branch and leaf');
    await nextFrame();
    const forest = new Forest(world, scattered.placements, { quality: QUALITY });
    engine.scene.add(forest.group);
    game.forest = forest;

    loader.progress(0.74, '铺陈草木 · laying the undergrowth');
    await nextFrame();
    const undergrowth = buildUndergrowth(world, trails, QUALITY);
    engine.scene.add(undergrowth.group);
    game.undergrowth = undergrowth;

    loader.progress(0.80, '立木为障 · making the wood solid');
    await nextFrame();
    // Everything with real bulk, so the player cannot walk through a trunk.
    world.obstacles = buildObstacleField(world, scattered.placements, {
      ...undergrowth.solids,
      ruins: ruins.solids,
    });

    loader.progress(0.76, '引水飞瀑 · letting the water fall');
    await nextFrame();
    const water = buildWater(world, sky);
    engine.scene.add(water.group);
    game.water = water;

    loader.progress(0.82, '起云海 · raising the sea of mist');
    await nextFrame();
    const mist = buildMist(world, QUALITY);
    engine.scene.add(mist.group);
    const particles = buildParticles(QUALITY);
    engine.scene.add(particles.group);
    const birds = buildBirds(world, { quality: QUALITY });
    engine.scene.add(birds.group);
    const sparkles = buildSparkles(undergrowth.sparkSeeds, undergrowth.fungiColors, QUALITY);
    engine.scene.add(sparkles.points);
    const fish = buildFish(world, { quality: QUALITY });
    engine.scene.add(fish.group);
    game.fish = fish;
    const waterFx = new WaterFx(engine.scene, { water });
    game.waterFx = waterFx;

    loader.progress(0.88, '唤剑 · calling the blade');
    await nextFrame();
    const controller = new PlayerController(world, engine.camera, engine.scene);
    game.controller = controller;

    const cover = buildGroundCover(world, trails, QUALITY);
    engine.scene.add(cover.group);
    game.cover = cover;
    cover.update(controller.position.x, controller.position.z);
    forest.update(engine.camera, true);
    undergrowth.update(engine.camera);

    const input = new Input(canvas);
    const audio = new Audio();
    const hud = new Hud();
    game.input = input;
    game.audio = audio;
    game.hud = hud;

    controller.events.onMount = () => {
      audio.summon();
      hud.say('御剑 · the blade answers');
    };
    controller.events.onDismount = () => audio.dismount();
    controller.events.onEnterWater = (e) => {
      waterFx.splash(e.x, e.y, e.z, Math.max(3, e.impact));
      audio.splash(e.impact);
      hud.say(e.wasFlying ? '剑入寒潭 · the blade is quenched' : '入水 · into the water', 1800);
    };
    controller.events.onLeaveWater = () => {
      waterFx.splash(controller.position.x, controller.waterSurface, controller.position.z, 3);
      audio.splash(3);
    };
    controller.events.onLand = (f) => audio.land(f);
    controller.events.onStep = (s) => audio.footstep(s);

    loader.progress(0.94, '预热着色器 · compiling shaders');
    await nextFrame();
    // Compile everything up front so the first second is not a slideshow.
    if (engine.renderer.compileAsync) {
      await engine.renderer.compileAsync(engine.scene, engine.camera);
    } else {
      engine.renderer.compile(engine.scene, engine.camera);
    }

    game.stats = {
      pillars: world.pillars.length,
      islands: world.islands.length,
      lakes: world.lakes.length,
      waterfalls: water.falls.length,
      trails: trails.paths.length,
      trailKm: +(trails.length / 1000).toFixed(2),
      ...birds.counts,
      ...fish.counts,
      sparkles: sparkles.count,
      terrainTris: terrain.triangleCount,
      pillarTris: pillars.triangleCount,
      trees: forest.treeCount,
      solids: world.obstacles.count,
      ...undergrowth.stats,
    };

    // ---------------------------------------------------------------
    // Frame
    // ---------------------------------------------------------------
    let wakeTimer = 0;
    const birdAnchor = new THREE.Vector3(controller.position.x, 0, controller.position.z);
    birds.reseat(controller.position.x, controller.position.z);

    const introStart = new THREE.Vector3();
    const introLook = new THREE.Vector3();
    const introCam = new THREE.Vector3();
    const liveCam = new THREE.Vector3();
    /** Smoothed camera height for the opening sweep. */
    let introHeight = null;
    /** Bearings ahead along the arc, so the lift anticipates the terrain. */
    const INTRO_LOOKAHEAD = [0, 0.07, 0.15, 0.24];
    const introAngle = controller.yaw;

    function step(dt, elapsed) {
      const state = input.sample();

      handleHotkeys();

      if (game.introActive) {
        game.intro += dt;
        const t = Math.min(1, game.intro / INTRO_DURATION);
        // Hold the player still and let the valley introduce itself.
        controller.update(dt, NEUTRAL_INPUT);
        runIntro(t, dt);
        if (game.intro >= INTRO_DURATION) game.introActive = false;
      } else {
        if (state.wheel) controller.addZoom(state.wheel);
        controller.update(dt, game.started ? state : NEUTRAL_INPUT);
      }

      // --- world systems -------------------------------------------
      sky.update(dt, engine.camera);
      water.update(dt, engine.camera);
      mist.update(dt, engine.camera);
      particles.update(dt, engine.camera);
      birds.update(dt, elapsed, controller.position);
      fish.update(dt, elapsed, engine.camera);
      sparkles.update(dt);
      hud.setUnderwater(waterFx.update(dt, engine.camera, world) * 0.9);
      // A wake, while swimming at the surface.
      if (controller.mode === 'swimming' && controller.submersion < 1.6 && controller.speed > 1.2) {
        wakeTimer -= dt;
        if (wakeTimer <= 0) {
          wakeTimer = 0.34;
          waterFx.ripple(
            controller.position.x,
            controller.waterSurface,
            controller.position.z,
            1.4 + controller.speed * 0.2
          );
        }
      }
      updateWind(dt);
      cover.update(controller.position.x, controller.position.z);
      if (Math.hypot(controller.position.x - birdAnchor.x, controller.position.z - birdAnchor.z) > 90) {
        birdAnchor.set(controller.position.x, 0, controller.position.z);
        birds.reseat(controller.position.x, controller.position.z);
      }
      forest.update(engine.camera);
      undergrowth.update(engine.camera);

      // Wind rises with speed and altitude.
      const flying = controller.mode === MODE.FLYING;
      audio.update(dt, {
        speed: flying ? controller.flySpeed : controller.speed,
        altitude: Math.max(0, controller.altitude),
        flying,
        submerged: waterFx.submersion,
      });

      hud.update(dt, {
        mode: controller.mode,
        flying,
        altitude: Math.max(0, controller.altitude),
        speed: flying ? controller.flySpeed : controller.speed,
        x: controller.position.x,
        z: controller.position.z,
        heading: controller.yaw,
        boundary: controller.boundaryWarning || 0,
      });

      if (hud.debug.classList.contains('open')) {
        const info = engine.info;
        hud.setDebug([
          `${engine.fps.toFixed(0)} fps`,
          `${info.calls} draw calls`,
          `${(info.triangles / 1000).toFixed(0)}k tris`,
          `trees ${forest.visibleCounts.join('/')}`,
          `cover ${cover.placed} | scenery ${undergrowth.visible ?? 0}`,
          `mode ${controller.mode}`,
          `pos ${controller.position.x.toFixed(1)} ${controller.position.y.toFixed(1)} ${controller.position.z.toFixed(1)}`,
        ]);
      }

      input.endFrame();
    }

    /**
     * The opening sweep.
     *
     * The camera orbits in from a hundred metres out, which means the ground
     * beneath it has nothing to do with the ground beneath the player — fly
     * the shot at a fixed height above the player and it ploughs straight
     * through the first hill in the way. So the height is lifted to clear the
     * land under the camera itself, sampled a little way ahead along the arc
     * so the rise begins before the hill arrives, and smoothed over time so
     * the lift reads as a glide rather than a bump.
     */
    function runIntro(t, dt) {
      const e = t * t * (3 - 2 * t);
      const ang = introAngle - 0.55 + t * 0.55;
      const dist = THREE.MathUtils.lerp(120, controller.distance, e);
      const height = THREE.MathUtils.lerp(78, 1.45, e);

      introStart.copy(controller.position);
      introLook.set(introStart.x, introStart.y + 1.4, introStart.z);

      const camX = introStart.x + Math.sin(ang) * dist;
      const camZ = introStart.z + Math.cos(ang) * dist;

      // Highest ground under the camera now and a moment from now.
      let ground = -Infinity;
      for (const ahead of INTRO_LOOKAHEAD) {
        const a = ang + ahead;
        ground = Math.max(
          ground,
          world.terrainHeight(introStart.x + Math.sin(a) * dist, introStart.z + Math.cos(a) * dist)
        );
      }

      // Clear the land generously while the shot is wide, barely at all once
      // it has closed in on the character.
      const clearance = THREE.MathUtils.lerp(2.5, 16, THREE.MathUtils.smoothstep(dist, 12, 110));
      const wanted = smoothMax(introStart.y + height, ground + clearance, 10);
      introHeight = introHeight === null
        ? wanted
        : introHeight + (wanted - introHeight) * Math.min(1, dt * 3.2);

      introCam.set(camX, introHeight, camZ);
      // And out of any column the arc happens to pass through.
      resolvePillarPenetration(world, introCam, 2.5);

      // Keep the live camera converging on the same bearing so the handover
      // at the end of the intro is invisible.
      controller.yaw = ang;

      const blend = THREE.MathUtils.clamp(
        (game.intro - (INTRO_DURATION - INTRO_BLEND)) / INTRO_BLEND,
        0,
        1
      );
      // The controller already placed the camera this frame; blend from the
      // cinematic sweep into it so the handover has no visible cut.
      liveCam.copy(engine.camera.position);
      engine.camera.position.lerpVectors(introCam, liveCam, blend);
      engine.camera.lookAt(introLook);
    }

    function handleHotkeys() {
      if (input.pressed('KeyH')) hud.toggleHelp();
      if (input.pressed('Escape')) hud.toggleHelp(false);
      if (input.pressed('KeyP')) {
        game.photoMode = !game.photoMode;
        hud.setPhotoMode(game.photoMode);
      }
      if (input.pressed('KeyM')) {
        game.muted = !game.muted;
        audio.setMuted(game.muted);
        hud.say(game.muted ? '静音 · muted' : '有声 · sound on', 1400);
      }
      if (input.pressed('KeyR')) {
        controller.teleport(world.spawn.x, world.spawn.z);
        if (controller.mode === MODE.FLYING) controller.toggleFlight();
        hud.say('归位 · returned to the valley', 1600);
      }
      if (input.pressed('Backquote')) hud.toggleDebug();
      if (input.pressed('Digit1')) setQuality('low');
      if (input.pressed('Digit2')) setQuality('medium');
      if (input.pressed('Digit3')) setQuality('high');
      if (game.introActive && anyStartKey()) {
        game.intro = INTRO_DURATION - INTRO_BLEND * 0.35;
      }
    }

    function anyStartKey() {
      return (
        input.pressed('Space') ||
        input.pressed('KeyW') ||
        input.pressed('KeyF') ||
        input.pressed('Enter')
      );
    }

    function setQuality(name) {
      engine.setQuality(name);
      hud.say(`画质 · quality: ${name}`, 1400);
    }

    canvas.addEventListener('click', () => {
      if (game.started && !input.locked) input.requestLock();
      audio.resume();
    });

    engine.start(step);
    game.ready = true;

    // Render one frame before declaring victory so a GPU failure surfaces here.
    await nextFrame();
    await nextFrame();

    const enterWorld = (withAudio) => {
      game.started = true;
      game.introActive = !SKIP_INTRO;
      game.intro = 0;
      if (withAudio) {
        audio.start();
        input.requestLock();
      }
      hud.say('欢迎来到武陵 · welcome to Wuling', 3200);
    };

    loader.ready(() => enterWorld(true));
    if (AUTOSTART) {
      loader.hide();
      enterWorld(false);
    }

    window.__GAME_READY__ = true;
    installTestHooks();
  } catch (err) {
    console.error(err);
    window.__GAME_ERROR__ = String(err && err.stack ? err.stack : err);
    loader.error(String(err && err.message ? err.message : err));
    throw err;
  }
}

const NEUTRAL_INPUT = {
  forward: 0,
  right: 0,
  jump: false,
  up: false,
  down: false,
  boost: false,
  toggleFly: false,
  lookDX: 0,
  lookDY: 0,
  wheel: 0,
};

/**
 * Hooks used by the automated tests to drive and inspect the running game.
 * Harmless in normal play; they only read state or forward real input.
 */
function installTestHooks() {
  window.__GAME__ = {
    get ready() {
      return game.ready;
    },
    get started() {
      return game.started;
    },
    get state() {
      const c = game.controller;
      const info = game.engine.info;
      // Simulation state, render counters and a little physics telemetry.
      return {
        mode: c.mode,
        x: c.position.x,
        y: c.position.y,
        z: c.position.z,
        altitude: c.altitude,
        speed: c.speed,
        flySpeed: c.flySpeed,
        grounded: c.grounded,
        charge: c.charge,
        yaw: c.yaw,
        pitch: c.pitch,
        camera: {
          x: game.engine.camera.position.x,
          y: game.engine.camera.position.y,
          z: game.engine.camera.position.z,
        },
        fps: game.engine.fps,
        frames: game.engine.frameCount,
        drawCalls: info.calls,
        triangles: info.triangles,
        geometries: info.geometries,
        textures: info.textures,
        programs: info.programs,
        introActive: game.introActive,
        pushed: !!game.controller.lastFlightResolve?.pushed,
        contactCount: game.controller.contactCount,
        speedOnContact: game.controller.speedOnContact,
        landed: !!game.controller.lastFlightResolve?.landed,
        groundBelow: game.controller.groundBelow,
        zoomBias: game.controller.zoomBias,
        distance: game.controller.distance,
        targetDistance: game.controller.targetDistance,
        wheelSeen: game.input.wheelEvents,
      };
    },
    get stats() {
      return game.stats;
    },
    start() {
      document.getElementById('enter')?.click();
    },
    skipIntro() {
      game.introActive = false;
      game.intro = INTRO_DURATION;
    },
    look(dx, dy) {
      game.input.injectLook(dx, dy);
    },
    teleport(x, z) {
      game.controller.teleport(x, z);
    },
    /** Place the player at an exact point, altitude included. */
    warp(x, y, z) {
      if (![x, y, z].every(Number.isFinite)) {
        throw new Error(`warp requires finite coordinates, got ${x}, ${y}, ${z}`);
      }
      const c = game.controller;
      c.position.set(x, y, z);
      c.velocity.set(0, 0, 0);
      c._firstFrame = true;
      c.trail.reset(c.position);
    },
    setLook(yaw, pitch) {
      game.controller.yaw = yaw;
      game.controller.pitch = pitch;
    },
    /** Show/hide a named top-level group, for visual diagnosis. */
    toggleLayer(name, visible) {
      const o = game.engine.scene.getObjectByName(name);
      if (o) o.visible = visible;
      return !!o;
    },
    /** Pixel statistics of the next rendered frame. */
    grabFrameStats() {
      return game.engine.grabFrameStats();
    },
    /** Signed distance from the player to a column's surface at their height.
     *  Negative means inside the rock. */
    pillarClearance(i) {
      const w = game.world;
      const c = game.controller;
      const p = w.pillars[i];
      if (!p) return null;
      const t = (c.position.y - p.baseY) / p.height;
      if (t < 0 || t > 1) return Infinity;
      const dx = c.position.x - p.x;
      const dz = c.position.z - p.z;
      const d = Math.hypot(dx, dz);
      return d - w.pillarRadiusFaceted(p, Math.atan2(dz, dx), t);
    },
    /** Index of the tallest column, for tests that want a dramatic one. */
    tallestPillar() {
      let best = 0;
      game.world.pillars.forEach((p, i) => {
        if (p.height > game.world.pillars[best].height) best = i;
      });
      return best;
    },
    /** How many distinct geometries and materials the scene actually holds.
     *  GPU uploads can never legitimately exceed this. */
    forestInfo() {
      return {
        trees: game.forest.treeCount,
        tiles: game.forest.tiles.length,
        visible: game.forest.visibleCounts.slice(),
        rebuilds: game.forest.rebuilds,
        geometryTriangles: game.forest.geometryTriangles,
      };
    },
    /** Per-level instance counts and the triangles each is costing. */
    forestLevels() {
      const f = game.forest;
      const rows = [];
      let total = 0;
      for (let lod = 0; lod < f.levels; lod++) {
        let count = 0;
        let tris = 0;
        for (const name of f.speciesNames) {
          const mesh = f.meshes[name][lod];
          count += mesh.count;
          tris += mesh.count * (mesh.geometry.index.count / 3);
        }
        rows.push({ lod, count, kTris: Math.round(tris / 1000) });
        total += tris;
      }
      return { rows, kTotal: Math.round(total / 1000) };
    },
    /**
     * Trail locations ranked by how open they are — far from the columns and
     * on gentle ground. Used by the visual checks to frame a shot, and handy
     * for finding somewhere pleasant to stand.
     */
    openTrailSpots(limit = 8) {
      const w = game.world;
      const out = [];
      for (const path of game.trails.paths) {
        for (let i = 2; i < path.points.length - 2; i += 3) {
          const a = path.points[i];
          const b = path.points[i + 2];
          const h = w.terrainHeight(a.x, a.z);
          // How much rock stands over us within seventy metres?
          let rock = 0;
          for (let k = 0; k < 16; k++) {
            const ang = (k / 16) * Math.PI * 2;
            for (const r of [14, 30, 50, 70]) {
              rock = Math.max(rock, w.surfaceHeight(a.x + Math.cos(ang) * r, a.z + Math.sin(ang) * r) - h);
            }
          }
          out.push({
            x: a.x,
            z: a.z,
            y: h,
            rock,
            heading: Math.atan2(-(b.x - a.x), -(b.z - a.z)),
          });
        }
      }
      out.sort((p, q) => p.rock - q.rock);
      return out.slice(0, limit);
    },
    /**
     * Turns the painted footpaths on or off without moving anything.
     *
     * Comparing two different viewpoints to prove the paths are drawn is
     * hopeless — framing swamps the measurement. Toggling the effect at a
     * fixed camera isolates exactly what the trail painting contributes.
     */
    setTrailPaint(on) {
      const seen = new Set();
      let touched = 0;
      game.engine.scene.traverse((o) => {
        if (!o.isMesh || !o.name.startsWith('terrain-')) return;
        const m = o.material;
        if (seen.has(m.uuid)) return;
        seen.add(m.uuid);
        if (m.__shader && m.__shader.uniforms.uTrailStrength) {
          m.__shader.uniforms.uTrailStrength.value = on ? 1 : 0;
          touched++;
        }
      });
      return { materials: seen.size, touched };
    },
    /** World positions of the visible ground-cover plants of one field. */
    coverSample(fieldIndex = 0, limit = 400) {
      const f = game.cover.fields[fieldIndex];
      if (!f) return [];
      const m = new THREE.Matrix4();
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      const out = [];
      for (let i = 0; i < f.count && out.length < limit; i++) {
        f.mesh.getMatrixAt(i, m);
        m.decompose(p, q, s);
        if (s.y <= 1e-6) continue;
        out.push([+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)]);
      }
      return out;
    },
    /** World positions of the flying birds, for aiming a camera at them. */
    birdSpots() {
      const out = [];
      const g = game.engine.scene.getObjectByName('birds');
      if (!g) return out;
      for (const o of g.children) {
        if (o.visible) out.push({ x: o.position.x, y: o.position.y, z: o.position.z });
      }
      return out;
    },
    /** Children of a named top-level group, as plain positions. */
    sceneGroup(name) {
      const g = game.engine.scene.getObjectByName(name);
      if (!g) return [];
      return g.children.map((child) => ({
        visible: child.visible,
        children: child.children.map((c) => ({
          x: c.position.x,
          y: c.position.y,
          z: c.position.z,
        })),
      }));
    },
    waterSurfaceAt(x, z) {
      return game.world.waterLevelAt(x, z);
    },
    terrainAt(x, z) {
      return game.world.terrainHeight(x, z);
    },
    /** The character's world transform, for checking the swimming pose. */
    characterPose() {
      const r = game.controller.character.root;
      const e = new THREE.Euler().setFromQuaternion(r.quaternion, 'YXZ');
      return { pitch: e.x, yaw: e.y, roll: e.z, x: r.position.x, y: r.position.y, z: r.position.z };
    },
    /** Dash state: progress, cooldown and the direction it committed to. */
    dashInfo() {
      const c = game.controller;
      return {
        active: c.dashTimer >= 0,
        driving: c.isDashing(),
        t: c.dashTimer,
        cooldown: c.dashCooldown,
        wield: c.wieldBlend(),
        dir: { x: c.dashDir.x, y: c.dashDir.y, z: c.dashDir.z },
      };
    },
    /** Fire a dash without a keypress, so tests can drive it directly. */
    dash() {
      return game.controller.dash();
    },
    /** Where the terraces are, for the visual checks. */
    paddySpots() {
      return (game.world.paddies ?? []).map((p) => ({ x: p.x, z: p.z, radius: p.radius, step: p.step }));
    },
    /** Where the bridges are, for the visual checks. */
    bridgeSpots() {
      return (game.world.spanDecks ?? []).map((s) => ({
        ax: s.ax, az: s.az, ay: s.ay, by: s.by,
        bx: s.ax + s.dx, bz: s.az + s.dz, sag: s.sag,
      }));
    },
    /** Where the ruins are, for the visual checks. */
    ruinSpots() {
      return (game.world.ruinSites ?? []).map((s) => ({
        kind: s.kind, x: s.x, y: s.y, z: s.z, radius: s.radius,
      }));
    },
    /** Which region a point falls in, for the visual checks. */
    biomeAt(x, z) {
      return game.world.biomes.dominantAt(x, z, game.world.terrainHeight(x, z));
    },
    /** Water state at the player, for the automated checks. */
    obstacleInfo() {
      const f = game.world.obstacles;
      return { count: f.count, cells: f.cols * f.cols, bytes: f.bytes };
    },
    /** Whether a body standing here would be inside something solid. */
    blockedAt(x, z, y) {
      const f = game.world.obstacles;
      return f.overlaps(x, z, 0.42, y + 0.45, y + 1.7);
    },
    waterInfo() {
      const c = game.controller;
      return {
        mode: c.mode,
        surface: c.waterSurface,
        depth: c.waterDepth,
        submersion: c.submersion,
        swimLean: c.swimLean,
        cameraSubmersion: game.waterFx.submersion,
      };
    },
    /** A point in the middle of the n-th lake. */
    lakeSpot(i = 0) {
      const L = game.world.lakes[i];
      if (!L) return null;
      return {
        x: L.x,
        z: L.z,
        level: L.level,
        radius: L.radius,
        bed: game.world.terrainHeight(L.x, L.z),
      };
    },
    /** A dry point on the shore of the n-th lake, and the bearing to the water. */
    lakeShore(i = 0) {
      const w = game.world;
      const L = w.lakes[i];
      if (!L) return null;
      for (let k = 0; k < 48; k++) {
        const a = (k / 48) * Math.PI * 2;
        // Just above the waterline, so it is a step into the lake.
        const x = L.x + Math.cos(a) * L.radius * 1.05;
        const z = L.z + Math.sin(a) * L.radius * 1.05;
        const h = w.terrainHeight(x, z);
        if (h > L.level + 0.5 && w.surfaceHeight(x, z) <= h + 1.5) {
          return { x, z, heading: Math.atan2(-(L.x - x), -(L.z - z)), lake: L.name };
        }
      }
      return null;
    },
    fishInfo() {
      let visible = 0;
      const g = game.engine.scene.getObjectByName('fish');
      if (g) for (const school of g.children) if (school.visible) visible += school.children.length;
      return { ...game.fish.counts, visibleFish: visible };
    },
    trailInfo() {
      const m = game.trails.mask;
      let nonZero = 0;
      let peak = 0;
      for (let i = 0; i < m.data.length; i += 37) {
        if (m.data[i] > 0) nonZero++;
        if (m.data[i] > peak) peak = m.data[i];
      }
      return {
        paths: game.trails.paths.length,
        km: game.trails.length / 1000,
        maskSize: m.size,
        maskNonZeroFraction: nonZero / Math.ceil(m.data.length / 37),
        maskPeak: peak,
      };
    },
    /** Trail proximity at a world point, 0 (far) to 1 (on the centre line). */
    trailAt(x, z) {
      return game.trails.mask.sample(x, z);
    },
    /** A point on the n-th trail, for aiming the camera at one. */
    trailPoint(n, t = 0.5) {
      const p = game.trails.paths[n % game.trails.paths.length];
      const i = Math.min(p.points.length - 1, Math.floor(t * p.points.length));
      return { x: p.points[i].x, z: p.points[i].z };
    },
    sceneResourceCount() {
      const geo = new Set();
      const mat = new Set();
      game.engine.scene.traverse((o) => {
        if (o.geometry) geo.add(o.geometry.uuid);
        if (o.material) {
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) mat.add(m.uuid);
        }
        // LOD levels are not children in the traversal sense on every path.
        if (o.isLOD) for (const l of o.levels) if (l.object.geometry) geo.add(l.object.geometry.uuid);
      });
      return { geometries: geo.size, materials: mat.size };
    },
    /** Position and size of a waterfall, for visual checks. */
    waterfall(i) {
      const f = game.water.falls[i];
      return f
        ? { x: f.x, y: f.y, z: f.z, width: f.width, drop: f.drop, topY: f.topY }
        : null;
    },
    waterfallCount() {
      return game.water.falls.length;
    },
    /**
     * Smallest gap between any waterfall vertex and the rock behind it.
     * Negative means a curtain is buried inside its column — which is exactly
     * what happened when the falls were flat planes hung at the summit radius.
     */
    waterfallClearance() {
      const w = game.world;
      let worst = Infinity;
      const gapAt = (p, x, y, z) => {
        const t = (y - p.baseY) / p.height;
        if (t < 0 || t > 1) return Infinity;
        const dx = x - p.x;
        const dz = z - p.z;
        return Math.hypot(dx, dz) - w.pillarRadius(p, Math.atan2(dz, dx), t);
      };
      for (const f of game.water.falls) {
        const p = f.pillar;
        const pos = f.mesh.geometry.attributes.position;
        const idx = f.mesh.geometry.index.array;
        for (let i = 0; i < pos.count; i++) {
          worst = Math.min(worst, gapAt(p, pos.getX(i), pos.getY(i), pos.getZ(i)));
        }
        // Also sample inside each triangle: the flat facets between vertices
        // can cut into the rock even when every vertex is clear of it.
        for (let f3 = 0; f3 < idx.length; f3 += 3) {
          const a = idx[f3];
          const b = idx[f3 + 1];
          const c = idx[f3 + 2];
          for (const [wa, wb, wc] of [[0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.34, 0.33, 0.33]]) {
            worst = Math.min(
              worst,
              gapAt(
                p,
                pos.getX(a) * wa + pos.getX(b) * wb + pos.getX(c) * wc,
                pos.getY(a) * wa + pos.getY(b) * wb + pos.getY(c) * wc,
                pos.getZ(a) * wa + pos.getZ(b) * wb + pos.getZ(c) * wc
              )
            );
          }
        }
      }
      return worst;
    },
    lighting() {
      const out = {};
      game.engine.scene.traverse((o) => {
        if (o.isLight) out[o.name || o.type] = o.intensity;
      });
      out.exposure = game.engine.renderer.toneMappingExposure;
      out.fogDensity = game.engine.scene.fog?.density;
      out.fogColor = game.engine.scene.fog?.color.getHexString();
      return out;
    },
    toggleFlight() {
      game.controller.toggleFlight();
    },
    surfaceHeight(x, z, fromY) {
      return game.world.surfaceHeight(x, z, fromY);
    },
    pillar(i) {
      const p = game.world.pillars[i];
      return p ? { x: p.x, z: p.z, topY: p.baseY + p.height, radius: p.radius } : null;
    },
    lake(i) {
      const L = game.world.lakes[i];
      return L ? { x: L.x, z: L.z, radius: L.radius, level: L.level, name: L.name } : null;
    },
    island(i) {
      const s = game.world.islands[i];
      return s ? { x: s.x, z: s.z, deckY: s.deckY, radius: s.radius } : null;
    },
  };
}

window.addEventListener('error', (e) => {
  window.__GAME_ERROR__ = window.__GAME_ERROR__ || String(e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  window.__GAME_ERROR__ = window.__GAME_ERROR__ || String(e.reason);
});

boot();
