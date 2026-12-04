import * as THREE from 'three';
import { config } from '../config';
import type { Physics } from '../physics/Physics';

const a = config.arena;
const half = a.floorSize * 0.5;
const wh = a.wallHeight;

export class Arena {
  readonly group = new THREE.Group();

  constructor(scene: THREE.Scene, physics: Physics) {
    scene.background = new THREE.Color(a.skyColor);
    scene.fog = new THREE.Fog(a.fogColor, a.fogNear, a.fogFar);

    const ambient = new THREE.AmbientLight(a.ambientLightColor, a.ambientIntensity);
    scene.add(ambient);

    const dir = new THREE.DirectionalLight(a.dirLightColor, a.dirLightIntensity);
    dir.position.set(
      a.dirLightPosition.x,
      a.dirLightPosition.y,
      a.dirLightPosition.z,
    );
    scene.add(dir);

    this.addBox(
      physics,
      { x: half, y: a.floorHalfThickness, z: half },
      { x: 0, y: -a.floorHalfThickness, z: 0 },
      a.floorColor,
    );

    this.addBox(
      physics,
      { x: half + a.wallThickness, y: wh * 0.5, z: a.wallThickness * 0.5 },
      { x: 0, y: wh * 0.5, z: -half - a.wallThickness * 0.5 },
      a.wallColor,
    );
    this.addBox(
      physics,
      { x: half + a.wallThickness, y: wh * 0.5, z: a.wallThickness * 0.5 },
      { x: 0, y: wh * 0.5, z: half + a.wallThickness * 0.5 },
      a.wallColor,
    );
    this.addBox(
      physics,
      { x: a.wallThickness * 0.5, y: wh * 0.5, z: half + a.wallThickness },
      { x: -half - a.wallThickness * 0.5, y: wh * 0.5, z: 0 },
      a.wallColor,
    );
    this.addBox(
      physics,
      { x: a.wallThickness * 0.5, y: wh * 0.5, z: half + a.wallThickness },
      { x: half + a.wallThickness * 0.5, y: wh * 0.5, z: 0 },
      a.wallColor,
    );

    for (let i = 0; i < a.pillars.length; i++) {
      const p = a.pillars[i]!;
      const hx = p.w * 0.5;
      const hy = p.h * 0.5;
      const hz = p.d * 0.5;
      const color = a.pillarColors[i % a.pillarColors.length]!;
      this.addBox(
        physics,
        { x: hx, y: hy, z: hz },
        { x: p.x, y: hy, z: p.z },
        color,
      );
    }

    scene.add(this.group);
  }

  private addBox(
    physics: Physics,
    halfExtents: { x: number; y: number; z: number },
    position: { x: number; y: number; z: number },
    color: number,
  ): void {
    physics.addStaticBox(halfExtents, position);
    const geo = new THREE.BoxGeometry(
      halfExtents.x * 2,
      halfExtents.y * 2,
      halfExtents.z * 2,
    );
    const mat = new THREE.MeshLambertMaterial({
      color,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(position.x, position.y, position.z);
    this.group.add(mesh);
  }
}