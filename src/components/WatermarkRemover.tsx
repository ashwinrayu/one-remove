import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Image as ImageIcon,
  Film,
  UploadCloud,
  Sliders,
  RotateCcw,
  Eye,
  Download,
  AlertTriangle,
  CheckCircle2,
  X,
  RefreshCw,
  ZoomIn,
  Info,
  StopCircle,
  Move,
  Cpu,
} from 'lucide-react';
import {
  WatermarkEngine,
  getAdaptiveImagePreset,
  detectWatermarkCandidate,
  resolveBox,
  getWatermarkInfo,
  DEFAULT_IMG_OPTIONS,
  CLASSIC_IMG_OPTIONS,
} from '../watermark/watermarkEngine';
import {
  VideoWatermarkEngine,
  VEO3_TEXT_DEFAULTS,
  VIDEO_DEFAULTS,
  getVeoWatermark,
  getVeo3TextWatermark,
} from '../watermark/videoWatermarkEngine';
import { InteractiveBoxOverlay } from './InteractiveBoxOverlay';
import { lamaInpainter, isLaMaModelCached, LaMaProgress } from '../watermark/lamaInpainter';
import {
  WatermarkBox,
  WatermarkCandidateMatch,
  WatermarkPresetKey,
  WatermarkTunerOptions,
} from '../types';
import { useAuth } from '../context/AuthContext';
import { recordGenerationUsage } from '../utils/quotaService';

export const WatermarkRemover: React.FC = () => {
  const { user, isAdmin, quota, openAuthModal, refreshQuota } = useAuth();
  const [activeTab, setActiveTab] = useState<'image' | 'video'>('image');

  // Engine instance
  const [engine, setEngine] = useState<WatermarkEngine | null>(null);
  const [videoEngine, setVideoEngine] = useState<VideoWatermarkEngine | null>(null);
  const engineRef = useRef<WatermarkEngine | null>(null);
  const videoEngineRef = useRef<VideoWatermarkEngine | null>(null);

  const ensureEngines = useCallback(async () => {
    if (engineRef.current && videoEngineRef.current) {
      return { eng: engineRef.current, vEng: videoEngineRef.current };
    }
    const eng = await WatermarkEngine.create();
    const vEng = new VideoWatermarkEngine(eng);
    engineRef.current = eng;
    videoEngineRef.current = vEng;
    setEngine(eng);
    setVideoEngine(vEng);
    return { eng, vEng };
  }, []);

  // Initialize WatermarkEngine on mount
  useEffect(() => {
    let mounted = true;
    ensureEngines().catch((err) => {
      if (mounted) console.error('Failed to initialize watermark engine:', err);
    });
    return () => {
      mounted = false;
    };
  }, [ensureEngines]);

  // ─────────────────────────────────────────────────────────────
  // IMAGE REMOVER STATE
  // ─────────────────────────────────────────────────────────────
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageDimensions, setImageDimensions] = useState<{ width: number; height: number } | null>(null);
  const [cleanedImageSrc, setCleanedImageSrc] = useState<string | null>(null);
  const [cleanedBlob, setCleanedBlob] = useState<Blob | null>(null);

  // Tuner options
  const [preset, setPreset] = useState<WatermarkPresetKey>('new');
  const [options, setOptions] = useState<WatermarkTunerOptions>(DEFAULT_IMG_OPTIONS);
  const [watermarkBox, setWatermarkBox] = useState<WatermarkBox | null>(null);
  const [detection, setDetection] = useState<WatermarkCandidateMatch | null>(null);

  // Slider & Magnifier UI
  const [sliderPosition, setSliderPosition] = useState<number>(50); // percentage 0-100
  const [isDraggingSlider, setIsDraggingSlider] = useState<boolean>(false);
  const [imagePreviewMode, setImagePreviewMode] = useState<'compare' | 'box'>('box');
  const [showMagnifier, setShowMagnifier] = useState<boolean>(true);
  const [exportFormat, setExportFormat] = useState<'png' | 'jpeg' | 'webp'>('png');
  const [exportQuality, setExportQuality] = useState<number>(0.92);
  const [imageError, setImageError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const workingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const zoomOriginalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const zoomCleanedCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // ─────────────────────────────────────────────────────────────
  // VIDEO REMOVER STATE
  // ─────────────────────────────────────────────────────────────
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoDimensions, setVideoDimensions] = useState<{ width: number; height: number } | null>(null);
  const [videoFrameOriginal, setVideoFrameOriginal] = useState<string | null>(null);
  const [videoFrameCleaned, setVideoFrameCleaned] = useState<string | null>(null);
  const [videoWatermarkBox, setVideoWatermarkBox] = useState<WatermarkBox | null>(null);
  const [videoDetection, setVideoDetection] = useState<WatermarkCandidateMatch | null>(null);
  const [showVideoTargetBox, setShowVideoTargetBox] = useState<boolean>(true);

  const [videoOptions, setVideoOptions] = useState<WatermarkTunerOptions>(VEO3_TEXT_DEFAULTS);
  const [videoPreset, setVideoPreset] = useState<WatermarkPresetKey>('veo3');
  const [isVideoProcessing, setIsVideoProcessing] = useState<boolean>(false);
  const [videoProgress, setVideoProgress] = useState<number>(0);
  const [videoCleanedUrl, setVideoCleanedUrl] = useState<string | null>(null);
  const [videoCleanedBlob, setVideoCleanedBlob] = useState<Blob | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  const [isLoadingVideoPreview, setIsLoadingVideoPreview] = useState<boolean>(false);
  const [aiProgress, setAiProgress] = useState<LaMaProgress | null>(null);
  const [isRunningAi, setIsRunningAi] = useState<boolean>(false);
  const [isAiModelCached, setIsAiModelCached] = useState<boolean>(false);
  const videoOriginalCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    isLaMaModelCached().then(setIsAiModelCached).catch(() => {});
  }, []);
  const videoCleanedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoZoomOriginalRef = useRef<HTMLCanvasElement | null>(null);
  const videoZoomCleanedRef = useRef<HTMLCanvasElement | null>(null);

  // ─────────────────────────────────────────────────────────────
  // IMAGE HANDLING
  // ─────────────────────────────────────────────────────────────

  // Update 3x Magnifier Canvases with surrounding context and dashed target reticle
  const updateMagnifier = useCallback(
    (wm: WatermarkBox, origCanvas: HTMLCanvasElement, cleanCanvas: HTMLCanvasElement) => {
      const zoomOrig = zoomOriginalCanvasRef.current;
      const zoomClean = zoomCleanedCanvasRef.current;
      if (!zoomOrig || !zoomClean) return;

      const zoomCtx1 = zoomOrig.getContext('2d');
      const zoomCtx2 = zoomClean.getContext('2d');
      if (!zoomCtx1 || !zoomCtx2) return;

      const pad = Math.max(12, Math.round(Math.max(wm.width, wm.height) * 0.35));
      const sx = Math.max(0, wm.x - pad);
      const sy = Math.max(0, wm.y - pad);
      const sw = Math.min(origCanvas.width - sx, wm.width + pad * 2);
      const sh = Math.min(origCanvas.height - sy, wm.height + pad * 2);

      zoomCtx1.imageSmoothingEnabled = false;
      zoomCtx2.imageSmoothingEnabled = false;
      zoomCtx1.clearRect(0, 0, zoomOrig.width, zoomOrig.height);
      zoomCtx2.clearRect(0, 0, zoomClean.width, zoomClean.height);

      const scale = Math.min(zoomOrig.width / Math.max(1, sw), zoomOrig.height / Math.max(1, sh));
      const dw = Math.round(sw * scale);
      const dh = Math.round(sh * scale);
      const dx = Math.floor((zoomOrig.width - dw) / 2);
      const dy = Math.floor((zoomOrig.height - dh) / 2);

      zoomCtx1.drawImage(origCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
      zoomCtx2.drawImage(cleanCanvas, sx, sy, sw, sh, dx, dy, dw, dh);

      // Draw target alignment reticle on original magnifier
      const rx = dx + Math.round((wm.x - sx) * scale);
      const ry = dy + Math.round((wm.y - sy) * scale);
      const rw = Math.round(wm.width * scale);
      const rh = Math.round(wm.height * scale);
      zoomCtx1.strokeStyle = 'rgba(56, 189, 248, 0.9)';
      zoomCtx1.lineWidth = 1.5;
      zoomCtx1.setLineDash([4, 3]);
      zoomCtx1.strokeRect(rx, ry, rw, rh);
      zoomCtx1.setLineDash([]);
    },
    []
  );

  const applyImageWatermarkClean = useCallback(
    (
      tunerOpts: WatermarkTunerOptions,
      width?: number,
      height?: number,
      engOverride?: WatermarkEngine
    ) => {
      const activeEngine = engOverride || engineRef.current || engine;
      if (!activeEngine || !originalCanvasRef.current) return;

      const w = width || imageDimensions?.width || originalCanvasRef.current.width;
      const h = height || imageDimensions?.height || originalCanvasRef.current.height;
      if (!w || !h) return;

      // Always process from raw original canvas to prevent compounding degradation
      const cleanCanvas = document.createElement('canvas');
      cleanCanvas.width = w;
      cleanCanvas.height = h;
      const ctx = cleanCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(originalCanvasRef.current, 0, 0);

      // Perform watermark removal (sync mathematical modes vs local LaMa ONNX AI inpainting)
      if (tunerOpts.mode === 'ai') {
        const base = getWatermarkInfo(w, h);
        const wm = resolveBox(base, w, h, tunerOpts);
        setWatermarkBox(wm);
        setIsRunningAi(true);
        setImageError(null);

        lamaInpainter
          .inpaintCanvas(ctx, w, h, wm, (p) => setAiProgress(p))
          .then(() => {
            setIsAiModelCached(true);
            workingCanvasRef.current = cleanCanvas;
            setCleanedImageSrc(cleanCanvas.toDataURL('image/png'));
            if (originalCanvasRef.current) {
              updateMagnifier(wm, originalCanvasRef.current, cleanCanvas);
            }
            cleanCanvas.toBlob(
              (blob) => {
                if (!blob) return;
                setCleanedBlob(blob);
              },
              exportFormat === 'png'
                ? 'image/png'
                : exportFormat === 'webp'
                  ? 'image/webp'
                  : 'image/jpeg',
              exportQuality
            );
          })
          .catch((err: any) => {
            setImageError(
              err?.message ||
                'LaMa AI inpainting failed. Check your connection for the first-time model download or switch to Exact unblend.'
            );
          })
          .finally(() => {
            setIsRunningAi(false);
          });
        return;
      }

      const { wm } = activeEngine.cleanCanvas(ctx, w, h, tunerOpts);
      workingCanvasRef.current = cleanCanvas;
      setWatermarkBox(wm);

      // Immediate synchronous preview URL so the before/after slider renders instantly
      setCleanedImageSrc(cleanCanvas.toDataURL('image/png'));

      // Update magnified preview if already mounted
      updateMagnifier(wm, originalCanvasRef.current, cleanCanvas);

      // Generate downloadable blob in the requested export format
      cleanCanvas.toBlob(
        (blob) => {
          if (!blob) return;
          setCleanedBlob(blob);
        },
        exportFormat === 'png' ? 'image/png' : exportFormat === 'webp' ? 'image/webp' : 'image/jpeg',
        exportQuality
      );
    },
    [engine, imageDimensions, exportFormat, exportQuality, updateMagnifier]
  );

  // Sync 3x image magnifier canvases after React mounts them or toggles showMagnifier
  useEffect(() => {
    if (showMagnifier && watermarkBox && originalCanvasRef.current && workingCanvasRef.current) {
      updateMagnifier(watermarkBox, originalCanvasRef.current, workingCanvasRef.current);
    }
  }, [showMagnifier, watermarkBox, cleanedImageSrc, updateMagnifier]);

  const handleImageSelect = useCallback(
    async (file: File) => {
      setImageError(null);
      const ext = file.name.split('.').pop()?.toLowerCase();
      if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext || '')) {
        setImageError('Unsupported image format. Please select a PNG, JPEG, or WebP image.');
        return;
      }

      setImageFile(file);
      const url = URL.createObjectURL(file);
      setImageSrc(url);
      setCleanedImageSrc(null);
      setCleanedBlob(null);

      // Ensure engine is initialized even if user dropped immediately on mount
      let activeEngine: WatermarkEngine;
      try {
        const { eng } = await ensureEngines();
        activeEngine = eng;
      } catch {
        setImageError('Failed to initialize watermark engine.');
        return;
      }

      // Load image into canvas
      const img = new Image();
      img.onload = () => {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        setImageDimensions({ width, height });

        // Setup original canvas
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        originalCanvasRef.current = canvas;

        // Auto-detect watermark
        const rawImageData = ctx.getImageData(0, 0, width, height);
        const match = detectWatermarkCandidate(rawImageData, width, height, activeEngine.bg96);
        setDetection(match);

        let initialOpts: WatermarkTunerOptions;
        if (match.detected && match.options) {
          initialOpts = match.options;
          setPreset(match.presetKey || 'new');
        } else {
          initialOpts = getAdaptiveImagePreset('new', width, height);
          setPreset('new');
        }
        setOptions(initialOpts);

        const base = getWatermarkInfo(width, height);
        const resolved = resolveBox(base, width, height, initialOpts);
        setWatermarkBox(resolved);

        // Trigger initial preview unblend immediately with the loaded engine
        applyImageWatermarkClean(initialOpts, width, height, activeEngine);
      };
      img.onerror = () => {
        setImageError('Failed to decode image. File might be corrupted.');
      };
      img.src = url;
    },
    [ensureEngines, applyImageWatermarkClean]
  );

  const handleTunerChange = (key: keyof WatermarkTunerOptions, val: number) => {
    const updated = { ...options, [key]: val };
    setOptions(updated);
    setPreset('custom');
    applyImageWatermarkClean(updated);
  };

  const computeImageOptionsFromBox = useCallback(
    (next: { x: number; y: number; width: number; height: number }): WatermarkTunerOptions | null => {
      if (!imageDimensions) return null;
      const base = getWatermarkInfo(imageDimensions.width, imageDimensions.height);
      const isRect = options.mode === 'delogo' || options.mode === 'ai';
      return isRect
        ? {
            ...options,
            offsetX: next.x - base.x,
            offsetY: next.y - base.y,
            sizeScale: 1.0,
            widthScale: Math.max(0.25, Math.min(4.0, next.width / base.width)),
            heightScale: Math.max(0.25, Math.min(4.0, next.height / base.height)),
          }
        : {
            ...options,
            offsetX: next.x - base.x,
            offsetY: next.y - base.y,
            sizeScale: Math.max(0.25, Math.min(3.0, next.width / base.size)),
            widthScale: 1.0,
            heightScale: 1.0,
          };
    },
    [imageDimensions, options]
  );

  // Fast 60fps update while dragging: updates box + sliders immediately without heavy full-PNG encoding
  const handleImageBoxDrag = useCallback(
    (next: { x: number; y: number; width: number; height: number }) => {
      const updated = computeImageOptionsFromBox(next);
      if (!updated) return;
      const liveBox: WatermarkBox = {
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
        size: Math.max(next.width, next.height),
      };
      setWatermarkBox(liveBox);
      setOptions(updated);
      setPreset('custom');
      if (originalCanvasRef.current && workingCanvasRef.current) {
        updateMagnifier(liveBox, originalCanvasRef.current, workingCanvasRef.current);
      }
    },
    [computeImageOptionsFromBox, updateMagnifier]
  );

  // Full clean & PNG export runs once when the user releases the mouse/touch
  const handleImageBoxCommit = useCallback(
    (next: { x: number; y: number; width: number; height: number }) => {
      const updated = computeImageOptionsFromBox(next);
      if (!updated) return;
      setOptions(updated);
      setPreset('custom');
      applyImageWatermarkClean(updated);
    },
    [computeImageOptionsFromBox, applyImageWatermarkClean]
  );

  const handlePresetSelect = (presetKey: WatermarkPresetKey) => {
    if (!imageDimensions) return;
    setPreset(presetKey);
    let newOpts: WatermarkTunerOptions;
    if (presetKey === 'classic') {
      newOpts = CLASSIC_IMG_OPTIONS;
    } else {
      newOpts = getAdaptiveImagePreset(presetKey, imageDimensions.width, imageDimensions.height);
    }
    setOptions(newOpts);
    applyImageWatermarkClean(newOpts);
  };

  const handleResetImage = () => {
    if (!imageDimensions) return;
    let resetOpts: WatermarkTunerOptions;
    if (detection?.detected && detection.options) {
      resetOpts = detection.options;
      setPreset(detection.presetKey || 'new');
    } else {
      resetOpts = getAdaptiveImagePreset('new', imageDimensions.width, imageDimensions.height);
      setPreset('new');
    }
    setOptions(resetOpts);
    applyImageWatermarkClean(resetOpts);
  };

  const handleDownloadImage = () => {
    if (!cleanedBlob || !imageFile) return;

    if (!isAdmin && quota.remaining <= 0) {
      openAuthModal();
      return;
    }

    if (user) {
      recordGenerationUsage(user.id, 1);
      refreshQuota();
    }

    const baseName = imageFile.name.replace(/\.[^.]+$/, '');
    const ext = exportFormat === 'png' ? 'png' : exportFormat === 'webp' ? 'webp' : 'jpg';
    const filename = `${baseName}_clean.${ext}`;

    const link = document.createElement('a');
    link.href = URL.createObjectURL(cleanedBlob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Dragging slider controls
  const handleSliderMove = useCallback(
    (clientX: number) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(clientX - rect.left, rect.width));
      const percent = (x / rect.width) * 100;
      setSliderPosition(percent);
    },
    []
  );

  const onMouseDown = () => setIsDraggingSlider(true);
  const onTouchStart = () => setIsDraggingSlider(true);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (isDraggingSlider) handleSliderMove(e.clientX);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (isDraggingSlider && e.touches[0]) handleSliderMove(e.touches[0].clientX);
    };
    const onEnd = () => setIsDraggingSlider(false);

    if (isDraggingSlider) {
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onEnd);
      window.addEventListener('touchmove', onTouchMove);
      window.addEventListener('touchend', onEnd);
    }
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onEnd);
    };
  }, [isDraggingSlider, handleSliderMove]);

  // ─────────────────────────────────────────────────────────────
  // VIDEO HANDLING
  // ─────────────────────────────────────────────────────────────

  const updateVideoMagnifier = useCallback(
    (wm: WatermarkBox, origCanvas: HTMLCanvasElement, cleanCanvas: HTMLCanvasElement) => {
      const zOrig = videoZoomOriginalRef.current;
      const zClean = videoZoomCleanedRef.current;
      if (!zOrig || !zClean) return;

      const ctx1 = zOrig.getContext('2d');
      const ctx2 = zClean.getContext('2d');
      if (!ctx1 || !ctx2) return;

      const pad = Math.max(16, Math.round(Math.max(wm.width, wm.height) * 0.35));
      const sx = Math.max(0, wm.x - pad);
      const sy = Math.max(0, wm.y - pad);
      const sw = Math.min(origCanvas.width - sx, wm.width + pad * 2);
      const sh = Math.min(origCanvas.height - sy, wm.height + pad * 2);

      ctx1.imageSmoothingEnabled = false;
      ctx2.imageSmoothingEnabled = false;
      ctx1.clearRect(0, 0, zOrig.width, zOrig.height);
      ctx2.clearRect(0, 0, zClean.width, zClean.height);

      // Fit aspect ratio cleanly inside 240x140 zoom canvas
      const scale = Math.min(zOrig.width / sw, zOrig.height / sh);
      const dw = Math.round(sw * scale);
      const dh = Math.round(sh * scale);
      const dx = Math.floor((zOrig.width - dw) / 2);
      const dy = Math.floor((zOrig.height - dh) / 2);

      ctx1.drawImage(origCanvas, sx, sy, sw, sh, dx, dy, dw, dh);
      ctx2.drawImage(cleanCanvas, sx, sy, sw, sh, dx, dy, dw, dh);

      // Draw subtle target rectangle on original zoom canvas so alignment is crystal clear
      if (showVideoTargetBox) {
        const rx = dx + Math.round((wm.x - sx) * scale);
        const ry = dy + Math.round((wm.y - sy) * scale);
        const rw = Math.round(wm.width * scale);
        const rh = Math.round(wm.height * scale);
        ctx1.strokeStyle = 'rgba(56, 189, 248, 0.9)';
        ctx1.lineWidth = 1.5;
        ctx1.setLineDash([4, 3]);
        ctx1.strokeRect(rx, ry, rw, rh);
        ctx1.setLineDash([]);
      }
    },
    [showVideoTargetBox]
  );

  const renderVideoPreviewFromCache = useCallback(
    (opts: WatermarkTunerOptions, vEngOverride?: VideoWatermarkEngine) => {
      const activeVideoEngine = vEngOverride || videoEngineRef.current || videoEngine;
      const origCanvas = videoOriginalCanvasRef.current;
      if (!activeVideoEngine || !origCanvas) return;

      const width = origCanvas.width;
      const height = origCanvas.height;

      const workCanvas = document.createElement('canvas');
      workCanvas.width = width;
      workCanvas.height = height;
      const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });
      if (!workCtx) return;

      workCtx.drawImage(origCanvas, 0, 0);

      if (opts.mode === 'ai') {
        setIsRunningAi(true);
        setVideoError(null);
        activeVideoEngine
          .applyToCanvasAsync(workCtx, width, height, opts, (p) => setAiProgress(p))
          .then(({ wm }) => {
            setIsAiModelCached(true);
            videoCleanedCanvasRef.current = workCanvas;
            setVideoWatermarkBox(wm);
            setVideoFrameCleaned(workCanvas.toDataURL('image/png'));
          })
          .catch((err: any) => {
            setVideoError(err?.message || 'LaMa AI frame preview failed.');
          })
          .finally(() => {
            setIsRunningAi(false);
          });
        return;
      }

      const { wm } = activeVideoEngine.applyToCanvas(workCtx, width, height, opts);
      videoCleanedCanvasRef.current = workCanvas;
      setVideoWatermarkBox(wm);

      // Render cleaned preview data URL synchronously for instant feedback
      setVideoFrameCleaned(workCanvas.toDataURL('image/png'));
    },
    [videoEngine]
  );

  // Sync video zoomed canvases after React mounts them or when box/toggle updates
  useEffect(() => {
    if (
      videoWatermarkBox &&
      videoOriginalCanvasRef.current &&
      videoCleanedCanvasRef.current &&
      !videoCleanedUrl
    ) {
      updateVideoMagnifier(
        videoWatermarkBox,
        videoOriginalCanvasRef.current,
        videoCleanedCanvasRef.current
      );
    }
  }, [videoWatermarkBox, videoFrameCleaned, showVideoTargetBox, videoCleanedUrl, updateVideoMagnifier]);

  const handleVideoSelect = useCallback(
    async (file: File) => {
      setVideoError(null);
      const ext = file.name.split('.').pop()?.toLowerCase();
      if (!['mp4', 'webm', 'mov'].includes(ext || '')) {
        setVideoError('Unsupported video format. Please upload an MP4, WebM, or MOV video.');
        return;
      }

      setVideoFile(file);
      if (videoCleanedUrl) URL.revokeObjectURL(videoCleanedUrl);
      setVideoCleanedUrl(null);
      setVideoCleanedBlob(null);
      setVideoFrameOriginal(null);
      setVideoFrameCleaned(null);
      setVideoDetection(null);
      setIsLoadingVideoPreview(true);

      try {
        const { vEng } = await ensureEngines();
        const { canvas, width, height, detection } = await vEng.extractRepresentativeFrame(file);
        videoOriginalCanvasRef.current = canvas;
        setVideoDimensions({ width, height });
        setVideoDetection(detection);
        setVideoFrameOriginal(canvas.toDataURL('image/png'));

        // Auto-select sparkle mode only when a clear 4-point Gemini/Flow sparkle is detected;
        // otherwise default to Veo 3 rectangular text delogo mode!
        let initialOpts: WatermarkTunerOptions = VEO3_TEXT_DEFAULTS;
        let initialPreset: WatermarkPresetKey = 'veo3';

        if (detection.detected && detection.confidence >= 0.35 && detection.box) {
          const baseSparkle = getVeoWatermark(width, height);
          initialOpts = {
            mode: 'alpha',
            gain: detection.options?.gain ?? VIDEO_DEFAULTS.gain,
            offsetX: detection.box.x - baseSparkle.x,
            offsetY: detection.box.y - baseSparkle.y,
            sizeScale: detection.options?.sizeScale ?? 1.0,
            widthScale: 1.0,
            heightScale: 1.0,
            subX: detection.options?.subX ?? 0,
            subY: detection.options?.subY ?? 0,
            haloCleanup: true,
          };
          initialPreset = detection.presetKey || 'veo';
        }

        setVideoPreset(initialPreset);
        setVideoOptions(initialOpts);
        renderVideoPreviewFromCache(initialOpts, vEng);
      } catch (err: any) {
        setVideoError(err?.message || 'Could not decode a preview frame from this video.');
      } finally {
        setIsLoadingVideoPreview(false);
      }
    },
    [ensureEngines, videoCleanedUrl, renderVideoPreviewFromCache]
  );

  const handleVideoTunerChange = (key: keyof WatermarkTunerOptions, val: number | string) => {
    const updated = { ...videoOptions, [key]: val } as WatermarkTunerOptions;
    setVideoOptions(updated);
    if (key !== 'mode') setVideoPreset('custom');
    renderVideoPreviewFromCache(updated);
  };

  const handleVideoPresetSelect = (presetKey: WatermarkPresetKey) => {
    setVideoPreset(presetKey);
    let newOpts: WatermarkTunerOptions = VEO3_TEXT_DEFAULTS;

    if (presetKey === 'veo3') {
      newOpts = { ...VEO3_TEXT_DEFAULTS };
    } else if (presetKey === 'veo') {
      newOpts = { ...VIDEO_DEFAULTS };
    } else if (presetKey === 'corner') {
      const dims = videoDimensions || { width: 1280, height: 720 };
      const base = Math.min(dims.width, dims.height);
      const size = Math.max(24, Math.round(base / 15));
      const tightMargin = Math.round(size * 0.67);
      const stdMargin = Math.round(size * 2);
      const delta = stdMargin - tightMargin;
      newOpts = {
        mode: 'alpha',
        gain: 0.75,
        offsetX: delta,
        offsetY: delta,
        sizeScale: 1.0,
        widthScale: 1.0,
        heightScale: 1.0,
      };
    }

    setVideoOptions(newOpts);
    renderVideoPreviewFromCache(newOpts);
  };

  const handleResetVideo = () => {
    const resetOpts = videoPreset === 'veo' ? { ...VIDEO_DEFAULTS } : { ...VEO3_TEXT_DEFAULTS };
    if (videoPreset === 'custom') setVideoPreset('veo3');
    setVideoOptions(resetOpts);
    renderVideoPreviewFromCache(resetOpts);
  };

  const computeVideoOptionsFromBox = useCallback(
    (next: { x: number; y: number; width: number; height: number }): WatermarkTunerOptions | null => {
      if (!videoDimensions) return null;
      const isRect = (videoOptions.mode ?? 'delogo') === 'delogo' || videoOptions.mode === 'ai';
      const base = isRect
        ? getVeo3TextWatermark(videoDimensions.width, videoDimensions.height)
        : getVeoWatermark(videoDimensions.width, videoDimensions.height);

      return isRect
        ? {
            ...videoOptions,
            offsetX: next.x - base.x,
            offsetY: next.y - base.y,
            sizeScale: 1.0,
            widthScale: Math.max(0.25, Math.min(4.0, next.width / base.width)),
            heightScale: Math.max(0.25, Math.min(4.0, next.height / base.height)),
          }
        : {
            ...videoOptions,
            offsetX: next.x - base.x,
            offsetY: next.y - base.y,
            sizeScale: Math.max(0.25, Math.min(3.0, next.width / base.size)),
            widthScale: 1.0,
            heightScale: 1.0,
          };
    },
    [videoDimensions, videoOptions]
  );

  // Fast 60fps update while dragging video box
  const handleVideoBoxDrag = useCallback(
    (next: { x: number; y: number; width: number; height: number }) => {
      const updated = computeVideoOptionsFromBox(next);
      if (!updated) return;
      const liveBox: WatermarkBox = {
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
        size: Math.max(next.width, next.height),
      };
      setVideoWatermarkBox(liveBox);
      setVideoOptions(updated);
      setVideoPreset('custom');
    },
    [computeVideoOptionsFromBox]
  );

  // Re-render cleaned video preview once on mouse release
  const handleVideoBoxCommit = useCallback(
    (next: { x: number; y: number; width: number; height: number }) => {
      const updated = computeVideoOptionsFromBox(next);
      if (!updated) return;
      setVideoOptions(updated);
      setVideoPreset('custom');
      renderVideoPreviewFromCache(updated);
    },
    [computeVideoOptionsFromBox, renderVideoPreviewFromCache]
  );

  // Keyboard arrow-key 1px nudging (Shift + Arrow = 10px) for active image or video watermark box
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const step = e.shiftKey ? 10 : 1;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;

      if (activeTab === 'image' && imageFile) {
        e.preventDefault();
        const updated: WatermarkTunerOptions = {
          ...options,
          offsetX: options.offsetX + dx,
          offsetY: options.offsetY + dy,
        };
        setOptions(updated);
        setPreset('custom');
        applyImageWatermarkClean(updated);
      } else if (activeTab === 'video' && videoFile && !videoCleanedUrl) {
        e.preventDefault();
        const updated: WatermarkTunerOptions = {
          ...videoOptions,
          offsetX: videoOptions.offsetX + dx,
          offsetY: videoOptions.offsetY + dy,
        };
        setVideoOptions(updated);
        setVideoPreset('custom');
        renderVideoPreviewFromCache(updated);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTab,
    imageFile,
    options,
    applyImageWatermarkClean,
    videoFile,
    videoCleanedUrl,
    videoOptions,
    renderVideoPreviewFromCache,
  ]);

  const handleStartProcessVideo = async () => {
    const activeVideoEngine = videoEngineRef.current || videoEngine;
    if (!activeVideoEngine || !videoFile) return;

    if (!isAdmin && quota.remaining <= 0) {
      openAuthModal();
      return;
    }

    setIsVideoProcessing(true);
    setVideoProgress(0);
    setVideoError(null);

    try {
      const result = await activeVideoEngine.process(
        videoFile,
        videoOptions,
        (p) => {
          setVideoProgress(Math.round(p * 100));
        },
        (aiP) => {
          setAiProgress(aiP);
        }
      );

      setVideoCleanedBlob(result.blob);
      setVideoCleanedUrl(result.url);

      if (user) {
        recordGenerationUsage(user.id, 1);
        refreshQuota();
      }
    } catch (err: any) {
      setVideoError(err.message || 'Video processing failed.');
    } finally {
      setIsVideoProcessing(false);
    }
  };

  const handleCancelVideo = () => {
    if (videoEngine) {
      videoEngine.cancel();
      setIsVideoProcessing(false);
    }
  };

  const handleDownloadVideo = () => {
    if (!videoCleanedBlob || !videoFile) return;
    const baseName = videoFile.name.replace(/\.[^.]+$/, '');
    const filename = `${baseName}_clean.mp4`;

    const link = document.createElement('a');
    link.href = URL.createObjectURL(videoCleanedBlob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Header Banner */}
      <div className="text-center max-w-2xl mx-auto mb-8 space-y-3">
        <h1 className="text-3xl sm:text-4xl font-semibold text-slate-900 dark:text-white tracking-[-0.03em]">
          Gemini & Veo watermark remover
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
          Unblend visible translucent corner logos using calibrated reverse alpha compositing. Fully client-side.
        </p>

        {/* Technical Honesty Notice */}
        <div className="p-3.5 rounded-xl bg-slate-100/60 dark:bg-slate-900/40 border border-slate-200 dark:border-slate-800 text-left text-xs text-slate-600 dark:text-slate-400 flex items-start space-x-2.5">
          <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <span className="font-semibold text-slate-900 dark:text-slate-200 block">How this feature works</span>
            <p className="leading-relaxed">
              This tool removes visible overlay logos using exact mathematical unblending:
              <code className="text-slate-800 dark:text-slate-200 ml-1 font-mono">original = (observed - watermark × α) / (1 - α)</code>.
              It operates exclusively on the visible RGB pixels. It does not alter invisible SynthID watermarks,
              tamper with cryptographic AI detector signatures, or guarantee perfect reconstruction if pixels were
              clipped to 255.
            </p>
          </div>
        </div>
      </div>

      {/* Main Tabs (Image vs Video) */}
      <div className="flex justify-center mb-8">
        <div className="p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center space-x-1 shadow-xs">
          <button
            onClick={() => setActiveTab('image')}
            className={`flex items-center space-x-2 px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all cursor-pointer ${
              activeTab === 'image'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <ImageIcon className="w-4 h-4 text-slate-400" />
            <span>Image remover</span>
          </button>
          <button
            onClick={() => setActiveTab('video')}
            className={`flex items-center space-x-2 px-4 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-all cursor-pointer ${
              activeTab === 'video'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Film className="w-4 h-4 text-slate-400" />
            <span>Video remover</span>
          </button>
        </div>
      </div>

      {/* ───────────────────────────────────────────────────────────── */}
      {/* TAB 1: IMAGE REMOVER */}
      {/* ───────────────────────────────────────────────────────────── */}
      {activeTab === 'image' && (
        <div className="space-y-6">
          {imageError && (
            <div className="p-3.5 rounded-xl bg-rose-950/40 border border-rose-800/80 text-rose-300 text-xs flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{imageError}</span>
            </div>
          )}

          {/* Upload Dropzone */}
          {!imageFile && (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files?.[0]) handleImageSelect(e.dataTransfer.files[0]);
              }}
              className="p-8 sm:p-12 rounded-2xl border border-dashed border-slate-800 hover:border-slate-700 bg-slate-900/30 hover:bg-slate-900/50 text-center transition-colors cursor-pointer group flex flex-col items-center justify-center space-y-3.5"
              onClick={() => {
                const el = document.getElementById('watermark-img-input');
                el?.click();
              }}
            >
              <input
                id="watermark-img-input"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.[0]) handleImageSelect(e.target.files[0]);
                }}
              />
              <div className="w-12 h-12 rounded-xl bg-slate-800/60 border border-slate-700/60 text-slate-300 flex items-center justify-center group-hover:bg-slate-800">
                <UploadCloud className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm sm:text-base font-medium text-slate-100">
                  Drop a Gemini-watermarked image here, or browse
                </h3>
                <p className="text-xs text-slate-400">
                  Supports PNG, JPEG, and WebP (up to 4K resolution)
                </p>
              </div>
            </div>
          )}

          {/* Active Image Workspace */}
          {imageFile && imageSrc && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left / Center: Interactive Before/After Preview & Magnified Box */}
              <div className="lg:col-span-8 space-y-4">
                <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-4">
                  {/* Top Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
                    <div className="flex items-center space-x-2">
                      <span className="text-xs font-semibold text-slate-200 truncate max-w-xs">
                        {imageFile.name}
                      </span>
                      {imageDimensions && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800/80 border border-slate-700/60 text-slate-400 font-mono tabular-nums">
                          {imageDimensions.width}x{imageDimensions.height}
                        </span>
                      )}
                    </div>

                    {/* Confidence Badge */}
                    {detection && (
                      <div
                        className={`flex items-center space-x-1.5 px-2.5 py-0.5 rounded-md text-xs font-medium border ${
                          detection.detected
                            ? detection.confidence >= 0.4
                              ? 'bg-emerald-950/40 border-emerald-800/80 text-emerald-300'
                              : 'bg-amber-950/40 border-amber-800/80 text-amber-300'
                            : 'bg-slate-800/60 border-slate-700/60 text-slate-400'
                        }`}
                      >
                        {detection.detected ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        <span>{detection.message}</span>
                      </div>
                    )}

                    <button
                      onClick={() => {
                        setImageFile(null);
                        setImageSrc(null);
                        setCleanedImageSrc(null);
                      }}
                      className="text-xs text-slate-400 hover:text-rose-400 flex items-center space-x-1 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Change file</span>
                    </button>
                  </div>

                  {/* Preview Mode Switcher: Compare Slider vs Move/Resize Box */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex p-0.5 rounded-lg bg-slate-950/70 border border-slate-800">
                      <button
                        type="button"
                        onClick={() => setImagePreviewMode('compare')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                          imagePreviewMode === 'compare'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Compare slider
                      </button>
                      <button
                        type="button"
                        onClick={() => setImagePreviewMode('box')}
                        className={`inline-flex items-center space-x-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                          imagePreviewMode === 'box'
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <Move className="w-3 h-3" />
                        <span>Move &amp; resize box</span>
                      </button>
                    </div>
                    <span className="text-[11px] text-slate-500 hidden sm:inline">
                      Arrow keys = 1px nudge · Shift + Arrow = 10px
                    </span>
                  </div>

                  {/* Before / After Comparison Slider OR Interactive Drag/Resize Overlay */}
                  <div
                    ref={containerRef}
                    className={`relative w-full aspect-square sm:aspect-video max-h-[520px] bg-black/80 rounded-xl overflow-hidden select-none border border-slate-800/80 ${
                      imagePreviewMode === 'compare' ? 'cursor-ew-resize' : 'cursor-default'
                    }`}
                    onMouseDown={imagePreviewMode === 'compare' ? onMouseDown : undefined}
                    onTouchStart={imagePreviewMode === 'compare' ? onTouchStart : undefined}
                  >
                    {/* Original Image (Underneath) */}
                    <img
                      src={imageSrc}
                      alt="Original Watermarked"
                      className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                    />

                    {/* Cleaned Image (Clipped on top in Compare mode) */}
                    {cleanedImageSrc && imagePreviewMode === 'compare' && (
                      <div
                        className="absolute inset-0 w-full h-full overflow-hidden pointer-events-none"
                        style={{
                          clipPath: `polygon(0 0, ${sliderPosition}% 0, ${sliderPosition}% 100%, 0 100%)`,
                        }}
                      >
                        <img
                          src={cleanedImageSrc}
                          alt="Cleaned Preview"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}

                    {/* Slider Line & Handle (Compare mode) */}
                    {imagePreviewMode === 'compare' && (
                      <>
                        <div
                          className="absolute top-0 bottom-0 w-px bg-white/70 pointer-events-none"
                          style={{ left: `${sliderPosition}%` }}
                        >
                          <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-slate-900 border border-white/80 shadow-md flex items-center justify-center text-white text-[10px]">
                            ↔
                          </div>
                        </div>

                        <div className="absolute top-3 left-3 px-2 py-1 rounded bg-slate-950/80 backdrop-blur-sm text-slate-200 text-xs font-mono tabular-nums border border-slate-800">
                          Cleaned ({Math.round(sliderPosition)}%)
                        </div>
                        <div className="absolute top-3 right-3 px-2 py-1 rounded bg-slate-950/80 backdrop-blur-sm text-slate-400 text-xs font-mono tabular-nums border border-slate-800">
                          Original ({Math.round(100 - sliderPosition)}%)
                        </div>
                      </>
                    )}

                    {/* Interactive Draggable / Resizable Box (Move & resize mode) */}
                    {imagePreviewMode === 'box' && imageDimensions && watermarkBox && (
                      <InteractiveBoxOverlay
                        mediaWidth={imageDimensions.width}
                        mediaHeight={imageDimensions.height}
                        box={watermarkBox}
                        lockAspect={options.mode !== 'delogo' && options.mode !== 'ai'}
                        onChangeBox={handleImageBoxDrag}
                        onCommitBox={handleImageBoxCommit}
                      />
                    )}
                  </div>

                  <p className="text-center text-xs text-slate-500">
                    {imagePreviewMode === 'compare'
                      ? 'Drag the slider horizontally to compare before and after · Use Arrow keys for 1px nudge'
                      : 'Drag the blue box directly onto the watermark or pull corner handles to resize · Check 3x zoom below'}
                  </p>
                </div>

                {/* Magnified Preview of Watermark Region */}
                <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
                    <div className="flex items-center space-x-2">
                      <ZoomIn className="w-3.5 h-3.5 text-slate-400" />
                      <h4 className="text-xs font-semibold text-slate-200">
                        Magnified preview (3x zoom on corner area)
                      </h4>
                    </div>
                    <button
                      onClick={() => setShowMagnifier(!showMagnifier)}
                      className="text-xs text-slate-400 hover:text-slate-200 transition-colors"
                    >
                      {showMagnifier ? 'Hide' : 'Show'}
                    </button>
                  </div>

                  {showMagnifier && (
                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1.5 text-center">
                        <span className="text-[11px] font-medium text-slate-400 block">
                          Original logo area
                        </span>
                        <div className="relative aspect-square w-full max-w-[200px] mx-auto rounded-xl overflow-hidden border border-slate-800 bg-black/60 flex items-center justify-center">
                          <canvas
                            ref={zoomOriginalCanvasRef}
                            width={160}
                            height={160}
                            className="w-full h-full object-contain"
                          />
                        </div>
                      </div>

                      <div className="space-y-1.5 text-center">
                        <span className="text-[11px] font-medium text-slate-300 block">
                          Unblended cleaned area
                        </span>
                        <div className="relative aspect-square w-full max-w-[200px] mx-auto rounded-xl overflow-hidden border border-slate-700/80 bg-black/60 flex items-center justify-center">
                          <canvas
                            ref={zoomCleanedCanvasRef}
                            width={160}
                            height={160}
                            className="w-full h-full object-contain"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Controls & Tuner Panel */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                    <div className="flex items-center space-x-2">
                      <Sliders className="w-3.5 h-3.5 text-slate-400" />
                      <h3 className="text-xs font-semibold text-slate-200">
                        Watermark tuner
                      </h3>
                    </div>
                    {watermarkBox && (
                      <span className="text-[10px] text-slate-400 font-mono tabular-nums hidden sm:inline">
                        Box: {watermarkBox.size}px @ ({watermarkBox.x},{watermarkBox.y})
                      </span>
                    )}
                    <button
                      onClick={handleResetImage}
                      title="Reset to default / auto-detected preset"
                      className="text-xs text-slate-400 hover:text-slate-200 flex items-center space-x-1 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>

                  {/* Removal Mode Switch */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-300 block">
                      Removal method
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const updated: WatermarkTunerOptions = { ...options, mode: 'alpha', haloCleanup: true };
                          setOptions(updated);
                          applyImageWatermarkClean(updated);
                        }}
                        className={`p-2 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                          (options.mode ?? 'alpha') === 'alpha'
                            ? 'bg-slate-800 border-sky-500/80 text-white'
                            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="block font-medium">Exact unblend</span>
                        <span className="text-[10px] text-slate-500 font-mono">Zero blur</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const updated: WatermarkTunerOptions = { ...options, mode: 'smart', feather: options.feather ?? 2 };
                          setOptions(updated);
                          applyImageWatermarkClean(updated);
                        }}
                        className={`p-2 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                          options.mode === 'smart'
                            ? 'bg-slate-800 border-sky-500/80 text-white'
                            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="block font-medium">Texture fill</span>
                        <span className="text-[10px] text-slate-500 font-mono">Star inpaint</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const updated: WatermarkTunerOptions = { ...options, mode: 'delogo', feather: options.feather ?? 3 };
                          setOptions(updated);
                          applyImageWatermarkClean(updated);
                        }}
                        className={`p-2 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                          options.mode === 'delogo'
                            ? 'bg-slate-800 border-sky-500/80 text-white'
                            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="block font-medium">Delogo</span>
                        <span className="text-[10px] text-slate-500 font-mono">Rect patch</span>
                      </button>
                    </div>

                    {/* Industry-Standard Local Neural AI Inpaint (LaMa ONNX) */}
                    <button
                      type="button"
                      disabled={isRunningAi}
                      onClick={() => {
                        const updated: WatermarkTunerOptions = { ...options, mode: 'ai' };
                        setOptions(updated);
                        applyImageWatermarkClean(updated);
                      }}
                      className={`w-full p-2.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer flex items-center justify-between disabled:opacity-60 ${
                        options.mode === 'ai'
                          ? 'bg-slate-800 border-sky-500/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                          : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center space-x-2">
                        <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
                        <div>
                          <span className="block font-medium">AI Inpaint (LaMa ONNX)</span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            Local WebGPU/WASM · {isAiModelCached ? 'Cached locally' : '~198 MB 1-time download'}
                          </span>
                        </div>
                      </div>
                      {isRunningAi && <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />}
                    </button>

                    {aiProgress && (isRunningAi || options.mode === 'ai') && (
                      <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between text-slate-300">
                          <span className="truncate pr-2">{aiProgress.detail}</span>
                          <span className="font-mono tabular-nums text-slate-200">{aiProgress.percent}%</span>
                        </div>
                        <div className="w-full h-1 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-sky-400 transition-all duration-200"
                            style={{ width: `${aiProgress.percent}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Preset Selector */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-300 block">
                      Model preset
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => handlePresetSelect('new')}
                        className={`p-2.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                          preset === 'new'
                            ? 'bg-slate-800 border-sky-500/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="block font-medium">Gemini 2.0 / Veo</span>
                        <span className="text-[10px] text-slate-500 font-mono">Adaptive inset</span>
                      </button>

                      <button
                        onClick={() => handlePresetSelect('classic')}
                        className={`p-2.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                          preset === 'classic'
                            ? 'bg-slate-800 border-sky-500/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="block font-medium">Gemini standard</span>
                        <span className="text-[10px] text-slate-500 font-mono">Corner classic</span>
                      </button>
                    </div>
                  </div>

                  {/* Sliders */}
                  <div className="space-y-3.5 pt-1">
                    {/* Gain / Strength */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300 font-medium">Strength (alpha gain)</span>
                        <span className="text-slate-200 font-mono tabular-nums">{options.gain.toFixed(2)}x</span>
                      </div>
                      <input
                        type="range"
                        min="0.1"
                        max="2.0"
                        step="0.05"
                        value={options.gain}
                        onChange={(e) => handleTunerChange('gain', parseFloat(e.target.value))}
                        className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                      />
                    </div>

                    {/* Offset X */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300 font-medium">Position X offset</span>
                        <span className="text-slate-200 font-mono tabular-nums">{options.offsetX}px</span>
                      </div>
                      <input
                        type="range"
                        min="-300"
                        max="100"
                        step="2"
                        value={options.offsetX}
                        onChange={(e) => handleTunerChange('offsetX', parseInt(e.target.value))}
                        className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                      />
                    </div>

                    {/* Offset Y */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300 font-medium">Position Y offset</span>
                        <span className="text-slate-200 font-mono tabular-nums">{options.offsetY}px</span>
                      </div>
                      <input
                        type="range"
                        min="-300"
                        max="100"
                        step="2"
                        value={options.offsetY}
                        onChange={(e) => handleTunerChange('offsetY', parseInt(e.target.value))}
                        className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                      />
                    </div>

                    {/* Size Scale */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300 font-medium">Mask size scale</span>
                        <span className="text-slate-200 font-mono tabular-nums">{options.sizeScale.toFixed(2)}x</span>
                      </div>
                      <input
                        type="range"
                        min="0.5"
                        max="2.0"
                        step="0.05"
                        value={options.sizeScale}
                        onChange={(e) => handleTunerChange('sizeScale', parseFloat(e.target.value))}
                        className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Export Options */}
                  <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                    <label className="text-xs font-medium text-slate-300 block">
                      Export format and quality
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(['png', 'jpeg', 'webp'] as const).map((fmt) => (
                        <button
                          key={fmt}
                          onClick={() => {
                            setExportFormat(fmt);
                            applyImageWatermarkClean(options);
                          }}
                          className={`py-1.5 rounded-lg text-xs font-mono font-medium border transition-colors ${
                            exportFormat === fmt
                              ? 'bg-slate-800 border-sky-500/80 text-white'
                              : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {fmt.toUpperCase()}
                        </button>
                      ))}
                    </div>

                    {exportFormat !== 'png' && (
                      <div className="space-y-1 pt-1">
                        <div className="flex justify-between text-xs text-slate-300">
                          <span>Quality</span>
                          <span className="font-mono tabular-nums text-slate-200">{Math.round(exportQuality * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min="0.5"
                          max="1.0"
                          step="0.05"
                          value={exportQuality}
                          onChange={(e) => {
                            setExportQuality(parseFloat(e.target.value));
                            applyImageWatermarkClean(options);
                          }}
                          className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                        />
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="space-y-2 pt-2">
                    <button
                      onClick={() => applyImageWatermarkClean(options)}
                      className="w-full py-2 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-200 border border-slate-700/80 font-medium text-xs transition-colors flex items-center justify-center space-x-1.5"
                    >
                      <Eye className="w-3.5 h-3.5 text-slate-400" />
                      <span>Preview adjustment</span>
                    </button>

                    <button
                      onClick={handleDownloadImage}
                      disabled={!cleanedBlob}
                      className="w-full py-2.5 rounded-lg bg-white hover:bg-slate-100 text-slate-950 font-medium text-xs shadow-sm active:scale-[0.98] transition-colors flex items-center justify-center space-x-2 disabled:opacity-50"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download cleaned image</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ───────────────────────────────────────────────────────────── */}
      {/* TAB 2: VIDEO REMOVER */}
      {/* ───────────────────────────────────────────────────────────── */}
      {activeTab === 'video' && (
        <div className="space-y-6">
          {/* Video Dropzone */}
          {!videoFile && (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (e.dataTransfer.files?.[0]) handleVideoSelect(e.dataTransfer.files[0]);
              }}
              className="p-8 sm:p-12 rounded-2xl border border-dashed border-slate-800 hover:border-slate-700 bg-slate-900/30 hover:bg-slate-900/50 text-center transition-colors cursor-pointer group flex flex-col items-center justify-center space-y-3.5"
              onClick={() => {
                const el = document.getElementById('watermark-video-input');
                el?.click();
              }}
            >
              <input
                id="watermark-video-input"
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files?.[0]) handleVideoSelect(e.target.files[0]);
                }}
              />
              <div className="w-12 h-12 rounded-xl bg-slate-800/60 border border-slate-700/60 text-slate-300 flex items-center justify-center group-hover:bg-slate-800">
                <Film className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm sm:text-base font-medium text-slate-100">
                  Drop a Google Veo or Gemini video here, or browse
                </h3>
                <p className="text-xs text-slate-400">
                  Supports MP4, WebM, and MOV (local WebCodecs processing)
                </p>
              </div>
            </div>
          )}

          {/* Active Video Workspace */}
          {videoFile && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Frame Preview & Full Player */}
              <div className="lg:col-span-8 space-y-4">
                <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                    <div className="flex items-center space-x-2">
                      <span className="text-xs font-semibold text-slate-200 truncate max-w-xs">
                        {videoFile.name}
                      </span>
                      {videoDimensions && (
                        <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800/80 border border-slate-700/60 text-slate-400 font-mono tabular-nums">
                          {videoDimensions.width}x{videoDimensions.height}
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        setVideoFile(null);
                        setVideoCleanedUrl(null);
                      }}
                      className="text-xs text-slate-400 hover:text-rose-400 flex items-center space-x-1 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Change video</span>
                    </button>
                  </div>

                  {/* Loading Preview Indicator */}
                  {isLoadingVideoPreview && !videoFrameOriginal && (
                    <div className="py-12 flex flex-col items-center justify-center space-y-2.5 text-xs text-slate-400">
                      <RefreshCw className="w-5 h-5 animate-spin text-sky-400" />
                      <span>Extracting representative video frame for preview...</span>
                    </div>
                  )}

                  {/* Representative Frame Preview */}
                  {videoFrameOriginal && videoFrameCleaned && !videoCleanedUrl && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-slate-300">
                          Frame preview ({videoOptions.mode === 'delogo' ? 'Veo 3 text delogo' : 'reverse alpha unblending'})
                        </span>
                        {videoDetection && (
                          <span className="text-[11px] text-slate-400 font-mono">
                            {videoDetection.message}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="relative aspect-video bg-black/80 rounded-xl overflow-hidden border border-slate-800">
                          <img
                            src={videoFrameOriginal}
                            alt="Original frame"
                            className="w-full h-full object-contain pointer-events-none"
                          />
                          {videoDimensions && videoWatermarkBox && (
                            <InteractiveBoxOverlay
                              mediaWidth={videoDimensions.width}
                              mediaHeight={videoDimensions.height}
                              box={videoWatermarkBox}
                              lockAspect={(videoOptions.mode ?? 'delogo') !== 'delogo' && videoOptions.mode !== 'ai'}
                              onChangeBox={handleVideoBoxDrag}
                              onCommitBox={handleVideoBoxCommit}
                            />
                          )}
                          <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/80 text-[10px] text-slate-400 border border-slate-800 pointer-events-none">
                            Original (drag box to align)
                          </span>
                        </div>
                        <div className="relative aspect-video bg-black/80 rounded-xl overflow-hidden border border-slate-700/80">
                          <img
                            src={videoFrameCleaned}
                            alt="Cleaned frame"
                            className="w-full h-full object-contain"
                          />
                          <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-slate-900/90 text-[10px] text-slate-200 font-medium border border-slate-700">
                            Cleaned preview
                          </span>
                        </div>
                      </div>

                      {/* Magnified Corner Verification for Video */}
                      <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <ZoomIn className="w-3.5 h-3.5 text-slate-400" />
                            <span className="text-xs font-medium text-slate-200">
                              Zoomed watermark region
                            </span>
                            {videoWatermarkBox && (
                              <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                                {videoWatermarkBox.width}×{videoWatermarkBox.height}px @ ({videoWatermarkBox.x},{videoWatermarkBox.y})
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowVideoTargetBox(!showVideoTargetBox)}
                            className="text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                          >
                            {showVideoTargetBox ? 'Hide target box' : 'Show target box'}
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1 text-center">
                            <span className="text-[11px] text-slate-400 block">Before (dashed box = target)</span>
                            <div className="rounded-xl overflow-hidden border border-slate-800 bg-black/70 flex items-center justify-center p-1">
                              <canvas
                                ref={videoZoomOriginalRef}
                                width={240}
                                height={136}
                                className="w-full h-auto object-contain"
                              />
                            </div>
                          </div>
                          <div className="space-y-1 text-center">
                            <span className="text-[11px] text-slate-300 block">After removal</span>
                            <div className="rounded-xl overflow-hidden border border-slate-700/80 bg-black/70 flex items-center justify-center p-1">
                              <canvas
                                ref={videoZoomCleanedRef}
                                width={240}
                                height={136}
                                className="w-full h-auto object-contain"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Cleaned Video Output Player */}
                  {videoCleanedUrl && (
                    <div className="space-y-2">
                      <span className="text-xs font-medium text-slate-200 block">
                        Cleaned video preview:
                      </span>
                      <div className="relative aspect-video bg-black rounded-xl overflow-hidden border border-slate-800">
                        <video src={videoCleanedUrl} controls className="w-full h-full object-contain" />
                      </div>
                    </div>
                  )}

                  {/* Processing Progress Bar */}
                  {isVideoProcessing && (
                    <div className="p-4 rounded-xl bg-slate-900/90 border border-slate-800 space-y-3">
                      <div className="flex items-center justify-between text-xs font-medium text-slate-200">
                        <span className="flex items-center space-x-2">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />
                          <span>Processing video frames locally...</span>
                        </span>
                        <span className="font-mono tabular-nums">{videoProgress}%</span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-white transition-all duration-200"
                          style={{ width: `${videoProgress}%` }}
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          onClick={handleCancelVideo}
                          className="px-3 py-1 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-750 border border-slate-700 text-rose-300 flex items-center space-x-1 transition-colors"
                        >
                          <StopCircle className="w-3.5 h-3.5" />
                          <span>Cancel processing</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {videoError && (
                    <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/80 text-rose-300 text-xs flex items-center space-x-2">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>{videoError}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Video Controls Panel */}
              <div className="lg:col-span-4 space-y-4">
                <div className="bg-slate-900/70 border border-slate-800/80 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                    <div className="flex items-center space-x-2">
                      <Sliders className="w-3.5 h-3.5 text-slate-400" />
                      <h3 className="text-xs font-semibold text-slate-200">
                        Video watermark tuner
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={handleResetVideo}
                      title="Reset video tuner"
                      className="text-xs text-slate-400 hover:text-slate-200 flex items-center space-x-1 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  </div>

                  {/* Presets */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-300 block">
                      Watermark type
                    </label>
                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() => handleVideoPresetSelect('veo3')}
                        className={`p-2.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                          videoPreset === 'veo3' || (videoPreset === 'custom' && videoOptions.mode === 'delogo')
                            ? 'bg-slate-800 border-sky-500/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                            : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        <span className="block font-medium">Veo 3 text logo ("Veo")</span>
                        <span className="text-[10px] text-slate-400 font-mono">Fast delogo patch</span>
                      </button>

                      <button
                        type="button"
                        disabled={isRunningAi}
                        onClick={() => {
                          const updated: WatermarkTunerOptions = {
                            ...VEO3_TEXT_DEFAULTS,
                            ...videoOptions,
                            mode: 'ai',
                          };
                          setVideoOptions(updated);
                          setVideoPreset('custom');
                          renderVideoPreviewFromCache(updated);
                        }}
                        className={`p-2.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer flex items-center justify-between disabled:opacity-60 ${
                          videoOptions.mode === 'ai'
                            ? 'bg-slate-800 border-sky-500/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                            : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center space-x-2">
                          <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
                          <div>
                            <span className="block font-medium">AI Inpaint (LaMa ONNX)</span>
                            <span className="text-[10px] text-slate-400 font-mono">
                              Studio Veo 3 neural fill · {isAiModelCached ? 'Cached' : '~198 MB 1-time'}
                            </span>
                          </div>
                        </div>
                        {isRunningAi && <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />}
                      </button>

                      {aiProgress && (isRunningAi || videoOptions.mode === 'ai') && (
                        <div className="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1.5 text-[11px]">
                          <div className="flex items-center justify-between text-slate-300">
                            <span className="truncate pr-2">{aiProgress.detail}</span>
                            <span className="font-mono tabular-nums text-slate-200">{aiProgress.percent}%</span>
                          </div>
                          <div className="w-full h-1 rounded-full bg-slate-800 overflow-hidden">
                            <div
                              className="h-full bg-sky-400 transition-all duration-200"
                              style={{ width: `${aiProgress.percent}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleVideoPresetSelect('veo')}
                          className={`p-2.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                            videoPreset === 'veo' && videoOptions.mode !== 'smart'
                              ? 'bg-slate-800 border-sky-500/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                              : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <span className="block font-medium">Veo / Flow sparkle</span>
                          <span className="text-[10px] text-slate-500 font-mono">Exact unblend</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const updated: WatermarkTunerOptions = {
                              ...videoOptions,
                              mode: 'smart',
                              feather: videoOptions.feather ?? 2,
                            };
                            setVideoOptions(updated);
                            setVideoPreset('sparkle');
                            renderVideoPreviewFromCache(updated);
                          }}
                          className={`p-2.5 rounded-lg text-xs font-medium border text-left transition-colors cursor-pointer ${
                            videoOptions.mode === 'smart'
                              ? 'bg-slate-800 border-sky-500/80 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                              : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <span className="block font-medium">Sparkle texture fill</span>
                          <span className="text-[10px] text-slate-500 font-mono">Star inpaint</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Sliders */}
                  <div className="space-y-3.5">
                    {videoOptions.mode === 'delogo' ? (
                      <>
                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-300 font-medium">Box width</span>
                            <span className="text-slate-200 font-mono tabular-nums">
                              {(videoOptions.widthScale ?? 1).toFixed(2)}x
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0.5"
                            max="2.5"
                            step="0.05"
                            value={videoOptions.widthScale ?? 1}
                            onChange={(e) => handleVideoTunerChange('widthScale', parseFloat(e.target.value))}
                            className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-300 font-medium">Box height</span>
                            <span className="text-slate-200 font-mono tabular-nums">
                              {(videoOptions.heightScale ?? 1).toFixed(2)}x
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0.5"
                            max="2.5"
                            step="0.05"
                            value={videoOptions.heightScale ?? 1}
                            onChange={(e) => handleVideoTunerChange('heightScale', parseFloat(e.target.value))}
                            className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-300 font-medium">Edge feather</span>
                            <span className="text-slate-200 font-mono tabular-nums">
                              {videoOptions.feather ?? 3}px
                            </span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="10"
                            step="1"
                            value={videoOptions.feather ?? 3}
                            onChange={(e) => handleVideoTunerChange('feather', parseInt(e.target.value))}
                            className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-300 font-medium">Gain (strength)</span>
                            <span className="text-slate-200 font-mono tabular-nums">{videoOptions.gain.toFixed(2)}x</span>
                          </div>
                          <input
                            type="range"
                            min="0.1"
                            max="2.0"
                            step="0.05"
                            value={videoOptions.gain}
                            onChange={(e) => handleVideoTunerChange('gain', parseFloat(e.target.value))}
                            className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-xs">
                            <span className="text-slate-300 font-medium">Mask size scale</span>
                            <span className="text-slate-200 font-mono tabular-nums">{videoOptions.sizeScale.toFixed(2)}x</span>
                          </div>
                          <input
                            type="range"
                            min="0.5"
                            max="2.0"
                            step="0.05"
                            value={videoOptions.sizeScale}
                            onChange={(e) => handleVideoTunerChange('sizeScale', parseFloat(e.target.value))}
                            className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                          />
                        </div>
                      </>
                    )}

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300 font-medium">Position X offset</span>
                        <span className="text-slate-200 font-mono tabular-nums">{videoOptions.offsetX}px</span>
                      </div>
                      <input
                        type="range"
                        min="-300"
                        max="150"
                        step="1"
                        value={videoOptions.offsetX}
                        onChange={(e) => handleVideoTunerChange('offsetX', parseInt(e.target.value))}
                        className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-300 font-medium">Position Y offset</span>
                        <span className="text-slate-200 font-mono tabular-nums">{videoOptions.offsetY}px</span>
                      </div>
                      <input
                        type="range"
                        min="-300"
                        max="150"
                        step="1"
                        value={videoOptions.offsetY}
                        onChange={(e) => handleVideoTunerChange('offsetY', parseInt(e.target.value))}
                        className="w-full accent-sky-400 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Audio Passthrough Notice */}
                  <div className="p-3 rounded-lg bg-slate-950/60 border border-slate-800/80 text-[11px] text-slate-400 space-y-0.5">
                    <span className="font-medium text-slate-200 block">Lossless audio passthrough</span>
                    <p>Original audio packets are demuxed and copied directly without re-encoding, preserving exact audio sync.</p>
                  </div>

                  {/* Action Buttons */}
                  <div className="space-y-2 pt-1">
                    {!videoCleanedUrl ? (
                      <button
                        onClick={handleStartProcessVideo}
                        disabled={isVideoProcessing}
                        className="w-full py-2.5 rounded-lg bg-white hover:bg-slate-100 text-slate-950 font-medium text-xs shadow-sm active:scale-[0.98] transition-colors flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
                      >
                        {isVideoProcessing ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Processing video...</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-4 h-4" />
                            <span>Clean video watermark</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={handleDownloadVideo}
                          className="w-full py-2.5 rounded-lg bg-white hover:bg-slate-100 text-slate-950 font-medium text-xs shadow-sm active:scale-[0.98] transition-colors flex items-center justify-center space-x-2 cursor-pointer"
                        >
                          <Download className="w-4 h-4" />
                          <span>Download cleaned video (.mp4)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (videoCleanedUrl) URL.revokeObjectURL(videoCleanedUrl);
                            setVideoCleanedUrl(null);
                            setVideoCleanedBlob(null);
                          }}
                          className="w-full py-2 rounded-lg bg-slate-800 hover:bg-slate-750 text-slate-300 border border-slate-700/80 font-medium text-xs transition-colors cursor-pointer"
                        >
                          Adjust &amp; re-process
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
