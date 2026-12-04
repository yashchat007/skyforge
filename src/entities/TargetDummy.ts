import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import { Health } from '../combat/Health';
import type { HitRegistry, HitListener } from '../combat/HitRegistry';
import type { ProjectileHit } from '../combat/Projectile';
import type { Physics } from '../physics/Physics';

const d = config.targetDummy;

export class TargetDummy implements HitListener {
  readonly group = new THREE.Group();
  private readonly mesh: THREE.Mesh;
  private readonly baseColor: number;
  private flashTimer = 0;
  private readonly collider: RAPIER.Collider;
  private readonly body: RAPIER.RigidBody;
  readonly chunks: ChunkDebris[] = [];
  private dead = false;

  private readonly physics: Physics;
  private readonly registry: HitRegistry;

  constructor(
    physics: Physics,
    scene: THREE.Scene,
    position: { x: number; y: number; z: number },
    registry: HitRegistry,
  ) {
    this.physics = physics;
    this.registry = registry;
    const geo = new THREE.OctahedronGeometry(d.radius, 0);
    this.baseColor = d.color;
    const mat = new THREE.MeshLambertMaterial({
      color: this.baseColor,
      flatShading: true,
      emissive: 0x111111,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.group.add(this.mesh);
    this.group.position.set(position.x, position.y, position.z);
    scene.add(this.group);

    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(
        position.x,
        position.y,
        position.z,
      ),
    );
    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.ball(d.radius).setRestitution(0.05),
      this.body,
    );
    this.registry.register(this.collider, this);

    this.health = new Health(d.maxHp, () => {
      this.explode();
    });
  }

  readonly health: Health;

  isAlive(): boolean {
    return !this.dead;
  }

  onProjectileHit(_hit: ProjectileHit): void {
    if (this.dead) return;
    this.flashTimer = d.flashDuration;
    (this.mesh.material as THREE.MeshLambertMaterial).emissive.setHex(0xffffff);
    this.health.takeDamage(d.damagePerHit);
  }

  updateVisual(dt: number): void {
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0 && !this.dead) {
        (this.mesh.material as THREE.MeshLambertMaterial).emissive.setHex(
          0x111111,
        );
      }
    }
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i]!;
      if (c.update(dt, this.physics)) {
        this.chunks.splice(i, 1);
      }
    }
  }

  private explode(): void {
    if (this.dead) return;
    this.dead = true;
    this.registry.unregister(this.collider);
    this.physics.world.removeRigidBody(this.body);
    this.mesh.visible = false;
    const t = this.group.position;
    const n = d.chunkCount.min + Math.floor(Math.random() * (d.chunkCount.max - d.chunkCount.min + 1));
    for (let i = 0; i < n; i++) {
      const chunk = new ChunkDebris(
        this.physics,
        this.group.parent as THREE.Scene,
        t,
        i,
        n,
      );
      this.chunks.push(chunk);
    }
  }

  dispose(): void {
    if (!this.dead) {
      this.registry.unregister(this.collider);
      this.physics.world.removeRigidBody(this.body);
    }
    this.group.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    for (const c of this.chunks) {
      c.dispose();
    }
  }
}

export class TargetDummyManager {
  readonly dummies: TargetDummy[] = [];

  constructor(
    scene: THREE.Scene,
    physics: Physics,
    registry: HitRegistry,
  ) {
    for (const spawn of d.spawns) {
      this.dummies.push(new TargetDummy(physics, scene, spawn, registry));
    }
  }

  getAliveCount(): number {
    return this.dummies.filter((dummy) => dummy.isAlive()).length;
  }

  getTotalChunkCount(): number {
    return this.dummies.reduce((sum, dummy) => sum + dummy.chunks.length, 0);
  }

  updateVisual(dt: number): void {
    for (const dummy of this.dummies) {
      dummy.updateVisual(dt);
    }
  }

  dispose(): void {
    for (const dummy of this.dummies) {
      dummy.dispose();
    }
    this.dummies.length = 0;
  }
}

class ChunkDebris {
  readonly mesh: THREE.Mesh;
  readonly body: RAPIER.RigidBody;
  private timeLeft: number;

  constructor(
    physics: Physics,
    scene: THREE.Scene,
    origin: THREE.Vector3,
    index: number,
    total: number,
  ) {
    const size = d.chunkSize * (0.85 + Math.random() * 0.3);
    const geo = new THREE.BoxGeometry(size, size, size);
    const mat = new THREE.MeshLambertMaterial({
      color: d.chunkColor,
      flatShading: true,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    scene.add(this.mesh);

    const angle = (index / total) * Math.PI * 2;
    const offset = new THREE.Vector3(
      Math.cos(angle) * 0.2,
      (Math.random() - 0.35) * 0.5,
      Math.sin(angle) * 0.2,
    );
    const pos = origin.clone().add(offset);
    this.mesh.position.copy(pos);

    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pos.x, pos.y, pos.z)
        .setCanSleep(false),
    );
    physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(size / 2, size / 2, size / 2).setDensity(
        d.chunkDensity,
      ),
      this.body,
    );

    const impulse = d.chunkImpulse * (0.85 + Math.random() * 0.4);
    this.body.applyImpulse(
      {
        x: Math.cos(angle) * impulse + (Math.random() - 0.5) * 2,
        y: impulse * 0.65 + Math.random() * 2,
        z: Math.sin(angle) * impulse + (Math.random() - 0.5) * 2,
      },
      true,
    );
    this.body.applyTorqueImpulse(
      {
        x: (Math.random() - 0.5) * d.chunkTorque,
        y: (Math.random() - 0.5) * d.chunkTorque,
        z: (Math.random() - 0.5) * d.chunkTorque,
      },
      true,
    );
    this.timeLeft = d.chunkLifetime;
  }

  update(dt: number, physics: Physics): boolean {
    this.timeLeft -= dt;
    const t = this.body.translation();
    const r = this.body.rotation();
    this.mesh.position.set(t.x, t.y, t.z);
    this.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    if (this.timeLeft <= 0) {
      this.dispose(physics);
      return true;
    }
    return false;
  }

  dispose(physics?: Physics): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    if (physics) {
      physics.world.removeRigidBody(this.body);
    }
  }
}