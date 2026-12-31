// The sun over a stone wall, in dots. It stands behind the welcome and unlock
// screens, and during setup it climbs a little with every step. Drawn once per
// change by the browser, so there is no image to load.

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];
const STARS = [[24, 38], [41, 14], [57, 52], [70, 25], [88, 9], [131, 17], [149, 44], [163, 11], [178, 33], [196, 56], [201, 21], [36, 66]];

const PICTURE = { w: 220, h: 160, horizon: 104, r: 60 };
const STRIP = { w: 220, h: 52, horizon: 40, r: 34 };
type Size = typeof PICTURE;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * `rise`: 0 is just below the wall, 1 half a sun on it, 2 a whole sun above it.
 * `moon`: how far the moon is from the middle of the sun, null without one.
 */
function draw(g: CanvasRenderingContext2D, { w, h, horizon, r }: Size, rise: number, moon: number | null, stars: boolean) {
  const free = Math.max(0, rise - 1);
  const radius = r * (1 - free / 3);
  const cy = horizon + (rise < 1 ? (1 - rise) * r : -free * r * 0.87);
  const bright = 0.35 + 0.65 * clamp(rise);
  const dark = moon === null ? 0 : clamp(1.25 - Math.abs(moon) * 1.6);
  const mx = w / 2 + (moon ?? 0) * 2.2 * radius;
  const my = cy - (moon ?? 0) * 0.4 * radius;

  /** Light at one point, 0 to 1. It fades out before every edge of the picture. */
  const light = (x: number, y: number): number => {
    const dx = Math.abs(x - w / 2);
    if (y < horizon) {
      const d = Math.hypot(dx, y - cy);
      if (moon !== null && Math.hypot(x - mx, y - my) <= radius * 0.97) return 0;
      if (d <= radius) return 1 - (0.55 - 0.45 * free) * ((y - cy + radius) / radius) ** 1.8;
      const edge = Math.min(1, (w / 2 - dx) / 36, y / (h * 0.225));
      return edge * ((1 - dark) * (0.42 - 0.12 * free) * bright * Math.exp((radius - d) / (r * 0.367)) + dark * 0.8 * Math.exp((radius - d) / 9));
    }
    const depth = y - horizon;
    const course = Math.floor(depth / 12);
    const joint = depth % 12 < 1 || (x + (course % 2 ? 6 : 23)) % 34 < 1;
    return joint ? 0 : (1 - 0.75 * dark) * bright * (1.05 * Math.exp(-((dx / 62) ** 2)) - depth / (h - horizon + 4));
  };

  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (light(x, y) <= (BAYER[(y % 8) * 8 + (x % 8)] + 0.5) / 64) continue;
      const heat = clamp(y / horizon - 0.35) * 0.9;
      img.data.set([255, Math.round(196 - 66 * heat), Math.round(74 - 34 * heat), 255], (y * w + x) * 4);
    }
  }
  if (stars || dark > 0.7) {
    for (const [x, y] of STARS) if (Math.hypot(x - w / 2, y - cy) > radius + 8) img.data.set([255, 232, 184, 255], (y * w + x) * 4);
  }
  g.putImageData(img, 0, 0);
}

/** Moves the sun from where it is to `rise`. */
function useSun(ref: RefObject<HTMLCanvasElement | null>, size: Size, rise: number, from: number) {
  const now = useRef(from);
  const frame = useRef(0);
  const night = useRef(new Date().getHours() >= 21 || new Date().getHours() < 5);
  const paint = (moon: number | null = null) => {
    const g = ref.current?.getContext("2d");
    if (g) draw(g, size, now.current, moon, size === PICTURE && night.current);
  };
  const play = (ms: number, step: (t: number) => void, end?: () => void) => {
    cancelAnimationFrame(frame.current);
    const start = performance.now();
    const tick = (t: number) => {
      const done = clamp((t - start) / ms);
      step(done);
      if (done < 1) frame.current = requestAnimationFrame(tick);
      else end?.();
    };
    frame.current = requestAnimationFrame(tick);
  };

  useLayoutEffect(() => {
    if (calm()) now.current = rise;
    paint();
    const start = now.current;
    if (start === rise) return;
    play(900, (t) => {
      now.current = start + (rise - start) * (1 - (1 - t) ** 3);
      paint();
    });
  }, [rise]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return function eclipse() {
    now.current = rise;
    play(
      calm() ? 3000 : 6500,
      (t) => {
        const u = t * 2 - 1;
        paint(calm() ? 0 : 1.15 * Math.sign(u) * Math.abs(u) ** 1.7);
      },
      () => paint(),
    );
  };
}

export function Sunrise({ rise = 1, from = rise }: { rise?: number; from?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const eclipse = useSun(ref, PICTURE, rise, from);
  const taps = useRef<number[]>([]);
  return (
    <div
      className="sunrise"
      aria-hidden
      onClick={(e) => {
        taps.current = [...taps.current, e.timeStamp].filter((t) => e.timeStamp - t < 2000);
        if (taps.current.length < 5) return;
        taps.current = [];
        eclipse();
      }}
    >
      <canvas ref={ref} width={PICTURE.w} height={PICTURE.h} />
    </div>
  );
}

/** Progress of the setup: the sun comes up while the wallet takes shape. */
export function Dawn({ rise, from }: { rise: number; from: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useSun(ref, STRIP, rise, from);
  return (
    <div className="dawn" aria-hidden>
      <canvas ref={ref} width={STRIP.w} height={STRIP.h} />
    </div>
  );
}
