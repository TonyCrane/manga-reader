import { useCallback, useEffect, useRef, type RefObject } from "react";

type Point = { x: number; y: number };
type ViewState = { scale: number; x: number; y: number };
type Sample = { x: number; y: number; time: number };

function rubberband(overshoot: number, dimension: number, constant = 0.35) {
  return (
    (overshoot * dimension * constant) /
    (dimension + constant * Math.abs(overshoot))
  );
}

function project(velocity: number, decelerationRate = 0.994) {
  return (velocity / 1000) * (decelerationRate / (1 - decelerationRate));
}

function clampWithRubberband(value: number, limit: number, dimension: number) {
  if (value > limit) {
    return limit + rubberband(value - limit, dimension, 0.45);
  }
  if (value < -limit) {
    return -limit - rubberband(-limit - value, dimension, 0.45);
  }
  return value;
}

function computeVelocity(
  samples: Sample[],
  endX: number,
  endY: number,
  now: number,
): Point {
  if (!samples.length) {
    return { x: 0, y: 0 };
  }
  const lastSample = samples[samples.length - 1];
  if (now - lastSample.time > 80) {
    return { x: 0, y: 0 };
  }
  const list =
    now > lastSample.time && now - lastSample.time <= 80
      ? [...samples, { x: endX, y: endY, time: now }]
      : samples;
  if (list.length < 2) {
    return { x: 0, y: 0 };
  }
  const recent = list.filter((s) => now - s.time <= 80);
  const pair = recent.length >= 2 ? recent : list.slice(-2);
  const first = pair[0];
  const last = pair[pair.length - 1];
  const elapsed = last.time - first.time;
  if (elapsed <= 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: ((last.x - first.x) / elapsed) * 1000,
    y: ((last.y - first.y) / elapsed) * 1000,
  };
}

export function useGestures(
  ref: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  onTurn: (direction: number) => void,
  onMenu: () => void,
  onSpread: () => void,
  canTurn: (direction: number) => boolean,
) {
  const viewRef = useRef<ViewState>({ scale: 1, x: 0, y: 0 });
  const dragRef = useRef(0);
  const dragAnim = useRef(0);
  const viewAnim = useRef(0);
  const fallbackReset = useRef(0);
  const callbacks = useRef({ onTurn, onMenu, onSpread, canTurn });
  callbacks.current = { onTurn, onMenu, onSpread, canTurn };

  const applyDrag = useCallback(
    (x: number) => {
      dragRef.current = x;
      const el = ref.current;
      if (!el) {
        return;
      }
      for (const child of el.children) {
        const frame = child as HTMLElement;
        const dir = Number(frame.dataset.direction);
        if (Number.isNaN(dir)) {
          continue;
        }
        if (x === 0) {
          frame.style.removeProperty("transform");
        } else {
          frame.style.transform = `translate3d(calc(${-dir * 100}% + ${x}px), 0, 0)`;
        }
      }
    },
    [ref],
  );

  const applyView = useCallback(
    (next: ViewState) => {
      viewRef.current = next;
      const el = ref.current;
      if (!el) {
        return;
      }
      const spread = el.querySelector<HTMLElement>("[data-active-spread]");
      if (!spread) {
        return;
      }
      if (next.scale === 1 && next.x === 0 && next.y === 0) {
        spread.style.removeProperty("transform");
      } else {
        spread.style.transform = `translate3d(${next.x}px, ${next.y}px, 0) scale(${next.scale})`;
      }
    },
    [ref],
  );

  const stopAnimations = useCallback(() => {
    cancelAnimationFrame(dragAnim.current);
    cancelAnimationFrame(viewAnim.current);
    cancelAnimationFrame(fallbackReset.current);
    dragAnim.current = 0;
    viewAnim.current = 0;
    fallbackReset.current = 0;
  }, []);

  const reset = useCallback(() => {
    stopAnimations();
    applyDrag(0);
    applyView({ scale: 1, x: 0, y: 0 });
  }, [applyDrag, applyView, stopAnimations]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) {
      return;
    }
    const points = new Map<number, Point>();
    let start: Point = { x: 0, y: 0 };
    let base: ViewState = viewRef.current;
    let startTime = 0;
    let hadTwo = false;
    let moved = false;
    let distance = 0;
    let center: Point = { x: 0, y: 0 };
    let grab = 0;
    let panBase: Point = { x: 0, y: 0 };
    let samples: Sample[] = [];
    let horizontal = false;
    let lastZoomTap = { time: 0, x: 0, y: 0 };

    const reducedMotion = () =>
      matchMedia("(prefers-reduced-motion: reduce)").matches;

    const boundsFor = (scale: number) => ({
      maxX: Math.max(0, (el.clientWidth * (scale - 1)) / 2),
      maxY: Math.max(0, (el.clientHeight * (scale - 1)) / 2),
    });

    const settleDrag = (
      target: number,
      direction: number,
      initialVelocity: number,
    ) => {
      cancelAnimationFrame(dragAnim.current);
      cancelAnimationFrame(fallbackReset.current);
      const finish = () => {
        dragAnim.current = 0;
        if (direction) {
          applyDrag(target);
          callbacks.current.onTurn(direction);
          fallbackReset.current = requestAnimationFrame(() => {
            fallbackReset.current = 0;
            if (dragRef.current === target) {
              applyDrag(0);
            }
          });
        } else {
          applyDrag(0);
        }
      };
      if (reducedMotion()) {
        finish();
        return;
      }
      let v = initialVelocity;
      let time = performance.now();
      const tick = (now: number) => {
        const dt = Math.min((now - time) / 1000, 0.032);
        time = now;
        v += ((target - dragRef.current) * 440 - v * 42) * dt;
        const x = dragRef.current + v * dt;
        if (Math.abs(target - x) < 0.5 && Math.abs(v) < 8) {
          finish();
          return;
        }
        applyDrag(x);
        dragAnim.current = requestAnimationFrame(tick);
      };
      dragAnim.current = requestAnimationFrame(tick);
    };

    const settleView = (target: ViewState, initialVelocity: Point) => {
      cancelAnimationFrame(viewAnim.current);
      if (reducedMotion()) {
        applyView(target);
        return;
      }
      let { scale, x, y } = viewRef.current;
      let vx = initialVelocity.x;
      let vy = initialVelocity.y;
      let vs = 0;
      let time = performance.now();
      const tick = (now: number) => {
        const dt = Math.min((now - time) / 1000, 0.032);
        time = now;
        vx += ((target.x - x) * 340 - vx * 37) * dt;
        vy += ((target.y - y) * 340 - vy * 37) * dt;
        vs += ((target.scale - scale) * 380 - vs * 39) * dt;
        x += vx * dt;
        y += vy * dt;
        scale += vs * dt;
        const settled =
          Math.abs(target.x - x) < 0.5 &&
          Math.abs(target.y - y) < 0.5 &&
          Math.abs(target.scale - scale) < 0.002 &&
          Math.abs(vx) < 8 &&
          Math.abs(vy) < 8 &&
          Math.abs(vs) < 0.05;
        if (settled) {
          viewAnim.current = 0;
          applyView(target);
          return;
        }
        applyView({ scale, x, y });
        viewAnim.current = requestAnimationFrame(tick);
      };
      viewAnim.current = requestAnimationFrame(tick);
    };

    const pair = () => {
      const [a, b] = [...points.values()];
      return {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      };
    };

    const down = (e: PointerEvent) => {
      if (e.button !== 0) {
        return;
      }
      if ((e.target as HTMLElement).closest("button")) {
        return;
      }
      stopAnimations();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable.
      }
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (points.size === 1) {
        start = { x: e.clientX, y: e.clientY };
        base = viewRef.current;
        panBase = { x: base.x, y: base.y };
        grab = dragRef.current;
        samples = [{ x: e.clientX, y: e.clientY, time: e.timeStamp }];
        horizontal = Math.abs(grab) > 1;
        startTime = Date.now();
        hadTwo = false;
        moved = false;
      } else if (points.size === 2) {
        hadTwo = true;
        applyDrag(0);
        const p = pair();
        distance = p.distance;
        center = p.center;
        base = viewRef.current;
      }
    };

    const move = (e: PointerEvent) => {
      if (!points.has(e.pointerId)) {
        return;
      }
      points.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (
        Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10 &&
        points.size === 1 &&
        !hadTwo
      ) {
        moved = true;
      }
      if (points.size === 2) {
        const p = pair();
        if (
          Math.abs(p.distance - distance) > 8 ||
          Math.hypot(p.center.x - center.x, p.center.y - center.y) > 8
        ) {
          moved = true;
        }
        const scale = Math.max(
          0.7,
          Math.min(5, (base.scale * p.distance) / Math.max(1, distance)),
        );
        const rect = el.getBoundingClientRect();
        const ox = center.x - rect.left - rect.width / 2;
        const oy = center.y - rect.top - rect.height / 2;
        applyView({
          scale,
          x: p.center.x - center.x + ox - ((ox - base.x) * scale) / base.scale,
          y: p.center.y - center.y + oy - ((oy - base.y) * scale) / base.scale,
        });
      } else if (points.size === 1 && viewRef.current.scale > 1.02 && !hadTwo) {
        samples.push({ x: e.clientX, y: e.clientY, time: e.timeStamp });
        if (samples.length > 2) {
          const fresh = samples.filter((s) => e.timeStamp - s.time <= 80);
          samples = fresh.length >= 2 ? fresh : samples.slice(-2);
        }
        const { maxX, maxY } = boundsFor(viewRef.current.scale);
        const rawX = panBase.x + (e.clientX - start.x);
        const rawY = panBase.y + (e.clientY - start.y);
        applyView({
          scale: viewRef.current.scale,
          x: clampWithRubberband(rawX, maxX, el.clientWidth),
          y: clampWithRubberband(rawY, maxY, el.clientHeight),
        });
      } else if (points.size === 1 && !hadTwo) {
        samples.push({ x: e.clientX, y: e.clientY, time: e.timeStamp });
        if (samples.length > 2) {
          const fresh = samples.filter((s) => e.timeStamp - s.time <= 80);
          samples = fresh.length >= 2 ? fresh : samples.slice(-2);
        }
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        if (
          !horizontal &&
          Math.abs(dx) > 10 &&
          Math.abs(dx) > Math.abs(dy) * 1.25
        ) {
          horizontal = true;
        }
        if (horizontal) {
          const raw = grab + dx;
          const width = el.clientWidth;
          const x = callbacks.current.canTurn(raw > 0 ? 1 : -1)
            ? Math.max(-width, Math.min(width, raw))
            : rubberband(raw, width, 0.35);
          applyDrag(x);
        }
      }
    };

    const settleCurrentZoom = (velocity: Point) => {
      if (viewRef.current.scale <= 1.02) {
        settleView({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 });
        return;
      }
      const { maxX, maxY } = boundsFor(viewRef.current.scale);
      const projectedX = viewRef.current.x + project(velocity.x, 0.992);
      const projectedY = viewRef.current.y + project(velocity.y, 0.992);
      const targetX = Math.max(-maxX, Math.min(maxX, projectedX));
      const targetY = Math.max(-maxY, Math.min(maxY, projectedY));
      settleView(
        { scale: viewRef.current.scale, x: targetX, y: targetY },
        velocity,
      );
    };

    const up = (e: PointerEvent) => {
      if (!points.has(e.pointerId)) {
        return;
      }
      points.delete(e.pointerId);
      if (points.size) {
        return;
      }
      if (hadTwo) {
        if (!moved && Date.now() - startTime < 320) {
          callbacks.current.onSpread();
        }
        settleCurrentZoom({ x: 0, y: 0 });
        return;
      }
      if (viewRef.current.scale > 1.02) {
        if (!moved) {
          const now = Date.now();
          if (
            now - lastZoomTap.time < 280 &&
            Math.hypot(e.clientX - lastZoomTap.x, e.clientY - lastZoomTap.y) <
              36
          ) {
            lastZoomTap = { time: 0, x: 0, y: 0 };
            settleView({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 });
            return;
          }
          lastZoomTap = { time: now, x: e.clientX, y: e.clientY };
          return;
        }
        const velocity = computeVelocity(
          samples,
          e.clientX,
          e.clientY,
          e.timeStamp,
        );
        settleCurrentZoom(velocity);
        return;
      }
      if (horizontal) {
        const velocity = computeVelocity(
          samples,
          e.clientX,
          e.clientY,
          e.timeStamp,
        ).x;
        const width = Math.max(1, el.clientWidth);
        const drag = dragRef.current;
        const projectedRatio = drag / width + project(velocity, 0.998) / 390;
        const direction = projectedRatio > 0 ? 1 : -1;
        const shouldTurn =
          Math.abs(drag) >= 16 &&
          Math.abs(projectedRatio) >= 0.5 &&
          callbacks.current.canTurn(direction);
        const clampedVelocity = Math.max(-3200, Math.min(3200, velocity));
        settleDrag(
          shouldTurn ? direction * width : 0,
          shouldTurn ? direction : 0,
          clampedVelocity,
        );
        return;
      }
      if (!moved) {
        const rect = el.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        if (x < 0.3) {
          callbacks.current.onTurn(1);
        } else if (x > 0.7) {
          callbacks.current.onTurn(-1);
        } else {
          callbacks.current.onMenu();
        }
      }
    };

    const cancel = () => {
      points.clear();
      if (viewRef.current.scale > 1.02) {
        settleCurrentZoom({ x: 0, y: 0 });
      } else if (Math.abs(dragRef.current) > 0.5) {
        settleDrag(0, 0, 0);
      } else {
        reset();
      }
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    return () => {
      stopAnimations();
      applyDrag(0);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
    };
  }, [ref, enabled, applyDrag, applyView, reset, stopAnimations]);

  return { reset };
}
