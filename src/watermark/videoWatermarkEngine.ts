import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  CanvasSource,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  VideoSampleSink,
  canEncodeVideo,
} from 'mediabunny';
import {
  WatermarkEngine,
  buildAlpha,
  delogoRegion,
  detectVideoSparkleWatermark,
  getRoi,
  inpaintStarMask,
  removeWatermark,
  resolveBox,
  suppressWatermarkEdgeHalo,
} from './watermarkEngine';
import { lamaInpainter, LaMaProgress } from './lamaInpainter';
import {
  WatermarkBox,
  WatermarkCandidateMatch,
  WatermarkTunerOptions,
  WatermarkVideoResult,
} from '../types';

/**
 * Default tuner options for Google Veo 3 rectangular "Veo" text watermark (delogo mode).
 */
export const VEO3_TEXT_DEFAULTS: WatermarkTunerOptions = {
  mode: 'delogo',
  gain: 1.0,
  offsetX: 0,
  offsetY: 0,
  sizeScale: 1.0,
  widthScale: 1.0,
  heightScale: 1.0,
  feather: 3,
};

/**
 * Default tuner options for Veo / Flow 4-point sparkle watermark (reverse alpha mode).
 */
export const VIDEO_DEFAULTS: WatermarkTunerOptions = {
  mode: 'alpha',
  gain: 0.65,
  offsetX: 0,
  offsetY: 0,
  sizeScale: 1.0,
  widthScale: 1.0,
  heightScale: 1.0,
  feather: 2,
};

/**
 * Computes calibrated bounding box for Google Veo 3 bottom-right "Veo" text wordmark.
 * Reference dimensions:
 * - 1280x720 (720p):  ~96x38 px, inset ~22px right / ~20px bottom
 * - 1920x1080 (1080p): ~144x57 px, inset ~33px right / ~30px bottom
 * - 720x1280 (portrait): ~96x38 px, inset ~22px right / ~20px bottom
 */
export function getVeo3TextWatermark(width: number, height: number): WatermarkBox {
  const minDim = Math.min(width, height);
  const scale = minDim / 720;

  const boxW = Math.max(40, Math.min(Math.round(96 * scale), width - 8));
  const boxH = Math.max(18, Math.min(Math.round(38 * scale), height - 8));
  const marginRight = Math.max(6, Math.round(22 * scale));
  const marginBottom = Math.max(6, Math.round(20 * scale));

  return {
    size: Math.max(boxW, boxH),
    x: Math.max(2, width - marginRight - boxW),
    y: Math.max(2, height - marginBottom - boxH),
    width: boxW,
    height: boxH,
  };
}

/**
 * Computes calibrated bounding box for Google Veo / Flow 4-point diamond/sparkle watermark.
 * Reference dimensions:
 * - 1280x720 (720p):   48x48 px, standard inset 96px (2 * size)
 * - 1920x1080 (1080p): 72x72 px, standard inset 144px (2 * size)
 */
export function getVeoWatermark(width: number, height: number): WatermarkBox {
  const base = Math.min(width, height);
  const size = Math.max(24, Math.min(Math.round(base / 15), base));
  const margin = Math.round(size * 2);
  return {
    size,
    x: Math.max(0, width - margin - size),
    y: Math.max(0, height - margin - size),
    width: size,
    height: size,
  };
}

/**
 * Resolves the active video watermark bounding box for 'delogo'/'ai' (rectangular)
 * or 'alpha'/'smart' (square sparkle) mode.
 */
export function resolveVideoWatermarkBox(
  width: number,
  height: number,
  opts: Partial<WatermarkTunerOptions> = {}
): WatermarkBox {
  const mode = opts.mode ?? 'delogo';
  const base =
    mode === 'delogo' || mode === 'ai'
      ? getVeo3TextWatermark(width, height)
      : getVeoWatermark(width, height);
  return resolveBox(base, width, height, opts);
}

/**
 * Computes average luma of a small sample grid to detect near-black fade-in frames.
 */
function estimateFrameLuma(ctx: CanvasRenderingContext2D, width: number, height: number): number {
  const sampleW = Math.min(64, width);
  const sampleH = Math.min(36, height);
  const sx = Math.max(0, width - sampleW);
  const sy = Math.max(0, height - sampleH);
  const data = ctx.getImageData(sx, sy, sampleW, sampleH).data;
  let sum = 0;
  const count = sampleW * sampleH;
  for (let i = 0; i < data.length; i += 4) {
    sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  return count > 0 ? sum / count : 0;
}

export class VideoWatermarkEngine {
  private engine: WatermarkEngine;
  private isCancelled: boolean = false;

  constructor(engine: WatermarkEngine) {
    this.engine = engine;
  }

  static async create(): Promise<VideoWatermarkEngine> {
    const engine = await WatermarkEngine.create();
    return new VideoWatermarkEngine(engine);
  }

  static isSupported(): boolean {
    return typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';
  }

  cancel(): void {
    this.isCancelled = true;
  }

  /**
   * Applies watermark removal directly to a 2D canvas context for either 'delogo' or 'alpha' mode.
   * Synchronous and zero-allocation outside the small ROI.
   */
  applyToCanvas(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    opts: Partial<WatermarkTunerOptions> = {}
  ): { wm: WatermarkBox; roi: { x: number; y: number; width: number; height: number } } {
    const mode = opts.mode ?? 'delogo';
    const wm = resolveVideoWatermarkBox(width, height, opts);

    if (mode === 'delogo') {
      // Pad ROI by 4px so the 2px boundary ring is fully inside the ROI ImageData
      const pad = 4;
      const rx = Math.max(0, wm.x - pad);
      const ry = Math.max(0, wm.y - pad);
      const rw = Math.min(width - rx, wm.width + pad * 2);
      const rh = Math.min(height - ry, wm.height + pad * 2);
      const roi = { x: rx, y: ry, width: rw, height: rh };

      const px = ctx.getImageData(roi.x, roi.y, roi.width, roi.height);
      delogoRegion(
        px,
        {
          x: wm.x - roi.x,
          y: wm.y - roi.y,
          width: wm.width,
          height: wm.height,
        },
        opts.feather ?? VEO3_TEXT_DEFAULTS.feather ?? 3
      );
      ctx.putImageData(px, roi.x, roi.y);
      return { wm, roi };
    }

    // Reverse alpha or exemplar star-texture fill mode (Veo / Flow / Gemini 4-point sparkle)
    const roi = getRoi(width, height, wm);
    const alpha = buildAlpha(
      wm.size <= 48 ? this.engine.bg48 : this.engine.bg96,
      roi,
      wm,
      opts.gain ?? VIDEO_DEFAULTS.gain,
      opts.subX ?? 0,
      opts.subY ?? 0
    );
    const px = ctx.getImageData(roi.x, roi.y, roi.width, roi.height);
    if (mode === 'smart') {
      inpaintStarMask(px, alpha, opts.feather ?? 2);
    } else {
      removeWatermark(px, alpha, { x: 0, y: 0, width: roi.width, height: roi.height });
      if (opts.haloCleanup !== false) {
        suppressWatermarkEdgeHalo(px, alpha);
      }
    }
    ctx.putImageData(px, roi.x, roi.y);
    return { wm, roi };
  }

  /**
   * Async variant of applyToCanvas that supports local LaMa AI neural inpainting ('ai' mode)
   * in addition to instant synchronous modes ('delogo', 'alpha', 'smart').
   */
  async applyToCanvasAsync(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    opts: Partial<WatermarkTunerOptions> = {},
    onAiProgress?: (p: LaMaProgress) => void
  ): Promise<{ wm: WatermarkBox; roi: { x: number; y: number; width: number; height: number } }> {
    const mode = opts.mode ?? 'delogo';
    if (mode === 'ai') {
      const wm = resolveVideoWatermarkBox(width, height, opts);
      await lamaInpainter.inpaintCanvas(ctx, width, height, wm, onAiProgress);
      return { wm, roi: { x: wm.x, y: wm.y, width: wm.width, height: wm.height } };
    }
    return this.applyToCanvas(ctx, width, height, opts);
  }

  /**
   * Native HTML5 <video> fallback frame extractor when WebCodecs VideoSampleSink
   * cannot decode the container/codec for previewing.
   */
  private extractFrameViaHtmlVideo(file: File | Blob): Promise<{
    canvas: HTMLCanvasElement;
    width: number;
    height: number;
  }> {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';

      const cleanup = () => {
        URL.revokeObjectURL(url);
        video.removeAttribute('src');
        video.load();
      };

      const fail = (msg: string) => {
        cleanup();
        reject(new Error(msg));
      };

      video.onerror = () => fail('Browser could not decode this video file for preview.');

      video.onloadeddata = () => {
        const targetTime =
          Number.isFinite(video.duration) && video.duration > 0.6
            ? Math.min(0.5, video.duration * 0.2)
            : 0;

        const capture = () => {
          const width = video.videoWidth || 1280;
          const height = video.videoHeight || 720;
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            fail('Canvas 2D context not available.');
            return;
          }
          ctx.drawImage(video, 0, 0, width, height);
          cleanup();
          resolve({ canvas, width, height });
        };

        if (targetTime > 0.05) {
          video.onseeked = capture;
          video.currentTime = targetTime;
        } else {
          capture();
        }
      };

      video.src = url;
    });
  }

  /**
   * Extracts a single representative non-black frame from the video and runs
   * automatic 4-point sparkle detection so the UI can pick the best mode and
   * render instant live previews when sliders change.
   * Uses Mediabunny WebCodecs first, with automatic HTML5 <video> fallback.
   */
  async extractRepresentativeFrame(file: File | Blob): Promise<{
    canvas: HTMLCanvasElement;
    width: number;
    height: number;
    detection: WatermarkCandidateMatch;
  }> {
    let canvas: HTMLCanvasElement | null = null;
    let width = 0;
    let height = 0;

    try {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      const videoTrack = await input.getPrimaryVideoTrack();
      if (!videoTrack) {
        input.dispose?.();
        throw new Error('No valid video track found in file.');
      }

      width = videoTrack.displayWidth ?? videoTrack.codedWidth;
      height = videoTrack.displayHeight ?? videoTrack.codedHeight;

      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        input.dispose?.();
        throw new Error('Canvas 2D context not available.');
      }

      const sink = new VideoSampleSink(videoTrack);
      let sampleFound = false;
      let frameIndex = 0;

      for await (const sample of sink.samples()) {
        sample.draw(ctx, 0, 0, width, height);
        sample.close();
        sampleFound = true;
        frameIndex++;

        // Skip initial black/fade-in frames (up to frame 24) so watermark is visible
        const luma = estimateFrameLuma(ctx, width, height);
        if (luma >= 14 || frameIndex >= 24) {
          break;
        }
      }

      input.dispose?.();

      if (sampleFound) {
        canvas = c;
      }
    } catch {
      // Fall through to native HTML5 <video> extractor
      canvas = null;
    }

    if (!canvas) {
      const fallback = await this.extractFrameViaHtmlVideo(file);
      canvas = fallback.canvas;
      width = fallback.width;
      height = fallback.height;
    }

    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    const fullFrameData = ctx.getImageData(0, 0, width, height);
    const detection = detectVideoSparkleWatermark(fullFrameData, width, height, this.engine.bg96);

    return { canvas, width, height, detection };
  }

  /**
   * Extracts and cleans a single representative video frame for before/after preview.
   */
  async previewFrame(
    file: File | Blob,
    opts: Partial<WatermarkTunerOptions> = {}
  ): Promise<{
    originalUrl: string;
    cleanedUrl: string;
    width: number;
    height: number;
    watermarkBox: WatermarkBox;
  }> {
    const { canvas, width, height } = await this.extractRepresentativeFrame(file);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

    const origBlob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
    const originalUrl = URL.createObjectURL(origBlob);

    const { wm } = this.applyToCanvas(ctx, width, height, opts);

    const cleanBlob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/png'));
    const cleanedUrl = URL.createObjectURL(cleanBlob);

    return {
      originalUrl,
      cleanedUrl,
      width,
      height,
      watermarkBox: wm,
    };
  }

  /**
   * Processes full video frame-by-frame, removing watermark from ROI,
   * encoding with WebCodecs and muxing with original audio passthrough.
   */
  async process(
    file: File,
    opts: Partial<WatermarkTunerOptions> = {},
    onProgress?: (progress: number) => void,
    onAiProgress?: (p: LaMaProgress) => void
  ): Promise<WatermarkVideoResult> {
    this.isCancelled = false;

    if (canEncodeVideo && !(await canEncodeVideo('avc'))) {
      throw new Error(
        'Your browser cannot encode H.264 video locally via WebCodecs. Please use Chrome, Edge, or a modern browser.'
      );
    }

    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      input.dispose?.();
      throw new Error('No decodable video track found.');
    }

    const width = videoTrack.displayWidth ?? videoTrack.codedWidth;
    const height = videoTrack.displayHeight ?? videoTrack.codedHeight;
    const duration = await input.computeDuration().catch(() => 0);

    let frameRate = 30;
    try {
      const stats = await videoTrack.computePacketStats(120);
      if (stats?.averagePacketRate) frameRate = Math.round(stats.averagePacketRate);
    } catch {
      // fallback to 30
    }

    const mode = opts.mode ?? 'delogo';
    const wm = resolveVideoWatermarkBox(width, height, opts);

    // Precompute ROI and alpha map once outside the frame loop for max speed
    let roi: { x: number; y: number; width: number; height: number };
    let alpha: Float32Array | null = null;
    let delogoLocalBox: { x: number; y: number; width: number; height: number } | null = null;
    const feather = opts.feather ?? VEO3_TEXT_DEFAULTS.feather ?? 3;

    if (mode === 'ai') {
      await lamaInpainter.ensureLoaded(onAiProgress);
    }

    if (mode === 'delogo' || mode === 'ai') {
      const pad = 4;
      const rx = Math.max(0, wm.x - pad);
      const ry = Math.max(0, wm.y - pad);
      const rw = Math.min(width - rx, wm.width + pad * 2);
      const rh = Math.min(height - ry, wm.height + pad * 2);
      roi = { x: rx, y: ry, width: rw, height: rh };
      delogoLocalBox = {
        x: wm.x - roi.x,
        y: wm.y - roi.y,
        width: wm.width,
        height: wm.height,
      };
    } else {
      roi = getRoi(width, height, wm);
      alpha = buildAlpha(
        wm.size <= 48 ? this.engine.bg48 : this.engine.bg96,
        roi,
        wm,
        opts.gain ?? VIDEO_DEFAULTS.gain,
        opts.subX ?? 0,
        opts.subY ?? 0
      );
    }
    const region = { x: 0, y: 0, width: roi.width, height: roi.height };

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      input.dispose?.();
      throw new Error('Canvas 2D context not available.');
    }

    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat(), target });

    const videoSource = new CanvasSource(canvas, {
      codec: 'avc',
      bitrate: QUALITY_HIGH,
      keyFrameInterval: 2,
      sizeChangeBehavior: 'passThrough',
    });
    output.addVideoTrack(videoSource, { frameRate });

    let audioSource: EncodedAudioPacketSource | null = null;
    let audioTrack: any = null;
    let audioDecoderConfig: any = null;
    let audioPassthrough = false;

    try {
      audioTrack = await input.getPrimaryAudioTrack();
      if (audioTrack) {
        const audioCodec = await audioTrack.getCodec();
        audioDecoderConfig = await audioTrack.getDecoderConfig().catch(() => null);
        if (audioCodec && audioDecoderConfig) {
          audioSource = new EncodedAudioPacketSource(audioCodec);
          output.addAudioTrack(audioSource);
          audioPassthrough = true;
        }
      }
    } catch {
      audioSource = null;
      audioPassthrough = false;
    }

    await output.start();

    const fallbackDur = frameRate > 0 ? 1 / frameRate : 1 / 30;
    const sink = new VideoSampleSink(videoTrack);
    let firstTimestamp: number | null = null;
    let lastTimestamp = -1;

    for await (const sample of sink.samples()) {
      if (this.isCancelled) {
        sample.close();
        videoSource.close();
        if (audioSource) audioSource.close();
        input.dispose?.();
        throw new Error('Processing cancelled by user.');
      }

      if (firstTimestamp === null) firstTimestamp = sample.timestamp;
      let timestamp = sample.timestamp - firstTimestamp;
      if (!(timestamp >= 0)) timestamp = 0;
      if (timestamp <= lastTimestamp) timestamp = lastTimestamp + fallbackDur;
      const dur = Number.isFinite(sample.duration) && sample.duration > 0 ? sample.duration : fallbackDur;
      lastTimestamp = timestamp;

      sample.draw(ctx, 0, 0, width, height);
      sample.close();

      // Process watermark region
      if (mode === 'ai') {
        await lamaInpainter.inpaintCanvas(ctx, width, height, wm);
      } else {
        const px = ctx.getImageData(roi.x, roi.y, roi.width, roi.height);
        if (mode === 'delogo' && delogoLocalBox) {
          delogoRegion(px, delogoLocalBox, feather);
        } else if (alpha) {
          if (mode === 'smart') {
            inpaintStarMask(px, alpha, opts.feather ?? 2);
          } else {
            removeWatermark(px, alpha, region);
            if (opts.haloCleanup !== false) {
              suppressWatermarkEdgeHalo(px, alpha);
            }
          }
        }
        ctx.putImageData(px, roi.x, roi.y);
      }

      await videoSource.add(timestamp, dur);

      if (duration > 0 && onProgress) {
        onProgress(Math.min(0.95, timestamp / duration));
      }
    }

    videoSource.close();

    // Copy audio packets if audio track exists
    if (audioSource && audioTrack) {
      try {
        const offset = firstTimestamp ?? 0;
        const aSink = new EncodedPacketSink(audioTrack);
        let isFirstAudio = true;
        let lastAudioTs = -1;

        for await (const packet of aSink.packets()) {
          if (this.isCancelled) break;
          let newTs = packet.timestamp - offset;
          if (newTs < 0) continue;
          if (newTs <= lastAudioTs) newTs = lastAudioTs + 1e-6;
          lastAudioTs = newTs;

          let outPacket = packet;
          if (newTs !== packet.timestamp && typeof packet.clone === 'function') {
            outPacket = packet.clone({ timestamp: newTs });
          }

          await audioSource.add(
            outPacket,
            isFirstAudio && audioDecoderConfig ? { decoderConfig: audioDecoderConfig } : undefined
          );
          isFirstAudio = false;
        }
      } catch (err) {
        console.warn('Audio passthrough encountered warning:', err);
      } finally {
        audioSource.close();
      }
    }

    await output.finalize();
    input.dispose?.();

    if (!target.buffer) {
      throw new Error('Video processing produced no output buffer.');
    }

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    onProgress?.(1.0);

    return {
      blob,
      url: URL.createObjectURL(blob),
      ext: 'mp4',
      mime: 'video/mp4',
      width,
      height,
      duration: duration || 0,
      cleanedSize: blob.size,
      originalSize: file.size,
      audioPassthrough,
      watermarkBox: wm,
    };
  }
}
