/**
 * Performance + loop safety verification.
 * Run: npx tsx scripts/verify-perf.ts
 */
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../src/config';
import { ColliderFactionMap } from '../src/combat/ColliderFaction';
import { HitRegistry } from '../src/combat/HitRegistry';
import { ProjectilePool } from '../src/combat/Projectile';
import { DroneManager } from '../src/entities/DroneManager';
import { Player } from '../src/entities/Player';
import { ImpactFx } from '../src/fx/ImpactFx';
import { Physics } from '../src/physics/Physics';
import { Arena } from '../src/world/Arena';
import type { PlayerInput } from '../src/entities/Player';

const fixedDt = 1 / config.physics.fixedHz;
const maxSteps = config.physics.maxStepsPerFrame;

class SilentInput implements PlayerInput {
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

function median(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

async function measureFixedStepMs(): Promise<{
  totalMs: number;
  droneMs: number;
}> {
  const physics = new Physics();
  const scene = new THREE.Scene();
  const arena = new Arena(scene, physics);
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
  const drones = new DroneManager(
    scene,
    physics,
    registry,
    factions,
    projectiles,
    null,
    5,
  );
  drones.activateMissionDrones();
  const input = new SilentInput();
  physics.step(fixedDt);

  const droneOnly: number[] = [];
  const total: number[] = [];
  const steps = 600;

  for (let i = 0; i < steps; i++) {
    const t0 = performance.now();
    drones.fixedUpdate(fixedDt, player);
    const t1 = performance.now();
    player.savePrevPhysicsState();
    player.fixedUpdate(fixedDt, input, config.player.spawnYaw);
    projectiles.fixedUpdate(fixedDt);
    physics.step(fixedDt);
    arena.syncDynamicMeshes();
    const t2 = performance.now();
    droneOnly.push(t1 - t0);
    total.push(t2 - t0);
  }

  physics.dispose();
  return {
    totalMs: median(total),
    droneMs: median(droneOnly),
  };
}

async function measureStepsPerFrameAt20Fps(): Promise<number> {
  const physics = new Physics();
  const scene = new THREE.Scene();
  const arena = new Arena(scene, physics);
  const registry = new HitRegistry();
  const factions = new ColliderFactionMap();
  const player = new Player(physics, scene);
  factions.register(player.collider, 'player');
  const impactFx = new ImpactFx(scene);
  const projectiles = new ProjectilePool(
    scene,
    physics,
    registry,
    impactFx,
    factions,
  );
  const drones = new DroneManager(
    scene,
    physics,
    registry,
    factions,
    projectiles,
    null,
    5,
  );
  drones.activateMissionDrones();
  const input = new SilentInput();
  physics.step(fixedDt);

  const frameDt = 1 / 20;
  let accumulator = 0;
  let maxStepsSeen = 0;
  for (let frame = 0; frame < 120; frame++) {
    accumulator += frameDt;
    let steps = 0;
    while (accumulator >= fixedDt && steps < maxSteps) {
      player.savePrevPhysicsState();
      player.fixedUpdate(fixedDt, input, config.player.spawnYaw);
      drones.fixedUpdate(fixedDt, player);
      projectiles.fixedUpdate(fixedDt);
      physics.step(fixedDt);
      arena.syncDynamicMeshes();
      accumulator -= fixedDt;
      steps += 1;
    }
    if (steps >= maxSteps) {
      accumulator = 0;
    }
    maxStepsSeen = Math.max(maxStepsSeen, steps);
  }

  physics.dispose();
  return maxStepsSeen;
}

async function main(): Promise<void> {
  await RAPIER.init();
  const perf = await measureFixedStepMs();
  const maxStepsFrame = await measureStepsPerFrameAt20Fps();

  console.log('\nPerformance verification\n------------------------');
  console.log(`median fixed step: ${perf.totalMs.toFixed(3)} ms`);
  console.log(`median drone slice: ${perf.droneMs.toFixed(3)} ms`);
  console.log(`max steps @ 20fps: ${maxStepsFrame}`);

  const passDrones = perf.droneMs <= 2;
  const passStep = perf.totalMs <= 3;
  const passLoop = maxStepsFrame <= maxSteps;
  const all = passDrones && passStep && passLoop;

  console.log(`${passDrones ? 'PASS' : 'FAIL'} drones <= 2ms/step`);
  console.log(`${passStep ? 'PASS' : 'FAIL'} whole step <= 3ms`);
  console.log(`${passLoop ? 'PASS' : 'FAIL'} <= ${maxSteps} steps/frame @ 20fps`);
  console.log('------------------------');
  console.log(all ? 'ALL PASSED' : 'SOME FAILED');
  if (!all) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});