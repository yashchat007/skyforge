import { config } from '../config';

const style = config.crosshair;
const HIT_MARK_MS = 0.15;

export class Crosshair {
  private readonly el: HTMLElement;
  private readonly hitMark: HTMLElement;
  private readonly arms: HTMLElement[];
  private hitUntilMs = 0;

  constructor() {
    const el = document.createElement('div');
    el.id = 'crosshair';
    el.style.cssText = [
      'position:fixed',
      'left:50%',
      'top:50%',
      'transform:translate(-50%,-50%)',
      'pointer-events:none',
      'user-select:none',
      'z-index:10',
    ].join(';');
    const arm = style.armLength;
    const t = style.thickness;
    const c = style.color;
    el.innerHTML = `
      <div style="position:absolute;width:${arm}px;height:${t}px;background:${c};left:50%;top:50%;transform:translate(-50%,-50%)"></div>
      <div style="position:absolute;width:${t}px;height:${arm}px;background:${c};left:50%;top:50%;transform:translate(-50%,-50%)"></div>
      <div style="position:absolute;width:${style.dotSize}px;height:${style.dotSize}px;border-radius:50%;background:${c};left:50%;top:50%;transform:translate(-50%,-50%);opacity:0.85"></div>
    `;
    document.body.appendChild(el);
    this.el = el;
    const hitMark = document.createElement('div');
    hitMark.style.cssText = [
      'position:absolute',
      'left:50%',
      'top:50%',
      'width:0',
      'height:0',
      'opacity:0',
      'pointer-events:none',
    ].join(';');
    const bar = (rot: number): string =>
      [
        'position:absolute',
        'left:50%',
        'top:50%',
        'width:28px',
        'height:4px',
        `background:#ffe14a`,
        `transform:translate(-50%,-50%) rotate(${rot}deg)`,
        'box-shadow:0 0 0 2px #241800, 0 0 10px 2px #fff6b0',
        'border-radius:1px',
      ].join(';');
    hitMark.setAttribute('data-hit-mark', '1');
    hitMark.innerHTML = `<div style="${bar(45)}"></div><div style="${bar(-45)}"></div>`;
    el.appendChild(hitMark);
    this.hitMark = hitMark;
    this.arms = Array.from(el.querySelectorAll(':scope > div:not([data-hit-mark])'));
  }

  pulseHit(): void {
    this.hitUntilMs = performance.now() + HIT_MARK_MS * 1000;
    this.hitMark.style.opacity = '1';
    for (const arm of this.arms) {
      arm.style.filter = 'brightness(2.4)';
      arm.style.background = '#ffe14a';
    }
  }

  isHitMarkVisible(): boolean {
    return (
      performance.now() < this.hitUntilMs &&
      parseFloat(this.hitMark.style.opacity || '0') > 0.35
    );
  }

  update(_dt: number): void {
    const remainMs = this.hitUntilMs - performance.now();
    if (remainMs <= 0) return;
    const remain = remainMs / 1000;
    const t = 1 - remain / HIT_MARK_MS;
    this.hitMark.style.opacity = String(Math.max(0, 1 - t));
    const armFade = Math.max(0, 1 - t * 1.35);
    const c = style.color;
    for (const arm of this.arms) {
      if (armFade > 0.15) {
        arm.style.filter = `brightness(${1 + armFade * 1.8})`;
        arm.style.background = armFade > 0.5 ? '#ffe14a' : c;
      } else {
        arm.style.filter = '';
        arm.style.background = c;
      }
    }
    if (remainMs <= 0) {
      this.hitMark.style.opacity = '0';
      for (const arm of this.arms) {
        arm.style.filter = '';
        arm.style.background = c;
      }
    }
  }

  setVisible(visible: boolean): void {
    this.el.style.display = visible ? 'block' : 'none';
  }

  dispose(): void {
    this.el.remove();
  }
}