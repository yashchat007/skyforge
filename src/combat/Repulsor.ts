import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { FollowCamera } from '../camera/FollowCamera';
import type { Player } from '../entities/Player';
import type { Physics } from '../physics/Physics';
import type { FireInput } from '../core/Input';
import type { ProjectilePool } from './Projectile';

const r = config.repulsor;

export class Repulsor {
  private cooldownLeft = 0;
  private shotsFired = 0;
  private readonly ray = new RAPIER.Ray(
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 1 },
  );
  private readonly aimPoint = new THREE.Vector3();
  private readonly muzzle = new THREE.Vector3();
  private readonly shotDir = new THREE.Vector3();
  private readonly rayOrigin = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly player: Player;
  private readonly camera: FollowCamera;
  private readonly physics: Physics;
  private readonly projectiles: ProjectilePool;
  private onFire: (() => void) | null = null;

  constructor(
    player: Player,
    camera: FollowCamera,
    physics: Physics,
    projectiles: ProjectilePool,
  ) {
    this.player = player;
    this.camera = camera;
    this.physics = physics;
    this.projectiles = projectiles;
  }

  getShotsFired(): number {
    return this.shotsFired;
  }

  getHits(): number {
    return this.projectiles.getPlayerLandedHitCount();
  }

  resetStats(): void {
    this.shotsFired = 0;
  }

  setFireListener(listener: (() => void) | null): void {
    this.onFire = listener;
  }

  fixedUpdate(dt: number, input: FireInput): void {
    this.cooldownLeft = Math.max(0, this.cooldownLeft - dt);
    if (!input.isFireDown()) return;
    if (this.cooldownLeft > 0) return;
    if (this.fireShot()) {
      this.cooldownLeft = r.fireCooldown;
    }
  }

  /** Headless / test fire without input gate. */
  fireShotAtView(): boolean {
    return this.fireShot();
  }

  private fireShot(): boolean {
    this.camera.sampleAimRay(this.player, this.rayOrigin, this.rayDir);
    const aim = this.resolveAimPoint(this.rayOrigin, this.rayDir);
    this.player.getMuzzleWorldPosition(this.muzzle);
    this.shotDir.copy(aim).sub(this.muzzle);
    if (this.shotDir.lengthSq() < r.aimEpsilonSq) return false;
    this.shotDir.normalize();

    const speed = r.projectile.speed;
    const spawned = this.projectiles.spawnPlayer(
      this.muzzle,
      this.shotDir,
      speed,
      this.player.collider,
      this.player.body,
    );
    if (!spawned) return false;
    this.aimPoint.copy(aim);

    this.shotsFired += 1;
    this.player.applyRecoil(this.shotDir, r.recoil.deltaV);
    this.camera.addRecoilKick(r.recoil.cameraKick);
    this.onFire?.();
    return true;
  }

  private resolveAimPoint(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
  ): THREE.Vector3 {
    this.ray.origin = { x: origin.x, y: origin.y, z: origin.z };
    const dirLen = direction.length();
    const inv = dirLen > 0 ? 1 / dirLen : 1;
    this.ray.dir = {
      x: direction.x * inv,
      y: direction.y * inv,
      z: direction.z * inv,
    };
    const hits: RAPIER.RayColliderIntersection[] = [];
    const playerHandle = this.player.collider.handle;
    this.physics.world.intersectionsWithRay(
      this.ray,
      r.aimMaxDistance,
      true,
      (intersect) => {
        const collider = intersect.collider;
        if (collider.isSensor()) return true;
        if (collider.handle === playerHandle) return true;
        hits.push(intersect);
        return true;
      },
    );
    hits.sort((a, b) => a.timeOfImpact - b.timeOfImpact);
    const picked = hits[0];
    const pickedToi = picked?.timeOfImpact ?? null;
    if (pickedToi !== null) {
      const p = this.ray.pointAt(pickedToi);
      return this.aimPoint.set(p.x, p.y, p.z);
    }
    return this.aimPoint
      .copy(origin)
      .addScaledVector(
        this.rayDir.set(this.ray.dir.x, this.ray.dir.y, this.ray.dir.z),
        r.aimMaxDistance,
      );
  }

  /** Headless / verification: fire toward a world point (repulsor projectile + shot count). */
  scriptedHitToward(target: THREE.Vector3): boolean {
    this.player.getMuzzleWorldPosition(this.muzzle);
    this.shotDir.copy(target).sub(this.muzzle);
    if (this.shotDir.lengthSq() < r.aimEpsilonSq) return false;
    this.shotDir.normalize();
    const spawned = this.projectiles.spawnPlayer(
      this.muzzle,
      this.shotDir,
      r.projectile.speed,
      this.player.collider,
      this.player.body,
    );
    if (!spawned) return false;
    this.shotsFired += 1;
    return true;
  }

  getCooldownLeft(): number {
    return this.cooldownLeft;
  }

  forceCooldownReady(): void {
    this.cooldownLeft = 0;
  }

  getLastAimPoint(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.aimPoint);
  }
}