import * as THREE from 'three';
import { config } from '../config';
import { getRadialGlowTexture } from './radialGlowTexture';

const fx = config.impactFx;

interface Burst {
  root: THREE.Group;
  sprite: THREE.Sprite;
  core: THREE.Mesh;
  timeLeft: number;
  maxTime: number;
}

/** Bright additive spark at a hit point. Pooled; visible at 20–30m. */
export class ImpactFx {
  private readonly pool: Burst[] = [];
  private readonly free: Burst[] = [];
  private readonly scene: THREE.Scene;
  private readonly geo: THREE.SphereGeometry;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.geo = new THREE.SphereGeometry(0.55, 6, 6);
    const map = getRadialGlowTexture();
    for (let i = 0; i < fx.poolSize; i++) {
      const spriteMat = new THREE.SpriteMaterial({
        map,
        color: fx.color,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      });
      const sprite = new THREE.Sprite(spriteMat);
      sprite.scale.set(fx.scale, fx.scale, 1);
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const core = new THREE.Mesh(this.geo, coreMat);
      const root = new THREE.Group();
      root.add(sprite, core);
      root.visible = false;
      this.scene.add(root);
      const burst: Burst = { root, sprite, core, timeLeft: 0, maxTime: 1 };
      this.pool.push(burst);
      this.free.push(burst);
    }
  }

  spawn(position: THREE.Vector3, scale = fx.scale): void {
    const burst = this.free.pop();
    if (!burst) return;
    burst.timeLeft = fx.duration;
    burst.maxTime = fx.duration;
    burst.root.position.copy(position);
    burst.sprite.scale.set(scale, scale, 1);
    burst.core.scale.setScalar(0.55);
    (burst.sprite.material as THREE.SpriteMaterial).opacity = 1;
    (burst.core.material as THREE.MeshBasicMaterial).opacity = 1;
    burst.root.visible = true;
  }

  update(dt: number): void {
    for (const burst of this.pool) {
      if (burst.timeLeft <= 0) continue;
      burst.timeLeft -= dt;
      const t = 1 - burst.timeLeft / burst.maxTime;
      const s = fx.scale * (1 + t * fx.expand);
      burst.sprite.scale.set(s, s, 1);
      burst.core.scale.setScalar(0.45 + t * 1.4);
      const fade = Math.max(0, 1 - t);
      (burst.sprite.material as THREE.SpriteMaterial).opacity = fade;
      (burst.core.material as THREE.MeshBasicMaterial).opacity = fade;
      if (burst.timeLeft <= 0) {
        burst.root.visible = false;
        this.free.push(burst);
      }
    }
  }

  clearAll(): void {
    this.free.length = 0;
    for (const burst of this.pool) {
      burst.timeLeft = 0;
      burst.root.visible = false;
      this.free.push(burst);
    }
  }

  dispose(): void {
    for (const burst of this.pool) {
      this.scene.remove(burst.root);
      (burst.sprite.material as THREE.Material).dispose();
      (burst.core.material as THREE.Material).dispose();
    }
    this.geo.dispose();
  }
}
