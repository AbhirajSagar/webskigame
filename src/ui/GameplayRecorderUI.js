const MIME_CANDIDATES = {
  autoVideo: [
    'video/webm;codecs=vp8',
    'video/webm;codecs=h264',
    'video/mp4',
    'video/mp4;codecs=avc1.42E01E',
    'video/webm;codecs=vp9',
    'video/webm',
  ],
  autoAV: [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=h264,opus',
    'video/mp4',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/webm;codecs=vp9,opus',
    'video/webm',
  ],
  mp4Video: [
    'video/mp4',
    'video/mp4;codecs=avc1.42E01E',
  ],
  mp4AV: [
    'video/mp4',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  ],
  webmVideo: [
    'video/webm;codecs=vp8',
    'video/webm;codecs=h264',
    'video/webm;codecs=vp9',
    'video/webm',
  ],
  webmAV: [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=h264,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm',
  ],
};

function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function makeFilename(ext) {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `webski-marketing-${stamp}.${ext}`;
}

/**
 * GameplayRecorderUI
 * Smooth hardware-accelerated WebGL canvas (+ optional soundtrack audio) video recorder
 * with instant download and HUD controls tailored for marketing capture.
 */
export class GameplayRecorderUI {
  /**
   * @param {Object} deps
   * @param {HTMLCanvasElement} deps.canvas
   * @param {import('../audio/MusicLyricsPlayer.js').MusicLyricsPlayer} [deps.musicPlayer]
   */
  constructor({ canvas, musicPlayer = null, manualFrameCapture = false } = {}) {
    this.canvas = canvas;
    this.musicPlayer = musicPlayer;
    this.manualFrameCapture = Boolean(manualFrameCapture);

    this.fps = 60;
    this.videoBitsPerSecond = 20_000_000;
    this.format = 'auto';
    this.includeAudio = true;

    this.state = 'idle'; // 'idle' | 'recording' | 'paused'
    this.isSupported = typeof MediaRecorder !== 'undefined' && typeof this.canvas?.captureStream === 'function';

    this._mediaRecorder = null;
    this._stream = null;
    this._videoTrack = null;
    this._lastCaptureMs = 0;
    this._chunks = [];
    this._activeMimeType = '';
    this._timerInterval = null;
    this._accumulatedMs = 0;
    this._segmentStartMs = 0;
    this._settingsOpen = false;

    this.lastRecording = null; // { url, blob, filename, mimeType, sizeBytes, durationMs }

    this._createDOM();
    this._bindEvents();
    this._renderState();
  }

  pickMimeType(preferredFormat = this.format, hasAudio = false) {
    if (typeof MediaRecorder === 'undefined') return '';
    const suffix = hasAudio ? 'AV' : 'Video';
    const primary = MIME_CANDIDATES[`${preferredFormat}${suffix}`] || MIME_CANDIDATES[`auto${suffix}`];
    for (const mime of primary) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }
    if (preferredFormat !== 'auto') {
      for (const mime of MIME_CANDIDATES[`auto${suffix}`]) {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
      }
    }
    return '';
  }

  _createDOM() {
    this.root = document.createElement('div');
    this.root.id = 'gameplay-recorder-root';

    // Prevent clicks/keys inside recorder controls from affecting canvas / pointer lock
    ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'wheel', 'keydown', 'keyup'].forEach((evt) => {
      this.root.addEventListener(evt, (e) => e.stopPropagation(), evt.startsWith('touch') ? { passive: true } : undefined);
    });

    const bar = document.createElement('div');
    bar.className = 'rec-bar';

    this.recordBtn = document.createElement('button');
    this.recordBtn.type = 'button';
    this.recordBtn.id = 'gameplay-record-btn';
    this.recordBtn.className = 'rec-btn';
    this.recordBtn.title = 'Record clean WebGL gameplay video (Hotkey: R)';
    this.recordBtn.addEventListener('click', () => this.toggle());

    this.dotEl = document.createElement('span');
    this.dotEl.className = 'rec-dot';

    this.btnLabelEl = document.createElement('span');
    this.btnLabelEl.className = 'rec-btn-label';
    this.btnLabelEl.textContent = 'Rec';

    this.timerEl = document.createElement('span');
    this.timerEl.className = 'rec-timer';
    this.timerEl.style.display = 'none';
    this.timerEl.textContent = '00:00';

    this.hotkeyEl = document.createElement('span');
    this.hotkeyEl.className = 'ae-hotkey';
    this.hotkeyEl.textContent = 'R';

    this.recordBtn.append(this.dotEl, this.btnLabelEl, this.timerEl, this.hotkeyEl);

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.className = 'rec-icon-btn';
    this.pauseBtn.title = 'Pause / Resume recording';
    this.pauseBtn.textContent = 'Pause';
    this.pauseBtn.style.display = 'none';
    this.pauseBtn.addEventListener('click', () => this.togglePause());

    this.settingsBtn = document.createElement('button');
    this.settingsBtn.type = 'button';
    this.settingsBtn.className = 'rec-icon-btn rec-gear-btn';
    this.settingsBtn.title = 'Recording Quality & Format Settings';
    this.settingsBtn.textContent = '⚙';
    this.settingsBtn.addEventListener('click', () => this._toggleSettings());

    bar.append(this.recordBtn, this.pauseBtn, this.settingsBtn);

    // Compact saved-clip download pill shown after stopping
    this.savedPill = document.createElement('div');
    this.savedPill.className = 'rec-saved-pill';
    this.savedPill.style.display = 'none';

    this.savedInfoEl = document.createElement('span');
    this.savedInfoEl.className = 'rec-saved-info';

    this.downloadBtn = document.createElement('button');
    this.downloadBtn.type = 'button';
    this.downloadBtn.className = 'rec-download-btn';
    this.downloadBtn.textContent = '↓ Download';
    this.downloadBtn.addEventListener('click', () => this.downloadLast());

    this.dismissSavedBtn = document.createElement('button');
    this.dismissSavedBtn.type = 'button';
    this.dismissSavedBtn.className = 'rec-dismiss-btn';
    this.dismissSavedBtn.title = 'Dismiss';
    this.dismissSavedBtn.textContent = '×';
    this.dismissSavedBtn.addEventListener('click', () => {
      this.savedPill.style.display = 'none';
    });

    this.savedPill.append(this.savedInfoEl, this.downloadBtn, this.dismissSavedBtn);

    // Settings popover
    this.popover = document.createElement('div');
    this.popover.className = 'rec-popover';
    this.popover.style.display = 'none';

    const popTitle = document.createElement('div');
    popTitle.className = 'rec-popover-title';
    popTitle.textContent = 'Marketing Capture Settings';

    this.fpsSelect = this._makeSelectRow('Frame Rate', [
      { label: '60 FPS (Smooth)', value: '60' },
      { label: '30 FPS (Compact)', value: '30' },
    ], String(this.fps), (val) => {
      this.fps = Number(val) || 60;
      this._updateCodecBadge();
    });

    this.bitrateSelect = this._makeSelectRow('Bitrate', [
      { label: '32 Mbps (Ultra)', value: '32000000' },
      { label: '20 Mbps (High)', value: '20000000' },
      { label: '12 Mbps (Balanced)', value: '12000000' },
    ], String(this.videoBitsPerSecond), (val) => {
      this.videoBitsPerSecond = Number(val) || 20_000_000;
      this._updateCodecBadge();
    });

    this.formatSelect = this._makeSelectRow('Format', [
      { label: 'Auto (Smooth WebM)', value: 'auto' },
      { label: 'WebM (VP8 / H264)', value: 'webm' },
      { label: 'MP4 (H264)', value: 'mp4' },
    ], this.format, (val) => {
      this.format = val;
      this._updateCodecBadge();
    });

    const audioRow = document.createElement('label');
    audioRow.className = 'rec-setting-row rec-checkbox-row';
    const audioLbl = document.createElement('span');
    audioLbl.textContent = 'Include Music Audio';
    this.audioToggle = document.createElement('input');
    this.audioToggle.type = 'checkbox';
    this.audioToggle.checked = this.includeAudio;
    this.audioToggle.addEventListener('change', () => {
      this.includeAudio = Boolean(this.audioToggle.checked);
    });
    audioRow.append(audioLbl, this.audioToggle);

    this.codecNoteEl = document.createElement('div');
    this.codecNoteEl.className = 'rec-codec-note';

    this.popover.append(
      popTitle,
      this.fpsSelect.row,
      this.bitrateSelect.row,
      this.formatSelect.row,
      audioRow,
      this.codecNoteEl
    );

    if (!this.isSupported) {
      this.recordBtn.disabled = true;
      this.recordBtn.title = 'MediaRecorder / captureStream is not supported in this browser';
    }

    this.root.append(bar, this.savedPill, this.popover);
    document.body.appendChild(this.root);
    this._updateCodecBadge();
  }

  _makeSelectRow(labelText, options, initialVal, onChange) {
    const row = document.createElement('label');
    row.className = 'rec-setting-row';
    const lbl = document.createElement('span');
    lbl.textContent = labelText;
    const select = document.createElement('select');
    select.className = 'rec-select';
    for (const opt of options) {
      const el = document.createElement('option');
      el.value = opt.value;
      el.textContent = opt.label;
      select.appendChild(el);
    }
    select.value = initialVal;
    select.addEventListener('change', () => onChange(select.value));
    row.append(lbl, select);
    return { row, select };
  }

  _updateCodecBadge() {
    if (!this.codecNoteEl) return;
    if (!this.isSupported) {
      this.codecNoteEl.textContent = 'Recording unavailable in this browser.';
      return;
    }
    const mime = this.pickMimeType(this.format) || 'browser default';
    const mbps = Math.round(this.videoBitsPerSecond / 1_000_000);
    this.codecNoteEl.textContent = `Canvas-only (HUD hidden) • ${this.fps}fps @ ${mbps}Mbps • ${mime}`;
  }

  _toggleSettings(force = null) {
    this._settingsOpen = force !== null ? Boolean(force) : !this._settingsOpen;
    this.popover.style.display = this._settingsOpen ? 'flex' : 'none';
    this.settingsBtn.classList.toggle('is-open', this._settingsOpen);
  }

  _bindEvents() {
    this._boundKeyDown = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
        return;
      }
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyR' || e.key === 'r' || e.key === 'R') {
        const overlay = document.getElementById('loading-overlay');
        if (overlay && getComputedStyle(overlay).display !== 'none') return;
        e.preventDefault();
        this.toggle();
      }
    };
    window.addEventListener('keydown', this._boundKeyDown);
  }

  /**
   * Starts capturing smooth canvas video (+ optional soundtrack audio).
   * @returns {boolean}
   */
  start() {
    if (!this.isSupported || this.state !== 'idle' || !this.canvas) {
      return false;
    }

    this._toggleSettings(false);
    this.savedPill.style.display = 'none';

    const videoStream = this.manualFrameCapture
      ? this.canvas.captureStream(0)
      : this.canvas.captureStream(this.fps);
    const videoTracks = videoStream.getVideoTracks();
    this._videoTrack = videoTracks[0] || null;
    const tracks = [...videoTracks];

    if (this.includeAudio && this.musicPlayer?.hasAudio?.() && this.musicPlayer.audio) {
      try {
        const audioEl = this.musicPlayer.audio;
        const capFn = audioEl.captureStream || audioEl.mozCaptureStream;
        if (typeof capFn === 'function') {
          const audioStream = capFn.call(audioEl);
          const audioTracks = audioStream?.getAudioTracks?.() || [];
          for (const t of audioTracks) {
            if (t.readyState === 'live') {
              tracks.push(t);
              break;
            }
          }
        }
      } catch (err) {
        console.warn('GameplayRecorderUI: Could not attach soundtrack audio track:', err);
      }
    }

    const hasAudioTrack = tracks.some((t) => t.kind === 'audio');
    const combinedStream = new MediaStream(tracks);
    const mimeType = this.pickMimeType(this.format, hasAudioTrack);
    const recorderOpts = {
      videoBitsPerSecond: this.videoBitsPerSecond,
    };
    if (mimeType) {
      recorderOpts.mimeType = mimeType;
    }

    let recorder;
    try {
      recorder = new MediaRecorder(combinedStream, recorderOpts);
    } catch {
      recorder = new MediaRecorder(combinedStream);
    }

    this._stream = combinedStream;
    this._mediaRecorder = recorder;
    this._chunks = [];
    this._activeMimeType = recorder.mimeType || mimeType || 'video/webm';
    this._accumulatedMs = 0;
    this._segmentStartMs = performance.now();

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this._chunks.push(ev.data);
      }
    };

    recorder.onerror = (ev) => {
      console.warn('GameplayRecorderUI: MediaRecorder error:', ev?.error || ev);
      this._cleanupStream();
      this.state = 'idle';
      this._stopTimer();
      this._renderState();
    };

    recorder.onstop = () => {
      this._finalizeRecording();
    };

    // 250ms timeslice flushes encoded segments smoothly for both short clips and long runs
    recorder.start(250);
    this.state = 'recording';
    this._lastCaptureMs = 0;
    if (this._videoTrack?.requestFrame) {
      try {
        this._videoTrack.requestFrame();
      } catch {}
    }
    this._startTimer();
    this._renderState();
    return true;
  }

  /**
   * Pushes a freshly rendered WebGL frame to the capture stream immediately after render().
   * Only active when `manualFrameCapture` is enabled and recording is running.
   */
  captureFrame() {
    if (this.state !== 'recording' || !this._videoTrack?.requestFrame) return;
    if (this.fps < 60) {
      const now = performance.now();
      const minInterval = (1000 / this.fps) - 2;
      if (now - this._lastCaptureMs < minInterval) return;
      this._lastCaptureMs = now;
    }
    this._videoTrack.requestFrame();
  }

  /**
   * Stops active recording, encodes the video blob, and downloads it automatically.
   * @returns {Promise<Object|null>}
   */
  stop() {
    if (this.state === 'idle' || !this._mediaRecorder) {
      return Promise.resolve(this.lastRecording);
    }

    return new Promise((resolve) => {
      this._pendingStopResolve = resolve;
      if (this.state === 'recording') {
        this._accumulatedMs += performance.now() - this._segmentStartMs;
      }
      this._stopTimer();
      this.state = 'idle';
      this._renderState();

      try {
        if (this._videoTrack?.requestFrame && this._mediaRecorder.state === 'recording') {
          this._videoTrack.requestFrame();
        }
        if (this._mediaRecorder.state === 'recording' && typeof this._mediaRecorder.requestData === 'function') {
          this._mediaRecorder.requestData();
        }
        if (this._mediaRecorder.state !== 'inactive') {
          this._mediaRecorder.stop();
        } else {
          this._finalizeRecording();
        }
      } catch (err) {
        console.warn('GameplayRecorderUI: Stop failed:', err);
        this._cleanupStream();
        this._pendingStopResolve?.(null);
        this._pendingStopResolve = null;
      }
    });
  }

  toggle() {
    if (this.state === 'idle') {
      return this.start();
    }
    return this.stop();
  }

  togglePause() {
    if (!this._mediaRecorder || this.state === 'idle') return false;
    try {
      if (this.state === 'recording' && typeof this._mediaRecorder.pause === 'function') {
        this._accumulatedMs += performance.now() - this._segmentStartMs;
        this._mediaRecorder.pause();
        this.state = 'paused';
        this._renderState();
        return true;
      }
      if (this.state === 'paused' && typeof this._mediaRecorder.resume === 'function') {
        this._segmentStartMs = performance.now();
        this._mediaRecorder.resume();
        this.state = 'recording';
        this._renderState();
        return true;
      }
    } catch (err) {
      console.warn('GameplayRecorderUI: Pause/resume warning:', err);
    }
    return false;
  }

  _finalizeRecording() {
    const mimeType = this._activeMimeType || 'video/webm';
    const blob = new Blob(this._chunks, { type: mimeType });
    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const filename = makeFilename(ext);

    this._chunks = [];
    this._mediaRecorder = null;
    this._cleanupStream();

    if (this.lastRecording?.url) {
      URL.revokeObjectURL(this.lastRecording.url);
    }

    if (blob.size > 0) {
      const url = URL.createObjectURL(blob);
      this.lastRecording = {
        url,
        blob,
        filename,
        mimeType,
        sizeBytes: blob.size,
        durationMs: Math.round(this._accumulatedMs),
      };
      this.savedInfoEl.textContent = `${formatDuration(this._accumulatedMs)} • ${formatBytes(blob.size)}`;
      this.downloadBtn.style.display = 'inline-flex';
      this.savedPill.style.display = 'inline-flex';
      this.downloadLast();
    } else {
      this.lastRecording = null;
      this.savedInfoEl.textContent = 'No frames captured — try WebM / 30 FPS';
      this.savedPill.style.display = 'inline-flex';
      this.downloadBtn.style.display = 'none';
    }

    const resolve = this._pendingStopResolve;
    this._pendingStopResolve = null;
    resolve?.(this.lastRecording);
  }

  downloadLast() {
    if (!this.lastRecording?.url) return false;
    const a = document.createElement('a');
    a.href = this.lastRecording.url;
    a.download = this.lastRecording.filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  }

  _cleanupStream() {
    this._videoTrack = null;
    if (this._stream) {
      for (const track of this._stream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      this._stream = null;
    }
  }

  _startTimer() {
    this._stopTimer();
    const tick = () => {
      const activeMs = this.state === 'recording' ? (performance.now() - this._segmentStartMs) : 0;
      this.timerEl.textContent = formatDuration(this._accumulatedMs + activeMs);
    };
    tick();
    this._timerInterval = setInterval(tick, 250);
  }

  _stopTimer() {
    if (this._timerInterval) {
      clearInterval(this._timerInterval);
      this._timerInterval = null;
    }
  }

  _renderState() {
    const isActive = this.state !== 'idle';
    const isPaused = this.state === 'paused';

    this.recordBtn.classList.toggle('is-recording', this.state === 'recording');
    this.recordBtn.classList.toggle('is-paused', isPaused);
    this.btnLabelEl.textContent = isActive ? 'Stop' : 'Rec';
    this.timerEl.style.display = isActive ? 'inline-block' : 'none';
    this.pauseBtn.style.display = isActive ? 'inline-flex' : 'none';
    this.pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
    this.settingsBtn.disabled = isActive;

    if (this.fpsSelect) this.fpsSelect.select.disabled = isActive;
    if (this.bitrateSelect) this.bitrateSelect.select.disabled = isActive;
    if (this.formatSelect) this.formatSelect.select.disabled = isActive;
    if (this.audioToggle) this.audioToggle.disabled = isActive;
  }

  dispose() {
    if (this._boundKeyDown) {
      window.removeEventListener('keydown', this._boundKeyDown);
      this._boundKeyDown = null;
    }
    this._stopTimer();
    if (this._mediaRecorder && this._mediaRecorder.state !== 'inactive') {
      try {
        this._mediaRecorder.stop();
      } catch {}
    }
    this._cleanupStream();
    if (this.lastRecording?.url) {
      URL.revokeObjectURL(this.lastRecording.url);
      this.lastRecording = null;
    }
    this.root?.remove();
  }
}
