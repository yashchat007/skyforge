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
  private readonly projectiles: ProjectilePool;
  private readonly scene: THREE.Scene;
  private readonly physics: Physics;
  private readonly registry: HitRegistry;
  private readonly factions: ColliderFactionMap;
  private readonly events: Events | null;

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
  }

  spawnForMission(
    count: number,
    spawnOverrides?: ReadonlyArray<{ x: number; y: number; z: number }>,
  ): void {
    this.clearAll();
    if (count <= 0) return;
    this.attackTokens.clear();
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
      this.drones.push(drone);
    }
  }

  fixedUpdate(dt: number, player: Player): void {
    const alive = this.drones.filter((dr) => dr.isAlive());
    const peerPositions = alive.map((dr) => dr.physicsPosition);

    this.reconcileAttackTokens(alive);

    for (const drone of alive) {
      const hasToken = this.attackTokens.has(drone);
      drone.fixedUpdate(dt, player, hasToken, peerPositions, (origin, dir) => {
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

  updateVisual(dt: number): void {
    for (const drone of this.drones) {
      drone.updateVisual(dt);
    }
  }

  getAliveCount(): number {
    return this.drones.filter((d) => d.isAlive()).length;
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
    return this.drones.filter((dr) => dr.isAlive() && dr.isCharging()).length;
  }

  readonly dronesList = (): readonly Drone[] => this.drones;

  clearAll(): void {
    for (let i = this.drones.length - 1; i >= 0; i--) {
      this.drones[i]!.dispose();
    }
    this.drones.length = 0;
    this.attackTokens.clear();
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