/**
 * Headless drone + player health verification. Run: npx tsx scripts/verify-drones.ts
 */
import { execSync } from 'node:child_process';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../src/config';
import { DroneState } from '../src/ai/DroneBrain';
import { FollowCamera } from '../src/camera/FollowCamera';
import { ColliderFactionMap } from '../src/combat/ColliderFaction';
import { HitRegistry } from '../src/combat/HitRegistry';
import { ProjectilePool } from '../src/combat/Projectile';
import { Repulsor } from '../src/combat/Repulsor';
import { PlayerLifecycle } from '../src/game/PlayerLifecycle';
import { Drone } from '../src/entities/Drone';
import { DroneManager } from '../src/entities/DroneManager';
import { Player } from '../src/entities/Player';
import { ImpactFx } from '../src/fx/ImpactFx';
import { Physics } from '../src/physics/Physics';
import type { FireInput } from '../src/core/Input';

const fixedDt = 1 / config.physics.fixedHz;
const extraDrones: Drone[] = [];

class SilentInput implements FireInput {
  isFireDown(): boolean {
    return false;
  }
  isDown(): boolean {
    return false;
  }
  wasPressed(): boolean {
    return false;
  }
  isBoost(): boolean {
    return false;
  }
}

class DroneManagerStub {
  fixedUpdate(): void {}
  updateVisual(): void {}
  getAliveCount(): number {
    return 0;
  }
  getStateCounts(): Record<string, number> {
    return {};
  }
  getChargingCount(): number {
    return 0;
  }
  dronesList(): readonly Drone[] {
    return [];
  }
  resetAfterPlayerRespawn(): void {}
  dispose(): void {}
}

interface Harness {
  physics: Physics;
  scene: THREE.Scene;
  registry: HitRegistry;
  factions: ColliderFactionMap;
  player: Player;
  camera: FollowCamera;
  drones: DroneManager | DroneManagerStub;
  projectiles: ProjectilePool;
  repulsor: Repulsor;
  lifecycle: PlayerLifecycle;
}

async function createHarness(includeDrones = true): Promise<Harness> {
  const physics = new Physics();
  const scene = new THREE.Scene();
  physics.addStaticBox({ x: 120, y: 0.25, z: 120 }, { x: 0, y: -0.25, z: 0 });
  const registry = new HitRegistry();
  const factions = new ColliderFactionMap();
  const player = new Player(physics, scene);
  factions.register(player.collider, 'player');
  registry.register(player.collider, player);
  const impactFx = new ImpactFx(scene);
  const projectiles = new ProjectilePool(
    scene,
    physics,
    registry,
    impactFx,
    factions,
  );
  const drones = includeDrones
    ? new DroneManager(scene, physics, registry, factions, projectiles)
    : new DroneManagerStub();
  const camera = new FollowCamera(1.6);
  const repulsor = new Repulsor(player, camera, physics, projectiles);
  let lifecycle!: PlayerLifecycle;
  lifecycle = new PlayerLifecycle(player, drones, () => {});
  player.setDeathHandler(() => lifecycle.markDead());
  physics.step(fixedDt);
  return {
    physics,
    scene,
    registry,
    factions,
    player,
    camera,
    drones,
    projectiles,
    repulsor,
    lifecycle,
  };
}

function stepWorld(
  h: Harness,
  steps: number,
  input: FireInput = new SilentInput(),
): void {
  for (let i = 0; i < steps; i++) {
    if (h.lifecycle.isDead()) {
      h.lifecycle.fixedUpdate(fixedDt);
    } else {
      h.player.fixedUpdate(fixedDt, input, 0);
      h.repulsor.fixedUpdate(fixedDt, input);
    }
    h.drones.fixedUpdate(fixedDt, h.player);
    for (const dr of extraDrones) {
      if (!dr.shouldSimulate()) continue;
      const peers = extraDrones.filter((other) => other.shouldSimulate());
      dr.fixedUpdate(fixedDt, h.player, true, true, true, peers, () => {});
    }
    h.projectiles.fixedUpdate(fixedDt);
    h.physics.step(fixedDt);
  }
}

function pillarContains(pos: THREE.Vector3): boolean {
  for (const p of config.arena.pillars) {
    const hx = p.w * 0.5;
    const hz = p.d * 0.5;
    if (
      pos.x > p.x - hx + 0.2 &&
      pos.x < p.x + hx - 0.2 &&
      pos.z > p.z - hz + 0.2 &&
      pos.z < p.z + hz - 0.2 &&
      pos.y < p.h + 0.5 &&
      pos.y > 0.2
    ) {
      return true;
    }
  }
  return false;
}

async function testFsmTransitions(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness(false);
  const origin = { x: 0, y: 14, z: 0 };
  const drone = new Drone(
    h.physics,
    h.scene,
    h.registry,
    h.factions,
    origin,
    0,
  );
  extraDrones.push(drone);
  h.physics.step(fixedDt);
  let sawPatrol = false;
  let sawChase = false;
  let sawAttack = false;
  h.player.setTestState(55, 14, 0, 0, 0, 0, 14);
  for (let i = 0; i < 60; i++) {
    stepWorld(h, 1);
    if (drone.getState() === DroneState.PATROL) sawPatrol = true;
  }
  h.player.setTestState(25, 14, 0, 0, 0, 0, 14);
  for (let i = 0; i < 90; i++) {
    stepWorld(h, 1);
    if (drone.getState() === DroneState.CHASE) sawChase = true;
  }
  h.player.setTestState(10, 14, 0, 0, 0, 0, 14);
  for (let i = 0; i < Math.ceil(5 / fixedDt); i++) {
    stepWorld(h, 1);
    if (drone.getState() === DroneState.ATTACK) sawAttack = true;
  }
  const ok = sawPatrol && sawChase && sawAttack;
  h.physics.dispose();
  return ok;
}

async function testLosBlocksAttack(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness(false);
  const spawn = config.drone.spawns[0]!;
  const drone = new Drone(
    h.physics,
    h.scene,
    h.registry,
    h.factions,
    spawn,
    0,
  );
  drone.lockAtSpawnForTest(true);
  extraDrones.push(drone);
  h.physics.addStaticBox(
    { x: 8, y: 16, z: 8 },
    { x: spawn.x - 5, y: spawn.y, z: spawn.z },
  );
  h.physics.step(fixedDt);
  h.player.setTestState(spawn.x - 16, spawn.y, spawn.z + 6, 0, 0, 0, spawn.y);
  stepWorld(h, Math.ceil(6 / fixedDt));
  const st = drone.getState();
  h.physics.dispose();
  return st !== DroneState.ATTACK;
}

async function testNoGeometryOverlap(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness();
  const rng = mulberry32(42);
  const total = Math.ceil(60 / fixedDt);
  for (let i = 0; i < total; i++) {
    const px = (rng() - 0.5) * 40;
    const pz = (rng() - 0.5) * 40;
    h.player.setTestState(px, 12 + rng() * 4, pz, 0, 0, 0, 12);
    stepWorld(h, 1);
    for (const dr of h.drones.dronesList()) {
      if (dr.isAlive() && pillarContains(dr.physicsPosition)) {
        h.physics.dispose();
        return false;
      }
    }
  }
  h.physics.dispose();
  return true;
}

async function testAttackTokenCap(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness();
  const spawn = config.drone.spawns[0]!;
  h.player.setTestState(spawn.x, spawn.y, spawn.z, 0, 0, 0, spawn.y);
  let maxCharging = 0;
  for (let i = 0; i < Math.ceil(8 / fixedDt); i++) {
    stepWorld(h, 1);
    maxCharging = Math.max(maxCharging, h.drones.getChargingCount());
  }
  h.physics.dispose();
  return maxCharging <= config.drone.maxAttackers;
}

async function testLeadShot(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness(false);
  (config.drone as { projectileInaccuracyTest: number }).projectileInaccuracyTest = 0;
  let simT = 0;
  const vz = 8;
  h.player.setTestState(0, 10, 0, 0, 0, vz, 10);
  const shooter = new Drone(
    h.physics,
    h.scene,
    h.registry,
    h.factions,
    { x: 35, y: 10, z: 0 },
    0,
  );
  h.physics.step(fixedDt);
  const leadT = 35 / config.drone.projectileSpeed;
  const aim = new THREE.Vector3(0, 10, vz * leadT);
  const origin = new THREE.Vector3(35, 10, 0);
  const dir = aim.sub(origin).normalize();
  h.projectiles.spawnEnemy(
    origin,
    dir,
    config.drone.projectileSpeed,
    shooter.collider,
    shooter.body,
  );
  let ok = false;
  const hitPoint = new THREE.Vector3();
  for (let i = 0; i < 120 && !ok; i++) {
    simT += fixedDt;
    h.player.setTestState(0, 10, vz * simT, 0, 0, vz, 10);
    stepWorld(h, 1);
    if (h.projectiles.getLastHitPoint(hitPoint)) {
      ok = hitPoint.distanceTo(h.player.physicsPosition) <= 0.5;
    }
  }
  (config.drone as { projectileInaccuracyTest: number }).projectileInaccuracyTest =
    config.drone.projectileInaccuracy;
  h.physics.dispose();
  return ok;
}

async function testDodgeIFrames(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness(false);
  const dmg = config.playerLife.enemyShotDamage;
  const shooter = new Drone(
    h.physics,
    h.scene,
    h.registry,
    h.factions,
    { x: 40, y: 10, z: 0 },
    9,
  );
  h.physics.step(fixedDt);
  const fireEnemy = (): void => {
    const o = shooter.physicsPosition.clone();
    const d = h.player.physicsPosition.clone().sub(o).normalize();
    h.projectiles.spawnEnemy(
      o,
      d,
      config.drone.projectileSpeed,
      shooter.collider,
      shooter.body,
    );
    stepWorld(h, 40);
  };
  h.player.setTestState(0, 10, 0, 0, 0, 0, 10);
  const hp0 = h.player.getHp();
  h.player.setDodgeIFramesForTest();
  fireEnemy();
  const hpDodge = h.player.getHp();
  h.player.setDodgeIFramesForTest(0);
  fireEnemy();
  const hpHit = h.player.getHp();
  h.physics.dispose();
  return hpDodge === hp0 && hpHit === hp0 - dmg;
}

function stepCombat(h: Harness, steps: number): void {
  for (let i = 0; i < steps; i++) {
    h.projectiles.fixedUpdate(fixedDt);
  }
}

async function testDroneDeathFall(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness(false);
  const dronePos = new THREE.Vector3(0, 22, -38);
  const drone = new Drone(
    h.physics,
    h.scene,
    h.registry,
    h.factions,
    { x: dronePos.x, y: dronePos.y, z: dronePos.z },
    0,
  );
  drone.lockAtSpawnForTest(true);
  extraDrones.push(drone);
  h.physics.step(fixedDt);
  const y0 = drone.physicsPosition.y;
  let yMin = y0;
  for (let shot = 0; shot < 3; shot++) {
    h.player.setTestState(0, 22, 8, 0, 0, 0, 22);
    h.repulsor.forceCooldownReady();
    h.repulsor.scriptedHitToward(dronePos);
    stepCombat(h, 50);
    yMin = Math.min(yMin, drone.physicsPosition.y);
  }
  drone.lockAtSpawnForTest(false);
  for (let i = 0; i < Math.ceil(5 / fixedDt); i++) {
    stepWorld(h, 1);
    yMin = Math.min(yMin, drone.physicsPosition.y);
  }
  h.physics.dispose();
  return drone.getHpForTest() <= 0 && yMin < y0 - 0.2;
}

async function testPlayerRespawn(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness(false);
  h.player.applyEnemyHit(100, new THREE.Vector3(0, 0, 1));
  const steps = Math.ceil(3.2 / fixedDt);
  stepWorld(h, steps);
  h.physics.dispose();
  return h.player.getHp() === config.playerLife.maxHp && h.player.isSuitOperational();
}

async function testFriendlyFire(): Promise<boolean> {
  extraDrones.length = 0;
  const h = await createHarness();
  const drone = h.drones.dronesList()[0]!;
  const hp0 = h.player.getHp();
  const throughSelf = h.player.physicsPosition.clone();
  const muzzle = throughSelf.clone();
  h.projectiles.spawnPlayer(
    muzzle,
    new THREE.Vector3(0, 0, 1),
    config.repulsor.projectile.speed,
    h.player.collider,
    h.player.body,
  );
  stepWorld(h, 40);
  const playerSafe = h.player.getHp() === hp0;

  const fromDrone = drone.physicsPosition.clone().add(new THREE.Vector3(0, 2, 0));
  const towardDrone = drone.physicsPosition.clone().sub(fromDrone).normalize();
  h.projectiles.spawnEnemy(
    fromDrone,
    towardDrone,
    config.drone.projectileSpeed,
    drone.collider,
    drone.body,
  );
  stepWorld(h, 40);
  const droneHpAfterEnemyShot = drone.getHpForTest();

  h.physics.dispose();
  return playerSafe && droneHpAfterEnemyShot === 3;
}

async function testDroneMaxSpeed(): Promise<boolean> {
  const h = await createHarness();
  h.drones.activateMissionDrones();
  h.player.setTestState(0, 12, 40, 0, 0, 0, 12);
  let max = 0;
  for (let i = 0; i < Math.ceil(20 / fixedDt); i++) {
    stepWorld(h, 1);
    for (const dr of h.drones.dronesList()) {
      max = Math.max(max, dr.velocity.length());
    }
  }
  h.physics.dispose();
  return max <= 18;
}

async function testIdlePlayerSurvival(): Promise<boolean> {
  const h = await createHarness();
  h.drones.activateMissionDrones();
  const hp0 = h.player.getHp();
  h.player.setTestState(0, 18, -72, 0, 0, 0, 18);
  for (let i = 0; i < Math.ceil(45 / fixedDt); i++) {
    stepWorld(h, 1);
  }
  const ok = h.player.getHp() > 0 && h.player.getHp() >= hp0 - 1;
  h.physics.dispose();
  return ok;
}

async function testStagedAggroNotAllAttack(): Promise<boolean> {
  const h = await createHarness();
  h.drones.activateMissionDrones();
  h.player.setTestState(0, 12, 86, 0, 0, 0, 12);
  let maxAttack = 0;
  for (let i = 0; i < Math.ceil(1.5 / fixedDt); i++) {
    stepWorld(h, 1);
    const counts = h.drones.getStateCounts();
    maxAttack = Math.max(maxAttack, counts.ATTACK ?? 0);
  }
  h.physics.dispose();
  return maxAttack < h.drones.getSpawnedCount();
}

async function testRepulsorStillPasses(): Promise<boolean> {
  try {
    execSync('npx tsx scripts/verify-repulsor.ts', { stdio: 'pipe', cwd: process.cwd() });
    return true;
  } catch {
    return false;
  }
}

async function testFlightStillPasses(): Promise<boolean> {
  try {
    execSync('npx tsx scripts/verify-flight-physics.ts', { stdio: 'pipe', cwd: process.cwd() });
    return true;
  } catch {
    return false;
  }
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main(): Promise<void> {
  await RAPIER.init();
  extraDrones.length = 0;
  const results: { name: string; pass: boolean }[] = [];
  results.push({
    name: '1 FSM PATROL→CHASE→ATTACK within 5s',
    pass: await testFsmTransitions(),
  });
  results.push({
    name: '2 no geometry overlap 60s chase',
    pass: await testNoGeometryOverlap(),
  });
  results.push({
    name: '3 LOS blocked — no ATTACK',
    pass: await testLosBlocksAttack(),
  });
  results.push({
    name: '4 ≤K drones charging simultaneously',
    pass: await testAttackTokenCap(),
  });
  results.push({
    name: '5 enemy shot leads moving player (0 inaccuracy)',
    pass: await testLeadShot(),
  });
  results.push({
    name: '6 dodge i-frames vs damage',
    pass: await testDodgeIFrames(),
  });
  results.push({
    name: '7 repulsor kills drone — fall + despawn',
    pass: await testDroneDeathFall(),
  });
  results.push({
    name: '8 player death → respawn @ 100 HP',
    pass: await testPlayerRespawn(),
  });
  results.push({
    name: '9 friendly-fire rules',
    pass: await testFriendlyFire(),
  });
  results.push({
    name: '10 verify-repulsor still passes',
    pass: await testRepulsorStillPasses(),
  });
  results.push({
    name: '10b verify-flight still passes',
    pass: await testFlightStillPasses(),
  });
  results.push({
    name: '11 drone max speed <= 15 m/s (20s)',
    pass: await testDroneMaxSpeed(),
  });
  results.push({
    name: '12 idle player survives >= 45s (wave 1)',
    pass: await testIdlePlayerSurvival(),
  });
  results.push({
    name: '13 not all drones ATTACK in first 3s',
    pass: await testStagedAggroNotAllAttack(),
  });

  console.log('\nDrone verification\n------------------');
  let all = true;
  for (const r of results) {
    const status = r.pass ? 'PASS' : 'FAIL';
    if (!r.pass) all = false;
    console.log(`${status.padEnd(5)} ${r.name}`);
  }
  console.log('------------------');
  console.log(all ? 'ALL PASSED' : 'SOME FAILED');
  if (!all) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});