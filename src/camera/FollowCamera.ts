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

  update(dt: number, player: Player): void {
    const playerPos = player.renderPosition;
    const boosting = player.getState() === 'boost';
    const dist = c.distance + (boosting ? c.boostDistanceExtra : 0);

    const offset = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch) * dist,
      Math.sin(this.pitch) * dist + c.height,
      Math.cos(this.yaw) * Math.cos(this.pitch) * dist,
    );

    this.targetLook.set(
      playerPos.x,
      playerPos.y + c.lookHeight,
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

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);
  }
}