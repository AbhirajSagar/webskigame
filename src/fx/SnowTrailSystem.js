import * as THREE from 'three';

const DEFAULT_MAX_NODES = 960;
const DEFAULT_KEEP_NODES = 480;
const MIN_STEP_DIST_SQ = 0.35 * 0.35;
const MAX_CONNECT_DIST_SQ = 7.0 * 7.0;
const TEX_SIZE = 256;

let cachedTextures = null;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates shared height-derived normal map and height/mask/AO texture for carved snow trails.
 * Pattern repeats seamlessly along V (arc-length) and spans -1..+1 across trail width U.
 * @returns {{ normalMap: THREE.DataTexture, heightMaskMap: THREE.DataTexture }}
 */
function getCarvedSnowTextures() {
  if (cachedTextures) return cachedTextures;

  const heightField = new Float32Array(TEX_SIZE * TEX_SIZE);
  const edgeNoiseField = new Float32Array(TEX_SIZE * TEX_SIZE);

  // Periodic seamless snow grain harmonics along V so trail tiling has zero vertical seams
  const samplePeriodicNoise = (u, v) => {
    const a = v * Math.PI * 2.0;
    const n1 = Math.sin(u * 9.0 + Math.sin(a * 2.0) * 1.4) * Math.cos(a * 3.0 + u * 4.5);
    const n2 = Math.sin(u * 21.0 - a * 5.0 + 1.3) * Math.cos(u * 13.0 + a * 7.0);
    const n3 = Math.sin(u * 37.0 + a * 11.0 + 0.7) * Math.cos(u * 29.0 - a * 9.0);
    return 0.5 + 0.28 * n1 + 0.14 * n2 + 0.08 * n3;
  };

  for (let iy = 0; iy < TEX_SIZE; iy++) {
    const v = iy / TEX_SIZE;
    const va = v * Math.PI * 2.0;
    for (let ix = 0; ix < TEX_SIZE; ix++) {
      const u = (ix / (TEX_SIZE - 1)) * 2.0 - 1.0;
      const grain = samplePeriodicNoise(u, v);
      const idx = iy * TEX_SIZE + ix;
      edgeNoiseField[idx] = grain;

      // Subtle organic wobble along the carved wall + granular clumps
      const uW = u + 0.05 * Math.sin(va * 2.0 + 0.4) + (grain - 0.5) * 0.12;
      const absU = Math.abs(uW);

      // Deep carved U-trough (-0.90 depth) with steep cut sidewalls around |u| = 0.34..0.72
      const trough = -(1.0 - smoothstep(0.28, 0.72, absU)) * 0.90;

      // Twin compacted edge rails inside the groove floor
      const railDelta = (absU - 0.42) / 0.08;
      const rails = -0.14 * Math.exp(-railDelta * railDelta);

      // Slight displaced snow berm crest outside the carved sidewall (|u| ~ 0.78)
      const bermDelta = (absU - 0.78) / 0.11;
      const berm = 0.28 * Math.exp(-bermDelta * bermDelta) * (0.75 + 0.50 * grain);

      // Fine snow powder texture inside floor & outer lip
      const microSnow = (grain - 0.5) * 0.16 * (1.0 - smoothstep(0.75, 0.98, absU));

      heightField[idx] = trough + rails + berm + microSnow;
    }
  }

  const normalData = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const maskData = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const normalStrength = 2.8;

  for (let iy = 0; iy < TEX_SIZE; iy++) {
    const iyPrev = (iy - 1 + TEX_SIZE) % TEX_SIZE;
    const iyNext = (iy + 1) % TEX_SIZE;
    for (let ix = 0; ix < TEX_SIZE; ix++) {
      const ixPrev = Math.max(0, ix - 1);
      const ixNext = Math.min(TEX_SIZE - 1, ix + 1);

      const hL = heightField[iy * TEX_SIZE + ixPrev];
      const hR = heightField[iy * TEX_SIZE + ixNext];
      const hD = heightField[iyPrev * TEX_SIZE + ix];
      const hU = heightField[iyNext * TEX_SIZE + ix];

      const dHdu = (hR - hL) * 0.5 * (TEX_SIZE / 2.0);
      const dHdv = (hU - hD) * 0.5 * (TEX_SIZE / 2.0);

      // Tangent-space OpenGL normal derived from height field slopes
      let nx = -dHdu * normalStrength * 0.022;
      let ny = -dHdv * normalStrength * 0.022;
      let nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p = (iy * TEX_SIZE + ix) * 4;
      normalData[p + 0] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p + 3] = 255;

      // Pack normalized height (R), feathered carve mask (G), and cavity AO (B)
      const hVal = heightField[iy * TEX_SIZE + ix];
      const u = (ix / (TEX_SIZE - 1)) * 2.0 - 1.0;
      const grain = edgeNoiseField[iy * TEX_SIZE + ix];
      const absU = Math.abs(u + (grain - 0.5) * 0.14);

      const outerFade = 1.0 - smoothstep(0.64, 0.96, absU);
      const wallWeight = smoothstep(0.22, 0.58, absU) * (1.0 - smoothstep(0.70, 0.96, absU));
      const floorWeight = 1.0 - smoothstep(0.15, 0.64, absU);
      const carveAlpha = outerFade * Math.min(1.0, floorWeight * 0.62 + wallWeight * 0.88);
      const cavityAO = Math.max(0.48, Math.min(1.0, 1.0 - Math.max(0, -hVal) * 0.46));

      maskData[p + 0] = Math.round(Math.max(0, Math.min(1, hVal * 0.5 + 0.5)) * 255);
      maskData[p + 1] = Math.round(Math.max(0, Math.min(1, carveAlpha)) * 255);
      maskData[p + 2] = Math.round(cavityAO * 255);
      maskData[p + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normalData, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  normalMap.wrapS = THREE.ClampToEdgeWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.needsUpdate = true;

  const heightMaskMap = new THREE.DataTexture(maskData, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  heightMaskMap.wrapS = THREE.ClampToEdgeWrapping;
  heightMaskMap.wrapT = THREE.RepeatWrapping;
  heightMaskMap.colorSpace = THREE.NoColorSpace;
  heightMaskMap.generateMipmaps = true;
  heightMaskMap.minFilter = THREE.LinearMipmapLinearFilter;
  heightMaskMap.magFilter = THREE.LinearFilter;
  heightMaskMap.needsUpdate = true;

  cachedTextures = { normalMap, heightMaskMap };
  return cachedTextures;
}

/**
 * SnowTrailSystem
 * Renders ground-hugging, height/normal-mapped carved grooves strictly on snow terrain behind boards.
 * Uses a single snow color so depth and directional light/shadow relief come purely from the normal & height map.
 */
export class SnowTrailSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {Object} [options={}]
   */
  constructor(scene, options = {}) {
    this.scene = scene;
    this.maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
    this.keepNodes = Math.min(this.maxNodes - 16, options.keepNodes ?? DEFAULT_KEEP_NODES);
    this.enabled = options.enabled !== false;
    this.widthScale = options.widthScale ?? 1.0;
    this.baseHalfWidth = options.width ?? 0.30;
    this.carveWidthBoost = options.carveWidthBoost ?? 0.14;
    this.heightOffset = options.heightOffset ?? 0.032;
    this.leadOffset = options.leadOffset ?? -0.95;
    this.leadScale = options.leadScale ?? (this.leadOffset / -0.95);
    this.slopeCutoff = options.slopeCutoff ?? 0.28;

    this.nodeCount = 0;
    this.hasActiveStroke = false;
    this._dirtyStartVert = 0;
    this._elapsedTime = 0;
    this._lastSpawnTime = -999;
    this._anchorUvDist = 0;
    this._tipUvDist = 0;
    this._anchorX = 0;
    this._anchorY = 0;
    this._anchorZ = 0;
    this._anchorDirX = 0;
    this._anchorDirZ = -1;
    this._scratchLake = { factor: 0, depth: 0, elevation: 0, isFrozenLake: false };

    this._positions = new Float32Array(this.maxNodes * 2 * 3);
    this._normals = new Float32Array(this.maxNodes * 2 * 3);
    this._uvs = new Float32Array(this.maxNodes * 2 * 2);
    this._rights = new Float32Array(this.maxNodes * 2 * 2);
    this._spawns = new Float32Array(this.maxNodes * 2);
    this._alphas = new Float32Array(this.maxNodes * 2);
    this._carveFactors = new Float32Array(this.maxNodes * 2);

    this._initMesh(options);
  }

  _initMesh(options) {
    const geometry = new THREE.BufferGeometry();

    this._posAttr = new THREE.BufferAttribute(this._positions, 3);
    this._normAttr = new THREE.BufferAttribute(this._normals, 3);
    this._uvAttr = new THREE.BufferAttribute(this._uvs, 2);
    this._rightAttr = new THREE.BufferAttribute(this._rights, 2);
    this._spawnAttr = new THREE.BufferAttribute(this._spawns, 1);
    this._alphaAttr = new THREE.BufferAttribute(this._alphas, 1);
    this._carveAttr = new THREE.BufferAttribute(this._carveFactors, 1);

    this._posAttr.setUsage(THREE.DynamicDrawUsage);
    this._normAttr.setUsage(THREE.DynamicDrawUsage);
    this._uvAttr.setUsage(THREE.DynamicDrawUsage);
    this._rightAttr.setUsage(THREE.DynamicDrawUsage);
    this._spawnAttr.setUsage(THREE.DynamicDrawUsage);
    this._alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this._carveAttr.setUsage(THREE.DynamicDrawUsage);

    geometry.setAttribute('position', this._posAttr);
    geometry.setAttribute('normal', this._normAttr);
    geometry.setAttribute('uv', this._uvAttr);
    geometry.setAttribute('aRightXZ', this._rightAttr);
    geometry.setAttribute('aSpawnTime', this._spawnAttr);
    geometry.setAttribute('aAlpha', this._alphaAttr);
    geometry.setAttribute('aCarve', this._carveAttr);

    const maxQuads = this.maxNodes - 1;
    const indices = new Uint16Array(maxQuads * 6);
    let ptr = 0;
    for (let i = 0; i < maxQuads; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = (i + 1) * 2;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = d;
      indices[ptr++] = c;
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.setDrawRange(0, 0);

    const { normalMap, heightMaskMap } = getCarvedSnowTextures();

    this.uniforms = {
      uTime: { value: 0.0 },
      uFadeStart: { value: options.fadeStart ?? 10.0 },
      uFadeEnd: { value: options.fadeEnd ?? 15.0 },
      uNormalMap: { value: normalMap },
      uHeightMaskMap: { value: heightMaskMap },
      uSunlitColor: { value: new THREE.Color(options.sunlitColor || '#fffdf7') },
      uShadowColor: { value: new THREE.Color(options.shadowColor || '#2d68bf') },
      uTrailSunlitTint: { value: new THREE.Color(options.sunlitTint || '#fffdf7') },
      uTrailShadowTint: { value: new THREE.Color(options.shadowTint || '#2d68bf') },
      uPresetBlend: { value: options.presetBlend ?? 0.38 },
      uOpacity: { value: options.opacity ?? 0.90 },
      uDepthScale: { value: options.depthScale ?? 1.0 },
      uAoIntensity: { value: options.aoIntensity ?? 0.72 },
      uSceneSunDir: { value: new THREE.Vector3(0.898, 0.438, 0.0) },
      uBrightnessScale: { value: 1.0 },
      uFogColor: { value: new THREE.Color(options.fogColor || '#bedaf7') },
      uFogNear: { value: options.fogNear ?? 85.0 },
      uFogFar: { value: options.fogFar ?? 260.0 },
      uFogDensity: { value: options.fogDensity ?? 0.004 },
      uFogType: { value: options.fogType === 'exp2' ? 1.0 : 0.0 },
      uFogEnabled: { value: options.fogEnabled !== false ? 1.0 : 0.0 },
    };

    // Consistent Serene-Azure-matched PBR normal/height-map lighting rig across every atmosphere preset
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        attribute float aSpawnTime;
        attribute float aAlpha;
        attribute float aCarve;
        attribute vec2 aRightXZ;

        uniform float uTime;
        uniform float uFadeStart;
        uniform float uFadeEnd;

        varying float vTrailAlpha;
        varying float vCarve;
        varying float vDistToCam;
        varying vec2 vTrailUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vWorldRight;

        void main() {
          vCarve = aCarve;
          vTrailUv = uv;
          vWorldNormal = normalize(normal);
          vec3 rawRight = vec3(aRightXZ.x, 0.0, aRightXZ.y);
          vWorldRight = normalize(rawRight - vWorldNormal * dot(rawRight, vWorldNormal));

          if (aAlpha <= 0.001) {
            vTrailAlpha = 0.0;
          } else {
            float trailAge = max(0.0, uTime - aSpawnTime);
            float ageFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, trailAge);
            vTrailAlpha = aAlpha * ageFade;
          }

          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vec4 mvPos = viewMatrix * worldPos;
          vDistToCam = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform sampler2D uNormalMap;
        uniform sampler2D uHeightMaskMap;
        uniform vec3 uSunlitColor;
        uniform vec3 uShadowColor;
        uniform vec3 uTrailSunlitTint;
        uniform vec3 uTrailShadowTint;
        uniform float uPresetBlend;
        uniform float uOpacity;
        uniform float uDepthScale;
        uniform float uAoIntensity;
        uniform vec3 uSceneSunDir;
        uniform float uBrightnessScale;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform float uFogDensity;
        uniform float uFogType;
        uniform float uFogEnabled;

        varying float vTrailAlpha;
        varying float vCarve;
        varying float vDistToCam;
        varying vec2 vTrailUv;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying vec3 vWorldRight;

        void main() {
          if (vTrailAlpha <= 0.003) discard;

          vec4 trailHeight = texture2D(uHeightMaskMap, vTrailUv);
          float distFade = 1.0 - smoothstep(135.0, 220.0, vDistToCam);
          float alpha = vTrailAlpha * trailHeight.g * (0.74 + 0.24 * vCarve) * distFade * (uOpacity / 0.90);
          if (alpha <= 0.004) discard;

          // World-space perturbed normal from height-derived normalMap
          vec3 N0 = normalize(vWorldNormal);
          vec3 T = normalize(vWorldRight);
          vec3 B = normalize(cross(N0, T));
          vec3 mapN = texture2D(uNormalMap, vTrailUv).xyz * 2.0 - 1.0;
          mapN.xy *= 2.35 * uDepthScale * (0.80 + 0.55 * vCarve);
          vec3 N = normalize(T * mapN.x + B * mapN.y + N0 * mapN.z);

          // Consistent Serene Azure side-raking sunlight (azimuth 90, elevation 26) & configurable sky/shadow fill
          vec3 L = normalize(vec3(0.898, 0.438, 0.0));
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 H = normalize(L + V);

          float NdotL = clamp(dot(N, L), 0.0, 1.0);
          float hemiUp = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
          float ao = mix(1.0, trailHeight.b, clamp(uAoIntensity * (0.80 + 0.38 * vCarve), 0.0, 1.0));

          // Harmonize gently with underlying hill lighting & active snow tone while honoring trail tints
          float hillLit = clamp(dot(N0, normalize(uSceneSunDir)) * 1.45 + 0.35, 0.52, 1.0);
          vec3 albedo = mix(uTrailSunlitTint, uSunlitColor, uPresetBlend);

          float customShadowMix = clamp(length(uTrailShadowTint - vec3(0.026, 0.138, 0.521)) * 4.0, 0.0, 1.0);
          vec3 defaultHemi = mix(vec3(0.42, 0.56, 0.78), vec3(0.24, 0.58, 0.98), hemiUp) * 0.62;
          vec3 customHemi = mix(uTrailShadowTint * 1.15, mix(uTrailShadowTint * 1.45, vec3(0.75), 0.25), hemiUp) * 0.72;
          vec3 defaultAmb = vec3(0.56, 0.76, 1.0) * 0.36;
          vec3 customAmb = mix(uTrailShadowTint * 1.35, vec3(0.70), 0.30) * 0.42;

          vec3 directIrr = vec3(1.0, 0.91, 0.72) * (NdotL * 1.35 * hillLit);
          vec3 hemiIrr = mix(defaultHemi, customHemi, customShadowMix);
          vec3 ambIrr = mix(defaultAmb, customAmb, customShadowMix);
          float spec = pow(max(dot(N, H), 0.0), 18.0) * 0.05 * hillLit;

          vec3 col = (albedo * (directIrr + (hemiIrr + ambIrr) * ao) + vec3(spec)) * uBrightnessScale;

          if (uFogEnabled > 0.5) {
            float fogFactor = 0.0;
            if (uFogType > 0.5) {
              float fd = uFogDensity * vDistToCam;
              fogFactor = 1.0 - exp(-fd * fd);
            } else {
              fogFactor = smoothstep(uFogNear, uFogFar, vDistToCam);
            }
            col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
          }

          gl_FragColor = vec4(col, clamp(alpha, 0.0, clamp(uOpacity, 0.0, 1.0)));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.geometry = geometry;
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'SnowTrailSystem';
    this.mesh.layers.set(0);
    this.mesh.layers.disable(1);
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    if (this.scene) {
      this.scene.add(this.mesh);
    }
  }

  /**
   * Synchronizes fog and gentle palette adaptation while keeping the Serene Azure carved groove consistent.
   * @param {Object} cfg
   */
  configure(cfg = {}) {
    if (!this.uniforms) return;
    if (cfg.enabled !== undefined) {
      const nextEnabled = Boolean(cfg.enabled);
      if (this.enabled && !nextEnabled) {
        this.clear();
      }
      this.enabled = nextEnabled;
    }
    if (cfg.width !== undefined) this.baseHalfWidth = Math.max(0.05, Number(cfg.width));
    if (cfg.carveWidthBoost !== undefined) this.carveWidthBoost = Math.max(0.0, Number(cfg.carveWidthBoost));
    if (cfg.heightOffset !== undefined) this.heightOffset = Math.max(0.005, Number(cfg.heightOffset));
    if (cfg.leadOffset !== undefined) this.leadOffset = Number(cfg.leadOffset) * this.leadScale;
    if (cfg.slopeCutoff !== undefined) this.slopeCutoff = Math.max(0.0, Math.min(0.9, Number(cfg.slopeCutoff)));
    if (cfg.fadeStart !== undefined) this.uniforms.uFadeStart.value = Math.max(0.5, Number(cfg.fadeStart));
    if (cfg.fadeEnd !== undefined) {
      this.uniforms.uFadeEnd.value = Math.max(this.uniforms.uFadeStart.value + 0.5, Number(cfg.fadeEnd));
    }
    if (cfg.opacity !== undefined) this.uniforms.uOpacity.value = Math.max(0.0, Math.min(1.0, Number(cfg.opacity)));
    if (cfg.depthScale !== undefined) this.uniforms.uDepthScale.value = Math.max(0.0, Number(cfg.depthScale));
    if (cfg.aoIntensity !== undefined) this.uniforms.uAoIntensity.value = Math.max(0.0, Number(cfg.aoIntensity));
    if (cfg.sunlitTint) this.uniforms.uTrailSunlitTint.value.set(cfg.sunlitTint);
    if (cfg.shadowTint) this.uniforms.uTrailShadowTint.value.set(cfg.shadowTint);
    if (cfg.presetBlend !== undefined) this.uniforms.uPresetBlend.value = Math.max(0.0, Math.min(1.0, Number(cfg.presetBlend)));
    if (cfg.sunlitColor) {
      this.uniforms.uSunlitColor.value.set(cfg.sunlitColor);
      const c = this.uniforms.uSunlitColor.value;
      const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      this.uniforms.uBrightnessScale.value = Math.max(0.64, Math.min(1.02, 0.45 + 0.55 * lum));
    }
    if (cfg.shadowColor) this.uniforms.uShadowColor.value.set(cfg.shadowColor);
    if (cfg.sunDirection) {
      this.uniforms.uSceneSunDir.value.copy(cfg.sunDirection).normalize();
    }
    if (cfg.fogColor) this.uniforms.uFogColor.value.set(cfg.fogColor);
    if (cfg.fogNear !== undefined) this.uniforms.uFogNear.value = Number(cfg.fogNear);
    if (cfg.fogFar !== undefined) this.uniforms.uFogFar.value = Number(cfg.fogFar);
    if (cfg.fogDensity !== undefined) this.uniforms.uFogDensity.value = Number(cfg.fogDensity);
    if (cfg.fogType !== undefined) this.uniforms.uFogType.value = cfg.fogType === 'exp2' ? 1.0 : 0.0;
    if (cfg.fogEnabled !== undefined) this.uniforms.uFogEnabled.value = cfg.fogEnabled ? 1.0 : 0.0;
  }

  /**
   * Cleanly terminates the current trail stroke (e.g., on jump takeoff or mode switch).
   */
  breakTrail() {
    if (!this.hasActiveStroke || this.nodeCount === 0) {
      this.hasActiveStroke = false;
      return;
    }
    this._appendRawNode(
      this._anchorX,
      this._anchorY,
      this._anchorZ,
      this._anchorDirX,
      this._anchorDirZ,
      0, 1, 0,
      0.0,
      0.0,
      0.0,
      null,
      true
    );
    this.hasActiveStroke = false;
    this._commitBuffers();
  }

  /**
   * Clears all snow trail geometry.
   */
  clear() {
    this.nodeCount = 0;
    this.hasActiveStroke = false;
    this._dirtyStartVert = 0;
    this._anchorUvDist = 0;
    this._tipUvDist = 0;
    this.geometry?.setDrawRange(0, 0);
    if (this.mesh) this.mesh.visible = false;
  }

  /**
   * Updates trail age uniform and appends new ground-hugging snow track segments as the rider slides.
   * @param {number} dt
   * @param {Object} player
   * @param {import('../terrain/TerrainManager.js').TerrainManager} terrainManager
   * @param {Object} [options={}]
   */
  update(dt, player, terrainManager, { isOnIce = false, carveScore = 0 } = {}) {
    if (!this.mesh || !player) return;

    this._elapsedTime += dt;
    this.uniforms.uTime.value = this._elapsedTime;

    const canSlide = this.enabled && (player.isPlaying !== false) && (player.mode ?? 'ski') === 'ski' && player.isGrounded && player.speed > 1.2;
    if (!canSlide) {
      if (this.hasActiveStroke) {
        this.breakTrail();
      }
      if (this.mesh.visible && (this._elapsedTime - this._lastSpawnTime) > this.uniforms.uFadeEnd.value + 0.25) {
        this.mesh.visible = false;
      }
      return;
    }

    const px = player.position.x;
    const pz = player.position.z;

    const vx = player.velocity.x;
    const vz = player.velocity.z;
    const hSpeed = Math.hypot(vx, vz);
    let dirX = hSpeed > 0.5 ? vx / hSpeed : -Math.sin(player.yaw);
    let dirZ = hSpeed > 0.5 ? vz / hSpeed : -Math.cos(player.yaw);

    // Anchor strictly behind the snowboard tail so the trail never appears above or ahead of the board
    const sampleX = px + dirX * this.leadOffset;
    const sampleZ = pz + dirZ * this.leadOffset;

    const isCave = Boolean(player._activeCave || player.activeCave);
    const norm = player._frameGroundNorm || player._frameNormal || { x: 0, y: 1, z: 0 };
    const nx = norm.x;
    const ny = Math.max(0.35, norm.y);
    const nz = norm.z;

    let groundY = player.position.y;
    if (!isCave && terrainManager?.getMeshHeightAt) {
      const meshY = terrainManager.getMeshHeightAt(sampleX, sampleZ);
      if (Number.isFinite(meshY)) {
        groundY = meshY;
      }
    }

    // Only draw trails on snow terrain (skip frozen lake ice, steep rock cliffs, and scoured rock peaks)
    let snowMask = 1.0;
    if (!isCave) {
      if (isOnIce) {
        snowMask = 0.0;
      } else if (terrainManager?.heightmap?.getLakeData) {
        const lake = terrainManager.heightmap.getLakeData(sampleX, sampleZ, this._scratchLake);
        if (lake && lake.factor > 0.12) {
          snowMask = 0.0;
        }
      }

      if (snowMask > 0.0) {
        const snowCfg = terrainManager?.materialFactory?.snowConfig;
        const slopeMin = snowCfg?.slopeMin ?? 0.42;
        const slopeMax = snowCfg?.slopeMax ?? 0.76;
        const scourStart = snowCfg?.peakScourStart ?? 155.0;
        const scourEnd = snowCfg?.peakScourEnd ?? 210.0;
        const scourIntensity = snowCfg?.peakScourIntensity ?? 0.36;

        const slopeSnow = smoothstep(slopeMin, slopeMax, norm.y);
        const peakScour = smoothstep(scourStart, scourEnd, groundY) * scourIntensity;
        const snowFactor = Math.max(0.0, Math.min(1.0, slopeSnow - peakScour));
        const cutoff = this.slopeCutoff;
        if (snowFactor < cutoff) {
          snowMask = 0.0;
        } else {
          snowMask = smoothstep(cutoff, Math.min(1.0, cutoff + 0.37), snowFactor);
        }
      }
    }

    if (snowMask <= 0.001) {
      if (this.hasActiveStroke) {
        this.breakTrail();
      }
      if (this.mesh.visible && (this._elapsedTime - this._lastSpawnTime) > this.uniforms.uFadeEnd.value + 0.25) {
        this.mesh.visible = false;
      }
      return;
    }

    const speedAlpha = Math.min(1.0, Math.max(0.32, (player.speed - 1.0) / 12.0));
    const clampedCarve = Math.min(1.0, Math.max(0.0, carveScore));
    const alpha = speedAlpha * snowMask;
    const halfWidth = (this.baseHalfWidth + clampedCarve * this.carveWidthBoost) * this.widthScale;
    const sampleY = groundY + this.heightOffset;

    if (!this.hasActiveStroke) {
      // Collapsed zero-alpha lead-in node + anchor node + live tip node so trail starts immediately
      this._appendRawNode(sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, 0.0, 0.0, 0.0, null, true);
      this.hasActiveStroke = true;
      this._appendRawNode(
        sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, halfWidth, alpha * 0.45, clampedCarve,
        isCave ? null : terrainManager
      );
      this._appendRawNode(
        sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, halfWidth, alpha * 0.45, clampedCarve,
        isCave ? null : terrainManager
      );
      this._commitBuffers();
      return;
    }

    const dx = sampleX - this._anchorX;
    const dz = sampleZ - this._anchorZ;
    const distSq = dx * dx + dz * dz;

    if (distSq > MAX_CONNECT_DIST_SQ) {
      this.breakTrail();
      this._appendRawNode(sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, 0.0, 0.0, 0.0, null, true);
      this.hasActiveStroke = true;
      this._appendRawNode(
        sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, halfWidth, alpha * 0.45, clampedCarve,
        isCave ? null : terrainManager
      );
      this._appendRawNode(
        sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, halfWidth, alpha * 0.45, clampedCarve,
        isCave ? null : terrainManager
      );
      this._commitBuffers();
      return;
    }

    if (distSq >= MIN_STEP_DIST_SQ) {
      const dist = Math.sqrt(distSq);
      dirX = dx / dist;
      dirZ = dz / dist;
      this._updateTipNode(
        sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, halfWidth, alpha, clampedCarve,
        isCave ? null : terrainManager, dist
      );
      this._anchorX = sampleX;
      this._anchorY = sampleY;
      this._anchorZ = sampleZ;
      this._anchorDirX = dirX;
      this._anchorDirZ = dirZ;
      this._anchorUvDist = this._tipUvDist;

      this._appendRawNode(
        sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, halfWidth, alpha, clampedCarve,
        isCave ? null : terrainManager
      );
      this._commitBuffers();
    } else if (distSq > 0.0025 && this.nodeCount >= 2) {
      const dist = Math.sqrt(distSq);
      dirX = dx / dist;
      dirZ = dz / dist;
      this._updateTipNode(
        sampleX, sampleY, sampleZ, dirX, dirZ, nx, ny, nz, halfWidth, alpha, clampedCarve,
        isCave ? null : terrainManager, dist
      );
      this._commitBuffers();
    }
  }

  _writeNodeAt(idx, x, y, z, dirX, dirZ, nx, ny, nz, halfWidth, alpha, carve, terrainManager, uvDist) {
    const vIdx = idx * 2;
    const pBase = vIdx * 3;
    const uBase = vIdx * 2;

    const rightX = -dirZ;
    const rightZ = dirX;
    const lx = x - rightX * halfWidth;
    const lz = z - rightZ * halfWidth;
    const rx = x + rightX * halfWidth;
    const rz = z + rightZ * halfWidth;

    const dyRight = -(nx * rightX + nz * rightZ) / ny;
    let ly = y - dyRight * halfWidth;
    let ry = y + dyRight * halfWidth;

    if (terrainManager?.getMeshHeightAt && halfWidth > 0.01) {
      const mL = terrainManager.getMeshHeightAt(lx, lz);
      const mR = terrainManager.getMeshHeightAt(rx, rz);
      if (Number.isFinite(mL)) ly = Math.max(ly, mL + this.heightOffset);
      if (Number.isFinite(mR)) ry = Math.max(ry, mR + this.heightOffset);
    }

    this._positions[pBase + 0] = lx;
    this._positions[pBase + 1] = ly;
    this._positions[pBase + 2] = lz;

    this._positions[pBase + 3] = rx;
    this._positions[pBase + 4] = ry;
    this._positions[pBase + 5] = rz;

    const nLen = Math.hypot(nx, ny, nz) || 1.0;
    const unx = nx / nLen;
    const uny = ny / nLen;
    const unz = nz / nLen;
    this._normals[pBase + 0] = unx;
    this._normals[pBase + 1] = uny;
    this._normals[pBase + 2] = unz;

    this._normals[pBase + 3] = unx;
    this._normals[pBase + 4] = uny;
    this._normals[pBase + 5] = unz;

    // Scale V by 0.42 so the 256px height/normal pattern tiles naturally along arc-length
    const vCoord = uvDist * 0.42;
    this._uvs[uBase + 0] = 0.0;
    this._uvs[uBase + 1] = vCoord;
    this._uvs[uBase + 2] = 1.0;
    this._uvs[uBase + 3] = vCoord;

    this._rights[uBase + 0] = rightX;
    this._rights[uBase + 1] = rightZ;
    this._rights[uBase + 2] = rightX;
    this._rights[uBase + 3] = rightZ;

    this._spawns[vIdx] = this._elapsedTime;
    this._spawns[vIdx + 1] = this._elapsedTime;
    if (alpha > 0.001) {
      this._lastSpawnTime = this._elapsedTime;
    }

    this._alphas[vIdx] = alpha;
    this._alphas[vIdx + 1] = alpha;

    this._carveFactors[vIdx] = carve;
    this._carveFactors[vIdx + 1] = carve;
  }

  _appendRawNode(x, y, z, dirX, dirZ, nx, ny, nz, halfWidth, alpha, carve, terrainManager = null, isBreak = false) {
    if (this.nodeCount >= this.maxNodes) {
      this._shiftWindow();
    }

    if (!isBreak) {
      this._anchorX = x;
      this._anchorY = y;
      this._anchorZ = z;
      this._anchorDirX = dirX;
      this._anchorDirZ = dirZ;
      this._anchorUvDist = this._tipUvDist;
    }

    this._writeNodeAt(
      this.nodeCount,
      x, y, z, dirX, dirZ, nx, ny, nz,
      halfWidth, alpha, carve, terrainManager,
      this._tipUvDist
    );

    const startV = this.nodeCount * 2;
    this._dirtyStartVert = Math.min(this._dirtyStartVert, startV);

    this.nodeCount++;
  }

  _updateTipNode(x, y, z, dirX, dirZ, nx, ny, nz, halfWidth, alpha, carve, terrainManager = null, segDist = 0) {
    if (this.nodeCount === 0) return;
    this._tipUvDist = this._anchorUvDist + segDist;

    const startV = (this.nodeCount - 1) * 2;
    this._dirtyStartVert = Math.min(this._dirtyStartVert, startV);

    this._writeNodeAt(
      this.nodeCount - 1,
      x, y, z, dirX, dirZ, nx, ny, nz,
      halfWidth, alpha, carve, terrainManager,
      this._tipUvDist
    );
  }

  _shiftWindow() {
    const startNode = this.nodeCount - this.keepNodes;
    if (startNode <= 0) return;

    const startVert = startNode * 2;
    const endVert = this.nodeCount * 2;

    this._positions.copyWithin(0, startVert * 3, endVert * 3);
    this._normals.copyWithin(0, startVert * 3, endVert * 3);
    this._uvs.copyWithin(0, startVert * 2, endVert * 2);
    this._rights.copyWithin(0, startVert * 2, endVert * 2);
    this._spawns.copyWithin(0, startVert, endVert);
    this._alphas.copyWithin(0, startVert, endVert);
    this._carveFactors.copyWithin(0, startVert, endVert);

    this.nodeCount = this.keepNodes;
    this._dirtyStartVert = 0;
  }

  _commitBuffers() {
    const endVert = this.nodeCount * 2;
    const startVert = Math.max(0, Math.min(this._dirtyStartVert, endVert));
    const vertCount = endVert - startVert;

    if (vertCount > 0) {
      const setRange = (attr, itemSize) => {
        attr.clearUpdateRanges();
        attr.addUpdateRange(startVert * itemSize, vertCount * itemSize);
        attr.needsUpdate = true;
      };
      setRange(this._posAttr, 3);
      setRange(this._normAttr, 3);
      setRange(this._uvAttr, 2);
      setRange(this._rightAttr, 2);
      setRange(this._spawnAttr, 1);
      setRange(this._alphaAttr, 1);
      setRange(this._carveAttr, 1);
    }
    this._dirtyStartVert = endVert;

    const drawIndices = Math.max(0, (this.nodeCount - 1) * 6);
    this.geometry.setDrawRange(0, drawIndices);
    if (this.mesh) {
      this.mesh.visible = drawIndices > 0;
    }
  }

  dispose(scene) {
    if (this.mesh) {
      if (scene) scene.remove(this.mesh);
      else if (this.scene) this.scene.remove(this.mesh);
      this.mesh = null;
    }
    this.geometry?.dispose();
    this.material?.dispose();
  }
}
