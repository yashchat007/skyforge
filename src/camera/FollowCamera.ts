import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Input } from '../core/Input';
import type { Player } from '../entities/Player';
import type { Physics } from '../physics/Physics';
import { CAMERA_ARM_FILTER_MASK } from '../physics/CollisionGroups';

const c = config.camera;
const sens = config.input.mouseSensitivity;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

export class FollowCamera {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = c.initialYaw;
  private pitch: number = c.initialPitch;
  private readonly currentPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly shakeOffset = new THREE.Vector3();
  private readonly offsetScratch = new THREE.Vector3();
  private readonly desiredPosScratch = new THREE.Vector3();
  private readonly pivotScratch = new THREE.Vector3();
  private readonly armDirScratch = new THREE.Vector3();
  private readonly introEye = new THREE.Vector3();
  private readonly introLook = new THREE.Vector3();
  private readonly followPosScratch = new THREE.Vector3();
  private readonly followLookScratch = new THREE.Vector3();
  private currentArmLength = c.distance;
  private currentFov = c.fov;
  private shakePhase = 0;
  private recoilPitchKick = 0;
  private initialized = false;
  private introBlend = 1;
  private physics: Physics | null = null;
  private playerColliderHandle: number | null = null;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(c.fov, aspect, c.near, c.far);
    this.currentPos.set(0, c.height, -c.distance);
    this.currentLook.set(0, c.lookHeight, 0);
  }

  setPhysics(physics: Physics): void {
    this.physics = physics;
  }

  bindPlayerCollider(player: Player): void {
    this.playerColliderHandle = player.collider.handle;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  updateFromInput(input: Input): void {
    const { x: mx, y: my } = input.consumeMouseDelta();
    this.yaw -= mx * sens;
    this.pitch -= my * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch, c.pitchMin, c.pitchMax);
  }

  getYaw(): number {
    return this.yaw;
  }

  setIntroBlend(t: number): void {
    this.introBlend = THREE.MathUtils.clamp(t, 0, 1);
  }

  resetIntro(): void {
    this.introBlend = 0;
    this.initialized = false;
    this.currentArmLength = c.distance;
  }

  setTestView(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = THREE.MathUtils.clamp(pitch, c.pitchMin, c.pitchMax);
    this.recoilPitchKick = 0;
    this.initialized = false;
    this.introBlend = 1;
  }

  addRecoilKick(amount: number): void {
    this.recoilPitchKick += amount;
  }

  sampleAimRay(
    player: Player,
    outOrigin: THREE.Vector3,
    outDirection: THREE.Vector3,
  ): void {
    const dt = 1 / 60;
    this.update(dt, player);
    outOrigin.copy(this.camera.position);
    this.camera.getWorldDirection(outDirection);
  }

  getWorldPositionForTest(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.camera.position);
  }

  getDistanceToPlayer(player: Player): number {
    return this.camera.position.distanceTo(player.renderPosition);
  }

  getRollRadians(): number {
    const dot = THREE.MathUtils.clamp(this.camera.up.dot(WORLD_UP), -1, 1);
    return Math.acos(dot);
  }

  update(dt: number, player: Player): void {
    const playerPos = player.renderPosition;
    const boosting = player.getBoostRamp() > 0.08;
    const dist = c.distance + (boosting ? c.boostDistanceExtra : 0);

    const targetFov = c.fov + player.getBoostRamp() * c.boostFovKick;
    const fovLerp = 1 - Math.exp(-c.boostFovRamp * dt * 60);
    this.currentFov += (targetFov - this.currentFov) * fovLerp;
    if (Math.abs(this.camera.fov - this.currentFov) > 0.01) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    const shakeAmp = player.getImpactShake();
    if (shakeAmp > 0.001) {
      this.shakePhase += dt * 48;
      this.shakeOffset.set(
        Math.sin(this.shakePhase * 1.7) * shakeAmp,
        Math.sin(this.shakePhase * 2.3) * shakeAmp * 0.6,
        Math.cos(this.shakePhase * 1.9) * shakeAmp,
      );
    } else {
      this.shakeOffset.set(0, 0, 0);
    }

    const landingDip = player.getLandingCompression() * c.landingDipScale;

    const recoilDecay = config.repulsor.recoil.cameraDecay;
    this.recoilPitchKick *= Math.exp(-recoilDecay * dt);
    const pitch = this.pitch + this.recoilPitchKick;

    const offset = this.offsetScratch.set(
      Math.sin(this.yaw) * Math.cos(pitch) * dist,
      Math.sin(pitch) * dist + c.height - landingDip,
      Math.cos(this.yaw) * Math.cos(pitch) * dist,
    );

    this.targetLook.set(
      playerPos.x,
      playerPos.y + c.lookHeight - landingDip * 0.35,
      playerPos.z,
    );

    const pivot = this.pivotScratch.set(
      playerPos.x + Math.sin(this.yaw) * c.shoulderLateral,
      playerPos.y + c.shoulderHeight - landingDip * 0.25,
      playerPos.z + Math.cos(this.yaw) * c.shoulderLateral,
    );
    const idealPos = this.desiredPosScratch.copy(playerPos).add(offset);
    const solved = this.resolveArmCollision(pivot, idealPos, player);
    this.followPosScratch.copy(solved);
    this.followLookScratch.copy(this.targetLook);

    const pullLerp = 1 - Math.exp(-c.armPullInDamping * dt);
    const pushLerp = 1 - Math.exp(-c.armPushOutDamping * dt);
    const solvedArm = pivot.distanceTo(solved);
    if (solvedArm < this.currentArmLength) {
      this.currentArmLength += (solvedArm - this.currentArmLength) * pullLerp;
    } else {
      this.currentArmLength += (solvedArm - this.currentArmLength) * pushLerp;
    }

    const posLerp = 1 - Math.exp(-c.positionDamping * dt);
    const lookLerp = 1 - Math.exp(-c.lookDamping * dt);

    if (!this.initialized) {
      this.currentPos.copy(this.followPosScratch);
      this.currentLook.copy(this.followLookScratch);
      this.initialized = true;
    } else {
      this.currentPos.lerp(this.followPosScratch, posLerp);
      this.currentLook.lerp(this.followLookScratch, lookLerp);
    }

    if (this.introBlend < 1) {
      const intro = c.intro;
      this.introEye.set(intro.wideEye.x, intro.wideEye.y, intro.wideEye.z);
      this.introLook.set(intro.wideLookAt.x, intro.wideLookAt.y, intro.wideLookAt.z);
      const ease = this.introBlend * this.introBlend * (3 - 2 * this.introBlend);
      this.currentPos.lerpVectors(this.introEye, this.followPosScratch, ease);
      this.currentLook.lerpVectors(this.introLook, this.followLookScratch, ease);
    }

    this.camera.position.copy(this.currentPos).add(this.shakeOffset);
    this.camera.up.copy(WORLD_UP);
    this.camera.lookAt(this.currentLook);
  }

  private resolveArmCollision(
    pivot: THREE.Vector3,
    idealPos: THREE.Vector3,
    player: Player,
  ): THREE.Vector3 {
    const out = new THREE.Vector3();
    const armDir = this.armDirScratch.subVectors(idealPos, pivot);
    const idealLen = armDir.length();
    if (idealLen < 0.05) {
      return out.copy(idealPos);
    }
    armDir.divideScalar(idealLen);

    let usePivot = pivot;
    let useDir = armDir;
    let allowedLen = idealLen;

    const hitLen = this.castStaticArm(usePivot, useDir, idealLen, player);
    if (hitLen !== null) {
      allowedLen = hitLen - c.collisionMargin;
    }

    if (allowedLen < c.minArmLength) {
      usePivot = this.pivotScratch.set(
        pivot.x,
        pivot.y + c.obstructionLift,
        pivot.z,
      );
      useDir = this.armDirScratch
        .set(armDir.x, Math.max(0.25, armDir.y + 0.65), armDir.z)
        .normalize();
      const hitElevated = this.castStaticArm(usePivot, useDir, idealLen, player);
      allowedLen = Math.max(
        c.minArmLength,
        hitElevated !== null ? hitElevated - c.collisionMargin : idealLen,
      );
    } else {
      allowedLen = Math.max(c.minArmLength, allowedLen);
    }

    allowedLen = Math.min(c.maxArmLength, allowedLen);
    return out.copy(usePivot).addScaledVector(useDir, allowedLen);
  }

  private castStaticArm(
    from: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    player: Player,
  ): number | null {
    if (!this.physics) return null;
    const ray = new RAPIER.Ray(
      { x: from.x, y: from.y, z: from.z },
      { x: dir.x, y: dir.y, z: dir.z },
    );
    const playerHandle = this.playerColliderHandle ?? player.collider.handle;
    const hit = this.physics.world.castRay(
      ray,
      maxDist,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => {
        if (collider.isSensor()) return false;
        if (collider.handle === playerHandle) return false;
        const membership = (collider.collisionGroups() >>> 16) & 0xffff;
        return (membership & CAMERA_ARM_FILTER_MASK) !== 0;
      },
    );
    return hit ? hit.timeOfImpact : null;
  }
}