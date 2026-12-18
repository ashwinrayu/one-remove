import { BG_48_BASE64, BG_96_BASE64 } from './assets';
import {
  WatermarkBox,
  WatermarkCandidateMatch,
  WatermarkPresetKey,
  WatermarkTunerOptions,
} from '../types';

export const ALPHA_THRESHOLD = 0.002;
export const MAX_ALPHA = 0.99;
export const LOGO_VALUE = 255;

export const DEFAULT_IMG_OPTIONS: WatermarkTunerOptions = {
  mode: 'alpha',
  gain: 1.0,
  offsetX: 0,
  offsetY: 0,
  sizeScale: 1.0,
  subX: 0,
  subY: 0,
  haloCleanup: true,
};

export const CLASSIC_IMG_OPTIONS: WatermarkTunerOptions = {
  mode: 'alpha',
  gain: 1.0,
  offsetX: 0,
  offsetY: 0,
  sizeScale: 1.0,
  subX: 0,
  subY: 0,
  haloCleanup: true,
};

/**
 * Calculates raw alpha transparency map from a calibrated background capture image
 */
export function calculateAlphaMap(bgCaptureImageData: ImageData): Float32Array {
  const { width, height, data } = bgCaptureImageData;
  const alphaMap = new Float32Array(width * height);
  for (let i = 0; i < alphaMap.length; i++) {
    const idx = i * 4;
    alphaMap[i] = Math.max(data[idx], data[idx + 1], data[idx + 2]) / 255.0;
  }
  return alphaMap;
}

/**
 * Reverses alpha compositing pixel-by-pixel:
 * observed = original * (1 - alpha) + watermark * alpha
 * original = (observed - watermark * alpha) / (1 - alpha)
 *
 * Also repairs bright clipped pixels (observed >= 253 on bright white studio backgrounds)
 * where inverse alpha mathematically loses information, by interpolating from unclipped
 * neighbors inside the ROI.
 */
export function removeWatermark(
  imageData: ImageData,
  alphaMap: Float32Array,
  position: { x: number; y: number; width: number; height: number },
  options: { alphaGain?: number } = {}
): void {
  const { x, y, width, height } = position;
  const gain = Number.isFinite(options.alphaGain) && options.alphaGain! > 0 ? options.alphaGain! : 1;
  const clippedCoords: Array<{ row: number; col: number }> = [];

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const imgIdx = ((y + row) * imageData.width + (x + col)) * 4;
      const alphaIdx = row * width + col;

      let alpha = alphaMap[alphaIdx] * gain;
      if (alpha < ALPHA_THRESHOLD) continue;
      alpha = Math.min(alpha, MAX_ALPHA);

      const rObs = imageData.data[imgIdx];
      const gObs = imageData.data[imgIdx + 1];
      const bObs = imageData.data[imgIdx + 2];

      // Track clipped bright pixels where watermark pushed channel to saturation (>=254)
      if (alpha > 0.12 && rObs >= 254 && gObs >= 254 && bObs >= 254) {
        clippedCoords.push({ row, col });
      }

      for (let c = 0; c < 3; c++) {
        const watermarked = imageData.data[imgIdx + c];
        const original = (watermarked - alpha * LOGO_VALUE) / (1.0 - alpha);
        imageData.data[imgIdx + c] = Math.max(0, Math.min(255, Math.round(original)));
      }
    }
  }

  // Repair saturated/clipped bright pixels from nearest unclipped neighbors
  if (clippedCoords.length > 0 && width >= 5 && height >= 5) {
    const isClipped = new Uint8Array(width * height);
    for (const pt of clippedCoords) {
      isClipped[pt.row * width + pt.col] = 1;
    }
    const snap = new Uint8ClampedArray(imageData.data);
    for (const pt of clippedCoords) {
      let sR = 0;
      let sG = 0;
      let sB = 0;
      let sW = 0;
      for (let dy = -4; dy <= 4; dy++) {
        const nr = pt.row + dy;
        if (nr < 0 || nr >= height) continue;
        for (let dx = -4; dx <= 4; dx++) {
          const nc = pt.col + dx;
          if (nc < 0 || nc >= width || isClipped[nr * width + nc]) continue;
          const w = 1 / (dx * dx + dy * dy);
          const p = ((y + nr) * imageData.width + (x + nc)) * 4;
          sR += snap[p] * w;
          sG += snap[p + 1] * w;
          sB += snap[p + 2] * w;
          sW += w;
        }
      }
      if (sW > 0) {
        const p = ((y + pt.row) * imageData.width + (x + pt.col)) * 4;
        imageData.data[p] = Math.round(sR / sW);
        imageData.data[p + 1] = Math.round(sG / sW);
        imageData.data[p + 2] = Math.round(sB / sW);
      }
    }
  }
}

/**
 * Dissolves residual 1-2px dark/bright bevel halos along the watermark's steep alpha
 * transition boundary (caused by JPEG 4:2:0 ringing, sRGB rounding, or sub-pixel shift).
 *
 * Operates ONLY on pixels where the alpha mask has a strong edge gradient; pixels in
 * the clean interior and outside the mask are never blurred or modified.
 */
export function suppressWatermarkEdgeHalo(
  imageData: ImageData,
  alphaMap: Float32Array
): void {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;

  // Identify thin edge-halo pixels strictly on the steep alpha transition ring
  const edgeWeight = new Float32Array(w * h);
  let hasEdgePixels = false;

  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      const idx = r * w + c;
      const gx = alphaMap[idx + 1] - alphaMap[idx - 1];
      const gy = alphaMap[(r + 1) * w + c] - alphaMap[(r - 1) * w + c];
      const g = Math.sqrt(gx * gx + gy * gy);

      // Steep alpha boundary ring (where bevel/JPEG ringing occurs)
      if (g > 0.045) {
        edgeWeight[idx] = Math.min(1, (g - 0.045) / 0.14);
        hasEdgePixels = true;
      }
    }
  }

  if (!hasEdgePixels) return;

  // Snapshot current unblended pixels so we sample clean interior + exterior neighbors
  const src = new Uint8ClampedArray(data);
  const radius = 3;

  for (let r = radius; r < h - radius; r++) {
    for (let c = radius; c < w - radius; c++) {
      const idx = r * w + c;
      const ew = edgeWeight[idx];
      if (ew <= 0.01) continue;

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumW = 0;

      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = (r + dy) * w + (c + dx);
          // Only sample from clean non-halo pixels (clean exterior or clean unblended interior)
          const nClean = 1 - edgeWeight[nIdx];
          if (nClean < 0.65) continue;

          const dist2 = dx * dx + dy * dy;
          const weight = nClean / dist2;
          const p = nIdx * 4;
          sumR += src[p] * weight;
          sumG += src[p + 1] * weight;
          sumB += src[p + 2] * weight;
          sumW += weight;
        }
      }

      if (sumW > 0) {
        const p = idx * 4;
        const estR = sumR / sumW;
        const estG = sumG / sumW;
        const estB = sumB / sumW;
        // Blend smoothly according to edge strength
        const blend = Math.min(0.95, ew * 0.95);
        data[p] = Math.max(0, Math.min(255, Math.round(src[p] * (1 - blend) + estR * blend)));
        data[p + 1] = Math.max(0, Math.min(255, Math.round(src[p + 1] * (1 - blend) + estG * blend)));
        data[p + 2] = Math.max(0, Math.min(255, Math.round(src[p + 2] * (1 - blend) + estB * blend)));
      }
    }
  }
}

/**
 * High-accuracy star-contour Harmonic Inpainting (Successive Over-Relaxation solving ∇²U = 0)
 * strictly inside the dilated watermark star silhouette.
 *
 * Unlike rectangular delogo, ~70% of pixels in the bounding box are untouched.
 * Unlike brittle inverse-alpha, this produces ZERO dark/bright bevel outlines even on
 * JPEG-compressed, bright/clipped (255), or slightly resized Gemini 2.0/2.5/Imagen images,
 * and transfers subtle matching film grain from the clean perimeter ring.
 */
export function inpaintStarMask(
  imageData: ImageData,
  alphaMap: Float32Array,
  dilatePx: number = 2
): void {
  const w = imageData.width;
  const h = imageData.height;
  const data = imageData.data;

  // 1. Build tight binary mask of the star silhouette
  const baseMask = new Uint8Array(w * h);
  let rawCount = 0;
  for (let i = 0; i < w * h; i++) {
    if (alphaMap[i] > 0.03) {
      baseMask[i] = 1;
      rawCount++;
    }
  }
  if (rawCount === 0) return;

  // 2. Dilate mask by dilatePx (e.g. 2px) so 100% of JPEG edge ringing around the star is enclosed
  const mask = new Uint8Array(baseMask);
  const d = Math.max(0, Math.min(5, Math.round(dilatePx)));
  if (d > 0) {
    for (let r = 1; r < h - 1; r++) {
      for (let c = 1; c < w - 1; c++) {
        if (baseMask[r * w + c] === 0) continue;
        const r0 = Math.max(1, r - d);
        const r1 = Math.min(h - 2, r + d);
        const c0 = Math.max(1, c - d);
        const c1 = Math.min(w - 2, c + d);
        for (let nr = r0; nr <= r1; nr++) {
          const dr = nr - r;
          for (let nc = c0; nc <= c1; nc++) {
            const dc = nc - c;
            if (dr * dr + dc * dc <= d * d + 1) {
              mask[nr * w + nc] = 1;
            }
          }
        }
      }
    }
  }

  // 3. Collect masked pixel indices and compute mean + grain std of the clean perimeter ring
  const maskedIndices: number[] = [];
  let ringSumR = 0;
  let ringSumG = 0;
  let ringSumB = 0;
  let ringCount = 0;
  let ringLumSum = 0;
  let ringLumSqSum = 0;

  for (let r = 1; r < h - 1; r++) {
    for (let c = 1; c < w - 1; c++) {
      const idx = r * w + c;
      if (mask[idx] === 1) {
        maskedIndices.push(idx);
      } else if (
        mask[idx - 1] === 1 ||
        mask[idx + 1] === 1 ||
        mask[idx - w] === 1 ||
        mask[idx + w] === 1
      ) {
        const p = idx * 4;
        const rV = data[p];
        const gV = data[p + 1];
        const bV = data[p + 2];
        ringSumR += rV;
        ringSumG += gV;
        ringSumB += bV;
        const lum = 0.299 * rV + 0.587 * gV + 0.114 * bV;
        ringLumSum += lum;
        ringLumSqSum += lum * lum;
        ringCount++;
      }
    }
  }

  if (maskedIndices.length === 0 || ringCount === 0) return;

  const initR = ringSumR / ringCount;
  const initG = ringSumG / ringCount;
  const initB = ringSumB / ringCount;

  // Working float buffers for R, G, B
  const bufR = new Float32Array(w * h);
  const bufG = new Float32Array(w * h);
  const bufB = new Float32Array(w * h);

  for (let i = 0; i < w * h; i++) {
    if (mask[i] === 1) {
      bufR[i] = initR;
      bufG[i] = initG;
      bufB[i] = initB;
    } else {
      const p = i * 4;
      bufR[i] = data[p];
      bufG[i] = data[p + 1];
      bufB[i] = data[p + 2];
    }
  }

  // 4. Solve Laplace equation ∇²U = 0 with Successive Over-Relaxation (SOR, ω = 1.72)
  const omega = 1.72;
  const invOmega = 1 - omega;
  const iterations = 55;
  const mLen = maskedIndices.length;

  for (let iter = 0; iter < iterations; iter++) {
    for (let k = 0; k < mLen; k++) {
      const idx = maskedIndices[k];
      const avgR = (bufR[idx - 1] + bufR[idx + 1] + bufR[idx - w] + bufR[idx + w]) * 0.25;
      const avgG = (bufG[idx - 1] + bufG[idx + 1] + bufG[idx - w] + bufG[idx + w]) * 0.25;
      const avgB = (bufB[idx - 1] + bufB[idx + 1] + bufB[idx - w] + bufB[idx + w]) * 0.25;

      bufR[idx] = invOmega * bufR[idx] + omega * avgR;
      bufG[idx] = invOmega * bufG[idx] + omega * avgG;
      bufB[idx] = invOmega * bufB[idx] + omega * avgB;
    }
  }

  // 5. Exemplar texture transfer: for each masked pixel, blend a small patch residual
  // from the best-matching clean neighborhood patch so textured surfaces stay crisp instead of smudgy
  const ringMeanLum = ringLumSum / ringCount;
  const ringVar = Math.max(0, ringLumSqSum / ringCount - ringMeanLum * ringMeanLum);
  const hasTexture = ringVar > 16;

  if (hasTexture && w >= 16 && h >= 16) {
    // Collect candidate clean source centers immediately around the star
    const sources: Array<{ r: number; c: number; rV: number; gV: number; bV: number }> = [];
    for (let r = 2; r < h - 2; r += 2) {
      for (let c = 2; c < w - 2; c += 2) {
        const idx = r * w + c;
        if (mask[idx] === 1) continue;
        // Ensure 5x5 neighborhood around source is completely clean
        if (
          mask[idx - 2] ||
          mask[idx + 2] ||
          mask[idx - 2 * w] ||
          mask[idx + 2 * w]
        ) {
          continue;
        }
        const p = idx * 4;
        sources.push({ r, c, rV: data[p], gV: data[p + 1], bV: data[p + 2] });
      }
    }

    if (sources.length > 0) {
      // Precompute high-frequency texture residual of the clean image (pixel - 5x5 local mean)
      const texR = new Float32Array(w * h);
      const texG = new Float32Array(w * h);
      const texB = new Float32Array(w * h);
      for (let r = 2; r < h - 2; r++) {
        for (let c = 2; c < w - 2; c++) {
          const idx = r * w + c;
          if (mask[idx] === 1) continue;
          let mR = 0;
          let mG = 0;
          let mB = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const p = ((r + dy) * w + (c + dx)) * 4;
              mR += data[p];
              mG += data[p + 1];
              mB += data[p + 2];
            }
          }
          const p = idx * 4;
          texR[idx] = data[p] - mR / 25;
          texG[idx] = data[p + 1] - mG / 25;
          texB[idx] = data[p + 2] - mB / 25;
        }
      }

      // Transfer coherent texture from the color-closest clean source patch
      for (let k = 0; k < mLen; k++) {
        const idx = maskedIndices[k];
        const r = Math.floor(idx / w);
        const c = idx - r * w;
        const tR = bufR[idx];
        const tG = bufG[idx];
        const tB = bufB[idx];

        let bestSrc = sources[0];
        let bestDist = Number.POSITIVE_INFINITY;
        for (let s = 0; s < sources.length; s++) {
          const sc = sources[s];
          const dr = sc.rV - tR;
          const dg = sc.gV - tG;
          const db = sc.bV - tB;
          const dist = dr * dr + dg * dg + db * db;
          if (dist < bestDist) {
            bestDist = dist;
            bestSrc = sc;
          }
        }

        // Offset smoothly by (r, c) mod 5 so adjacent pixels inherit coherent 2D texture
        const sr = Math.max(2, Math.min(h - 3, bestSrc.r + ((r - bestSrc.r) % 3)));
        const sc = Math.max(2, Math.min(w - 3, bestSrc.c + ((c - bestSrc.c) % 3)));
        const sIdx = sr * w + sc;
        const p = idx * 4;
        data[p] = Math.max(0, Math.min(255, Math.round(tR + texR[sIdx] * 0.75)));
        data[p + 1] = Math.max(0, Math.min(255, Math.round(tG + texG[sIdx] * 0.75)));
        data[p + 2] = Math.max(0, Math.min(255, Math.round(tB + texB[sIdx] * 0.75)));
      }
      return;
    }
  }

  // Fallback for smooth studio backgrounds: subtle matching film grain (capped at ±2.5)
  const grainAmp = Math.min(2.5, Math.sqrt(ringVar) * 0.15);

  // 6. Write reconstructed pixels back strictly inside the dilated star mask
  for (let k = 0; k < mLen; k++) {
    const idx = maskedIndices[k];
    const p = idx * 4;
    let grain = 0;
    if (grainAmp > 0.35) {
      const hash = Math.sin(idx * 12.9898 + 78.233) * 43758.5453;
      grain = ((hash - Math.floor(hash)) * 2 - 1) * grainAmp;
    }
    data[p] = Math.max(0, Math.min(255, Math.round(bufR[idx] + grain)));
    data[p + 1] = Math.max(0, Math.min(255, Math.round(bufG[idx] + grain)));
    data[p + 2] = Math.max(0, Math.min(255, Math.round(bufB[idx] + grain)));
  }
}

/**
 * Computes standard baseline corner watermark geometry for a given width and height
 */
export function getWatermarkInfo(width: number, height: number): WatermarkBox {
  const minDim = Math.min(width, height);
  const ratio = minDim / 1536;
  const size = Math.max(16, Math.round(96 * ratio));
  const margin = Math.max(8, Math.round(64 * ratio));

  return {
    size,
    x: Math.max(0, width - margin - size),
    y: Math.max(0, height - margin - size),
    width: size,
    height: size,
  };
}

/**
 * Returns Region of Interest with safety padding around watermark
 */
export function getRoi(
  width: number,
  height: number,
  wm: WatermarkBox
): { x: number; y: number; width: number; height: number } {
  const pad = Math.round(wm.size * 0.6);
  const rx = Math.max(0, Math.min(width - 1, wm.x - pad));
  const ry = Math.max(0, Math.min(height - 1, wm.y - pad));
  const rw = Math.max(1, Math.min(width - rx, wm.width + pad * 2));
  const rh = Math.max(1, Math.min(height - ry, wm.height + pad * 2));
  return { x: rx, y: ry, width: rw, height: rh };
}

/**
 * Removes a rectangular visible watermark (such as the Veo 3 "Veo" text wordmark)
 * using boundary-interpolated delogo reconstruction (similar to FFmpeg's delogo filter).
 *
 * Samples a 2px ring immediately outside the box to suppress H.264/JPEG block noise,
 * interpolates interior pixels via inverse-distance weighting from all four edges,
 * and applies cosine feathering on the perimeter so no hard seam is visible.
 * Pixels strictly outside the box are never modified.
 */
export function delogoRegion(
  imageData: ImageData,
  box: { x: number; y: number; width: number; height: number },
  featherPx: number = 2
): void {
  const imgW = imageData.width;
  const imgH = imageData.height;
  const data = imageData.data;

  // Clamp box strictly inside [1, imgW - 2] x [1, imgH - 2] so border ring is valid
  const x0 = Math.max(1, Math.min(imgW - 2, Math.round(box.x)));
  const y0 = Math.max(1, Math.min(imgH - 2, Math.round(box.y)));
  const bw = Math.max(2, Math.min(imgW - 1 - x0, Math.round(box.width)));
  const bh = Math.max(2, Math.min(imgH - 1 - y0, Math.round(box.height)));

  const x1 = x0 + bw - 1;
  const y1 = y0 + bh - 1;

  // Pre-sample smoothed boundary strips (averaging 2px outward when available)
  const topR = new Float32Array(bw);
  const topG = new Float32Array(bw);
  const topB = new Float32Array(bw);
  const botR = new Float32Array(bw);
  const botG = new Float32Array(bw);
  const botB = new Float32Array(bw);

  const topY1 = Math.max(0, y0 - 1);
  const topY2 = Math.max(0, y0 - 2);
  const botY1 = Math.min(imgH - 1, y1 + 1);
  const botY2 = Math.min(imgH - 1, y1 + 2);

  for (let col = 0; col < bw; col++) {
    const gx = x0 + col;
    const t1 = (topY1 * imgW + gx) * 4;
    const t2 = (topY2 * imgW + gx) * 4;
    topR[col] = (data[t1] + data[t2]) * 0.5;
    topG[col] = (data[t1 + 1] + data[t2 + 1]) * 0.5;
    topB[col] = (data[t1 + 2] + data[t2 + 2]) * 0.5;

    const b1 = (botY1 * imgW + gx) * 4;
    const b2 = (botY2 * imgW + gx) * 4;
    botR[col] = (data[b1] + data[b2]) * 0.5;
    botG[col] = (data[b1 + 1] + data[b2 + 1]) * 0.5;
    botB[col] = (data[b1 + 2] + data[b2 + 2]) * 0.5;
  }

  const leftR = new Float32Array(bh);
  const leftG = new Float32Array(bh);
  const leftB = new Float32Array(bh);
  const rightR = new Float32Array(bh);
  const rightG = new Float32Array(bh);
  const rightB = new Float32Array(bh);

  const leftX1 = Math.max(0, x0 - 1);
  const leftX2 = Math.max(0, x0 - 2);
  const rightX1 = Math.min(imgW - 1, x1 + 1);
  const rightX2 = Math.min(imgW - 1, x1 + 2);

  for (let row = 0; row < bh; row++) {
    const gy = y0 + row;
    const l1 = (gy * imgW + leftX1) * 4;
    const l2 = (gy * imgW + leftX2) * 4;
    leftR[row] = (data[l1] + data[l2]) * 0.5;
    leftG[row] = (data[l1 + 1] + data[l2 + 1]) * 0.5;
    leftB[row] = (data[l1 + 2] + data[l2 + 2]) * 0.5;

    const r1 = (gy * imgW + rightX1) * 4;
    const r2 = (gy * imgW + rightX2) * 4;
    rightR[row] = (data[r1] + data[r2]) * 0.5;
    rightG[row] = (data[r1 + 1] + data[r2 + 1]) * 0.5;
    rightB[row] = (data[r1 + 2] + data[r2 + 2]) * 0.5;
  }

  const band = Math.max(0, Math.min(Math.floor(Math.min(bw, bh) / 3), Math.round(featherPx)));

  // Pre-compute high-frequency grain/texture residual from the clean strip above/below
  // so textured/grainy surfaces don't look artificially smooth after delogo
  const topTexR = new Float32Array(bw);
  const topTexG = new Float32Array(bw);
  const topTexB = new Float32Array(bw);
  for (let col = 0; col < bw; col++) {
    const cL = Math.max(0, col - 2);
    const cR = Math.min(bw - 1, col + 2);
    let mR = 0;
    let mG = 0;
    let mB = 0;
    const cnt = cR - cL + 1;
    for (let k = cL; k <= cR; k++) {
      mR += topR[k];
      mG += topG[k];
      mB += topB[k];
    }
    topTexR[col] = (topR[col] - mR / cnt) * 0.6;
    topTexG[col] = (topG[col] - mG / cnt) * 0.6;
    topTexB[col] = (topB[col] - mB / cnt) * 0.6;
  }

  for (let row = 0; row < bh; row++) {
    const gy = y0 + row;
    const dTop = row + 1;
    const dBot = bh - row;
    const wTop = 1 / (dTop * dTop);
    const wBot = 1 / (dBot * dBot);

    for (let col = 0; col < bw; col++) {
      const gx = x0 + col;
      const dLeft = col + 1;
      const dRight = bw - col;
      const wLeft = 1 / (dLeft * dLeft);
      const wRight = 1 / (dRight * dRight);

      const wSum = wTop + wBot + wLeft + wRight;
      // Add subtle mirrored high-frequency surface texture to match surrounding film grain
      const texCol = (col + row * 3) % bw;
      const estR =
        (topR[col] * wTop + botR[col] * wBot + leftR[row] * wLeft + rightR[row] * wRight) / wSum +
        topTexR[texCol];
      const estG =
        (topG[col] * wTop + botG[col] * wBot + leftG[row] * wLeft + rightG[row] * wRight) / wSum +
        topTexG[texCol];
      const estB =
        (topB[col] * wTop + botB[col] * wBot + leftB[row] * wLeft + rightB[row] * wRight) / wSum +
        topTexB[texCol];

      const idx = (gy * imgW + gx) * 4;

      if (band > 0) {
        const edgeDist = Math.min(dTop, dBot, dLeft, dRight);
        if (edgeDist <= band) {
          // Smooth cosine blend on the outer feather band
          const t = 0.5 - 0.5 * Math.cos((Math.PI * edgeDist) / (band + 1));
          data[idx] = Math.max(0, Math.min(255, Math.round(data[idx] * (1 - t) + estR * t)));
          data[idx + 1] = Math.max(
            0,
            Math.min(255, Math.round(data[idx + 1] * (1 - t) + estG * t))
          );
          data[idx + 2] = Math.max(
            0,
            Math.min(255, Math.round(data[idx + 2] * (1 - t) + estB * t))
          );
          continue;
        }
      }

      data[idx] = Math.max(0, Math.min(255, Math.round(estR)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(estG)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(estB)));
    }
  }
}

/**
 * Resolves final watermark box applying tuner offsets and scaling
 * Supports both square (sparkle) and rectangular (Veo 3 text) boxes.
 */
export function resolveBox(
  base: WatermarkBox,
  width: number,
  height: number,
  opts: Partial<WatermarkTunerOptions> = {}
): WatermarkBox {
  const sizeScale = opts.sizeScale || 1;
  const wScale = (opts.widthScale ?? 1) * sizeScale;
  const hScale = (opts.heightScale ?? 1) * sizeScale;

  const baseW = base.width || base.size;
  const baseH = base.height || base.size;

  const boxW = Math.max(1, Math.min(width, Math.max(8, Math.round(baseW * wScale))));
  const boxH = Math.max(1, Math.min(height, Math.max(8, Math.round(baseH * hScale))));
  const size = Math.max(boxW, boxH);

  const x = Math.max(0, Math.min(base.x + Math.round(opts.offsetX || 0), width - boxW));
  const y = Math.max(0, Math.min(base.y + Math.round(opts.offsetY || 0), height - boxH));
  return { size, x, y, width: boxW, height: boxH };
}

/**
 * Builds interpolated alpha map aligned to ROI, supporting sub-pixel (subX, subY) positioning
 */
export function buildAlpha(
  bgImg: CanvasImageSource,
  roi: { x: number; y: number; width: number; height: number },
  wm: WatermarkBox,
  gain: number = 1,
  subX: number = 0,
  subY: number = 0
): Float32Array {
  const count = roi.width * roi.height;
  const alphaMap = new Float32Array(count);
  const pad = 1;
  const offX = wm.x - roi.x - pad;
  const offY = wm.y - roi.y - pad;

  const canvasSize = wm.size + pad * 2;
  const c = document.createElement('canvas');
  c.width = canvasSize;
  c.height = canvasSize;
  const cx = c.getContext('2d', { willReadFrequently: true });
  if (!cx) return alphaMap;

  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bgImg, pad + subX, pad + subY, wm.size, wm.size);
  const data = cx.getImageData(0, 0, canvasSize, canvasSize).data;

  for (let row = 0; row < canvasSize; row++) {
    for (let col = 0; col < canvasSize; col++) {
      const ri = (offY + row) * roi.width + (offX + col);
      if (ri < 0 || ri >= count) continue;
      const o = (row * canvasSize + col) * 4;
      // Zero out <5/255 JPEG exterior noise WITHOUT distorting true interior alpha (128/255 = 0.502)
      const raw = Math.max(data[o], data[o + 1], data[o + 2]);
      const a = raw >= 5 ? (raw / 255) * gain : 0;
      alphaMap[ri] = a > 0 ? Math.min(a, MAX_ALPHA) : 0;
    }
  }

  return alphaMap;
}

/**
 * Computes adaptive tuner preset for given image dimensions
 */
export function getAdaptiveImagePreset(
  presetKey: WatermarkPresetKey,
  width: number = 1536,
  height: number = 1536
): WatermarkTunerOptions {
  if (presetKey === 'classic') {
    return { gain: 1.0, offsetX: 0, offsetY: 0, sizeScale: 1.0 };
  }
  const minDim = Math.min(width, height || width);
  const scaleRatio = Math.max(0.25, Math.min(1.5, minDim / 1536));
  const adaptiveOffset = Math.round(-128 * scaleRatio);
  return {
    gain: 0.6,
    offsetX: adaptiveOffset,
    offsetY: adaptiveOffset,
    sizeScale: 1.0,
  };
}

// ─────────────────────────────────────────────────────────────
// Watermark Detection & Template Matching
// ─────────────────────────────────────────────────────────────

interface AlphaTemplate {
  alphas: Float32Array;
  gradMag: Float32Array;
  size: number;
}

const templateCache = new Map<number, AlphaTemplate>();

function getAlphaTemplateData(bgImg: CanvasImageSource, size: number): AlphaTemplate {
  if (templateCache.has(size)) {
    return templateCache.get(size)!;
  }

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const cx = c.getContext('2d', { willReadFrequently: true });
  if (!cx) {
    const empty = { alphas: new Float32Array(size * size), gradMag: new Float32Array(size * size), size };
    return empty;
  }

  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(bgImg, 0, 0, size, size);
  const raw = cx.getImageData(0, 0, size, size).data;

  const alphas = new Float32Array(size * size);
  for (let i = 0; i < alphas.length; i++) {
    const o = i * 4;
    const rawVal = Math.max(raw[o], raw[o + 1], raw[o + 2]);
    alphas[i] = rawVal >= 5 ? rawVal / 255.0 : 0;
  }

  const gradMag = new Float32Array(size * size);
  for (let r = 1; r < size - 1; r++) {
    for (let col = 1; col < size - 1; col++) {
      const idx = r * size + col;
      const gx = alphas[idx + 1] - alphas[idx - 1];
      const gy = alphas[(r + 1) * size + col] - alphas[(r - 1) * size + col];
      gradMag[idx] = Math.sqrt(gx * gx + gy * gy);
    }
  }

  const template = { alphas, gradMag, size };
  templateCache.set(size, template);
  return template;
}

function evaluateCandidateMatch(
  imageData: ImageData,
  width: number,
  height: number,
  bgImg: CanvasImageSource,
  box: { x: number; y: number; size: number }
): { score: number; variance: number } {
  const { x, y, size } = box;
  if (x < 0 || y < 0 || x + size > width || y + size > height || size <= 0) {
    return { score: -1, variance: 0 };
  }

  const template = getAlphaTemplateData(bgImg, size);
  const { alphas, gradMag } = template;

  let sumL = 0,
    sumA = 0;
  let sumL2 = 0,
    sumA2 = 0;
  let sumLA = 0;

  let sumInvL = 0;
  let sumInvL2 = 0;
  let sumInvLA = 0;

  let sumG = 0,
    sumGA = 0;
  let sumG2 = 0,
    sumGA2 = 0;
  let sumGGA = 0;

  let n = 0;
  let nGrad = 0;

  const step = size > 80 ? 2 : 1;

  for (let r = 0; r < size; r += step) {
    const imgRow = y + r;
    for (let col = 0; col < size; col += step) {
      const imgCol = x + col;
      const imgIdx = (imgRow * width + imgCol) * 4;
      const alphaIdx = r * size + col;

      const rVal = imageData.data[imgIdx];
      const gVal = imageData.data[imgIdx + 1];
      const bVal = imageData.data[imgIdx + 2];
      const lum = 0.299 * rVal + 0.587 * gVal + 0.114 * bVal;
      const invLum = 255.0 - lum;
      const alpha = alphas[alphaIdx];

      sumL += lum;
      sumA += alpha;
      sumL2 += lum * lum;
      sumA2 += alpha * alpha;
      sumLA += lum * alpha;

      sumInvL += invLum;
      sumInvL2 += invLum * invLum;
      sumInvLA += invLum * alpha;
      n++;

      // Gradient edge analysis
      if (
        r > 0 &&
        r < size - 1 &&
        col > 0 &&
        col < size - 1 &&
        imgRow > 0 &&
        imgRow < height - 1 &&
        imgCol > 0 &&
        imgCol < width - 1
      ) {
        const leftIdx = (imgRow * width + (imgCol - 1)) * 4;
        const rightIdx = (imgRow * width + (imgCol + 1)) * 4;
        const upIdx = ((imgRow - 1) * width + imgCol) * 4;
        const downIdx = ((imgRow + 1) * width + imgCol) * 4;

        const lumLeft = 0.299 * imageData.data[leftIdx] + 0.587 * imageData.data[leftIdx + 1] + 0.114 * imageData.data[leftIdx + 2];
        const lumRight = 0.299 * imageData.data[rightIdx] + 0.587 * imageData.data[rightIdx + 1] + 0.114 * imageData.data[rightIdx + 2];
        const lumUp = 0.299 * imageData.data[upIdx] + 0.587 * imageData.data[upIdx + 1] + 0.114 * imageData.data[upIdx + 2];
        const lumDown = 0.299 * imageData.data[downIdx] + 0.587 * imageData.data[downIdx + 1] + 0.114 * imageData.data[downIdx + 2];

        const gx = lumRight - lumLeft;
        const gy = lumDown - lumUp;
        const imgGrad = Math.sqrt(gx * gx + gy * gy);
        const aGrad = gradMag[alphaIdx];

        sumG += imgGrad;
        sumGA += aGrad;
        sumG2 += imgGrad * imgGrad;
        sumGA2 += aGrad * aGrad;
        sumGGA += imgGrad * aGrad;
        nGrad++;
      }
    }
  }

  if (n === 0) return { score: -1, variance: 0 };

  const meanL = sumL / n;
  const meanA = sumA / n;
  const varL = Math.max(0, sumL2 / n - meanL * meanL);
  const varA = Math.max(0, sumA2 / n - meanA * meanA);

  if (varA <= 0.0001) return { score: 0, variance: varL };

  // White polarity NCC
  let nccWhite = 0;
  if (varL > 0.5) {
    const covLA = sumLA / n - meanL * meanA;
    nccWhite = covLA / Math.sqrt(varL * varA);
  }

  // Dark polarity NCC (for bright white backgrounds)
  let nccDark = 0;
  const meanInvL = sumInvL / n;
  const varInvL = Math.max(0, sumInvL2 / n - meanInvL * meanInvL);
  if (varInvL > 0.5 && meanL > 160) {
    const covInvLA = sumInvLA / n - meanInvL * meanA;
    nccDark = covInvLA / Math.sqrt(varInvL * varA);
  }

  const nccLum = Math.max(nccWhite, nccDark);

  // Gradient edge NCC
  let nccGrad = 0;
  if (nGrad > 10) {
    const meanG = sumG / nGrad;
    const meanGA = sumGA / nGrad;
    const varG = Math.max(0, sumG2 / nGrad - meanG * meanG);
    const varGA = Math.max(0, sumGA2 / nGrad - meanGA * meanGA);
    if (varG > 0.5 && varGA > 0.0001) {
      const covGGA = sumGGA / nGrad - meanG * meanGA;
      nccGrad = Math.max(0, covGGA / Math.sqrt(varG * varGA));
    }
  }

  let fusedScore = nccLum * 0.65 + nccGrad * 0.35;
  if (varL < 20) {
    fusedScore = Math.max(fusedScore, nccLum * 0.4 + nccGrad * 0.6);
  }

  return { score: Math.max(0, fusedScore), variance: varL };
}

/**
 * Searches image for watermark candidate and computes detection confidence
 */
export function detectWatermarkCandidate(
  imageData: ImageData,
  width: number,
  height: number,
  bgImg: CanvasImageSource
): WatermarkCandidateMatch {
  const minDim = Math.min(width, height);
  const baseRatio = minDim / 1536;
  const base = getWatermarkInfo(width, height);

  // Candidate layouts covering official Gemini/Imagen fixed-pixel specs AND adaptive/inset variants:
  // 1) Official Gemini standard: 48x48 @ 32px margin (when width <= 1024 || height <= 1024)
  // 2) Official Gemini hi-res:   96x96 @ 64px margin (when width > 1024 && height > 1024)
  // 3) Proportional corner:      scaled size @ 64 * (minDim/1536) margin
  // 4) Adaptive inset:           scaled size @ 192 * (minDim/1536) margin
  const fixedSize = width > 1024 && height > 1024 ? 96 : 48;
  const fixedMargin = width > 1024 && height > 1024 ? 64 : 32;

  const layoutFamilies = [
    {
      presetKey: 'classic' as WatermarkPresetKey,
      name: 'Gemini Official Standard',
      baseSize: fixedSize,
      calcPos: (s: number) => ({
        x: Math.max(0, width - fixedMargin - s),
        y: Math.max(0, height - fixedMargin - s),
      }),
      gain: 1.0,
      prior: 1.08,
    },
    {
      presetKey: 'classic' as WatermarkPresetKey,
      name: 'Classic Corner (Adaptive)',
      baseSize: base.size,
      calcPos: (s: number) => {
        const m = Math.max(8, Math.round(64 * baseRatio));
        return { x: Math.max(0, width - m - s), y: Math.max(0, height - m - s) };
      },
      gain: 1.0,
      prior: 1.04,
    },
    {
      presetKey: 'new' as WatermarkPresetKey,
      name: 'Gemini & Nano Banana (Adaptive Inset)',
      baseSize: base.size,
      calcPos: (s: number) => {
        const m = Math.max(8, Math.round(192 * baseRatio));
        return { x: Math.max(0, width - m - s), y: Math.max(0, height - m - s) };
      },
      gain: 0.65,
      prior: 1.02,
    },
  ];

  const scalePyramid = [0.75, 0.9, 1.0, 1.1, 1.25];
  let bestScore = -1;
  let bestMatch: any = null;

  for (const layout of layoutFamilies) {
    for (const scale of scalePyramid) {
      const s = Math.max(16, Math.min(Math.round(layout.baseSize * scale), minDim - 8));
      const pos = layout.calcPos(s);
      const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, {
        x: pos.x,
        y: pos.y,
        size: s,
      });
      const weightedScore = score * layout.prior;

      if (weightedScore > bestScore) {
        bestScore = weightedScore;
        bestMatch = { layout, size: s, scale, x: pos.x, y: pos.y, rawScore: score, score: weightedScore };
      }
    }
  }

  // Stage 1b: If preset layouts didn't get a strong lock (< 0.55), scan the bottom-right corner quadrant
  // so cropped, resized, portrait, or non-standard Gemini images are still detected accurately
  if (!bestMatch || bestMatch.rawScore < 0.55) {
    const scanW = Math.min(width, Math.max(160, Math.round(width * 0.28)));
    const scanH = Math.min(height, Math.max(160, Math.round(height * 0.28)));
    const startX = Math.max(0, width - scanW);
    const startY = Math.max(0, height - scanH);
    const candidateSizes = Array.from(
      new Set(
        [
          Math.round(minDim * 0.045),
          Math.round(minDim * 0.0625),
          Math.round(minDim * 0.085),
          48,
          64,
          96,
        ].filter((s) => s >= 20 && s <= Math.min(scanW, scanH) - 4)
      )
    );

    for (const s of candidateSizes) {
      const step = Math.max(8, Math.round(s * 0.25));
      for (let sy = startY; sy <= height - s - 4; sy += step) {
        for (let sx = startX; sx <= width - s - 4; sx += step) {
          const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, {
            x: sx,
            y: sy,
            size: s,
          });
          if (score > (bestMatch?.rawScore ?? -1)) {
            bestScore = score;
            bestMatch = {
              layout: layoutFamilies[0],
              size: s,
              scale: s / base.size,
              x: sx,
              y: sy,
              rawScore: score,
              score,
            };
          }
        }
      }
    }
  }

  // Stage 2: Coarse-to-fine local (x, y) refinement to hit exact pixel alignment
  if (bestMatch && bestMatch.rawScore >= 0.12) {
    let rx = bestMatch.x;
    let ry = bestMatch.y;
    let rScore = bestMatch.rawScore;

    // Coarse pass: ±16px step 4
    for (let dy = -16; dy <= 16; dy += 4) {
      for (let dx = -16; dx <= 16; dx += 4) {
        const nx = bestMatch.x + dx;
        const ny = bestMatch.y + dy;
        const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, {
          x: nx,
          y: ny,
          size: bestMatch.size,
        });
        if (score > rScore) {
          rScore = score;
          rx = nx;
          ry = ny;
        }
      }
    }

    // Fine pass: ±4px step 1
    const baseFineX = rx;
    const baseFineY = ry;
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const nx = baseFineX + dx;
        const ny = baseFineY + dy;
        const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, {
          x: nx,
          y: ny,
          size: bestMatch.size,
        });
        if (score > rScore) {
          rScore = score;
          rx = nx;
          ry = ny;
        }
      }
    }

    bestMatch.x = rx;
    bestMatch.y = ry;
    bestMatch.rawScore = rScore;
    bestScore = rScore * bestMatch.layout.prior;
  }

  // Stage 3: Joint (x, y, size, gain, subX, subY) edge-energy minimization
  let optimalGain = bestMatch ? bestMatch.layout.gain : 1.0;
  let optimalSubX = 0;
  let optimalSubY = 0;

  if (bestMatch && bestMatch.rawScore >= 0.15) {
    const computeEdgeEnergy = (
      cx: number,
      cy: number,
      sz: number,
      gain: number,
      subX: number = 0,
      subY: number = 0
    ): number => {
      if (cx < 1 || cy < 1 || cx + sz >= width - 1 || cy + sz >= height - 1 || sz < 12) {
        return Number.POSITIVE_INFINITY;
      }
      const tmpl = getAlphaTemplateData(bgImg, sz);
      const { alphas, gradMag } = tmpl;
      const data = imageData.data;

      // Unblend luminance into a tiny scratch buffer, bilinearly sampling alpha at (c - subX, r - subY)
      const u = new Float32Array(sz * sz);
      const hasSub = subX !== 0 || subY !== 0;

      for (let r = 0; r < sz; r++) {
        const imgRow = cy + r;
        const sr = hasSub ? r - subY : r;
        const r0 = Math.max(0, Math.min(sz - 1, Math.floor(sr)));
        const r1 = Math.max(0, Math.min(sz - 1, r0 + 1));
        const fr = hasSub ? Math.max(0, Math.min(1, sr - r0)) : 0;

        for (let c = 0; c < sz; c++) {
          const idx = r * sz + c;
          const imgIdx = (imgRow * width + (cx + c)) * 4;
          const lum = 0.299 * data[imgIdx] + 0.587 * data[imgIdx + 1] + 0.114 * data[imgIdx + 2];

          let rawA: number;
          if (!hasSub) {
            rawA = alphas[idx];
          } else {
            const sc = c - subX;
            const c0 = Math.max(0, Math.min(sz - 1, Math.floor(sc)));
            const c1 = Math.max(0, Math.min(sz - 1, c0 + 1));
            const fc = Math.max(0, Math.min(1, sc - c0));
            const a00 = alphas[r0 * sz + c0];
            const a10 = alphas[r0 * sz + c1];
            const a01 = alphas[r1 * sz + c0];
            const a11 = alphas[r1 * sz + c1];
            rawA = (a00 * (1 - fc) + a10 * fc) * (1 - fr) + (a01 * (1 - fc) + a11 * fc) * fr;
          }

          let a = rawA * gain;
          if (a >= ALPHA_THRESHOLD) {
            a = Math.min(a, MAX_ALPHA);
            u[idx] = Math.max(0, Math.min(255, (lum - a * LOGO_VALUE) / (1.0 - a)));
          } else {
            u[idx] = lum;
          }
        }
      }

      // Measure residual gradient energy weighted around the watermark's edge pixels
      let energy = 0;
      let weightSum = 0;
      for (let r = 1; r < sz - 1; r++) {
        for (let c = 1; c < sz - 1; c++) {
          const idx = r * sz + c;
          const w = gradMag[idx] + (alphas[idx] > 0.05 ? 0.08 : 0);
          if (w < 0.02) continue;
          const gx = u[idx + 1] - u[idx - 1];
          const gy = u[idx + sz] - u[idx - sz];
          energy += w * (gx * gx + gy * gy);
          weightSum += w;
        }
      }

      return weightSum > 0 ? energy / weightSum : Number.POSITIVE_INFINITY;
    };

    let bestX = bestMatch.x;
    let bestY = bestMatch.y;
    let bestS = bestMatch.size;
    let bestG = optimalGain;
    let bestSubX = 0;
    let bestSubY = 0;
    let bestEnergy = computeEdgeEnergy(bestX, bestY, bestS, bestG, 0, 0);

    // 3a. Refine size jointly with centered (x, y) shift
    const sizeDeltas = [-6, -4, -2, -1, 1, 2, 4, 6];
    for (const ds of sizeDeltas) {
      const candS = Math.max(16, Math.min(minDim - 8, bestS + ds));
      const shift = Math.round(-ds / 2);
      const e = computeEdgeEnergy(bestX + shift, bestY + shift, candS, bestG);
      if (e < bestEnergy) {
        bestEnergy = e;
        bestS = candS;
        bestX = bestX + shift;
        bestY = bestY + shift;
      }
    }

    // 3b. Refine gain (coarse then fine)
    for (const g of [0.5, 0.65, 0.8, 0.9, 1.0, 1.1, 1.2]) {
      const e = computeEdgeEnergy(bestX, bestY, bestS, g);
      if (e < bestEnergy) {
        bestEnergy = e;
        bestG = g;
      }
    }
    for (let dg = -0.1; dg <= 0.101; dg += 0.025) {
      const g = Math.max(0.2, Math.min(1.6, bestG + dg));
      const e = computeEdgeEnergy(bestX, bestY, bestS, g);
      if (e < bestEnergy) {
        bestEnergy = e;
        bestG = Math.round(g * 100) / 100;
      }
    }

    // 3c. Final 1px (x, y) polish at the optimal size & gain
    const fx = bestX;
    const fy = bestY;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const e = computeEdgeEnergy(fx + dx, fy + dy, bestS, bestG);
        if (e < bestEnergy) {
          bestEnergy = e;
          bestX = fx + dx;
          bestY = fy + dy;
        }
      }
    }

    // 3d. Sub-pixel (subX, subY) refinement in [-0.5, +0.5] at 0.125px precision
    for (let sy = -0.5; sy <= 0.501; sy += 0.25) {
      for (let sx = -0.5; sx <= 0.501; sx += 0.25) {
        const e = computeEdgeEnergy(bestX, bestY, bestS, bestG, sx, sy);
        if (e < bestEnergy) {
          bestEnergy = e;
          bestSubX = sx;
          bestSubY = sy;
        }
      }
    }
    const fineSubX = bestSubX;
    const fineSubY = bestSubY;
    for (let dy = -0.125; dy <= 0.126; dy += 0.125) {
      for (let dx = -0.125; dx <= 0.126; dx += 0.125) {
        const sx = Math.max(-0.5, Math.min(0.5, fineSubX + dx));
        const sy = Math.max(-0.5, Math.min(0.5, fineSubY + dy));
        const e = computeEdgeEnergy(bestX, bestY, bestS, bestG, sx, sy);
        if (e < bestEnergy) {
          bestEnergy = e;
          bestSubX = sx;
          bestSubY = sy;
        }
      }
    }

    bestMatch.x = bestX;
    bestMatch.y = bestY;
    bestMatch.size = bestS;
    optimalGain = bestG;
    optimalSubX = Math.round(bestSubX * 1000) / 1000;
    optimalSubY = Math.round(bestSubY * 1000) / 1000;
  }

  const confidence = Math.max(0, Math.min(1, bestMatch ? bestMatch.rawScore : 0));

  if (!bestMatch || confidence < 0.15) {
    // Fallback to official fixed-pixel corner so the magnifier still frames the real corner logo
    const fallbackOpts: WatermarkTunerOptions = {
      gain: 1.0,
      offsetX: Math.max(0, width - fixedMargin - fixedSize) - base.x,
      offsetY: Math.max(0, height - fixedMargin - fixedSize) - base.y,
      sizeScale: fixedSize / base.size,
    };
    const resolved = resolveBox(base, width, height, fallbackOpts);
    return {
      detected: false,
      confidence: Math.round(confidence * 100) / 100,
      score: bestScore,
      message: 'No clear watermark detected automatically. Please check or adjust position manually.',
      box: resolved,
      options: fallbackOpts,
    };
  }

  const box: WatermarkBox = {
    x: bestMatch.x,
    y: bestMatch.y,
    size: bestMatch.size,
    width: bestMatch.size,
    height: bestMatch.size,
  };

  const calculatedOffset: WatermarkTunerOptions = {
    mode: 'alpha',
    gain: optimalGain,
    offsetX: bestMatch.x - base.x,
    offsetY: bestMatch.y - base.y,
    sizeScale: bestMatch.size / base.size,
    subX: optimalSubX,
    subY: optimalSubY,
    haloCleanup: true,
  };

  return {
    detected: true,
    confidence: Math.round(confidence * 100) / 100,
    score: bestScore,
    message:
      confidence >= 0.4
        ? `Watermark detected (${Math.round(confidence * 100)}% match)`
        : `Possible watermark detected (${Math.round(confidence * 100)}% match). Verify alignment in preview.`,
    presetKey: bestMatch.layout.presetKey,
    box,
    options: calculatedOffset,
  };
}

/**
 * Coarse-to-fine template matcher specifically calibrated for Google Veo / Flow
 * 4-point sparkle watermarks across 720p, 1080p, 4K, and portrait resolutions.
 * Refines (x, y) to 1px precision so inverse alpha compositing does not ghost.
 */
export function detectVideoSparkleWatermark(
  imageData: ImageData,
  width: number,
  height: number,
  bgImg: CanvasImageSource
): WatermarkCandidateMatch {
  const minDim = Math.min(width, height);
  const baseSize = Math.max(24, Math.min(Math.round(minDim / 15), minDim - 16));

  // Standard Veo/Flow sparkle layouts:
  // 1) Standard Veo 3 / Flow inset: size = minDim/15 (48@720p, 72@1080p), margin = 2 * size (96@720p, 144@1080p)
  // 2) Compact Veo inset: margin = 1.5 * size (72@720p, 108@1080p)
  // 3) Tight corner sparkle: margin = 0.67 * size (32@720p, 48@1080p)
  const candidates: Array<{
    presetKey: WatermarkPresetKey;
    x: number;
    y: number;
    size: number;
    gain: number;
    prior: number;
  }> = [];

  const scaleFactors = [0.85, 1.0, 1.15];
  const marginMultipliers: Array<{ mult: number; presetKey: WatermarkPresetKey; gain: number; prior: number }> = [
    { mult: 2.0, presetKey: 'veo', gain: 0.65, prior: 1.06 },
    { mult: 1.5, presetKey: 'veo', gain: 0.65, prior: 1.04 },
    { mult: 0.67, presetKey: 'corner', gain: 0.75, prior: 1.0 },
  ];

  for (const m of marginMultipliers) {
    for (const sf of scaleFactors) {
      const s = Math.max(16, Math.min(Math.round(baseSize * sf), minDim - 16));
      const margin = Math.round(baseSize * m.mult);
      const cx = Math.max(0, width - margin - s);
      const cy = Math.max(0, height - margin - s);
      candidates.push({ presetKey: m.presetKey, x: cx, y: cy, size: s, gain: m.gain, prior: m.prior });
    }
  }

  let bestScore = -1;
  let best = candidates[0];

  for (const cand of candidates) {
    const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, cand);
    const weighted = score * cand.prior;
    if (weighted > bestScore) {
      bestScore = weighted;
      best = cand;
    }
  }

  // Stage 1b: If standard Veo/Flow presets didn't lock strongly (< 0.50), scan bottom-right quadrant
  if (bestScore < 0.5) {
    const scanW = Math.min(width, Math.max(160, Math.round(width * 0.28)));
    const scanH = Math.min(height, Math.max(160, Math.round(height * 0.28)));
    const startX = Math.max(0, width - scanW);
    const startY = Math.max(0, height - scanH);
    const sizes = Array.from(
      new Set([baseSize, 48, 64, 72, 96].filter((s) => s >= 20 && s <= Math.min(scanW, scanH) - 4))
    );
    for (const s of sizes) {
      const step = Math.max(8, Math.round(s * 0.25));
      for (let sy = startY; sy <= height - s - 4; sy += step) {
        for (let sx = startX; sx <= width - s - 4; sx += step) {
          const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, {
            x: sx,
            y: sy,
            size: s,
          });
          if (score > bestScore) {
            bestScore = score;
            best = { presetKey: 'veo', x: sx, y: sy, size: s, gain: 0.75, prior: 1.0 };
          }
        }
      }
    }
  }

  // Stage 2: Local coarse refinement (±12px, step 3) then fine refinement (±3px, step 1)
  let refinedX = best.x;
  let refinedY = best.y;
  let refinedS = best.size;
  let refinedRawScore = evaluateCandidateMatch(imageData, width, height, bgImg, {
    x: refinedX,
    y: refinedY,
    size: refinedS,
  }).score;

  if (refinedRawScore >= 0.12) {
    for (let dy = -12; dy <= 12; dy += 3) {
      for (let dx = -12; dx <= 12; dx += 3) {
        const nx = best.x + dx;
        const ny = best.y + dy;
        const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, {
          x: nx,
          y: ny,
          size: refinedS,
        });
        if (score > refinedRawScore) {
          refinedRawScore = score;
          refinedX = nx;
          refinedY = ny;
        }
      }
    }

    const baseFineX = refinedX;
    const baseFineY = refinedY;
    for (let dy = -3; dy <= 3; dy += 1) {
      for (let dx = -3; dx <= 3; dx += 1) {
        const nx = baseFineX + dx;
        const ny = baseFineY + dy;
        const { score } = evaluateCandidateMatch(imageData, width, height, bgImg, {
          x: nx,
          y: ny,
          size: refinedS,
        });
        if (score > refinedRawScore) {
          refinedRawScore = score;
          refinedX = nx;
          refinedY = ny;
        }
      }
    }
  }

  // Stage 3: Joint (x, y, size, gain, subX, subY) 0.125px edge-energy minimization for crisp video unblending
  let optimalGain = best.gain;
  let optimalSubX = 0;
  let optimalSubY = 0;

  if (refinedRawScore >= 0.22) {
    const computeVideoEdgeEnergy = (
      cx: number,
      cy: number,
      sz: number,
      gain: number,
      subX: number = 0,
      subY: number = 0
    ): number => {
      if (cx < 1 || cy < 1 || cx + sz >= width - 1 || cy + sz >= height - 1 || sz < 12) {
        return Number.POSITIVE_INFINITY;
      }
      const tmpl = getAlphaTemplateData(bgImg, sz);
      const { alphas, gradMag } = tmpl;
      const data = imageData.data;
      const u = new Float32Array(sz * sz);
      const hasSub = subX !== 0 || subY !== 0;

      for (let r = 0; r < sz; r++) {
        const imgRow = cy + r;
        const sr = hasSub ? r - subY : r;
        const r0 = Math.max(0, Math.min(sz - 1, Math.floor(sr)));
        const r1 = Math.max(0, Math.min(sz - 1, r0 + 1));
        const fr = hasSub ? Math.max(0, Math.min(1, sr - r0)) : 0;

        for (let c = 0; c < sz; c++) {
          const idx = r * sz + c;
          const imgIdx = (imgRow * width + (cx + c)) * 4;
          const lum = 0.299 * data[imgIdx] + 0.587 * data[imgIdx + 1] + 0.114 * data[imgIdx + 2];

          let rawA: number;
          if (!hasSub) {
            rawA = alphas[idx];
          } else {
            const sc = c - subX;
            const c0 = Math.max(0, Math.min(sz - 1, Math.floor(sc)));
            const c1 = Math.max(0, Math.min(sz - 1, c0 + 1));
            const fc = Math.max(0, Math.min(1, sc - c0));
            const a00 = alphas[r0 * sz + c0];
            const a10 = alphas[r0 * sz + c1];
            const a01 = alphas[r1 * sz + c0];
            const a11 = alphas[r1 * sz + c1];
            rawA = (a00 * (1 - fc) + a10 * fc) * (1 - fr) + (a01 * (1 - fc) + a11 * fc) * fr;
          }

          let a = rawA * gain;
          if (a >= ALPHA_THRESHOLD) {
            a = Math.min(a, MAX_ALPHA);
            u[idx] = Math.max(0, Math.min(255, (lum - a * LOGO_VALUE) / (1.0 - a)));
          } else {
            u[idx] = lum;
          }
        }
      }

      let energy = 0;
      let weightSum = 0;
      for (let r = 1; r < sz - 1; r++) {
        for (let c = 1; c < sz - 1; c++) {
          const idx = r * sz + c;
          const w = gradMag[idx] + (alphas[idx] > 0.05 ? 0.08 : 0);
          if (w < 0.02) continue;
          const gx = u[idx + 1] - u[idx - 1];
          const gy = u[idx + sz] - u[idx - sz];
          energy += w * (gx * gx + gy * gy);
          weightSum += w;
        }
      }
      return weightSum > 0 ? energy / weightSum : Number.POSITIVE_INFINITY;
    };

    let bestE = computeVideoEdgeEnergy(refinedX, refinedY, refinedS, optimalGain, 0, 0);

    for (const ds of [-4, -2, -1, 1, 2, 4]) {
      const candS = Math.max(16, Math.min(minDim - 8, refinedS + ds));
      const shift = Math.round(-ds / 2);
      const e = computeVideoEdgeEnergy(refinedX + shift, refinedY + shift, candS, optimalGain);
      if (e < bestE) {
        bestE = e;
        refinedS = candS;
        refinedX += shift;
        refinedY += shift;
      }
    }

    for (const g of [0.45, 0.6, 0.75, 0.9, 1.0, 1.15]) {
      const e = computeVideoEdgeEnergy(refinedX, refinedY, refinedS, g);
      if (e < bestE) {
        bestE = e;
        optimalGain = g;
      }
    }

    for (let sy = -0.5; sy <= 0.501; sy += 0.25) {
      for (let sx = -0.5; sx <= 0.501; sx += 0.25) {
        const e = computeVideoEdgeEnergy(refinedX, refinedY, refinedS, optimalGain, sx, sy);
        if (e < bestE) {
          bestE = e;
          optimalSubX = sx;
          optimalSubY = sy;
        }
      }
    }
    const baseSX = optimalSubX;
    const baseSY = optimalSubY;
    for (let dy = -0.125; dy <= 0.126; dy += 0.125) {
      for (let dx = -0.125; dx <= 0.126; dx += 0.125) {
        const sx = Math.max(-0.5, Math.min(0.5, baseSX + dx));
        const sy = Math.max(-0.5, Math.min(0.5, baseSY + dy));
        const e = computeVideoEdgeEnergy(refinedX, refinedY, refinedS, optimalGain, sx, sy);
        if (e < bestE) {
          bestE = e;
          optimalSubX = sx;
          optimalSubY = sy;
        }
      }
    }
  }

  const confidence = Math.max(0, Math.min(1, refinedRawScore));
  const box: WatermarkBox = {
    x: refinedX,
    y: refinedY,
    size: refinedS,
    width: refinedS,
    height: refinedS,
  };

  if (confidence < 0.22) {
    return {
      detected: false,
      confidence: Math.round(confidence * 100) / 100,
      score: refinedRawScore,
      message: 'No 4-point sparkle detected — using Veo 3 text delogo mode.',
      box,
    };
  }

  return {
    detected: true,
    confidence: Math.round(confidence * 100) / 100,
    score: refinedRawScore,
    message: `Sparkle watermark auto-aligned (${Math.round(confidence * 100)}% match)`,
    presetKey: best.presetKey,
    box,
    options: {
      mode: 'alpha',
      gain: optimalGain,
      offsetX: 0,
      offsetY: 0,
      sizeScale: refinedS / baseSize,
      subX: Math.round(optimalSubX * 1000) / 1000,
      subY: Math.round(optimalSubY * 1000) / 1000,
      haloCleanup: true,
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Watermark Engine Singleton
// ─────────────────────────────────────────────────────────────

export class WatermarkEngine {
  public bg48: CanvasImageSource;
  public bg96: CanvasImageSource;
  private alphaMaps: Record<number, Float32Array> = {};

  constructor(bg48: CanvasImageSource, bg96: CanvasImageSource) {
    this.bg48 = bg48;
    this.bg96 = bg96;
  }

  /**
   * 4-way D4 symmetrizes a captured watermark mask image and zeroes <5/255 JPEG exterior noise
   * without distorting the true 128/255 interior alpha.
   */
  private static symmetrizeMask(img: HTMLImageElement): HTMLCanvasElement {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return c;

    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    const raw = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      raw[i] = Math.max(d[p], d[p + 1], d[p + 2]);
    }

    for (let r = 0; r < h; r++) {
      const mr = h - 1 - r;
      for (let col = 0; col < w; col++) {
        const mc = w - 1 - col;
        const avg =
          0.25 *
          (raw[r * w + col] + raw[r * w + mc] + raw[mr * w + col] + raw[mr * w + mc]);
        const v = avg >= 5 ? Math.round(avg) : 0;
        const p = (r * w + col) * 4;
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
        d[p + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return c;
  }

  static async create(): Promise<WatermarkEngine> {
    const loadImage = (src: string): Promise<HTMLImageElement> =>
      new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (e) => reject(e);
        img.src = src;
      });

    const [raw48, raw96] = await Promise.all([loadImage(BG_48_BASE64), loadImage(BG_96_BASE64)]);
    const bg48 = WatermarkEngine.symmetrizeMask(raw48);
    const bg96 = WatermarkEngine.symmetrizeMask(raw96);
    return new WatermarkEngine(bg48, bg96);
  }

  async getAlphaMap(size: number): Promise<Float32Array> {
    if (this.alphaMaps[size]) return this.alphaMaps[size];

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return new Float32Array(size * size);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(size <= 48 ? this.bg48 : this.bg96, 0, 0, size, size);

    const map = calculateAlphaMap(ctx.getImageData(0, 0, size, size));
    this.alphaMaps[size] = map;
    return map;
  }

  cleanCanvas(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    opts: WatermarkTunerOptions
  ): { wm: WatermarkBox; roi: { x: number; y: number; width: number; height: number } } {
    const base = getWatermarkInfo(width, height);
    const wm = resolveBox(base, width, height, opts);

    if (opts.mode === 'delogo') {
      const pad = 4;
      const rx = Math.max(0, wm.x - pad);
      const ry = Math.max(0, wm.y - pad);
      const rw = Math.min(width - rx, wm.width + pad * 2);
      const rh = Math.min(height - ry, wm.height + pad * 2);
      const roi = { x: rx, y: ry, width: rw, height: rh };

      const roiImageData = ctx.getImageData(roi.x, roi.y, roi.width, roi.height);
      delogoRegion(
        roiImageData,
        {
          x: wm.x - roi.x,
          y: wm.y - roi.y,
          width: wm.width,
          height: wm.height,
        },
        opts.feather ?? 3
      );
      ctx.putImageData(roiImageData, roi.x, roi.y);
      return { wm, roi };
    }

    const roi = getRoi(width, height, wm);
    const alpha = buildAlpha(
      wm.size <= 48 ? this.bg48 : this.bg96,
      roi,
      wm,
      opts.gain ?? 1.0,
      opts.subX ?? 0,
      opts.subY ?? 0
    );

    const roiImageData = ctx.getImageData(roi.x, roi.y, roi.width, roi.height);

    if (opts.mode === 'smart') {
      // Exemplar texture-preserving star-contour inpainting for clipped / non-standard stars
      inpaintStarMask(roiImageData, alpha, opts.feather ?? 2);
    } else {
      // Exact sub-pixel reverse alpha unblending (preserves 100% real underlying photo texture)
      removeWatermark(roiImageData, alpha, { x: 0, y: 0, width: roi.width, height: roi.height });
      // Surgical 1px boundary halo dissolution for JPEG 4:2:0 edge ringing
      if (opts.haloCleanup !== false) {
        suppressWatermarkEdgeHalo(roiImageData, alpha);
      }
    }

    ctx.putImageData(roiImageData, roi.x, roi.y);

    return { wm, roi };
  }
}

