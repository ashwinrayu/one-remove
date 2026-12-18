import { WatermarkBox } from '../types';

export const LAMA_MODEL_URL =
  'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx';
export const LAMA_CACHE_NAME = 'one-remove-lama-onnx-v1';
export const LAMA_INPUT_SIZE = 512;

export interface LaMaProgress {
  stage: 'checking-cache' | 'downloading' | 'initializing' | 'inferring' | 'ready';
  percent: number; // 0 to 100
  detail: string;
}

export interface LaMaCropGeometry {
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  maskX: number;
  maskY: number;
  maskW: number;
  maskH: number;
}

/**
 * Computes an optimal square crop centered around the watermark box so LaMa runs at
 * native 1:1 resolution (up to 512x512) without downscaling the full image.
 */
export function computeLaMaCropBox(
  mediaWidth: number,
  mediaHeight: number,
  wm: WatermarkBox,
  padPx: number = 6
): LaMaCropGeometry {
  const mx0 = Math.max(0, wm.x - padPx);
  const my0 = Math.max(0, wm.y - padPx);
  const mx1 = Math.min(mediaWidth, wm.x + wm.width + padPx);
  const my1 = Math.min(mediaHeight, wm.y + wm.height + padPx);
  const maskW = Math.max(8, mx1 - mx0);
  const maskH = Math.max(8, my1 - my0);

  // Target 512x512 crop (or smaller if image dimension < 512, or larger if watermark > 420px)
  const needed = Math.max(LAMA_INPUT_SIZE, Math.max(maskW, maskH) + 64);
  const cropW = Math.min(mediaWidth, needed);
  const cropH = Math.min(mediaHeight, needed);

  const centerX = mx0 + maskW / 2;
  const centerY = my0 + maskH / 2;

  const cropX = Math.max(0, Math.min(mediaWidth - cropW, Math.round(centerX - cropW / 2)));
  const cropY = Math.max(0, Math.min(mediaHeight - cropH, Math.round(centerY - cropH / 2)));

  return {
    cropX,
    cropY,
    cropW,
    cropH,
    maskX: mx0 - cropX,
    maskY: my0 - cropY,
    maskW,
    maskH,
  };
}

/**
 * Checks whether the LaMa ONNX model weights are already cached locally in CacheStorage.
 */
export async function isLaMaModelCached(): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(LAMA_CACHE_NAME);
    const match = await cache.match(LAMA_MODEL_URL);
    return Boolean(match);
  } catch {
    return false;
  }
}

/**
 * Downloads the LaMa ONNX model with real streaming progress and caches it locally in CacheStorage.
 */
async function fetchModelBytesWithCache(
  onProgress?: (p: LaMaProgress) => void
): Promise<Uint8Array> {
  onProgress?.({
    stage: 'checking-cache',
    percent: 2,
    detail: 'Checking local browser cache for LaMa AI model...',
  });

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(LAMA_CACHE_NAME);
      const cached = await cache.match(LAMA_MODEL_URL);
      if (cached) {
        const buf = await cached.arrayBuffer();
        if (buf.byteLength > 10_000_000) {
          onProgress?.({
            stage: 'initializing',
            percent: 75,
            detail: 'Loaded LaMa model from local cache. Initializing runtime...',
          });
          return new Uint8Array(buf);
        }
      }
    } catch {
      // CacheStorage unavailable (e.g. private browsing) — continue with direct fetch
    }
  }

  const response = await fetch(LAMA_MODEL_URL, { mode: 'cors' });
  if (!response.ok) {
    throw new Error(`Failed to download LaMa AI model (HTTP ${response.status}).`);
  }

  const totalBytes = parseInt(response.headers.get('content-length') || '0', 10) || 208_044_816;
  const reader = response.body?.getReader();

  let bytes: Uint8Array;
  if (!reader) {
    bytes = new Uint8Array(await response.arrayBuffer());
  } else {
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const mbDone = (received / (1024 * 1024)).toFixed(1);
        const mbTotal = (totalBytes / (1024 * 1024)).toFixed(0);
        const pct = Math.min(72, Math.round((received / totalBytes) * 70) + 2);
        onProgress?.({
          stage: 'downloading',
          percent: pct,
          detail: `Downloading LaMa ONNX model (${mbDone} / ${mbTotal} MB) — cached locally after first run`,
        });
      }
    }

    bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }

  // Persist to CacheStorage in the background so future sessions are instant & offline
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(LAMA_CACHE_NAME);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await cache.put(
        LAMA_MODEL_URL,
        new Response(copy.buffer, {
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      );
    } catch {
      // Ignore quota errors if device storage is low
    }
  }

  return bytes;
}

class LaMaInpainterSingleton {
  private ort: typeof import('onnxruntime-web') | null = null;
  private session: import('onnxruntime-web').InferenceSession | null = null;
  private provider: 'webgpu' | 'wasm' = 'wasm';
  private initPromise: Promise<void> | null = null;

  public isReady(): boolean {
    return this.session !== null;
  }

  public getProvider(): 'webgpu' | 'wasm' {
    return this.provider;
  }

  public async ensureLoaded(onProgress?: (p: LaMaProgress) => void): Promise<void> {
    if (this.session) {
      onProgress?.({ stage: 'ready', percent: 100, detail: `LaMa ready (${this.provider.toUpperCase()})` });
      return;
    }
    if (this.initPromise) {
      await this.initPromise;
      return;
    }

    this.initPromise = (async () => {
      try {
        const modelBytes = await fetchModelBytesWithCache(onProgress);

        onProgress?.({
          stage: 'initializing',
          percent: 82,
          detail: 'Initializing ONNX Runtime (WebGPU / WASM)...',
        });

        const ort = await import('onnxruntime-web');
        this.ort = ort;

        // Point to self-hosted WASM binaries copied into /ort/
        ort.env.wasm.wasmPaths = '/ort/';
        ort.env.wasm.numThreads =
          typeof self !== 'undefined' && (self as any).crossOriginIsolated ? 4 : 1;

        const hasWebGpu = typeof navigator !== 'undefined' && 'gpu' in navigator;

        if (hasWebGpu) {
          try {
            this.session = await ort.InferenceSession.create(modelBytes, {
              executionProviders: ['webgpu'],
            });
            this.provider = 'webgpu';
          } catch {
            this.session = null;
          }
        }

        if (!this.session) {
          this.session = await ort.InferenceSession.create(modelBytes, {
            executionProviders: ['wasm'],
          });
          this.provider = 'wasm';
        }

        onProgress?.({
          stage: 'ready',
          percent: 100,
          detail: `LaMa neural inpainter ready (${this.provider.toUpperCase()})`,
        });
      } catch (err) {
        this.initPromise = null;
        throw err;
      }
    })();

    await this.initPromise;
  }

  /**
   * Runs LaMa neural inpainting on a native-resolution 512x512 crop around `wm`,
   * then composites ONLY the masked watermark region back onto `ctx` with a smooth
   * 3px cosine feather — preserving 100% original pixels everywhere else.
   */
  public async inpaintCanvas(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    wm: WatermarkBox,
    onProgress?: (p: LaMaProgress) => void
  ): Promise<void> {
    await this.ensureLoaded(onProgress);
    if (!this.session || !this.ort) {
      throw new Error('LaMa ONNX session is not initialized.');
    }

    onProgress?.({
      stage: 'inferring',
      percent: 90,
      detail: `Running LaMa neural inpainting (${this.provider.toUpperCase()})...`,
    });

    const geom = computeLaMaCropBox(width, height, wm, 6);

    // 1. Draw the native crop into a 512x512 working canvas
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = LAMA_INPUT_SIZE;
    cropCanvas.height = LAMA_INPUT_SIZE;
    const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
    if (!cropCtx) throw new Error('Canvas 2D context unavailable.');

    cropCtx.imageSmoothingEnabled = true;
    cropCtx.imageSmoothingQuality = 'high';
    cropCtx.drawImage(
      ctx.canvas,
      geom.cropX,
      geom.cropY,
      geom.cropW,
      geom.cropH,
      0,
      0,
      LAMA_INPUT_SIZE,
      LAMA_INPUT_SIZE
    );

    const cropData = cropCtx.getImageData(0, 0, LAMA_INPUT_SIZE, LAMA_INPUT_SIZE).data;

    // 2. Build CHW float32 image tensor [1, 3, 512, 512] in [0, 1] and binary mask [1, 1, 512, 512]
    const area = LAMA_INPUT_SIZE * LAMA_INPUT_SIZE;
    const imgTensorData = new Float32Array(3 * area);
    const maskTensorData = new Float32Array(area);

    const scaleX = LAMA_INPUT_SIZE / geom.cropW;
    const scaleY = LAMA_INPUT_SIZE / geom.cropH;
    const mX0 = Math.max(0, Math.floor(geom.maskX * scaleX));
    const mY0 = Math.max(0, Math.floor(geom.maskY * scaleY));
    const mX1 = Math.min(LAMA_INPUT_SIZE, Math.ceil((geom.maskX + geom.maskW) * scaleX));
    const mY1 = Math.min(LAMA_INPUT_SIZE, Math.ceil((geom.maskY + geom.maskH) * scaleY));

    for (let y = 0; y < LAMA_INPUT_SIZE; y++) {
      const inY = y >= mY0 && y < mY1;
      for (let x = 0; x < LAMA_INPUT_SIZE; x++) {
        const idx = y * LAMA_INPUT_SIZE + x;
        const p = idx * 4;
        imgTensorData[idx] = cropData[p] / 255.0;
        imgTensorData[area + idx] = cropData[p + 1] / 255.0;
        imgTensorData[2 * area + idx] = cropData[p + 2] / 255.0;
        if (inY && x >= mX0 && x < mX1) {
          maskTensorData[idx] = 1.0;
        }
      }
    }

    const imageTensor = new this.ort.Tensor('float32', imgTensorData, [
      1,
      3,
      LAMA_INPUT_SIZE,
      LAMA_INPUT_SIZE,
    ]);
    const maskTensor = new this.ort.Tensor('float32', maskTensorData, [
      1,
      1,
      LAMA_INPUT_SIZE,
      LAMA_INPUT_SIZE,
    ]);

    const feeds: Record<string, import('onnxruntime-web').Tensor> = {};
    const inputNames = this.session.inputNames;
    feeds[inputNames[0] || 'image'] = imageTensor;
    feeds[inputNames[1] || 'mask'] = maskTensor;

    const results = await this.session.run(feeds);
    const outName = this.session.outputNames[0] || 'output';
    const outTensor = results[outName];
    const outData = outTensor.data as Float32Array;

    // 3. Reconstruct 512x512 output RGBA image
    const outCanvas = document.createElement('canvas');
    outCanvas.width = LAMA_INPUT_SIZE;
    outCanvas.height = LAMA_INPUT_SIZE;
    const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    if (!outCtx) throw new Error('Output canvas 2D context unavailable.');

    const outImgData = outCtx.createImageData(LAMA_INPUT_SIZE, LAMA_INPUT_SIZE);
    const od = outImgData.data;

    // Auto-detect if output is [0..1] or [0..255] (Carve/LaMa-ONNX outputs [0..255])
    let maxSample = 0;
    for (let i = 0; i < Math.min(4096, outData.length); i += 17) {
      if (outData[i] > maxSample) maxSample = outData[i];
    }
    const outScale = maxSample <= 1.5 ? 255.0 : 1.0;

    for (let i = 0; i < area; i++) {
      const p = i * 4;
      od[p] = Math.max(0, Math.min(255, Math.round(outData[i] * outScale)));
      od[p + 1] = Math.max(0, Math.min(255, Math.round(outData[area + i] * outScale)));
      od[p + 2] = Math.max(0, Math.min(255, Math.round(outData[2 * area + i] * outScale)));
      od[p + 3] = 255;
    }
    outCtx.putImageData(outImgData, 0, 0);

    // 4. Resample back to exact native crop dimensions & composite ONLY the masked box with 3px feather
    const resampledCanvas = document.createElement('canvas');
    resampledCanvas.width = geom.cropW;
    resampledCanvas.height = geom.cropH;
    const resampledCtx = resampledCanvas.getContext('2d', { willReadFrequently: true })!;
    resampledCtx.imageSmoothingEnabled = true;
    resampledCtx.imageSmoothingQuality = 'high';
    resampledCtx.drawImage(outCanvas, 0, 0, geom.cropW, geom.cropH);

    const inpaintedPixels = resampledCtx.getImageData(
      geom.maskX,
      geom.maskY,
      geom.maskW,
      geom.maskH
    );
    const origPixels = ctx.getImageData(
      geom.cropX + geom.maskX,
      geom.cropY + geom.maskY,
      geom.maskW,
      geom.maskH
    );

    const feather = 3;
    const bw = geom.maskW;
    const bh = geom.maskH;
    const dst = origPixels.data;
    const src = inpaintedPixels.data;

    for (let r = 0; r < bh; r++) {
      const dTop = r + 1;
      const dBot = bh - r;
      for (let c = 0; c < bw; c++) {
        const dLeft = c + 1;
        const dRight = bw - c;
        const edgeDist = Math.min(dTop, dBot, dLeft, dRight);
        const p = (r * bw + c) * 4;

        if (edgeDist <= feather) {
          const t = 0.5 - 0.5 * Math.cos((Math.PI * edgeDist) / (feather + 1));
          dst[p] = Math.round(dst[p] * (1 - t) + src[p] * t);
          dst[p + 1] = Math.round(dst[p + 1] * (1 - t) + src[p + 1] * t);
          dst[p + 2] = Math.round(dst[p + 2] * (1 - t) + src[p + 2] * t);
        } else {
          dst[p] = src[p];
          dst[p + 1] = src[p + 1];
          dst[p + 2] = src[p + 2];
        }
      }
    }

    ctx.putImageData(origPixels, geom.cropX + geom.maskX, geom.cropY + geom.maskY);

    // Explicitly dispose ONNX tensors to keep GPU/WASM memory flat
    imageTensor.dispose?.();
    maskTensor.dispose?.();
    outTensor.dispose?.();

    onProgress?.({
      stage: 'ready',
      percent: 100,
      detail: `LaMa AI inpainting complete (${this.provider.toUpperCase()})`,
    });
  }
}

export const lamaInpainter = new LaMaInpainterSingleton();
