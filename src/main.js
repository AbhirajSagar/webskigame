import * as THREE from 'three';
window.THREE = THREE;
import { TerrainManager } from './terrain/TerrainManager.js';
import { PlayerController } from './player/PlayerController.js';
import { RacerManager } from './player/RacerManager.js';
import { LoadingOverlay } from './ui/LoadingOverlay.js';
import { CloudSystem } from './environment/CloudSystem.js';
import { SpeedEffects } from './fx/SpeedEffects.js';
import { SunLensFlare } from './fx/SunLensFlare.js';
import { SnowfallSystem } from './fx/SnowfallSystem.js';
import { FpsCounter } from './perf/FpsCounter.js';
import { LightingManager } from './environment/LightingManager.js';
import {
  DEFAULT_PRESET_ID,
  getAllLightingPresets,
  LIGHTING_PRESETS,
} from './environment/LightingPresets.js';
import { AtmosphereEditorUI } from './ui/AtmosphereEditorUI.js';
import { GameplayRecorderUI } from './ui/GameplayRecorderUI.js';
import { MusicLyricsPlayer } from './audio/MusicLyricsPlayer.js';
import './style.css';

// --- Loading Overlay Manager ---
const loadingOverlay = new LoadingOverlay();

let loadedItemsCount = 0;
let estimatedTotalItems = 12;

THREE.DefaultLoadingManager.onStart = (url, itemsLoaded, itemsTotal) => {
  estimatedTotalItems = Math.max(estimatedTotalItems, itemsTotal);
  loadedItemsCount = itemsLoaded;
  const pct = Math.min(88, Math.round((loadedItemsCount / estimatedTotalItems) * 90));
  loadingOverlay.setProgress(pct);
};

THREE.DefaultLoadingManager.onProgress = (url, itemsLoaded, itemsTotal) => {
  estimatedTotalItems = Math.max(estimatedTotalItems, itemsTotal);
  loadedItemsCount = itemsLoaded;
  const pct = Math.min(88, Math.round((loadedItemsCount / estimatedTotalItems) * 90));
  loadingOverlay.setProgress(pct);
};

THREE.DefaultLoadingManager.onError = (url) => {
  console.warn('Asset loading error:', url);
};

// --- Scene Setup ---
const scene = new THREE.Scene();
const characterScene = new THREE.Scene();

// Atmosphere / Horizon Fog to completely mask map boundaries into the skybox
const fogColor = new THREE.Color(0xc6cdd5);
scene.fog = new THREE.Fog(fogColor, 90, 335);

const BASE_FOV = 65;

const initialWidth = Math.max(1, window.innerWidth);
const initialHeight = Math.max(1, window.innerHeight);

// --- Dual-Camera Setup ---
// Camera 2: World Camera (renders terrain, mountains, trees, skybox, clouds, and scenery)
const worldCamera = new THREE.PerspectiveCamera(
  BASE_FOV,
  initialWidth / initialHeight,
  0.5,
  1400
);
worldCamera.layers.set(0);

// Camera 1: Character & Snowboard Camera (renders on top of the world)
const characterCamera = new THREE.PerspectiveCamera(
  BASE_FOV,
  initialWidth / initialHeight,
  0.05,
  100
);
characterCamera.layers.set(1);

// Backward-compatibility alias for modules referencing camera
const camera = worldCamera;

// --- Renderer ---
const canvas = document.querySelector('#webgl');
canvas?.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
});

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false, // Disabled MSAA for high-FPS fillrate (100+ FPS gameplay & capture)
  powerPreference: 'high-performance',
  preserveDrawingBuffer: false, // Zero-copy swapchain flipping for maximum GPU throughput
});

function resizeViewport() {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);

  worldCamera.aspect = width / height;
  worldCamera.updateProjectionMatrix();

  characterCamera.aspect = width / height;
  characterCamera.updateProjectionMatrix();

  renderer.setSize(width, height);
  // Cap pixel ratio at 1.0 to eliminate HiDPI fragment fillrate bottlenecks at 100+ FPS
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
}

resizeViewport();
window.addEventListener('resize', resizeViewport);

renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

// Shadow mapping disabled (scene is lit purely by the equirectangular skybox environment)
renderer.shadowMap.enabled = false;

// --- Modular Procedural Terrain System with Mountains and Rock Texturing ---
const terrainManager = new TerrainManager(scene, {
  chunkSize: 128,        // Expanded chunk size for alpine terrain scale
  chunkSegments: 16,     // Smooth close resolution with lower vertex & noise build overhead
  renderDistance: 2,     // 256m chunk radius (~13 chunks) for high-FPS gameplay
  maxViewDistance: 235,  // Cull distant trees matching reduced render distance
  treeGridStep: 13.5,    // Lush alpine conifer spacing with reduced overdraw
  treeDensity: 0.66,     // Lush alpine forest density
  treeShadowRange: 18,   // Tight proximity shadow range for high-FPS conifer shadows
  maxBuildsPerFrame: 1,  // Smooth chunk streaming
  seed: Math.random() * 10000, // Randomized terrain generation seed
  treeModel: '/models/Pine_4m.glb', // Populate world with authentic Pine 4m conifer trees
  renderer,              // WebGLRenderer for offscreen GPU features
});

// --- Player Controller (First-Person FPS Skater & Snowboard System) ---
const player = new PlayerController(worldCamera, canvas, terrainManager, scene, characterCamera, characterScene);
const racerManager = new RacerManager(scene, terrainManager, player);

// --- Alpine Volumetric Particle Cloud System (toggled per preset) ---
const cloudSystem = new CloudSystem(scene, {
  clusterCount: 36,
  particlesPerCluster: 10,
  wrapRadius: 1050,
  windSpeed: new THREE.Vector3(3.2, 0.0, 1.6),
  fogColor,
  fogNear: 260,
  fogFar: 1050,
});
if (cloudSystem.mesh) {
  cloudSystem.mesh.visible = false;
}

// --- Speed Effects System (Peripheral Wind Streaks, Speed Vignette, Procedural Wind Audio - muted) ---
const speedEffects = new SpeedEffects(worldCamera, scene, { muted: true });

// --- Optical Sun Lens Flare & Atmospheric Snowfall Particles (configured per atmosphere) ---
const sunLensFlare = new SunLensFlare(scene, new THREE.Vector3(1, 1, 1), { intensity: 0.55, enabled: false });
const snowfallSystem = new SnowfallSystem(scene, { count: 900 });

// --- Lighting & Preset Manager ---
const lightingManager = new LightingManager({
  scene,
  characterScene,
  renderer,
  terrainManager,
  player,
  racerManager,
  cloudSystem,
  sunLensFlare,
  snowfallSystem,
  initialPreset: DEFAULT_PRESET_ID,
});

// Skybox & IBL (preload initial skybox texture)
const skyboxPromise = lightingManager.loadSkybox(LIGHTING_PRESETS[DEFAULT_PRESET_ID].skybox.path);

// Trees and vegetation loading promise from TerrainManager
const treesPromise = terrainManager.treeGenerator.load();

// Character and snowboard 3D models loading promise (Skateboarding.fbx + board.fbx)
const riderPromise = player.character.load().then((res) => {
  racerManager.initFromCharacter(player.character);
  return res;
});

// Coordinate asset loading: wait until skybox, trees, and rider finish
const MAX_LOAD_TIMEOUT = 10000;
const timeoutPromise = new Promise((resolve) => setTimeout(resolve, MAX_LOAD_TIMEOUT));

function prewarmShaders() {
  const hiddenRestore = [];
  const tempShow = (obj) => {
    if (!obj || obj.visible) return;
    hiddenRestore.push(obj);
    obj.visible = true;
  };

  scene.traverse((obj) => {
    if ((obj.isMesh || obj.isPoints || obj.isLine || obj.isSprite) && !obj.visible) {
      tempShow(obj);
    }
  });
  tempShow(speedEffects?.vignetteMesh);
  tempShow(speedEffects?.streakMesh);

  let tempDistantMesh = null;
  if (terrainManager?.materialFactory?.getDistantMaterial) {
    tempDistantMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      terrainManager.materialFactory.getDistantMaterial()
    );
    tempDistantMesh.frustumCulled = false;
    scene.add(tempDistantMesh);
  }

  renderer.compile(scene, worldCamera);
  renderer.compile(characterScene, characterCamera);

  if (renderer.shadowMap.enabled) {
    renderer.shadowMap.needsUpdate = true;
    renderer.autoClear = true;
    renderer.render(scene, worldCamera);
  }

  if (tempDistantMesh) {
    scene.remove(tempDistantMesh);
    tempDistantMesh.geometry.dispose();
  }
  for (let i = 0; i < hiddenRestore.length; i++) {
    hiddenRestore[i].visible = false;
  }
}

Promise.race([
  Promise.all([skyboxPromise, treesPromise, riderPromise]),
  timeoutPromise,
])
  .then(() => {
    try {
      // Ensure tree impostors match the active lighting & skybox environment
      if (terrainManager?.treeGenerator?.isLoaded) {
        lightingManager._rebakeTreeImpostors();
      }

      // Pre-generate immediate terrain chunks and compile WebGL shaders
      terrainManager.update(player.position, 0, worldCamera);
      prewarmShaders();
      renderer.render(scene, worldCamera);
    } catch (err) {
      console.warn('Pre-warming WebGL render warning:', err);
    }

    // Transition loading overlay to reveal preset choice buttons
    loadingOverlay.setReady();
  })
  .catch((err) => {
    console.warn('Asset loader finished with warning:', err);
    loadingOverlay.setReady();
  });

// --- Live Atmosphere & Snow Tuner UI ---
const atmosphereEditor = new AtmosphereEditorUI({
  lightingManager,
  player,
  racerManager,
  captureThumbnail: () => {
    renderer.autoClear = true;
    renderer.render(scene, worldCamera);
    const src = renderer.domElement;
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 640;
    thumbCanvas.height = 360;
    const ctx = thumbCanvas.getContext('2d');
    ctx.drawImage(src, 0, 0, thumbCanvas.width, thumbCanvas.height);
    return thumbCanvas.toDataURL('image/jpeg', 0.86);
  },
  onPresetsChange: () => {
    loadingOverlay.renderPresets();
  },
});

// --- Soundtrack & .lrc Synchronized Lyrics Player ---
const musicPlayer = new MusicLyricsPlayer();
loadingOverlay.attachMusicPlayer(musicPlayer);

// --- Marketing Gameplay Video Recorder ---
const gameplayRecorder = new GameplayRecorderUI({
  canvas,
  musicPlayer,
  manualFrameCapture: true,
});

// Launch downhill ski run with the user's chosen lighting preset
loadingOverlay.onPlay(async (presetId, { openEditor = false, withMusic = false } = {}) => {
  if (withMusic && musicPlayer.hasAudio() && !musicPlayer.pendingStart && !musicPlayer.hasStarted) {
    musicPlayer.armForLanding();
  }
  await lightingManager.applyPreset(presetId);
  try {
    prewarmShaders();
  } catch (err) {
    console.warn('Preset shader prewarm warning:', err);
  }
  atmosphereEditor.syncFromManager();
  player.start();
  speedEffects.start();
  if (openEditor) {
    atmosphereEditor.setOpen(true, { startNewConfig: true });
  }
});

// Expose handle for runtime telemetry and debugging
window.__GAME = {
  scene,
  camera: worldCamera,
  worldCamera,
  characterCamera,
  renderer,
  player,
  racerManager,
  terrainManager,
  cloudSystem,
  sunLensFlare,
  snowfallSystem,
  speedEffects,
  lightingManager,
  atmosphereEditor,
  gameplayRecorder,
  musicPlayer,
  loadingOverlay,
  LIGHTING_PRESETS,
  getAllLightingPresets,
  setLightingPreset: (id) => lightingManager.applyPreset(id),
};

// --- Minimal Top-Left FPS Counter ---
const fpsCounter = new FpsCounter();

// --- Simulation & Render Loop ---
const clock = new THREE.Clock();
let smoothedDelta = 0;

function animate() {
  requestAnimationFrame(animate);
  fpsCounter.update();

  // Smooth out timer/VSync micro-jitter while preserving true refresh pacing and clamping spikes
  const rawDelta = clock.getDelta();
  const clampedDelta = Math.min(rawDelta, 0.05);
  if (rawDelta > 0.08 || smoothedDelta <= 0) {
    smoothedDelta = clampedDelta;
  } else {
    smoothedDelta = smoothedDelta * 0.80 + clampedDelta * 0.20;
  }
  const delta = smoothedDelta;
  const elapsedTime = clock.getElapsedTime();

  // 1. Update player physics, cameras, rider animations, and snow spray
  player.update(delta);
  racerManager.update(delta, elapsedTime);

  // Start armed music on the exact moment the player lands on the snow
  if (player.isPlaying && player.isGrounded && musicPlayer.pendingStart) {
    musicPlayer.startOnLanding();
  }

  // 2. Update visual and audio speed effects (peripheral wind streaks, speed vignette, procedural audio)
  speedEffects.update(delta, player.speed, player.velocity, player.isGrounded, elapsedTime);

  // Update directional shadow frustum if active preset uses directional shadows
  lightingManager.update(worldCamera);

  // 3. Stream procedural chunks, update camera frustum culling, tree LODs & dynamic material uniforms
  terrainManager.update(player.position, elapsedTime, worldCamera);

  // 4. Update volumetric clouds, snowfall, and sun lens flare
  if (cloudSystem.mesh?.visible) {
    cloudSystem.update(elapsedTime, player.position);
  }
  snowfallSystem.update(elapsedTime, worldCamera.position);
  sunLensFlare.update(delta, worldCamera, terrainManager);
  musicPlayer.update();

  // 5. Two-Camera Composite Render:
  // Pass 1: Render world (terrain, trees, shadows, environment) with worldCamera
  renderer.autoClear = true;
  renderer.render(scene, worldCamera);

  // Pass 2: Render isolated character & snowboard overlay on top (skips traversing world chunks)
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(characterScene, characterCamera);

  // Push freshly rendered WebGL backbuffer frame to marketing recorder when active
  gameplayRecorder.captureFrame();
}

animate();
