import {
  useEffect,
  useRef,
  useId,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { X } from "lucide-react";

type DragSample = {
  y: number;
  time: number;
};

type DragState = {
  pointerId: number;
  startY: number;
  startOffset: number;
  samples: DragSample[];
};

function rubberband(distance: number, dimension: number) {
  const constant = 0.35;
  return (
    (distance * dimension * constant) /
    (dimension + constant * Math.abs(distance))
  );
}

function projectedOffset(offset: number, velocity: number) {
  const decelerationRate = 0.99;
  return (
    offset + (velocity / 1000) * (decelerationRate / (1 - decelerationRate))
  );
}

function canScrollAxis(
  el: HTMLElement,
  axis: "x" | "y",
  delta: number,
): boolean {
  const style = getComputedStyle(el);
  const overflow = axis === "y" ? style.overflowY : style.overflowX;
  if (overflow !== "auto" && overflow !== "scroll") {
    return false;
  }
  const scrollSize = axis === "y" ? el.scrollHeight : el.scrollWidth;
  const clientSize = axis === "y" ? el.clientHeight : el.clientWidth;
  if (scrollSize <= clientSize + 1) {
    return false;
  }
  const scrollPos = axis === "y" ? el.scrollTop : el.scrollLeft;
  if (delta < 0) {
    return scrollPos > 0;
  }
  if (delta > 0) {
    return scrollPos + clientSize < scrollSize - 1;
  }
  return true;
}

function hasScrollableAncestor(
  target: EventTarget | null,
  boundary: HTMLElement,
  axis: "x" | "y",
  delta: number,
): boolean {
  let node = target instanceof Element ? target : null;
  while (node && node !== boundary) {
    if (node instanceof HTMLElement && canScrollAxis(node, axis, delta)) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

export function Sheet({
  title,
  className = "",
  children,
  onClose,
}: {
  title: string;
  className?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  const offset = useRef(0);
  const panelHeight = useRef(1);
  const animation = useRef<number | null>(null);
  const closing = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = useId();

  function stopAnimation() {
    if (animation.current !== null) {
      cancelAnimationFrame(animation.current);
      animation.current = null;
    }
  }

  function renderOffset(value: number) {
    offset.current = value;
    const el = panel.current;
    if (!el) {
      return;
    }
    el.style.transform = `translate3d(-50%, ${value}px, 0)`;
    const progress = Math.min(1, Math.max(0, value / panelHeight.current));
    if (backdrop.current) {
      backdrop.current.style.opacity = String(1 - progress);
    }
  }

  function clearOffset() {
    offset.current = 0;
    panel.current?.style.removeProperty("transform");
    panel.current?.style.removeProperty("will-change");
    backdrop.current?.style.removeProperty("opacity");
  }

  function animateTo(
    target: number,
    initialVelocity: number,
    onComplete?: () => void,
  ) {
    stopAnimation();
    const reducedMotion = matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reducedMotion) {
      if (target === 0) {
        clearOffset();
      } else {
        renderOffset(target);
      }
      onComplete?.();
      return;
    }

    let position = offset.current;
    let velocity = initialVelocity;
    let previousTime = performance.now();
    panel.current?.style.setProperty("will-change", "transform");
    const step = (time: number) => {
      const elapsed = Math.min((time - previousTime) / 1000, 1 / 30);
      previousTime = time;
      const acceleration = -420 * (position - target) - 41 * velocity;
      velocity += acceleration * elapsed;
      position += velocity * elapsed;
      renderOffset(position);
      if (Math.abs(position - target) < 0.5 && Math.abs(velocity) < 8) {
        animation.current = null;
        if (target === 0) {
          clearOffset();
        } else {
          renderOffset(target);
        }
        onComplete?.();
        return;
      }
      animation.current = requestAnimationFrame(step);
    };
    animation.current = requestAnimationFrame(step);
  }

  function resetPanel(velocity = 0) {
    animateTo(0, velocity);
  }

  function dismissPanel(velocity: number) {
    const el = panel.current;
    if (!el || closing.current) {
      return;
    }
    closing.current = true;
    panelHeight.current = Math.max(1, el.offsetHeight);
    animateTo(panelHeight.current + 48, Math.max(0, velocity), () => {
      onCloseRef.current();
      requestAnimationFrame(() => {
        if (panel.current?.isConnected) {
          closing.current = false;
          resetPanel();
        }
      });
    });
  }

  function startDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || closing.current) {
      return;
    }
    if ((event.target as HTMLElement).closest("button")) {
      return;
    }
    if (
      ref.current?.closest(".reader") &&
      matchMedia("(orientation: landscape)").matches
    ) {
      return;
    }
    stopAnimation();
    if (backdrop.current) {
      backdrop.current.style.animation = "none";
    }
    panelHeight.current = Math.max(1, panel.current?.offsetHeight ?? 1);
    panel.current?.style.setProperty("will-change", "transform");
    drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startOffset: offset.current,
      samples: [{ y: event.clientY, time: event.timeStamp }],
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function moveDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    const el = panel.current;
    if (!current || current.pointerId !== event.pointerId || !el) {
      return;
    }
    const rawOffset = current.startOffset + event.clientY - current.startY;
    renderOffset(
      rawOffset >= 0 ? rawOffset : -rubberband(-rawOffset, panelHeight.current),
    );
    current.samples.push({ y: event.clientY, time: event.timeStamp });
    current.samples = current.samples.filter(
      (sample) => event.timeStamp - sample.time <= 120,
    );
  }

  function finishDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    const el = panel.current;
    if (!current || current.pointerId !== event.pointerId || !el) {
      return;
    }
    drag.current = null;
    const samples = [
      ...current.samples,
      { y: event.clientY, time: event.timeStamp },
    ];
    const first = samples[0];
    const last = samples[samples.length - 1];
    const elapsed = last.time - first.time;
    const velocity = elapsed > 0 ? ((last.y - first.y) / elapsed) * 1000 : 0;
    const threshold = Math.min(180, Math.max(96, panelHeight.current * 0.3));
    const shouldDismiss =
      offset.current > 24 &&
      (offset.current >= threshold ||
        velocity >= 900 ||
        projectedOffset(offset.current, velocity) >= threshold);
    if (shouldDismiss) {
      dismissPanel(velocity);
    } else {
      resetPanel(velocity);
    }
  }

  function cancelDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) {
      return;
    }
    drag.current = null;
    resetPanel();
  }

  useEffect(() => {
    const el = ref.current!;
    const previous = document.activeElement as HTMLElement;
    el.showModal();

    let lastTouchX = 0;
    let lastTouchY = 0;
    let touchInRange = false;

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        return;
      }
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const axis = horizontal ? "x" : "y";
      const delta = horizontal ? event.deltaX : event.deltaY;
      if (!hasScrollableAncestor(event.target, el, axis, delta)) {
        event.preventDefault();
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        return;
      }
      lastTouchX = event.touches[0].clientX;
      lastTouchY = event.touches[0].clientY;
      touchInRange =
        event.target instanceof Element &&
        Boolean(event.target.closest('input[type="range"]'));
    };

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1 || touchInRange || drag.current) {
        return;
      }
      const touch = event.touches[0];
      const deltaX = lastTouchX - touch.clientX;
      const deltaY = lastTouchY - touch.clientY;
      lastTouchX = touch.clientX;
      lastTouchY = touch.clientY;
      if (deltaX === 0 && deltaY === 0) {
        return;
      }
      const horizontal = Math.abs(deltaX) > Math.abs(deltaY);
      const axis = horizontal ? "x" : "y";
      const delta = horizontal ? deltaX : deltaY;
      if (!hasScrollableAncestor(event.target, el, axis, delta)) {
        event.preventDefault();
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });

    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      stopAnimation();
      el.close();
      previous?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`sheet ${className}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget || e.target === backdrop.current) {
          onClose();
        }
      }}
    >
      <div ref={backdrop} className="sheet-backdrop" aria-hidden="true" />
      <div ref={panel} className="sheet-motion">
        <div className="sheet-inner">
          <div
            className="sheet-top"
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={finishDrag}
            onPointerCancel={cancelDrag}
            onLostPointerCapture={cancelDrag}
          >
            <div className="sheet-drag-region" aria-hidden="true">
              <div className="handle" />
            </div>
            <header>
              <h2 id={titleId}>{title}</h2>
              <button className="icon" aria-label="关闭" onClick={onClose}>
                <X size={22} />
              </button>
            </header>
          </div>
          <div className="sheet-body">{children}</div>
        </div>
        <div className="sheet-drag-fill" aria-hidden="true" />
      </div>
    </dialog>
  );
}
