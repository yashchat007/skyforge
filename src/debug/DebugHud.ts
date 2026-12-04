import { config } from '../config';
import type { Repulsor } from '../combat/Repulsor';
import type { DroneManager } from '../entities/DroneManager';
import type { Player, PlayerMovementState } from '../entities/Player';
import type { FollowCamera } from '../camera/FollowCamera';

const hudCfg = config.hud;

export class DebugHud {
  private readonly el: HTMLElement;
  private frameCount = 0;
  private fpsAccum = 0;
  private textAccum = 0;
  private displayFps = 0;
  private visible = false;
  private readonly debugUrl: boolean;
  private camera: FollowCamera | null = null;

  private readonly repulsor: Repulsor;
  private readonly drones: DroneManager;

  constructor(repulsor: Repulsor, drones: DroneManager) {
    this.repulsor = repulsor;
    this.drones = drones;
    this.debugUrl =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('debug') === '1';
    const el = document.querySelector<HTMLElement>('#hud');
    if (!el) {
      throw new Error('#hud element not found');
    }
    this.el = el;
    this.el.style.display = this.debugUrl ? 'block' : 'none';
    this.visible = this.debugUrl;
    window.addEventListener('keydown', this.onKeyDown);
  }

  bindCamera(camera: FollowCamera): void {
    this.camera = camera;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.code !== 'F3') return;
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
  };

  isVisible(): boolean {
    return this.visible;
  }

  getDisplayFps(): number {
    return this.displayFps;
  }

  update(dt: number, player: Player): void {
    if (!this.visible && !this.debugUrl) {
      this.frameCount += 1;
      this.fpsAccum += dt;
      if (this.fpsAccum >= hudCfg.fpsRefreshInterval) {
        this.displayFps = Math.round(this.frameCount / this.fpsAccum);
        this.frameCount = 0;
        this.fpsAccum = 0;
      }
      return;
    }
    this.frameCount += 1;
    this.fpsAccum += dt;
    if (this.fpsAccum >= hudCfg.fpsRefreshInterval) {
      this.displayFps = Math.round(this.frameCount / this.fpsAccum);
      this.frameCount = 0;
      this.fpsAccum = 0;
    }

    this.textAccum += dt;
    if (this.textAccum < hudCfg.textRefreshInterval) return;
    this.textAccum = 0;

    const state = player.getState();
    const cooldown = player.getDodgeCooldown();
    const counts = this.drones.getStateCounts();

    const camLines =
      this.camera !== null
        ? [
            `camYaw: ${this.camera.getYawDegrees().toFixed(1)}°`,
            `camPitch: ${this.camera.getPitchDegrees().toFixed(1)}°`,
          ]
        : [];

    this.el.textContent = [
      ...camLines,
      `fps: ${this.displayFps}`,
      `speed: ${player.getSpeed().toFixed(1)} m/s`,
      `vertical: ${player.getVerticalSpeed().toFixed(1)} m/s`,
      `altitude: ${player.getAltitude().toFixed(1)} m`,
      `thrust: ${player.getThrustPercent().toFixed(0)}%`,
      `state: ${formatState(state)}`,
      `dodge cd: ${cooldown > 0 ? cooldown.toFixed(2) + 's' : 'ready'}`,
      `hp: ${player.getHp().toFixed(0)}/${player.getMaxHp()}`,
      `shots: ${this.repulsor.getShotsFired()}`,
      `hits: ${this.repulsor.getHits()}`,
      `dmg taken: ${player.getDamageTaken().toFixed(0)}`,
      `drones: ${this.drones.getAliveCount()}`,
      `ai: P${counts.PATROL ?? 0} C${counts.CHASE ?? 0} A${counts.ATTACK ?? 0} T${this.drones.getAttackTokenCount()}`,
    ].join('\n');
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
  }
}

function formatState(state: PlayerMovementState): string {
  return state;
}