import * as THREE from 'three';

const DEFAULT_MAX_NODES = 160;
const DEFAULT_KEEP_NODES = 80;
const MIN_STEP_DIST_SQ = 0.45 * 0.45;
const MAX_CONNECT_DIST_SQ = 12.0 * 12.0;

const _scratchBoardTail = new THREE.Vector3();
const _scratchBoardOffset = new THREE.Vector3();
const _scratchTailQuat = new THREE.Quaternion();

/**
 * AirTrailSystem
 * Lightweight, camera-billboarded vapor/contrail ribbon rendered behind riders while airborne.
 * Uses partial dynamic BufferAttribute uploads (zero per-frame heap allocations).
 */
export class AirTrailSystem {
  /**
   * @param {THREE.Scene} scene
   * @param {Object} [options={}]
   */
  constructor(scene, options = {}) {
    this.scene = scene;
    this.maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
    this.keepNodes = Math.min(this.maxNodes - 8, options.keepNodes ?? DEFAULT_KEEP_NODES);
    this.enabled = options.enabled !== false;
    this.widthScale = options.widthScale ?? 1.0;
    this.heightScale = options.heightScale ?? 1.0;
    this.baseHalfWidth = options.width ?? options.halfWidth ?? 0.18;
    this.leadOffset = options.leadOffset ?? 0.0;
    this.heightOffset = options.heightOffset ?? 0.02;
    this.minAirTime = options.minAirTime ?? 0.03;
    this.minSpeed = options.minSpeed ?? 3.0;
    this.minAltitude = options.minAltitude ?? 2.5;
    this.altFadeRange = options.altFadeRange ?? 3.0;
    this.companionColor = options.companionColor || null;

    this.nodeCount = 0;
    this.hasActiveStroke = false;
    this._dirtyStartVert = 0;
    this._elapsedTime = 0;
    this._lastSpawnTime = -999;

    this._anchorX = 0;
    this._anchorY = 0;
    this._anchorZ = 0;
    this._anchorDirX = 0;
    this._anchorDirY = 0;
    this._anchorDirZ = -1;
    this._anchorUvDist = 0;
    this._tipUvDist = 0;

    const totalVerts = this.maxNodes * 2;
    this._positions = new Float32Array(totalVerts * 3);
    this._tangents = new Float32Array(totalVerts * 3);
    this._uvs = new Float32Array(totalVerts * 2);
    this._sides = new Float32Array(totalVerts);
    this._halfWidths = new Float32Array(totalVerts);
    this._spawns = new Float32Array(totalVerts);
    this._alphas = new Float32Array(totalVerts);

    this._initMesh(options);
  }

  _initMesh(options) {
    const geometry = new THREE.BufferGeometry();

    this._posAttr = new THREE.BufferAttribute(this._positions, 3);
    this._tanAttr = new THREE.BufferAttribute(this._tangents, 3);
    this._uvAttr = new THREE.BufferAttribute(this._uvs, 2);
    this._sideAttr = new THREE.BufferAttribute(this._sides, 1);
    this._widthAttr = new THREE.BufferAttribute(this._halfWidths, 1);
    this._spawnAttr = new THREE.BufferAttribute(this._spawns, 1);
    this._alphaAttr = new THREE.BufferAttribute(this._alphas, 1);

    this._posAttr.setUsage(THREE.DynamicDrawUsage);
    this._tanAttr.setUsage(THREE.DynamicDrawUsage);
    this._uvAttr.setUsage(THREE.DynamicDrawUsage);
    this._sideAttr.setUsage(THREE.DynamicDrawUsage);
    this._widthAttr.setUsage(THREE.DynamicDrawUsage);
    this._spawnAttr.setUsage(THREE.DynamicDrawUsage);
    this._alphaAttr.setUsage(THREE.DynamicDrawUsage);

    geometry.setAttribute('position', this._posAttr);
    geometry.setAttribute('aTangent', this._tanAttr);
    geometry.setAttribute('uv', this._uvAttr);
    geometry.setAttribute('aSide', this._sideAttr);
    geometry.setAttribute('aHalfWidth', this._widthAttr);
    geometry.setAttribute('aSpawnTime', this._spawnAttr);
    geometry.setAttribute('aAlpha', this._alphaAttr);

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

    this.uniforms = {
      uTime: { value: 0.0 },
      uFadeStart: { value: options.fadeStart ?? 0.20 },
      uFadeEnd: { value: options.fadeEnd ?? 1.45 },
      uOpacity: { value: options.opacity ?? 0.72 },
      uSpreadScale: { value: options.spreadScale ?? 1.45 },
      uColor: { value: new THREE.Color(options.companionColor || options.color || '#bae6fd') },
      uCoreColor: { value: new THREE.Color(options.coreColor || '#ffffff') },
      uNearFadeStart: { value: options.nearFadeStart ?? 0.9 },
      uNearFadeEnd: { value: options.nearFadeEnd ?? 2.4 },
      uFogColor: { value: new THREE.Color(options.fogColor || '#bedaf7') },
      uFogNear: { value: options.fogNear ?? 85.0 },
      uFogFar: { value: options.fogFar ?? 260.0 },
      uFogDensity: { value: options.fogDensity ?? 0.004 },
      uFogType: { value: options.fogType === 'exp2' ? 1.0 : 0.0 },
      uFogEnabled: { value: options.fogEnabled !== false ? 1.0 : 0.0 },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: `
        attribute vec3 aTangent;
        attribute float aSide;
        attribute float aHalfWidth;
        attribute float aSpawnTime;
        attribute float aAlpha;

        uniform float uTime;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        uniform float uSpreadScale;

        varying float vAlpha;
        varying float vSide;
        varying float vAgeT;
        varying float vDistToCam;
        varying vec2 vTrailUv;

        void main() {
          vSide = aSide;
          vTrailUv = uv;

          float age = max(0.0, uTime - aSpawnTime);
          float ageT = clamp(age / max(0.05, uFadeEnd), 0.0, 1.0);
          vAgeT = ageT;

          if (aAlpha <= 0.001) {
            vAlpha = 0.0;
          } else {
            float ageFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, age);
            vAlpha = aAlpha * ageFade;
          }

          // Camera-facing ribbon expansion perpendicular to flight tangent
          vec3 toCam = cameraPosition - position;
          float distCam = length(toCam);
          vec3 viewDir = distCam > 0.001 ? (toCam / distCam) : vec3(0.0, 0.0, 1.0);
          vec3 tanDir = length(aTangent) > 0.001 ? normalize(aTangent) : vec3(0.0, 0.0, -1.0);
          vec3 sideDir = cross(tanDir, viewDir);
          float sideLen = length(sideDir);
          sideDir = sideLen > 0.001 ? (sideDir / sideLen) : vec3(1.0, 0.0, 0.0);

          float widthProfile = mix(0.55, uSpreadScale, ageT);
          vec3 displaced = position + sideDir * (aSide * aHalfWidth * widthProfile);

          vec4 mvPos = viewMatrix * vec4(displaced, 1.0);
          vDistToCam = -mvPos.z;
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: `
        uniform float uOpacity;
        uniform vec3 uColor;
        uniform vec3 uCoreColor;
        uniform float uNearFadeStart;
        uniform float uNearFadeEnd;
        uniform vec3 uFogColor;
        uniform float uFogNear;
        uniform float uFogFar;
        uniform float uFogDensity;
        uniform float uFogType;
        uniform float uFogEnabled;

        varying float vAlpha;
        varying float vSide;
        varying float vAgeT;
        varying float vDistToCam;
        varying vec2 vTrailUv;

        void main() {
          if (vAlpha <= 0.003) discard;

          float absSide = abs(vSide);
          float edgeMask = 1.0 - smoothstep(0.15, 1.0, absSide);
          float coreMask = exp(-absSide * absSide * 5.5);

          // Subtle aerodynamic wisp modulation along the ribbon
          float wisp = 0.86 + 0.14 * sin(vTrailUv.y * 2.2 - vAgeT * 4.0);
          float nearFade = smoothstep(uNearFadeStart, uNearFadeEnd, vDistToCam);
          float farFade = 1.0 - smoothstep(140.0, 230.0, vDistToCam);

          float alpha = vAlpha * edgeMask * wisp * nearFade * farFade * uOpacity;
          if (alpha <= 0.004) discard;

          vec3 col = mix(uColor, uCoreColor, coreMask * (1.0 - vAgeT * 0.6));

          if (uFogEnabled > 0.5) {
            float fogFactor = 0.0;
            if (uFogType > 0.5) {
              float fd = uFogDensity * vDistToCam;
              fogFactor = 1.0 - exp(-fd * fd);
            } else {
              fogFactor = smoothstep(uFogNear, uFogFar, vDistToCam);
            }
            col = mix(col, uFogColor, clamp(fogFactor * 0.75, 0.0, 1.0));
          }

          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });

    this.geometry = geometry;
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'AirTrailSystem';
    this.mesh.layers.set(0);
    this.mesh.layers.disable(1);
    this.mesh.renderOrder = 35;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;

    if (this.scene) {
      this.scene.add(this.mesh);
    }
  }

  configure(cfg = {}) {
    if (!this.uniforms) return;
    if (cfg.enabled !== undefined) {
      const nextEnabled = Boolean(cfg.enabled);
      if (this.enabled && !nextEnabled) {
        this.clear();
      }
      this.enabled = nextEnabled;
    }
    if (cfg.width !== undefined) this.baseHalfWidth = Math.max(0.02, Number(cfg.width));
    if (cfg.halfWidth !== undefined) this.baseHalfWidth = Math.max(0.02, Number(cfg.halfWidth));
    if (cfg.leadOffset !== undefined) this.leadOffset = Number(cfg.leadOffset);
    if (cfg.heightOffset !== undefined) this.heightOffset = Number(cfg.heightOffset);
    if (cfg.minSpeed !== undefined) this.minSpeed = Math.max(0, Number(cfg.minSpeed));
    if (cfg.minAirTime !== undefined) this.minAirTime = Math.max(0, Number(cfg.minAirTime));
    if (cfg.minAltitude !== undefined) this.minAltitude = Math.max(0, Number(cfg.minAltitude));
    if (cfg.altFadeRange !== undefined) this.altFadeRange = Math.max(0, Number(cfg.altFadeRange));
    if (cfg.spreadScale !== undefined) this.uniforms.uSpreadScale.value = Math.max(0.2, Number(cfg.spreadScale));

    if (this.companionColor && cfg.useCompanionColors !== false) {
      this.uniforms.uColor.value.set(this.companionColor);
    } else if (cfg.color) {
      this.uniforms.uColor.value.set(cfg.color);
    }
    if (cfg.coreColor) this.uniforms.uCoreColor.value.set(cfg.coreColor);
    if (cfg.opacity !== undefined) this.uniforms.uOpacity.value = Math.max(0.0, Math.min(1.0, Number(cfg.opacity)));
    if (cfg.fadeStart !== undefined) this.uniforms.uFadeStart.value = Math.max(0.02, Number(cfg.fadeStart));
    if (cfg.fadeEnd !== undefined) {
      this.uniforms.uFadeEnd.value = Math.max(this.uniforms.uFadeStart.value + 0.05, Number(cfg.fadeEnd));
    }
    if (cfg.fogColor) this.uniforms.uFogColor.value.set(cfg.fogColor);
    if (cfg.fogNear !== undefined) this.uniforms.uFogNear.value = Number(cfg.fogNear);
    if (cfg.fogFar !== undefined) this.uniforms.uFogFar.value = Number(cfg.fogFar);
    if (cfg.fogDensity !== undefined) this.uniforms.uFogDensity.value = Number(cfg.fogDensity);
    if (cfg.fogType !== undefined) this.uniforms.uFogType.value = cfg.fogType === 'exp2' ? 1.0 : 0.0;
    if (cfg.fogEnabled !== undefined) this.uniforms.uFogEnabled.value = cfg.fogEnabled ? 1.0 : 0.0;
  }

  breakTrail() {
    if (!this.hasActiveStroke || this.nodeCount === 0) {
      this.hasActiveStroke = false;
      return;
    }
    this._appendNode(
      this._anchorX,
      this._anchorY,
      this._anchorZ,
      this._anchorDirX,
      this._anchorDirY,
      this._anchorDirZ,
      0.0,
      0.0
    );
    this.hasActiveStroke = false;
    this._commitBuffers();
  }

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
   * Emits air trail nodes while the rider is airborne above minAltitude,
   * smoothly fading out as the rider approaches the ground.
   * @param {number} dt
   * @param {Object} rider - PlayerController or AI racer object
   * @param {import('../terrain/TerrainManager.js').TerrainManager} [terrainManager]
   */
  update(dt, rider, terrainManager = null) {
    if (!this.mesh || !rider) return;

    this._elapsedTime += dt;
    this.uniforms.uTime.value = this._elapsedTime;

    let altitude = 0;
    if (Number.isFinite(rider._frameGroundY)) {
      altitude = Math.max(0, rider.position.y - rider._frameGroundY);
    } else if (Number.isFinite(rider.altitude)) {
      altitude = Math.max(0, rider.altitude);
    } else if (terrainManager?.getHeightAt) {
      altitude = Math.max(0, rider.position.y - terrainManager.getHeightAt(rider.position.x, rider.position.z));
    }

    const speed = rider.speed ?? rider.velocity?.length?.() ?? 0;
    const isAirborne = this.enabled
      && (rider.isPlaying !== false)
      && (rider.mode ?? 'ski') === 'ski'
      && !rider.isGrounded
      && (rider.airTime ?? 0) >= this.minAirTime
      && speed >= this.minSpeed
      && altitude >= this.minAltitude;

    if (!isAirborne) {
      if (this.hasActiveStroke) {
        this.breakTrail();
      }
      if (this.mesh.visible && (this._elapsedTime - this._lastSpawnTime) > this.uniforms.uFadeEnd.value + 0.15) {
        this.mesh.visible = false;
      }
      return;
    }

    let altMask = 1.0;
    if (this.altFadeRange > 0.001) {
      const t = Math.max(0.0, Math.min(1.0, (altitude - this.minAltitude) / this.altFadeRange));
      altMask = t * t * (3.0 - 2.0 * t);
    }
    if (altMask <= 0.005) {
      if (this.hasActiveStroke) {
        this.breakTrail();
      }
      if (this.mesh.visible && (this._elapsedTime - this._lastSpawnTime) > this.uniforms.uFadeEnd.value + 0.15) {
        this.mesh.visible = false;
      }
      return;
    }

    const vx = rider.velocity.x;
    const vy = rider.velocity.y;
    const vz = rider.velocity.z;
    const vLen = Math.hypot(vx, vy, vz);

    let dirX, dirY, dirZ;
    if (vLen > 0.5) {
      dirX = vx / vLen;
      dirY = vy / vLen;
      dirZ = vz / vLen;
    } else {
      dirX = -Math.sin(rider.yaw ?? 0);
      dirY = 0;
      dirZ = -Math.cos(rider.yaw ?? 0);
    }

    let sx, sy, sz;
    const tailAnchor = rider.character?.boardTailAnchor || rider.rig?.boardTailAnchor || null;
    const rigGroup = rider.character?.group || rider.rig?.group || null;
    if (tailAnchor) {
      tailAnchor.getWorldPosition(_scratchBoardTail);
      if (this.heightOffset !== 0 || this.leadOffset !== 0) {
        tailAnchor.getWorldQuaternion(_scratchTailQuat);
        _scratchBoardOffset.set(0, this.heightOffset, this.leadOffset).applyQuaternion(_scratchTailQuat);
        _scratchBoardTail.add(_scratchBoardOffset);
      }
      sx = _scratchBoardTail.x;
      sy = _scratchBoardTail.y;
      sz = _scratchBoardTail.z;
    } else if (rigGroup) {
      _scratchBoardTail.set(0, 0, -0.92).applyMatrix4(rigGroup.matrixWorld);
      if (this.heightOffset !== 0 || this.leadOffset !== 0) {
        _scratchBoardOffset.set(0, this.heightOffset, this.leadOffset).applyQuaternion(rigGroup.quaternion);
        _scratchBoardTail.add(_scratchBoardOffset);
      }
      sx = _scratchBoardTail.x;
      sy = _scratchBoardTail.y;
      sz = _scratchBoardTail.z;
    } else {
      const yaw = rider.yaw ?? 0;
      const fwdX = -Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);
      const tailDist = 0.92 - this.leadOffset;
      sx = rider.position.x - fwdX * tailDist;
      sy = rider.position.y + this.heightOffset;
      sz = rider.position.z - fwdZ * tailDist;
    }

    const speedAlpha = Math.min(1.0, Math.max(0.35, (speed - this.minSpeed) / 18.0)) * altMask;
    const width = this.baseHalfWidth * this.widthScale * (0.85 + 0.30 * speedAlpha);

    if (!this.hasActiveStroke) {
      // Zero-alpha break node + initial anchor + tip so trail renders immediately
      this._appendNode(sx, sy, sz, dirX, dirY, dirZ, 0.0, 0.0);
      this.hasActiveStroke = true;
      this._appendNode(sx, sy, sz, dirX, dirY, dirZ, width, speedAlpha * 0.55);
      this._appendNode(sx, sy, sz, dirX, dirY, dirZ, width, speedAlpha * 0.55);
      this._commitBuffers();
      return;
    }

    const dx = sx - this._anchorX;
    const dy = sy - this._anchorY;
    const dz = sz - this._anchorZ;
    const distSq = dx * dx + dy * dy + dz * dz;

    if (distSq > MAX_CONNECT_DIST_SQ) {
      this.breakTrail();
      this._appendNode(sx, sy, sz, dirX, dirY, dirZ, 0.0, 0.0);
      this.hasActiveStroke = true;
      this._appendNode(sx, sy, sz, dirX, dirY, dirZ, width, speedAlpha * 0.55);
      this._appendNode(sx, sy, sz, dirX, dirY, dirZ, width, speedAlpha * 0.55);
      this._commitBuffers();
      return;
    }

    if (distSq >= MIN_STEP_DIST_SQ) {
      const dist = Math.sqrt(distSq);
      dirX = dx / dist;
      dirY = dy / dist;
      dirZ = dz / dist;

      this._updateTipNode(sx, sy, sz, dirX, dirY, dirZ, width, speedAlpha, dist);
      this._anchorX = sx;
      this._anchorY = sy;
      this._anchorZ = sz;
      this._anchorDirX = dirX;
      this._anchorDirY = dirY;
      this._anchorDirZ = dirZ;
      this._anchorUvDist = this._tipUvDist;

      this._appendNode(sx, sy, sz, dirX, dirY, dirZ, width, speedAlpha);
      this._commitBuffers();
    } else if (distSq > 0.0025 && this.nodeCount >= 2) {
      const dist = Math.sqrt(distSq);
      dirX = dx / dist;
      dirY = dy / dist;
      dirZ = dz / dist;
      this._updateTipNode(sx, sy, sz, dirX, dirY, dirZ, width, speedAlpha, dist);
      this._commitBuffers();
    }
  }

  _writeNodeAt(idx, x, y, z, dirX, dirY, dirZ, halfWidth, alpha, uvDist) {
    const vIdx = idx * 2;
    const pBase = vIdx * 3;
    const uBase = vIdx * 2;

    this._positions[pBase + 0] = x;
    this._positions[pBase + 1] = y;
    this._positions[pBase + 2] = z;
    this._positions[pBase + 3] = x;
    this._positions[pBase + 4] = y;
    this._positions[pBase + 5] = z;

    this._tangents[pBase + 0] = dirX;
    this._tangents[pBase + 1] = dirY;
    this._tangents[pBase + 2] = dirZ;
    this._tangents[pBase + 3] = dirX;
    this._tangents[pBase + 4] = dirY;
    this._tangents[pBase + 5] = dirZ;

    this._uvs[uBase + 0] = 0.0;
    this._uvs[uBase + 1] = uvDist;
    this._uvs[uBase + 2] = 1.0;
    this._uvs[uBase + 3] = uvDist;

    this._sides[vIdx] = -1.0;
    this._sides[vIdx + 1] = 1.0;

    this._halfWidths[vIdx] = halfWidth;
    this._halfWidths[vIdx + 1] = halfWidth;

    this._spawns[vIdx] = this._elapsedTime;
    this._spawns[vIdx + 1] = this._elapsedTime;
    if (alpha > 0.001) {
      this._lastSpawnTime = this._elapsedTime;
    }

    this._alphas[vIdx] = alpha;
    this._alphas[vIdx + 1] = alpha;
  }

  _appendNode(x, y, z, dirX, dirY, dirZ, halfWidth, alpha) {
    if (this.nodeCount >= this.maxNodes) {
      this._shiftWindow();
    }

    if (alpha > 0.001) {
      this._anchorX = x;
      this._anchorY = y;
      this._anchorZ = z;
      this._anchorDirX = dirX;
      this._anchorDirY = dirY;
      this._anchorDirZ = dirZ;
      this._anchorUvDist = this._tipUvDist;
    }

    this._writeNodeAt(this.nodeCount, x, y, z, dirX, dirY, dirZ, halfWidth, alpha, this._tipUvDist);
    this._dirtyStartVert = Math.min(this._dirtyStartVert, this.nodeCount * 2);
    this.nodeCount++;
  }

  _updateTipNode(x, y, z, dirX, dirY, dirZ, halfWidth, alpha, segDist) {
    if (this.nodeCount === 0) return;
    this._tipUvDist = this._anchorUvDist + segDist;
    this._dirtyStartVert = Math.min(this._dirtyStartVert, (this.nodeCount - 1) * 2);
    this._writeNodeAt(this.nodeCount - 1, x, y, z, dirX, dirY, dirZ, halfWidth, alpha, this._tipUvDist);
  }

  _shiftWindow() {
    const startNode = this.nodeCount - this.keepNodes;
    if (startNode <= 0) return;

    const startVert = startNode * 2;
    const endVert = this.nodeCount * 2;

    this._positions.copyWithin(0, startVert * 3, endVert * 3);
    this._tangents.copyWithin(0, startVert * 3, endVert * 3);
    this._uvs.copyWithin(0, startVert * 2, endVert * 2);
    this._sides.copyWithin(0, startVert, endVert);
    this._halfWidths.copyWithin(0, startVert, endVert);
    this._spawns.copyWithin(0, startVert, endVert);
    this._alphas.copyWithin(0, startVert, endVert);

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
      setRange(this._tanAttr, 3);
      setRange(this._uvAttr, 2);
      setRange(this._sideAttr, 1);
      setRange(this._widthAttr, 1);
      setRange(this._spawnAttr, 1);
      setRange(this._alphaAttr, 1);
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
