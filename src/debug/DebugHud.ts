import { config } from '../config';
import type { Repulsor } from '../combat/Repulsor';
import type { TargetDummyManager } from '../entities/TargetDummy';
import type { Player, PlayerMovementState } from '../entities/Player';

const hudCfg = config.hud;

export class DebugHud {
  private readonly el: HTMLElement;
  private frameCount = 0;
  private fpsAccum = 0;
  private displayFps = 0;

  private readonly repulsor: Repulsor;
  private readonly dummies: TargetDummyManager;

  constructor(repulsor: Repulsor, dummies: TargetDummyManager) {
    this.repulsor = repulsor;
    this.dummies = dummies;
    const el = document.querySelector<HTMLElement>('#hud');
    if (!el) {
      throw new Error('#hud element not found');
    }
    this.el = el;
  }

  update(dt: number, player: Player): void {
    this.frameCount += 1;
    this.fpsAccum += dt;
    if (this.fpsAccum >= hudCfg.fpsRefreshInterval) {
      this.displayFps = Math.round(this.frameCount / this.fpsAccum);
      this.frameCount = 0;
      this.fpsAccum = 0;
    }

    const state = player.getState();
    const cooldown = player.getDodgeCooldown();
    const speed = player.getSpeed();
    const alt = player.getAltitude();
    const vy = player.getVerticalSpeed();
    const thrust = player.getThrustPercent();

    this.el.textContent = [
      `fps: ${this.displayFps}`,
      `speed: ${speed.toFixed(1)} m/s`,
      `vertical: ${vy.toFixed(1)} m/s`,
      `altitude: ${alt.toFixed(1)} m`,
      `thrust: ${thrust.toFixed(0)}%`,
      `state: ${formatState(state)}`,
      `dodge cd: ${cooldown > 0 ? cooldown.toFixed(2) + 's' : 'ready'}`,
      `shots: ${this.repulsor.getShotsFired()}`,
      `hits: ${this.repulsor.getHits()}`,
      `dummies: ${this.dummies.getAliveCount()}`,
    ].join('\n');
  }
}

function formatState(state: PlayerMovementState): string {
  return state;
}