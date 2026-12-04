export class ObjectiveTracker {
  private readonly root: HTMLElement;
  private readonly text: HTMLElement;
  private pulseTimer = 0;

  constructor() {
    const root = document.createElement('div');
    root.id = 'mission-objective';
    Object.assign(root.style, {
      position: 'fixed',
      left: '50%',
      top: '14px',
      transform: 'translateX(-50%)',
      padding: '8px 12px',
      background: 'rgba(8, 12, 20, 0.55)',
      border: '1px solid rgba(140, 190, 255, 0.28)',
      borderRadius: '4px',
      font: '13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace',
      color: '#c8e6ff',
      pointerEvents: 'none',
      userSelect: 'none',
      textShadow: '0 1px 2px rgba(0,0,0,0.85)',
      transition: 'transform 0.12s ease-out',
    });
    const text = document.createElement('div');
    root.appendChild(text);
    document.body.appendChild(root);
    this.root = root;
    this.text = text;
    this.setVisible(false);
  }

  getObjectiveText(): string {
    return this.text.textContent;
  }

  update(current: number, total: number, dt: number): void {
    this.text.textContent = `MISSION 01: Destroy drones ${current}/${total}`;
    if (this.pulseTimer > 0) {
      this.pulseTimer -= dt;
      const s = 1 + 0.06 * Math.sin(this.pulseTimer * 24);
      this.root.style.transform = `translateX(-50%) scale(${s})`;
    } else {
      this.root.style.transform = 'translateX(-50%) scale(1)';
    }
  }

  pulse(): void {
    this.pulseTimer = 0.35;
  }

  setVisible(visible: boolean): void {
    this.root.style.display = visible ? 'block' : 'none';
  }

  dispose(): void {
    this.root.remove();
  }
}