import * as THREE from 'three';

const LIFE = 0.4;
const POOL = 8;
const DEBRIS = 7;

interface Pop {
  root: THREE.Group;
  flash: THREE.Mesh;
  debris: THREE.Mesh[];
  dirs: THREE.Vector3[];
  timeLeft: number;
  active: boolean;
}

/**
 * Placeholder kill flash plus debris, pooled so deaths don't allocate.
 * Sized to read clearly at 20–30m for about 0.4s.
 */
export class KillPopFx {
  private readonly pops: Pop[] = [];
  private readonly free: Pop[] = [];
  private readonly scene: THREE.Scene;
  private readonly flashGeo: THREE.SphereGeometry;
  private readonly debrisGeo: THREE.BoxGeometry;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.flashGeo = new THREE.SphereGeometry(2.2, 10, 10);
    this.debrisGeo = new THREE.BoxGeometry(0.85, 0.85, 0.85);
    for (let i = 0; i < POOL; i++) {
      this.free.push(this.makePop());
    }
  }

  private makePop(): Pop {
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xfff1c2,
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flash = new THREE.Mesh(this.flashGeo, flashMat);
    const root = new THREE.Group();
    root.add(flash);
    const debris: THREE.Mesh[] = [];
    const dirs: THREE.Vector3[] = [];
    for (let i = 0; i < DEBRIS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xffb03a : 0xfff6d0,
      });
      const mesh = new THREE.Mesh(this.debrisGeo, mat);
      root.add(mesh);
      debris.push(mesh);
      const ang = (i / DEBRIS) * Math.PI * 2;
      dirs.push(
        new THREE.Vector3(Math.cos(ang), 0.45 + (i % 3) * 0.2, Math.sin(ang)),
      );
    }
    root.visible = false;
    this.scene.add(root);
    const pop: Pop = { root, flash, debris, dirs, timeLeft: 0, active: false };
    this.pops.push(pop);
    return pop;
  }

  spawn(position: THREE.Vector3): void {
    const pop = this.free.pop() ?? this.pops[0];
    if (!pop) return;
    pop.active = true;
    pop.timeLeft = LIFE;
    pop.root.position.copy(position);
    pop.root.visible = true;
    pop.flash.scale.setScalar(1);
    (pop.flash.material as THREE.MeshBasicMaterial).opacity = 1;
    for (let i = 0; i < pop.debris.length; i++) {
      pop.debris[i]!.position.set(0, 0, 0);
      pop.debris[i]!.visible = true;
    }
  }

  update(dt: number): void {
    for (const pop of this.pops) {
      if (!pop.active) continue;
      pop.timeLeft -= dt;
      const t = 1 - Math.max(0, pop.timeLeft) / LIFE;
      pop.flash.scale.setScalar(1 + t * 8.5);
      (pop.flash.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t);
      const travel = t * 7.5;
      for (let i = 0; i < pop.debris.length; i++) {
        const dir = pop.dirs[i]!;
        pop.debris[i]!.position.set(dir.x * travel, dir.y * travel, dir.z * travel);
        pop.debris[i]!.rotation.y = t * 4 + i;
      }
      if (pop.timeLeft <= 0) {
        pop.active = false;
        pop.root.visible = false;
        this.free.push(pop);
      }
    }
  }

  dispose(): void {
    for (const pop of this.pops) {
      this.scene.remove(pop.root);
      (pop.flash.material as THREE.Material).dispose();
      for (const mesh of pop.debris) {
        (mesh.material as THREE.Material).dispose();
      }
    }
    this.flashGeo.dispose();
    this.debrisGeo.dispose();
    this.pops.length = 0;
    this.free.length = 0;
  }
}
