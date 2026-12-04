import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import { COLLIDER_WORLD_STATIC } from './CollisionGroups';

const g = config.physics.gravity;

export class Physics {
  readonly world: RAPIER.World;

  constructor() {
    this.world = new RAPIER.World(g);
  }

  step(dt: number): void {
    this.world.timestep = dt;
    this.world.step();
  }

  addStaticBox(
    halfExtents: { x: number; y: number; z: number },
    position: { x: number; y: number; z: number },
    rotation?: { x: number; y: number; z: number; w: number },
  ): RAPIER.RigidBody {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(
      position.x,
      position.y,
      position.z,
    );
    if (rotation) {
      bodyDesc.setRotation(rotation);
    }
    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(
      halfExtents.x,
      halfExtents.y,
      halfExtents.z,
    ).setCollisionGroups(COLLIDER_WORLD_STATIC);
    this.world.createCollider(colliderDesc, body);
    return body;
  }

  addStaticCylinder(
    halfHeight: number,
    radius: number,
    position: { x: number; y: number; z: number },
  ): RAPIER.RigidBody {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(
      position.x,
      position.y,
      position.z,
    );
    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cylinder(halfHeight, radius).setCollisionGroups(
      COLLIDER_WORLD_STATIC,
    );
    this.world.createCollider(colliderDesc, body);
    return body;
  }

  addDynamicBox(
    halfExtents: { x: number; y: number; z: number },
    position: { x: number; y: number; z: number },
    mass: number,
    restitution = config.flight.collision.restitution,
  ): RAPIER.RigidBody {
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setLinearDamping(0.12)
      .setAngularDamping(0.35)
      .setCanSleep(false);
    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(
      halfExtents.x,
      halfExtents.y,
      halfExtents.z,
    )
      .setDensity(mass / (8 * halfExtents.x * halfExtents.y * halfExtents.z))
      .setRestitution(restitution)
      .setFriction(config.flight.collision.friction);
    this.world.createCollider(colliderDesc, body);
    return body;
  }

  getBodyCount(): number {
    return this.world.bodies.len();
  }

  getColliderCount(): number {
    return this.world.colliders.len();
  }

  dispose(): void {
    this.world.free();
  }
}