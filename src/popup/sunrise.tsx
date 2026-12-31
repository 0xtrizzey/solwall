// The picture behind the welcome and unlock screens: the sun coming up over a
// stone wall, in dots. Drawn once by the browser, so there is no image to load.

import { useEffect, useRef } from "react";

const W = 220;
const H = 160;
const HORIZON = 104;
const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21];

/** Light at one point, 0 to 1. It fades out before every edge of the picture. */
function light(x: number, y: number): number {
  const dx = Math.abs(x - W / 2);
  if (y < HORIZON) {
    const d = Math.hypot(dx, y - HORIZON);
    if (d <= 60) return 1 - 0.55 * ((y - HORIZON + 60) / 60) ** 1.8;
    return 0.42 * Math.exp(-(d - 60) / 22) * Math.min(1, (W / 2 - dx) / 36, y / 36);
  }
  const depth = y - HORIZON;
  const course = Math.floor(depth / 12);
  const joint = depth % 12 < 1 || (x + (course % 2 ? 6 : 23)) % 34 < 1;
  return joint ? 0 : 1.05 * Math.exp(-((dx / 62) ** 2)) - depth / 60;
}

export function Sunrise() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current!.getContext("2d")!;
    const img = g.createImageData(W, H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (light(x, y) <= (BAYER[(y % 8) * 8 + (x % 8)] + 0.5) / 64) continue;
        const heat = Math.min(1, Math.max(0, y / HORIZON - 0.35)) * 0.9;
        img.data.set([255, Math.round(196 - 66 * heat), Math.round(74 - 34 * heat), 255], (y * W + x) * 4);
      }
    }
    g.putImageData(img, 0, 0);
  }, []);
  return (
    <div className="sunrise" aria-hidden>
      <canvas ref={ref} width={W} height={H} />
    </div>
  );
}
