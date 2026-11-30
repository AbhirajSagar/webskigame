import { parseLrc, findActiveLyric } from './LrcParser.js';

const SIDE_MODES = ['left', 'center', 'right'];
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

/**
 * MusicLyricsPlayer
 * Downloads and caches a selected track completely in memory before gameplay begins,
 * plays it once the player lands in-game, and renders backdrop-free synchronized .lrc
 * lyrics randomly across left, center, and right safe regions over the canvas.
 */
export class MusicLyricsPlayer {
  constructor() {
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.loop = false;
    this.audio.volume = 0.78;

    this._objectUrl = null;
    this._trackCache = new Map();
    this._lrcCache = new Map();
    this._gestureRetryHandler = null;
    this.songName = '';
    this.lyrics = [];
    this.pendingStart = false;
    this.hasStarted = false;

    this._lastRenderedIdx = -2;
    this._lastRenderedText = '';
    this._lastSide = null;

    this._createDOM();
  }

  _createDOM() {
    this.lyricsEl = document.createElement('div');
    this.lyricsEl.id = 'lyrics-overlay';
    this.lyricsEl.className = 'lyrics-floating-text';
    this.lyricsEl.style.display = 'none';
    document.body.appendChild(this.lyricsEl);
  }

  /**
   * Returns true if the given track's full audio is already cached in memory.
   * @param {{ audioUrl?: string } | null | undefined} track
   * @returns {boolean}
   */
  isTrackCached(track) {
    return Boolean(track?.audioUrl && this._trackCache.has(track.audioUrl));
  }

  /**
   * Unlocks the HTMLAudioElement synchronously inside a user click gesture so
   * playback can start cleanly after an async download finishes.
   */
  unlockForGesture() {
    if (this.hasStarted) return;
    try {
      this.audio.pause();
      this.audio.muted = true;
      if (!this.audio.src) {
        this.audio.src = SILENT_WAV_DATA_URI;
      }
      const p = this.audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!this.hasStarted) {
            this.audio.pause();
            if (this.audio.src !== SILENT_WAV_DATA_URI) {
              this.audio.currentTime = 0;
            }
          }
        }).catch(() => {});
      }
    } catch {
      // Ignore if browser blocks silent unlock
    }
  }

  async _fetchAndCacheAudio(audioUrl, { onProgress, signal } = {}) {
    const existing = this._trackCache.get(audioUrl);
    if (existing) {
      onProgress?.({
        phase: 'cached',
        ratio: 1,
        loadedBytes: existing.sizeBytes,
        totalBytes: existing.sizeBytes,
      });
      return existing;
    }

    const res = await fetch(audioUrl, { signal });
    if (!res.ok) {
      throw new Error(`Failed to fetch audio (${res.status})`);
    }

    const contentType = res.headers.get('content-type') || 'audio/wav';
    const contentLengthHeader = res.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;

    let blob;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let loadedBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          loadedBytes += value.byteLength;
          onProgress?.({
            phase: 'downloading',
            ratio: totalBytes > 0 ? Math.min(1, loadedBytes / totalBytes) : null,
            loadedBytes,
            totalBytes,
          });
        }
      }
      blob = new Blob(chunks, { type: contentType });
    } else {
      blob = await res.blob();
      onProgress?.({
        phase: 'downloading',
        ratio: 1,
        loadedBytes: blob.size,
        totalBytes: blob.size,
      });
    }

    const blobUrl = URL.createObjectURL(blob);
    const entry = { blobUrl, sizeBytes: blob.size };
    this._trackCache.set(audioUrl, entry);
    return entry;
  }

  async _fetchLrcText(lrcUrl, { signal } = {}) {
    if (this._lrcCache.has(lrcUrl)) {
      return this._lrcCache.get(lrcUrl);
    }
    const res = await fetch(lrcUrl, { signal });
    if (!res.ok) return '';
    const text = await res.text();
    this._lrcCache.set(lrcUrl, text);
    return text;
  }

  _waitForAudioReady(signal) {
    if (this.audio.readyState >= 4) {
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let fallbackTimer = null;
      let maxWaitTimer = null;

      const cleanup = () => {
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        if (maxWaitTimer !== null) {
          clearTimeout(maxWaitTimer);
          maxWaitTimer = null;
        }
        this.audio.removeEventListener('canplaythrough', onReady);
        this.audio.removeEventListener('canplay', onCanPlay);
        this.audio.removeEventListener('loadeddata', onLoadedData);
        this.audio.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      // Mobile Safari defers firing media load events on blob URLs until play();
      // since the entire Blob is already in RAM, never stall indefinitely.
      maxWaitTimer = setTimeout(finish, 1500);

      const onReady = () => finish();

      const onCanPlay = () => {
        if (this.audio.readyState >= 4) {
          finish();
        } else if (fallbackTimer === null) {
          // Blob is already in RAM; don't hang if a browser delays firing canplaythrough
          fallbackTimer = setTimeout(finish, 600);
        }
      };

      const onLoadedData = () => {
        if (fallbackTimer === null) {
          fallbackTimer = setTimeout(() => {
            if (this.audio.readyState >= 2) finish();
          }, 2000);
        }
      };

      const onError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Audio failed to decode in browser.'));
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }

      this.audio.addEventListener('canplaythrough', onReady);
      this.audio.addEventListener('canplay', onCanPlay);
      this.audio.addEventListener('loadeddata', onLoadedData);
      this.audio.addEventListener('error', onError);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Downloads and caches the full audio & .lrc file into memory and waits until
   * the browser can play through without buffering before resolving.
   * @param {{ id?: string, title?: string, audioUrl: string, lrcUrl?: string, lrc?: string }} track
   * @param {{ onProgress?: (info: { phase: string, ratio: number | null, loadedBytes: number, totalBytes: number }) => void, signal?: AbortSignal }} [options]
   * @returns {Promise<void>}
   */
  async loadTrack(track, { onProgress, signal } = {}) {
    if (!track || !track.audioUrl) return;
    if (this._objectUrl) {
      URL.revokeObjectURL(this._objectUrl);
      this._objectUrl = null;
    }

    this._clearGestureRetry();
    this.pendingStart = false;
    this.hasStarted = false;
    this.lyrics = [];
    this._lastRenderedIdx = -2;
    this._lastRenderedText = '';

    const lrcPromise =
      typeof track.lrc === 'string' && track.lrc.trim()
        ? Promise.resolve(track.lrc)
        : track.lrcUrl
          ? this._fetchLrcText(track.lrcUrl, { signal }).catch((err) => {
              if (err?.name === 'AbortError') throw err;
              console.warn('Failed to load .lrc file:', track.lrcUrl, err);
              return '';
            })
          : Promise.resolve('');

    const audioPromise = this._fetchAndCacheAudio(track.audioUrl, { onProgress, signal });

    let lrcText;
    let audioEntry;
    try {
      [lrcText, audioEntry] = await Promise.all([lrcPromise, audioPromise]);
    } catch (err) {
      this._resetUnreadyAudio();
      throw err;
    }

    if (signal?.aborted) {
      this._resetUnreadyAudio();
      throw new DOMException('Aborted', 'AbortError');
    }

    this.songName = track.title || track.id || track.audioUrl;
    this.loadLrcText(lrcText || '');

    onProgress?.({
      phase: 'preparing',
      ratio: 1,
      loadedBytes: audioEntry.sizeBytes,
      totalBytes: audioEntry.sizeBytes,
    });

    if (this.audio.src !== audioEntry.blobUrl) {
      this.audio.preload = 'auto';
      this.audio.src = audioEntry.blobUrl;
      this.audio.load();
    }
    this.audio.currentTime = 0;

    try {
      await this._waitForAudioReady(signal);
    } catch (err) {
      this._resetUnreadyAudio();
      throw err;
    }

    onProgress?.({
      phase: 'ready',
      ratio: 1,
      loadedBytes: audioEntry.sizeBytes,
      totalBytes: audioEntry.sizeBytes,
    });
  }

  _resetUnreadyAudio() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    this.songName = '';
    this.lyrics = [];
    this.pendingStart = false;
    this.hasStarted = false;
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
    return Boolean(this.songName && this.audio.src && this.audio.src !== SILENT_WAV_DATA_URI);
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

  _clearGestureRetry() {
    if (!this._gestureRetryHandler) return;
    window.removeEventListener('pointerdown', this._gestureRetryHandler, true);
    window.removeEventListener('keydown', this._gestureRetryHandler, true);
    window.removeEventListener('touchend', this._gestureRetryHandler, true);
    this._gestureRetryHandler = null;
  }

  _bindGestureRetry() {
    if (this._gestureRetryHandler) return;
    this._gestureRetryHandler = () => {
      if (!this.hasStarted || !this.hasAudio()) {
        this._clearGestureRetry();
        return;
      }
      this.audio.muted = false;
      const p = this.audio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => this._clearGestureRetry()).catch(() => {});
      } else {
        this._clearGestureRetry();
      }
    };
    window.addEventListener('pointerdown', this._gestureRetryHandler, true);
    window.addEventListener('keydown', this._gestureRetryHandler, true);
    window.addEventListener('touchend', this._gestureRetryHandler, true);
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
      p.catch(() => {
        this._bindGestureRetry();
      });
    }
  }

  clearAll() {
    this._clearGestureRetry();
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
    this.lyricsEl.style.display = 'none';
  }

  _positionRandomly() {
    const candidates = SIDE_MODES.filter((s) => s !== this._lastSide);
    const side = candidates[Math.floor(Math.random() * candidates.length)] || 'center';
    this._lastSide = side;

    // Reset positional styles before applying new slot
    this.lyricsEl.style.left = '';
    this.lyricsEl.style.right = '';
    this.lyricsEl.style.top = '';
    this.lyricsEl.style.bottom = '';
    this.lyricsEl.style.transform = '';
    this.lyricsEl.dataset.side = side;

    if (side === 'left') {
      const topPct = 22 + Math.random() * 44; // 22% - 66%
      const leftPct = 5 + Math.random() * 7;  // 5% - 12%
      this.lyricsEl.style.left = `${leftPct.toFixed(1)}%`;
      this.lyricsEl.style.top = `${topPct.toFixed(1)}%`;
      this.lyricsEl.style.textAlign = 'left';
    } else if (side === 'right') {
      const topPct = 22 + Math.random() * 44;
      const rightPct = 5 + Math.random() * 7;
      this.lyricsEl.style.right = `${rightPct.toFixed(1)}%`;
      this.lyricsEl.style.top = `${topPct.toFixed(1)}%`;
      this.lyricsEl.style.textAlign = 'right';
    } else {
      const useUpper = Math.random() < 0.45;
      const topPct = useUpper ? (14 + Math.random() * 14) : (64 + Math.random() * 14);
      this.lyricsEl.style.left = '50%';
      this.lyricsEl.style.top = `${topPct.toFixed(1)}%`;
      this.lyricsEl.style.transform = 'translateX(-50%)';
      this.lyricsEl.style.textAlign = 'center';
    }
  }

  /**
   * Synchronizes floating lyrics with current playback time after landing.
   */
  update() {
    if (!this.hasStarted || !this.hasAudio() || !this.hasLyrics()) {
      if (this.lyricsEl.style.display !== 'none') {
        this.lyricsEl.style.display = 'none';
      }
      return;
    }

    if (this.audio.ended) {
      this.lyricsEl.style.display = 'none';
      return;
    }

    const cur = this.audio.currentTime || 0;
    const { index, current } = findActiveLyric(this.lyrics, cur);
    const activeText = current?.text || '';

    if (!activeText) {
      if (this.lyricsEl.style.display !== 'none') {
        this.lyricsEl.style.display = 'none';
      }
      this._lastRenderedIdx = index;
      this._lastRenderedText = '';
      return;
    }

    this.lyricsEl.style.display = 'block';

    if (index !== this._lastRenderedIdx || activeText !== this._lastRenderedText) {
      this._lastRenderedIdx = index;
      this._lastRenderedText = activeText;
      this._positionRandomly();
      this.lyricsEl.textContent = activeText;
      this.lyricsEl.classList.remove('is-entering');
      void this.lyricsEl.offsetWidth;
      this.lyricsEl.classList.add('is-entering');
    }
  }

  dispose() {
    this.clearAll();
    for (const entry of this._trackCache.values()) {
      URL.revokeObjectURL(entry.blobUrl);
    }
    this._trackCache.clear();
    this._lrcCache.clear();
    this.lyricsEl?.remove();
  }
}
