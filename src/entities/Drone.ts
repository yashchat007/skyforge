import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import { Health } from '../combat/Health';
import type { ColliderFactionMap } from '../combat/ColliderFaction';
import type { HitListener } from '../combat/HitRegistry';
import type { ProjectileHit } from '../combat/Projectile';
import { DroneBrain, DroneState } from '../ai/DroneBrain';
import { ChunkDebris, spawnChunkBurst } from '../fx/ChunkDebris';
import { COLLIDER_DRONE } from '../physics/CollisionGroups';
import { getRadialGlowTexture } from '../fx/radialGlowTexture';
import type { Events } from '../core/Events';
import type { Physics } from '../physics/Physics';
import type { Player } from './Player';

const d = config.drone;
const gY = config.physics.gravity.y;
const phys = config.physics;

export class Drone implements HitListener {
  readonly group = new THREE.Group();
  readonly brain: DroneBrain;
  readonly physicsPosition = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly collider: RAPIER.Collider;
  readonly body: RAPIER.RigidBody;
  readonly hitCollider: RAPIER.Collider;
  readonly droneIndex: number;
  private readonly hitBody: RAPIER.RigidBody;

  private readonly mesh: THREE.Mesh;
  private readonly emitter: THREE.Mesh;
  private readonly glowSprite: THREE.Sprite;
  private readonly glowMaterial: THREE.SpriteMaterial;
  private readonly accentStrip: THREE.Mesh;
  private readonly health: Health;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly forceScratch = new THREE.Vector3();
  private readonly displacementScratch = new THREE.Vector3();
  private readonly subDispScratch = new THREE.Vector3();
  private readonly selfColliderHandles = new Set<number>();
  private readonly movementExclusionHandles = new Set<number>();
  private flashTimer = 0;
  private despawning = false;
  private fallTimer = 0;
  private deadVisual = false;
  private bodyBank = 0;
  private bodyBankVel = 0;
  private readonly chunks: ChunkDebris[] = [];
  private readonly spawnPos: THREE.Vector3;
  private thrustEnabled = true;
  private aggroEnabled = true;

  private readonly physics: Physics;
  private readonly factionMap: ColliderFactionMap;
  private readonly registry: import('../combat/HitRegistry').HitRegistry;
  private readonly events: Events | null;
  private killEventEmitted = false;

  constructor(
    physics: Physics,
    scene: THREE.Scene,
    registry: import('../combat/HitRegistry').HitRegistry,
    factionMap: ColliderFactionMap,
    spawn: { x: number; y: number; z: number },
    index: number,
    events: Events | null = null,
  ) {
    this.physics = physics;
    this.registry = registry;
    this.factionMap = factionMap;
    this.events = events;
    this.droneIndex = index;
    this.spawnPos = new THREE.Vector3(spawn.x, spawn.y, spawn.z);

    this.group.scale.setScalar(d.visualScale);

    const hullMat = new THREE.MeshStandardMaterial({
      color: d.bodyColor,
      metalness: 0.5,
      roughness: 0.4,
      flatShading: true,
    });
    const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.22, 0.42), hullMat);
    this.mesh = bodyMesh;
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.06, 0.22), hullMat);
    wingL.position.set(-0.52, 0, 0);
    const wingR = wingL.clone();
    wingR.position.x = 0.52;
    this.emitter = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 10, 10),
      new THREE.MeshStandardMaterial({
        color: 0xff1122,
        emissive: d.accentColor,
        emissiveIntensity: 3.2,
        metalness: 0.15,
        roughness: 0.25,
        flatShading: true,
      }),
    );
    this.emitter.position.set(0, 0.02, 0.36);
    this.accentStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.05, 0.06),
      new THREE.MeshStandardMaterial({
        color: d.accentColor,
        emissive: d.accentColor,
        emissiveIntensity: 2.4,
        metalness: 0.1,
        roughness: 0.3,
        flatShading: true,
      }),
    );
    this.accentStrip.position.set(0, 0.16, 0.34);
    const eyeLight = new THREE.PointLight(d.accentColor, 2.4, 22);
    eyeLight.position.set(0, 0.05, 0.42);
    const glowTex = getRadialGlowTexture();
    this.glowMaterial = new THREE.SpriteMaterial({
      map: glowTex,
      color: d.accentColor,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    });
    this.glowSprite = new THREE.Sprite(this.glowMaterial);
    this.glowSprite.scale.set(1.2, 1.2, 1);
    this.glowSprite.position.set(0, 0.04, 0.15);
    (this.emitter.material as THREE.MeshStandardMaterial).emissiveIntensity = 4;
    this.group.add(
      bodyMesh,
      wingL,
      wingR,
      this.glowSprite,
      this.emitter,
      this.accentStrip,
      eyeLight,
    );
    this.group.position.copy(this.spawnPos);
    scene.add(this.group);

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      spawn.x,
      spawn.y,
      spawn.z,
    );
    this.body = physics.world.createRigidBody(bodyDesc);
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(d.capsuleHalfHeight, d.capsuleRadius)
        .setTranslation(0, d.capsuleHalfHeight + d.capsuleRadius, 0)
        .setCollisionGroups(COLLIDER_DRONE),
      this.body,
    );
    this.factionMap.register(this.collider, 'drone');

    this.hitBody = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(spawn.x, spawn.y, spawn.z),
    );
    this.hitCollider = physics.world.createCollider(
      RAPIER.ColliderDesc.ball(d.hitSphereRadius)
        .setSensor(false)
        .setCollisionGroups(COLLIDER_DRONE),
      this.hitBody,
    );
    this.factionMap.register(this.hitCollider, 'drone');
    this.registry.register(this.hitCollider, this);

    this.selfColliderHandles.add(this.collider.handle);
    this.selfColliderHandles.add(this.hitCollider.handle);

    this.controller = physics.world.createCharacterController(
      phys.characterOffset,
    );
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(d.mass);
    this.controller.enableAutostep(phys.autostepMaxHeight, phys.autostepMinWidth, true);

    this.brain = new DroneBrain(physics, [this.collider, this.hitCollider], index);
    this.health = new Health(d.maxHp, () => this.onHealthDeath());

    this.physicsPosition.copy(this.spawnPos);
  }

  getState(): DroneState {
    return this.brain.state;
  }

  isAlive(): boolean {
    return this.brain.state !== DroneState.DEAD && !this.despawning;
  }

  isCharging(): boolean {
    return this.brain.isChargingOrFiring();
  }

  setAggroEnabled(enabled: boolean): void {
    this.aggroEnabled = enabled;
  }

  isAggroEnabled(): boolean {
    return this.aggroEnabled;
  }

  getGlowMaterialForTest(): THREE.SpriteMaterial {
    return this.glowMaterial;
  }

  /** Exclude other drones' hit spheres from character movement (not from weapon rays). */
  setMovementExclusions(extraHandles: readonly number[]): void {
    this.movementExclusionHandles.clear();
    for (const h of extraHandles) {
      if (!this.selfColliderHandles.has(h)) {
        this.movementExclusionHandles.add(h);
      }
    }
  }

  getHpForTest(): number {
    return this.health.hp;
  }

  shouldSimulate(): boolean {
    return !this.despawning;
  }

  lockAtSpawnForTest(lock: boolean): void {
    this.lockAtSpawnForTestFlag = lock;
  }

  setTestWorldPosition(x: number, y: number, z: number): void {
    this.spawnPos.set(x, y, z);
    this.physicsPosition.set(x, y, z);
    this.body.setTranslation({ x, y, z }, true);
    this.group.position.set(x, y, z);
    this.syncHitbox();
  }

  private lockAtSpawnForTestFlag = false;

  onProjectileHit(hit: ProjectileHit): void {
    if (this.brain.state === DroneState.DEAD) return;
    this.flashTimer = 0.08;
    (this.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0xffffff);
    this.velocity.addScaledVector(
      hit.direction,
      d.hitKnockback / d.mass,
    );
    this.health.takeDamage(d.repulsorDamage);
  }

  fixedUpdate(
    dt: number,
    player: Player,
    hasAttackToken: boolean,
    allowCombatEngage: boolean,
    allowFire: boolean,
    peers: ReadonlyArray<Drone>,
    onFire: (origin: THREE.Vector3, dir: THREE.Vector3) => void,
  ): void {
    if (this.despawning) return;

    if (this.deadVisual) {
      this.fallTimer += dt;
      this.thrustEnabled = false;
      this.integrateFall(dt);
      if (this.fallTimer >= d.fallDeathDelay) {
        this.explodeChunks();
        return;
      }
      this.syncFromBody();
      this.syncHitbox();
      return;
    }

    this.syncFromBody();
    const { steering, fire } = this.brain.fixedUpdate(
      dt,
      this.physicsPosition,
      player,
      hasAttackToken,
      peers,
      this.aggroEnabled,
      allowCombatEngage,
      allowFire,
    );

    if (fire.shouldFire) {
      onFire(fire.aimOrigin, fire.aimDirection);
    }

    if (this.lockAtSpawnForTestFlag) {
      this.velocity.set(0, 0, 0);
      this.body.setTranslation(
        { x: this.spawnPos.x, y: this.spawnPos.y, z: this.spawnPos.z },
        true,
      );
    } else if (this.thrustEnabled) {
      this.applyFlightForces(dt, steering);
      this.integrateMotion(dt);
    }
    this.syncFromBody();
    this.syncHitbox();
  }

  updateVisual(dt: number): void {
    const charge = this.brain.getChargeProgress();
    const em = this.emitter.material as THREE.MeshStandardMaterial;
    const chargeBoost = charge * charge;
    const pulse = charge > 0 ? 0.85 + 0.15 * Math.sin(performance.now() * 0.028) : 0;
    em.emissive.setRGB(1, chargeBoost * 0.08, chargeBoost * 0.06);
    em.emissiveIntensity = (2.4 + chargeBoost * 22) * (charge > 0 ? pulse : 1);
    (this.accentStrip.material as THREE.MeshStandardMaterial).emissiveIntensity =
      (3 + chargeBoost * 16) * (charge > 0 ? pulse : 1);
    this.glowMaterial.color.setHex(d.accentColor);
    this.glowMaterial.opacity = 0.5 + chargeBoost * 0.85;
    const glowScale = 1.2 + chargeBoost * 0.75;
    this.glowSprite.scale.set(glowScale, glowScale, 1);

    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0 && !this.deadVisual) {
        (this.mesh.material as THREE.MeshStandardMaterial).emissive.setHex(0x000000);
      }
    }

    const lat = this.velocity.x;
    const targetBank = THREE.MathUtils.clamp(-lat * 0.04, -0.35, 0.35);
    this.bodyBank += (targetBank - this.bodyBank) * (1 - Math.exp(-12 * dt));
    this.bodyBankVel *= 0.9;

    this.group.position.copy(this.physicsPosition);
    this.group.rotation.y = Math.atan2(this.velocity.x, this.velocity.z + 0.001);
    this.mesh.rotation.z = this.bodyBank;

    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i]!;
      if (c.update(dt, this.physics)) {
        this.chunks.splice(i, 1);
      }
    }
  }

  resetToSpawn(index: number): void {
    this.killEventEmitted = false;
    this.despawning = false;
    this.deadVisual = false;
    this.fallTimer = 0;
    this.thrustEnabled = true;
    this.aggroEnabled = true;
    this.velocity.set(0, 0, 0);
    this.body.setTranslation(
      { x: this.spawnPos.x, y: this.spawnPos.y, z: this.spawnPos.z },
      true,
    );
    this.mesh.visible = true;
    this.health.reset();
    this.brain.resetPatrol(index);
    this.registry.register(this.hitCollider, this);
    this.factionMap.register(this.hitCollider, 'drone');
    this.syncHitbox();
  }

  private onHealthDeath(): void {
    if (!this.killEventEmitted) {
      this.killEventEmitted = true;
      const p = this.physicsPosition;
      this.events?.emit('droneKilled', {
        target: 'drone',
        x: p.x,
        y: p.y + 0.4,
        z: p.z,
      });
    }
    this.brain.setDead();
    this.deadVisual = true;
    this.thrustEnabled = false;
    this.fallTimer = 0;
    this.registry.unregister(this.hitCollider);
    this.velocity.set(
      (Math.random() - 0.5) * 2,
      1.5,
      (Math.random() - 0.5) * 2,
    );
  }

  private explodeChunks(): void {
    if (this.despawning) return;
    this.despawning = true;
    this.mesh.visible = false;
    const chunks = spawnChunkBurst(
      this.physics,
      this.group.parent as THREE.Scene,
      this.physicsPosition,
      d.deathChunk,
    );
    this.chunks.push(...chunks);
    this.physics.world.removeRigidBody(this.body);
    if (this.hitBody) {
      this.physics.world.removeRigidBody(this.hitBody);
    }
    this.factionMap.unregister(this.hitCollider);
    this.factionMap.unregister(this.collider);
    this.group.removeFromParent();
  }

  private applyFlightForces(
    dt: number,
    steering: import('../ai/DroneBrain').DroneSteering,
  ): void {
    const force = this.forceScratch.set(0, 0, 0);
    const altErr = steering.hoverAltitude - this.physicsPosition.y;
    force.y += d.mass * -gY + d.hoverKp * altErr - d.hoverKd * this.velocity.y;
    force.y += steering.lift * 0.15;
    force.add(steering.horizontal);

    const speed = this.velocity.length();
    if (speed > 0.01) {
      force.addScaledVector(this.velocity, -d.dragLinear);
      force.addScaledVector(this.velocity, -d.dragQuadratic * speed);
    }
    if (speed > d.maxSpeed) {
      const overshoot = speed - d.maxSpeed;
      force.addScaledVector(
        this.velocity,
        -(overshoot * d.mass * d.maxSpeedBrake) / Math.max(speed, 0.01),
      );
    }
    const minFly = 3.5;
    if (this.physicsPosition.y < minFly) {
      force.y += (minFly - this.physicsPosition.y) * d.mass * 80;
    }

    const accel = force.divideScalar(d.mass);
    accel.y += gY;
    this.velocity.addScaledVector(accel, dt);
  }

  private integrateMotion(dt: number): void {
    const displacement = this.displacementScratch
      .copy(this.velocity)
      .multiplyScalar(dt);
    const maxStep = phys.subStepMaxDisplacement;
    const steps = Math.max(1, Math.ceil(displacement.length() / maxStep));
    const subDt = dt / steps;
    for (let i = 0; i < steps; i++) {
      const sub =
        i === steps - 1
          ? displacement
          : this.subDispScratch.copy(this.velocity).multiplyScalar(subDt);
      if (i < steps - 1) displacement.sub(sub);
      this.moveWithController(sub);
    }
  }

  private integrateFall(dt: number): void {
    this.velocity.y += gY * dt;
    const disp = this.displacementScratch
      .copy(this.velocity)
      .multiplyScalar(dt);
    this.moveWithController(disp);
    if (this.physicsPosition.y < 0.5) {
      this.explodeChunks();
    }
  }

  private readonly movementFilter = (collider: RAPIER.Collider): boolean => {
    const handle = collider.handle;
    if (this.selfColliderHandles.has(handle)) return false;
    if (this.movementExclusionHandles.has(handle)) return false;
    return true;
  };

  private moveWithController(displacement: THREE.Vector3): void {
    this.controller.computeColliderMovement(
      this.collider,
      { x: displacement.x, y: displacement.y, z: displacement.z },
      undefined,
      undefined,
      this.movementFilter,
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
  }

  private syncFromBody(): void {
    const t = this.body.translation();
    this.physicsPosition.set(t.x, t.y, t.z);
  }

  private syncHitbox(): void {
    if (this.deadVisual || this.despawning) return;
    const t = this.physicsPosition;
    this.hitBody.setTranslation({ x: t.x, y: t.y + 0.4, z: t.z }, true);
  }

  dispose(): void {
    if (!this.despawning) {
      this.registry.unregister(this.hitCollider);
      this.factionMap.unregister(this.hitCollider);
      this.factionMap.unregister(this.collider);
      this.physics.world.removeRigidBody(this.body);
      if (this.hitBody) {
        this.physics.world.removeRigidBody(this.hitBody);
      }
      this.group.removeFromParent();
    }
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.emitter.geometry.dispose();
    (this.emitter.material as THREE.Material).dispose();
    this.accentStrip.geometry.dispose();
    (this.accentStrip.material as THREE.Material).dispose();
    for (const c of this.chunks) {
      c.dispose(this.physics);
    }
  }
}