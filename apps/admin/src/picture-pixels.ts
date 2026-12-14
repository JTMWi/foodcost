import type { Pixels } from "./picture-boxes.ts";

/** The widest the small copy of the picture is: enough to pick a colour and to average under a box. */
const WIDEST = 640;

/**
 * Reads the picture's colours once, from a small copy drawn on a canvas. Null when the browser can't (no canvas, or the picture did not
 * load): the editor then offers no colour picking and gives no reading warning, and everything else works.
 */
export function loadPixels(src: string): Promise<Pixels | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const scale = Math.min(1, WIDEST / img.naturalWidth);
        const width = Math.max(1, Math.round(img.naturalWidth * scale));
        const height = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, width, height);
        resolve({ width, height, data: ctx.getImageData(0, 0, width, height).data });
      } catch {
        resolve(null);
      }
    };
    img.src = src;
  });
}
