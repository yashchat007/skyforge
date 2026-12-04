import type { Events } from '../core/Events';
import type { MissionDef } from './types';
import { droneDestroyObjective } from './missionUtils';

export const MissionPhase = {
  BRIEFING: 'BRIEFING',
  ACTIVE: 'ACTIVE',
  PAUSED: 'ACTIVE_PAUSED',
  COMPLETING: 'COMPLETING',
  COMPLETE: 'COMPLETE',
  FAILED: 'FAILED',
} as const;

export type MissionPhase = (typeof MissionPhase)[keyof typeof MissionPhase];

export interface MissionStats {
  elapsedSec: number;
  shotsFired: number;
  hits: number;
  damageTaken: number;
}

export interface MissionStatsSource {
  getShotsFired(): number;
  getHits(): number;
  getDamageTaken(): number;
}

const COMPLETE_DELAY_SEC = 1.5;
const COMPLETE_SLOWMO = 0.3;

export class MissionRunner {
  phase: MissionPhase = MissionPhase.BRIEFING;
  private readonly mission: MissionDef;
  private readonly statsSource: MissionStatsSource;
  private kills = 0;
  private elapsedSec = 0;
  private completeTimer = 0;
  private readonly unsubs: (() => void)[] = [];
  timeScale = 1;

  constructor(
    mission: MissionDef,
    events: Events,
    statsSource: MissionStatsSource,
  ) {
    this.mission = mission;
    this.statsSource = statsSource;
    this.unsubs.push(
      events.on('droneKilled', () => this.onDroneKilled()),
      events.on('playerDied', () => this.onPlayerDied()),
    );
  }

  getMission(): MissionDef {
    return this.mission;
  }

  getDestroyProgress(): { current: number; total: number } {
    const obj = droneDestroyObjective(this.mission);
    const total = obj?.count ?? 0;
    return { current: Math.min(this.kills, total), total };
  }

  getStats(): MissionStats {
    return {
      elapsedSec: this.elapsedSec,
      shotsFired: this.statsSource.getShotsFired(),
      hits: this.statsSource.getHits(),
      damageTaken: this.statsSource.getDamageTaken(),
    };
  }

  accuracyPercent(): number {
    const shots = this.statsSource.getShotsFired();
    if (shots <= 0) return 0;
    return (this.statsSource.getHits() / shots) * 100;
  }

  shouldRunSim(): boolean {
    return (
      this.phase === MissionPhase.ACTIVE ||
      this.phase === MissionPhase.COMPLETING
    );
  }

  isPaused(): boolean {
    return this.phase === MissionPhase.PAUSED;
  }

  beginFromBriefing(): void {
    if (this.phase !== MissionPhase.BRIEFING) return;
    this.phase = MissionPhase.ACTIVE;
    this.kills = 0;
    this.elapsedSec = 0;
    this.completeTimer = 0;
    this.timeScale = 1;
  }

  pauseFromPointerUnlock(): void {
    if (this.phase === MissionPhase.ACTIVE) {
      this.phase = MissionPhase.PAUSED;
    }
  }

  resumeFromPause(): void {
    if (this.phase === MissionPhase.PAUSED) {
      this.phase = MissionPhase.ACTIVE;
    }
  }

  fixedUpdate(dt: number): void {
    if (this.phase === MissionPhase.ACTIVE) {
      this.elapsedSec += dt;
      const limit = this.mission.timeLimitSec;
      if (
        limit !== undefined &&
        this.mission.failConditions.some((f) => f.type === 'timeout') &&
        this.elapsedSec >= limit
      ) {
        this.failMission();
        return;
      }
    }
    if (this.phase === MissionPhase.COMPLETING) {
      this.completeTimer += dt;
      if (this.completeTimer >= COMPLETE_DELAY_SEC) {
        this.phase = MissionPhase.COMPLETE;
        this.timeScale = 1;
      }
    }
  }

  resetToBriefing(): void {
    this.phase = MissionPhase.BRIEFING;
    this.kills = 0;
    this.elapsedSec = 0;
    this.completeTimer = 0;
    this.timeScale = 1;
  }

  dispose(): void {
    for (const u of this.unsubs) {
      u();
    }
    this.unsubs.length = 0;
  }

  private onDroneKilled(): void {
    if (this.phase !== MissionPhase.ACTIVE && this.phase !== MissionPhase.COMPLETING) {
      return;
    }
    const obj = droneDestroyObjective(this.mission);
    if (!obj) return;
    this.kills += 1;
    if (this.kills >= obj.count && this.phase === MissionPhase.ACTIVE) {
      this.phase = MissionPhase.COMPLETING;
      this.completeTimer = 0;
      this.timeScale = COMPLETE_SLOWMO;
    }
  }

  private onPlayerDied(): void {
    if (this.phase !== MissionPhase.ACTIVE && this.phase !== MissionPhase.PAUSED) {
      return;
    }
    if (!this.mission.failConditions.some((f) => f.type === 'playerDeath')) {
      return;
    }
    this.failMission();
  }

  private failMission(): void {
    if (this.phase === MissionPhase.COMPLETE || this.phase === MissionPhase.FAILED) {
      return;
    }
    this.phase = MissionPhase.FAILED;
    this.timeScale = 1;
  }
}