import { config } from '../config';

const style = config.crosshair;

export class Crosshair {
  private readonly el: HTMLElement;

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
  }

  setVisible(visible: boolean): void {
    this.el.style.display = visible ? 'block' : 'none';
  }

  dispose(): void {
    this.el.remove();
  }
}