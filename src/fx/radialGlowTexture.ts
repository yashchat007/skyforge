import * as THREE from 'three';

let cached: THREE.Texture | null = null;

/** Soft radial falloff for additive drone eye glow (RGBA with transparent edges). */
export function getRadialGlowTexture(): THREE.Texture {
  if (cached) return cached;
  const size = 128;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const cx = size / 2;
      const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
      grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
      grad.addColorStop(0.35, 'rgba(255, 200, 210, 0.55)');
      grad.addColorStop(0.7, 'rgba(255, 80, 100, 0.12)');
      grad.addColorStop(1, 'rgba(255, 40, 60, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(canvas);
      tex.needsUpdate = true;
      cached = tex;
      return tex;
    }
  }
  const data = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x - half, y - half) / half;
      const falloff = Math.max(0, 1 - r);
      const a = falloff * falloff;
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 210;
      data[i + 2] = 220;
      data[i + 3] = Math.floor(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.needsUpdate = true;
  cached = tex;
  return tex;
}