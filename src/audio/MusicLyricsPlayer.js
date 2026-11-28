import * as THREE from 'three';
import { parseLrc, findActiveLyric } from './LrcParser.js';

const SIDE_MODES = ['left', 'center', 'right'];
const CANVAS_WIDTH = 1024;
const CANVAS_HEIGHT = 320;
const WORLD_WIDTH = 11.2;
const WORLD_HEIGHT = WORLD_WIDTH * (CANVAS_HEIGHT / CANVAS_WIDTH);
const DEPTH_LAYER_COUNT = 3;

const _scratchFwd = new THREE.Vector3();
const _scratchRight = new THREE.Vector3();
const _scratchLookAt = new THREE.Vector3();
const _scratchTargetPos = new THREE.Vector3();

/**
 * MusicLyricsPlayer
 * Plays a selected local audio file once the player lands in-game and renders
 * synchronized .lrc lyrics as extruded 3D text in the Three.js world scene
 * (no DOM/UI overlay).
 */
export class MusicLyricsPlayer {
  /**
   * @param {Object} [options={}]
   * @param {THREE.Scene} [options.scene]
   * @param {THREE.Camera} [options.camera]
   * @param {import('../terrain/TerrainManager.js').TerrainManager} [options.terrainManager]
   * @param {import('../player/PlayerController.js').PlayerController} [options.player]
   */
  constructor(options = {}) {
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.loop = false;
    this.audio.volume = 0.78;

    this._objectUrl = null;
    this.songName = '';
    this.lyrics = [];
    this.pendingStart = false;
    this.hasStarted = false;

    this._lastRenderedIdx = -2;
    this._lastRenderedText = '';
    this._lastSide = null;

    this.scene = options.scene || null;
    this.camera = options.camera || null;
    this.terrainManager = options.terrainManager || null;
    this.player = options.player || null;

    // 3D lyric world state
    this._worldPos = new THREE.Vector3();
    this._driftDir = new THREE.Vector3(0, 0, -1);
    this._hoverHeight = 3.0;
    this._enterProgress = 1.0;
    this._enterTiltSign = 1;
    this._activeSide = 'center';
    this._phase = 0;

    this._init3DText();
  }

  /**
   * Attaches or updates Three.js scene dependencies after construction.
   */
  attachScene({ scene, camera, terrainManager, player } = {}) {
    if (scene && scene !== this.scene) {
      if (this.scene && this.group) {
        this.scene.remove(this.group);
      }
      this.scene = scene;
      if (this.group) {
        this.scene.add(this.group);
      }
    }
    if (camera) this.camera = camera;
    if (terrainManager) this.terrainManager = terrainManager;
    if (player) this.player = player;
  }

  _init3DText() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = 4;

    this.geometry = new THREE.PlaneGeometry(WORLD_WIDTH, WORLD_HEIGHT);

    this.group = new THREE.Group();
    this.group.name = 'Lyrics3DText';
    this.group.layers.set(0);
    this.group.visible = false;

    // Extruded 3D depth backing layers behind the main text plane
    this.depthLayers = [];
    const baseDepthOpacities = [0.56, 0.36, 0.18];
    for (let i = 0; i < DEPTH_LAYER_COUNT; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.texture,
        color: 0x091322,
        transparent: true,
        opacity: baseDepthOpacities[i],
        depthTest: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(this.geometry, mat);
      mesh.layers.set(0);
      mesh.renderOrder = 83 - i;
      mesh.frustumCulled = false;
      const step = i + 1;
      mesh.position.set(step * 0.032, -step * 0.032, -step * 0.07);
      this.group.add(mesh);
      this.depthLayers.push({ mesh, mat, baseOpacity: baseDepthOpacities[i] });
    }

    // Crisp bright foreground 3D text plane
    this.frontMaterial = new THREE.MeshBasicMaterial({
      map: this.texture,
      color: 0xffffff,
      transparent: true,
      opacity: 1.0,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    this.frontMesh = new THREE.Mesh(this.geometry, this.frontMaterial);
    this.frontMesh.layers.set(0);
    this.frontMesh.renderOrder = 84;
    this.frontMesh.frustumCulled = false;
    this.group.add(this.frontMesh);

    if (this.scene) {
      this.scene.add(this.group);
    }
  }

  /**
   * Draws wrapped lyric text onto the shared 2D canvas and flags texture upload once per line change.
   * @private
   */
  _renderTextToCanvas(text, align = 'center') {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    const cleanText = String(text || '').trim();
    if (!cleanText) {
      this.texture.needsUpdate = true;
      return;
    }

    const maxTextWidth = CANVAS_WIDTH - 96;
    let fontSize = 66;
    let lines = [];

    const wrapLines = (size) => {
      ctx.font = `800 ${size}px "Dosis", -apple-system, BlinkMacSystemFont, sans-serif`;
      const words = cleanText.split(/\s+/);
      const out = [];
      let current = '';

      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxTextWidth || !current) {
          current = candidate;
        } else {
          out.push(current);
          current = word;
        }
      }
      if (current) out.push(current);
      return out;
    };

    lines = wrapLines(fontSize);
    if (lines.length > 2) {
      fontSize = 54;
      lines = wrapLines(fontSize);
    }
    if (lines.length > 3) {
      fontSize = 44;
      lines = wrapLines(fontSize);
    }

    ctx.font = `800 ${fontSize}px "Dosis", -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = align;

    const xPos = align === 'left'
      ? 48
      : (align === 'right' ? CANVAS_WIDTH - 48 : CANVAS_WIDTH * 0.5);

    const lineHeight = fontSize * 1.18;
    const totalHeight = (lines.length - 1) * lineHeight;
    const startY = CANVAS_HEIGHT * 0.5 - totalHeight * 0.5;

    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    for (let i = 0; i < lines.length; i++) {
      const y = startY + i * lineHeight;

      // Crisp dark outline + soft drop shadow for legibility against bright snow and sky
      ctx.save();
      ctx.shadowColor = 'rgba(4, 10, 22, 0.88)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 5;
      ctx.lineWidth = Math.max(7, Math.round(fontSize * 0.16));
      ctx.strokeStyle = 'rgba(8, 15, 28, 0.82)';
      ctx.strokeText(lines[i], xPos, y);
      ctx.restore();

      ctx.fillStyle = '#ffffff';
      ctx.fillText(lines[i], xPos, y);
    }

    this.texture.needsUpdate = true;
  }

  /**
   * Loads a project-defined track ({ audioUrl, lrcUrl?, lrc?, title? }) without starting playback yet.
   * @param {{ id?: string, title?: string, audioUrl: string, lrcUrl?: string, lrc?: string }} track
   * @returns {Promise<void>}
   */
  async loadTrack(track) {
    if (!track || !track.audioUrl) return;
    if (this._objectUrl) {
      URL.revokeObjectURL(this._objectUrl);
      this._objectUrl = null;
    }

    this.songName = track.title || track.id || track.audioUrl;
    this.audio.src = track.audioUrl;
    this.audio.currentTime = 0;
    this.pendingStart = false;
    this.hasStarted = false;
    this.lyrics = [];
    this._lastRenderedIdx = -2;
    this._lastRenderedText = '';

    if (typeof track.lrc === 'string' && track.lrc.trim()) {
      this.loadLrcText(track.lrc);
    } else if (track.lrcUrl) {
      try {
        const res = await fetch(track.lrcUrl);
        if (res.ok) {
          const text = await res.text();
          this.loadLrcText(text);
        }
      } catch (err) {
        console.warn('Failed to load .lrc file:', track.lrcUrl, err);
      }
    }
  }

  /**
   * Loads a local audio File object (e.g. .wav) without starting playback yet.
   * @param {File} file
   */
  loadAudioFile(file) {
    if (!file) return;
    if (this._objectUrl) {
      URL.revokeObjectURL(this._objectUrl);
      this._objectUrl = null;
    }

    this._objectUrl = URL.createObjectURL(file);
    this.songName = file.name || 'Selected Audio';
    this.audio.src = this._objectUrl;
    this.audio.currentTime = 0;
    this.pendingStart = false;
    this.hasStarted = false;
  }

  /**
   * Parses raw .lrc text content.
   * @param {string} rawText
   * @returns {number} Number of parsed timed entries
   */
  loadLrcText(rawText) {
    const parsed = parseLrc(typeof rawText === 'string' ? rawText : '');
    this.lyrics = parsed.lines;
    this._lastRenderedIdx = -2;
    this._lastRenderedText = '';
    return this.lyrics.length;
  }

  hasAudio() {
    return Boolean(this.songName && this.audio.src);
  }

  hasLyrics() {
    return this.lyrics.length > 0;
  }

  /**
   * Unlocks the HTMLAudioElement during the user's click gesture and arms playback
   * to begin when the player touches down on the snow.
   */
  armForLanding() {
    if (!this.hasAudio()) return;
    this.pendingStart = true;
    this.hasStarted = false;
    try {
      this.audio.pause();
      this.audio.currentTime = 0;
      this.audio.muted = true;
      const p = this.audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!this.hasStarted) {
            this.audio.pause();
            this.audio.currentTime = 0;
          }
        }).catch(() => {});
      }
    } catch {
      this.audio.muted = false;
    }
  }

  /**
   * Starts armed audio playback at the exact moment of ground landing.
   */
  startOnLanding() {
    if (!this.pendingStart || this.hasStarted || !this.hasAudio()) return;
    this.pendingStart = false;
    this.hasStarted = true;
    this.audio.muted = false;
    try {
      this.audio.currentTime = 0;
    } catch {}
    const p = this.audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  }

  clearAll() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    if (this._objectUrl) {
      URL.revokeObjectURL(this._objectUrl);
      this._objectUrl = null;
    }
    this.songName = '';
    this.lyrics = [];
    this.pendingStart = false;
    this.hasStarted = false;
    this._lastRenderedIdx = -2;
    this._lastRenderedText = '';
    if (this.group) this.group.visible = false;
  }

  _getSurfaceHeight(x, z) {
    if (this.terrainManager?.getSafeHeightAt) {
      return this.terrainManager.getSafeHeightAt(x, z);
    }
    if (this.terrainManager?.getHeightAt) {
      return this.terrainManager.getHeightAt(x, z);
    }
    return 0;
  }

  _spawnLyricInWorld(text) {
    if (!this.camera) return;

    const candidates = SIDE_MODES.filter((s) => s !== this._lastSide);
    const side = candidates[Math.floor(Math.random() * candidates.length)] || 'center';
    this._lastSide = side;
    this._activeSide = side;

    this._renderTextToCanvas(text, side);

    this.camera.getWorldDirection(_scratchFwd);
    _scratchFwd.y = 0;
    if (_scratchFwd.lengthSq() < 1e-4) {
      _scratchFwd.set(0, 0, -1);
    } else {
      _scratchFwd.normalize();
    }
    _scratchRight.set(-_scratchFwd.z, 0, _scratchFwd.x).normalize();

    this._driftDir.copy(_scratchFwd);

    const speed = this.player?.speed || 0;
    const spawnDist = Math.min(40, Math.max(22, 22 + speed * 0.34));
    const aspectScale = Math.min(1.0, Math.max(0.42, (this.camera.aspect || 1.0) * 0.92));

    let lateralOffset = 0;
    let hoverOffset = 3.2;

    if (side === 'left') {
      lateralOffset = -(4.4 + Math.random() * 2.4) * aspectScale;
      hoverOffset = 2.0 + Math.random() * 1.6;
      this._enterTiltSign = 1;
    } else if (side === 'right') {
      lateralOffset = (4.4 + Math.random() * 2.4) * aspectScale;
      hoverOffset = 2.0 + Math.random() * 1.6;
      this._enterTiltSign = -1;
    } else {
      lateralOffset = (Math.random() - 0.5) * 2.2 * aspectScale;
      hoverOffset = 4.6 + Math.random() * 1.8;
      this._enterTiltSign = Math.random() < 0.5 ? 1 : -1;
    }

    const wx = this.camera.position.x + _scratchFwd.x * spawnDist + _scratchRight.x * lateralOffset;
    const wz = this.camera.position.z + _scratchFwd.z * spawnDist + _scratchRight.z * lateralOffset;

    const terrainY = this._getSurfaceHeight(wx, wz);
    const baseY = Math.max(terrainY, this.camera.position.y - 1.5);

    this._hoverHeight = hoverOffset;
    this._worldPos.set(wx, baseY + hoverOffset, wz);
    this._enterProgress = 0.0;
    this._phase = Math.random() * Math.PI * 2;
  }

  _update3DTransform(dt, elapsedTime) {
    if (!this.camera || !this.group) return;

    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    const speed = this.player?.speed || 0;

    // Gentle downhill world drift so high-speed runs glide alongside the 3D text with natural parallax
    if (speed > 2.0) {
      const driftSpeed = speed * 0.68;
      this._worldPos.addScaledVector(this._driftDir, driftSpeed * safeDt);
    }

    // Keep text cleanly ahead of the camera and prevent flying through it or losing it too far downslope
    this.camera.getWorldDirection(_scratchFwd);
    _scratchFwd.y = 0;
    if (_scratchFwd.lengthSq() > 1e-4) {
      _scratchFwd.normalize();
      const dx = this._worldPos.x - this.camera.position.x;
      const dz = this._worldPos.z - this.camera.position.z;
      const forwardDist = dx * _scratchFwd.x + dz * _scratchFwd.z;
      if (forwardDist < 14.0) {
        this._worldPos.addScaledVector(_scratchFwd, 14.0 - forwardDist);
      } else if (forwardDist > 44.0) {
        this._worldPos.addScaledVector(_scratchFwd, 44.0 - forwardDist);
      }
    }

    // Smoothly hug terrain contour ahead so lyrics never clip into ridges or slopes
    const terrainY = this._getSurfaceHeight(this._worldPos.x, this._worldPos.z);
    const minClearY = Math.max(terrainY + 1.8, this.camera.position.y - 1.5 + this._hoverHeight * 0.7);
    const targetY = Math.max(minClearY, terrainY + this._hoverHeight);
    this._worldPos.y = THREE.MathUtils.damp(this._worldPos.y, targetY, 6.0, safeDt);

    // Subtle organic hover bob in 3D space
    const bob = Math.sin((elapsedTime || 0) * 2.4 + this._phase) * 0.14;

    // Entrance fade + 3D scale/yaw settle
    this._enterProgress = Math.min(1.0, this._enterProgress + safeDt / 0.26);
    const ease = 1.0 - Math.pow(1.0 - this._enterProgress, 3);

    const dist = this.camera.position.distanceTo(this._worldPos);
    const distScale = THREE.MathUtils.clamp(dist / 25.0, 0.72, 1.55) * (0.82 + 0.18 * ease);

    this.group.position.set(this._worldPos.x, this._worldPos.y + bob, this._worldPos.z);
    this.group.scale.setScalar(distScale);

    // Face camera upright to the world horizon (maintains 3D parallax when rider carves/rolls)
    _scratchLookAt.set(this.camera.position.x, this.group.position.y + (this.camera.position.y - this.group.position.y) * 0.35, this.camera.position.z);
    this.group.lookAt(_scratchLookAt);
    this.group.rotateY((1.0 - ease) * 0.22 * this._enterTiltSign);

    const alpha = ease;
    this.frontMaterial.opacity = alpha;
    for (let i = 0; i < this.depthLayers.length; i++) {
      const layer = this.depthLayers[i];
      layer.mat.opacity = layer.baseOpacity * alpha;
    }
  }

  /**
   * Synchronizes 3D world-space lyrics with current playback time after landing.
   * @param {number} [dt=0.016]
   * @param {number} [elapsedTime=0]
   */
  update(dt = 0.016, elapsedTime = 0) {
    if (!this.hasStarted || !this.hasAudio() || !this.hasLyrics() || this.audio.ended) {
      if (this.group && this.group.visible) {
        this.group.visible = false;
      }
      return;
    }

    const cur = this.audio.currentTime || 0;
    const { index, current } = findActiveLyric(this.lyrics, cur);
    const activeText = current?.text || '';

    if (!activeText) {
      if (this.group && this.group.visible) {
        this.group.visible = false;
      }
      this._lastRenderedIdx = index;
      this._lastRenderedText = '';
      return;
    }

    if (index !== this._lastRenderedIdx || activeText !== this._lastRenderedText) {
      this._lastRenderedIdx = index;
      this._lastRenderedText = activeText;
      this._spawnLyricInWorld(activeText);
    }

    if (this.group) {
      this.group.visible = true;
      this._update3DTransform(dt, elapsedTime);
    }
  }

  dispose() {
    this.clearAll();
    if (this.scene && this.group) {
      this.scene.remove(this.group);
    }
    this.geometry?.dispose();
    this.texture?.dispose();
    this.frontMaterial?.dispose();
    for (const layer of this.depthLayers) {
      layer.mat?.dispose();
    }
    this.depthLayers = [];
  }
}
