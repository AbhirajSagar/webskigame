import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

// Pre-allocated scratch vectors and matrices for zero runtime heap allocations in 60 FPS loop
const _scratchUp = new THREE.Vector3();
const _scratchForward = new THREE.Vector3();
const _scratchRight = new THREE.Vector3();
const _scratchTargetNormal = new THREE.Vector3();
const _scratchBasisMatrix = new THREE.Matrix4();

// Pre-allocated scratch math for zero-allocation dual-foot snowboard strap alignment
const _sbLF = new THREE.Vector3();
const _sbLT = new THREE.Vector3();
const _sbLTE = new THREE.Vector3();
const _sbRF = new THREE.Vector3();
const _sbRT = new THREE.Vector3();
const _sbRTE = new THREE.Vector3();
const _sbMidL = new THREE.Vector3();
const _sbMidR = new THREE.Vector3();
const _sbFwd = new THREE.Vector3();
const _sbUp = new THREE.Vector3();
const _sbRight = new THREE.Vector3();
const _sbUpL = new THREE.Vector3();
const _sbUpR = new THREE.Vector3();
const _sbAnchor = new THREE.Vector3();
const _sbDelta = new THREE.Vector3();
const _sbQuatL = new THREE.Quaternion();
const _sbQuatR = new THREE.Quaternion();
const _sbQuatG = new THREE.Quaternion();
const _sbMat = new THREE.Matrix4();
const _sbInvG = new THREE.Matrix4();

// Base local offset aligning character boots flush atop board.fbx deck and centered between bindings
const CHARACTER_BASE_OFFSET = { x: 0.025, y: -0.086, z: -0.03 };

// Transparent 1x1 PNG data URI used to safely intercept missing external author textures
const DUMMY_PNG_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

/**
 * CharacterModel
 * High-fidelity Third-Person (TPS) rider and snowboard rig.
 * Combines Skateboarding.fbx, Skateboost.fbx, Falling.fbx, Fall_A_Loop.fbx, Fall_B_Loop.fbx, and board.fbx into a unified world-space rig.
 *
 * Animation States:
 * 1. Cruise ('cruise', from Skateboarding.fbx):
 *    Natural alpine snowboard carving and cruising stance when gliding down slopes.
 * 2. Accelerate / Boost ('boost', from Skateboost.fbx):
 *    Triggered when the player presses or holds 'W' / 'ArrowUp' / Sprint / Touch-hold,
 *    showing the rider actively kicking and pumping to accelerate down the mountain.
 * 3. Falling / Airborne ('fall', randomly picking Falling.fbx, Fall_A_Loop.fbx, or Fall_B_Loop.fbx):
 *    Triggered when the player is airborne off crests, lips, kickers, or cliffs,
 *    showing the rider looping one of the three free-fall animations until touchdown.
 *
 * Rig Features:
 * - Root-motion normalization: strips linear forward drift so all clips play 100% in-place.
 * - Dynamic roll banking into turns (up to ±20°).
 * - Hockey-stop snowplow braking slide when holding 'S'.
 * - Real-time soft shadows cast onto the snow.
 */
export class CharacterModel {
  /**
   * @param {THREE.Scene} scene - Primary world scene
   * @param {TerrainManager} terrainManager
   * @param {object} [options={}]
   */
  constructor(scene, terrainManager, options = {}) {
    this.scene = scene;
    this.worldScene = options.worldScene || scene;
    this.terrainManager = terrainManager;

    // Root world-space rig containing character, snowboard, and particle emitter
    this.group = new THREE.Group();
    this.group.name = 'RiderRig';
    this.group.layers.set(1);

    // Model and animation references
    this.character = null;
    this.board = null;
    this.mixer = null;
    this.actions = {};
    this._clips = {};
    this.fallActionKeys = [];
    this.currentAction = null;
    this.currentState = 'cruise'; // 'cruise' | 'boost' | 'fall'
    this.action = null; // Legacy alias for callers referencing .action
    this.isLoaded = false;

    // Head & foot bones
    this.headBone = null;
    this.neckBone = null;
    this.headTopBone = null;
    this.leftFootBone = null;
    this.boardPivot = null;
    this.boardTailAnchor = null;
    this._footCalib = null;
    this._boardMountState = null;
    this.isFirstPerson = true;

    // Dynamic animation and stance state
    this.currentNormal = new THREE.Vector3(0, 1, 0);
    this.currentBankAngle = 0.0;
    this.currentBrakeAngle = 0.0;
    this._initialized = false;
    this.scaleMultiplier = options.scaleMultiplier ?? 1.0;
    this.fallHeightThreshold = options.fallHeightThreshold ?? 1.0; // Height in meters above ground to trigger falling animation

    if (this.scene) {
      this.scene.add(this.group);
    }
  }

  /**
   * Consolidates fragmented FBX geometry material groups into one contiguous draw group per material.
   * Reduces draw calls from hundreds per character rig down to <= material count.
   * @param {THREE.Mesh} mesh
   * @private
   */
  _optimizeMeshGroups(mesh) {
    const geom = mesh?.geometry;
    if (!geom || !geom.groups || geom.groups.length <= 1) return;
    if (geom.morphAttributes && Object.keys(geom.morphAttributes).length > 0) return;

    const groups = geom.groups;
    const byMat = new Map();
    let total = 0;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const matIdx = g.materialIndex ?? 0;
      let list = byMat.get(matIdx);
      if (!list) {
        list = [];
        byMat.set(matIdx, list);
      }
      list.push(g);
      total += g.count;
    }
    if (groups.length <= byMat.size) return;

    if (geom.index) {
      const src = geom.index.array;
      const dst = new src.constructor(total);
      geom.clearGroups();
      let offset = 0;
      for (const [matIdx, list] of byMat.entries()) {
        const start = offset;
        for (let i = 0; i < list.length; i++) {
          const g = list[i];
          dst.set(src.subarray(g.start, g.start + g.count), offset);
          offset += g.count;
        }
        geom.addGroup(start, offset - start, matIdx);
      }
      geom.setIndex(new THREE.BufferAttribute(dst, 1));
      return;
    }

    const attrEntries = Object.entries(geom.attributes);
    for (let i = 0; i < attrEntries.length; i++) {
      if (!attrEntries[i][1] || attrEntries[i][1].isInterleavedBufferAttribute) return;
    }

    for (let a = 0; a < attrEntries.length; a++) {
      const [attrName, attr] = attrEntries[a];
      const itemSize = attr.itemSize;
      const src = attr.array;
      const dst = new src.constructor(total * itemSize);
      let vertOffset = 0;
      for (const list of byMat.values()) {
        for (let i = 0; i < list.length; i++) {
          const g = list[i];
          dst.set(src.subarray(g.start * itemSize, (g.start + g.count) * itemSize), vertOffset * itemSize);
          vertOffset += g.count;
        }
      }
      geom.setAttribute(attrName, new THREE.BufferAttribute(dst, itemSize, attr.normalized));
    }

    geom.clearGroups();
    let vertStart = 0;
    for (const [matIdx, list] of byMat.entries()) {
      let count = 0;
      for (let i = 0; i < list.length; i++) {
        count += list[i].count;
      }
      geom.addGroup(vertStart, count, matIdx);
      vertStart += count;
    }
  }

  /**
   * Helper: removes forward linear root-motion drift from mixamorigHips.position
   * to convert forward-travelling Mixamo clips into seamless in-place animations.
   * @param {THREE.AnimationClip} clip
   * @private
   */
  _fixRootMotion(clip) {
    if (!clip || !clip.tracks) return;
    const posTrack = clip.tracks.find((t) => t.name.includes('position'));
    if (!posTrack || posTrack.values.length < 3) return;

    const zStart = posTrack.values[2];
    const zEnd = posTrack.values[posTrack.values.length - 1];
    const zTotalDelta = zEnd - zStart;

    // Only apply if there is substantial forward drift (over 10cm)
    if (Math.abs(zTotalDelta) > 10.0) {
      for (let i = 0; i < posTrack.times.length; i++) {
        const progress = posTrack.times[i] / clip.duration;
        posTrack.values[i * 3 + 2] -= progress * zTotalDelta;
      }
    }
  }

  /**
   * Collects sampled vertex indices bound to foot/toe bones so clip floor correction
   * checks both boots accurately across every animation frame.
   * @param {THREE.Object3D} root
   * @returns {Array<{mesh: THREE.SkinnedMesh, indices: number[]}>}
   * @private
   */
  _collectFootSamples(root) {
    const samples = [];
    root.traverse((c) => {
      if (!c.isSkinnedMesh || !c.skeleton) return;
      const footBoneIndices = new Set();
      c.skeleton.bones.forEach((b, idx) => {
        if (/foot|toe/i.test(b.name)) {
          footBoneIndices.add(idx);
        }
      });
      if (footBoneIndices.size === 0) return;

      const skinIdx = c.geometry.attributes.skinIndex;
      const skinW = c.geometry.attributes.skinWeight;
      if (!skinIdx || !skinW) return;

      const indices = [];
      for (let k = 0; k < skinIdx.count; k += 8) {
        if (
          (footBoneIndices.has(skinIdx.getX(k)) && skinW.getX(k) > 0.25) ||
          (footBoneIndices.has(skinIdx.getY(k)) && skinW.getY(k) > 0.25) ||
          (footBoneIndices.has(skinIdx.getZ(k)) && skinW.getZ(k) > 0.25) ||
          (footBoneIndices.has(skinIdx.getW(k)) && skinW.getW(k) > 0.25)
        ) {
          indices.push(k);
        }
      }
      if (indices.length > 0) {
        samples.push({ mesh: c, indices });
      }
    });
    return samples;
  }

  /**
   * Ensures neither boot sole drops below `targetFloorY` (top of the snowboard deck)
   * at any keyframe of an animation clip by lifting mixamorigHips.position.y smoothly.
   * @param {THREE.AnimationClip} clip
   * @param {number} targetFloorY
   * @param {number} charScale
   * @private
   */
  _fixClipFootFloor(clip, targetFloorY, charScale) {
    if (!this.character || !clip || !clip.tracks || charScale <= 0) return;
    const posTrack = clip.tracks.find((t) => t.name.includes('position'));
    if (!posTrack || posTrack.times.length === 0) return;

    const samples = this._footSamples || (this._footSamples = this._collectFootSamples(this.character));
    if (samples.length === 0) return;

    const tempMixer = new THREE.AnimationMixer(this.character);
    const act = tempMixer.clipAction(clip);
    act.play();

    const v = new THREE.Vector3();
    const n = posTrack.times.length;
    const lifts = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      tempMixer.setTime(posTrack.times[i]);
      this.character.updateMatrixWorld(true);

      let minY = Infinity;
      for (let s = 0; s < samples.length; s++) {
        const { mesh, indices } = samples[s];
        const pos = mesh.geometry.attributes.position;
        for (let j = 0; j < indices.length; j++) {
          const k = indices[j];
          v.fromBufferAttribute(pos, k);
          mesh.applyBoneTransform(k, v);
          v.applyMatrix4(mesh.matrixWorld);
          if (v.y < minY) minY = v.y;
        }
      }

      if (minY < targetFloorY) {
        lifts[i] = (targetFloorY - minY) / charScale;
      }
    }

    const smoothed = new Float32Array(lifts);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < n; i++) {
        const prev = smoothed[(i - 1 + n) % n];
        const curr = smoothed[i];
        const next = smoothed[(i + 1) % n];
        smoothed[i] = Math.max(lifts[i], (prev + curr * 2 + next) * 0.25);
      }
    }

    for (let i = 0; i < n; i++) {
      posTrack.values[i * 3 + 1] += smoothed[i];
    }

    tempMixer.stopAllAction();
    tempMixer.uncacheRoot(this.character);
  }

  /**
   * Loads Skateboarding.fbx, Skateboost.fbx, Falling.fbx, Fall_A_Loop.fbx, Fall_B_Loop.fbx, and board.fbx in parallel.
   * Pre-processes animation clips, binds materials, and initializes animation mixer.
   * @returns {Promise<THREE.Group>}
   */
  async load() {
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => {
      if (url.includes('E:') || url.includes('skiing-lady')) {
        return DUMMY_PNG_DATA;
      }
      return url;
    });

    const loader = new FBXLoader(manager);
    const timestamp = Date.now();
    const charUrl = `/models/Skateboarding.fbx?t=${timestamp}`;
    const boardUrl = `/models/board.fbx?t=${timestamp}`;
    const fallUrl = `/models/Falling.fbx?t=${timestamp}`;
    const fallAUrl = `/models/Fall_A_Loop.fbx?t=${timestamp}`;
    const fallBUrl = `/models/Fall_B_Loop.fbx?t=${timestamp}`;
    const boostUrl = `/models/Skateboost.fbx?t=${timestamp}`;

    loader.setResourcePath('/models/');

    const loadFbx = (url, label) => new Promise((resolve) => {
      loader.load(url, (fbx) => resolve(fbx), undefined, (err) => {
        console.warn(`CharacterModel: Failed to load ${label}:`, err);
        resolve(null);
      });
    });

    const [charFbx, boardFbx, fallFbx, fallAFbx, fallBFbx, boostFbx] = await Promise.all([
      loadFbx(charUrl, 'Skateboarding.fbx'),
      loadFbx(boardUrl, 'board.fbx'),
      loadFbx(fallUrl, 'Falling.fbx'),
      loadFbx(fallAUrl, 'Fall_A_Loop.fbx'),
      loadFbx(fallBUrl, 'Fall_B_Loop.fbx'),
      loadFbx(boostUrl, 'Skateboost.fbx'),
    ]);

    // 2. Setup Snowboard Mesh first so we know exact board deck top height for foot anchoring
    let boardTopY = 0.03 * this.scaleMultiplier;
    if (boardFbx) {
      this.board = boardFbx;
      this.board.name = 'SnowboardMesh';

      let boardMaxScale = 1.0;
      this.board.traverse((child) => {
        if (child.isMesh) {
          boardMaxScale = Math.max(boardMaxScale, child.scale.x, child.scale.y, child.scale.z);
        }
      });
      const boardUnitScale = boardMaxScale >= 50.0 ? 0.01 : 1.0;
      this._boardUnitScale = boardUnitScale;
      const finalBoardScale = boardUnitScale * this.scaleMultiplier;
      this.board.scale.set(finalBoardScale, finalBoardScale, finalBoardScale);
      this.board.position.set(0, 0, 0);

      this.board.updateMatrixWorld(true);
      const bbox = new THREE.Box3().setFromObject(this.board);
      const center = new THREE.Vector3();
      bbox.getCenter(center);
      this.board.position.set(-center.x, -bbox.min.y, -center.z);
      boardTopY = bbox.max.y - bbox.min.y;

      this.board.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = false;
          child.receiveShadow = false;

          if (child.material) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach((m) => {
              if (!m) return;
              m.side = THREE.DoubleSide;

              ['map', 'normalMap', 'specularMap', 'bumpMap', 'emissiveMap'].forEach((slot) => {
                if (m[slot]) {
                  if (!m[slot].image || (m[slot].image.width && m[slot].image.width <= 1)) {
                    m[slot].dispose();
                    m[slot] = null;
                  } else {
                    m[slot].colorSpace = THREE.SRGBColorSpace;
                  }
                }
              });

              // Preserve original snowboard materials from board.fbx
              m.needsUpdate = true;
            });
          }
        }
      });

      this.boardPivot = new THREE.Group();
      this.boardPivot.name = 'BoardPivot';
      this.boardPivot.position.set(0, boardTopY, 0);
      this.board.position.set(-center.x, -bbox.max.y, -center.z);
      this.boardPivot.add(this.board);

      this.boardTailAnchor = new THREE.Object3D();
      this.boardTailAnchor.name = 'BoardTailAnchor';
      this.boardTailAnchor.position.set(0, -boardTopY * 0.5, -0.92 * this.scaleMultiplier);
      this.boardPivot.add(this.boardTailAnchor);

      this.group.add(this.boardPivot);
      this._setupCharacterLayers(this.boardPivot);
    }

    if (charFbx) 
    {
      this.character = charFbx;
      this.character.name = 'SkaterCharacter';

      let maxMeshScale = 1.0;
      this.character.traverse((child) => {
        if (child.isMesh) {
          maxMeshScale = Math.max(maxMeshScale, child.scale.x, child.scale.y, child.scale.z);
        }
      });
      const unitScale = maxMeshScale >= 50.0 ? 0.01 : 1.0;
      this._charUnitScale = unitScale;
      const finalScale = unitScale * this.scaleMultiplier;
      this.character.scale.set(finalScale, finalScale, finalScale);
      // Anchor boots flush onto snowboard deck and center stance symmetrically between bindings
      this.character.position.set(
        CHARACTER_BASE_OFFSET.x * this.scaleMultiplier,
        CHARACTER_BASE_OFFSET.y * this.scaleMultiplier,
        CHARACTER_BASE_OFFSET.z * this.scaleMultiplier
      );
      this.character.updateMatrixWorld(true);

      this.character.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = false;
          child.receiveShadow = false;

          if (child.material) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach((m) => {
              if (!m) return;
              m.side = THREE.FrontSide;

              // Safely clean up missing author textures that were routed to dummy 1x1 data
              ['map', 'normalMap', 'specularMap', 'bumpMap', 'emissiveMap'].forEach((slot) => {
                if (m[slot]) {
                  if (!m[slot].image || (m[slot].image.width && m[slot].image.width <= 1)) {
                    m[slot].dispose();
                    m[slot] = null;
                  } else {
                    m[slot].colorSpace = THREE.SRGBColorSpace;
                  }
                }
              });

              // Materials are preserved 100% as authored in the FBX file without overriding colors
              m.needsUpdate = true;
            });
          }

          this._optimizeMeshGroups(child);
        }
      });

      // 3. Setup Animation Mixer & Actions (clamping boot soles above boardTopY)
      const targetFootFloorY = boardTopY + 0.008 * this.scaleMultiplier;

      // (a) Cruise Clip (Skateboarding.fbx)
      if (this.character.animations && this.character.animations.length > 0) {
        const cruiseClip = this.character.animations[0];
        cruiseClip.name = 'Cruise';
        this._fixRootMotion(cruiseClip);
        this._fixClipFootFloor(cruiseClip, targetFootFloorY, finalScale);
        this._clips.cruise = cruiseClip;
      }

      // (b) Boost Clip (Skateboost.fbx)
      if (boostFbx && boostFbx.animations && boostFbx.animations.length > 0) {
        const boostClip = boostFbx.animations[0];
        boostClip.name = 'Skateboost';
        this._fixRootMotion(boostClip);
        this._fixClipFootFloor(boostClip, targetFootFloorY, finalScale);
        this._clips.boost = boostClip;
      }

      // (c) Falling Clips (Falling.fbx, Fall_A_Loop.fbx & Fall_B_Loop.fbx)
      this.fallActionKeys = [];
      const registerFallClip = (fbx, key, clipName, fixRoot = true) => {
        if (fbx?.animations?.length > 0) {
          const clip = fbx.animations[0];
          clip.name = clipName;
          if (fixRoot) this._fixRootMotion(clip);
          this._fixClipFootFloor(clip, targetFootFloorY, finalScale);
          this._clips[key] = clip;
          this.fallActionKeys.push(key);
        }
      };
      registerFallClip(fallFbx, 'fall', 'Falling', false);
      registerFallClip(fallAFbx, 'fallA', 'FallALoop', true);
      registerFallClip(fallBFbx, 'fallB', 'FallBLoop', true);

      this._footSamples = null;
      this.mixer = new THREE.AnimationMixer(this.character);
      if (this._clips.cruise) this.actions.cruise = this.mixer.clipAction(this._clips.cruise);
      if (this._clips.boost) this.actions.boost = this.mixer.clipAction(this._clips.boost);
      for (const fallKey of this.fallActionKeys) {
        this.actions[fallKey] = this.mixer.clipAction(this._clips[fallKey]);
      }

      // Initialize all actions with LoopRepeat and start in Cruise state
      for (const [key, act] of Object.entries(this.actions)) 
      {
        if (!act) continue;

        act.setLoop(THREE.LoopRepeat);
        act.play();
        act.setEffectiveWeight(key === 'cruise' ? 1.0 : 0.0);
      }

      this.currentAction = this.actions.cruise;
      this.currentState = 'cruise';
      this.action = this.currentAction;

      // Locate head & neck bones for First-Person (FPS) camera tracking
      this.headBone = this.character.getObjectByName('mixamorigHead') || null;
      this.neckBone = this.character.getObjectByName('mixamorigNeck') || null;
      this.headTopBone = this.character.getObjectByName('mixamorigHeadTop_End') || null;
      
      if (this.headBone && this.isFirstPerson) {
        this.headBone.scale.set(0.0001, 0.0001, 0.0001);
      }

      this.group.add(this.character);
      this._setupCharacterLayers(this.character);

      // Calibrate dual-foot strap alignment at cruise t=0 so the board stays strapped to both feet without boot clipping
      this.leftFootBone = this.character.getObjectByName('mixamorigLeftFoot') || null;
      const footBones = CharacterModel._extractFootBones(this.character);
      if (footBones.lf && footBones.rf && this.boardPivot) {
        this.mixer.setTime(0);
        this.group.updateMatrixWorld(true);
        const qLF0 = footBones.lf.getWorldQuaternion(new THREE.Quaternion());
        const qRF0 = footBones.rf.getWorldQuaternion(new THREE.Quaternion());
        this._footCalib = {
          upLocalLF: new THREE.Vector3(0, 1, 0).applyQuaternion(qLF0.clone().invert()),
          upLocalRF: new THREE.Vector3(0, 1, 0).applyQuaternion(qRF0.clone().invert()),
          fwdLocalLF: new THREE.Vector3(0, 0, 1).applyQuaternion(qLF0.clone().invert()),
        };
        this._boardMountState = {
          group: this.group,
          character: this.character,
          boardPivot: this.boardPivot,
          scaleFactor: this.scaleMultiplier,
          footCalib: this._footCalib,
          bones: footBones,
        };
        CharacterModel.updateRigBoardMount(this._boardMountState, 'cruise');
      }
    }

    this.isLoaded = true;
    return this.group;
  }

  /**
   * Locates the left/right foot & toe bones on a Mixamo character skeleton.
   * @param {THREE.Object3D} root
   * @private
   */
  static _extractFootBones(root) {
    return {
      lf: root.getObjectByName('mixamorigLeftFoot') || null,
      lt: root.getObjectByName('mixamorigLeftToeBase') || null,
      lte: root.getObjectByName('mixamorigLeftToe_End') || null,
      rf: root.getObjectByName('mixamorigRightFoot') || null,
      rt: root.getObjectByName('mixamorigRightToeBase') || null,
      rte: root.getObjectByName('mixamorigRightToe_End') || null,
    };
  }

  /**
   * Aligns `boardPivot` cleanly beneath the rider's feet in `group`-local space so
   * the snowboard stays strapped onto boots in every animation with zero boot clipping.
   * Zero per-frame heap allocations.
   * @param {Object} mountState
   * @param {string} [state='cruise']
   */
  static updateRigBoardMount(mountState, state = 'cruise') {
    if (!mountState?.boardPivot || !mountState?.footCalib || !mountState?.bones) return;
    const { group, boardPivot, footCalib, bones } = mountState;
    const { lf, lt, lte, rf, rt, rte } = bones;
    if (!lf || !lt || !rf || !rt) return;

    const s = mountState.scaleFactor || 1.0;
    _sbInvG.copy(group.matrixWorld).invert();
    group.getWorldQuaternion(_sbQuatG).invert();

    const toGroupPos = (bone, out) => {
      bone.getWorldPosition(out);
      out.applyMatrix4(_sbInvG);
      return out;
    };
    const toGroupQuat = (bone, out) => {
      bone.getWorldQuaternion(out);
      out.premultiply(_sbQuatG);
      return out;
    };

    toGroupPos(lf, _sbLF);
    toGroupPos(lt, _sbLT);
    toGroupPos(lte || lt, _sbLTE);
    toGroupPos(rf, _sbRF);
    toGroupPos(rt, _sbRT);
    toGroupPos(rte || rt, _sbRTE);
    toGroupQuat(lf, _sbQuatL);
    toGroupQuat(rf, _sbQuatR);

    _sbUpL.copy(footCalib.upLocalLF).applyQuaternion(_sbQuatL);
    _sbUpR.copy(footCalib.upLocalRF).applyQuaternion(_sbQuatR);

    const projAlongUp = (pt) => _sbDelta.subVectors(pt, _sbAnchor).dot(_sbUp);
    const footClearance = (pt, offset) => projAlongUp(pt) - offset * s;

    if (state === 'boost') {
      _sbFwd.copy(footCalib.fwdLocalLF).applyQuaternion(_sbQuatL).normalize();
      _sbUp.copy(_sbUpL).normalize();
      _sbRight.crossVectors(_sbUp, _sbFwd).normalize();

      _sbMidL.copy(_sbLF).lerp(_sbLT, 0.5);
      _sbAnchor.copy(_sbMidL).addScaledVector(_sbFwd, -0.18 * s);

      let minP = Math.min(
        footClearance(_sbLT, 0.045),
        footClearance(_sbLTE, 0.032),
        footClearance(_sbLF, 0.145)
      );
      const latR = Math.abs(_sbDelta.subVectors(_sbRT, _sbAnchor).dot(_sbRight));
      if (latR < 0.28 * s) {
        minP = Math.min(
          minP,
          footClearance(_sbRT, 0.045),
          footClearance(_sbRTE, 0.032),
          footClearance(_sbRF, 0.145)
        );
      }
      _sbAnchor.addScaledVector(_sbUp, minP - 0.008 * s);
    } else {
      _sbMidL.copy(_sbLF).lerp(_sbLT, 0.55);
      _sbMidR.copy(_sbRF).lerp(_sbRT, 0.55);
      _sbFwd.subVectors(_sbMidL, _sbMidR);
      if (_sbFwd.lengthSq() < 1e-5) _sbFwd.set(0, 0, 1);
      _sbFwd.normalize();

      _sbUp.addVectors(_sbUpL, _sbUpR).normalize();
      _sbUp.addScaledVector(_sbFwd, -_sbUp.dot(_sbFwd));
      if (_sbUp.lengthSq() < 1e-5) _sbUp.set(0, 1, 0);
      _sbUp.normalize();
      _sbRight.crossVectors(_sbUp, _sbFwd).normalize();

      _sbAnchor.addVectors(_sbMidL, _sbMidR).multiplyScalar(0.5);
      const minP = Math.min(
        footClearance(_sbLT, 0.045),
        footClearance(_sbLTE, 0.032),
        footClearance(_sbLF, 0.145),
        footClearance(_sbRT, 0.045),
        footClearance(_sbRTE, 0.032),
        footClearance(_sbRF, 0.145)
      );
      _sbAnchor.addScaledVector(_sbUp, minP - 0.008 * s);
    }

    _sbMat.makeBasis(_sbRight, _sbUp, _sbFwd);
    boardPivot.quaternion.setFromRotationMatrix(_sbMat);
    boardPivot.position.copy(_sbAnchor);
    boardPivot.updateMatrixWorld(true);
  }

  /**
   * Resolves the AnimationAction for a logical state ('cruise' | 'boost' | 'fall'),
   * selecting randomly between Fall A Loop and Fall B Loop when entering free fall.
   * @param {Object<string, THREE.AnimationAction>} actions
   * @param {string[]} [fallKeys=[]]
   * @param {'cruise'|'boost'|'fall'} state
   * @returns {THREE.AnimationAction|null}
   */
  static pickActionForState(actions, fallKeys, state) {
    if (!actions) return null;
    if (state === 'fall') {
      if (fallKeys && fallKeys.length > 0) {
        const key = fallKeys[Math.floor(Math.random() * fallKeys.length)];
        if (actions[key]) return actions[key];
      }
      return actions.fall || actions.fallA || actions.fallB || null;
    }
    return actions[state] || null;
  }

  /**
   * Smoothly cross-fades between animation states with specified duration.
   * @param {'cruise'|'boost'|'fall'} name
   * @param {number} [duration=0.25]
   */
  fadeToAction(name, duration = 0.25) {
    const nextAction = CharacterModel.pickActionForState(this.actions, this.fallActionKeys, name);
    if (!nextAction || nextAction === this.currentAction) return;

    const prevAction = this.currentAction;
    this.currentAction = nextAction;
    this.action = nextAction;

    if (prevAction) {
      prevAction.fadeOut(duration);
    }

    nextAction
      .reset()
      .setEffectiveTimeScale(1.0)
      .setEffectiveWeight(1.0)
      .fadeIn(duration)
      .play();
  }

  /**
   * Sets visibility of rider rig (e.g. hidden during Free Spectator fly mode).
   * @param {boolean} visible
   */
  setVisible(visible) {
    if (this.group) {
      this.group.visible = visible;
    }
  }

  /**
   * Dynamically adjusts uniform scale multiplier at runtime.
   * @param {number} multiplier
   */
  setScaleMultiplier(multiplier) {
    if (typeof multiplier !== 'number' || multiplier <= 0) return;
    this.scaleMultiplier = multiplier;
    if (this.character) {
      const s = (this._charUnitScale ?? 0.01) * this.scaleMultiplier;
      this.character.scale.set(s, s, s);
      this.character.position.set(
        CHARACTER_BASE_OFFSET.x * this.scaleMultiplier,
        CHARACTER_BASE_OFFSET.y * this.scaleMultiplier,
        CHARACTER_BASE_OFFSET.z * this.scaleMultiplier
      );
    }
    if (this.board) {
      const s = (this._boardUnitScale ?? 0.01) * this.scaleMultiplier;
      this.board.scale.set(s, s, s);
      this.board.position.set(0, 0, 0);
      this.board.updateMatrixWorld(true);
      const bbox = new THREE.Box3().setFromObject(this.board);
      const center = new THREE.Vector3();
      bbox.getCenter(center);
      this.board.position.set(-center.x, -bbox.max.y, -center.z);
    }
    if (this._boardMountState) {
      this._boardMountState.scaleFactor = this.scaleMultiplier;
      this.group.updateMatrixWorld(true);
      CharacterModel.updateRigBoardMount(this._boardMountState, this.currentState);
    }
  }

  /**
   * Retrieves world-space head position for First-Person (FPS) camera.
   * @param {THREE.Vector3} target
   * @returns {THREE.Vector3}
   */
  getHeadPosition(target) {
    if (this.headBone && this.character) {
      this.headBone.getWorldPosition(target);
      // Offset from neck/head bone to eye level inside helmet/goggles
      target.addScaledVector(this.currentNormal, 0.12);
      return target;
    }
    target.copy(this.group.position);
    target.addScaledVector(this.currentNormal, 1.38);
    return target;
  }

  /**
   * Toggles First-Person mode:
   * Collapses head/helmet bone scale to prevent near-plane clipping while keeping
   * torso, arms, legs, and snowboard visible when looking down.
   * @param {boolean} isFps
   */
  setFirstPersonMode(isFps) {
    this.isFirstPerson = !!isFps;
    if (this.headBone) {
      if (this.isFirstPerson) {
        this.headBone.scale.set(0.0001, 0.0001, 0.0001);
      } else {
        this.headBone.scale.set(1.0, 1.0, 1.0);
      }
      this.group.updateMatrixWorld(true);
    }
  }

  /**
   * Clones the loaded character + snowboard rig for third-person world-space AI racers on Layer 0.
   * Reuses loaded FBX geometries and animation clips with isolated Skeleton, AnimationMixer, and tinted materials.
   * @param {Object} [theme={}]
   * @param {string|number} [theme.jacket]
   * @param {string|number} [theme.pants]
   * @param {string|number} [theme.accent]
   * @param {string|number} [theme.board]
   * @param {string|number} [theme.goggles]
   * @returns {Object|null}
   */
  createWorldClone(theme = {}, worldScale = 2.2) {
    if (!this.isLoaded || !this.character) return null;

    const group = new THREE.Group();
    group.name = 'RacerWorldRig';
    group.layers.set(0);
    group.scale.setScalar(worldScale);

    // Ensure source headBone is normal scale before cloning skeleton transforms
    const prevHeadScale = this.headBone ? this.headBone.scale.clone() : null;
    if (this.headBone) {
      this.headBone.scale.set(1.0, 1.0, 1.0);
    }

    const clonedChar = SkeletonUtils.clone(this.character);
    clonedChar.name = 'RacerCharacter';

    if (this.headBone && prevHeadScale) {
      this.headBone.scale.copy(prevHeadScale);
    }

    const tintMaterialSlot = (mat) => {
      if (!mat) return mat;
      const c = mat.clone();
      const name = (c.name || '').toLowerCase();
      if (name === 'jacket' && theme.jacket) {
        c.color.set(theme.jacket);
      } else if (name === 'pants' && theme.pants) {
        c.color.set(theme.pants);
      } else if ((name === 'coated_blue' || name === 'coated_green') && theme.accent) {
        c.color.set(theme.accent);
      } else if ((name === 'glass_pink' || name.includes('goggles')) && theme.goggles) {
        c.color.set(theme.goggles);
      }
      c.needsUpdate = true;
      return c;
    };

    clonedChar.traverse((child) => {
      child.layers.set(0);
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = false;
        child.frustumCulled = true;
        if (child.material) {
          child.material = Array.isArray(child.material)
            ? child.material.map(tintMaterialSlot)
            : tintMaterialSlot(child.material);
        }
      }
    });

    const headBone = clonedChar.getObjectByName('mixamorigHead') || null;
    if (headBone) {
      headBone.scale.set(1.0, 1.0, 1.0);
    }
    const leftFootBone = clonedChar.getObjectByName('mixamorigLeftFoot') || null;
    group.add(clonedChar);

    const boardPivot = new THREE.Group();
    boardPivot.name = 'RacerBoardPivot';
    boardPivot.layers.set(0);

    let clonedBoard = null;
    if (this.board) {
      clonedBoard = this.board.clone();
      clonedBoard.name = 'RacerBoard';
      clonedBoard.traverse((child) => {
        child.layers.set(0);
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = false;
          if (child.material) {
            const tintBoardMat = (mat) => {
              if (!mat) return mat;
              const c = mat.clone();
              if ((c.name || '').toLowerCase() === 'white' && theme.board) {
                c.color.set(theme.board);
              }
              c.needsUpdate = true;
              return c;
            };
            child.material = Array.isArray(child.material)
              ? child.material.map(tintBoardMat)
              : tintBoardMat(child.material);
          }
        }
      });
      boardPivot.add(clonedBoard);
    }

    const tailAnchor = new THREE.Object3D();
    tailAnchor.name = 'BoardTailAnchor';
    tailAnchor.layers.set(0);
    tailAnchor.position.set(0, -0.015, -0.92);
    boardPivot.add(tailAnchor);
    group.add(boardPivot);

    const mixer = new THREE.AnimationMixer(clonedChar);
    const actions = {};
    for (const [key, clip] of Object.entries(this._clips)) {
      if (!clip) continue;
      const act = mixer.clipAction(clip);
      act.setLoop(THREE.LoopRepeat);
      act.play();
      act.setEffectiveWeight(key === 'cruise' ? 1.0 : 0.0);
      actions[key] = act;
    }

    const mountState = this._footCalib ? {
      group,
      character: clonedChar,
      boardPivot,
      scaleFactor: 1.0,
      footCalib: this._footCalib,
      bones: CharacterModel._extractFootBones(clonedChar),
    } : null;

    if (mountState) {
      mixer.setTime(0);
      group.updateMatrixWorld(true);
      CharacterModel.updateRigBoardMount(mountState, 'cruise');
    }

    return {
      group,
      character: clonedChar,
      board: clonedBoard,
      boardPivot,
      boardTailAnchor: tailAnchor,
      mountState,
      headBone,
      leftFootBone,
      mixer,
      actions,
      fallActionKeys: [...this.fallActionKeys],
      currentAction: actions.cruise || null,
      currentState: 'cruise',
    };
  }

  /**
   * Assigns character and snowboard mesh hierarchy to Layer 1 for the 1st camera.
   * @param {THREE.Object3D} root
   * @private
   */
  _setupCharacterLayers(root) {
    if (!root) return;
    root.traverse((child) => {
      child.layers.set(1);
    });
  }

  /**
   * Updates rider rig position, orientation, animation transitions, and snow spray particles.
   * @param {number} dt - Delta time in seconds
   * @param {PlayerController} player - Active player controller instance
   */
  update(dt, player) {
    if (!this.group || !this.isLoaded) return;

    // Visible only in ski mode (hidden during free spectator fly mode)
    const isSkiMode = player.mode === 'ski';
    this.setVisible(isSkiMode);
    if (!isSkiMode) {
      return;
    }

    // Ensure group is attached to world scene
    if (this.scene && this.group.parent !== this.scene) {
      this.scene.add(this.group);
    }

    // 1. Rig Position: Locked to player's contact point
    this.group.position.copy(player.position);

    // 2. Normal Alignment:
    // When grounded: align UP vector to terrain surface normal
    // When airborne: smoothly level out to world UP (0, 1, 0)
    if (player.isGrounded) {
      const rawNorm = player._frameGroundNorm || this.terrainManager?.getNormalAt(player.position.x, player.position.z) || { x: 0, y: 1, z: 0 };
      _scratchTargetNormal.set(rawNorm.x, rawNorm.y, rawNorm.z);
      if (_scratchTargetNormal.lengthSq() > 0.0001) {
        _scratchTargetNormal.normalize();
      } else {
        _scratchTargetNormal.set(0, 1, 0);
      }
    } else {
      _scratchTargetNormal.set(0, 1, 0);
    }

    if (!this._initialized) {
      this.currentNormal.copy(_scratchTargetNormal);
      this._initialized = true;
    } else {
      const lerpRate = player.isGrounded ? 18.0 : 8.0;
      this.currentNormal.lerp(_scratchTargetNormal, Math.min(1.0, lerpRate * dt)).normalize();
    }

    // 3. Forward Heading:
    const headingYaw = player.yaw;
    _scratchForward.set(-Math.sin(headingYaw), 0, -Math.cos(headingYaw));

    const dotNorm = _scratchForward.dot(this.currentNormal);
    _scratchForward.addScaledVector(this.currentNormal, -dotNorm);
    if (_scratchForward.lengthSq() > 0.0001) {
      _scratchForward.normalize();
    } else {
      _scratchForward.set(0, 0, 1);
    }

    _scratchUp.copy(this.currentNormal);
    _scratchRight.crossVectors(_scratchUp, _scratchForward).normalize();

    // 4. Carving Banking / Roll:
    // Banks rider and snowboard into turns driven by mouse steering
    const targetBank = player.steerBank || 0.0;
    this.currentBankAngle = THREE.MathUtils.damp(this.currentBankAngle, targetBank, 10.0, dt);

    if (Math.abs(this.currentBankAngle) > 0.001) {
      _scratchUp.applyAxisAngle(_scratchForward, this.currentBankAngle);
      _scratchRight.applyAxisAngle(_scratchForward, this.currentBankAngle);
    }

    const altitude = (player.isGrounded && player._frameGroundY !== null)
      ? Math.max(0, player.position.y - player._frameGroundY)
      : (player.getAltitude ? player.getAltitude() : (player.altitude || 0));

    // 5. Snowboard slide alignment (zero brake slide since brake control was removed)
    this.currentBrakeAngle = 0.0;

    // 6. Apply Orthonormal Rotation Basis Matrix
    _scratchBasisMatrix.makeBasis(_scratchRight, _scratchUp, _scratchForward);
    this.group.quaternion.setFromRotationMatrix(_scratchBasisMatrix);

    // 7. Animation State Machine & Blending:
    // - Falling: triggered only when airborne AND height above ground exceeds threshold (big cliff drops)
    // - Boost: when holding W / ArrowUp acceleration
    // - Cruise: default carving stance
    const isAirborne = player.isAirborne();

    let targetState = 'cruise';
    if (isAirborne && (altitude >= this.fallHeightThreshold || (this.currentState === 'fall' && !player.isGrounded))) {
      targetState = 'fall';
    } else if (player.keys.forward) {
      targetState = 'boost';
    } else {
      targetState = 'cruise';
    }

    if (targetState !== this.currentState) {
      const fadeDuration = targetState === 'fall' ? 0.2 : (targetState === 'boost' ? 0.25 : 0.3);
      this.fadeToAction(targetState, fadeDuration);
      this.currentState = targetState;
    }

    // 8. Dynamic Animation Playback Speed:
    if (this.mixer) {
      if (this.currentAction) {
        let targetTimeScale = 1.0;

        if (this.currentState === 'cruise') {
          if (!player.isPlaying) {
            targetTimeScale = 0.2; // Idle balance at starting summit
          } else {
            const speedFactor = Math.min(1.0, player.speed / 40.0);
            targetTimeScale = THREE.MathUtils.lerp(0.7, 1.4, speedFactor);
          }
        } else if (this.currentState === 'boost') {
          // Energetic accelerating push cadence
          const boostFactor = Math.min(1.0, player.speed / 30.0);
          targetTimeScale = THREE.MathUtils.lerp(1.2, 1.8, boostFactor);
        } else if (this.currentState === 'fall') {
          const downwardVy = player.velocity ? Math.max(0, -player.velocity.y) : 0;
          const fallRatio = Math.min(1.0, downwardVy / 30.0);
          targetTimeScale = THREE.MathUtils.lerp(0.8, 2.2, fallRatio);
        }

        this.currentAction.timeScale = targetTimeScale;
      }

      this.mixer.update(dt);
    }

    // 9. First-Person Mode Bone Scale & Matrix Sync
    if (this.headBone) {
      if (this.isFirstPerson) {
        if (this.headBone.scale.x > 0.01) {
          this.headBone.scale.set(0.0001, 0.0001, 0.0001);
        }
      } else if (this.headBone.scale.x < 0.5) {
        this.headBone.scale.set(1.0, 1.0, 1.0);
      }
    }
    this.group.updateMatrixWorld(true);
    if (this._boardMountState) {
      CharacterModel.updateRigBoardMount(this._boardMountState, this.currentState);
    }
  }

  dispose() {
    if (this.scene && this.group) {
      this.scene.remove(this.group);
    }

    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer.uncacheRoot(this.character);
      this.mixer = null;
    }

    const disposeNode = (node) => 
    {
      if (!node) return;
      node.traverse((child) => 
      {
        if (child.isMesh) 
        {
          if (child.geometry) 
            child.geometry.dispose();

          if (child.material) 
          {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach((m) => {
              if (m?.map) m.map.dispose();
              if (m?.normalMap) m.normalMap.dispose();
              if (m) m.dispose();
            });
          }
        }
      });
    };

    disposeNode(this.character);
    disposeNode(this.board);

    this.character = null;
    this.board = null;
    this.actions = {};
    this.currentAction = null;
    this.isLoaded = false;
  }
}