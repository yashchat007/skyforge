import * as THREE from 'three';
import { config } from '../config';
import type { Events } from '../core/Events';
import type { ColliderFactionMap } from '../combat/ColliderFaction';
import type { HitRegistry } from '../combat/HitRegistry';
import type { ProjectilePool } from '../combat/Projectile';
import { DroneState } from '../ai/DroneBrain';
import { Drone } from './Drone';
import type { Physics } from '../physics/Physics';
import type { Player } from './Player';

const d = config.drone;

export class DroneManager {
  private readonly drones: Drone[] = [];
  private readonly attackTokens = new Set<Drone>();
  private readonly aliveScratch: Drone[] = [];
  private readonly hitHandleScratch: number[] = [];
  private readonly projectiles: ProjectilePool;
  private readonly scene: THREE.Scene;
  private readonly physics: Physics;
  private readonly registry: HitRegistry;
  private readonly factions: ColliderFactionMap;
  private readonly events: Events | null;
  private simActive = false;
  private missionElapsed = 0;

  constructor(
    scene: THREE.Scene,
    physics: Physics,
    registry: HitRegistry,
    factions: ColliderFactionMap,
    projectiles: ProjectilePool,
    events: Events | null = null,
    initialSpawnCount?: number,
  ) {
    this.scene = scene;
    this.physics = physics;
    this.registry = registry;
    this.factions = factions;
    this.projectiles = projectiles;
    this.events = events;
    const count = initialSpawnCount ?? d.count;
    if (count > 0) {
      this.spawnAll(count);
    }
  }

  private spawnAll(count: number): void {
    this.drones.length = 0;
    this.attackTokens.clear();
    for (let i = 0; i < count; i++) {
      const spawn = d.spawns[i % d.spawns.length]!;
      const drone = new Drone(
        this.physics,
        this.scene,
        this.registry,
        this.factions,
        spawn,
        i,
        this.events,
      );
      this.drones.push(drone);
    }
    this.simActive = true;
  }

  spawnForMission(
    count: number,
    spawnOverrides?: ReadonlyArray<{ x: number; y: number; z: number }>,
  ): void {
    this.clearAll();
    if (count <= 0) return;
    this.attackTokens.clear();
    this.missionElapsed = 0;
    this.simActive = false;
    for (let i = 0; i < count; i++) {
      const spawn =
        spawnOverrides?.[i] ?? d.spawns[i % d.spawns.length]!;
      const drone = new Drone(
        this.physics,
        this.scene,
        this.registry,
        this.factions,
        spawn,
        i,
        this.events,
      );
      drone.setAggroEnabled(i < d.firstWaveCount);
      this.drones.push(drone);
    }
  }

  activateMissionDrones(): void {
    this.simActive = true;
    this.missionElapsed = 0;
  }

  isCombatGraceActive(): boolean {
    return this.missionElapsed < d.combatGraceSec;
  }

  isSimActive(): boolean {
    return this.simActive;
  }

  getMissionElapsed(): number {
    return this.missionElapsed;
  }

  fixedUpdate(dt: number, player: Player): void {
    if (!this.simActive) return;

    this.missionElapsed += dt;
    this.aliveScratch.length = 0;
    for (const dr of this.drones) {
      if (dr.isAlive()) this.aliveScratch.push(dr);
    }

    const wave2 =
      this.missionElapsed >= d.secondWaveDelaySec ||
      this.countFirstWaveAlive() <= 1;
    for (const dr of this.drones) {
      if (!dr.isAlive()) continue;
      const waveMember =
        dr.droneIndex < d.firstWaveCount ? true : wave2;
      dr.setAggroEnabled(waveMember);
    }

    this.hitHandleScratch.length = 0;
    for (const dr of this.aliveScratch) {
      this.hitHandleScratch.push(dr.hitCollider.handle);
    }
    for (const drone of this.aliveScratch) {
      drone.setMovementExclusions(this.hitHandleScratch);
    }

    this.reconcileAttackTokens(this.aliveScratch);

    const allowFire = !this.isCombatGraceActive();
    for (const drone of this.aliveScratch) {
      const hasToken = this.attackTokens.has(drone);
      drone.fixedUpdate(
        dt,
        player,
        hasToken,
        allowFire,
        this.aliveScratch,
        (origin, dir) => {
        this.projectiles.spawnEnemy(
          origin,
          dir,
          d.projectileSpeed,
          drone.collider,
          drone.body,
        );
      });
    }
  }

  private countFirstWaveAlive(): number {
    let n = 0;
    for (const dr of this.drones) {
      if (dr.isAlive() && dr.droneIndex < d.firstWaveCount) n += 1;
    }
    return n;
  }

  updateVisual(dt: number): void {
    for (const drone of this.drones) {
      drone.updateVisual(dt);
    }
  }

  getAliveCount(): number {
    let n = 0;
    for (const dr of this.drones) {
      if (dr.isAlive()) n += 1;
    }
    return n;
  }

  getSpawnedCount(): number {
    return this.drones.length;
  }

  getStateCounts(): Record<string, number> {
    const counts: Record<string, number> = {
      PATROL: 0,
      CHASE: 0,
      ATTACK: 0,
      DEAD: 0,
    };
    for (const drone of this.drones) {
      counts[drone.getState()] = (counts[drone.getState()] ?? 0) + 1;
    }
    return counts;
  }

  getChargingCount(): number {
    let n = 0;
    for (const dr of this.drones) {
      if (dr.isAlive() && dr.isCharging()) n += 1;
    }
    return n;
  }

  readonly dronesList = (): readonly Drone[] => this.drones;

  clearAll(): void {
    for (let i = this.drones.length - 1; i >= 0; i--) {
      this.drones[i]!.dispose();
    }
    this.drones.length = 0;
    this.attackTokens.clear();
    this.simActive = false;
    this.missionElapsed = 0;
  }

  resetAfterPlayerRespawn(): void {
    this.clearAll();
    this.spawnAll(d.count);
  }

  dispose(): void {
    this.clearAll();
  }

  private reconcileAttackTokens(alive: Drone[]): void {
    this.attackTokens.clear();
    const attackers = alive.filter(
      (dr) => dr.getState() === DroneState.ATTACK,
    );
    for (let i = 0; i < attackers.length && i < d.maxAttackers; i++) {
      this.attackTokens.add(attackers[i]!);
    }
  }
}