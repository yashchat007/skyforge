import * as THREE from 'three';

interface Pop {
  mesh: THREE.Mesh;
  timeLeft: number;
}

export class KillPopFx {
  private readonly pops: Pop[] = [];
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  spawn(position: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff4466,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.75, 10, 10), mat);
    mesh.position.copy(position);
    this.scene.add(mesh);
    this.pops.push({ mesh, timeLeft: 0.15 });
  }

  update(dt: number): void {
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const pop = this.pops[i]!;
      pop.timeLeft -= dt;
      const t = 1 - pop.timeLeft / 0.15;
      pop.mesh.scale.setScalar(1 + t * 4.5);
      const mat = pop.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, 1 - t * t);
      if (pop.timeLeft <= 0) {
        this.scene.remove(pop.mesh);
        pop.mesh.geometry.dispose();
        mat.dispose();
        this.pops.splice(i, 1);
      }
    }
  }

  dispose(): void {
    for (const pop of this.pops) {
      this.scene.remove(pop.mesh);
      pop.mesh.geometry.dispose();
      (pop.mesh.material as THREE.Material).dispose();
    }
    this.pops.length = 0;
  }
}