import * as THREE from 'three';
import { config } from '../config';

const fx = config.impactFx;

interface Burst {
  mesh: THREE.Mesh;
  timeLeft: number;
  maxTime: number;
}

export class ImpactFx {
  private readonly pool: Burst[] = [];
  private readonly free: Burst[] = [];
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    for (let i = 0; i < fx.poolSize; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: fx.color,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(1, 6, 6),
        mat,
      );
      mesh.visible = false;
      this.scene.add(mesh);
      const burst = { mesh, timeLeft: 0, maxTime: 1 };
      this.pool.push(burst);
      this.free.push(burst);
    }
  }

  spawn(position: THREE.Vector3, scale = fx.scale): void {
    const burst = this.free.pop();
    if (!burst) return;
    burst.timeLeft = fx.duration;
    burst.maxTime = fx.duration;
    burst.mesh.position.copy(position);
    burst.mesh.scale.setScalar(scale);
    (burst.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
    burst.mesh.visible = true;
  }

  update(dt: number): void {
    for (const burst of this.pool) {
      if (burst.timeLeft <= 0) continue;
      burst.timeLeft -= dt;
      const t = 1 - burst.timeLeft / burst.maxTime;
      burst.mesh.scale.setScalar(fx.scale * (1 + t * fx.expand));
      const mat = burst.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 1 - t);
      if (burst.timeLeft <= 0) {
        burst.mesh.visible = false;
        this.free.push(burst);
      }
    }
  }

  clearAll(): void {
    this.free.length = 0;
    for (const burst of this.pool) {
      burst.timeLeft = 0;
      burst.mesh.visible = false;
      this.free.push(burst);
    }
  }

  dispose(): void {
    for (const burst of this.pool) {
      this.scene.remove(burst.mesh);
      burst.mesh.geometry.dispose();
      (burst.mesh.material as THREE.Material).dispose();
    }
  }
}