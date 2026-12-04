import { missionCardStyle, missionPanelStyle } from './missionOverlayStyles';

export class PauseOverlay {
  private readonly root: HTMLElement;
  private onResume: (() => void) | null = null;

  constructor() {
    const root = document.createElement('div');
    root.id = 'mission-pause';
    Object.assign(root.style, { ...missionPanelStyle, cursor: 'pointer', zIndex: '35' });
    const card = document.createElement('div');
    Object.assign(card.style, missionCardStyle);
    const t = document.createElement('div');
    t.textContent = 'Paused';
    Object.assign(t.style, { fontSize: '20px', fontWeight: '600', marginBottom: '8px' });
    const sub = document.createElement('div');
    sub.textContent = 'Click to resume';
    Object.assign(sub.style, { fontSize: '14px', opacity: '0.8' });
    card.append(t, sub);
    root.appendChild(card);
    root.addEventListener('click', () => this.onResume?.());
    document.body.appendChild(root);
    this.root = root;
    this.setVisible(false);
  }

  setOnResume(handler: () => void): void {
    this.onResume = handler;
  }

  setVisible(visible: boolean): void {
    this.root.style.display = visible ? 'flex' : 'none';
  }

  dispose(): void {
    this.root.remove();
  }
}