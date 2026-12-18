import { describe, it, expect } from 'vitest';
import {
  calculateAlphaMap,
  removeWatermark,
  delogoRegion,
  inpaintStarMask,
  suppressWatermarkEdgeHalo,
  getWatermarkInfo,
  getAdaptiveImagePreset,
  resolveBox,
  getRoi,
} from '../src/watermark/watermarkEngine';
import {
  getVeoWatermark,
  getVeo3TextWatermark,
  resolveVideoWatermarkBox,
} from '../src/watermark/videoWatermarkEngine';
import { computeLaMaCropBox, LAMA_INPUT_SIZE } from '../src/watermark/lamaInpainter';

describe('Gemini Watermark Remover Engine', () => {
  describe('calculateAlphaMap', () => {
    it('computes normalized alpha values from max RGB channel', () => {
      // 2x2 mock background capture
      const rawData = new Uint8ClampedArray([
        255, 0, 0, 255,      // max 255 -> 1.0
        0, 128, 0, 255,      // max 128 -> ~0.502
        0, 0, 0, 255,        // max 0 -> 0.0
        64, 64, 64, 255,     // max 64 -> ~0.251
      ]);
      const mockImageData = {
        width: 2,
        height: 2,
        data: rawData,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      const alphaMap = calculateAlphaMap(mockImageData);
      expect(alphaMap.length).toBe(4);
      expect(alphaMap[0]).toBeCloseTo(1.0, 3);
      expect(alphaMap[1]).toBeCloseTo(128 / 255, 3);
      expect(alphaMap[2]).toBe(0.0);
      expect(alphaMap[3]).toBeCloseTo(64 / 255, 3);
    });
  });

  describe('removeWatermark (Inverse Alpha Compositing)', () => {
    it('mathematically reconstructs original pixel: original = (observed - watermark * alpha) / (1 - alpha)', () => {
      // Test scenario:
      // Original pixel = 100
      // Logo = 255 (white logo)
      // Alpha = 0.4
      // Observed = Original * (1 - Alpha) + Logo * Alpha
      // Observed = 100 * 0.6 + 255 * 0.4 = 60 + 102 = 162
      const observed = 162;
      const alpha = 0.4;

      const mockData = new Uint8ClampedArray([observed, observed, observed, 255]);
      const mockImageData = {
        width: 1,
        height: 1,
        data: mockData,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      const alphaMap = new Float32Array([alpha]);

      removeWatermark(mockImageData, alphaMap, { x: 0, y: 0, width: 1, height: 1 });

      // Unblended value should exactly equal original 100
      expect(mockImageData.data[0]).toBe(100);
      expect(mockImageData.data[1]).toBe(100);
      expect(mockImageData.data[2]).toBe(100);
      expect(mockImageData.data[3]).toBe(255); // Alpha channel untouched
    });

    it('skips pixels below ALPHA_THRESHOLD', () => {
      const mockData = new Uint8ClampedArray([150, 150, 150, 255]);
      const mockImageData = {
        width: 1,
        height: 1,
        data: mockData,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      const alphaMap = new Float32Array([0.001]); // Below ALPHA_THRESHOLD (0.002)

      removeWatermark(mockImageData, alphaMap, { x: 0, y: 0, width: 1, height: 1 });

      // Value should remain completely unchanged
      expect(mockImageData.data[0]).toBe(150);
    });

    it('prevents division by zero when alpha is close to 1 by capping at MAX_ALPHA', () => {
      const mockData = new Uint8ClampedArray([250, 250, 250, 255]);
      const mockImageData = {
        width: 1,
        height: 1,
        data: mockData,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      const alphaMap = new Float32Array([1.0]); // Full opacity

      removeWatermark(mockImageData, alphaMap, { x: 0, y: 0, width: 1, height: 1 });

      // Must not be NaN or Infinity, must be clamped to valid byte [0, 255]
      expect(Number.isFinite(mockImageData.data[0])).toBe(true);
      expect(mockImageData.data[0]).toBeGreaterThanOrEqual(0);
      expect(mockImageData.data[0]).toBeLessThanOrEqual(255);
    });

    it('clamps output color channels to [0, 255] when observed values are clipped', () => {
      const mockData = new Uint8ClampedArray([255, 10, 10, 255]);
      const mockImageData = {
        width: 1,
        height: 1,
        data: mockData,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      const alphaMap = new Float32Array([0.8]);

      removeWatermark(mockImageData, alphaMap, { x: 0, y: 0, width: 1, height: 1 });

      expect(mockImageData.data[0]).toBeLessThanOrEqual(255);
      expect(mockImageData.data[1]).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Watermark Geometry & Presets', () => {
    it('computes correct baseline corner geometry for 1536x1536 standard size', () => {
      const info = getWatermarkInfo(1536, 1536);
      expect(info.size).toBe(96);
      // Margin = 64, x = 1536 - 64 - 96 = 1376
      expect(info.x).toBe(1376);
      expect(info.y).toBe(1376);
    });

    it('computes adaptive preset for new Gemini 2.0 layout', () => {
      const preset = getAdaptiveImagePreset('new', 1536, 1536);
      expect(preset.gain).toBe(0.6);
      expect(preset.offsetX).toBe(-128);
      expect(preset.offsetY).toBe(-128);
    });

    it('computes classic corner preset', () => {
      const preset = getAdaptiveImagePreset('classic', 1536, 1536);
      expect(preset.gain).toBe(1.0);
      expect(preset.offsetX).toBe(0);
      expect(preset.offsetY).toBe(0);
    });

    it('resolves box with tuner offsets', () => {
      const base = { size: 96, x: 1376, y: 1376, width: 96, height: 96 };
      const resolved = resolveBox(base, 1536, 1536, {
        offsetX: -20,
        offsetY: -30,
        sizeScale: 1.1,
      });

      expect(resolved.x).toBe(1356);
      expect(resolved.y).toBe(1346);
      expect(resolved.size).toBe(Math.round(96 * 1.1));
    });

    it('calculates ROI with safety padding', () => {
      const wm = { size: 96, x: 1376, y: 1376, width: 96, height: 96 };
      const roi = getRoi(1536, 1536, wm);
      expect(roi.x).toBeLessThan(wm.x);
      expect(roi.y).toBeLessThan(wm.y);
      expect(roi.width).toBeGreaterThan(wm.width);
      expect(roi.height).toBeGreaterThan(wm.height);
    });

    it('computes Google Veo video watermark geometry', () => {
      const veoWm = getVeoWatermark(1920, 1080);
      expect(veoWm.size).toBe(72);
      // 1080p standard inset: 144px from right and bottom edges
      expect(veoWm.x).toBe(1920 - 144 - 72);
      expect(veoWm.y).toBe(1080 - 144 - 72);
    });

    it('computes calibrated Veo 3 rectangular text watermark geometry for 720p and 1080p', () => {
      const veo3_720 = getVeo3TextWatermark(1280, 720);
      expect(veo3_720.width).toBe(96);
      expect(veo3_720.height).toBe(38);
      expect(veo3_720.x).toBe(1280 - 22 - 96);
      expect(veo3_720.y).toBe(720 - 20 - 38);

      const veo3_1080 = getVeo3TextWatermark(1920, 1080);
      expect(veo3_1080.width).toBe(144);
      expect(veo3_1080.height).toBe(57);

      const resolved = resolveVideoWatermarkBox(1280, 720, {
        mode: 'delogo',
        widthScale: 1.25,
        heightScale: 1.0,
        offsetX: -10,
        offsetY: -5,
      });
      expect(resolved.width).toBe(120);
      expect(resolved.height).toBe(38);
      expect(resolved.x).toBe(veo3_720.x - 10);
      expect(resolved.y).toBe(veo3_720.y - 5);
    });
  });

  describe('delogoRegion (Veo 3 Rectangular Text Watermark Removal)', () => {
    it('reconstructs solid background cleanly and leaves pixels outside the box untouched', () => {
      const w = 20;
      const h = 20;
      const data = new Uint8ClampedArray(w * h * 4);
      // Fill entire image with uniform blue-gray background (40, 80, 120)
      for (let i = 0; i < w * h; i++) {
        data[i * 4] = 40;
        data[i * 4 + 1] = 80;
        data[i * 4 + 2] = 120;
        data[i * 4 + 3] = 255;
      }
      // Stamp bright white "Veo" watermark inside box (5, 6, 10x6)
      for (let y = 6; y < 12; y++) {
        for (let x = 5; x < 15; x++) {
          const idx = (y * w + x) * 4;
          data[idx] = 245;
          data[idx + 1] = 245;
          data[idx + 2] = 245;
        }
      }
      // Mark an outside sentinel pixel at (1, 1)
      const sentinelIdx = (1 * w + 1) * 4;
      data[sentinelIdx] = 199;
      data[sentinelIdx + 1] = 77;
      data[sentinelIdx + 2] = 33;

      const mockImageData = {
        width: w,
        height: h,
        data,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      delogoRegion(mockImageData, { x: 5, y: 6, width: 10, height: 6 }, 0);

      // Center of watermark box must be reconstructed back to exact background (40, 80, 120)
      const centerIdx = (9 * w + 10) * 4;
      expect(data[centerIdx]).toBe(40);
      expect(data[centerIdx + 1]).toBe(80);
      expect(data[centerIdx + 2]).toBe(120);

      // Outside sentinel pixel must be 100% untouched
      expect(data[sentinelIdx]).toBe(199);
      expect(data[sentinelIdx + 1]).toBe(77);
      expect(data[sentinelIdx + 2]).toBe(33);
    });
  });

  describe('suppressWatermarkEdgeHalo (Boundary Ring Dissolution)', () => {
    it('dissolves dark 1px bevel halos on the alpha transition boundary while preserving interior & exterior', () => {
      const w = 24;
      const h = 24;
      const data = new Uint8ClampedArray(w * h * 4);
      const alpha = new Float32Array(w * h);

      // Uniform bright studio background (225, 225, 225)
      for (let i = 0; i < w * h; i++) {
        data[i * 4] = 225;
        data[i * 4 + 1] = 225;
        data[i * 4 + 2] = 225;
        data[i * 4 + 3] = 255;
      }

      // Create an alpha mask for a square star-like region (8..15, 8..15)
      for (let y = 8; y <= 15; y++) {
        for (let x = 8; x <= 15; x++) {
          alpha[y * w + x] = 0.6;
        }
      }

      // Inject a dark 1px bevel outline (RGB 140) right on the bottom boundary (y=15, x=9..14)
      for (let x = 9; x <= 14; x++) {
        const idx = (15 * w + x) * 4;
        data[idx] = 140;
        data[idx + 1] = 140;
        data[idx + 2] = 140;
      }

      // Mark an untouched outside sentinel at (2, 2)
      const extIdx = (2 * w + 2) * 4;
      data[extIdx] = 50;
      data[extIdx + 1] = 60;
      data[extIdx + 2] = 70;

      const mockImageData = {
        width: w,
        height: h,
        data,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      suppressWatermarkEdgeHalo(mockImageData, alpha);

      // The dark 140 halo at (12, 15) should be dissolved back close to 225 (> 215)
      const haloIdx = (15 * w + 12) * 4;
      expect(data[haloIdx]).toBeGreaterThan(215);
      expect(data[haloIdx + 1]).toBeGreaterThan(215);
      expect(data[haloIdx + 2]).toBeGreaterThan(215);

      // Exterior pixel must remain 100% untouched
      expect(data[extIdx]).toBe(50);
      expect(data[extIdx + 1]).toBe(60);
      expect(data[extIdx + 2]).toBe(70);
    });
  });

  describe('inpaintStarMask (SOR Harmonic Star-Contour Fill)', () => {
    it('completely removes a bright clipped star on a bright studio gradient with zero outline halo', () => {
      const w = 32;
      const h = 32;
      const data = new Uint8ClampedArray(w * h * 4);
      const alpha = new Float32Array(w * h);

      // Realistic bright studio backdrop with subtle horizontal lighting gradient (210..235)
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const val = Math.round(210 + (x / w) * 25);
          const p = (y * w + x) * 4;
          data[p] = val;
          data[p + 1] = val;
          data[p + 2] = val;
          data[p + 3] = 255;
        }
      }

      // Stamp a clipped bright white 4-point star (RGB 255) + 1px dark JPEG ringing halo (RGB 180)
      const cx = 16;
      const cy = 16;
      for (let y = 8; y <= 24; y++) {
        for (let x = 8; x <= 24; x++) {
          const dx = Math.abs(x - cx);
          const dy = Math.abs(y - cy);
          const starDist = Math.pow(dx, 0.7) + Math.pow(dy, 0.7);
          if (starDist <= 5.2) {
            alpha[y * w + x] = 0.55;
            const p = (y * w + x) * 4;
            data[p] = 255;
            data[p + 1] = 255;
            data[p + 2] = 255;
          } else if (starDist <= 6.0) {
            // Simulate 1px JPEG ringing right outside the star
            const p = (y * w + x) * 4;
            data[p] = 180;
            data[p + 1] = 180;
            data[p + 2] = 180;
          }
        }
      }

      const mockImageData = {
        width: w,
        height: h,
        data,
        colorSpace: 'srgb',
      } as unknown as ImageData;

      inpaintStarMask(mockImageData, alpha, 2);

      // Center of star (16, 16) expected gradient value = Math.round(210 + 16/32 * 25) = 223
      const centerP = (16 * w + 16) * 4;
      expect(Math.abs(data[centerP] - 223)).toBeLessThanOrEqual(4);

      // Former JPEG ringing ring must also be smooth (no dark 180 outline remaining!)
      let minValInStarBox = 255;
      for (let y = 8; y <= 24; y++) {
        for (let x = 8; x <= 24; x++) {
          minValInStarBox = Math.min(minValInStarBox, data[(y * w + x) * 4]);
        }
      }
      expect(minValInStarBox).toBeGreaterThanOrEqual(210);
    });
  });

  describe('computeLaMaCropBox (512x512 Native-Resolution Crop Geometry)', () => {
    it('centers a 512x512 crop around a corner watermark on 4K images without exceeding bounds', () => {
      const wm = { x: 3680, y: 2040, width: 120, height: 48, size: 120 };
      const geom = computeLaMaCropBox(3840, 2160, wm, 6);

      expect(geom.cropW).toBe(LAMA_INPUT_SIZE);
      expect(geom.cropH).toBe(LAMA_INPUT_SIZE);
      expect(geom.cropX).toBe(3840 - LAMA_INPUT_SIZE);
      expect(geom.cropY).toBe(2160 - LAMA_INPUT_SIZE);
      expect(geom.maskX).toBeGreaterThanOrEqual(0);
      expect(geom.maskY).toBeGreaterThanOrEqual(0);
      expect(geom.maskX + geom.maskW).toBeLessThanOrEqual(geom.cropW);
      expect(geom.maskY + geom.maskH).toBeLessThanOrEqual(geom.cropH);
    });

    it('clamps crop cleanly for small images (< 512px)', () => {
      const wm = { x: 200, y: 200, width: 48, height: 48, size: 48 };
      const geom = computeLaMaCropBox(320, 320, wm, 6);

      expect(geom.cropX).toBe(0);
      expect(geom.cropY).toBe(0);
      expect(geom.cropW).toBe(320);
      expect(geom.cropH).toBe(320);
    });
  });
});
