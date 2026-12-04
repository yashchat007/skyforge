import type RAPIER from '@dimforge/rapier3d-compat';

export type ColliderFaction = 'player' | 'drone' | 'neutral';

export class ColliderFactionMap {
  private readonly byHandle = new Map<number, ColliderFaction>();

  register(collider: RAPIER.Collider, faction: ColliderFaction): void {
    this.byHandle.set(collider.handle, faction);
  }

  unregister(collider: RAPIER.Collider): void {
    this.byHandle.delete(collider.handle);
  }

  get(collider: RAPIER.Collider | null | undefined): ColliderFaction {
    if (!collider) return 'neutral';
    return this.byHandle.get(collider.handle) ?? 'neutral';
  }

  clear(): void {
    this.byHandle.clear();
  }
}