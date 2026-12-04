import * as THREE from 'three';
import { config } from '../config';
import type { Input } from '../core/Input';
import type { Player } from '../entities/Player';

const c = config.camera;
const sens = config.input.mouseSensitivity;

export class FollowCamera {
  readonly camera: THREE.PerspectiveCamera;
  private yaw = 0;
  private pitch: number = c.initialPitch;
  private readonly currentPos = new THREE.Vector3();
  private readonly targetLook = new THREE.Vector3();
  private readonly currentLook = new THREE.Vector3();
  private readonly shakeOffset = new THREE.Vector3();
  private currentFov = c.fov;
  private shakePhase = 0;
  private recoilPitchKick = 0;
  private initialized = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(c.fov, aspect, c.near, c.far);
    this.currentPos.set(0, c.height, -c.distance);
    this.currentLook.set(0, c.lookHeight, 0);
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

  setTestView(yaw: number, pitch: number): void {
    this.yaw = yaw;
    this.pitch = pitch;
    this.recoilPitchKick = 0;
    this.initialized = false;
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

    const offset = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(pitch) * dist,
      Math.sin(pitch) * dist + c.height - landingDip,
      Math.cos(this.yaw) * Math.cos(pitch) * dist,
    );

    this.targetLook.set(
      playerPos.x,
      playerPos.y + c.lookHeight - landingDip * 0.35,
      playerPos.z,
    );
    const desiredPos = new THREE.Vector3().addVectors(playerPos, offset);

    const posLerp = 1 - Math.exp(-c.positionDamping * dt);
    const lookLerp = 1 - Math.exp(-c.lookDamping * dt);

    if (!this.initialized) {
      this.currentPos.copy(desiredPos);
      this.currentLook.copy(this.targetLook);
      this.initialized = true;
    } else {
      this.currentPos.lerp(desiredPos, posLerp);
      this.currentLook.lerp(this.targetLook, lookLerp);
    }

    this.camera.position.copy(this.currentPos).add(this.shakeOffset);
    this.camera.lookAt(this.currentLook);
  }
}