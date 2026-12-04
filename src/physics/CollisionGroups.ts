/** Rapier packs (membership << 16) | filter — upper 16 bits = membership, lower = filter mask. */
export const CG = {
  WORLD_STATIC: 0x0001,
  PLAYER: 0x0002,
  DRONE: 0x0004,
  PROJECTILE: 0x0008,
  DYNAMIC_PROP: 0x0010,
} as const;

const ALL_GAMEPLAY =
  CG.WORLD_STATIC |
  CG.PLAYER |
  CG.DRONE |
  CG.PROJECTILE |
  CG.DYNAMIC_PROP;

export function collisionGroups(membership: number, filter: number): number {
  return (membership << 16) | filter;
}

/** Static arena geometry — visible to camera spring arm and gameplay. */
export const COLLIDER_WORLD_STATIC = collisionGroups(
  CG.WORLD_STATIC,
  ALL_GAMEPLAY,
);

export const COLLIDER_PLAYER = collisionGroups(
  CG.PLAYER,
  CG.WORLD_STATIC | CG.DRONE | CG.PROJECTILE | CG.DYNAMIC_PROP,
);

export const COLLIDER_DRONE = collisionGroups(
  CG.DRONE,
  CG.WORLD_STATIC | CG.PLAYER | CG.PROJECTILE | CG.DYNAMIC_PROP,
);

export const COLLIDER_DYNAMIC_PROP = collisionGroups(
  CG.DYNAMIC_PROP,
  ALL_GAMEPLAY,
);

export const COLLIDER_PROJECTILE = collisionGroups(
  CG.PROJECTILE,
  CG.WORLD_STATIC | CG.PLAYER | CG.DRONE | CG.DYNAMIC_PROP,
);

/** Camera arm casts only against static world colliders. */
export const CAMERA_ARM_FILTER_MASK = CG.WORLD_STATIC;