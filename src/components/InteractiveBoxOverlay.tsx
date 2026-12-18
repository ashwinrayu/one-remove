import React, { useEffect, useRef, useState } from 'react';
import { WatermarkBox } from '../types';

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

export interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface InteractiveBoxOverlayProps {
  /** Native media dimensions in pixels */
  mediaWidth: number;
  mediaHeight: number;
  /** Current watermark bounding box in media pixel coordinates */
  box: WatermarkBox;
  /** Lock aspect ratio when resizing (true for square star mode, false for rectangular delogo) */
  lockAspect?: boolean;
  /** Called continuously at 60fps as the user drags or resizes */
  onChangeBox: (next: BoxRect) => void;
  /** Called once when the user releases the mouse/touch so heavy export encoding runs once */
  onCommitBox?: (next: BoxRect) => void;
}

/**
 * Rock-solid 60fps draggable & resizable overlay using synchronous window-level listeners.
 * Automatically maps CSS coordinates through `object-contain` letterboxing to exact native media pixels.
 */
export const InteractiveBoxOverlay: React.FC<InteractiveBoxOverlayProps> = ({
  mediaWidth,
  mediaHeight,
  box,
  lockAspect = false,
  onChangeBox,
  onCommitBox,
}) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const onChangeRef = useRef(onChangeBox);
  const onCommitRef = useRef(onCommitBox);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    onChangeRef.current = onChangeBox;
    onCommitRef.current = onCommitBox;
  }, [onChangeBox, onCommitBox]);

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
    };
  }, []);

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
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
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
  const boxW = Math.max(16, box.width * scale);
  const boxH = Math.max(16, box.height * scale);

  const beginDrag = (
    handle: DragHandle,
    startClientX: number,
    startClientY: number,
    initialBox?: BoxRect
  ) => {
    // Clean up any stale drag listener first
    cleanupDragRef.current?.();

    const startBox: BoxRect = initialBox ?? {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    };
    let lastBox: BoxRect = startBox;
    const activeScale = scale || 1;
    const minSize = 12;

    const computeNextBox = (clientX: number, clientY: number): BoxRect => {
      const dx = Math.round((clientX - startClientX) / activeScale);
      const dy = Math.round((clientY - startClientY) / activeScale);

      if (handle === 'move') {
        const nx = Math.max(0, Math.min(mediaWidth - startBox.width, startBox.x + dx));
        const ny = Math.max(0, Math.min(mediaHeight - startBox.height, startBox.y + dy));
        return { x: nx, y: ny, width: startBox.width, height: startBox.height };
      }

      let nx = startBox.x;
      let ny = startBox.y;
      let nw = startBox.width;
      let nh = startBox.height;

      if (handle === 'se') {
        nw = Math.max(minSize, Math.min(mediaWidth - startBox.x, startBox.width + dx));
        nh = lockAspect ? nw : Math.max(minSize, Math.min(mediaHeight - startBox.y, startBox.height + dy));
        if (lockAspect) {
          const clamped = Math.min(nw, mediaWidth - startBox.x, mediaHeight - startBox.y);
          nw = clamped;
          nh = clamped;
        }
      } else if (handle === 'sw') {
        const right = startBox.x + startBox.width;
        nw = Math.max(minSize, Math.min(right, startBox.width - dx));
        nh = lockAspect ? nw : Math.max(minSize, Math.min(mediaHeight - startBox.y, startBox.height + dy));
        if (lockAspect) {
          const clamped = Math.min(nw, right, mediaHeight - startBox.y);
          nw = clamped;
          nh = clamped;
        }
        nx = right - nw;
      } else if (handle === 'ne') {
        const bottom = startBox.y + startBox.height;
        nw = Math.max(minSize, Math.min(mediaWidth - startBox.x, startBox.width + dx));
        nh = lockAspect ? nw : Math.max(minSize, Math.min(bottom, startBox.height - dy));
        if (lockAspect) {
          const clamped = Math.min(nw, mediaWidth - startBox.x, bottom);
          nw = clamped;
          nh = clamped;
        }
        ny = bottom - nh;
      } else if (handle === 'nw') {
        const right = startBox.x + startBox.width;
        const bottom = startBox.y + startBox.height;
        nw = Math.max(minSize, Math.min(right, startBox.width - dx));
        nh = lockAspect ? nw : Math.max(minSize, Math.min(bottom, startBox.height - dy));
        if (lockAspect) {
          const clamped = Math.min(nw, right, bottom);
          nw = clamped;
          nh = clamped;
        }
        nx = right - nw;
        ny = bottom - nh;
      }

      return { x: nx, y: ny, width: nw, height: nh };
    };

    const onMouseMove = (e: MouseEvent) => {
      e.preventDefault();
      lastBox = computeNextBox(e.clientX, e.clientY);
      onChangeRef.current(lastBox);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        e.preventDefault();
        lastBox = computeNextBox(e.touches[0].clientX, e.touches[0].clientY);
        onChangeRef.current(lastBox);
      }
    };

    const cleanup = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onEnd);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      cleanupDragRef.current = null;
    };

    const onEnd = () => {
      cleanup();
      onCommitRef.current?.(lastBox);
    };

    // Attach synchronously right inside mousedown/touchstart — zero React render delay!
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onEnd);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    cleanupDragRef.current = cleanup;
  };

  // Clicking anywhere on the media canvas immediately jumps the box there and begins dragging
  const handleBackdropStart = (clientX: number, clientY: number) => {
    const el = overlayRef.current;
    if (!el || scale <= 0) return;
    const rect = el.getBoundingClientRect();
    const relX = clientX - rect.left - padX;
    const relY = clientY - rect.top - padY;
    const mediaX = Math.round(relX / scale - box.width / 2);
    const mediaY = Math.round(relY / scale - box.height / 2);
    const jumped: BoxRect = {
      x: Math.max(0, Math.min(mediaWidth - box.width, mediaX)),
      y: Math.max(0, Math.min(mediaHeight - box.height, mediaY)),
      width: box.width,
      height: box.height,
    };
    onChangeRef.current(jumped);
    beginDrag('move', clientX, clientY, jumped);
  };

  const handleClass =
    'absolute w-3.5 h-3.5 rounded-sm bg-sky-400 border-2 border-slate-950 shadow-md hover:scale-125 transition-transform';

  return (
    <div
      ref={overlayRef}
      onMouseDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        handleBackdropStart(e.clientX, e.clientY);
      }}
      onTouchStart={(e) => {
        if (e.touches.length > 0) {
          e.stopPropagation();
          handleBackdropStart(e.touches[0].clientX, e.touches[0].clientY);
        }
      }}
      className="absolute inset-0 select-none z-20 cursor-crosshair"
      style={{ touchAction: 'none' }}
      aria-label="Interactive watermark alignment canvas"
    >
      {containerSize.w > 0 && (
        <div
          role="application"
          aria-label="Drag to reposition watermark box"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            beginDrag('move', e.clientX, e.clientY);
          }}
          onTouchStart={(e) => {
            if (e.touches.length > 0) {
              e.stopPropagation();
              beginDrag('move', e.touches[0].clientX, e.touches[0].clientY);
            }
          }}
          className="absolute cursor-move border-2 border-dashed border-sky-400 bg-sky-400/15 hover:bg-sky-400/25"
          style={{
            left: `${boxLeft}px`,
            top: `${boxTop}px`,
            width: `${boxW}px`,
            height: `${boxH}px`,
            touchAction: 'none',
          }}
        >
          {/* Corner Resize Handles */}
          {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => {
            const posClass =
              corner === 'nw'
                ? '-top-2 -left-2 cursor-nwse-resize'
                : corner === 'ne'
                  ? '-top-2 -right-2 cursor-nesw-resize'
                  : corner === 'sw'
                    ? '-bottom-2 -left-2 cursor-nesw-resize'
                    : '-bottom-2 -right-2 cursor-nwse-resize';

            return (
              <div
                key={corner}
                data-handle={corner}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  beginDrag(corner, e.clientX, e.clientY);
                }}
                onTouchStart={(e) => {
                  if (e.touches.length > 0) {
                    e.stopPropagation();
                    beginDrag(corner, e.touches[0].clientX, e.touches[0].clientY);
                  }
                }}
                className={`${handleClass} ${posClass}`}
                style={{ touchAction: 'none' }}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
