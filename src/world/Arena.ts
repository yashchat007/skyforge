import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Physics } from '../physics/Physics';

const a = config.arena;
const half = a.floorSize * 0.5;
const wh = a.wallHeight;

export interface DynamicCrate {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  halfExtents: { x: number; y: number; z: number };
}

export class Arena {
  readonly group = new THREE.Group();
  readonly crates: DynamicCrate[] = [];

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
    dir.castShadow = config.renderer.shadows;
    dir.shadow.mapSize.set(
      config.renderer.shadowMapSize,
      config.renderer.shadowMapSize,
    );
    dir.shadow.bias = -0.0005;
    scene.add(dir);

    this.addStaticBox(
      physics,
      { x: half, y: a.floorHalfThickness, z: half },
      { x: 0, y: -a.floorHalfThickness, z: 0 },
      a.floorColor,
    );

    const pad = a.launchPad;
    const padGeo = new THREE.BoxGeometry(
      pad.halfWidth * 2,
      0.12,
      pad.halfDepth * 2,
    );
    const padMat = new THREE.MeshStandardMaterial({
      color: pad.fill,
      roughness: 0.85,
      metalness: 0.15,
      flatShading: true,
    });
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.position.set(pad.x, 0.04, pad.z);
    this.group.add(padMesh);
    const edgeGeo = new THREE.BoxGeometry(
      pad.halfWidth * 2 + 0.12,
      0.04,
      pad.halfDepth * 2 + 0.12,
    );
    const edgeMat = new THREE.MeshStandardMaterial({
      color: pad.emissiveEdge,
      emissive: 0x226688,
      emissiveIntensity: 0.35,
      roughness: 0.7,
      metalness: 0.2,
      flatShading: true,
    });
    const edgeMesh = new THREE.Mesh(edgeGeo, edgeMat);
    edgeMesh.position.set(pad.x, 0.055, pad.z);
    this.group.add(edgeMesh);

    this.addStaticBox(
      physics,
      { x: half + a.wallThickness, y: wh * 0.5, z: a.wallThickness * 0.5 },
      { x: 0, y: wh * 0.5, z: -half - a.wallThickness * 0.5 },
      a.wallColor,
    );
    this.addStaticBox(
      physics,
      { x: half + a.wallThickness, y: wh * 0.5, z: a.wallThickness * 0.5 },
      { x: 0, y: wh * 0.5, z: half + a.wallThickness * 0.5 },
      a.wallColor,
    );
    this.addStaticBox(
      physics,
      { x: a.wallThickness * 0.5, y: wh * 0.5, z: half + a.wallThickness },
      { x: -half - a.wallThickness * 0.5, y: wh * 0.5, z: 0 },
      a.wallColor,
    );
    this.addStaticBox(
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
      this.addStaticBox(
        physics,
        { x: hx, y: hy, z: hz },
        { x: p.x, y: hy, z: p.z },
        color,
      );
    }

    for (const crate of a.crates) {
      const halfExtents = { x: crate.hx, y: crate.hy, z: crate.hz };
      const body = physics.addDynamicBox(
        halfExtents,
        { x: crate.x, y: crate.hy, z: crate.z },
        crate.mass,
      );
      const geo = new THREE.BoxGeometry(
        halfExtents.x * 2,
        halfExtents.y * 2,
        halfExtents.z * 2,
      );
      const mat = new THREE.MeshLambertMaterial({
        color: a.crateColor,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(crate.x, crate.hy, crate.z);
      this.group.add(mesh);
      this.crates.push({ body, mesh, halfExtents });
    }

    scene.add(this.group);
  }

  resetCrates(): void {
    for (let i = 0; i < this.crates.length; i++) {
      const cfg = a.crates[i]!;
      const crate = this.crates[i]!;
      crate.body.setTranslation({ x: cfg.x, y: cfg.hy, z: cfg.z }, true);
      crate.body.setRotation({ w: 1, x: 0, y: 0, z: 0 }, true);
      crate.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      crate.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      crate.mesh.position.set(cfg.x, cfg.hy, cfg.z);
      crate.mesh.quaternion.set(0, 0, 0, 1);
    }
  }

  countSceneObjects(): number {
    let n = 0;
    this.group.traverse(() => {
      n += 1;
    });
    return n;
  }

  syncDynamicMeshes(): void {
    for (const crate of this.crates) {
      const t = crate.body.translation();
      const r = crate.body.rotation();
      crate.mesh.position.set(t.x, t.y, t.z);
      crate.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  private addStaticBox(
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