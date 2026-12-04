import { missionCardStyle, missionPanelStyle } from './missionOverlayStyles';

export class BriefingOverlay {
  private readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly briefingEl: HTMLElement;
  private onStart: (() => void) | null = null;

  constructor() {
    const root = document.createElement('div');
    root.id = 'mission-briefing';
    Object.assign(root.style, { ...missionPanelStyle, cursor: 'pointer' });
    const card = document.createElement('div');
    Object.assign(card.style, missionCardStyle);
    const titleEl = document.createElement('h1');
    Object.assign(titleEl.style, {
      fontSize: '22px',
      fontWeight: '600',
      marginBottom: '12px',
      letterSpacing: '0.04em',
    });
    const briefingEl = document.createElement('p');
    Object.assign(briefingEl.style, {
      fontSize: '15px',
      lineHeight: '1.5',
      opacity: '0.92',
      marginBottom: '16px',
    });
    const controls = document.createElement('p');
    controls.textContent =
      'WASD move · Space/C altitude · Shift boost · Q dodge · LMB repulsor';
    Object.assign(controls.style, {
      fontSize: '12px',
      opacity: '0.65',
      marginBottom: '20px',
    });
    const cta = document.createElement('div');
    cta.textContent = 'Click to start';
    Object.assign(cta.style, {
      fontSize: '14px',
      fontWeight: '600',
      color: '#7ec8ff',
      letterSpacing: '0.06em',
    });
    card.append(titleEl, briefingEl, controls, cta);
    root.appendChild(card);
    root.addEventListener('click', () => this.onStart?.());
    document.body.appendChild(root);
    this.root = root;
    this.titleEl = titleEl;
    this.briefingEl = briefingEl;
  }

  setMission(title: string, briefing: string): void {
    this.titleEl.textContent = title;
    this.briefingEl.textContent = briefing;
  }

  setOnStart(handler: () => void): void {
    this.onStart = handler;
  }

  setVisible(visible: boolean): void {
    this.root.style.display = visible ? 'flex' : 'none';
  }

  dispose(): void {
    this.root.remove();
  }
}