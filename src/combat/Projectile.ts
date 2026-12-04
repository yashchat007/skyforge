import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Physics } from '../physics/Physics';
import type { HitRegistry } from './HitRegistry';
import type { ImpactFx } from '../fx/ImpactFx';
import { ColliderFactionMap } from './ColliderFaction';

export type ProjectileFaction = 'player' | 'enemy';

export interface ProjectileHit {
  collider: RAPIER.Collider;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  direction: THREE.Vector3;
  impulse: number;
  faction: ProjectileFaction;
}

interface PooledProjectile {
  mesh: THREE.Mesh;
  trail: THREE.Line;
  active: boolean;
  faction: ProjectileFaction;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  distance: number;
  excludeCollider: RAPIER.Collider;
  excludeBody: RAPIER.RigidBody;
  radius: number;
  maxLifetime: number;
  maxRange: number;
  maxStep: number;
  sweepRadius: number;
}

export class ProjectilePool {
  private readonly projectiles: PooledProjectile[] = [];
  private readonly freeList: PooledProjectile[] = [];
  private readonly enemyShape: RAPIER.Ball;
  private readonly playerSweepShape: RAPIER.Ball;
  private readonly playerGeometry: THREE.SphereGeometry;
  private readonly enemyGeometry: THREE.SphereGeometry;
  private readonly playerMaterial: THREE.MeshStandardMaterial;
  private readonly enemyMaterial: THREE.MeshStandardMaterial;
  private readonly playerTrailMat: THREE.LineBasicMaterial;
  private readonly enemyTrailMat: THREE.LineBasicMaterial;
  private hitCounter = 0;
  private playerLandedHitCounter = 0;
  private enemyShotsFired = 0;
  private readonly lastHitPoint = new THREE.Vector3();
  private lastHitValid = false;
  private playerHitListener: ((point: THREE.Vector3) => void) | null = null;
  private readonly dispScratch = new THREE.Vector3();
  private readonly normalScratch = new THREE.Vector3();
  private readonly dirScratch = new THREE.Vector3();
  private readonly pointScratch = new THREE.Vector3();
  private readonly trailBack = new THREE.Vector3();

  private readonly scene: THREE.Scene;
  private readonly physics: Physics;
  private readonly registry: HitRegistry;
  private readonly impactFx: ImpactFx;
  private readonly factions: ColliderFactionMap;

  constructor(
    scene: THREE.Scene,
    physics: Physics,
    registry: HitRegistry,
    impactFx: ImpactFx,
    factions: ColliderFactionMap,
  ) {
    this.scene = scene;
    this.physics = physics;
    this.registry = registry;
    this.impactFx = impactFx;
    this.factions = factions;

    const pp = config.repulsor.projectile;
    const ep = config.enemyProjectile;

    this.playerSweepShape = new RAPIER.Ball(pp.sweepRadius);
    this.enemyShape = new RAPIER.Ball(ep.radius);
    this.playerGeometry = new THREE.SphereGeometry(pp.radius * 1.2, 8, 8);
    this.enemyGeometry = new THREE.SphereGeometry(ep.radius * 1.2, 8, 8);
    this.playerMaterial = new THREE.MeshStandardMaterial({
      color: pp.color,
      emissive: pp.emissive,
      emissiveIntensity: pp.emissiveIntensity,
      flatShading: true,
      transparent: true,
      opacity: 0.95,
    });
    this.enemyMaterial = new THREE.MeshStandardMaterial({
      color: ep.color,
      emissive: ep.emissive,
      emissiveIntensity: ep.emissiveIntensity,
      flatShading: true,
      transparent: true,
      opacity: 0.95,
    });
    this.playerTrailMat = new THREE.LineBasicMaterial({
      color: pp.trailColor,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.enemyTrailMat = new THREE.LineBasicMaterial({
      color: ep.trailColor,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (let i = 0; i < pp.poolSize; i++) {
      this.allocSlot('player', pp.radius, pp.maxLifetime, pp.maxRange, pp.maxStep);
    }
    for (let i = 0; i < 24; i++) {
      this.allocSlot('enemy', ep.radius, ep.maxLifetime, ep.maxRange, ep.maxStep);
    }
  }

  private allocSlot(
    faction: ProjectileFaction,
    radius: number,
    maxLifetime: number,
    maxRange: number,
    maxStep: number,
  ): void {
    const isPlayer = faction === 'player';
    const geometry = isPlayer ? this.playerGeometry : this.enemyGeometry;
    const material = isPlayer ? this.playerMaterial : this.enemyMaterial;
    const trailMat = isPlayer ? this.playerTrailMat : this.enemyTrailMat;
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(6), 3),
    );
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    const trail = new THREE.Line(trailGeo, trailMat);
    trail.visible = false;
    this.scene.add(mesh);
    this.scene.add(trail);
    const proj: PooledProjectile = {
      mesh,
      trail,
      active: false,
      faction,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      age: 0,
      distance: 0,
      excludeCollider: null as unknown as RAPIER.Collider,
      excludeBody: null as unknown as RAPIER.RigidBody,
      radius,
      maxLifetime,
      maxRange,
      maxStep,
      sweepRadius:
        faction === 'player' ? config.repulsor.projectile.sweepRadius : radius,
    };
    this.projectiles.push(proj);
    this.freeList.push(proj);
  }

  get totalPooled(): number {
    return this.projectiles.length;
  }

  get activeCount(): number {
    return this.projectiles.length - this.freeList.length;
  }

  getHitCount(): number {
    return this.hitCounter;
  }

  getPlayerLandedHitCount(): number {
    return this.playerLandedHitCounter;
  }

  getEnemyShotsFired(): number {
    return this.enemyShotsFired;
  }

  setPlayerHitListener(listener: ((point: THREE.Vector3) => void) | null): void {
    this.playerHitListener = listener;
  }

  getLastHitPoint(out: THREE.Vector3): boolean {
    if (!this.lastHitValid) return false;
    out.copy(this.lastHitPoint);
    return true;
  }

  clearLastHit(): void {
    this.lastHitValid = false;
  }

  resetHitCount(): void {
    this.hitCounter = 0;
    this.playerLandedHitCounter = 0;
  }

  clearAllActive(): void {
    for (const proj of this.projectiles) {
      if (proj.active) {
        this.release(proj);
      }
    }
    this.hitCounter = 0;
    this.playerLandedHitCounter = 0;
    this.lastHitValid = false;
  }

  spawnPlayer(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    speed: number,
    excludeCollider: RAPIER.Collider,
    excludeBody: RAPIER.RigidBody,
  ): boolean {
    return this.spawn(
      'player',
      origin,
      direction,
      speed,
      excludeCollider,
      excludeBody,
    );
  }

  spawnEnemy(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    speed: number,
    excludeCollider: RAPIER.Collider,
    excludeBody: RAPIER.RigidBody,
  ): boolean {
    return this.spawn(
      'enemy',
      origin,
      direction,
      speed,
      excludeCollider,
      excludeBody,
    );
  }

  private spawn(
    faction: ProjectileFaction,
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    speed: number,
    excludeCollider: RAPIER.Collider,
    excludeBody: RAPIER.RigidBody,
  ): boolean {
    const slot = this.freeList.find((p) => !p.active && p.faction === faction);
    if (!slot) return false;
    this.freeList.splice(this.freeList.indexOf(slot), 1);
    slot.active = true;
    slot.position.copy(origin);
    slot.velocity.copy(direction).normalize().multiplyScalar(speed);
    slot.age = 0;
    slot.distance = 0;
    slot.mesh.visible = true;
    slot.trail.visible = true;
    slot.mesh.position.copy(origin);
    this.updateTrail(slot);
    slot.excludeCollider = excludeCollider;
    slot.excludeBody = excludeBody;
    if (faction === 'enemy') {
      this.enemyShotsFired += 1;
    }
    return true;
  }

  fixedUpdate(dt: number): void {
    for (const proj of this.projectiles) {
      if (!proj.active) continue;
      proj.age += dt;
      if (proj.age > proj.maxLifetime) {
        this.release(proj);
        continue;
      }

      const shape =
        proj.faction === 'player' ? this.playerSweepShape : this.enemyShape;
      const stepLen = proj.velocity.length() * dt;
      const steps = Math.max(1, Math.ceil(stepLen / proj.maxStep));
      const subDt = dt / steps;
      let hit = false;

      for (let i = 0; i < steps && !hit; i++) {
        const disp = this.dispScratch.copy(proj.velocity).multiplyScalar(subDt);
        const cast = this.physics.world.castShape(
          { x: proj.position.x, y: proj.position.y, z: proj.position.z },
          { w: 1, x: 0, y: 0, z: 0 },
          { x: disp.x, y: disp.y, z: disp.z },
          shape,
          0,
          1,
          true,
          undefined,
          undefined,
          proj.excludeCollider,
          proj.excludeBody,
          (collider) => this.canHit(proj.faction, collider),
        );

        if (cast) {
          const toi = cast.time_of_impact;
          const travel = disp.length() * toi;
          proj.position.addScaledVector(disp, toi);
          proj.distance += travel;
          this.normalScratch.set(cast.normal1.x, cast.normal1.y, cast.normal1.z);
          this.dirScratch.copy(proj.velocity).normalize();
          this.pointScratch.copy(proj.position);
          this.resolveHit({
            collider: cast.collider,
            point: this.pointScratch,
            normal: this.normalScratch,
            direction: this.dirScratch,
            impulse: config.repulsor.crateImpulse,
            faction: proj.faction,
          });
          hit = true;
        } else {
          proj.position.add(disp);
          proj.distance += disp.length();
        }
      }

      if (hit || proj.distance > proj.maxRange) {
        this.release(proj);
        continue;
      }

      proj.mesh.position.copy(proj.position);
      this.updateTrail(proj);
    }
  }

  private canHit(
    faction: ProjectileFaction,
    collider: RAPIER.Collider,
  ): boolean {
    const cf = this.factions.get(collider);
    if (faction === 'player' && cf === 'player') return false;
    if (faction === 'enemy' && cf === 'drone') return false;
    return true;
  }

  private resolveHit(hit: ProjectileHit): void {
    this.lastHitPoint.copy(hit.point);
    this.lastHitValid = true;
    this.impactFx.spawn(hit.point);
    this.hitCounter += 1;
    if (hit.faction === 'player' && this.factions.get(hit.collider) === 'drone') {
      this.playerLandedHitCounter += 1;
      this.playerHitListener?.(hit.point);
    }
    const body = hit.collider.parent();
    const applyImpulse = body !== null && body.isDynamic();
    const listener = this.registry.resolve(hit.collider);
    listener?.onProjectileHit(hit);
    if (applyImpulse && body && hit.faction === 'player') {
      const impulse = hit.impulse;
      body.applyImpulseAtPoint(
        {
          x: hit.direction.x * impulse,
          y: hit.direction.y * impulse,
          z: hit.direction.z * impulse,
        },
        { x: hit.point.x, y: hit.point.y, z: hit.point.z },
        true,
      );
    }
  }

  private updateTrail(proj: PooledProjectile): void {
    const len =
      proj.faction === 'player'
        ? config.repulsor.projectile.trailLength
        : config.enemyProjectile.trailLength;
    const back = this.trailBack.copy(proj.velocity).normalize().multiplyScalar(-len);
    const a = proj.position;
    const b = this.pointScratch.copy(proj.position).add(back);
    const pos = proj.trail.geometry.attributes.position as THREE.BufferAttribute;
    pos.setXYZ(0, a.x, a.y, a.z);
    pos.setXYZ(1, b.x, b.y, b.z);
    pos.needsUpdate = true;
  }

  private release(proj: PooledProjectile): void {
    proj.active = false;
    proj.mesh.visible = false;
    proj.trail.visible = false;
    this.freeList.push(proj);
  }

  dispose(): void {
    for (const proj of this.projectiles) {
      this.scene.remove(proj.mesh);
      this.scene.remove(proj.trail);
      proj.trail.geometry.dispose();
    }
    this.playerGeometry.dispose();
    this.enemyGeometry.dispose();
    this.playerMaterial.dispose();
    this.enemyMaterial.dispose();
    this.playerTrailMat.dispose();
    this.enemyTrailMat.dispose();
  }
}