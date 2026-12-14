import { EventEmitter } from '../core/EventEmitter.js';
import { MP4Muxer, WebMMuxer } from './VideoMuxer.js';
import {
  isMobileBrowser,
  pickVideoMimeType,
  pickWebCodecsConfig,
  pickAudioWebCodecsConfig,
  getSupportedVideoFormats,
} from './video/mimeConfig.js';
import { patchWebmBufferDuration, patchWebmDuration } from './video/webmPatch.js';

export {
  isMobileBrowser,
  pickVideoMimeType,
  pickWebCodecsConfig,
  pickAudioWebCodecsConfig,
  getSupportedVideoFormats,
  patchWebmBufferDuration,
  patchWebmDuration,
};

/**
 * Grabador de video de alta resolución para Renderer + Camera en Made3D.
 * Usa WebCodecs (VideoEncoder + muxer MP4/WebM sin dependencias) cuando está disponible
 * para evitar caídas silenciosas de FPS de MediaRecorder y copias 2D redundantes,
 * con respaldo automático a MediaRecorder.
 */
export class VideoRecorder extends EventEmitter {
  constructor(renderer, scene, camera, width = 1920, height = 1080, opts = {}) {
    super();
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.fps = Math.max(1, Math.min(120, Math.round(opts.fps || 30)));
    this.mode = opts.mode === 'fixed' ? 'fixed' : 'realtime';
    this.preferredFormat = opts.format || opts.mimeType || 'auto';
    this.includeGrid = opts.includeGrid === true;
    this.hideHelpers = opts.hideHelpers !== false;
    this.viewportCamera = opts.viewportCamera || null;
    this._lastViewportCamera = this.viewportCamera;
    this.maxSize = opts.maxSize || 4096;
    this.neutralLighting = opts.neutralLighting;
    this.detailMapsEnabled = opts.detailMapsEnabled;
    this.onBeforeCapture = typeof opts.onBeforeCapture === 'function' ? opts.onBeforeCapture : null;
    this.onAfterCapture = typeof opts.onAfterCapture === 'function' ? opts.onAfterCapture : null;
    this.hasAudio = Boolean(opts.hasAudio);
    this.audioBuffer = opts.audioBuffer || null;
    this.createAudioBuffer = typeof opts.createAudioBuffer === 'function' ? opts.createAudioBuffer : null;
    this.encodeAudioBuffer = typeof opts.encodeAudioBuffer === 'function' ? opts.encodeAudioBuffer : null;
    this.realtimeAudioTrack = opts.realtimeAudioTrack || null;
    this.onRealtimeAudioCleanup = typeof opts.onRealtimeAudioCleanup === 'function' ? opts.onRealtimeAudioCleanup : null;
    this.audioIncluded = false;

    if (renderer && typeof renderer.clampRenderSize === 'function') {
      const clamped = renderer.clampRenderSize(width || 1920, height || 1080, {
        maxSize: this.maxSize,
        minSize: 2,
        even: true,
      });
      this.width = clamped.width;
      this.height = clamped.height;
    } else {
      const caps = renderer && typeof renderer.getCapabilities === 'function' ? renderer.getCapabilities() : null;
      const maxW = Math.max(2, Math.min(caps?.maxViewportWidth || 4096, caps?.maxTextureSize || 4096, caps?.maxRenderbufferSize || 4096, this.maxSize));
      const maxH = Math.max(2, Math.min(caps?.maxViewportHeight || 4096, caps?.maxTextureSize || 4096, caps?.maxRenderbufferSize || 4096, this.maxSize));

      // Los códecs de video (H.264/VP8/VP9) requieren dimensiones pares.
      const rawW = Math.max(2, Math.min(maxW, Math.round(width || 1920)));
      const rawH = Math.max(2, Math.min(maxH, Math.round(height || 1080)));
      this.width = Math.max(2, rawW - (rawW % 2));
      this.height = Math.max(2, rawH - (rawH % 2));
    }

    const picked = pickVideoMimeType(this.preferredFormat);
    this.mimeType = picked.mimeType;
    this.extension = picked.extension;
    const mobile = isMobileBrowser();
    const maxBitrate = mobile ? (this.fps >= 45 ? 10_000_000 : 12_000_000) : 24_000_000;
    const bpp = mobile ? (this.fps >= 45 ? 0.075 : 0.10) : (this.fps >= 45 ? 0.10 : 0.13);
    this.bitrate = opts.bitrate || Math.round(Math.max(2_000_000, Math.min(maxBitrate, this.width * this.height * this.fps * bpp)));

    this.canvas = opts.targetCanvas || (typeof document !== 'undefined' ? document.createElement('canvas') : null);
    this._ctx2d = this.canvas
      ? (this.canvas.getContext('2d', { alpha: false }) || this.canvas.getContext('2d'))
      : null;
    if (this.canvas && this._ctx2d) this.canvas._m3dCtx2d = this._ctx2d;
    this._capCanvases = this.canvas ? [this.canvas] : [];
    this._capIndex = 0;
    if (!opts.targetCanvas && typeof document !== 'undefined') {
      const extra = document.createElement('canvas');
      const extraCtx = extra.getContext('2d', { alpha: false }) || extra.getContext('2d');
      if (extraCtx) {
        extra._m3dCtx2d = extraCtx;
        this._capCanvases.push(extra);
      }
    }

    this.recording = false;
    this.frames = 0;
    this.encodedFrames = 0;
    this.elapsed = 0;
    this.didRenderViewport = false;
    this.encoderType = 'mediarecorder';
    this.codecUsed = this.mimeType;

    this._wcChoice = null;
    this._useWebCodecs = false;
    this._encoder = null;
    this._muxer = null;
    this._encError = null;
    this._onEncoderDequeue = null;
    this._lastTsUs = -1000;
    this._prepared = false;

    this._stream = null;
    this._videoTrack = null;
    this._recorder = null;
    this._chunks = [];
    this._startTime = 0;
    this._lastCapTime = 0;
    this._nextCapTime = 0;
    this._frameInterval = 1000 / this.fps;
    this._stopPromise = null;
  }

  async prepare() {
    if (this._prepared) return this;
    this._prepared = true;
    const wc = await pickWebCodecsConfig(
      this.width,
      this.height,
      this.fps,
      this.bitrate,
      this.preferredFormat,
      this.mode,
      { hasAudio: this.hasAudio }
    );
    if (wc) {
      this._wcChoice = wc;
      this._useWebCodecs = true;
      this.encoderType = 'webcodecs';
      this.mimeType = wc.mimeType;
      this.extension = wc.extension;
      this.codecUsed = wc.config.codec;
    } else {
      this._useWebCodecs = false;
      this.encoderType = 'mediarecorder';
    }
    return this;
  }

  _encodeCanvasFrame(srcCanvas, tsUs, keyFrame = false, frameDurUsOverride = 0) {
    if (!this._encoder || this._encoder.state === 'closed') return false;
    const frameDurUs = frameDurUsOverride > 0 ? frameDurUsOverride : Math.max(1, Math.round(1_000_000 / this.fps));
    let vf = null;
    const shouldCopyTo2D =
      Boolean(this.canvas && this._ctx2d && this.renderer && this.renderer.backend) &&
      (srcCanvas === this.renderer.domElement || Boolean(this.renderer.isWebGPU));

    const nextCapCanvas = () => {
      if (this._capCanvases && this._capCanvases.length > 1) {
        const cv = this._capCanvases[this._capIndex % this._capCanvases.length];
        this._capIndex++;
        return cv;
      }
      return this.canvas;
    };

    if (shouldCopyTo2D) {
      const targetCv = nextCapCanvas();
      this.renderer.backend.copyCanvasTo2D(targetCv, this.width, this.height, { opaque: true });
      vf = new VideoFrame(targetCv, { timestamp: tsUs, duration: frameDurUs });
    } else {
      try {
        vf = new VideoFrame(srcCanvas, { timestamp: tsUs, duration: frameDurUs });
      } catch (_) {
        if (this.canvas && this.renderer && this.renderer.backend) {
          const targetCv = nextCapCanvas();
          this.renderer.backend.copyCanvasTo2D(targetCv, this.width, this.height, { opaque: true });
          vf = new VideoFrame(targetCv, { timestamp: tsUs, duration: frameDurUs });
        }
      }
    }
    if (!vf) return false;
    try {
      this._encoder.encode(vf, { keyFrame });
      return true;
    } finally {
      vf.close();
    }
  }

  _encodeRgbaFrame(rgbaData, width, height, tsUs, keyFrame = false, frameDurUsOverride = 0) {
    if (!this._encoder || this._encoder.state === 'closed' || !rgbaData) return false;
    const frameDurUs = frameDurUsOverride > 0 ? frameDurUsOverride : Math.max(1, Math.round(1_000_000 / this.fps));
    const vf = new VideoFrame(rgbaData, {
      format: 'RGBA',
      codedWidth: width,
      codedHeight: height,
      timestamp: tsUs,
      duration: frameDurUs,
    });
    try {
      this._encoder.encode(vf, { keyFrame });
      return true;
    } finally {
      vf.close();
    }
  }

  start() {
    if (this.recording) return this;
    const lost = !this.renderer || (typeof this.renderer.isContextLost === 'function' ? this.renderer.isContextLost() : this.renderer.contextLost);
    if (lost) {
      throw new Error('No hay contexto gráfico activo para grabar video.');
    }

    if (typeof this.renderer.beginRecordingSession === 'function') {
      this.renderer.beginRecordingSession(this.width, this.height);
    }

    if (this._useWebCodecs && this._wcChoice) {
      this._encError = null;
      this.encodedFrames = 0;
      this._lastTsUs = -1000;

      this._muxer = this._wcChoice.mux === 'mp4'
        ? new MP4Muxer({
            width: this.width,
            height: this.height,
            fps: this.fps,
            avcFormat: this._wcChoice.config?.avc?.format || 'auto',
          })
        : new WebMMuxer({ width: this.width, height: this.height, fps: this.fps, codec: this._wcChoice.muxCodec });

      this._onEncoderDequeue = null;
      this._encoder = new VideoEncoder({
        output: (chunk, meta) => {
          if (this._muxer) this._muxer.addVideoChunk(chunk, meta);
          this.encodedFrames++;
        },
        error: (err) => {
          this._encError = err instanceof Error ? err : new Error(String(err || 'Error en VideoEncoder'));
          if (this._onEncoderDequeue) {
            const fn = this._onEncoderDequeue;
            this._onEncoderDequeue = null;
            fn();
          }
          this.emit('error', this._encError);
        },
      });
      this._encoder.ondequeue = () => {
        if (this._onEncoderDequeue) {
          const fn = this._onEncoderDequeue;
          this._onEncoderDequeue = null;
          fn();
        }
      };
      try {
        this._encoder.configure(this._wcChoice.config);
      } catch (err) {
        if (typeof this.renderer.endRecordingSession === 'function') {
          this.renderer.endRecordingSession();
        }
        throw err;
      }

      const now = performance.now();
      this._startTime = now;
      this._lastCapTime = now;
      this._nextCapTime = now + this._frameInterval;
      this.frames = 0;
      this.elapsed = 0;
      this.recording = true;
      this._stopPromise = null;

      if (this.mode === 'realtime') {
        this._lastViewportCamera = this.viewportCamera;
        let encodedFirst = false;
        const ok = this.renderer.renderToCanvas(this.scene, this.camera, this.width, this.height, {
          targetCanvas: this.canvas,
          includeGrid: this.includeGrid,
          hideHelpers: this.hideHelpers,
          viewportCamera: this.viewportCamera,
          maxSize: this.maxSize,
          opaque: true,
          ...(this.neutralLighting !== undefined ? { neutralLighting: this.neutralLighting } : {}),
          ...(this.detailMapsEnabled !== undefined ? { detailMapsEnabled: this.detailMapsEnabled } : {}),
          ...(this.onBeforeCapture ? { onBeforeCapture: this.onBeforeCapture } : {}),
          ...(this.onAfterCapture ? { onAfterCapture: this.onAfterCapture } : {}),
          skipTargetCopy: true,
          onFrameReady: (srcCanvas) => {
            encodedFirst = this._encodeCanvasFrame(srcCanvas, 0, true);
          },
        });
        if (!ok || !encodedFirst) {
          this.recording = false;
          try { this._encoder.close(); } catch (_) { /* ignore */ }
          this._encoder = null;
          this._muxer = null;
          if (typeof this.renderer.endRecordingSession === 'function') {
            this.renderer.endRecordingSession();
          }
          throw new Error('No se pudo codificar el cuadro inicial con WebCodecs.');
        }
        this._lastTsUs = 0;
        this.frames = 1;
        this.didRenderViewport = Boolean(this.renderer._lastRenderToCanvasRenderedViewport);
      }

      this.emit('start', {
        width: this.width,
        height: this.height,
        fps: this.fps,
        mimeType: this.mimeType,
        encoder: 'webcodecs',
        mode: this.mode,
      });
      return this;
    }

    // ───────── Respaldo MediaRecorder ─────────
    if (!this.canvas || typeof this.canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      throw new Error('Este navegador no soporta grabación de video desde canvas (WebCodecs / MediaRecorder).');
    }

    this._lastViewportCamera = this.viewportCamera;
    const ok = this.renderer.renderToCanvas(this.scene, this.camera, this.width, this.height, {
      targetCanvas: this.canvas,
      includeGrid: this.includeGrid,
      hideHelpers: this.hideHelpers,
      viewportCamera: this.viewportCamera,
      maxSize: this.maxSize,
      opaque: true,
      ...(this.neutralLighting !== undefined ? { neutralLighting: this.neutralLighting } : {}),
      ...(this.detailMapsEnabled !== undefined ? { detailMapsEnabled: this.detailMapsEnabled } : {}),
      ...(this.onBeforeCapture ? { onBeforeCapture: this.onBeforeCapture } : {}),
      ...(this.onAfterCapture ? { onAfterCapture: this.onAfterCapture } : {}),
    });
    if (!ok) {
      if (typeof this.renderer.endRecordingSession === 'function') {
        this.renderer.endRecordingSession();
      }
      throw new Error('No se pudo renderizar el cuadro inicial del video.');
    }
    this.didRenderViewport = Boolean(this.renderer._lastRenderToCanvasRenderedViewport);

    const probeStream = this.canvas.captureStream(0);
    const probeTrack = probeStream.getVideoTracks()[0];
    if (probeTrack && typeof probeTrack.requestFrame === 'function') {
      this._stream = probeStream;
      this._videoTrack = probeTrack;
    } else {
      for (const t of probeStream.getTracks()) t.stop();
      this._stream = this.canvas.captureStream(this.fps);
      this._videoTrack = this._stream.getVideoTracks()[0] || null;
    }

    if (this.realtimeAudioTrack && this._stream) {
      try {
        this._stream.addTrack(this.realtimeAudioTrack);
      } catch (_) { /* ignore */ }
    }

    this._chunks = [];
    const recOpts = { videoBitsPerSecond: this.bitrate };
    if (this.realtimeAudioTrack) recOpts.audioBitsPerSecond = 128_000;
    if (this.mimeType) recOpts.mimeType = this.mimeType;

    try {
      this._recorder = new MediaRecorder(this._stream, recOpts);
    } catch (_) {
      this._recorder = new MediaRecorder(this._stream);
      this.mimeType = this._recorder.mimeType || 'video/webm';
      this.extension = this.mimeType.includes('mp4') ? 'mp4' : 'webm';
    }

    if (this._recorder.mimeType) {
      this.mimeType = this._recorder.mimeType;
      this.extension = this.mimeType.includes('mp4') ? 'mp4' : 'webm';
    }
    this.codecUsed = this.mimeType;

    this._recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this._chunks.push(e.data);
    };

    const now = performance.now();
    this._startTime = now;
    this._lastCapTime = now;
    this._nextCapTime = now + this._frameInterval;
    this.frames = 1;
    this.encodedFrames = 1;
    this.elapsed = 0;
    this.recording = true;
    this._stopPromise = null;

    this._recorder.start(1000);
    if (this._videoTrack && typeof this._videoTrack.requestFrame === 'function') {
      try { this._videoTrack.requestFrame(); } catch (_) { /* ignore */ }
    }
    this.emit('start', {
      width: this.width,
      height: this.height,
      fps: this.fps,
      mimeType: this.mimeType,
      encoder: 'mediarecorder',
      mode: this.mode,
    });
    return this;
  }

  captureFrame(force = false, opts = {}) {
    if (!this.recording) return false;

    if (this._useWebCodecs) {
      if (!this._encoder || this._encoder.state === 'closed') return false;
      if (this._encError) throw this._encError;

      const now = performance.now();
      const tol = Math.min(8, this._frameInterval * 0.25);
      if (!force && now + tol < this._nextCapTime) {
        this.elapsed = (now - this._startTime) / 1000;
        this.didRenderViewport = false;
        return false;
      }
      const rtMaxQueue = this.fps >= 45 ? 2 : 3;
      if (!force && this._encoder.encodeQueueSize >= rtMaxQueue) {
        this.elapsed = (now - this._startTime) / 1000;
        this.didRenderViewport = false;
        return false;
      }

      const rawTsUs = Math.max(0, Math.round((now - this._startTime) * 1000));
      const tsUs = Math.max(this._lastTsUs + 1000, rawTsUs);
      const isKey = (this.frames % Math.max(1, this.fps * 2)) === 0;
      const vpCam = opts.viewportCamera !== undefined ? opts.viewportCamera : this.viewportCamera;
      this._lastViewportCamera = vpCam;

      let encoded = false;
      const ok = this.renderer.renderToCanvas(this.scene, this.camera, this.width, this.height, {
        targetCanvas: this.canvas,
        includeGrid: this.includeGrid,
        hideHelpers: this.hideHelpers,
        viewportCamera: vpCam,
        maxSize: this.maxSize,
        deferViewportRender: Boolean(opts.deferViewportRender),
        time: opts.time,
        opaque: true,
        ...(this.neutralLighting !== undefined ? { neutralLighting: this.neutralLighting } : {}),
        ...(this.detailMapsEnabled !== undefined ? { detailMapsEnabled: this.detailMapsEnabled } : {}),
        ...(this.onBeforeCapture ? { onBeforeCapture: this.onBeforeCapture } : {}),
        ...(this.onAfterCapture ? { onAfterCapture: this.onAfterCapture } : {}),
        skipTargetCopy: true,
        onFrameReady: (srcCanvas) => {
          encoded = this._encodeCanvasFrame(srcCanvas, tsUs, isKey);
        },
      });
      if (!ok || !encoded) {
        this.didRenderViewport = false;
        return false;
      }

      this._lastTsUs = tsUs;
      this.didRenderViewport = Boolean(this.renderer._lastRenderToCanvasRenderedViewport);
      this.frames++;
      this._nextCapTime += this._frameInterval;
      if (this._nextCapTime <= now - tol) {
        this._nextCapTime = now + this._frameInterval;
      }
      const doneNow = performance.now();
      this._lastCapTime = doneNow;
      this.elapsed = (doneNow - this._startTime) / 1000;
      this.emit('frame', { frames: this.frames, encodedFrames: this.encodedFrames, elapsed: this.elapsed });
      return true;
    }

    if (!this._recorder) return false;
    const now = performance.now();
    const tol = Math.min(8, this._frameInterval * 0.25);
    if (!force && now + tol < this._nextCapTime) {
      this.elapsed = (now - this._startTime) / 1000;
      this.didRenderViewport = false;
      return false;
    }

    const vpCam = opts.viewportCamera !== undefined ? opts.viewportCamera : this.viewportCamera;
    this._lastViewportCamera = vpCam;
    const ok = this.renderer.renderToCanvas(this.scene, this.camera, this.width, this.height, {
      targetCanvas: this.canvas,
      includeGrid: this.includeGrid,
      hideHelpers: this.hideHelpers,
      viewportCamera: vpCam,
      maxSize: this.maxSize,
      deferViewportRender: Boolean(opts.deferViewportRender),
      time: opts.time,
      opaque: true,
      ...(this.neutralLighting !== undefined ? { neutralLighting: this.neutralLighting } : {}),
      ...(this.detailMapsEnabled !== undefined ? { detailMapsEnabled: this.detailMapsEnabled } : {}),
      ...(this.onBeforeCapture ? { onBeforeCapture: this.onBeforeCapture } : {}),
      ...(this.onAfterCapture ? { onAfterCapture: this.onAfterCapture } : {}),
    });
    if (!ok) {
      this.didRenderViewport = false;
      return false;
    }
    this.didRenderViewport = Boolean(this.renderer._lastRenderToCanvasRenderedViewport);

    if (this._videoTrack && typeof this._videoTrack.requestFrame === 'function') {
      try { this._videoTrack.requestFrame(); } catch (_) { /* ignore */ }
    }

    this.frames++;
    this.encodedFrames = this.frames;
    this._nextCapTime += this._frameInterval;
    if (this._nextCapTime <= now - tol) {
      this._nextCapTime = now + this._frameInterval;
    }
    const doneNow = performance.now();
    this._lastCapTime = doneNow;
    this.elapsed = (doneNow - this._startTime) / 1000;
    this.emit('frame', { frames: this.frames, encodedFrames: this.encodedFrames, elapsed: this.elapsed });
    return true;
  }

  async _waitForEncoderSlot(maxQueue = 8, lowWater = 4) {
    if (!this.recording || !this._encoder || this._encoder.state === 'closed') return false;
    if (this._encoder.encodeQueueSize < maxQueue) return true;

    let lastProgressAt = performance.now();
    let prevEncoded = this.encodedFrames;
    let prevQueue = this._encoder.encodeQueueSize;

    while (
      this.recording &&
      this._encoder &&
      this._encoder.state !== 'closed' &&
      this._encoder.encodeQueueSize > lowWater
    ) {
      if (this._encError) throw this._encError;
      await new Promise((resolve) => {
        let done = false;
        let timer = 0;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (this._onEncoderDequeue === finish) this._onEncoderDequeue = null;
          resolve();
        };
        this._onEncoderDequeue = finish;
        timer = setTimeout(finish, 20);
      });
      if (this._encError) throw this._encError;
      if (!this.recording || !this._encoder || this._encoder.state === 'closed') return false;

      const curQueue = this._encoder.encodeQueueSize;
      if (this.encodedFrames !== prevEncoded || curQueue < prevQueue) {
        prevEncoded = this.encodedFrames;
        prevQueue = curQueue;
        lastProgressAt = performance.now();
      } else if (performance.now() - lastProgressAt >= 5000) {
        throw new Error('El codificador de video dejó de responder durante la grabación.');
      }
    }
    return this.recording && Boolean(this._encoder) && this._encoder.state !== 'closed';
  }

  async captureFixedFrame(frameIndex, opts = {}) {
    if (!this.recording) return false;
    if (!this._useWebCodecs || !this._encoder) {
      return this.captureFrame(true, opts);
    }
    if (this._encError) throw this._encError;

    const isKey = (frameIndex % Math.max(1, this.fps)) === 0;
    const mobileHighFps = isMobileBrowser() && this.fps >= 45;
    const maxQueue = (mobileHighFps || (frameIndex > 0 && isKey)) ? 1 : 2;
    const lowWater = 0;
    const ready = await this._waitForEncoderSlot(maxQueue, lowWater);
    if (!ready) return false;

    const tsUs = Math.round((frameIndex * 1_000_000) / this.fps);
    const nextTsUs = Math.round(((frameIndex + 1) * 1_000_000) / this.fps);
    const frameDurUs = Math.max(1, nextTsUs - tsUs);
    const vpCam = opts.viewportCamera !== undefined ? opts.viewportCamera : this.viewportCamera;
    this._lastViewportCamera = vpCam;

    const useGpuReadback = Boolean(
      this.renderer &&
      this.renderer.isWebGPU &&
      typeof this.renderer.readOffscreenRgba === 'function'
    );

    let encoded = false;
    const ok = this.renderer.renderToCanvas(this.scene, this.camera, this.width, this.height, {
      targetCanvas: this.canvas,
      includeGrid: this.includeGrid,
      hideHelpers: this.hideHelpers,
      viewportCamera: vpCam,
      maxSize: this.maxSize,
      deferViewportRender: Boolean(opts.deferViewportRender),
      pixelReadback: useGpuReadback,
      time: opts.time,
      opaque: true,
      ...(this.neutralLighting !== undefined ? { neutralLighting: this.neutralLighting } : {}),
      ...(this.detailMapsEnabled !== undefined ? { detailMapsEnabled: this.detailMapsEnabled } : {}),
      ...(this.onBeforeCapture ? { onBeforeCapture: this.onBeforeCapture } : {}),
      ...(this.onAfterCapture ? { onAfterCapture: this.onAfterCapture } : {}),
      skipTargetCopy: !useGpuReadback,
      onFrameReady: useGpuReadback
        ? undefined
        : (srcCanvas) => {
            encoded = this._encodeCanvasFrame(srcCanvas, tsUs, isKey, frameDurUs);
          },
    });
    if (!ok) {
      this.didRenderViewport = false;
      return false;
    }

    if (useGpuReadback) {
      const px = await this.renderer.readOffscreenRgba();
      if (!this.recording || !this._encoder || this._encoder.state === 'closed') {
        this.didRenderViewport = false;
        return false;
      }
      if (this._encError) throw this._encError;
      if (px && px.data) {
        encoded = this._encodeRgbaFrame(px.data, px.width, px.height, tsUs, isKey, frameDurUs);
      }
    }

    if (!encoded) {
      this.didRenderViewport = false;
      return false;
    }

    this._lastTsUs = tsUs;
    this.didRenderViewport = Boolean(this.renderer._lastRenderToCanvasRenderedViewport);
    this.frames = frameIndex + 1;
    this.elapsed = this.frames / this.fps;
    this._lastCapTime = performance.now();
    this.emit('frame', { frames: this.frames, encodedFrames: this.encodedFrames, elapsed: this.elapsed });
    return true;
  }

  async runFixedLoop(opts = {}) {
    const duration = Math.max(0, Number(opts.duration || 0));
    const targetFrames = duration > 0 ? Math.max(1, Math.round(duration * this.fps)) : 0;
    const fixedDt = 1 / this.fps;
    const previewIntervalMs = opts.previewIntervalMs ?? (this.fps >= 45 ? 120 : 60);
    const deferViewportRender = opts.deferViewportRender !== false;
    const autoStop = opts.autoStop === true;
    const signal = opts.signal || null;

    let aborted = Boolean(signal && signal.aborted);
    const onAbort = () => {
      aborted = true;
      this.cancel();
    };
    if (signal) {
      if (aborted) {
        this.cancel();
        throw new Error('Grabación de video cancelada.');
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    let simElapsed = Number.isFinite(opts.startTime) ? opts.startTime : 0;
    let frameIdx = 0;
    let lastPreviewAt = 0;
    let completed = false;

    try {
      while (this.recording && !aborted && !(opts.isCancelled && opts.isCancelled())) {
        simElapsed += fixedDt;
        let vpCam = opts.viewportCamera !== undefined ? opts.viewportCamera : this.viewportCamera;
        if (typeof opts.onStep === 'function') {
          const stepRes = opts.onStep(fixedDt, simElapsed, frameIdx);
          if (stepRes && stepRes.isCamera) vpCam = stepRes;
          else if (stepRes && stepRes.viewportCamera) vpCam = stepRes.viewportCamera;
        }

        const captured = await this.captureFixedFrame(frameIdx, {
          viewportCamera: vpCam,
          deferViewportRender,
          time: simElapsed,
        });
        if (!captured || !this.recording || aborted || (opts.isCancelled && opts.isCancelled())) {
          break;
        }

        const now = performance.now();
        const shouldRenderPreview = frameIdx === 0 || now - lastPreviewAt >= previewIntervalMs;
        let didRenderPreview = Boolean(this.didRenderViewport);

        if (
          deferViewportRender &&
          shouldRenderPreview &&
          this.renderer &&
          this.scene &&
          vpCam &&
          !this.didRenderViewport
        ) {
          this.renderer.render(this.scene, vpCam, {
            skipAdapt: true,
            reuseShadowMap: true,
            time: simElapsed,
          });
          lastPreviewAt = now;
          didRenderPreview = true;
        }

        frameIdx++;

        if (typeof opts.onFrame === 'function') {
          opts.onFrame({
            frameIdx,
            frames: this.frames,
            encodedFrames: this.encodedFrames,
            elapsed: this.elapsed,
            fps: this.fps,
            simElapsed,
            targetFrames,
            progress: targetFrames > 0 ? Math.min(1, this.frames / targetFrames) : 0,
          });
        }

        if (targetFrames > 0 && this.frames >= targetFrames) {
          completed = true;
          break;
        }

        if (this.renderer && typeof this.renderer.waitForGpu === 'function') {
          await this.renderer.waitForGpu();
        }

        await new Promise((resolve) => {
          const hidden = typeof document !== 'undefined' && document.hidden;
          if (!hidden && typeof requestAnimationFrame === 'function' && didRenderPreview) {
            requestAnimationFrame(resolve);
          } else {
            setTimeout(resolve, 0);
          }
        });
      }

      if (aborted) {
        throw new Error('Grabación de video cancelada.');
      }
      if (autoStop) {
        return await this.stop();
      }
      return { completed, frames: this.frames, elapsed: this.elapsed };
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  stop() {
    if (this._stopPromise) return this._stopPromise;

    if (this._useWebCodecs) {
      if (!this._encoder) {
        this.recording = false;
        return Promise.resolve(null);
      }
      this.recording = false;
      if (this._onEncoderDequeue) {
        const fn = this._onEncoderDequeue;
        this._onEncoderDequeue = null;
        fn();
      }
      const enc = this._encoder;
      const mux = this._muxer;
      this._encoder = null;
      this._muxer = null;

      const finalElapsed = this.mode === 'fixed'
        ? Math.max(1 / this.fps, this.frames / this.fps)
        : Math.max(0.05, (performance.now() - this._startTime) / 1000);
      this.elapsed = finalElapsed;

      this._stopPromise = (async () => {
        try {
          if (enc.state !== 'closed') {
            let flushTimer = 0;
            try {
              await Promise.race([
                enc.flush(),
                new Promise((_, reject) => {
                  flushTimer = setTimeout(
                    () => reject(new Error('Tiempo de espera agotado al finalizar el video.')),
                    6000
                  );
                }),
              ]);
            } finally {
              if (flushTimer) clearTimeout(flushTimer);
              if (enc.state !== 'closed') {
                try { enc.close(); } catch (_) { /* ignore */ }
              }
            }
          }
          if (this._encError) throw this._encError;
          let audioIncluded = false;
          if (mux && (this.audioBuffer || this.createAudioBuffer) && this.encodeAudioBuffer) {
            try {
              const audBuf = this.audioBuffer || (await this.createAudioBuffer(finalElapsed));
              if (audBuf) {
                const muxKind = this._wcChoice?.mux || (this.extension === 'mp4' ? 'mp4' : 'webm');
                audioIncluded = Boolean(
                  await this.encodeAudioBuffer(audBuf, mux, {
                    muxKind,
                    targetDuration: finalElapsed,
                  })
                );
              }
            } catch (_) {
              audioIncluded = false;
            }
          }
          this.audioIncluded = audioIncluded;
          const bytes = mux ? mux.finalize() : new Uint8Array(0);
          const type = this.mimeType || (this.extension === 'mp4' ? 'video/mp4' : 'video/webm');
          const blob = new Blob([bytes], { type });
          const result = {
            blob,
            mimeType: type,
            extension: this.extension,
            width: this.width,
            height: this.height,
            fps: this.fps,
            duration: finalElapsed,
            frames: this.frames,
            encodedFrames: this.encodedFrames || this.frames,
            encoder: 'webcodecs',
            codec: this.codecUsed || '',
            mode: this.mode,
            audioIncluded,
          };
          this.emit('stop', result);
          return result;
        } catch (err) {
          this.emit('error', err);
          throw err;
        } finally {
          if (this.renderer && typeof this.renderer.endRecordingSession === 'function') {
            this.renderer.endRecordingSession();
          }
        }
      })();
      return this._stopPromise;
    }

    if (!this._recorder) {
      this.recording = false;
      this._cleanupStream();
      if (this.renderer && typeof this.renderer.endRecordingSession === 'function') {
        this.renderer.endRecordingSession();
      }
      return Promise.resolve(null);
    }

    if (this.frames < 2 || performance.now() - this._lastCapTime > 30) {
      this.captureFrame(true, { viewportCamera: this._lastViewportCamera });
    }

    this.recording = false;
    const rec = this._recorder;
    const finalElapsed = Math.max(0.05, (performance.now() - this._startTime) / 1000);
    this.elapsed = finalElapsed;

    this._stopPromise = new Promise((resolve, reject) => {
      const finish = async () => {
        const type = this.mimeType || rec.mimeType || 'video/webm';
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        let blob = new Blob(this._chunks, { type });
        this._cleanupStream();
        this._recorder = null;
        this._chunks = [];

        if (ext === 'webm' && blob.size > 0) {
          blob = await patchWebmDuration(blob, finalElapsed * 1000);
        }

        const result = {
          blob,
          mimeType: type,
          extension: ext,
          width: this.width,
          height: this.height,
          fps: this.fps,
          duration: finalElapsed,
          frames: this.frames,
          encodedFrames: this.frames,
          encoder: 'mediarecorder',
          mode: this.mode,
          audioIncluded: Boolean(this.realtimeAudioTrack),
        };
        this.audioIncluded = result.audioIncluded;
        this.emit('stop', result);
        resolve(result);
      };

      if (rec.state === 'inactive') {
        finish();
        return;
      }

      rec.onstop = finish;
      rec.onerror = (e) => {
        this._cleanupStream();
        this._recorder = null;
        this._chunks = [];
        const err = (e && e.error) || new Error('Error al codificar el video.');
        this.emit('error', err);
        reject(err);
      };

      try {
        if (rec.state === 'recording' && typeof rec.requestData === 'function') {
          try { rec.requestData(); } catch (_) { /* ignore */ }
        }
        rec.stop();
      } catch (err) {
        this._cleanupStream();
        this._recorder = null;
        reject(err);
      }
    });

    return this._stopPromise;
  }

  cancel() {
    this.recording = false;
    if (this._onEncoderDequeue) {
      const fn = this._onEncoderDequeue;
      this._onEncoderDequeue = null;
      fn();
    }
    if (this._encoder) {
      try { if (this._encoder.state !== 'closed') this._encoder.close(); } catch (_) { /* ignore */ }
      this._encoder = null;
      this._muxer = null;
    }
    const rec = this._recorder;
    this._recorder = null;
    if (rec && rec.state !== 'inactive') {
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.onerror = null;
      try { rec.stop(); } catch (_) { /* ignore */ }
    }
    this._chunks = [];
    this._cleanupStream();
    this.emit('cancel');
  }

  _cleanupStream() {
    if (this.onRealtimeAudioCleanup) {
      try { this.onRealtimeAudioCleanup(); } catch (_) { /* ignore */ }
      this.onRealtimeAudioCleanup = null;
    }
    this.realtimeAudioTrack = null;
    if (this._stream) {
      for (const track of this._stream.getTracks()) {
        try { track.stop(); } catch (_) { /* ignore */ }
      }
      this._stream = null;
    }
    this._videoTrack = null;
    if (this.renderer && typeof this.renderer.endRecordingSession === 'function') {
      this.renderer.endRecordingSession();
    }
  }
}
