import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import { Health } from '../combat/Health';
import type { ColliderFactionMap } from '../combat/ColliderFaction';
import type { HitListener } from '../combat/HitRegistry';
import type { ProjectileHit } from '../combat/Projectile';
import { DroneBrain, DroneState } from '../ai/DroneBrain';
import { ChunkDebris, spawnChunkBurst } from '../fx/ChunkDebris';
import { CAMERA_ARM_FILTER_MASK, COLLIDER_DRONE } from '../physics/CollisionGroups';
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

  private readonly overlapBall: RAPIER.Ball;
  private readonly spaceRay: RAPIER.Ray;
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
    this.overlapBall = new RAPIER.Ball(d.capsuleRadius);
    this.spaceRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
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
    this.registry.register(this.collider, this);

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
    this.enforceSpacing(player, peers);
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
    this.registry.register(this.collider, this);
    this.factionMap.register(this.hitCollider, 'drone');
    this.factionMap.register(this.collider, 'drone');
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
    this.registry.unregister(this.collider);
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

  private enforceSpacing(player: Player, peers: readonly Drone[]): void {
    if (this.lockAtSpawnForTestFlag || this.deadVisual || this.despawning) return;
    if (!this.isAlive()) return;
    this.separateFromPeers(peers);
    this.enforcePlayerBubble(player);
  }

  private separateFromPeers(peers: readonly Drone[]): void {
    const minS = d.separationMin;
    for (const peer of peers) {
      if (peer === this || !peer.isAlive()) continue;
      const dx = this.physicsPosition.x - peer.physicsPosition.x;
      const dy = this.physicsPosition.y - peer.physicsPosition.y;
      const dz = this.physicsPosition.z - peer.physicsPosition.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist >= minS || dist < 1e-4) continue;
      const inv = 1 / dist;
      const push = (minS - dist) * 0.5;
      const nx = this.physicsPosition.x + dx * inv * push;
      const ny = this.physicsPosition.y + dy * inv * push;
      const nz = this.physicsPosition.z + dz * inv * push;
      if (!this.overlapsStatic(nx, ny, nz)) {
        this.commitTranslation(nx, ny, nz);
      }
      const closing = -(
        this.velocity.x * dx * inv +
        this.velocity.y * dy * inv +
        this.velocity.z * dz * inv
      );
      if (closing > 0) {
        this.velocity.x += dx * inv * closing;
        this.velocity.y += dy * inv * closing;
        this.velocity.z += dz * inv * closing;
      }
    }
  }

  private enforcePlayerBubble(player: Player): void {
    const minD = d.minPlayerDistance + d.standoffPadding;
    const px = player.physicsPosition.x;
    const py = player.physicsPosition.y;
    const pz = player.physicsPosition.z;
    let dx = this.physicsPosition.x - px;
    let dy = this.physicsPosition.y - py;
    let dz = this.physicsPosition.z - pz;
    let dist = Math.hypot(dx, dy, dz);
    if (dist >= minD) {
      this.limitClosingSpeed(dx, dy, dz, dist, minD);
      return;
    }
    if (dist < 0.05) {
      const ang = this.droneIndex * 2.399963;
      dx = Math.cos(ang);
      dy = 0.12;
      dz = Math.sin(ang);
      dist = Math.hypot(dx, dy, dz);
    }
    const inv = 1 / dist;
    const rx = dx * inv;
    const ry = dy * inv;
    const rz = dz * inv;
    const nx = px + rx * minD;
    const ny = py + ry * minD;
    const nz = pz + rz * minD;
    if (
      !this.segmentHitsStatic(
        this.physicsPosition.x,
        this.physicsPosition.y,
        this.physicsPosition.z,
        nx,
        ny,
        nz,
      ) &&
      !this.overlapsStatic(nx, ny, nz)
    ) {
      this.commitTranslation(nx, ny, nz);
    } else {
      const h = Math.hypot(dx, dz) || 1;
      const hx = px + (dx / h) * minD;
      const hz = pz + (dz / h) * minD;
      const hy = Math.max(this.physicsPosition.y, py);
      if (!this.overlapsStatic(hx, hy, hz)) {
        this.commitTranslation(hx, hy, hz);
      }
    }
    this.limitClosingSpeed(rx, ry, rz, 1, 0);
  }

  private limitClosingSpeed(
    dx: number,
    dy: number,
    dz: number,
    dist: number,
    floorDist: number,
  ): void {
    if (dist < 1e-5) return;
    const inv = 1 / dist;
    const rx = dx * inv;
    const ry = dy * inv;
    const rz = dz * inv;
    const outward =
      this.velocity.x * rx + this.velocity.y * ry + this.velocity.z * rz;
    const closing = -outward;
    const limit = floorDist <= 0 ? 0 : Math.max(0, (dist - floorDist) * 5);
    if (closing > limit) {
      const remove = closing - limit;
      this.velocity.x += rx * remove;
      this.velocity.y += ry * remove;
      this.velocity.z += rz * remove;
    }
  }

  private commitTranslation(x: number, y: number, z: number): void {
    this.body.setTranslation({ x, y, z }, true);
    this.physicsPosition.set(x, y, z);
    this.syncHitbox();
  }

  private segmentHitsStatic(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return false;
    const origin = this.spaceRay.origin;
    const dir = this.spaceRay.dir;
    origin.x = ax;
    origin.y = ay;
    origin.z = az;
    dir.x = dx / len;
    dir.y = dy / len;
    dir.z = dz / len;
    const hit = this.physics.world.castRay(
      this.spaceRay,
      len,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => {
        if (collider.isSensor()) return false;
        const membership = (collider.collisionGroups() >>> 16) & 0xffff;
        return (membership & CAMERA_ARM_FILTER_MASK) !== 0;
      },
    );
    return hit !== null;
  }

  private overlapsStatic(x: number, y: number, z: number): boolean {
    const hit = this.physics.world.intersectionWithShape(
      { x, y: y + d.capsuleHalfHeight + d.capsuleRadius, z },
      { w: 1, x: 0, y: 0, z: 0 },
      this.overlapBall,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => {
        if (collider.isSensor()) return false;
        const membership = (collider.collisionGroups() >>> 16) & 0xffff;
        return (membership & CAMERA_ARM_FILTER_MASK) !== 0;
      },
    );
    return hit !== null;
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
    this.registry.unregister(this.collider);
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