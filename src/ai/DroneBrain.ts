import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Physics } from '../physics/Physics';
import type { Player } from '../entities/Player';

const d = config.drone;

export const DroneState = {
  PATROL: 'PATROL',
  CHASE: 'CHASE',
  ATTACK: 'ATTACK',
  DEAD: 'DEAD',
} as const;

export type DroneState = (typeof DroneState)[keyof typeof DroneState];

export interface DroneSteering {
  horizontal: THREE.Vector3;
  lift: number;
  hoverAltitude: number;
}

export interface DroneFireRequest {
  shouldFire: boolean;
  aimOrigin: THREE.Vector3;
  aimDirection: THREE.Vector3;
}

export class DroneBrain {
  state: DroneState = DroneState.PATROL;
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  private lostTimer = 0;
  private patrolIndex = 0;
  private orbitAngle = 0;
  private chargeTimer = 0;
  private fireCooldown = 0;
  private charging = false;
  private readonly driftSeed: number;

  private readonly physics: Physics;
  private readonly selfColliderHandles: Set<number>;
  private readonly steeringScratch = {
    horizontal: new THREE.Vector3(),
    lift: 0,
    hoverAltitude: 0,
  };
  private readonly fireScratch = {
    shouldFire: false,
    aimOrigin: new THREE.Vector3(),
    aimDirection: new THREE.Vector3(),
  };
  private readonly zeroSteer = {
    horizontal: new THREE.Vector3(),
    lift: 0,
    hoverAltitude: 0,
  };

  constructor(
    physics: Physics,
    selfColliders: RAPIER.Collider[],
    spawnIndex: number,
  ) {
    this.physics = physics;
    this.selfColliderHandles = new Set(selfColliders.map((c) => c.handle));
    this.driftSeed = spawnIndex * 1.73 + 0.4;
    this.patrolIndex = spawnIndex % d.patrolWaypoints.length;
  }

  getChargeProgress(): number {
    if (!this.charging) return 0;
    return Math.min(1, this.chargeTimer / d.chargeDuration);
  }

  isChargingOrFiring(): boolean {
    return this.charging || this.chargeTimer > 0;
  }

  fixedUpdate(
    dt: number,
    selfPos: THREE.Vector3,
    player: Player,
    hasAttackToken: boolean,
    peers: ReadonlyArray<{ physicsPosition: THREE.Vector3 }>,
    aggroEnabled = true,
    allowCombatEngage = true,
    allowFire = true,
  ): { steering: DroneSteering; fire: DroneFireRequest } {
    this.position.copy(selfPos);
    if (this.state === DroneState.DEAD) {
      this.zeroSteer.horizontal.set(0, 0, 0);
      this.zeroSteer.hoverAltitude = selfPos.y;
      this.fireScratch.shouldFire = false;
      return {
        steering: this.zeroSteer,
        fire: this.fireScratch,
      };
    }

    if (this.fireCooldown > 0) {
      this.fireCooldown -= dt;
    }

    const playerPos = player.renderPosition;
    const dist = selfPos.distanceTo(playerPos);
    const los =
      aggroEnabled && this.hasLineOfSight(selfPos, playerPos, player.collider);
    const canEngage = aggroEnabled && allowCombatEngage;
    const inDetect = canEngage && dist <= d.detectionRadius;
    const inAttackRange = inDetect && dist <= d.attackRange && los;

    switch (this.state) {
      case DroneState.PATROL:
        if (inDetect && los) {
          this.state = DroneState.CHASE;
          this.lostTimer = 0;
        }
        break;
      case DroneState.CHASE:
        if (inAttackRange && hasAttackToken) {
          this.state = DroneState.ATTACK;
        } else if (!inDetect || !los) {
          this.lostTimer += dt;
          if (this.lostTimer >= d.lostTargetSeconds) {
            this.state = DroneState.PATROL;
            this.lostTimer = 0;
          }
        } else {
          this.lostTimer = 0;
        }
        break;
      case DroneState.ATTACK:
        if (!hasAttackToken || !inAttackRange) {
          this.state = DroneState.CHASE;
          this.charging = false;
          this.chargeTimer = 0;
        } else if (!inDetect || !los) {
          this.lostTimer += dt;
          if (this.lostTimer >= d.lostTargetSeconds) {
            this.state = DroneState.CHASE;
            if (!inDetect) this.state = DroneState.PATROL;
            this.lostTimer = 0;
            this.charging = false;
            this.chargeTimer = 0;
          }
        } else {
          this.lostTimer = 0;
        }
        break;
      default:
        break;
    }

    const steering = this.computeSteering(dt, selfPos, playerPos, peers);

    this.fireScratch.shouldFire = false;

    if (
      allowFire &&
      this.state === DroneState.ATTACK &&
      hasAttackToken &&
      this.fireCooldown <= 0 &&
      los
    ) {
      if (!this.charging) {
        this.charging = true;
        this.chargeTimer = 0;
      }
      this.chargeTimer += dt;
      if (this.chargeTimer >= d.chargeDuration) {
        const shot = this.buildShot(selfPos, player);
        this.fireScratch.shouldFire = shot.shouldFire;
        this.fireScratch.aimOrigin.copy(shot.aimOrigin);
        this.fireScratch.aimDirection.copy(shot.aimDirection);
        this.charging = false;
        this.chargeTimer = 0;
        this.fireCooldown =
          d.fireCooldownBase +
          (Math.random() * 2 - 1) * d.fireCooldownJitter;
      }
    } else if (this.state !== DroneState.ATTACK || !hasAttackToken) {
      this.charging = false;
      this.chargeTimer = 0;
    }

    return { steering, fire: this.fireScratch };
  }

  setDead(): void {
    this.state = DroneState.DEAD;
    this.charging = false;
    this.chargeTimer = 0;
  }

  resetPatrol(index: number): void {
    this.state = DroneState.PATROL;
    this.lostTimer = 0;
    this.charging = false;
    this.chargeTimer = 0;
    this.fireCooldown = 0.5 + index * 0.15;
    this.patrolIndex = index % d.patrolWaypoints.length;
    this.orbitAngle = index * 1.2;
  }

  private computeSteering(
    dt: number,
    selfPos: THREE.Vector3,
    playerPos: THREE.Vector3,
    peers: ReadonlyArray<{ physicsPosition: THREE.Vector3 }>,
  ): DroneSteering {
    const horizontal = this.steeringScratch.horizontal.set(0, 0, 0);
    let hoverAltitude = selfPos.y;

    if (this.state === DroneState.PATROL) {
      const wp = d.patrolWaypoints[this.patrolIndex]!;
      const target = new THREE.Vector3(wp.x, wp.y, wp.z);
      if (selfPos.distanceTo(target) < 4) {
        this.patrolIndex = (this.patrolIndex + 1) % d.patrolWaypoints.length;
      }
      horizontal.subVectors(target, selfPos);
      horizontal.y = 0;
      if (horizontal.lengthSq() > 0.01) {
        horizontal.normalize().multiplyScalar(d.patrolThrust);
      }
      hoverAltitude = target.y;
    } else if (this.state === DroneState.CHASE) {
      horizontal.subVectors(playerPos, selfPos);
      horizontal.y = 0;
      if (horizontal.lengthSq() > 0.01) {
        horizontal.normalize().multiplyScalar(d.chaseThrust);
      }
      hoverAltitude = playerPos.y + 1.5;
    } else if (this.state === DroneState.ATTACK) {
      this.orbitAngle += d.orbitSpeed * dt;
      const toPlayerFlat = new THREE.Vector3(
        playerPos.x - selfPos.x,
        0,
        playerPos.z - selfPos.z,
      );
      const horizDist = toPlayerFlat.length();
      const bandR = THREE.MathUtils.clamp(
        horizDist,
        d.attackRangeMin,
        d.attackRangeMax,
      );
      const orbit = new THREE.Vector3(
        playerPos.x + Math.cos(this.orbitAngle + this.driftSeed) * bandR,
        playerPos.y + 1.2,
        playerPos.z + Math.sin(this.orbitAngle + this.driftSeed) * bandR,
      );
      horizontal.subVectors(orbit, selfPos);
      horizontal.y = 0;
      if (horizontal.lengthSq() > 0.01) {
        horizontal.normalize().multiplyScalar(d.horizontalThrust);
      }
      const yErr = selfPos.y - playerPos.y;
      hoverAltitude = THREE.MathUtils.clamp(
        playerPos.y + Math.sign(yErr) * Math.min(Math.abs(yErr), 2.5),
        playerPos.y - d.attackAltitudeBand,
        playerPos.y + d.attackAltitudeBand,
      );
    }

    for (const peer of peers) {
      const peerPos = peer.physicsPosition;
      if (peerPos.distanceToSquared(selfPos) < 0.01) continue;
      const away = new THREE.Vector3().subVectors(selfPos, peerPos);
      away.y = 0;
      const dist = away.length();
      if (dist < d.separationRadius && dist > 0.001) {
        away.multiplyScalar(d.separationForce / (dist * dist));
        horizontal.add(away);
      }
    }

    const avoid = this.obstacleAvoidance(selfPos, horizontal);
    horizontal.add(avoid);
    if (avoid.lengthSq() > 1.2e6) {
      hoverAltitude = Math.max(hoverAltitude, selfPos.y + 4.5);
    }

    this.steeringScratch.lift = d.liftThrust;
    this.steeringScratch.hoverAltitude = hoverAltitude;
    return this.steeringScratch;
  }

  private readonly probeDirs = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1),
  ];
  private readonly wishProbe = new THREE.Vector3();

  private obstacleAvoidance(
    pos: THREE.Vector3,
    wish: THREE.Vector3,
  ): THREE.Vector3 {
    const out = new THREE.Vector3();
    for (const dir of this.probeDirs) {
      this.castAvoidanceRay(pos, dir, out);
    }
    if (wish.lengthSq() > 0.01) {
      this.wishProbe.copy(wish).normalize();
      this.castAvoidanceRay(pos, this.wishProbe, out);
    }
    return out;
  }

  private readonly avoidPushScratch = new THREE.Vector3();

  private castAvoidanceRay(
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    out: THREE.Vector3,
  ): void {
    const ray = new RAPIER.Ray(
      { x: pos.x, y: pos.y, z: pos.z },
      { x: dir.x, y: dir.y * 0.25, z: dir.z },
    );
    const hit = this.physics.world.castRay(
      ray,
      d.avoidanceProbeDistance,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      this.rayFilter,
    );
    if (hit) {
      const t = hit.timeOfImpact;
      const weight = 1 - t / d.avoidanceProbeDistance;
      out.addScaledVector(
        this.avoidPushScratch.set(-dir.x, 0, -dir.z),
        d.avoidanceForce * weight,
      );
    }
  }

  private hasLineOfSight(
    from: THREE.Vector3,
    to: THREE.Vector3,
    playerCollider: RAPIER.Collider,
  ): boolean {
    const delta = new THREE.Vector3().subVectors(to, from);
    const dist = delta.length();
    if (dist < 0.1) return true;
    delta.divideScalar(dist);
    const origin = from.clone();
    origin.y += 0.2;
    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: delta.x, y: delta.y, z: delta.z },
    );
    const hit = this.physics.world.castRay(
      ray,
      dist,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      this.rayFilter,
    );
    if (!hit) return true;
    return hit.collider.handle === playerCollider.handle;
  }

  private readonly rayFilter = (collider: RAPIER.Collider): boolean =>
    !this.selfColliderHandles.has(collider.handle);

  private buildShot(selfPos: THREE.Vector3, player: Player): DroneFireRequest {
    const origin = selfPos.clone();
    origin.y += 0.15;
    const leadTime =
      selfPos.distanceTo(player.renderPosition) / d.projectileSpeed;
    const aimPoint = player.renderPosition.clone().addScaledVector(
      player.velocity,
      leadTime * d.projectileLeadFactor,
    );
    const inaccuracy =
      config.drone.projectileInaccuracyTest > 0
        ? config.drone.projectileInaccuracyTest
        : d.projectileInaccuracy;
    aimPoint.x += (Math.random() - 0.5) * inaccuracy * leadTime * 8;
    aimPoint.y += (Math.random() - 0.5) * inaccuracy * leadTime * 4;
    aimPoint.z += (Math.random() - 0.5) * inaccuracy * leadTime * 8;
    const dir = aimPoint.sub(origin).normalize();
    return {
      shouldFire: true,
      aimOrigin: origin,
      aimDirection: dir,
    };
  }
}