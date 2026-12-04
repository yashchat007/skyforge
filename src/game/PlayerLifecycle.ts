import { config } from '../config';
import type { Player } from '../entities/Player';
import type { DroneManager } from '../entities/DroneManager';

const lc = config.playerLife;

/**
 * Death and respawn flow (step 4 can replace overlay timing without touching combat).
 */
export class PlayerLifecycle {
  private dead = false;
  private respawnTimer = 0;
  private autoRespawn = true;
  private readonly player: Player;
  private readonly drones: DroneManager;
  private onSuitDown: (visible: boolean) => void;

  constructor(
    player: Player,
    drones: DroneManager,
    onSuitDown: (visible: boolean) => void,
  ) {
    this.player = player;
    this.drones = drones;
    this.onSuitDown = onSuitDown;
  }

  setAutoRespawn(enabled: boolean): void {
    this.autoRespawn = enabled;
  }

  isDead(): boolean {
    return this.dead;
  }

  markDead(): void {
    if (this.dead) return;
    this.dead = true;
    this.respawnTimer = this.autoRespawn ? lc.respawnDelay : 0;
    this.player.enterDeathFall();
    if (this.autoRespawn) {
      this.onSuitDown(true);
    }
  }

  fixedUpdate(dt: number): void {
    if (!this.dead) return;
    this.player.fixedUpdateDeathFall(dt);
    if (!this.autoRespawn) return;
    this.respawnTimer -= dt;
    if (this.respawnTimer <= 0) {
      this.respawn();
    }
  }

  resetAfterMissionRestart(): void {
    this.dead = false;
    this.respawnTimer = 0;
    this.onSuitDown(false);
    this.player.respawnAtStart();
  }

  private respawn(): void {
    this.dead = false;
    this.onSuitDown(false);
    this.player.respawnAtStart();
    this.drones.resetAfterPlayerRespawn();
  }

  /** Headless / verification hook */
  getRespawnTimer(): number {
    return this.respawnTimer;
  }

  /** Headless / verification hook */
  forceRespawnCountdown(seconds: number): void {
    this.dead = true;
    this.respawnTimer = seconds;
  }
}