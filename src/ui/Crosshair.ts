import { config } from '../config';

const style = config.crosshair;

export class Crosshair {
  private readonly el: HTMLElement;
  private readonly hitMark: HTMLElement;
  private hitTime = 0;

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
      'width:28px',
      'height:28px',
      'border:3px solid #ffee66',
      'border-radius:50%',
      'transform:translate(-50%,-50%) scale(0.5)',
      'opacity:0',
      'pointer-events:none',
      'box-sizing:border-box',
    ].join(';');
    el.appendChild(hitMark);
    this.hitMark = hitMark;
  }

  pulseHit(): void {
    this.hitTime = 0.15;
    this.hitMark.style.opacity = '1';
    this.hitMark.style.transform = 'translate(-50%,-50%) scale(1.1)';
  }

  update(dt: number): void {
    if (this.hitTime <= 0) return;
    this.hitTime -= dt;
    const t = 1 - this.hitTime / 0.15;
    this.hitMark.style.opacity = String(Math.max(0, 1 - t));
    this.hitMark.style.transform = `translate(-50%,-50%) scale(${1 + t * 0.35})`;
  }

  setVisible(visible: boolean): void {
    this.el.style.display = visible ? 'block' : 'none';
  }

  dispose(): void {
    this.el.remove();
  }
}