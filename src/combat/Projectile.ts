import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Physics } from '../physics/Physics';
import type { HitRegistry } from './HitRegistry';
import type { ImpactFx } from '../fx/ImpactFx';

const p = config.repulsor.projectile;

export interface ProjectileHit {
  collider: RAPIER.Collider;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  direction: THREE.Vector3;
  impulse: number;
}

interface PooledProjectile {
  mesh: THREE.Mesh;
  trail: THREE.Line;
  active: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  distance: number;
  excludeCollider: RAPIER.Collider;
  excludeBody: RAPIER.RigidBody;
}

export class ProjectilePool {
  private readonly projectiles: PooledProjectile[] = [];
  private readonly freeList: PooledProjectile[] = [];
  private readonly shape: RAPIER.Ball;
  private readonly geometry: THREE.SphereGeometry;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly trailPositions: Float32Array;
  private readonly trailGeo: THREE.BufferGeometry;
  private readonly trailMat: THREE.LineBasicMaterial;
  private hitCounter = 0;
  private readonly lastHitPoint = new THREE.Vector3();
  private lastHitValid = false;

  private readonly scene: THREE.Scene;
  private readonly physics: Physics;
  private readonly registry: HitRegistry;
  private readonly impactFx: ImpactFx;

  constructor(
    scene: THREE.Scene,
    physics: Physics,
    registry: HitRegistry,
    impactFx: ImpactFx,
  ) {
    this.scene = scene;
    this.physics = physics;
    this.registry = registry;
    this.impactFx = impactFx;
    this.shape = new RAPIER.Ball(p.radius);
    this.geometry = new THREE.SphereGeometry(p.radius * 1.2, 8, 8);
    this.material = new THREE.MeshStandardMaterial({
      color: p.color,
      emissive: p.emissive,
      emissiveIntensity: p.emissiveIntensity,
      flatShading: true,
      transparent: true,
      opacity: 0.95,
    });
    this.trailPositions = new Float32Array(6);
    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.trailPositions, 3),
    );
    this.trailMat = new THREE.LineBasicMaterial({
      color: p.trailColor,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (let i = 0; i < p.poolSize; i++) {
      const mesh = new THREE.Mesh(this.geometry, this.material);
      mesh.visible = false;
      const trail = new THREE.Line(this.trailGeo.clone(), this.trailMat);
      trail.visible = false;
      this.scene.add(mesh);
      this.scene.add(trail);
      const proj: PooledProjectile = {
        mesh,
        trail,
        active: false,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        age: 0,
        distance: 0,
        excludeCollider: null as unknown as RAPIER.Collider,
        excludeBody: null as unknown as RAPIER.RigidBody,
      };
      this.projectiles.push(proj);
      this.freeList.push(proj);
    }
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
  }

  spawn(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    speed: number,
    excludeCollider: RAPIER.Collider,
    excludeBody: RAPIER.RigidBody,
  ): boolean {
    const slot = this.freeList.pop();
    if (!slot) return false;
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
    return true;
  }

  fixedUpdate(dt: number): void {
    for (const proj of this.projectiles) {
      if (!proj.active) continue;
      proj.age += dt;
      if (proj.age > p.maxLifetime) {
        this.release(proj);
        continue;
      }

      const stepLen = proj.velocity.length() * dt;
      const steps = Math.max(1, Math.ceil(stepLen / p.maxStep));
      const subDt = dt / steps;
      let hit = false;

      for (let i = 0; i < steps && !hit; i++) {
        const disp = proj.velocity.clone().multiplyScalar(subDt);
        const cast = this.physics.world.castShape(
          { x: proj.position.x, y: proj.position.y, z: proj.position.z },
          { w: 1, x: 0, y: 0, z: 0 },
          { x: disp.x, y: disp.y, z: disp.z },
          this.shape,
          0,
          1,
          true,
          undefined,
          undefined,
          proj.excludeCollider,
          proj.excludeBody,
        );

        if (cast) {
          const toi = cast.time_of_impact;
          proj.position.add(disp.clone().multiplyScalar(toi));
          proj.distance += disp.length() * toi;
          const collider = cast.collider;
          const normal = new THREE.Vector3(
            cast.normal1.x,
            cast.normal1.y,
            cast.normal1.z,
          );
          const dir = proj.velocity.clone().normalize();
          const point = proj.position.clone();
          this.resolveHit({
            collider,
            point,
            normal,
            direction: dir,
            impulse: config.repulsor.crateImpulse,
          });
          hit = true;
        } else {
          proj.position.add(disp);
          proj.distance += disp.length();
        }
      }

      if (hit || proj.distance > p.maxRange) {
        this.release(proj);
        continue;
      }

      proj.mesh.position.copy(proj.position);
      this.updateTrail(proj);
    }
  }

  private resolveHit(hit: ProjectileHit): void {
    this.lastHitPoint.copy(hit.point);
    this.lastHitValid = true;
    this.impactFx.spawn(hit.point);
    this.hitCounter += 1;
    const body = hit.collider.parent();
    const applyImpulse = body !== null && body.isDynamic();
    const listener = this.registry.resolve(hit.collider);
    listener?.onProjectileHit(hit);
    if (applyImpulse && body) {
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
    const back = proj.velocity.clone().normalize().multiplyScalar(-p.trailLength);
    const a = proj.position;
    const b = proj.position.clone().add(back);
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
    this.geometry.dispose();
    this.material.dispose();
    this.trailMat.dispose();
    this.trailGeo.dispose();
  }
}