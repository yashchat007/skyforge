import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import type { Physics } from '../physics/Physics';
import { createCloudSeaTexture } from './cloudTexture';

const a = config.arena;
const c = a.carrier;

export interface CarrierColliderAabb {
  id: string;
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

export interface DynamicCrate {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  halfExtents: { x: number; y: number; z: number };
}

function pushAabb(
  list: CarrierColliderAabb[],
  id: string,
  center: { x: number; y: number; z: number },
  half: { x: number; y: number; z: number },
): void {
  list.push({
    id,
    min: { x: center.x - half.x, y: center.y - half.y, z: center.z - half.z },
    max: { x: center.x + half.x, y: center.y + half.y, z: center.z + half.z },
  });
}

export class Arena {
  readonly group = new THREE.Group();
  readonly crates: DynamicCrate[] = [];
  readonly carrierColliders: CarrierColliderAabb[] = [];
  private readonly rotorDiscs: THREE.Mesh[] = [];
  private cloudMesh: THREE.Mesh | null = null;
  private cloudTex: THREE.CanvasTexture | null = null;
  private cloudScroll = 0;

  constructor(scene: THREE.Scene, physics: Physics) {
    scene.background = new THREE.Color(a.skyColor);
    scene.fog = new THREE.Fog(a.fogColor, a.fogNear, a.fogFar);

    const ambient = new THREE.AmbientLight(a.ambientLightColor, a.ambientIntensity);
    scene.add(ambient);

    const hemi = new THREE.HemisphereLight(a.hemiSky, a.hemiGround, a.hemiIntensity);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(a.dirLightColor, a.dirLightIntensity);
    dir.position.set(a.dirLightPosition.x, a.dirLightPosition.y, a.dirLightPosition.z);
    dir.castShadow = config.renderer.shadows;
    if (dir.castShadow) {
      dir.shadow.mapSize.set(config.renderer.shadowMapSize, config.renderer.shadowMapSize);
      dir.shadow.camera.left = -120;
      dir.shadow.camera.right = 120;
      dir.shadow.camera.top = 120;
      dir.shadow.camera.bottom = -120;
      dir.shadow.camera.near = 20;
      dir.shadow.camera.far = 280;
      dir.shadow.bias = -0.0004;
    }
    scene.add(dir);

    this.buildCloudSea(scene);
    this.buildCarrierAegis(physics);

    scene.add(this.group);
  }

  private buildCloudSea(scene: THREE.Scene): void {
    this.cloudTex = createCloudSeaTexture();
    const mat = new THREE.MeshBasicMaterial({
      color: a.cloudColor,
      ...(this.cloudTex ? { map: this.cloudTex } : {}),
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const geo = new THREE.PlaneGeometry(a.cloudPlaneSize, a.cloudPlaneSize, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.cloudMesh = new THREE.Mesh(geo, mat);
    this.cloudMesh.position.y = c.cloudY;
    scene.add(this.cloudMesh);
  }

  private buildCarrierAegis(physics: Physics): void {
    const deckY = c.deckY;
    const hl = c.halfLength;
    const hw = c.halfWidth;
    const hull = c.hullLowerY;
    const colliders = this.carrierColliders;

    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x3d4f5f,
      roughness: 0.72,
      metalness: 0.28,
      flatShading: true,
    });
    const hullDark = hullMat.clone();
    hullDark.color.setHex(0x2c3a48);
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x5a6672,
      roughness: 0.82,
      metalness: 0.22,
      flatShading: true,
    });
    const markMat = new THREE.MeshStandardMaterial({
      color: 0xe8ecef,
      roughness: 0.9,
      metalness: 0.05,
    });
    const islandMat = new THREE.MeshStandardMaterial({
      color: 0x4a5868,
      roughness: 0.65,
      metalness: 0.32,
      flatShading: true,
    });
    const islandTop = islandMat.clone();
    islandTop.color.setHex(0x6a7a8a);
    const rotorHousingMat = new THREE.MeshStandardMaterial({
      color: 0x455563,
      roughness: 0.7,
      metalness: 0.35,
      flatShading: true,
    });
    const rotorDiscMat = new THREE.MeshStandardMaterial({
      color: 0x8899aa,
      roughness: 0.55,
      metalness: 0.4,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const propMat = new THREE.MeshStandardMaterial({
      color: 0x6a5c4a,
      roughness: 0.88,
      metalness: 0.1,
      flatShading: true,
    });
    const craftMat = new THREE.MeshStandardMaterial({
      color: 0x3a5f6b,
      roughness: 0.6,
      metalness: 0.25,
      flatShading: true,
    });

    const receiveShadow = config.renderer.shadows;

    // Flight deck slab
    const deckHalf = { x: hw, y: 0.22, z: hl };
    this.addStaticColliderBox(
      physics,
      deckHalf,
      { x: 0, y: deckY - 0.22, z: 0 },
      deckMat,
      'deck',
      receiveShadow,
    );
    pushAabb(colliders, 'deck', { x: 0, y: deckY - 0.22, z: 0 }, deckHalf);

    // Tapered hull underside (stepped armored plates)
    const bellySteps = [
      { hx: hw - 4, hz: hl - 8, hy: 5, y: hull + 5, vis: true },
      { hx: hw - 10, hz: hl - 18, hy: 7, y: hull - 2, vis: true },
      { hx: hw - 16, hz: hl - 28, hy: 9, y: hull - 11, vis: false },
      { hx: hw - 20, hz: hl - 38, hy: 11, y: hull - 22, vis: false },
    ];
    for (let i = 0; i < bellySteps.length; i++) {
      const s = bellySteps[i]!;
      const half = { x: s.hx, y: s.hy, z: s.hz };
      if (s.vis) {
        this.addStaticColliderBox(
          physics,
          half,
          { x: 0, y: s.y, z: 0 },
          i % 2 === 0 ? hullMat : hullDark,
          `hull-belly-${i}`,
          false,
        );
      } else {
        physics.addStaticBox(half, { x: 0, y: s.y, z: 0 });
      }
      pushAabb(colliders, `hull-belly-${i}`, { x: 0, y: s.y, z: 0 }, half);
    }

    // Angled bow cap
    const bowHalf = { x: hw - 6, y: 8, z: 14 };
    this.addStaticColliderBox(
      physics,
      bowHalf,
      { x: 0, y: deckY - 4, z: -hl + 10 },
      hullDark,
      'bow',
      false,
    );
    pushAabb(colliders, 'bow', { x: 0, y: deckY - 4, z: -hl + 10 }, bowHalf);

    // Stern block
    const sternHalf = { x: hw - 4, y: 6, z: 12 };
    this.addStaticColliderBox(
      physics,
      sternHalf,
      { x: 0, y: deckY - 3, z: hl - 8 },
      hullMat,
      'stern',
      false,
    );
    pushAabb(colliders, 'stern', { x: 0, y: deckY - 3, z: hl - 8 }, sternHalf);

    // Deck edge lips / rails
    for (const side of [-1, 1] as const) {
      const railHalf = { x: 0.35, y: 0.45, z: hl - 6 };
      const rx = side * (hw - 0.2);
      this.addStaticColliderBox(
        physics,
        railHalf,
        { x: rx, y: deckY + 0.35, z: 0 },
        deckMat,
        `rail-${side}`,
        false,
      );
      pushAabb(colliders, `rail-${side}`, { x: rx, y: deckY + 0.35, z: 0 }, railHalf);
    }

    // Runway centerline + lane dashes (visual)
    const lineGeo = new THREE.BoxGeometry(0.35, 0.03, hl * 1.6);
    const line = new THREE.Mesh(lineGeo, markMat);
    line.position.set(0, deckY + 0.02, 0);
    this.group.add(line);
    for (let z = -hl + 30; z < hl; z += 48) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.025, 8), markMat);
      dash.position.set(-12, deckY + 0.02, z);
      this.group.add(dash);
      const dash2 = dash.clone();
      dash2.position.x = 12;
      this.group.add(dash2);
    }

    // Launch pad (stern)
    const pad = a.launchPad;
    const padY = deckY + 0.04;
    const padGeo = new THREE.BoxGeometry(pad.halfWidth * 2, 0.1, pad.halfDepth * 2);
    const padMat = new THREE.MeshStandardMaterial({
      color: pad.fill,
      roughness: 0.85,
      metalness: 0.15,
      flatShading: true,
    });
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.position.set(pad.x, padY, pad.z);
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
    edgeMesh.position.set(pad.x, padY + 0.03, pad.z);
    this.group.add(edgeMesh);
    const padHalf = { x: pad.halfWidth, y: 0.08, z: pad.halfDepth };
    this.addStaticColliderBox(
      physics,
      padHalf,
      { x: pad.x, y: padY, z: pad.z },
      padMat,
      'launch-pad',
      false,
    );
    pushAabb(colliders, 'launch-pad', { x: pad.x, y: padY, z: pad.z }, padHalf);

    // Island superstructure (starboard)
    const ix = c.island.x;
    const iz = c.island.z;
    const tiers = [
      { hw: 7, hd: 11, h: 10, y: deckY + 5 },
      { hw: 5.5, hd: 8, h: 9, y: deckY + 14.5 },
      { hw: 3.5, hd: 5, h: 8, y: deckY + 23 },
    ];
    for (let t = 0; t < tiers.length; t++) {
      const tier = tiers[t]!;
      const half = { x: tier.hw, y: tier.h / 2, z: tier.hd };
      const matTier = t === tiers.length - 1 ? islandTop : islandMat;
      this.addStaticColliderBox(
        physics,
        half,
        { x: ix, y: tier.y, z: iz },
        matTier,
        `island-tier-${t}`,
        receiveShadow,
      );
      pushAabb(colliders, `island-tier-${t}`, { x: ix, y: tier.y, z: iz }, half);
    }
    const mast = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.18, 6, 5),
      islandTop,
    );
    mast.position.set(ix, deckY + 32, iz - 1);
    this.group.add(mast);

    // Lift-rotor corner housings
    const rotorCorners = [
      { x: -hw + 6, z: -hl + 22 },
      { x: hw - 6, z: -hl + 22 },
      { x: -hw + 6, z: hl - 22 },
      { x: hw - 6, z: hl - 22 },
    ];
    for (let i = 0; i < rotorCorners.length; i++) {
      const rc = rotorCorners[i]!;
      const cylHalfH = 3.2;
      const cylR = 5.5;
      const cy = deckY - 1.2 + cylHalfH;
      physics.addStaticCylinder(cylHalfH, cylR, { x: rc.x, y: cy, z: rc.z });
      const housing = new THREE.Mesh(
        new THREE.CylinderGeometry(cylR, cylR * 1.05, cylHalfH * 2, 10, 1, true),
        rotorHousingMat,
      );
      housing.position.set(rc.x, cy, rc.z);
      this.group.add(housing);
      pushAabb(
        colliders,
        `rotor-${i}`,
        { x: rc.x, y: cy, z: rc.z },
        { x: cylR, y: cylHalfH, z: cylR },
      );
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(cylR * 0.88, 20),
        rotorDiscMat,
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(rc.x, deckY + 0.18, rc.z);
      this.group.add(disc);
      this.rotorDiscs.push(disc);
    }

    // Deck props — static cover
    const staticProps = a.deckProps;
    for (let i = 0; i < staticProps.length; i++) {
      const p = staticProps[i]!;
      const half = { x: p.hx, y: p.hy, z: p.hz };
      this.addStaticColliderBox(
        physics,
        half,
        { x: p.x, y: deckY + p.hy, z: p.z },
        propMat,
        `prop-${i}`,
        false,
      );
      pushAabb(
        colliders,
        `prop-${i}`,
        { x: p.x, y: deckY + p.hy, z: p.z },
        half,
      );
    }

    // Parked placeholder craft (visual + collider)
    for (const craft of c.parkedCraft) {
      const half = { x: craft.hx, y: craft.hy, z: craft.hz };
      this.addStaticColliderBox(
        physics,
        half,
        { x: craft.x, y: deckY + craft.hy, z: craft.z },
        craftMat,
        `craft-${craft.x}`,
        false,
      );
      pushAabb(
        colliders,
        `craft-${craft.x}`,
        { x: craft.x, y: deckY + craft.hy, z: craft.z },
        half,
      );
    }

    // Dynamic crates on deck (gameplay + verification)
    for (const crate of a.crates) {
      const hy = crate.hy;
      const worldY = deckY + hy + 0.05;
      const halfExtents = { x: crate.hx, y: hy, z: crate.hz };
      const body = physics.addDynamicBox(
        halfExtents,
        { x: crate.x, y: worldY, z: crate.z },
        crate.mass,
      );
      const geo = new THREE.BoxGeometry(halfExtents.x * 2, halfExtents.y * 2, halfExtents.z * 2);
      const mat = new THREE.MeshStandardMaterial({
        color: a.crateColor,
        roughness: 0.85,
        metalness: 0.1,
        flatShading: true,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(crate.x, worldY, crate.z);
      this.group.add(mesh);
      this.crates.push({ body, mesh, halfExtents });
    }
  }

  updateVisuals(dt: number): void {
    this.cloudScroll += dt * 0.012;
    if (this.cloudTex) {
      this.cloudTex.offset.set(this.cloudScroll, this.cloudScroll * 0.7);
    }
    const spin = dt * 1.8;
    for (const disc of this.rotorDiscs) {
      disc.rotation.z += spin;
    }
  }

  resetCrates(): void {
    const deckY = c.deckY;
    for (let i = 0; i < this.crates.length; i++) {
      const cfg = a.crates[i]!;
      const crate = this.crates[i]!;
      const worldY = deckY + cfg.hy + 0.05;
      crate.body.setTranslation({ x: cfg.x, y: worldY, z: cfg.z }, true);
      crate.body.setRotation({ w: 1, x: 0, y: 0, z: 0 }, true);
      crate.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      crate.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      crate.mesh.position.set(cfg.x, worldY, cfg.z);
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

  pointInsideCarrierCollider(x: number, y: number, z: number): boolean {
    for (const box of this.carrierColliders) {
      if (
        x > box.min.x &&
        x < box.max.x &&
        y > box.min.y &&
        y < box.max.y &&
        z > box.min.z &&
        z < box.max.z
      ) {
        return true;
      }
    }
    return false;
  }

  private addStaticColliderBox(
    physics: Physics,
    halfExtents: { x: number; y: number; z: number },
    position: { x: number; y: number; z: number },
    material: THREE.MeshStandardMaterial,
    _id: string,
    castReceiveShadow: boolean,
  ): void {
    physics.addStaticBox(halfExtents, position);
    const geo = new THREE.BoxGeometry(
      halfExtents.x * 2,
      halfExtents.y * 2,
      halfExtents.z * 2,
    );
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(position.x, position.y, position.z);
    mesh.castShadow = castReceiveShadow;
    mesh.receiveShadow = castReceiveShadow;
    this.group.add(mesh);
  }
}

/** Headless / verify: axis-aligned blocking zones (island, hull props). */
export function carrierBlockingContains(
  pos: { x: number; y: number; z: number },
): boolean {
  for (const z of config.arena.blockingZones) {
    if (
      pos.x > z.x - z.hx &&
      pos.x < z.x + z.hx &&
      pos.z > z.z - z.hz &&
      pos.z < z.z + z.hz &&
      pos.y > z.y0 &&
      pos.y < z.y1
    ) {
      return true;
    }
  }
  return false;
}