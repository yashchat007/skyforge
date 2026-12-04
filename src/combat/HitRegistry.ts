import type RAPIER from '@dimforge/rapier3d-compat';
import type { ProjectileHit } from './Projectile';

export interface HitListener {
  onProjectileHit(hit: ProjectileHit): void;
}

export class HitRegistry {
  private readonly byCollider = new Map<number, HitListener>();

  register(collider: RAPIER.Collider, listener: HitListener): void {
    this.byCollider.set(collider.handle, listener);
  }

  unregister(collider: RAPIER.Collider): void {
    this.byCollider.delete(collider.handle);
  }

  resolve(collider: RAPIER.Collider | null): HitListener | undefined {
    if (!collider) return undefined;
    return this.byCollider.get(collider.handle);
  }
}