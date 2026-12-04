import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Input } from '../core/Input';
import type { Player } from '../entities/Player';
import type { Physics } from '../physics/Physics';
import { CAMERA_ARM_FILTER_MASK } from '../physics/CollisionGroups';

const c = config.camera;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const FORWARD_SCRATCH = new THREE.Vector3();
const RIGHT_SCRATCH = new THREE.Vector3();
const CAM_UP = new THREE.Vector3();
const CAM_BACK = new THREE.Vector3();
const BASIS = new THREE.Matrix4();
const IDENT_ROT = { w: 1, x: 0, y: 0, z: 0 };

/**
 * Third-person spring arm.
 *
 * The previous arm cast a zero-radius ray and then pushed the camera back out
 * to minArmLength even when that point was past the hit. A straight-line
 * position lerp also cut through the suit and through static boxes. At yaw
 * near 270° the perimeter wall plane filled the left half of the view from
 * inside the mesh; at positive pitch the floor slab did the same to the lower
 * view. Single-sided geometry clipped by the near plane reads as a near-black
 * slab. The arm is now a sphere cast against static colliders and the camera
 * is placed on that safe segment — never beyond the contact, and never via a
 * chord that passes through geometry.
 */
export class FollowCamera {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = c.initialYaw;
  private pitch: number = c.initialPitch;
  private readonly currentPos = new THREE.Vector3();
  private readonly shakeOffset = new THREE.Vector3();
  private readonly desiredPosScratch = new THREE.Vector3();
  private readonly pivotScratch = new THREE.Vector3();
  private readonly elevatedPivot = new THREE.Vector3();
  private readonly armDirScratch = new THREE.Vector3();
  private readonly introEye = new THREE.Vector3();
  private readonly introLook = new THREE.Vector3();
  private readonly followPosScratch = new THREE.Vector3();
  private readonly followLookScratch = new THREE.Vector3();
  private readonly blendedPos = new THREE.Vector3();
  private readonly armRay: RAPIER.Ray;
  private readonly armBall: RAPIER.Ball;
  private currentArmLength: number = c.distance;
  private currentFov: number = c.fov;
  private shakePhase = 0;
  private recoilPitchKick = 0;
  private initialized = false;
  private introBlend = 1;
  private physics: Physics | null = null;
  private playerColliderHandle: number | null = null;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(c.fov, aspect, c.near, c.far);
    this.currentPos.set(0, c.height, -c.distance);
    this.armRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 });
    this.armBall = new RAPIER.Ball(c.armRadius);
    this.camera.up.copy(WORLD_UP);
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
    const sens = config.input.mouseSensitivity;
    const { x: mx, y: my } = input.consumeMouseDelta();
    this.yaw -= mx * sens;
    this.pitch -= my * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch, c.pitchMin, c.pitchMax);
  }

  getYaw(): number {
    return this.yaw;
  }

  getYawDegrees(): number {
    const deg = THREE.MathUtils.radToDeg(this.yaw);
    return ((deg % 360) + 360) % 360;
  }

  getPitchRadians(): number {
    return this.pitch;
  }

  getPitchDegrees(): number {
    return THREE.MathUtils.radToDeg(this.pitch);
  }

  /** Degrees: negative = looking slightly down toward the ground. */
  getViewPitchDegrees(): number {
    this.camera.getWorldDirection(FORWARD_SCRATCH);
    const horiz = Math.hypot(FORWARD_SCRATCH.x, FORWARD_SCRATCH.z);
    return THREE.MathUtils.radToDeg(Math.atan2(FORWARD_SCRATCH.y, horiz));
  }

  getHeightAbovePlayer(player: Player): number {
    return this.camera.position.y - player.renderPosition.y;
  }

  getIntroBlend(): number {
    return this.introBlend;
  }

  setIntroBlend(t: number): void {
    this.introBlend = THREE.MathUtils.clamp(t, 0, 1);
  }

  resetIntro(): void {
    this.introBlend = 0;
    this.initialized = false;
    this.currentArmLength = c.distance;
    this.pitch = c.initialPitch;
    this.yaw = c.initialYaw;
    this.recoilPitchKick = 0;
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
    this.syncAimRay(player, outOrigin, outDirection);
  }

  /** Instantaneous crosshair ray from yaw/pitch (no render-frame lag). */
  syncAimRay(
    player: Player,
    outOrigin: THREE.Vector3,
    outDirection: THREE.Vector3,
  ): void {
    // Match rendered eye position/orientation so the ray goes through screen center.
    this.update(0, player);
    this.sampleCrosshairRay(outOrigin, outDirection);
  }

  /** World ray through viewport center (crosshair). */
  sampleCrosshairRay(
    outOrigin: THREE.Vector3,
    outDirection: THREE.Vector3,
  ): void {
    outOrigin.copy(this.camera.position);
    this.camera.getWorldDirection(outDirection);
    outDirection.normalize();
  }

  getWorldPositionForTest(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.camera.position);
  }

  getDistanceToPlayer(player: Player): number {
    return this.camera.position.distanceTo(player.renderPosition);
  }

  /** Roll about the view axis. Zero when camera right is horizontal. */
  getRollRadians(): number {
    this.camera.updateMatrixWorld(true);
    const rightY = this.camera.matrixWorld.elements[1] ?? 0;
    return Math.asin(THREE.MathUtils.clamp(rightY, -1, 1));
  }

  private viewForward(pitch: number, out: THREE.Vector3): THREE.Vector3 {
    const cp = Math.cos(pitch);
    return out.set(
      Math.sin(this.yaw) * cp,
      Math.sin(pitch),
      Math.cos(this.yaw) * cp,
    );
  }

  /** Build a camera basis whose right axis stays in the horizontal plane. */
  private orientAlong(forward: THREE.Vector3): void {
    RIGHT_SCRATCH.crossVectors(forward, WORLD_UP);
    if (RIGHT_SCRATCH.lengthSq() < 1e-8) {
      RIGHT_SCRATCH.set(1, 0, 0);
    } else {
      RIGHT_SCRATCH.normalize();
    }
    CAM_UP.crossVectors(RIGHT_SCRATCH, forward).normalize();
    CAM_BACK.copy(forward).negate();
    BASIS.makeBasis(RIGHT_SCRATCH, CAM_UP, CAM_BACK);
    this.camera.quaternion.setFromRotationMatrix(BASIS);
    this.camera.up.copy(WORLD_UP);
  }

  private applyViewOrientation(): void {
    this.pitch = THREE.MathUtils.clamp(this.pitch, c.pitchMin, c.pitchMax);
    const viewPitch = THREE.MathUtils.clamp(
      this.pitch + this.recoilPitchKick,
      c.pitchMin,
      c.pitchMax,
    );
    this.orientAlong(this.viewForward(viewPitch, FORWARD_SCRATCH));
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
    this.pitch = THREE.MathUtils.clamp(this.pitch, c.pitchMin, c.pitchMax);
    const pitch = THREE.MathUtils.clamp(
      this.pitch + this.recoilPitchKick,
      c.pitchMin,
      c.pitchMax,
    );

    const forward = this.viewForward(pitch, FORWARD_SCRATCH);
    const right = RIGHT_SCRATCH.crossVectors(forward, WORLD_UP);
    if (right.lengthSq() < 1e-8) {
      right.set(1, 0, 0);
    } else {
      right.normalize();
    }

    const pivot = this.pivotScratch.set(
      playerPos.x,
      playerPos.y + c.shoulderHeight - landingDip * 0.25,
      playerPos.z,
    );

    const idealPos = this.desiredPosScratch
      .copy(pivot)
      .addScaledVector(right, c.shoulderLateral)
      .addScaledVector(WORLD_UP, c.cameraRise)
      .addScaledVector(forward, -dist);

    const armDir = this.armDirScratch.subVectors(idealPos, pivot);
    const idealLen = armDir.length();
    if (idealLen > 0.05) {
      armDir.multiplyScalar(1 / idealLen);
    } else {
      armDir.set(0, 0, 1);
    }

    let allowed = this.clearArmLength(pivot, armDir, idealLen, player);
    if (allowed < c.minArmLength) {
      this.elevatedPivot.set(pivot.x, pivot.y + c.obstructionLift, pivot.z);
      const liftedDir = this.followLookScratch
        .set(armDir.x, Math.max(0.15, armDir.y + 0.45), armDir.z)
        .normalize();
      const lifted = this.clearArmLength(
        this.elevatedPivot,
        liftedDir,
        idealLen,
        player,
      );
      if (lifted > allowed) {
        pivot.copy(this.elevatedPivot);
        armDir.copy(liftedDir);
        allowed = lifted;
      }
    }

    const pullLerp = 1 - Math.exp(-c.armPullInDamping * dt);
    const pushLerp = 1 - Math.exp(-c.armPushOutDamping * dt);
    if (allowed < this.currentArmLength) {
      this.currentArmLength += (allowed - this.currentArmLength) * Math.max(pullLerp, dt > 0 ? 1 : 0);
      if (this.currentArmLength < allowed) this.currentArmLength = allowed;
      // Pull in immediately so a yaw swing cannot leave the camera inside a wall.
      this.currentArmLength = allowed;
    } else {
      this.currentArmLength += (allowed - this.currentArmLength) * pushLerp;
    }
    this.currentArmLength = Math.min(this.currentArmLength, allowed);

    this.followPosScratch.copy(pivot).addScaledVector(armDir, this.currentArmLength);
    this.followLookScratch.copy(pivot).addScaledVector(forward, c.lookAhead);

    if (!this.initialized) {
      this.currentPos.copy(this.followPosScratch);
      this.initialized = true;
    } else if (this.introBlend < 1) {
      const intro = c.intro;
      this.introEye.set(intro.wideEye.x, intro.wideEye.y, intro.wideEye.z);
      this.introLook.set(intro.wideLookAt.x, intro.wideLookAt.y, intro.wideLookAt.z);
      const ease = this.introBlend * this.introBlend * (3 - 2 * this.introBlend);
      this.blendedPos.lerpVectors(this.introEye, this.followPosScratch, ease);
      const introDir = this.armDirScratch.subVectors(this.blendedPos, pivot);
      const introLen = introDir.length();
      if (introLen > 0.05) {
        introDir.multiplyScalar(1 / introLen);
        const introAllowed = this.clearArmLength(pivot, introDir, introLen, player);
        this.currentPos.copy(pivot).addScaledVector(introDir, Math.min(introLen, introAllowed));
      } else {
        this.currentPos.copy(this.blendedPos);
      }
      this.followLookScratch.lerpVectors(this.introLook, this.followLookScratch, ease);
    } else {
      this.currentPos.copy(this.followPosScratch);
    }

    this.camera.position.copy(this.currentPos).add(this.shakeOffset);
    if (this.introBlend < 1) {
      FORWARD_SCRATCH.subVectors(this.followLookScratch, this.camera.position);
      if (FORWARD_SCRATCH.lengthSq() > 1e-6) {
        this.orientAlong(FORWARD_SCRATCH.normalize());
      } else {
        this.applyViewOrientation();
      }
    } else {
      this.applyViewOrientation();
    }
    this.camera.updateMatrixWorld(true);
  }

  /**
   * Farthest the arm sphere may travel before static geometry.
   * Never returns a length past the contact (no min-length push-through).
   */
  private clearArmLength(
    from: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    player: Player,
  ): number {
    const hitLen = this.castStaticSphere(from, dir, maxDist, player);
    if (hitLen === null) return maxDist;
    return Math.max(0.45, hitLen - c.collisionMargin);
  }

  private castStaticSphere(
    from: THREE.Vector3,
    dir: THREE.Vector3,
    maxDist: number,
    player: Player,
  ): number | null {
    if (!this.physics || maxDist < 0.02) return null;
    const origin = this.armRay.origin;
    origin.x = from.x;
    origin.y = from.y;
    origin.z = from.z;
    const playerHandle = this.playerColliderHandle ?? player.collider.handle;
    const hit = this.physics.world.castShape(
      origin,
      IDENT_ROT,
      { x: dir.x * maxDist, y: dir.y * maxDist, z: dir.z * maxDist },
      this.armBall,
      0,
      1,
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
    if (!hit) return null;
    return hit.time_of_impact * maxDist;
  }
}
