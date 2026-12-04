import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';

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
    );
    this.world.createCollider(colliderDesc, body);
    return body;
  }

  dispose(): void {
    this.world.free();
  }
}