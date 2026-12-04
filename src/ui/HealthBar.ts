export class HealthBar {
  private readonly root: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly label: HTMLElement;
  private readonly damageFlash: HTMLElement;
  private damageFlashUntilMs = 0;

  constructor() {
    const root = document.createElement('div');
    root.id = 'health-bar';
    Object.assign(root.style, {
      position: 'fixed',
      left: '50%',
      bottom: '22px',
      transform: 'translateX(-50%)',
      width: 'min(320px, 70vw)',
      height: '10px',
      background: 'rgba(0,0,0,0.45)',
      border: '1px solid rgba(200,230,255,0.35)',
      borderRadius: '3px',
      pointerEvents: 'none',
      overflow: 'hidden',
    });
    const fill = document.createElement('div');
    Object.assign(fill.style, {
      height: '100%',
      width: '100%',
      background: 'linear-gradient(90deg, #2a8f5c, #5cf0a0)',
      transformOrigin: 'left center',
      transition: 'transform 0.08s linear',
    });
    const label = document.createElement('div');
    Object.assign(label.style, {
      position: 'absolute',
      left: '0',
      right: '0',
      bottom: '14px',
      textAlign: 'center',
      font: '12px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace',
      color: '#d8ecff',
      textShadow: '0 1px 3px rgba(0,0,0,0.85)',
      pointerEvents: 'none',
    });
    const damageFlash = document.createElement('div');
    damageFlash.setAttribute('data-damage-flash', '1');
    Object.assign(damageFlash.style, {
      position: 'fixed',
      inset: '0',
      pointerEvents: 'none',
      opacity: '0',
      zIndex: '9',
      boxShadow: 'inset 0 0 90px 28px rgba(255, 28, 28, 0.72)',
      transition: 'opacity 0.04s linear',
    });
    document.body.appendChild(damageFlash);
    root.appendChild(label);
    root.appendChild(fill);
    document.body.appendChild(root);
    this.root = root;
    this.fill = fill;
    this.label = label;
    this.damageFlash = damageFlash;
  }

  pulseDamage(): void {
    this.damageFlashUntilMs = performance.now() + 220;
    this.damageFlash.style.opacity = '1';
    this.root.style.outline = '2px solid rgba(255, 90, 90, 0.95)';
    this.fill.style.filter = 'brightness(1.65)';
  }

  isDamageFlashActive(): boolean {
    return performance.now() < this.damageFlashUntilMs;
  }

  update(hp: number, maxHp: number, dronesRemaining?: number, _dt = 0): void {
    if (performance.now() >= this.damageFlashUntilMs && this.damageFlash.style.opacity !== '0') {
      this.damageFlash.style.opacity = '0';
      this.root.style.outline = '';
      this.fill.style.filter = '';
    }
    const ratio = Math.max(0, Math.min(1, hp / maxHp));
    this.fill.style.transform = `scaleX(${ratio})`;
    if (ratio < 0.35) {
      this.fill.style.background = 'linear-gradient(90deg, #8f2a2a, #f05c5c)';
    } else {
      this.fill.style.background = 'linear-gradient(90deg, #2a8f5c, #5cf0a0)';
    }
    const droneText =
      dronesRemaining !== undefined ? ` · Drones ${dronesRemaining}` : '';
    this.label.textContent = `HP ${Math.ceil(hp)} / ${maxHp}${droneText}`;
  }

  setVignette(intensity: number): void {
    const a = Math.min(0.55, intensity * 0.55);
    this.root.style.boxShadow = a > 0.01 ? `0 0 40px ${a} rgba(255,40,40,0.5) inset` : 'none';
    document.body.style.boxShadow =
      a > 0.01
        ? `inset 0 0 120px rgba(120,0,0,${a})`
        : 'none';
  }

  dispose(): void {
    document.body.style.boxShadow = 'none';
    this.damageFlash.remove();
    this.root.remove();
  }
}