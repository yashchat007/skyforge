import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Input } from '../core/Input';
import type { Physics } from '../physics/Physics';

const p = config.player;
const keys = config.input.keys;
const phys = config.physics;

export type PlayerMovementState = 'hover' | 'boost' | 'dodge';

export interface PlayerSnapshot {
  position: THREE.Vector3;
  yaw: number;
}

export class Player {
  readonly group = new THREE.Group();
  readonly physicsPosition = new THREE.Vector3();
  readonly renderPosition = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();

  private readonly prevPhysicsPosition = new THREE.Vector3();
  private prevPhysicsYaw = 0;
  private renderYaw = 0;
  private readonly facingYaw = { current: 0, target: 0 };
  private dodgeTimeLeft = 0;
  private dodgeCooldownLeft = 0;
  private movementState: PlayerMovementState = 'hover';

  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;

  constructor(
    physics: Physics,
    scene: THREE.Scene,
  ) {
    const capGeo = new THREE.CapsuleGeometry(
      p.capsuleRadius,
      p.capsuleHalfHeight * 2,
      p.capsuleRadialSegments,
      p.capsuleHeightSegments,
    );
    const capMat = new THREE.MeshLambertMaterial({
      color: p.meshColor,
      flatShading: true,
    });
    const capsule = new THREE.Mesh(capGeo, capMat);
    capsule.position.y = p.capsuleHalfHeight + p.capsuleRadius;
    this.group.add(capsule);

    const visorGeo = new THREE.BoxGeometry(
      p.visorSize.x,
      p.visorSize.y,
      p.visorSize.z,
    );
    const visorMat = new THREE.MeshLambertMaterial({
      color: p.visorColor,
      flatShading: true,
    });
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, p.visorOffsetY, p.visorOffsetZ);
    this.group.add(visor);

    scene.add(this.group);

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      p.startPosition.x,
      p.startPosition.y,
      p.startPosition.z,
    );
    this.body = physics.world.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.capsule(
      p.capsuleHalfHeight,
      p.capsuleRadius,
    ).setTranslation(0, p.capsuleHalfHeight + p.capsuleRadius, 0);
    this.collider = physics.world.createCollider(colliderDesc, this.body);

    this.controller = physics.world.createCharacterController(
      phys.characterOffset,
    );
    this.controller.setMaxSlopeClimbAngle(
      (phys.characterMaxSlopeDeg * Math.PI) / 180,
    );
    this.controller.enableSnapToGround(phys.snapToGround);
    this.controller.enableAutostep(
      phys.autostepMaxHeight,
      phys.autostepMinWidth,
      true,
    );

    this.syncFromBody();
    this.prevPhysicsPosition.copy(this.physicsPosition);
    this.renderPosition.copy(this.physicsPosition);
    this.prevPhysicsYaw = this.facingYaw.current;
    this.renderYaw = this.facingYaw.current;
  }

  getState(): PlayerMovementState {
    return this.movementState;
  }

  getDodgeCooldown(): number {
    return this.dodgeCooldownLeft;
  }

  getSpeed(): number {
    return this.velocity.length();
  }

  getAltitude(): number {
    return this.physicsPosition.y;
  }

  getYaw(): number {
    return this.facingYaw.current;
  }

  snapshot(): PlayerSnapshot {
    return {
      position: this.physicsPosition.clone(),
      yaw: this.facingYaw.current,
    };
  }

  savePrevPhysicsState(): void {
    this.prevPhysicsPosition.copy(this.physicsPosition);
    this.prevPhysicsYaw = this.facingYaw.current;
  }

  interpolateRender(alpha: number): void {
    this.renderPosition.lerpVectors(
      this.prevPhysicsPosition,
      this.physicsPosition,
      alpha,
    );
    this.renderYaw = lerpAngle(
      this.prevPhysicsYaw,
      this.facingYaw.current,
      alpha,
    );
    this.group.position.copy(this.renderPosition);
    this.group.rotation.y = this.renderYaw;
  }

  fixedUpdate(dt: number, input: Input, cameraYaw: number): void {
    if (this.dodgeCooldownLeft > 0) {
      this.dodgeCooldownLeft = Math.max(0, this.dodgeCooldownLeft - dt);
    }

    const boosting = input.isBoost() && this.dodgeTimeLeft <= 0;
    if (
      input.wasPressed(keys.dodge) &&
      this.dodgeCooldownLeft <= 0 &&
      this.dodgeTimeLeft <= 0
    ) {
      this.startDodge(input, cameraYaw);
    }

    if (this.dodgeTimeLeft > 0) {
      this.dodgeTimeLeft = Math.max(0, this.dodgeTimeLeft - dt);
      this.movementState = 'dodge';
      this.integrateMotion(dt);
      return;
    }

    this.movementState = boosting ? 'boost' : 'hover';
    this.applyFlightControls(dt, input, cameraYaw, boosting);
    this.integrateMotion(dt);
    this.updateFacing(dt);
  }

  private startDodge(input: Input, cameraYaw: number): void {
    this.dodgeTimeLeft = p.dodgeDuration;
    this.dodgeCooldownLeft = p.dodgeCooldown;
    const move = this.getMoveInput(input, cameraYaw);
    const vertical =
      (input.isDown(keys.ascend) ? 1 : 0) -
      (input.isDown(keys.descend) ? 1 : 0);
    const dir = new THREE.Vector3(move.x, vertical * p.dodgeVerticalMix, move.z);
    if (dir.lengthSq() < phys.movementEpsilonSq) {
      dir.set(Math.sin(cameraYaw), 0, Math.cos(cameraYaw));
    } else {
      dir.normalize();
    }
    this.velocity.copy(dir.multiplyScalar(p.dodgeSpeed));
    this.facingYaw.target = Math.atan2(dir.x, dir.z);
  }

  private applyFlightControls(
    dt: number,
    input: Input,
    cameraYaw: number,
    boosting: boolean,
  ): void {
    const move = this.getMoveInput(input, cameraYaw);
    const wishDir = new THREE.Vector3(move.x, 0, move.z);
    if (wishDir.lengthSq() > 0) {
      wishDir.normalize();
      this.facingYaw.target = Math.atan2(wishDir.x, wishDir.z);
    }

    const accel = boosting ? p.boostAccel : p.accel;
    const maxSpeed = boosting ? p.boostMaxSpeed : p.maxSpeed;

    const wishVel = wishDir.multiplyScalar(maxSpeed);
    const horizontal = new THREE.Vector3(this.velocity.x, 0, this.velocity.z);
    const velDiff = new THREE.Vector3().subVectors(wishVel, horizontal);
    const accelStep = accel * dt;
    if (velDiff.length() > accelStep) {
      velDiff.setLength(accelStep);
    }
    horizontal.add(velDiff);
    this.velocity.x = horizontal.x;
    this.velocity.z = horizontal.z;

    const vertical =
      (input.isDown(keys.ascend) ? 1 : 0) -
      (input.isDown(keys.descend) ? 1 : 0);
    if (vertical !== 0) {
      this.velocity.y += vertical * p.verticalAccel * dt;
    }

    const dragFactor = Math.max(0, 1 - p.drag * dt);
    this.velocity.multiplyScalar(dragFactor);

    const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (hSpeed > maxSpeed) {
      const scale = maxSpeed / hSpeed;
      this.velocity.x *= scale;
      this.velocity.z *= scale;
    }
  }

  private getMoveInput(
    input: Input,
    cameraYaw: number,
  ): { x: number; z: number } {
    let fx = 0;
    let fz = 0;
    if (input.isDown(keys.forward)) fz -= 1;
    if (input.isDown(keys.back)) fz += 1;
    if (input.isDown(keys.left)) fx -= 1;
    if (input.isDown(keys.right)) fx += 1;

    const sin = Math.sin(cameraYaw);
    const cos = Math.cos(cameraYaw);
    const x = fx * cos + fz * sin;
    const z = -fx * sin + fz * cos;
    return { x, z };
  }

  private updateFacing(dt: number): void {
    const t = 1 - Math.exp(-p.rotateSmoothing * dt);
    this.facingYaw.current = lerpAngle(
      this.facingYaw.current,
      this.facingYaw.target,
      t,
    );
  }

  private integrateMotion(dt: number): void {
    let displacement = this.velocity.clone().multiplyScalar(dt);
    const maxStep = phys.subStepMaxDisplacement;
    const steps = Math.max(
      1,
      Math.ceil(displacement.length() / maxStep),
    );
    const subDt = dt / steps;

    for (let i = 0; i < steps; i++) {
      const subDisp =
        i === steps - 1
          ? displacement
          : this.velocity.clone().multiplyScalar(subDt);
      if (i < steps - 1) {
        displacement.sub(subDisp);
      }
      this.moveWithController(subDisp);
    }
    this.syncFromBody();
  }

  private moveWithController(displacement: THREE.Vector3): void {
    this.controller.computeColliderMovement(
      this.collider,
      { x: displacement.x, y: displacement.y, z: displacement.z },
    );
    const corrected = this.controller.computedMovement();
    const t = this.body.translation();
    const next = {
      x: t.x + corrected.x,
      y: t.y + corrected.y,
      z: t.z + corrected.z,
    };
    this.body.setNextKinematicTranslation(next);
    this.body.setTranslation(next, true);

    const slide = corrected;
    if (displacement.lengthSq() > phys.displacementEpsilonSq) {
      const applied = new THREE.Vector3(slide.x, slide.y, slide.z);
      const requested = displacement.clone();
      if (applied.length() < requested.length() * phys.collisionStopRatio) {
        const normal = requested.clone().normalize();
        const velAlong = this.velocity.dot(normal);
        if (velAlong > 0) {
          this.velocity.addScaledVector(normal, -velAlong);
        }
      }
    }
  }

  private syncFromBody(): void {
    const t = this.body.translation();
    this.physicsPosition.set(t.x, t.y, t.z);
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + delta * t;
}