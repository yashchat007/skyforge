import { missionCardStyle, missionPanelStyle } from './missionOverlayStyles';

export interface MissionEndStats {
  success: boolean;
  elapsedSec: number;
  shotsFired: number;
  accuracyPercent: number;
  damageTaken: number;
}

export class MissionEndOverlay {
  private readonly root: HTMLElement;
  private readonly headline: HTMLElement;
  private readonly statsEl: HTMLElement;
  private onRestart: (() => void) | null = null;
  private readonly keyHandler: (e: KeyboardEvent) => void;

  constructor() {
    const root = document.createElement('div');
    root.id = 'mission-end';
    Object.assign(root.style, { ...missionPanelStyle, zIndex: '45', pointerEvents: 'auto' });
    const card = document.createElement('div');
    Object.assign(card.style, missionCardStyle);
    const headline = document.createElement('h2');
    Object.assign(headline.style, {
      fontSize: '20px',
      fontWeight: '700',
      marginBottom: '14px',
      letterSpacing: '0.05em',
    });
    const statsEl = document.createElement('div');
    Object.assign(statsEl.style, {
      fontSize: '13px',
      lineHeight: '1.55',
      textAlign: 'left',
      marginBottom: '18px',
      opacity: '0.9',
    });
    const restartBtn = document.createElement('button');
    restartBtn.type = 'button';
    restartBtn.textContent = 'Restart (R)';
    Object.assign(restartBtn.style, {
      padding: '10px 18px',
      fontSize: '14px',
      fontWeight: '600',
      cursor: 'pointer',
      border: '1px solid rgba(140, 190, 255, 0.5)',
      borderRadius: '6px',
      background: 'rgba(40, 70, 110, 0.8)',
      color: '#e8f2ff',
    });
    restartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onRestart?.();
    });
    card.append(headline, statsEl, restartBtn);
    root.appendChild(card);
    document.body.appendChild(root);
    this.root = root;
    this.headline = headline;
    this.statsEl = statsEl;
    this.keyHandler = (e: KeyboardEvent) => {
      if (e.code === 'KeyR' && this.root.style.display === 'flex') {
        this.onRestart?.();
      }
    };
    window.addEventListener('keydown', this.keyHandler);
    this.setVisible(false);
  }

  setOnRestart(handler: () => void): void {
    this.onRestart = handler;
  }

  show(stats: MissionEndStats): void {
    this.headline.textContent = stats.success
      ? 'MISSION COMPLETE'
      : 'SUIT DOWN — MISSION FAILED';
    this.headline.style.color = stats.success ? '#7dffb8' : '#ff8a8a';
    const mins = Math.floor(stats.elapsedSec / 60);
    const secs = (stats.elapsedSec % 60).toFixed(1);
    const timeStr = mins > 0 ? `${mins}:${secs.padStart(4, '0')}` : `${secs}s`;
    this.statsEl.innerHTML = [
      `Time: ${timeStr}`,
      `Shots fired: ${stats.shotsFired}`,
      `Accuracy: ${stats.accuracyPercent.toFixed(1)}%`,
      `Damage taken: ${stats.damageTaken}`,
    ].join('<br/>');
    this.setVisible(true);
  }

  setVisible(visible: boolean): void {
    this.root.style.display = visible ? 'flex' : 'none';
  }

  dispose(): void {
    window.removeEventListener('keydown', this.keyHandler);
    this.root.remove();
  }
}