import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../physics/Physics';

export interface ChunkDebrisConfig {
  chunkCount: { min: number; max: number };
  chunkSize: number;
  chunkColor: number;
  chunkDensity: number;
  chunkImpulse: number;
  chunkTorque: number;
  chunkLifetime: number;
}

export function spawnChunkBurst(
  physics: Physics,
  scene: THREE.Scene,
  origin: THREE.Vector3,
  cfg: ChunkDebrisConfig,
): ChunkDebris[] {
  const n =
    cfg.chunkCount.min +
    Math.floor(
      Math.random() * (cfg.chunkCount.max - cfg.chunkCount.min + 1),
    );
  const chunks: ChunkDebris[] = [];
  for (let i = 0; i < n; i++) {
    chunks.push(new ChunkDebris(physics, scene, origin, i, n, cfg));
  }
  return chunks;
}

export class ChunkDebris {
  readonly mesh: THREE.Mesh;
  readonly body: RAPIER.RigidBody;
  private timeLeft: number;
  constructor(
    physics: Physics,
    scene: THREE.Scene,
    origin: THREE.Vector3,
    index: number,
    total: number,
    cfg: ChunkDebrisConfig,
  ) {
    const size = cfg.chunkSize * (0.85 + Math.random() * 0.3);
    const geo = new THREE.BoxGeometry(size, size, size);
    const mat = new THREE.MeshLambertMaterial({
      color: cfg.chunkColor,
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
        cfg.chunkDensity,
      ),
      this.body,
    );

    const impulse = cfg.chunkImpulse * (0.85 + Math.random() * 0.4);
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
        x: (Math.random() - 0.5) * cfg.chunkTorque,
        y: (Math.random() - 0.5) * cfg.chunkTorque,
        z: (Math.random() - 0.5) * cfg.chunkTorque,
      },
      true,
    );
    this.timeLeft = cfg.chunkLifetime;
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