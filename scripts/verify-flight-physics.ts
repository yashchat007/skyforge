/**
 * Headless flight physics acceptance checks.
 * Run: npx tsx scripts/verify-flight-physics.ts
 */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../src/config';
import { Player, type PlayerInput } from '../src/entities/Player';
import { Physics } from '../src/physics/Physics';
import { Arena, carrierBlockingContains } from '../src/world/Arena';
import { FollowCamera } from '../src/camera/FollowCamera';

const fixedDt = 1 / config.physics.fixedHz;
const keys = config.input.keys;
const half = config.arena.boundsHalfExtent;
const playerR = config.player.capsuleRadius;

class ScriptInput implements PlayerInput {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();

  clear(): void {
    this.down.clear();
    this.pressed.clear();
  }

  setKey(code: string, down: boolean): void {
    if (down && !this.down.has(code)) {
      this.pressed.add(code);
    }
    if (down) {
      this.down.add(code);
    } else {
      this.down.delete(code);
    }
  }

  pulse(code: string): void {
    this.setKey(code, true);
    if (!this.pressed.has(code)) {
      this.pressed.add(code);
    }
  }

  endFrame(fixedSteps: number): void {
    if (fixedSteps > 0) {
      this.pressed.clear();
    }
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  isBoost(): boolean {
    return this.isDown(keys.boost) || this.isDown(keys.boostAlt);
  }
}

interface SimContext {
  physics: Physics;
  arena: Arena;
  player: Player;
  input: ScriptInput;
}

async function createSim(): Promise<SimContext> {
  const physics = new Physics();
  const scene = new THREE.Scene();
  const arena = new Arena(scene, physics);
  const player = new Player(physics, scene);
  const input = new ScriptInput();
  return { physics, arena, player, input };
}

function stepFixed(ctx: SimContext, cameraYaw: number, steps = 1): void {
  for (let i = 0; i < steps; i++) {
    ctx.player.savePrevPhysicsState();
    ctx.player.fixedUpdate(fixedDt, ctx.input, cameraYaw);
    ctx.physics.step(fixedDt);
    ctx.arena.syncDynamicMeshes();
    ctx.input.endFrame(1);
  }
}

function stepsForDuration(seconds: number): number {
  return Math.round(seconds / fixedDt);
}

function pointInsideCarrierBlocks(x: number, y: number, z: number): boolean {
  return carrierBlockingContains({ x, y, z });
}

const SURFACE_COLLIDER_IDS = new Set(['deck', 'launch-pad', 'rail-1', 'rail--1']);

function pointInsideSolidCarrier(
  x: number,
  y: number,
  z: number,
  arena: Arena,
): boolean {
  for (const box of arena.carrierColliders) {
    if (SURFACE_COLLIDER_IDS.has(box.id)) continue;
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

function pointInsideCrates(
  x: number,
  y: number,
  z: number,
  ctx: SimContext,
): boolean {
  for (const crate of ctx.arena.crates) {
    const t = crate.body.translation();
    const { x: hx, y: hy, z: hz } = crate.halfExtents;
    const sx = Math.max(0.05, hx - playerR * 0.5);
    const sy = Math.max(0.05, hy - playerR * 0.5);
    const sz = Math.max(0.05, hz - playerR * 0.5);
    if (
      Math.abs(x - t.x) < sx &&
      Math.abs(y - t.y) < sy &&
      Math.abs(z - t.z) < sz
    ) {
      return true;
    }
  }
  return false;
}

function isGeometryValid(ctx: SimContext): boolean {
  const p = ctx.player.physicsPosition;
  const x = p.x;
  const y = p.y;
  const z = p.z;
  const pad = playerR * 0.85;
  const wallPenetrationTol = 0.2;
  const innerBound = half - 1.5;
  if (y < config.arena.voidKillY) return false;
  if (y > 120) return false;
  if (Math.abs(x) > innerBound + wallPenetrationTol) return false;
  if (Math.abs(z) > innerBound + wallPenetrationTol) return false;
  if (pointInsideCarrierBlocks(x, y, z)) return false;
  if (pointInsideCrates(x, y, z, ctx)) return false;
  return true;
}

async function testHoverStability(): Promise<boolean> {
  const ctx = await createSim();
  const target = 5;
  ctx.player.setTestState(0, target, 0, 0, 0, 0, target);
  ctx.input.clear();
  const samples: number[] = [];
  const total = stepsForDuration(5);
  for (let i = 0; i < total; i++) {
    stepFixed(ctx, 0);
    if (i > stepsForDuration(1)) {
      samples.push(ctx.player.getAltitude());
    }
  }
  const err = samples.map((y) => Math.abs(y - target));
  const maxErr = Math.max(...err);
  ctx.physics.dispose();
  return maxErr <= 0.15;
}

async function testCutThrustGravity(): Promise<boolean> {
  const ctx = await createSim();
  ctx.player.setTestState(0, 20, 0, 0, 0, 0, 20);
  ctx.input.setKey(keys.descend, true);
  stepFixed(ctx, 0, stepsForDuration(1));
  const drop = 20 - ctx.player.getAltitude();
  const vy = ctx.player.getVerticalSpeed();
  ctx.physics.dispose();
  return drop >= 3 && vy < -3;
}

async function testCoastAfterThrust(): Promise<boolean> {
  const ctx = await createSim();
  const yaw = Math.PI / 2;
  ctx.player.setTestState(-90, 40, 0, 0, 0, 0, 40);
  ctx.input.setKey(keys.forward, true);
  const thrustSteps = stepsForDuration(4.5);
  const sampleStart = thrustSteps - stepsForDuration(0.25);
  const speeds: number[] = [];
  for (let i = 0; i < thrustSteps; i++) {
    stepFixed(ctx, yaw);
    if (i >= sampleStart) {
      speeds.push(ctx.player.getSpeed());
    }
  }
  const terminal = speeds[speeds.length - 1] ?? 0;
  const mean = speeds.reduce((a, b) => a + b, 0) / Math.max(1, speeds.length);
  const drift =
    speeds.length > 0 &&
    (Math.max(...speeds) - Math.min(...speeds)) / Math.max(mean, 1) < 0.02;
  if (!drift || terminal < 2) {
    ctx.physics.dispose();
    return false;
  }

  const releasePos = ctx.player.physicsPosition.clone();
  ctx.input.setKey(keys.forward, false);
  for (let i = 0; i < stepsForDuration(3); i++) {
    stepFixed(ctx, yaw);
  }
  const coastDist = ctx.player.physicsPosition.distanceTo(releasePos);
  ctx.physics.dispose();
  return coastDist > 5;
}

async function measureTerminalSpeed(boost: boolean): Promise<number> {
  const ctx = await createSim();
  const laneYaw = Math.PI / 2;
  ctx.player.setTestState(-90, 40, 0, 0, 0, 0, 40);
  if (boost) {
    ctx.input.setKey(keys.boost, true);
  }
  ctx.input.setKey(keys.forward, true);
  const thrustSteps = stepsForDuration(4);
  const sampleStart = thrustSteps - stepsForDuration(1);
  const samples: number[] = [];
  for (let i = 0; i < thrustSteps; i++) {
    stepFixed(ctx, laneYaw);
    if (i >= sampleStart) {
      samples.push(ctx.player.getSpeed());
    }
  }
  const avg =
    samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
  ctx.physics.dispose();
  return avg;
}

async function testBoostTerminalRatio(): Promise<boolean> {
  const normal = await measureTerminalSpeed(false);
  const boost = await measureTerminalSpeed(true);
  const ratio = boost / Math.max(normal, 0.01);
  const target = config.flight.horizontal.boostTerminalSpeedRatio;
  return Math.abs(ratio - target) <= target * 0.15;
}

function randomSafeSpawn(rng: () => number): { x: number; y: number; z: number } {
  for (let attempt = 0; attempt < 64; attempt++) {
    const x = (rng() * 2 - 1) * 55;
    const z = (rng() * 2 - 1) * 55;
    const y = 14 + rng() * 14;
    if (!pointInsideCarrierBlocks(x, y, z)) {
      let inCrate = false;
      const deckY = config.arena.carrier.deckY;
      for (const c of config.arena.crates) {
        const cy = deckY + c.hy + 0.05;
        const sx = Math.max(0.05, c.hx - playerR);
        const sy = Math.max(0.05, c.hy - playerR);
        const sz = Math.max(0.05, c.hz - playerR);
        if (
          Math.abs(x - c.x) < sx &&
          Math.abs(y - cy) < sy &&
          Math.abs(z - c.z) < sz
        ) {
          inCrate = true;
          break;
        }
      }
      if (!inCrate) {
        return { x, y, z };
      }
    }
  }
  return { x: 0, y: 10, z: 0 };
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

async function testRandomCollisions(): Promise<boolean> {
  const rng = mulberry32(42);
  for (let run = 0; run < 500; run++) {
    const ctx = await createSim();
    const spawn = randomSafeSpawn(rng);
    ctx.player.setTestState(spawn.x, spawn.y, spawn.z, 0, 0, 0, spawn.y);
    ctx.input.clear();

    for (let i = 0; i < 80; i++) {
      ctx.input.clear();
      ctx.input.setKey(keys.forward, true);
      if (rng() > 0.35) ctx.input.setKey(keys.boost, true);
      if (i % 17 === 0) ctx.input.pulse(keys.dodge);
      const yaw = rng() * Math.PI * 2;
      stepFixed(ctx, yaw, 2);
      if (!isGeometryValid(ctx)) {
        ctx.physics.dispose();
        return false;
      }
    }
    ctx.physics.dispose();
  }
  return true;
}

async function runDeterministicSteps(
  fps: number,
  totalSteps: number,
  cameraYaw: number,
): Promise<THREE.Vector3> {
  const ctx = await createSim();
  ctx.player.setTestState(2, 5, -3, 0, 0, 0, 5);
  ctx.input.setKey(keys.forward, true);
  ctx.input.pulse(keys.dodge);

  const frameDt = 1 / fps;
  let acc = 0;
  let stepsRun = 0;
  while (stepsRun < totalSteps) {
    acc += frameDt;
    let frameSteps = 0;
    while (acc >= fixedDt && stepsRun < totalSteps) {
      ctx.player.savePrevPhysicsState();
      ctx.player.fixedUpdate(fixedDt, ctx.input, cameraYaw);
      ctx.physics.step(fixedDt);
      ctx.arena.syncDynamicMeshes();
      ctx.input.endFrame(1);
      acc -= fixedDt;
      stepsRun += 1;
      frameSteps += 1;
    }
    ctx.input.endFrame(frameSteps);
  }

  const pos = ctx.player.physicsPosition.clone();
  ctx.physics.dispose();
  return pos;
}

async function testFixedStepDeterminism(): Promise<boolean> {
  const total = stepsForDuration(4);
  const yaw = 0.6;

  const ctx = await createSim();
  ctx.player.setTestState(2, 5, -3, 0, 0, 0, 5);
  ctx.input.setKey(keys.forward, true);
  ctx.input.pulse(keys.dodge);
  for (let i = 0; i < total; i++) {
    stepFixed(ctx, yaw);
  }
  const ref = ctx.player.physicsPosition.clone();
  ctx.physics.dispose();

  const p30 = await runDeterministicSteps(30, total, yaw);
  const p60 = await runDeterministicSteps(60, total, yaw);
  const p144 = await runDeterministicSteps(144, total, yaw);

  const within = (a: THREE.Vector3, b: THREE.Vector3): boolean =>
    a.distanceTo(b) <= 0.01;

  return within(p30, ref) && within(p60, ref) && within(p144, ref);
}

async function testCruiseSpeedBand(): Promise<boolean> {
  const cruise = await measureTerminalSpeed(false);
  return cruise >= 12 && cruise <= 16;
}

async function testBoostSpeedCap(): Promise<boolean> {
  const boost = await measureTerminalSpeed(true);
  return boost <= 26;
}

async function testReleaseDecel(): Promise<boolean> {
  const ctx = await createSim();
  const yaw = config.player.spawnYaw;
  ctx.player.setTestState(
    config.player.startPosition.x,
    config.player.startPosition.y,
    config.player.startPosition.z,
    0,
    0,
    0,
    config.player.startPosition.y,
  );
  ctx.input.setKey(keys.forward, true);
  for (let i = 0; i < stepsForDuration(4); i++) {
    stepFixed(ctx, yaw);
  }
  ctx.input.setKey(keys.forward, false);
  let t = 0;
  let speed = ctx.player.getSpeed();
  while (t < 3 && speed > 1) {
    stepFixed(ctx, yaw);
    t += fixedDt;
    speed = ctx.player.getSpeed();
  }
  ctx.physics.dispose();
  return speed < 1 && t < 1.5;
}

async function testDescendThenBackTravel(): Promise<boolean> {
  const ctx = await createSim();
  const yaw = config.player.spawnYaw;
  ctx.player.setTestState(0, 22, 48, 0, 0, 0, 22);
  const start = ctx.player.physicsPosition.clone();
  ctx.input.setKey(keys.descend, true);
  for (let i = 0; i < stepsForDuration(4); i++) {
    stepFixed(ctx, yaw);
  }
  ctx.input.setKey(keys.descend, false);
  ctx.input.setKey(keys.back, true);
  for (let i = 0; i < stepsForDuration(2); i++) {
    stepFixed(ctx, yaw);
  }
  const end = ctx.player.physicsPosition;
  const horiz = Math.hypot(end.x - start.x, end.z - start.z);
  ctx.physics.dispose();
  return horiz >= 15;
}

async function testBackwardCameraStaysInArena(): Promise<boolean> {
  const ctx = await createSim();
  const camera = new FollowCamera(16 / 9);
  camera.setPhysics(ctx.physics);
  camera.bindPlayerCollider(ctx.player);
  ctx.player.setTestState(-40, 20, 0, 0, 0, 0, 20);
  camera.setTestView(config.player.spawnYaw, config.camera.initialPitch);
  const yaw = config.player.spawnYaw;
  ctx.input.setKey(keys.back, true);
  for (let i = 0; i < stepsForDuration(6); i++) {
    stepFixed(ctx, yaw);
    ctx.player.interpolateRender(1);
    camera.update(fixedDt, ctx.player);
    const p = camera.getWorldPositionForTest(new THREE.Vector3());
    if (Math.abs(p.x) >= half - 2 || Math.abs(p.z) >= half - 2) {
      ctx.physics.dispose();
      return false;
    }
    if (
      pointInsideCarrierBlocks(p.x, p.y, p.z) ||
      pointInsideSolidCarrier(p.x, p.y, p.z, ctx.arena)
    ) {
      ctx.physics.dispose();
      return false;
    }
  }
  ctx.physics.dispose();
  return true;
}

async function testCrateImpulse(): Promise<boolean> {
  const ctx = await createSim();
  const crate = ctx.arena.crates[0]!;
  const start = crate.body.translation();
  ctx.player.setTestState(
    start.x + 3.5,
    start.y,
    start.z,
    -16,
    0,
    0,
    start.y,
  );
  ctx.input.clear();
  for (let i = 0; i < stepsForDuration(0.8); i++) {
    stepFixed(ctx, Math.PI);
  }
  const after = crate.body.translation();
  const moved =
    Math.hypot(after.x - start.x, after.z - start.z) > 0.08 ||
    Math.abs(after.y - start.y) > 0.02;
  const linvel = crate.body.linvel();
  const speed = Math.hypot(linvel.x, linvel.y, linvel.z);
  ctx.physics.dispose();
  return moved || speed > 0.15;
}

async function main(): Promise<void> {
  await RAPIER.init();

  const results: { name: string; pass: boolean }[] = [];
  results.push({
    name: '1 hover ±0.15m (5s)',
    pass: await testHoverStability(),
  });
  results.push({
    name: '2 cut thrust gravity (20m, 1s)',
    pass: await testCutThrustGravity(),
  });
  results.push({
    name: '3 coast >5m after W release',
    pass: await testCoastAfterThrust(),
  });
  results.push({
    name: '4 boost/normal terminal ratio',
    pass: await testBoostTerminalRatio(),
  });
  results.push({
    name: '5 500 random boost+dodge collisions',
    pass: await testRandomCollisions(),
  });
  results.push({
    name: '6 fixed-step determinism 30/60/144 fps',
    pass: await testFixedStepDeterminism(),
  });
  results.push({
    name: '7 crate impulse on impact',
    pass: await testCrateImpulse(),
  });
  const cruise = await measureTerminalSpeed(false);
  const boost = await measureTerminalSpeed(true);
  results.push({
    name: `8 cruise ${cruise.toFixed(1)} m/s in 12–16 band`,
    pass: await testCruiseSpeedBand(),
  });
  results.push({
    name: `9 boost ${boost.toFixed(1)} m/s <= 26`,
    pass: await testBoostSpeedCap(),
  });
  results.push({
    name: '10 release decel <1.5s below 1 m/s',
    pass: await testReleaseDecel(),
  });
  results.push({
    name: '11 C 4s + S 2s horiz travel >= 15m',
    pass: await testDescendThenBackTravel(),
  });
  results.push({
    name: '12 backward 6s camera inside arena',
    pass: await testBackwardCameraStaysInArena(),
  });

  console.log('\nFlight physics verification\n---------------------------');
  let allPass = true;
  for (const r of results) {
    const status = r.pass ? 'PASS' : 'FAIL';
    if (!r.pass) allPass = false;
    console.log(`${status.padEnd(5)} ${r.name}`);
  }
  console.log('---------------------------');
  console.log(allPass ? 'ALL PASSED' : 'SOME FAILED');
  if (!allPass) process.exit(1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});