import * as THREE from 'three';

export class MuzzleFlash {
  private readonly mesh: THREE.Mesh;
  private timeLeft = 0;

  constructor(scene: THREE.Scene) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xaaddff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(0.1, 5, 5), mat);
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  trigger(position: THREE.Vector3): void {
    this.mesh.position.copy(position);
    this.mesh.visible = true;
    this.timeLeft = 0.05;
    (this.mesh.material as THREE.MeshBasicMaterial).opacity = 0.72;
    this.mesh.scale.setScalar(0.85);
  }

  update(dt: number): void {
    if (this.timeLeft <= 0) return;
    this.timeLeft -= dt;
    const t = 1 - this.timeLeft / 0.05;
    this.mesh.scale.setScalar(0.85 + t * 0.65);
    const mat = this.mesh.material as THREE.MeshBasicMaterial;
    mat.opacity = Math.max(0, 0.72 * (1 - t));
    if (this.timeLeft <= 0) {
      this.mesh.visible = false;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}