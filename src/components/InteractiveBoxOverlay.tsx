import React, { useEffect, useRef, useState } from 'react';
import { WatermarkBox } from '../types';

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

interface InteractiveBoxOverlayProps {
  /** Native media dimensions in pixels */
  mediaWidth: number;
  mediaHeight: number;
  /** Current watermark bounding box in media pixel coordinates */
  box: WatermarkBox;
  /** Lock aspect ratio when resizing (true for square sparkle alpha mode, false for rectangular delogo) */
  lockAspect?: boolean;
  /** Called continuously as the user drags or resizes with updated media-pixel box */
  onChangeBox: (next: { x: number; y: number; width: number; height: number }) => void;
}

/**
 * Pixel-accurate draggable & resizable overlay that automatically accounts for
 * CSS `object-contain` letterboxing inside any responsive preview container.
 */
export const InteractiveBoxOverlay: React.FC<InteractiveBoxOverlayProps> = ({
  mediaWidth,
  mediaHeight,
  box,
  lockAspect = false,
  onChangeBox,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const dragStateRef = useRef<{
    handle: DragHandle;
    startClientX: number;
    startClientY: number;
    startBox: { x: number; y: number; width: number; height: number };
    scale: number;
  } | null>(null);

  useEffect(() => {
    const el = overlayRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ w: rect.width, h: rect.height });
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute object-contain mapping between container CSS pixels and native media pixels
  const scale =
    containerSize.w > 0 && containerSize.h > 0 && mediaWidth > 0 && mediaHeight > 0
      ? Math.min(containerSize.w / mediaWidth, containerSize.h / mediaHeight)
      : 1;

  const renderedW = mediaWidth * scale;
  const renderedH = mediaHeight * scale;
  const padX = (containerSize.w - renderedW) / 2;
  const padY = (containerSize.h - renderedH) / 2;

  const boxLeft = padX + box.x * scale;
  const boxTop = padY + box.y * scale;
  const boxW = Math.max(12, box.width * scale);
  const boxH = Math.max(12, box.height * scale);

  const startDrag = (handle: DragHandle, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = {
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startBox: { x: box.x, y: box.y, width: box.width, height: box.height },
      scale: scale || 1,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const st = dragStateRef.current;
    if (!st) return;
    e.preventDefault();
    e.stopPropagation();

    const dx = Math.round((e.clientX - st.startClientX) / st.scale);
    const dy = Math.round((e.clientY - st.startClientY) / st.scale);
    const s = st.startBox;
    const minSize = 12;

    if (st.handle === 'move') {
      const nx = Math.max(0, Math.min(mediaWidth - s.width, s.x + dx));
      const ny = Math.max(0, Math.min(mediaHeight - s.height, s.y + dy));
      onChangeBox({ x: nx, y: ny, width: s.width, height: s.height });
      return;
    }

    let nx = s.x;
    let ny = s.y;
    let nw = s.width;
    let nh = s.height;

    if (st.handle === 'se') {
      nw = Math.max(minSize, Math.min(mediaWidth - s.x, s.width + dx));
      nh = lockAspect ? nw : Math.max(minSize, Math.min(mediaHeight - s.y, s.height + dy));
      if (lockAspect) {
        const clamped = Math.min(nw, mediaWidth - s.x, mediaHeight - s.y);
        nw = clamped;
        nh = clamped;
      }
    } else if (st.handle === 'sw') {
      const right = s.x + s.width;
      nw = Math.max(minSize, Math.min(right, s.width - dx));
      nh = lockAspect ? nw : Math.max(minSize, Math.min(mediaHeight - s.y, s.height + dy));
      if (lockAspect) {
        const clamped = Math.min(nw, right, mediaHeight - s.y);
        nw = clamped;
        nh = clamped;
      }
      nx = right - nw;
    } else if (st.handle === 'ne') {
      const bottom = s.y + s.height;
      nw = Math.max(minSize, Math.min(mediaWidth - s.x, s.width + dx));
      nh = lockAspect ? nw : Math.max(minSize, Math.min(bottom, s.height - dy));
      if (lockAspect) {
        const clamped = Math.min(nw, mediaWidth - s.x, bottom);
        nw = clamped;
        nh = clamped;
      }
      ny = bottom - nh;
    } else if (st.handle === 'nw') {
      const right = s.x + s.width;
      const bottom = s.y + s.height;
      nw = Math.max(minSize, Math.min(right, s.width - dx));
      nh = lockAspect ? nw : Math.max(minSize, Math.min(bottom, s.height - dy));
      if (lockAspect) {
        const clamped = Math.min(nw, right, bottom);
        nw = clamped;
        nh = clamped;
      }
      nx = right - nw;
      ny = bottom - nh;
    }

    onChangeBox({ x: nx, y: ny, width: nw, height: nh });
  };

  const endDrag = (e: React.PointerEvent) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  const handleClass =
    'absolute w-3 h-3 rounded-sm bg-sky-400 border border-slate-950 shadow-sm hover:scale-125 transition-transform';

  return (
    <div
      ref={overlayRef}
      className="absolute inset-0 pointer-events-none select-none z-20"
      aria-label="Interactive watermark alignment box"
    >
      {containerSize.w > 0 && (
        <div
          role="application"
          aria-label="Drag to reposition watermark box"
          onPointerDown={(e) => startDrag('move', e)}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          className="absolute pointer-events-auto cursor-move border-[1.5px] border-dashed border-sky-400 bg-sky-400/15 hover:bg-sky-400/20 transition-colors"
          style={{
            left: `${boxLeft}px`,
            top: `${boxTop}px`,
            width: `${boxW}px`,
            height: `${boxH}px`,
            touchAction: 'none',
          }}
        >
          {/* Corner Resize Handles */}
          <div
            onPointerDown={(e) => startDrag('nw', e)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className={`${handleClass} -top-1.5 -left-1.5 cursor-nwse-resize`}
            style={{ touchAction: 'none' }}
          />
          <div
            onPointerDown={(e) => startDrag('ne', e)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className={`${handleClass} -top-1.5 -right-1.5 cursor-nesw-resize`}
            style={{ touchAction: 'none' }}
          />
          <div
            onPointerDown={(e) => startDrag('sw', e)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className={`${handleClass} -bottom-1.5 -left-1.5 cursor-nesw-resize`}
            style={{ touchAction: 'none' }}
          />
          <div
            onPointerDown={(e) => startDrag('se', e)}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className={`${handleClass} -bottom-1.5 -right-1.5 cursor-nwse-resize`}
            style={{ touchAction: 'none' }}
          />
        </div>
      )}
    </div>
  );
};
