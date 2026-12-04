import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Input } from '../core/Input';
import type { Player } from '../entities/Player';
import type { Physics } from '../physics/Physics';

const c = config.camera;
const sens = config.input.mouseSensitivity;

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
  private readonly rayFromScratch = new THREE.Vector3();
  private readonly rayDeltaScratch = new THREE.Vector3();
  private readonly introEye = new THREE.Vector3();
  private readonly introLook = new THREE.Vector3();
  private readonly followPosScratch = new THREE.Vector3();
  private readonly followLookScratch = new THREE.Vector3();
  private currentFov = c.fov;
  private shakePhase = 0;
  private recoilPitchKick = 0;
  private initialized = false;
  private introBlend = 1;
  private physics: Physics | null = null;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(c.fov, aspect, c.near, c.far);
    this.currentPos.set(0, c.height, -c.distance);
    this.currentLook.set(0, c.lookHeight, 0);
  }

  setPhysics(physics: Physics): void {
    this.physics = physics;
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
  }

  setTestView(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = pitch;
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
    const desiredPos = this.desiredPosScratch.copy(playerPos).add(offset);
    this.resolveArmCollision(playerPos, desiredPos, desiredPos);
    this.followPosScratch.copy(desiredPos);
    this.followLookScratch.copy(this.targetLook);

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
    this.camera.lookAt(this.currentLook);
  }

  private resolveArmCollision(
    anchor: THREE.Vector3,
    desired: THREE.Vector3,
    out: THREE.Vector3,
  ): void {
    if (!this.physics) {
      out.copy(desired);
      return;
    }
    const from = this.rayFromScratch.set(
      anchor.x,
      anchor.y + c.lookHeight,
      anchor.z,
    );
    const delta = this.rayDeltaScratch.subVectors(desired, from);
    const len = delta.length();
    if (len < 0.05) {
      out.copy(desired);
      return;
    }
    delta.divideScalar(len);
    const ray = new RAPIER.Ray(
      { x: from.x, y: from.y, z: from.z },
      { x: delta.x, y: delta.y, z: delta.z },
    );
    const hit = this.physics.world.castRay(
      ray,
      len,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => !collider.isSensor(),
    );
    if (hit) {
      const safeDist = Math.max(
        c.near + 0.2,
        hit.timeOfImpact - c.collisionMargin,
      );
      out.copy(from).addScaledVector(delta, safeDist);
    } else {
      out.copy(desired);
    }
  }
}