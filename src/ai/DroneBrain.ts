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
    this.losRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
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

    const flat = this.flatScratch.set(
      selfPos.x - playerPos.x,
      0,
      selfPos.z - playerPos.z,
    );
    const horizDist = Math.hypot(flat.x, flat.z);

    if (this.state === DroneState.PATROL) {
      const wp = d.patrolWaypoints[this.patrolIndex]!;
      const target = this.targetScratch.set(wp.x, wp.y, wp.z);
      if (selfPos.distanceTo(target) < 4) {
        this.patrolIndex = (this.patrolIndex + 1) % d.patrolWaypoints.length;
      }
      horizontal.subVectors(target, selfPos);
      horizontal.y = 0;
      if (horizontal.lengthSq() > 0.01) {
        horizontal.normalize().multiplyScalar(d.patrolThrust);
      }
      hoverAltitude = target.y;
    } else if (
      this.state === DroneState.CHASE ||
      this.state === DroneState.ATTACK
    ) {
      if (this.state === DroneState.ATTACK) {
        this.orbitAngle += d.orbitSpeed * dt;
      }
      let desired = (d.attackRangeMin + d.attackRangeMax) * 0.5;
      if (horizDist > d.attackRangeMax) {
        desired = d.attackRangeMax;
      } else if (horizDist < d.attackRangeMin) {
        desired = d.attackRangeMin;
      } else if (this.state === DroneState.ATTACK) {
        desired = horizDist;
      }
      const base = horizDist > 0.05 ? Math.atan2(flat.x, flat.z) : this.driftSeed;
      const orbit =
        this.state === DroneState.ATTACK
          ? Math.sin(this.orbitAngle + this.driftSeed) * 0.45
          : Math.sin(this.driftSeed) * 0.2;
      const ang = base + orbit;
      const target = this.targetScratch.set(
        playerPos.x + Math.sin(ang) * desired,
        0,
        playerPos.z + Math.cos(ang) * desired,
      );
      horizontal.set(target.x - selfPos.x, 0, target.z - selfPos.z);
      const thrust =
        this.state === DroneState.ATTACK ? d.horizontalThrust : d.chaseThrust;
      if (horizDist < d.minPlayerDistance && horizDist > 0.05) {
        horizontal.copy(flat).multiplyScalar(thrust / horizDist);
      } else if (horizontal.lengthSq() > 0.01) {
        horizontal.normalize().multiplyScalar(thrust);
      }
      if (this.state === DroneState.CHASE) {
        hoverAltitude = playerPos.y + 1.5;
      } else {
        const yErr = selfPos.y - playerPos.y;
        hoverAltitude = THREE.MathUtils.clamp(
          playerPos.y + Math.sign(yErr) * Math.min(Math.abs(yErr), 2.5),
          playerPos.y - d.attackAltitudeBand,
          playerPos.y + d.attackAltitudeBand,
        );
      }
    }

    if (horizDist < d.minPlayerDistance && horizDist > 0.05) {
      horizontal.addScaledVector(flat, d.chaseThrust / horizDist);
    }

    for (const peer of peers) {
      const peerPos = peer.physicsPosition;
      this.peerAway.set(selfPos.x - peerPos.x, 0, selfPos.z - peerPos.z);
      const distSq = this.peerAway.lengthSq();
      if (distSq < 0.01) continue;
      const dist = Math.sqrt(distSq);
      if (dist < d.separationRadius) {
        const gain =
          dist < d.separationMin ? d.separationForce * 6 : d.separationForce;
        this.peerAway.multiplyScalar(gain / (dist * dist));
        horizontal.add(this.peerAway);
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
  private readonly flatScratch = new THREE.Vector3();
  private readonly targetScratch = new THREE.Vector3();
  private readonly peerAway = new THREE.Vector3();
  private readonly avoidOut = new THREE.Vector3();
  private readonly losDelta = new THREE.Vector3();
  private readonly losRay: RAPIER.Ray;
  private readonly shotPoint = new THREE.Vector3();

  private obstacleAvoidance(
    pos: THREE.Vector3,
    wish: THREE.Vector3,
  ): THREE.Vector3 {
    const out = this.avoidOut.set(0, 0, 0);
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
    const origin = this.losRay.origin;
    const rayDir = this.losRay.dir;
    origin.x = pos.x;
    origin.y = pos.y;
    origin.z = pos.z;
    rayDir.x = dir.x;
    rayDir.y = dir.y * 0.25;
    rayDir.z = dir.z;
    const hit = this.physics.world.castRay(
      this.losRay,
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
    this.losDelta.subVectors(to, from);
    const dist = this.losDelta.length();
    if (dist < 0.1) return true;
    this.losDelta.multiplyScalar(1 / dist);
    const origin = this.losRay.origin;
    const rayDir = this.losRay.dir;
    origin.x = from.x;
    origin.y = from.y + 0.2;
    origin.z = from.z;
    rayDir.x = this.losDelta.x;
    rayDir.y = this.losDelta.y;
    rayDir.z = this.losDelta.z;
    const hit = this.physics.world.castRay(
      this.losRay,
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
    const origin = this.fireScratch.aimOrigin.set(
      selfPos.x,
      selfPos.y + 0.15,
      selfPos.z,
    );
    const leadTime =
      selfPos.distanceTo(player.renderPosition) / d.projectileSpeed;
    const aimPoint = this.shotPoint.copy(player.renderPosition).addScaledVector(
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
    this.fireScratch.aimDirection.subVectors(aimPoint, origin).normalize();
    this.fireScratch.shouldFire = true;
    return this.fireScratch;
  }
}