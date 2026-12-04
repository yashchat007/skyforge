export class SuitDownOverlay {
  private readonly el: HTMLElement;

  constructor() {
    const el = document.createElement('div');
    el.id = 'suit-down';
    el.textContent = 'SUIT DOWN';
    Object.assign(el.style, {
      position: 'fixed',
      inset: '0',
      display: 'none',
      alignItems: 'center',
      justifyContent: 'center',
      font: '600 42px/1 system-ui, sans-serif',
      letterSpacing: '0.12em',
      color: '#ffe0e0',
      textShadow: '0 0 24px rgba(255,60,60,0.8)',
      background: 'rgba(10,5,8,0.55)',
      pointerEvents: 'none',
      userSelect: 'none',
    });
    document.body.appendChild(el);
    this.el = el;
  }

  setVisible(on: boolean): void {
    this.el.style.display = on ? 'flex' : 'none';
  }

  dispose(): void {
    this.el.remove();
  }
}