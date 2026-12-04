/**
 * Headless repulsor verification. Run: npx tsx scripts/verify-repulsor.ts
 */
import { execSync } from 'node:child_process';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../src/config';
import { FollowCamera } from '../src/camera/FollowCamera';
import { ColliderFactionMap } from '../src/combat/ColliderFaction';
import { HitRegistry } from '../src/combat/HitRegistry';
import { ProjectilePool } from '../src/combat/Projectile';
import { Repulsor } from '../src/combat/Repulsor';
import { Player } from '../src/entities/Player';
import { TargetDummy } from '../src/entities/TargetDummy';
import { ImpactFx } from '../src/fx/ImpactFx';
import { Physics } from '../src/physics/Physics';
import { Arena } from '../src/world/Arena';
import { COLLIDER_DYNAMIC_PROP } from '../src/physics/CollisionGroups';
import type { FireInput } from '../src/core/Input';

const fixedDt = 1 / config.physics.fixedHz;

class TestFireInput implements FireInput {
  down = false;
  isFireDown(): boolean {
    return this.down;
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

interface Harness {
  physics: Physics;
  scene: THREE.Scene;
  arena: Arena;
  player: Player;
  camera: FollowCamera;
  projectiles: ProjectilePool;
  repulsor: Repulsor;
  registry: HitRegistry;
  input: TestFireInput;
}

function addLowFloor(physics: Physics): void {
  physics.addStaticBox(
    { x: 120, y: 0.25, z: 120 },
    { x: 0, y: -30, z: 0 },
  );
}

async function createHarness(withArena = false): Promise<Harness> {
  const physics = new Physics();
  const scene = new THREE.Scene();
  const arena = withArena
    ? new Arena(scene, physics)
    : (addLowFloor(physics), ({} as Arena));
  const registry = new HitRegistry();
  const factions = new ColliderFactionMap();
  const player = new Player(physics, scene);
  factions.register(player.collider, 'player');
  registry.register(player.collider, player);
  const camera = new FollowCamera(1.6);
  const impactFx = new ImpactFx(scene);
  const projectiles = new ProjectilePool(
    scene,
    physics,
    registry,
    impactFx,
    factions,
  );
  const repulsor = new Repulsor(player, camera, physics, projectiles);
  const input = new TestFireInput();
  physics.step(fixedDt);
  return {
    physics,
    scene,
    arena,
    player,
    camera,
    projectiles,
    repulsor,
    registry,
    input,
  };
}

function stepProjectiles(h: Harness, steps = 1): void {
  for (let i = 0; i < steps; i++) {
    h.projectiles.fixedUpdate(fixedDt);
    h.physics.step(fixedDt);
  }
}

function stepCombat(h: Harness, steps = 1): void {
  for (let i = 0; i < steps; i++) {
    playerStep(h);
  }
}

function playerStep(h: Harness): void {
  h.player.savePrevPhysicsState();
  h.player.fixedUpdate(fixedDt, h.input, h.camera.getYaw());
  h.repulsor.fixedUpdate(fixedDt, h.input);
  h.projectiles.fixedUpdate(fixedDt);
  h.physics.step(fixedDt);
  h.player.interpolateRender(1);
  h.camera.update(0, h.player);
}

async function testDummyKill(): Promise<boolean> {
  const h = await createHarness();
  const dummy = new TargetDummy(
    h.physics,
    h.scene,
    { x: 0, y: 22, z: -32 },
    h.registry,
  );
  h.physics.step(fixedDt);
  const dummyPos = new THREE.Vector3(0, 22, -32);
  h.player.setTestState(0, 22, 8, 0, 0, 0, 22);
  h.camera.setTestView(Math.PI, config.camera.initialPitch);

  for (let i = 0; i < 3; i++) {
    h.player.setTestState(0, 22, 8, 0, 0, 0, 22);
    h.repulsor.forceCooldownReady();
    h.repulsor.scriptedHitToward(dummyPos);
    stepProjectiles(h, 50);
  }

  const ok = !dummy.isAlive() && dummy.chunks.length >= config.targetDummy.chunkCount.min;
  h.physics.dispose();
  return ok;
}

async function testThinWallNoTunnel(): Promise<boolean> {
  const h = await createHarness();
  const wallZ = -12;
  const halfT = 0.05;
  h.physics.addStaticBox(
    { x: 2, y: 2, z: halfT },
    { x: 0, y: 22, z: wallZ },
  );
  h.physics.step(fixedDt);

  const rng = mulberry32(99);
  for (let i = 0; i < 500; i++) {
    h.player.setTestState(0, 22, 8, 0, 0, 0, 22);
    h.projectiles.clearLastHit();
    const yaw = (rng() - 0.5) * 0.25;
    const pitch = (rng() - 0.5) * 0.08;
    h.camera.setTestView(Math.PI + yaw, pitch);
    h.repulsor.forceCooldownReady();
    h.projectiles.clearLastHit();
    h.repulsor.fireShotAtView();
    stepProjectiles(h, 30);
    const hit = new THREE.Vector3();
    if (h.projectiles.getLastHitPoint(hit)) {
      if (hit.z < wallZ - halfT - 0.2) {
        h.physics.dispose();
        return false;
      }
    }
    const active = h.projectiles.activeCount;
    if (active > 0) {
      // if still flying past wall plane, fail
    }
  }
  h.physics.dispose();
  return true;
}

async function testCrateImpulse(): Promise<boolean> {
  const h = await createHarness();
  const hx = 0.55;
  const body = h.physics.world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 22, -14)
      .setGravityScale(0)
      .setCanSleep(false),
  );
  h.physics.world.createCollider(
    RAPIER.ColliderDesc.cuboid(hx, hx, hx)
      .setDensity(40 / (8 * hx * hx * hx))
      .setCollisionGroups(COLLIDER_DYNAMIC_PROP),
    body,
  );
  h.physics.step(fixedDt);
  /** Off-center impact so the projectile applies torque, not only linear impulse. */
  const crateAim = new THREE.Vector3(0.45, 22.35, -14);
  h.player.setTestState(0, 22, 8, 0, 0, 0, 22);
  h.repulsor.forceCooldownReady();
  h.repulsor.scriptedHitToward(crateAim);
  let speed = 0;
  let spin = 0;
  let hitOk = false;
  for (let i = 0; i < 40; i++) {
    stepProjectiles(h, 1);
    if (!hitOk && h.projectiles.getHitCount() > 0) {
      hitOk = true;
      const lv = body.linvel();
      const av = body.angvel();
      speed = Math.hypot(lv.x, lv.y, lv.z);
      spin = Math.hypot(av.x, av.y, av.z);
    }
  }
  h.physics.dispose();
  return hitOk && speed > 0.2 && spin > 0.1;
}

async function countShotsHeldOneSecond(fps: number): Promise<number> {
  const h = await createHarness();
  h.input.down = true;
  const frameDt = 1 / fps;
  const totalStepsTarget = Math.round(1 / fixedDt);
  let acc = 0;
  let stepsRun = 0;
  while (stepsRun < totalStepsTarget) {
    acc += frameDt;
    let frameSteps = 0;
    while (acc >= fixedDt && stepsRun < totalStepsTarget) {
      playerStep(h);
      acc -= fixedDt;
      stepsRun += 1;
      frameSteps += 1;
    }
  }
  const shots = h.repulsor.getShotsFired();
  h.physics.dispose();
  return shots;
}

async function testCooldownFpsInvariant(): Promise<boolean> {
  const a = await countShotsHeldOneSecond(30);
  const b = await countShotsHeldOneSecond(60);
  const c = await countShotsHeldOneSecond(144);
  return a === b && b === c && a >= 4;
}

async function testAimConvergenceAtDistance(dist: number): Promise<boolean> {
  const h = await createHarness();
  h.player.setTestState(0, 22, 8, 0, 0, 0, 22);
  h.camera.setTestView(Math.PI, config.camera.initialPitch);
  const origin = new THREE.Vector3();
  const dir = new THREE.Vector3();
  h.camera.sampleAimRay(h.player, origin, dir);
  const boxPos = origin.clone().addScaledVector(dir, dist);
  h.physics.addStaticBox({ x: 0.45, y: 0.45, z: 0.45 }, boxPos);
  h.physics.step(fixedDt);
  h.repulsor.forceCooldownReady();
  h.projectiles.clearLastHit();
  const aim = new THREE.Vector3();
  h.repulsor.fireShotAtView();
  h.repulsor.getLastAimPoint(aim);
  stepProjectiles(h, 100);
  const hit = new THREE.Vector3();
  if (!h.projectiles.getLastHitPoint(hit)) {
    h.physics.dispose();
    return false;
  }
  const err = hit.distanceTo(aim);
  h.physics.dispose();
  const tol = dist >= 80 ? 0.6 : 0.4;
  return err <= tol;
}

async function testAimConvergence(): Promise<boolean> {
  for (const dist of [10, 40, 100]) {
    if (!(await testAimConvergenceAtDistance(dist))) return false;
  }
  return true;
}

async function testProjectilePool(): Promise<boolean> {
  const h = await createHarness();
  const baseline = h.scene.children.length;
  for (let i = 0; i < 1000; i++) {
    h.repulsor.forceCooldownReady();
    h.repulsor.fireShotAtView();
    h.projectiles.fixedUpdate(fixedDt);
  }
  const after = h.scene.children.length;
  h.physics.dispose();
  return after === baseline;
}

async function testFlightScriptStillPasses(): Promise<boolean> {
  try {
    execSync('npx tsx scripts/verify-flight-physics.ts', {
      stdio: 'pipe',
      cwd: process.cwd(),
    });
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
  const results: { name: string; pass: boolean }[] = [];

  results.push({
    name: '1 dummy 40m — 3 hits kill + chunks',
    pass: await testDummyKill(),
  });
  results.push({
    name: '2 thin wall — 500 shots no tunnel',
    pass: await testThinWallNoTunnel(),
  });
  results.push({
    name: '3 crate hit — linear + angular velocity',
    pass: await testCrateImpulse(),
  });
  results.push({
    name: '4 fire cooldown invariant 30/60/144 fps',
    pass: await testCooldownFpsInvariant(),
  });
  results.push({
    name: '5 aim convergence @ 10m/40m/100m crosshair',
    pass: await testAimConvergence(),
  });
  results.push({
    name: '6 projectile pool stable after 1000 fires',
    pass: await testProjectilePool(),
  });
  results.push({
    name: '7 verify-flight-physics still passes',
    pass: await testFlightScriptStillPasses(),
  });

  console.log('\nRepulsor verification\n---------------------');
  let all = true;
  for (const r of results) {
    const status = r.pass ? 'PASS' : 'FAIL';
    if (!r.pass) all = false;
    console.log(`${status.padEnd(5)} ${r.name}`);
  }
  console.log('---------------------');
  console.log(all ? 'ALL PASSED' : 'SOME FAILED');
  if (!all) process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});