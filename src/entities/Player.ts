import * as THREE from 'three';
import RAPIER, { CharacterCollision } from '@dimforge/rapier3d-compat';
import { config } from '../config';
import { Health } from '../combat/Health';
import type { ProjectileHit } from '../combat/Projectile';
import type { HitListener } from '../combat/HitRegistry';
import type { Events } from '../core/Events';
import type { Physics } from '../physics/Physics';

const pl = config.playerLife;

const pCfg = config.player;
const f = config.flight;
const keys = config.input.keys;
const phys = config.physics;
const gY = config.physics.gravity.y;

export type PlayerMovementState = 'hover' | 'boost' | 'dodge';

export interface PlayerInput {
  isDown(code: string): boolean;
  wasPressed(code: string): boolean;
  isBoost(): boolean;
}

export interface PlayerSnapshot {
  position: THREE.Vector3;
  yaw: number;
}

export class Player implements HitListener {
  readonly group = new THREE.Group();
  readonly physicsPosition = new THREE.Vector3();
  readonly renderPosition = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();

  private readonly visualBody = new THREE.Group();
  private readonly prevPhysicsPosition = new THREE.Vector3();
  private prevPhysicsYaw = 0;
  private renderYaw = 0;
  private facingYaw = 0;

  private targetAltitude: number;
  private dodgeCooldownLeft = 0;
  private dodgeHudTimer = 0;
  private boostRamp = 0;
  private thrustMagnitude = 0;
  private movementState: PlayerMovementState = 'hover';
  private hoverActive = true;

  private bodyBank = 0;
  private bodyBankVel = 0;
  private bodyPitch = 0;
  private bodyPitchVel = 0;
  private landingCompression = 0;
  private landingCompressionVel = 0;
  private impactShake = 0;

  private readonly prevVelocity = new THREE.Vector3();
  private readonly accel = new THREE.Vector3();

  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly collisionScratch = new CharacterCollision();
  private readonly frictionAppliedHandles = new Set<number>();
  private readonly integrateDispScratch = new THREE.Vector3();
  private readonly subDispScratch = new THREE.Vector3();
  private readonly normalScratch = new THREE.Vector3();
  private readonly tangentScratch = new THREE.Vector3();
  private readonly moveInputScratch = { x: 0, z: 0 };
  private horizontalThrustInput = false;
  private simTime = 0;
  private groundedFlag = false;
  private fixedStepDt = 1 / 60;

  private readonly health: Health;
  private timeSinceDamage = pl.damageRegenDelay + 1;
  private hitVignetteTimer = 0;
  private suitOperational = true;
  private deathFallMode = false;
  private onDeathCallback: (() => void) | null = null;
  private readonly events: Events | null;
  private damageTakenTotal = 0;

  constructor(physics: Physics, scene: THREE.Scene, events: Events | null = null) {
    this.events = events;
    const suitMat = new THREE.MeshStandardMaterial({
      color: pCfg.suitColor,
      metalness: 0.35,
      roughness: 0.55,
      flatShading: true,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: pCfg.accentColor,
      metalness: 0.2,
      roughness: 0.45,
      flatShading: true,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: pCfg.visorColor,
      metalness: 0.85,
      roughness: 0.15,
      emissive: 0x224466,
      emissiveIntensity: 0.35,
      flatShading: true,
    });
    const bootMat = new THREE.MeshStandardMaterial({
      color: pCfg.bootColor,
      metalness: 0.55,
      roughness: 0.35,
      emissive: 0x1155aa,
      emissiveIntensity: 0.25,
      flatShading: true,
    });

    const torso = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.38, 0.72, 8, 12),
      suitMat,
    );
    torso.position.y = 1.05;
    this.visualBody.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), suitMat);
    head.position.y = 1.62;
    this.visualBody.add(head);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(
        pCfg.visorSize.x,
        pCfg.visorSize.y,
        pCfg.visorSize.z,
      ),
      visorMat,
    );
    visor.position.set(0, 1.64, 0.2);
    this.visualBody.add(visor);

    const shoulderL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 0.34), accentMat);
    shoulderL.position.set(-0.42, 1.38, 0);
    const shoulderR = shoulderL.clone();
    shoulderR.position.x = 0.42;
    this.visualBody.add(shoulderL, shoulderR);

    const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.42, 6, 8), suitMat);
    armL.position.set(-0.48, 1.02, 0.08);
    armL.rotation.z = 0.2;
    const armR = armL.clone();
    armR.position.x = 0.48;
    armR.rotation.z = -0.2;
    this.visualBody.add(armL, armR);

    const bootL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.28, 0.34), bootMat);
    bootL.position.set(-0.18, 0.36, 0.04);
    const bootR = bootL.clone();
    bootR.position.x = 0.18;
    this.visualBody.add(bootL, bootR);

    this.group.add(this.visualBody);
    scene.add(this.group);

    this.targetAltitude = pCfg.startPosition.y;
    this.facingYaw = pCfg.spawnYaw;
    this.renderYaw = pCfg.spawnYaw;
    this.prevPhysicsYaw = pCfg.spawnYaw;

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      pCfg.startPosition.x,
      pCfg.startPosition.y,
      pCfg.startPosition.z,
    );
    this.body = physics.world.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.capsule(
      pCfg.capsuleHalfHeight,
      pCfg.capsuleRadius,
    ).setTranslation(0, pCfg.capsuleHalfHeight + pCfg.capsuleRadius, 0);
    this.collider = physics.world.createCollider(colliderDesc, this.body);

    this.controller = physics.world.createCharacterController(
      phys.characterOffset,
    );
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(f.mass);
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
    this.prevPhysicsYaw = this.facingYaw;
    this.renderYaw = this.facingYaw;

    this.health = new Health(pl.maxHp, () => {
      this.events?.emit('playerDied', {});
      this.onDeathCallback?.();
    });
  }

  getDamageTaken(): number {
    return this.damageTakenTotal;
  }

  resetMissionStats(): void {
    this.damageTakenTotal = 0;
  }

  setDeathHandler(handler: () => void): void {
    this.onDeathCallback = handler;
  }

  getHp(): number {
    return this.health.hp;
  }

  getMaxHp(): number {
    return this.health.maxHp;
  }

  isSuitOperational(): boolean {
    return this.suitOperational;
  }

  getHitVignette(): number {
    return Math.max(0, this.hitVignetteTimer / pl.vignetteDuration);
  }

  isInvulnerable(): boolean {
    return this.dodgeHudTimer > 0;
  }

  onProjectileHit(hit: ProjectileHit): void {
    if (hit.faction !== 'enemy') return;
    if (!this.suitOperational || this.isInvulnerable()) return;
    this.applyEnemyHit(pl.enemyShotDamage, hit.direction);
  }

  applyEnemyHit(damage: number, direction: THREE.Vector3): void {
    this.timeSinceDamage = 0;
    this.hitVignetteTimer = pl.vignetteDuration;
    const hpBefore = this.health.hp;
    this.health.takeDamage(damage);
    this.damageTakenTotal += Math.min(damage, hpBefore);
    const knock = direction.clone().normalize().multiplyScalar(pl.hitKnockback);
    this.velocity.add(knock);
    this.impactShake = Math.max(this.impactShake, pl.hitShake);
  }

  enterDeathFall(): void {
    this.suitOperational = false;
    this.deathFallMode = true;
    this.hoverActive = false;
    this.boostRamp = 0;
    this.thrustMagnitude = 0;
  }

  respawnAtStart(): void {
    this.deathFallMode = false;
    this.suitOperational = true;
    this.health.reset();
    this.damageTakenTotal = 0;
    this.timeSinceDamage = pl.damageRegenDelay + 1;
    this.velocity.set(0, 0, 0);
    this.targetAltitude = pCfg.startPosition.y;
    this.body.setTranslation(
      {
        x: pCfg.startPosition.x,
        y: pCfg.startPosition.y,
        z: pCfg.startPosition.z,
      },
      true,
    );
    this.syncFromBody();
    this.prevPhysicsPosition.copy(this.physicsPosition);
    this.renderPosition.copy(this.physicsPosition);
    this.group.position.copy(this.renderPosition);
  }

  fixedUpdateDeathFall(dt: number): void {
    if (!this.deathFallMode) return;
    this.velocity.y += gY * dt;
    this.integrateMotion(dt, () => {});
    const t = this.body.translation();
    const floorY = 0;
    if (t.y < floorY) {
      this.velocity.set(0, 0, 0);
      this.body.setTranslation({ x: t.x, y: floorY, z: t.z }, true);
    }
    this.syncFromBody();
  }

  getState(): PlayerMovementState {
    if (this.dodgeHudTimer > 0) return 'dodge';
    return this.movementState;
  }

  getDodgeCooldown(): number {
    return this.dodgeCooldownLeft;
  }

  getSpeed(): number {
    return this.velocity.length();
  }

  getVerticalSpeed(): number {
    return this.velocity.y;
  }

  getThrustPercent(): number {
    return Math.min(
      100,
      (this.thrustMagnitude / f.thrust.maxTotal) * 100,
    );
  }

  getAltitude(): number {
    return this.physicsPosition.y;
  }

  getTargetAltitude(): number {
    return this.targetAltitude;
  }

  getYaw(): number {
    return this.facingYaw;
  }

  getImpactShake(): number {
    return this.impactShake;
  }

  getLandingCompression(): number {
    return this.landingCompression;
  }

  getBoostRamp(): number {
    return this.boostRamp;
  }

  applyRecoil(shotDirection: THREE.Vector3, deltaV: number): void {
    this.velocity.addScaledVector(shotDirection, -deltaV);
  }

  getMuzzleWorldPosition(out: THREE.Vector3): void {
    const m = config.repulsor.muzzleLocal;
    const sin = Math.sin(this.renderYaw);
    const cos = Math.cos(this.renderYaw);
    out.set(
      this.renderPosition.x + m.x * cos + m.z * sin,
      this.renderPosition.y + m.y,
      this.renderPosition.z - m.x * sin + m.z * cos,
    );
  }

  snapshot(): PlayerSnapshot {
    return {
      position: this.physicsPosition.clone(),
      yaw: this.facingYaw,
    };
  }

  savePrevPhysicsState(): void {
    this.prevPhysicsPosition.copy(this.physicsPosition);
    this.prevPhysicsYaw = this.facingYaw;
  }

  interpolateRender(alpha: number): void {
    this.renderPosition.lerpVectors(
      this.prevPhysicsPosition,
      this.physicsPosition,
      alpha,
    );
    this.renderYaw = lerpAngle(this.prevPhysicsYaw, this.facingYaw, alpha);
    this.group.position.copy(this.renderPosition);
    this.group.rotation.y = this.renderYaw;
    this.visualBody.rotation.x = this.bodyPitch;
    this.visualBody.rotation.z = this.bodyBank;
    this.visualBody.position.y = -this.landingCompression;
  }

  updateVisualDynamics(dt: number): void {
    this.impactShake = Math.max(
      0,
      this.impactShake - config.camera.impactShakeDecay * dt,
    );

    const latAccel =
      this.accel.x * Math.cos(this.facingYaw) -
      this.accel.z * Math.sin(this.facingYaw);
    const fwdAccel =
      this.accel.x * Math.sin(this.facingYaw) +
      this.accel.z * Math.cos(this.facingYaw);

    const targetBank = THREE.MathUtils.clamp(
      -latAccel * f.visual.bankPerLateralAccel,
      -f.visual.maxBankRad,
      f.visual.maxBankRad,
    );
    const targetPitch = THREE.MathUtils.clamp(
      -fwdAccel * f.visual.pitchPerForwardAccel,
      -f.visual.maxPitchRad,
      f.visual.maxPitchRad,
    );

    const bodyStep = springStep(
      this.bodyBank,
      this.bodyBankVel,
      targetBank,
      f.visual.bodySpringStiffness,
      1,
      dt,
    );
    this.bodyBank = bodyStep.value;
    this.bodyBankVel = bodyStep.velocity;

    const pitchStep = springStep(
      this.bodyPitch,
      this.bodyPitchVel,
      targetPitch,
      f.visual.bodySpringStiffness,
      1,
      dt,
    );
    this.bodyPitch = pitchStep.value;
    this.bodyPitchVel = pitchStep.velocity;

    const landTarget = this.hoverActive && this.isGrounded()
      ? Math.min(
          f.landing.compressionMax,
          Math.max(0, -this.velocity.y) * 0.02,
        )
      : 0;
    const landStep = springStep(
      this.landingCompression,
      this.landingCompressionVel,
      landTarget,
      f.landing.springStiffness,
      f.landing.springDampingRatio,
      dt,
    );
    this.landingCompression = landStep.value;
    this.landingCompressionVel = landStep.velocity;
  }

  fixedUpdate(dt: number, input: PlayerInput, cameraYaw: number): void {
    if (!this.suitOperational) return;
    this.simTime += dt;
    this.timeSinceDamage += dt;
    if (pl.hpRegenPerSecond > 0 && this.timeSinceDamage >= pl.damageRegenDelay) {
      const heal = pl.hpRegenPerSecond * dt;
      this.health.hp = Math.min(this.health.maxHp, this.health.hp + heal);
    }
    if (this.hitVignetteTimer > 0) {
      this.hitVignetteTimer = Math.max(0, this.hitVignetteTimer - dt);
    }
    this.groundedFlag = false;
    this.prevVelocity.copy(this.velocity);

    if (this.dodgeCooldownLeft > 0) {
      this.dodgeCooldownLeft = Math.max(0, this.dodgeCooldownLeft - dt);
    }
    if (this.dodgeHudTimer > 0) {
      this.dodgeHudTimer = Math.max(0, this.dodgeHudTimer - dt);
    }

    const boosting = input.isBoost();
    if (boosting) {
      this.boostRamp = Math.min(
        1,
        this.boostRamp + dt / f.horizontal.boostRampTime,
      );
    } else {
      this.boostRamp = Math.max(0, this.boostRamp - dt / f.horizontal.boostRampTime);
    }
    if (
      input.wasPressed(keys.boost) ||
      input.wasPressed(keys.boostAlt)
    ) {
      const kickDir = this.getHorizontalWishDir(input, cameraYaw);
      if (kickDir.lengthSq() > phys.movementEpsilonSq) {
        kickDir.normalize();
        this.velocity.addScaledVector(kickDir, f.horizontal.boostImpulseKick);
      } else {
        const fwd = new THREE.Vector3(
          Math.sin(cameraYaw),
          0,
          Math.cos(cameraYaw),
        );
        this.velocity.addScaledVector(fwd, f.horizontal.boostImpulseKick);
      }
    }

    if (
      input.wasPressed(keys.dodge) &&
      this.dodgeCooldownLeft <= 0
    ) {
      this.applyDodgeImpulse(input, cameraYaw);
      this.dodgeCooldownLeft = f.dodge.cooldown;
      this.dodgeHudTimer = pl.dodgeIFrameDuration;
    }

    const cutThrust = input.isDown(keys.descend);
    this.hoverActive = !cutThrust;

    if (input.isDown(keys.ascend)) {
      this.targetAltitude += f.hover.altitudeTargetRate * dt;
    }
    if (cutThrust) {
      this.targetAltitude -= f.hover.altitudeTargetRate * dt;
    }
    this.targetAltitude = THREE.MathUtils.clamp(
      this.targetAltitude,
      f.hover.altitudeMin,
      f.hover.altitudeMax,
    );

    this.fixedStepDt = dt;
    this.frictionAppliedHandles.clear();
    const wishHoriz = this.getHorizontalWishDir(input, cameraYaw);
    const hvelPlanar = this.tangentScratch.set(this.velocity.x, 0, this.velocity.z);
    if (wishHoriz.lengthSq() > phys.movementEpsilonSq) {
      wishHoriz.normalize();
      if (hvelPlanar.lengthSq() < phys.movementEpsilonSq) {
        this.horizontalThrustInput = true;
      } else {
        hvelPlanar.normalize();
        this.horizontalThrustInput = wishHoriz.dot(hvelPlanar) > 0.12;
      }
    } else {
      this.horizontalThrustInput = false;
    }

    const thrust = this.computeForces(input, cameraYaw, boosting);
    this.thrustMagnitude = thrust.length();
    this.movementState = boosting || this.boostRamp > 0.05 ? 'boost' : 'hover';

    const acceleration = thrust.clone().divideScalar(f.mass);
    acceleration.y += gY;
    this.accel.copy(acceleration);

    this.velocity.addScaledVector(acceleration, dt);
    this.updateHeading(dt, cameraYaw, input);

    let maxImpact = 0;
    this.integrateMotion(dt, (impact) => {
      maxImpact = Math.max(maxImpact, impact);
    });
    if (maxImpact > f.collision.impactShakeSpeed) {
      this.impactShake = Math.max(
        this.impactShake,
        maxImpact * config.camera.impactShakeGain,
      );
    }

    this.syncFromBody();
    this.clampToArenaBounds();
  }

  // --- Headless / verification hooks (not used in production gameplay) ---

  setDodgeIFramesForTest(duration = pl.dodgeIFrameDuration): void {
    this.dodgeHudTimer = duration;
  }

  setTestState(
    x: number,
    y: number,
    z: number,
    vx = 0,
    vy = 0,
    vz = 0,
    targetAltitude?: number,
  ): void {
    this.velocity.set(vx, vy, vz);
    this.targetAltitude = targetAltitude ?? y;
    this.body.setTranslation({ x, y, z }, true);
    this.syncFromBody();
    this.prevPhysicsPosition.copy(this.physicsPosition);
    this.renderPosition.copy(this.physicsPosition);
    this.prevPhysicsYaw = this.facingYaw;
    this.renderYaw = this.facingYaw;
    this.group.position.copy(this.renderPosition);
    this.group.rotation.y = this.renderYaw;
  }

  private applyDodgeImpulse(input: PlayerInput, cameraYaw: number): void {
    const wish = this.getWishDir3(input, cameraYaw);
  if (wish.lengthSq() < phys.movementEpsilonSq) {
      wish.set(Math.sin(cameraYaw), 0, Math.cos(cameraYaw));
    } else {
      wish.normalize();
    }
    this.velocity.addScaledVector(wish, f.dodge.impulse);
  }

  private computeForces(
    input: PlayerInput,
    cameraYaw: number,
    boosting: boolean,
  ): THREE.Vector3 {
    const force = new THREE.Vector3();
    const bob =
      f.hover.bobAmplitude *
      Math.sin(this.simTime * f.hover.bobFrequency * Math.PI * 2);

    if (this.hoverActive) {
      const altErr = this.targetAltitude + bob - this.physicsPosition.y;
      const hoverF =
        f.hover.pdKp * altErr - f.hover.pdKd * this.velocity.y;
      force.y += f.mass * -gY + hoverF;
    }

    if (input.isDown(keys.ascend)) {
      force.y += f.vertical.liftThrust;
    }

    const wish = this.getHorizontalWishDir(input, cameraYaw);
    const hasInput = wish.lengthSq() > phys.movementEpsilonSq;
    let boostMult = 1;
    if (boosting || this.boostRamp > 0) {
      boostMult =
        1 +
        (f.horizontal.boostThrustMultiplier - 1) * Math.max(this.boostRamp, boosting ? 1 : 0);
    }
    if (hasInput) {
      wish.normalize();
      force.addScaledVector(wish, f.horizontal.thrust * boostMult);
    } else {
      const hvel = new THREE.Vector3(this.velocity.x, 0, this.velocity.z);
      force.addScaledVector(hvel, -f.stabilizer.horizontalAccel);
    }

    const speed = this.velocity.length();
    if (speed > phys.movementEpsilonSq) {
      force.addScaledVector(this.velocity, -f.drag.linear);
      force.addScaledVector(
        this.velocity,
        -f.drag.quadratic * speed,
      );
    }

    return force;
  }

  private updateHeading(dt: number, cameraYaw: number, input: PlayerInput): void {
    const hasMove =
      input.isDown(keys.forward) ||
      input.isDown(keys.back) ||
      input.isDown(keys.left) ||
      input.isDown(keys.right);
    let targetYaw = this.facingYaw;
    if (hasMove) {
      targetYaw = cameraYaw;
    } else {
      const hSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      if (hSpeed > f.visual.headingMinSpeed) {
        targetYaw = Math.atan2(this.velocity.x, this.velocity.z);
      }
    }
    const t = 1 - Math.exp(-f.visual.headingSmoothing * dt);
    this.facingYaw = lerpAngle(this.facingYaw, targetYaw, t);
  }

  private getHorizontalWishDir(
    input: PlayerInput,
    cameraYaw: number,
  ): THREE.Vector3 {
    const move = this.getMoveInput(input, cameraYaw);
    return this.normalScratch.set(move.x, 0, move.z);
  }

  private getWishDir3(
    input: PlayerInput,
    cameraYaw: number,
  ): THREE.Vector3 {
    const move = this.getMoveInput(input, cameraYaw);
    const vertical =
      (input.isDown(keys.ascend) ? 1 : 0) -
      (input.isDown(keys.descend) ? 1 : 0);
    return new THREE.Vector3(move.x, vertical * f.dodge.verticalMix, move.z);
  }

  private getMoveInput(
    input: PlayerInput,
    cameraYaw: number,
  ): { x: number; z: number } {
    let forward = 0;
    let strafe = 0;
    if (input.isDown(keys.forward)) forward += 1;
    if (input.isDown(keys.back)) forward -= 1;
    if (input.isDown(keys.right)) strafe += 1;
    if (input.isDown(keys.left)) strafe -= 1;

    const sin = Math.sin(cameraYaw);
    const cos = Math.cos(cameraYaw);
    this.moveInputScratch.x = forward * sin + strafe * -cos;
    this.moveInputScratch.z = forward * cos + strafe * sin;
    return this.moveInputScratch;
  }

  getHorizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  private integrateMotion(
    dt: number,
    onImpact: (speed: number) => void,
  ): void {
    const displacement = this.integrateDispScratch
      .copy(this.velocity)
      .multiplyScalar(dt);
    const maxStep = phys.subStepMaxDisplacement;
    const steps = Math.max(1, Math.ceil(displacement.length() / maxStep));
    const subDt = dt / steps;

    for (let i = 0; i < steps; i++) {
      const subDisp =
        i === steps - 1
          ? displacement
          : this.subDispScratch.copy(this.velocity).multiplyScalar(subDt);
      if (i < steps - 1) {
        displacement.sub(subDisp);
      }
      this.moveWithController(subDisp, onImpact);
    }
  }

  private moveWithController(
    displacement: THREE.Vector3,
    onImpact: (speed: number) => void,
  ): void {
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

    this.resolveCollisions(onImpact);
  }

  private resolveCollisions(onImpact: (speed: number) => void): void {
    const count = this.controller.numComputedCollisions();
    const frictionScale = Math.min(1, this.fixedStepDt * 60);
    for (let i = 0; i < count; i++) {
      const hit = this.controller.computedCollision(i, this.collisionScratch);
      if (!hit?.collider) continue;

      const colliderHandle = hit.collider.handle;
      const normal = this.normalScratch.set(
        hit.normal1.x,
        hit.normal1.y,
        hit.normal1.z,
      );
      const onFloor = normal.y > 0.55;
      if (onFloor) {
        this.groundedFlag = true;
      }

      const vn = this.velocity.dot(normal);
      if (vn < 0) {
        const impactSpeed = -vn;
        onImpact(impactSpeed);
        const rest = f.collision.restitution;
        this.velocity.addScaledVector(normal, -(1 + rest) * vn);

        const skipFloorFriction =
          onFloor && this.horizontalThrustInput;
        const alreadyFrictioned =
          this.frictionAppliedHandles.has(colliderHandle);
        if (!skipFloorFriction && !alreadyFrictioned) {
          this.frictionAppliedHandles.add(colliderHandle);
          const normalSpeed = this.velocity.dot(normal);
          const friction = 1 - f.collision.friction * frictionScale;
          const tangent = this.tangentScratch
            .copy(this.velocity)
            .addScaledVector(normal, -normalSpeed)
            .multiplyScalar(friction);
          this.velocity.copy(normal).multiplyScalar(normalSpeed).add(tangent);
        }

        const otherBody = hit.collider.parent();
        if (otherBody && otherBody.isDynamic()) {
          const impulse = f.mass * impactSpeed * f.collision.crateImpulseScale;
          otherBody.applyImpulse(
            {
              x: normal.x * impulse,
              y: normal.y * impulse,
              z: normal.z * impulse,
            },
            true,
          );
        }
      }
    }
  }

  private isGrounded(): boolean {
    return this.groundedFlag;
  }

  private syncFromBody(): void {
    const t = this.body.translation();
    this.physicsPosition.set(t.x, t.y, t.z);
  }

  private clampToArenaBounds(): void {
    const half = config.arena.floorSize * 0.5;
    const margin =
      config.arena.wallThickness +
      pCfg.capsuleRadius +
      config.arena.boundsSafetyMargin;
    const limit = half - margin;
    const t = this.body.translation();
    let x = t.x;
    let z = t.z;
    let vx = this.velocity.x;
    let vz = this.velocity.z;
    if (x < -limit) {
      x = -limit;
      vx = Math.max(0, vx);
    } else if (x > limit) {
      x = limit;
      vx = Math.min(0, vx);
    }
    if (z < -limit) {
      z = -limit;
      vz = Math.max(0, vz);
    } else if (z > limit) {
      z = limit;
      vz = Math.min(0, vz);
    }
    if (x !== t.x || z !== t.z) {
      this.body.setTranslation({ x, y: t.y, z }, true);
      this.velocity.x = vx;
      this.velocity.z = vz;
      this.physicsPosition.set(x, t.y, z);
    }
  }
}

export function lerpAngle(a: number, b: number, t: number): number {
  const delta = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + delta * t;
}

function springStep(
  value: number,
  velocity: number,
  target: number,
  stiffness: number,
  dampingRatio: number,
  dt: number,
): { value: number; velocity: number } {
  const omega = Math.sqrt(stiffness);
  const c = 2 * dampingRatio * omega;
  const accel = -omega * omega * (value - target) - c * velocity;
  velocity += accel * dt;
  value += velocity * dt;
  return { value, velocity };
}