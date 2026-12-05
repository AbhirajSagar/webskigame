import * as THREE from 'three';
import { CharacterModel } from './CharacterModel.js';
import { SnowTrailSystem } from '../fx/SnowTrailSystem.js';
import { AirTrailSystem } from '../fx/AirTrailSystem.js';

const _scratchUp = new THREE.Vector3();
const _scratchForward = new THREE.Vector3();
const _scratchRight = new THREE.Vector3();
const _scratchTargetNorm = new THREE.Vector3();
const _scratchBasis = new THREE.Matrix4();
const _scratchGVec = new THREE.Vector3(0, -17.5, 0);
const _scratchDownhill = new THREE.Vector3();
const _scratchRaceDir = new THREE.Vector3();
const _scratchRaceRight = new THREE.Vector3();

const NAME_TAG_WIDTH = 512;
const NAME_TAG_HEIGHT = 128;
const SPEECH_BUBBLE_WIDTH = 512;
const SPEECH_BUBBLE_HEIGHT = 224;
const RACER_WORLD_SCALE = 2.2;

const RACER_PROFILES = [
  {
    name: 'Jayantilal',
    theme: { jacket: '#bf4040', pants: '#1e293b', accent: '#fbbf24', board: '#ef4444', goggles: '#fb923c' },
    baseLead: 6.5,
    leadOscAmp: 6.5,
    leadFreq: 0.24,
    laneOffset: -6.5,
    weaveAmp: 3.8,
    weaveFreq: 0.72,
    phase: 0.3,
    skillPush: 1.05,
  },
  {
    name: 'Vishal',
    theme: { jacket: '#2e7ea6', pants: '#0f172a', accent: '#38bdf8', board: '#22d3ee', goggles: '#0ea5e9' },
    baseLead: 3.5,
    leadOscAmp: 7.5,
    leadFreq: 0.21,
    laneOffset: 6.5,
    weaveAmp: 4.0,
    weaveFreq: 0.65,
    phase: 1.7,
    skillPush: 1.06,
  },
  {
    name: 'Vishav',
    theme: { jacket: '#bd7d36', pants: '#1f2937', accent: '#fde047', board: '#fbbf24', goggles: '#facc15' },
    baseLead: 12.5,
    leadOscAmp: 7.5,
    leadFreq: 0.19,
    laneOffset: -1.5,
    weaveAmp: 4.4,
    weaveFreq: 0.58,
    phase: 3.1,
    skillPush: 1.08,
  },
];

function createNameTagSprite(name, accentColor = '#38bdf8') {
  const canvas = document.createElement('canvas');
  canvas.width = NAME_TAG_WIDTH;
  canvas.height = NAME_TAG_HEIGHT;
  const ctx = canvas.getContext('2d');

  const drawTag = () => {
    if (!ctx) return;
    ctx.clearRect(0, 0, NAME_TAG_WIDTH, NAME_TAG_HEIGHT);

    const font = "700 44px 'Dosis', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.font = font;
    const textWidth = ctx.measureText(name).width;

    const dotRadius = 7;
    const dotGap = 14;
    const padX = 28;
    const pillH = 74;
    const pillW = Math.min(NAME_TAG_WIDTH - 20, Math.ceil(textWidth + padX * 2 + dotRadius * 2 + dotGap));
    const pillX = (NAME_TAG_WIDTH - pillW) * 0.5;
    const pillY = (NAME_TAG_HEIGHT - pillH) * 0.5;
    const radius = pillH * 0.5;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 3;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, radius);
    ctx.fillStyle = 'rgba(14, 17, 23, 0.80)';
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, radius);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.stroke();

    const dotX = pillX + padX + dotRadius;
    const centerY = NAME_TAG_HEIGHT * 0.5;
    ctx.beginPath();
    ctx.arc(dotX, centerY, dotRadius, 0, Math.PI * 2);
    ctx.fillStyle = accentColor;
    ctx.fill();

    ctx.font = font;
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, dotX + dotRadius + dotGap, centerY + 2);
  };

  drawTag();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    document.fonts.ready.then(() => {
      drawTag();
      texture.needsUpdate = true;
    }).catch(() => {});
  }

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
  });

  const sprite = new THREE.Sprite(material);
  sprite.name = `NameTag_${name}`;
  sprite.layers.set(0);
  sprite.renderOrder = 5;
  return sprite;
}

function createSpeechBubbleSprite(initialText = "I'm gay", accentColor = '#fbbf24') {
  const canvas = document.createElement('canvas');
  canvas.width = SPEECH_BUBBLE_WIDTH;
  canvas.height = SPEECH_BUBBLE_HEIGHT;
  const ctx = canvas.getContext('2d');
  let currentText = initialText;

  const drawBubble = (text = currentText) => {
    if (!ctx) return;
    currentText = text;
    ctx.clearRect(0, 0, SPEECH_BUBBLE_WIDTH, SPEECH_BUBBLE_HEIGHT);

    const font = "800 54px 'Dosis', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.font = font;
    const textWidth = ctx.measureText(text).width;

    const padX = 52;
    const boxW = Math.min(SPEECH_BUBBLE_WIDTH - 24, Math.max(240, Math.ceil(textWidth + padX * 2)));
    const boxH = 126;
    const boxX = (SPEECH_BUBBLE_WIDTH - boxW) * 0.5;
    const boxY = 16;
    const radius = 34;
    const tailHalfW = 20;
    const tailTipY = boxY + boxH + 34;
    const centerX = SPEECH_BUBBLE_WIDTH * 0.5;

    // Single seamless closed contour for bubble + bottom pointer tail
    const traceBubblePath = () => {
      ctx.beginPath();
      ctx.moveTo(boxX + radius, boxY);
      ctx.lineTo(boxX + boxW - radius, boxY);
      ctx.quadraticCurveTo(boxX + boxW, boxY, boxX + boxW, boxY + radius);
      ctx.lineTo(boxX + boxW, boxY + boxH - radius);
      ctx.quadraticCurveTo(boxX + boxW, boxY + boxH, boxX + boxW - radius, boxY + boxH);
      ctx.lineTo(centerX + tailHalfW, boxY + boxH);
      ctx.lineTo(centerX, tailTipY);
      ctx.lineTo(centerX - tailHalfW, boxY + boxH);
      ctx.lineTo(boxX + radius, boxY + boxH);
      ctx.quadraticCurveTo(boxX, boxY + boxH, boxX, boxY + boxH - radius);
      ctx.lineTo(boxX, boxY + radius);
      ctx.quadraticCurveTo(boxX, boxY, boxX + radius, boxY);
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = 'rgba(15, 23, 42, 0.45)';
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    traceBubblePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
    ctx.fill();
    ctx.restore();

    traceBubblePath();
    ctx.lineWidth = 5;
    ctx.strokeStyle = accentColor || '#fbbf24';
    ctx.stroke();

    ctx.font = font;
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, centerX, boxY + boxH * 0.5 + 2);
  };

  drawBubble(initialText);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    document.fonts.ready.then(() => {
      drawBubble(currentText);
      texture.needsUpdate = true;
    }).catch(() => {});
  }

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    fog: false,
  });

  const sprite = new THREE.Sprite(material);
  sprite.name = 'SpeechBubble';
  sprite.layers.set(0);
  sprite.renderOrder = 6;
  sprite.visible = false;
  sprite.userData.setText = (nextText) => {
    if (nextText === currentText) return;
    drawBubble(nextText);
    texture.needsUpdate = true;
  };
  return sprite;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * RacerManager
 * Spawns and simulates a pack of AI snowboard/ski rivals that carve, jump, avoid trees,
 * and dynamically race alongside or ahead of the player down the procedural mountain.
 */
export class RacerManager {
  /**
   * @param {THREE.Scene} scene - World scene (Layer 0)
   * @param {import('../terrain/TerrainManager.js').TerrainManager} terrainManager
   * @param {import('./PlayerController.js').PlayerController} player
   */
  constructor(scene, terrainManager, player) {
    this.scene = scene;
    this.terrainManager = terrainManager;
    this.player = player;

    this.racers = [];
    this.isInitialized = false;
    this.isFrozen = false;
    this._wasPlaying = false;
    this._simTime = 0;
    this._nearbyTrunks = [];
    this._scratchNorm = { x: 0, y: 1, z: 0 };
    this._frameCounter = 0;
    this._lastWaitX = NaN;
    this._lastWaitY = NaN;
    this._lastWaitZ = NaN;
    this._lastWaitYaw = NaN;
    this._trailConfig = null;
    this._airTrailConfig = null;

    this._boundKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        return;
      }
      if (e.repeat) return;
      if (e.ctrlKey && !e.altKey && !e.metaKey && (e.code === 'KeyV' || e.key === 'v' || e.key === 'V')) {
        const overlay = document.getElementById('loading-overlay');
        if (overlay && getComputedStyle(overlay).display !== 'none') return;
        e.preventDefault();
        this.triggerJayantilalSpeech("I'm gay");
      }
    };
    window.addEventListener('keydown', this._boundKeyDown);
  }

  /**
   * Brings Jayantilal close to the player and pops up a speech bubble.
   * @param {string} [text="I'm gay"]
   * @returns {boolean}
   */
  triggerJayantilalSpeech(text = "I'm gay") {
    if (!this.isInitialized) return false;
    const jay = this.racers.find((r) => r.name === 'Jayantilal');
    if (!jay) return false;

    if (!jay.speechBubble) {
      jay.speechBubble = createSpeechBubbleSprite(text, jay.profile?.theme?.accent || '#fbbf24');
      jay.rig?.group?.add(jay.speechBubble);
    } else if (jay.speechBubble.userData?.setText) {
      jay.speechBubble.userData.setText(text);
    }

    jay.speechText = text;
    jay.speechDuration = 5.0;
    jay.speechApproachTimer = 7.5;
    jay.speechElapsed = 0;

    if (!this.player?.isPlaying) {
      jay.speechPending = false;
      jay.speechBubbleTimer = jay.speechDuration;
      this._updateNameTag(jay);
      return true;
    }

    // If Jayantilal is very far away, place him ~16m behind-left so he skis right up visibly
    const pPos = this.player.position;
    const dx = jay.position.x - pPos.x;
    const dz = jay.position.z - pPos.z;
    if (dx * dx + dz * dz > 45 * 45) {
      const fwdX = -Math.sin(this.player.yaw);
      const fwdZ = -Math.cos(this.player.yaw);
      const rightX = Math.cos(this.player.yaw);
      const rightZ = -Math.sin(this.player.yaw);
      const rx = pPos.x - fwdX * 16.0 - rightX * 3.5;
      const rz = pPos.z - fwdZ * 16.0 - rightZ * 3.5;
      const ry = this._getRacerGround(jay, rx, rz);
      jay.position.set(rx, ry + 0.15, rz);
      const catchSpeed = Math.max(14.0, this.player.speed * 1.25);
      jay.velocity.set(fwdX * catchSpeed, 0, fwdZ * catchSpeed);
      jay.yaw = this.player.yaw;
      jay.isGrounded = true;
      jay.airTime = 0;
      jay.trail?.breakTrail();
      jay.airTrail?.breakTrail();
    }

    jay.speechPending = true;
    jay.speechBubbleTimer = 0;
    return true;
  }

  /**
   * Instantiates world-space AI racer rigs from the already-loaded player CharacterModel.
   */
  initFromCharacter(characterModel) {
    if (this.isInitialized || !characterModel?.isLoaded) return;

    for (let i = 0; i < RACER_PROFILES.length; i++) {
      const profile = RACER_PROFILES[i];
      const rig = characterModel.createWorldClone(profile.theme, RACER_WORLD_SCALE);
      if (!rig) continue;

      const shadowMeshes = [];
      rig.group.traverse((child) => {
        if (child.isMesh) {
          shadowMeshes.push(child);
        }
      });

      const nameTag = createNameTagSprite(profile.name, profile.theme.accent);
      rig.group.add(nameTag);
      const speechBubble = profile.name === 'Jayantilal'
        ? createSpeechBubbleSprite("I'm gay", profile.theme.accent)
        : null;
      if (speechBubble) {
        rig.group.add(speechBubble);
      }

      this.scene.add(rig.group);

      const trail = new SnowTrailSystem(this.scene, {
        maxNodes: 260,
        keepNodes: 130,
        widthScale: 1.15,
        leadOffset: -1.35,
        fadeStart: 10.0,
        fadeEnd: 15.0,
      });
      const airTrail = new AirTrailSystem(this.scene, {
        maxNodes: 160,
        keepNodes: 80,
        widthScale: 1.65,
        width: 0.18,
        leadOffset: 0.0,
        heightOffset: 0.02,
        nearFadeStart: 0.8,
        nearFadeEnd: 2.0,
        opacity: 0.78,
        companionColor: profile.theme.accent || '#bae6fd',
        coreColor: '#ffffff',
      });
      if (this._trailConfig) {
        trail.configure(this._trailConfig);
      }
      if (this._airTrailConfig) {
        airTrail.configure(this._airTrailConfig);
      }

      this.racers.push({
        id: i,
        name: profile.name,
        profile,
        rig,
        nameTag,
        speechBubble,
        speechApproachTimer: 0,
        speechElapsed: 0,
        speechPending: false,
        speechBubbleTimer: 0,
        speechDuration: 5.0,
        speechText: "I'm gay",
        worldScale: RACER_WORLD_SCALE,
        trail,
        airTrail,
        shadowMeshes,
        castsShadow: true,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        yaw: this.player?.yaw ?? 1.35,
        speed: 0,
        isGrounded: false,
        airTime: 0.5,
        steerBank: 0,
        currentNormal: new THREE.Vector3(0, 1, 0),
        _frameGroundY: 0,
        _frameNormal: { x: 0, y: 1, z: 0 },
        _hasFrameNormal: false,
        _pendingAnimDt: 0,
        activeCave: null,
        isBoosting: false,
        boostTimer: 0,
        spawned: false,
      });
    }

    this.isInitialized = this.racers.length > 0;
    if (this.isInitialized) {
      this.resetFormation();
    }
  }

  /**
   * Positions all AI racers in drop-in pack formation flanking the player.
   */
  resetFormation() {
    if (!this.isInitialized || !this.player) return;

    this._computeRaceAxes(_scratchRaceDir, _scratchRaceRight);
    const pPos = this.player.position;
    const dropH = this.player.initialDropHeight ?? 55.0;

    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      const p = r.profile;
      const startLead = THREE.MathUtils.clamp(p.baseLead * 0.45, -1.5, 13.0);
      const startLat = p.laneOffset;

      const x = pPos.x + _scratchRaceDir.x * startLead + _scratchRaceRight.x * startLat;
      const z = pPos.z + _scratchRaceDir.z * startLead + _scratchRaceRight.z * startLat;
      const groundH = this.terrainManager.getHeightAt(x, z);

      r.position.set(x, groundH + dropH, z);
      r.velocity.set(0, 0, 0);
      r.yaw = this.player.yaw;
      r.speed = 0;
      r.isGrounded = false;
      r.airTime = 0.5;
      r.steerBank = 0;
      r.activeCave = null;
      r.isBoosting = false;
      r._frameGroundY = groundH;
      r._frameNormal.x = 0;
      r._frameNormal.y = 1;
      r._frameNormal.z = 0;
      r._hasFrameNormal = false;
      r._pendingAnimDt = 0;
      r.currentNormal.set(0, 1, 0);
      r.speechApproachTimer = 0;
      r.speechElapsed = 0;
      r.speechPending = false;
      r.speechBubbleTimer = 0;
      if (r.speechBubble) r.speechBubble.visible = false;
      r.spawned = true;
      r.trail?.clear();
      r.airTrail?.clear();
      this._syncRigTransform(r, 0.016, false);
    }
  }

  _computeRaceAxes(outDir, outRight) {
    const p = this.player;
    const pVel = p.velocity;
    const pHorizSq = pVel.x * pVel.x + pVel.z * pVel.z;

    const fwdX = -Math.sin(p.yaw);
    const fwdZ = -Math.cos(p.yaw);

    if (p.isPlaying && pHorizSq > 6.25) {
      const invLen = 1.0 / Math.sqrt(pHorizSq);
      outDir.set(pVel.x * invLen * 0.72 + fwdX * 0.28, 0, pVel.z * invLen * 0.72 + fwdZ * 0.28);
    } else {
      outDir.set(fwdX, 0, fwdZ);
    }

    if (outDir.lengthSq() < 0.0001) {
      outDir.set(0, 0, -1);
    } else {
      outDir.normalize();
    }
    outRight.set(-outDir.z, 0, outDir.x);
  }

  /**
   * Freezes or unfreezes all companions (physics, animations, and snow/air trails).
   * @param {boolean} frozen
   */
  setFrozen(frozen) {
    this.isFrozen = Boolean(frozen);
  }

  update(deltaTime, elapsedTime = 0) {
    if (!this.isInitialized || !this.player || this.player.isPaused) return;
    if (this.isFrozen) {
      for (let i = 0; i < this.racers.length; i++) {
        this._updateRacerCameraHelpers(this.racers[i]);
      }
      return;
    }
    const dt = Math.min(deltaTime || 0.016, 0.05);
    this._frameCounter++;

    this._computeRaceAxes(_scratchRaceDir, _scratchRaceRight);

    // Waiting at summit drop-in before user hits Play
    if (!this.player.isPlaying) {
      this._wasPlaying = false;
      this._simTime = 0;
      const pPos = this.player.position;
      if (
        pPos.x !== this._lastWaitX ||
        pPos.y !== this._lastWaitY ||
        pPos.z !== this._lastWaitZ ||
        this.player.yaw !== this._lastWaitYaw
      ) {
        this._lastWaitX = pPos.x;
        this._lastWaitY = pPos.y;
        this._lastWaitZ = pPos.z;
        this._lastWaitYaw = this.player.yaw;
        this.resetFormation();
      }
      for (let i = 0; i < this.racers.length; i++) {
        const r = this.racers[i];
        if (r.speechBubbleTimer > 0) {
          r.speechBubbleTimer = Math.max(0, r.speechBubbleTimer - dt);
        }
        this._updateRigAnimation(r, dt, false, i);
        this._updateNameTag(r);
      }
      return;
    }

    // Launch all racers cleanly alongside the player when Play begins
    if (!this._wasPlaying && this.player.isPlaying) {
      this._wasPlaying = true;
      for (let i = 0; i < this.racers.length; i++) {
        const r = this.racers[i];
        const launchSpeed = 5.8 + (i % 3) * 1.1;
        r.velocity.set(_scratchRaceDir.x * launchSpeed, -2.5, _scratchRaceDir.z * launchSpeed);
        r.isGrounded = false;
        r.airTime = 0.5;
      }
    }

    this._simTime += dt;
    for (let i = 0; i < this.racers.length; i++) {
      this._updateRacer(this.racers[i], i, dt, this._simTime);
    }

    // Soft racer-to-racer & racer-to-player separation so rigs never overlap
    this._resolvePackSeparation(dt);

    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      this._syncRigTransform(r, dt, true);
      this._updateRigAnimation(r, dt, true, i);
      if (r.trail) {
        r.trail.update(dt, r, this.terrainManager, {
          isOnIce: false,
          carveScore: Math.min(1.0, Math.abs(r.steerBank) / 0.35),
        });
      }
      if (r.airTrail) {
        r.airTrail.update(dt, r, this.terrainManager);
      }
    }
  }

  configureTrails(cfg) {
    this._trailConfig = cfg;
    for (let i = 0; i < this.racers.length; i++) {
      this.racers[i].trail?.configure(cfg);
    }
  }

  configureAirTrails(cfg) {
    this._airTrailConfig = cfg;
    for (let i = 0; i < this.racers.length; i++) {
      this.racers[i].airTrail?.configure(cfg);
    }
  }

  _updateRacer(r, idx, dt, elapsedTime) {
    const pPos = this.player.position;
    const pVel = this.player.velocity;
    const prof = r.profile;

    if (r.speechBubbleTimer > 0) {
      r.speechBubbleTimer = Math.max(0, r.speechBubbleTimer - dt);
    }

    const isApproaching = r.speechApproachTimer > 0;
    let toTargetX = 0;
    let toTargetZ = 0;
    let toTargetDist = 0;
    let isFacingPlayer = false;
    let facePlayerYaw = r.yaw;

    if (isApproaching) {
      r.speechApproachTimer = Math.max(0, r.speechApproachTimer - dt);
      r.speechElapsed += dt;

      const viewFwdX = -Math.sin(this.player.yaw);
      const viewFwdZ = -Math.cos(this.player.yaw);

      // Rendezvous directly in front of the player (~4.6m ahead)
      const targetX = pPos.x + viewFwdX * 4.6;
      const targetZ = pPos.z + viewFwdZ * 4.6;
      toTargetX = targetX - r.position.x;
      toTargetZ = targetZ - r.position.z;
      toTargetDist = Math.hypot(toTargetX, toTargetZ);

      const toPlayerX = pPos.x - r.position.x;
      const toPlayerZ = pPos.z - r.position.z;
      facePlayerYaw = Math.atan2(-toPlayerX, -toPlayerZ);
      isFacingPlayer = toTargetDist <= 3.8;
    }

    // 1. Check distance from player; smoothly relocate if stranded way behind or off-track
    const dxP = r.position.x - pPos.x;
    const dzP = r.position.z - pPos.z;
    const distSq = dxP * dxP + dzP * dzP;
    if (distSq > 155 * 155) {
      const respawnAlong = -36.0 - (idx % 3) * 8.0;
      const respawnLat = prof.laneOffset * 1.15;
      const rx = pPos.x + _scratchRaceDir.x * respawnAlong + _scratchRaceRight.x * respawnLat;
      const rz = pPos.z + _scratchRaceDir.z * respawnAlong + _scratchRaceRight.z * respawnLat;
      const ry = this.terrainManager.getSafeHeightAt
        ? this.terrainManager.getSafeHeightAt(rx, rz, pPos.y)
        : this.terrainManager.getHeightAt(rx, rz);

      r.position.set(rx, ry + 0.15, rz);
      const matchSpeed = Math.max(12.0, this.player.speed * 1.08);
      r.velocity.set(_scratchRaceDir.x * matchSpeed, 0, _scratchRaceDir.z * matchSpeed);
      r.yaw = Math.atan2(-_scratchRaceDir.x, -_scratchRaceDir.z);
      r.isGrounded = true;
      r.airTime = 0;
      r.activeCave = null;
    }

    // 2. Compute longitudinal & lateral race coordinates relative to player
    const along = (r.position.x - pPos.x) * _scratchRaceDir.x + (r.position.z - pPos.z) * _scratchRaceDir.z;
    const desiredLead = prof.baseLead + Math.sin(elapsedTime * prof.leadFreq + prof.phase) * prof.leadOscAmp;
    const leadError = desiredLead - along; // > 0 means racer needs to catch up / push ahead

    // 3. Determine steering target along the run (or come right in front & face player when speaking)
    let aimX;
    let aimZ;
    if (isApproaching) {
      if (!isFacingPlayer) {
        aimX = toTargetX + pVel.x * 0.32;
        aimZ = toTargetZ + pVel.z * 0.32;
      } else {
        aimX = pPos.x - r.position.x;
        aimZ = pPos.z - r.position.z;
      }
    } else {
      const urgency = THREE.MathUtils.clamp(leadError / 14.0, -1.0, 1.4);
      const weaveAmp = urgency > 0.35 ? prof.weaveAmp * 0.45 : prof.weaveAmp * (urgency < -0.35 ? 1.35 : 1.0);
      const desiredLateral = prof.laneOffset + Math.sin(elapsedTime * prof.weaveFreq + prof.phase) * weaveAmp;

      const lookAhead = THREE.MathUtils.clamp(18.0 + r.speed * 0.42, 16.0, 38.0);
      const targetAlong = Math.max(along + lookAhead, desiredLead + 14.0);

      aimX = pPos.x + _scratchRaceDir.x * targetAlong + _scratchRaceRight.x * desiredLateral - r.position.x;
      aimZ = pPos.z + _scratchRaceDir.z * targetAlong + _scratchRaceRight.z * desiredLateral - r.position.z;
    }

    // 4. Tree trunk look-ahead steering avoidance
    const fwdX = -Math.sin(r.yaw);
    const fwdZ = -Math.cos(r.yaw);
    if (this.terrainManager.getNearbyTrunkColliders) {
      const trunks = this.terrainManager.getNearbyTrunkColliders(
        r.position.x + fwdX * 7.5,
        r.position.z + fwdZ * 7.5,
        10.5,
        this._nearbyTrunks
      );
      let avoidX = 0;
      let avoidZ = 0;
      for (let tIdx = 0; tIdx < trunks.length; tIdx++) {
        const t = trunks[tIdx];
        const vx = r.position.x - t.x;
        const vz = r.position.z - t.z;
        const dSq = vx * vx + vz * vz;
        const safeR = (t.radius || 0.4) + 3.2;
        if (dSq < safeR * safeR && dSq > 0.001) {
          const d = Math.sqrt(dSq);
          const weight = (safeR - d) / safeR;
          avoidX += (vx / d) * weight * 18.0;
          avoidZ += (vz / d) * weight * 18.0;
        }
      }
      aimX += avoidX;
      aimZ += avoidZ;
    }

    // 5. Steep cliff-wall look-ahead avoidance (steer toward local downhill fall-line if blocked)
    const currGround = this._getRacerGround(r, r.position.x, r.position.z);
    const norm = this._getRacerNormal(r, r.position.x, r.position.z);
    r._frameGroundY = currGround;
    r._frameNormal.x = norm.x;
    r._frameNormal.y = norm.y;
    r._frameNormal.z = norm.z;
    r._hasFrameNormal = true;
    const aimLen = Math.hypot(aimX, aimZ);
    if (!isFacingPlayer && aimLen > 0.001) {
      const probeX = r.position.x + (aimX / aimLen) * 10.0;
      const probeZ = r.position.z + (aimZ / aimLen) * 10.0;
      const aheadGround = this.terrainManager.getHeightAt(probeX, probeZ);
      if (aheadGround - currGround > 4.5) {
        // Steep uphill wall ahead: bias toward downhill fall-line (-norm.xz)
        aimX += -norm.x * 35.0;
        aimZ += -norm.z * 35.0;
      }
    }

    const desiredYaw = isFacingPlayer ? facePlayerYaw : Math.atan2(-aimX, -aimZ);
    const yawDiff = wrapAngle(desiredYaw - r.yaw);
    const maxSteerRate = isFacingPlayer ? 7.5 : 2.8;
    const steerGain = isFacingPlayer ? 7.5 : 3.2;
    const yawStep = THREE.MathUtils.clamp(yawDiff * steerGain, -maxSteerRate, maxSteerRate) * dt;
    r.yaw = wrapAngle(r.yaw + yawStep);

    // Pop the speech bubble only after he arrives close AND faces the player
    if (isApproaching && r.speechPending) {
      const facingErr = Math.abs(wrapAngle(facePlayerYaw - r.yaw));
      if ((isFacingPlayer && toTargetDist <= 3.4 && facingErr <= 0.35) || r.speechElapsed >= 2.8) {
        r.speechPending = false;
        r.speechBubbleTimer = r.speechDuration;
      }
    }

    const newFwdX = -Math.sin(r.yaw);
    const newFwdZ = -Math.cos(r.yaw);
    const newRightX = Math.cos(r.yaw);
    const newRightZ = -Math.sin(r.yaw);

    // 6. Competitive Pacing & Boost Decision
    const playerHorizSpeed = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    const currHorizSpeed = Math.hypot(r.velocity.x, r.velocity.z);

    if (isApproaching) {
      r.isBoosting = !isFacingPlayer && toTargetDist > 6.5;
    } else if (leadError > 3.5 || (leadError > -1.0 && currHorizSpeed < playerHorizSpeed - 1.5)) {
      r.isBoosting = true;
    } else if (leadError < -4.5) {
      r.isBoosting = false;
    }

    // 7. Ski Physics (matches PlayerController slope dynamics)
    const gravity = 17.5;
    const prevX = r.position.x;
    const prevY = r.position.y;
    const prevZ = r.position.z;

    if (r.isGrounded) {
      if (r.position.y < currGround) {
        r.position.y = currGround;
      }
      r.airTime = 0;

      // Downhill gravity component along terrain normal
      _scratchDownhill.copy(_scratchGVec).addScaledVector(
        _scratchTargetNorm.set(norm.x, norm.y, norm.z),
        -_scratchGVec.dot(_scratchTargetNorm)
      );
      const tuckBonus = r.isBoosting ? 1.42 * prof.skillPush : 1.0;
      r.velocity.addScaledVector(_scratchDownhill, dt * tuckBonus);

      // Active pacing push / speed regulation
      const speedNow = Math.hypot(r.velocity.x, r.velocity.z);
      if (r.isBoosting) {
        const catchupTarget = Math.max(16.0, playerHorizSpeed + THREE.MathUtils.clamp(leadError * 0.55, 2.0, 18.0));
        if (speedNow < catchupTarget) {
          const pushAccel = THREE.MathUtils.clamp((catchupTarget - speedNow) * 1.9 + 8.0, 8.0, 28.0);
          r.velocity.x += newFwdX * pushAccel * dt;
          r.velocity.z += newFwdZ * pushAccel * dt;
        }
      } else if (speedNow < 6.0 && playerHorizSpeed > 2.0) {
        r.velocity.x += newFwdX * 10.0 * dt;
        r.velocity.z += newFwdZ * 10.0 * dt;
      }

      // Snow friction + gentle speed check when far ahead of desired lead
      const postPushSpeed = Math.hypot(r.velocity.x, r.velocity.z);
      if (isApproaching) {
        const desiredVx = pVel.x + THREE.MathUtils.clamp(toTargetX * 2.4, -26.0, 26.0);
        const desiredVz = pVel.z + THREE.MathUtils.clamp(toTargetZ * 2.4, -26.0, 26.0);
        const matchAlpha = Math.min(1.0, 5.2 * dt);
        r.velocity.x = THREE.MathUtils.lerp(r.velocity.x, desiredVx, matchAlpha);
        r.velocity.z = THREE.MathUtils.lerp(r.velocity.z, desiredVz, matchAlpha);
        if (isFacingPlayer) {
          r.steerBank = 0;
        } else {
          const nextSpeed = Math.hypot(r.velocity.x, r.velocity.z);
          const lateralDot = r.velocity.x * newRightX + r.velocity.z * newRightZ;
          const carveRatio = THREE.MathUtils.clamp(-lateralDot / Math.max(4.0, nextSpeed), -1.0, 1.0);
          r.steerBank = carveRatio * 0.34;
        }
      } else if (postPushSpeed > 0.05) {
        let friction = r.isBoosting ? 0.015 : 0.05;
        if (leadError < -8.0) {
          // Ease off slightly via carving scrub so pack stays competitive
          friction += THREE.MathUtils.clamp((-leadError - 8.0) * 0.016, 0.0, 0.42);
        }
        const nextSpeed = Math.max(0, postPushSpeed * (1.0 - friction * dt));

        // Carving steering alignment
        const curDirX = r.velocity.x / postPushSpeed;
        const curDirZ = r.velocity.z / postPushSpeed;
        const steerAlpha = Math.min(1.0, 7.5 * dt);
        let dirX = curDirX + (newFwdX - curDirX) * steerAlpha;
        let dirZ = curDirZ + (newFwdZ - curDirZ) * steerAlpha;
        const dLen = Math.hypot(dirX, dirZ) || 1.0;
        dirX /= dLen;
        dirZ /= dLen;

        r.velocity.x = dirX * nextSpeed;
        r.velocity.z = dirZ * nextSpeed;

        const lateralDot = r.velocity.x * newRightX + r.velocity.z * newRightZ;
        const carveRatio = THREE.MathUtils.clamp(-lateralDot / Math.max(4.0, nextSpeed), -1.0, 1.0);
        r.steerBank = carveRatio * 0.38;
      } else {
        r.steerBank = 0;
      }

      // Ground contact & natural crest takeoff
      const nextX = r.position.x + r.velocity.x * dt;
      const nextZ = r.position.z + r.velocity.z * dt;
      const nextGround = this._getRacerGround(r, nextX, nextZ);

      const heightStep = nextGround - r.position.y;
      const slopeDelta = nextGround - currGround;
      const groundSpeed = Math.hypot(r.velocity.x, r.velocity.z);
      const rawSlopeVy = dt > 0.0001 ? slopeDelta / dt : 0;
      const maxSlopeVy = Math.min(14.0, Math.max(6.0, groundSpeed * 0.72));
      const requiredSlopeVy = Math.min(maxSlopeVy, rawSlopeVy);

      const isWallSpike = !r.activeCave && heightStep > Math.max(2.2, groundSpeed * dt * 1.4 + 0.9);
      const ballisticVy = r.velocity.y - gravity * dt;
      const isCrestTakeoff = !isWallSpike && requiredSlopeVy < ballisticVy - 2.6 && groundSpeed > 15.0;

      if (isWallSpike) {
        r.position.x = prevX;
        r.position.z = prevZ;
        r.velocity.x *= 0.45;
        r.velocity.z *= 0.45;
        r.velocity.y = Math.min(0, r.velocity.y);
      } else if (isCrestTakeoff) {
        r.isGrounded = false;
        r.airTime = 0.05;
        r.position.x = nextX;
        r.position.z = nextZ;
        r.position.y += r.velocity.y * dt;
      } else {
        r.position.x = nextX;
        r.position.z = nextZ;
        r.position.y = nextGround;
        r.velocity.y = requiredSlopeVy;
        r._frameGroundY = nextGround;
      }
    } else {
      // Ballistic airtime
      r.airTime += dt;
      const gravMult = r.velocity.y <= 0 ? 1.4 : 1.15;
      r.velocity.y -= gravity * gravMult * dt;
      const airDrag = r.isBoosting ? 0.01 : 0.025;
      r.velocity.x -= r.velocity.x * airDrag * dt;
      r.velocity.z -= r.velocity.z * airDrag * dt;
      if (isApproaching) {
        const desiredVx = pVel.x + THREE.MathUtils.clamp(toTargetX * 1.8, -22.0, 22.0);
        const desiredVz = pVel.z + THREE.MathUtils.clamp(toTargetZ * 1.8, -22.0, 22.0);
        const airAlpha = Math.min(1.0, 2.2 * dt);
        r.velocity.x = THREE.MathUtils.lerp(r.velocity.x, desiredVx, airAlpha);
        r.velocity.z = THREE.MathUtils.lerp(r.velocity.z, desiredVz, airAlpha);
      } else if (r.isBoosting) {
        r.velocity.x += newFwdX * 7.5 * dt;
        r.velocity.z += newFwdZ * 7.5 * dt;
      }
      r.position.addScaledVector(r.velocity, dt);

      const midX = (prevX + r.position.x) * 0.5;
      const midY = (prevY + r.position.y) * 0.5;
      const midZ = (prevZ + r.position.z) * 0.5;
      const midGround = this._getRacerGround(r, midX, midZ);
      let landed = false;
      let landY = this._getRacerGround(r, r.position.x, r.position.z);
      r._frameGroundY = landY;

      if (Math.hypot(r.position.x - prevX, r.position.z - prevZ) > 1.0 && midY <= midGround) {
        r.position.x = midX;
        r.position.z = midZ;
        landY = midGround;
        r._frameGroundY = midGround;
        landed = true;
      }

      if (landed || r.position.y <= landY) {
        r.position.y = landY;
        r.isGrounded = true;
        r.airTime = 0;
        const landNorm = this._getRacerNormal(r, r.position.x, r.position.z);
        r._frameNormal.x = landNorm.x;
        r._frameNormal.y = landNorm.y;
        r._frameNormal.z = landNorm.z;
        r._hasFrameNormal = true;
        const normSpeed = r.velocity.x * landNorm.x + r.velocity.y * landNorm.y + r.velocity.z * landNorm.z;
        if (normSpeed < 0) {
          r.velocity.x -= landNorm.x * normSpeed;
          r.velocity.y -= landNorm.y * normSpeed;
          r.velocity.z -= landNorm.z * normSpeed;
        }
      }
    }

    // Physical tree trunk collision fallback
    if (this.terrainManager.getNearbyTrunkColliders) {
      const trunks = this.terrainManager.getNearbyTrunkColliders(r.position.x, r.position.z, 6.0, this._nearbyTrunks);
      for (let i = 0; i < trunks.length; i++) {
        const t = trunks[i];
        if (r.position.y > t.y + t.height + 0.5) continue;
        const minR = (t.radius || 0.35) + 0.55;
        const dx = r.position.x - t.x;
        const dz = r.position.z - t.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < minR * minR && dSq > 0.00001) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const nz = dz / d;
          r.position.x = t.x + nx * minR;
          r.position.z = t.z + nz * minR;
          const vn = r.velocity.x * nx + r.velocity.z * nz;
          if (vn < 0) {
            r.velocity.x -= nx * vn * 1.15;
            r.velocity.z -= nz * vn * 1.15;
          }
        }
      }
    }

    // Terminal velocity clamp
    const hSpeed = Math.hypot(r.velocity.x, r.velocity.z);
    if (hSpeed > 74.0) {
      const s = 74.0 / hSpeed;
      r.velocity.x *= s;
      r.velocity.z *= s;
    }
    r.speed = r.velocity.length();
  }

  _resolvePackSeparation(dt) {
    const pPos = this.player.position;
    const minPlayerDist = 3.4;
    const minRacerDist = 3.2;

    // Keep racers from clipping into player camera
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      if (Math.abs(r.position.y - pPos.y) > 3.0) continue;
      const dx = r.position.x - pPos.x;
      const dz = r.position.z - pPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < minPlayerDist * minPlayerDist && dSq > 0.0001) {
        const d = Math.sqrt(dSq);
        const push = (minPlayerDist - d) * Math.min(1.0, 12.0 * dt);
        r.position.x += (dx / d) * push;
        r.position.z += (dz / d) * push;
      }
    }

    // Keep racers cleanly separated from each other
    for (let i = 0; i < this.racers.length; i++) {
      for (let j = i + 1; j < this.racers.length; j++) {
        const a = this.racers[i];
        const b = this.racers[j];
        if (Math.abs(a.position.y - b.position.y) > 3.0) continue;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < minRacerDist * minRacerDist && dSq > 0.0001) {
          const d = Math.sqrt(dSq);
          const halfPush = (minRacerDist - d) * 0.5 * Math.min(1.0, 10.0 * dt);
          const nx = dx / d;
          const nz = dz / d;
          a.position.x -= nx * halfPush;
          a.position.z -= nz * halfPush;
          b.position.x += nx * halfPush;
          b.position.z += nz * halfPush;
        }
      }
    }
  }

  _getRacerGround(r, x, z) {
    return this.terrainManager.getSafeHeightAt
      ? this.terrainManager.getSafeHeightAt(x, z, r.position.y)
      : this.terrainManager.getHeightAt(x, z);
  }

  _getRacerNormal(r, x, z) {
    return this.terrainManager.getNormalAt(x, z, this._scratchNorm, r.position.y);
  }

  _syncRigTransform(r, dt, smoothNormal = true) {
    const { rig } = r;
    rig.group.position.copy(r.position);

    if (r.isGrounded) {
      const n = r._hasFrameNormal ? r._frameNormal : this._getRacerNormal(r, r.position.x, r.position.z);
      _scratchTargetNorm.set(n.x, n.y, n.z);
      if (_scratchTargetNorm.lengthSq() > 0.0001) _scratchTargetNorm.normalize();
      else _scratchTargetNorm.set(0, 1, 0);
    } else {
      _scratchTargetNorm.set(0, 1, 0);
    }

    if (!smoothNormal) {
      r.currentNormal.copy(_scratchTargetNorm);
    } else {
      const rate = r.isGrounded ? 16.0 : 8.0;
      r.currentNormal.lerp(_scratchTargetNorm, Math.min(1.0, rate * dt)).normalize();
    }

    _scratchForward.set(-Math.sin(r.yaw), 0, -Math.cos(r.yaw));
    const dotNorm = _scratchForward.dot(r.currentNormal);
    _scratchForward.addScaledVector(r.currentNormal, -dotNorm);
    if (_scratchForward.lengthSq() > 0.0001) _scratchForward.normalize();
    else _scratchForward.set(0, 0, -1);

    _scratchUp.copy(r.currentNormal);
    _scratchRight.crossVectors(_scratchUp, _scratchForward).normalize();

    if (Math.abs(r.steerBank) > 0.001) {
      _scratchUp.applyAxisAngle(_scratchForward, r.steerBank);
      _scratchRight.applyAxisAngle(_scratchForward, r.steerBank);
    }

    _scratchBasis.makeBasis(_scratchRight, _scratchUp, _scratchForward);
    rig.group.quaternion.setFromRotationMatrix(_scratchBasis);
    rig.group.updateMatrixWorld(true);

    this._updateRacerCameraHelpers(r);
  }

  /**
   * Updates camera-relative visual helpers (name tag scaling and directional shadow frustum gating)
   * without advancing physics, skeletal animation, or trails.
   * @param {Object} r
   */
  _updateRacerCameraHelpers(r) {
    this._updateNameTag(r);

    // Dynamically gate shadow casting to directional shadow frustum range (~44m)
    const pPos = this.player.position;
    const dx = r.position.x - pPos.x;
    const dz = r.position.z - pPos.z;
    const wantShadow = (dx * dx + dz * dz) <= 44 * 44;
    if (r.castsShadow !== wantShadow && r.shadowMeshes) {
      r.castsShadow = wantShadow;
      for (let i = 0; i < r.shadowMeshes.length; i++) {
        r.shadowMeshes[i].castShadow = wantShadow;
      }
    }
  }

  _updateNameTag(r) {
    const tag = r.nameTag;
    const cam = this.player?.camera;
    if (!tag || !cam) return;

    const dx = r.position.x - cam.position.x;
    const dy = (r.position.y + 3.8) - cam.position.y;
    const dz = r.position.z - cam.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

    const worldH = THREE.MathUtils.clamp(0.32 + dist * 0.058, 0.52, 4.8);
    const worldW = worldH * (NAME_TAG_WIDTH / NAME_TAG_HEIGHT);
    const invRigScale = 1.0 / (r.worldScale || RACER_WORLD_SCALE);

    tag.scale.set(worldW * invRigScale, worldH * invRigScale, 1);
    tag.position.set(0, (3.75 + worldH * 0.45) * invRigScale, 0);

    const alpha = dist <= 105 ? 1.0 : Math.max(0, 1.0 - (dist - 105) / 40);
    tag.material.opacity = alpha;
    tag.visible = alpha > 0.02;

    const bubble = r.speechBubble;
    if (bubble) {
      if (!r.speechBubbleTimer || r.speechBubbleTimer <= 0) {
        bubble.visible = false;
      } else {
        const dur = r.speechDuration || 5.0;
        const shownFor = Math.max(0, dur - r.speechBubbleTimer);
        const popT = Math.min(1.0, shownFor / 0.22);
        const popScale = popT < 1.0 ? (0.55 + Math.sin(popT * Math.PI * 0.72) * 0.52) : 1.0;
        const fadeIn = Math.min(1.0, shownFor / 0.14);
        const fadeOut = Math.min(1.0, r.speechBubbleTimer / 0.45);
        const bubbleAlpha = alpha * fadeIn * fadeOut;

        const bubbleWorldH = THREE.MathUtils.clamp(worldH * 1.95, 1.05, 8.2) * popScale;
        const bubbleWorldW = bubbleWorldH * (SPEECH_BUBBLE_WIDTH / SPEECH_BUBBLE_HEIGHT);

        bubble.scale.set(bubbleWorldW * invRigScale, bubbleWorldH * invRigScale, 1);
        bubble.position.set(0, tag.position.y + (worldH * 0.55 + bubbleWorldH * 0.52) * invRigScale, 0);
        bubble.material.opacity = bubbleAlpha;
        bubble.visible = bubbleAlpha > 0.02;
      }
    }
  }

  _updateRigAnimation(r, dt, isPlaying, racerIdx = 0) {
    const { rig } = r;
    if (!rig.mixer) return;

    const groundH = Number.isFinite(r._frameGroundY) ? r._frameGroundY : this._getRacerGround(r, r.position.x, r.position.z);
    const alt = Math.max(0, r.position.y - groundH);

    let targetState = 'cruise';
    if (!r.isGrounded && (alt >= 1.1 || (rig.currentState === 'fall' && !r.isGrounded))) {
      targetState = 'fall';
    } else if (r.isBoosting) {
      targetState = 'boost';
    }

    if (targetState !== rig.currentState) {
      const nextAct = CharacterModel.pickActionForState(rig.actions, rig.fallActionKeys, targetState);
      if (nextAct) {
        const prevAct = rig.currentAction;
        if (prevAct && prevAct !== nextAct) prevAct.fadeOut(0.25);
        nextAct.reset().setEffectiveTimeScale(1.0).setEffectiveWeight(1.0).fadeIn(0.25).play();
        rig.currentAction = nextAct;
      }
      rig.currentState = targetState;
    }

    if (rig.currentAction) {
      if (!isPlaying) {
        rig.currentAction.timeScale = 0.25;
      } else if (rig.currentState === 'boost') {
        rig.currentAction.timeScale = THREE.MathUtils.lerp(1.2, 1.8, Math.min(1.0, r.speed / 30.0));
      } else if (rig.currentState === 'fall') {
        const fallRatio = Math.min(1.0, Math.max(0, -r.velocity.y) / 30.0);
        rig.currentAction.timeScale = THREE.MathUtils.lerp(0.8, 2.0, fallRatio);
      } else {
        rig.currentAction.timeScale = THREE.MathUtils.lerp(0.7, 1.4, Math.min(1.0, r.speed / 40.0));
      }
    }

    // Throttle skeletal mixer updates for distant or behind-camera racers
    r._pendingAnimDt = (r._pendingAnimDt || 0) + dt;
    if (isPlaying) {
      const pPos = this.player.position;
      const dx = r.position.x - pPos.x;
      const dz = r.position.z - pPos.z;
      const distSq = dx * dx + dz * dz;
      const fwdDot = dx * (-Math.sin(this.player.yaw)) + dz * (-Math.cos(this.player.yaw));
      const isFarOrBehind = distSq > 85 * 85 || (distSq > 22 * 22 && fwdDot < -6.0);
      if (isFarOrBehind && ((this._frameCounter + racerIdx) % 3 !== 0)) {
        return;
      }
    }

    rig.mixer.update(r._pendingAnimDt);
    r._pendingAnimDt = 0;
    if (rig.mountState) {
      rig.character?.updateMatrixWorld(true);
      CharacterModel.updateRigBoardMount(rig.mountState, rig.currentState);
    }
  }

  /**
   * Returns lightweight telemetry for all active AI racers.
   */
  getTelemetry() {
    this._computeRaceAxes(_scratchRaceDir, _scratchRaceRight);
    const pPos = this.player.position;
    return this.racers.map((r) => ({
      name: r.name,
      position: r.position.toArray(),
      speed: Number(r.speed.toFixed(1)),
      state: r.rig.currentState,
      isGrounded: r.isGrounded,
      isBoosting: r.isBoosting,
      leadMeters: Number(((r.position.x - pPos.x) * _scratchRaceDir.x + (r.position.z - pPos.z) * _scratchRaceDir.z).toFixed(1)),
    }));
  }

  dispose() {
    if (this._boundKeyDown) {
      window.removeEventListener('keydown', this._boundKeyDown);
      this._boundKeyDown = null;
    }
    for (let i = 0; i < this.racers.length; i++) {
      const r = this.racers[i];
      r.trail?.dispose(this.scene);
      r.airTrail?.dispose(this.scene);
      if (r.nameTag) {
        r.nameTag.material?.map?.dispose();
        r.nameTag.material?.dispose();
      }
      if (r.speechBubble) {
        r.speechBubble.material?.map?.dispose();
        r.speechBubble.material?.dispose();
      }
      if (r.rig?.group) {
        this.scene.remove(r.rig.group);
      }
    }
    this.racers = [];
  }
}
