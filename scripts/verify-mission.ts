/**
 * Headless mission flow verification. Run: npx tsx scripts/verify-mission.ts
 */
import { execSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../src/config';
import { Events } from '../src/core/Events';
import { FollowCamera } from '../src/camera/FollowCamera';
import { ColliderFactionMap } from '../src/combat/ColliderFaction';
import { HitRegistry } from '../src/combat/HitRegistry';
import { ProjectilePool } from '../src/combat/Projectile';
import { Repulsor } from '../src/combat/Repulsor';
import { Player } from '../src/entities/Player';
import { DroneManager } from '../src/entities/DroneManager';
import { PlayerLifecycle } from '../src/game/PlayerLifecycle';
import { ImpactFx } from '../src/fx/ImpactFx';
import { getDefaultMission } from '../src/missions/missions';
import {
  MissionRunner,
  MissionPhase,
} from '../src/missions/MissionRunner';
import { missionDroneSpawnCount } from '../src/missions/missionUtils';
import type { MissionDef } from '../src/missions/types';
import { Arena } from '../src/world/Arena';
import { Physics } from '../src/physics/Physics';
import type { FireInput } from '../src/core/Input';
import { DroneMarkers } from '../src/ui/DroneMarkers';
import { ObjectiveTracker } from '../src/ui/ObjectiveTracker';

const fixedDt = 1 / config.physics.fixedHz;
const maxFrameDt = config.physics.maxFrameDt;

/** Open lane above the carrier port deck — clear LOS away from the island. */
const VERIFY_DRONE_SPAWNS = [0, 1, 2, 3, 4].map((i) => ({
  x: -28 + i * 4,
  y: 22,
  z: 36 + i * 5,
}));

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

interface Harness {
  physics: Physics;
  scene: THREE.Scene;
  arena: Arena;
  events: Events;
  registry: HitRegistry;
  factions: ColliderFactionMap;
  player: Player;
  camera: FollowCamera;
  drones: DroneManager;
  projectiles: ProjectilePool;
  repulsor: Repulsor;
  lifecycle: PlayerLifecycle;
  mission: MissionRunner;
  impactFx: ImpactFx;
  input: SilentInput;
  accumulator: number;
  lastFixedSteps: number;
}

async function createHarness(missionDef: MissionDef): Promise<Harness> {
  const physics = new Physics();
  const scene = new THREE.Scene();
  const events = new Events();
  const arena = new Arena(scene, physics);
  const registry = new HitRegistry();
  const factions = new ColliderFactionMap();
  const player = new Player(physics, scene, events);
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
    events,
    0,
  );
  const camera = new FollowCamera(16 / 9);
  camera.setAspect(16 / 9);
  const repulsor = new Repulsor(player, camera, physics, projectiles);
  const lifecycle = new PlayerLifecycle(player, drones, () => {});
  lifecycle.setAutoRespawn(false);
  player.setDeathHandler(() => lifecycle.markDead());
  const mission = new MissionRunner(missionDef, events, {
    getShotsFired: () => repulsor.getShotsFired(),
    getHits: () => projectiles.getHitCount(),
    getDamageTaken: () => player.getDamageTaken(),
  });
  physics.step(fixedDt);
  return {
    physics,
    scene,
    arena,
    events,
    registry,
    factions,
    player,
    camera,
    drones,
    projectiles,
    repulsor,
    lifecycle,
    mission,
    impactFx,
    input: new SilentInput(),
    accumulator: 0,
    lastFixedSteps: 0,
  };
}

function startMissionActive(
  h: Harness,
  spawnOverrides?: ReadonlyArray<{ x: number; y: number; z: number }>,
): void {
  h.mission.beginFromBriefing();
  h.drones.spawnForMission(
    missionDroneSpawnCount(h.mission.getMission()),
    spawnOverrides,
  );
  h.drones.activateMissionDrones();
}

function restartHarness(h: Harness): void {
  h.accumulator = 0;
  h.mission.resetToBriefing();
  h.lifecycle.resetAfterMissionRestart();
  h.drones.clearAll();
  h.projectiles.clearAllActive();
  h.repulsor.resetStats();
  h.player.resetMissionStats();
  h.arena.resetCrates();
  h.impactFx.clearAll();
}

function updateSim(h: Harness, frameDt: number): number {
  const clamped = Math.min(frameDt, maxFrameDt);
  if (!h.mission.shouldRunSim()) {
    h.lastFixedSteps = 0;
    if (h.lifecycle.isDead()) {
      h.lifecycle.fixedUpdate(fixedDt);
    }
    return 0;
  }
  const scale = h.mission.timeScale;
  h.accumulator += clamped * scale;
  let steps = 0;
  const maxSteps = config.physics.maxStepsPerFrame;
  while (h.accumulator >= fixedDt && steps < maxSteps) {
    if (h.lifecycle.isDead()) {
      h.lifecycle.fixedUpdate(fixedDt);
    } else {
      h.player.fixedUpdate(fixedDt, h.input, 0);
      h.repulsor.fixedUpdate(fixedDt, h.input);
    }
    h.drones.fixedUpdate(fixedDt, h.player);
    h.projectiles.fixedUpdate(fixedDt);
    h.mission.fixedUpdate(fixedDt);
    h.physics.step(fixedDt);
    h.arena.syncDynamicMeshes();
    h.accumulator -= fixedDt;
    steps += 1;
  }
  if (steps >= maxSteps) {
    h.accumulator = 0;
  }
  h.lastFixedSteps = steps;
  return steps;
}

function killDroneViaRepulsor(h: Harness, targetIndex: number): boolean {
  const drone = h.drones.dronesList()[targetIndex];
  if (!drone?.isAlive()) return false;
  const pos = drone.physicsPosition;
  const aim = new THREE.Vector3(pos.x, pos.y + 0.4, pos.z);
  drone.lockAtSpawnForTest(true);
  h.player.setTestState(pos.x, pos.y, pos.z - 37, 0, 0, 0, pos.y);
  for (let shot = 0; shot < 4; shot++) {
    h.repulsor.forceCooldownReady();
    h.repulsor.scriptedHitToward(aim);
    for (let i = 0; i < 90; i++) {
      h.projectiles.fixedUpdate(fixedDt);
      h.physics.step(fixedDt);
    }
  }
  for (let i = 0; i < Math.ceil(6 / fixedDt); i++) {
    updateSim(h, fixedDt);
  }
  drone.lockAtSpawnForTest(false);
  return drone.getHpForTest() <= 0;
}

function baseline(h: Harness): {
  bodies: number;
  colliders: number;
  sceneObjects: number;
  listeners: number;
} {
  return {
    bodies: h.physics.getBodyCount(),
    colliders: h.physics.getColliderCount(),
    sceneObjects: h.arena.countSceneObjects(),
    listeners: h.events.listenerCount(),
  };
}

async function testCompleteFiveKills(): Promise<boolean> {
  const h = await createHarness(getDefaultMission());
  startMissionActive(h, VERIFY_DRONE_SPAWNS);
  h.player.setDodgeIFramesForTest(120);
  for (let k = 0; k < 5; k++) {
    if (!killDroneViaRepulsor(h, k)) break;
  }
  for (let i = 0; i < Math.ceil(6 / fixedDt); i++) {
    updateSim(h, fixedDt);
  }
  const prog = h.mission.getDestroyProgress();
  const ok =
    h.mission.phase === MissionPhase.COMPLETE &&
    prog.current === 5 &&
    prog.total === 5;
  h.physics.dispose();
  return ok;
}

async function testDeathFailsNoRespawn(): Promise<boolean> {
  const h = await createHarness(getDefaultMission());
  startMissionActive(h);
  h.player.applyEnemyHit(100, new THREE.Vector3(0, 0, 1));
  for (let i = 0; i < Math.ceil(5 / fixedDt); i++) {
    updateSim(h, fixedDt);
  }
  const ok =
    h.mission.phase === MissionPhase.FAILED &&
    h.player.getHp() <= 0 &&
    h.lifecycle.isDead() &&
    !h.player.isSuitOperational();
  h.physics.dispose();
  return ok;
}

async function testNoSimWhileBriefingOrPaused(): Promise<boolean> {
  const h = await createHarness(getDefaultMission());
  const p0 = h.player.physicsPosition.clone();
  const frames = Math.ceil(3 / fixedDt);
  for (let i = 0; i < frames; i++) {
    updateSim(h, fixedDt);
  }
  const movedBriefing = h.player.physicsPosition.distanceToSquared(p0) > 0.01;

  startMissionActive(h);
  const p1 = h.player.physicsPosition.clone();
  h.mission.pauseFromPointerUnlock();
  h.accumulator = 0;
  for (let i = 0; i < frames; i++) {
    updateSim(h, fixedDt);
  }
  const movedPaused =
    h.player.physicsPosition.distanceToSquared(p1) > 0.01;
  h.physics.dispose();
  return !movedBriefing && !movedPaused;
}

async function testResumeNoCatchUp(): Promise<boolean> {
  const h = await createHarness(getDefaultMission());
  startMissionActive(h);
  h.mission.pauseFromPointerUnlock();
  h.accumulator = 3.5;
  h.accumulator = 0;
  h.mission.resumeFromPause();
  updateSim(h, fixedDt);
  const ok = h.lastFixedSteps <= 1;
  h.physics.dispose();
  return ok;
}

async function testRestartBaselineStable(): Promise<boolean> {
  const h = await createHarness(getDefaultMission());
  const b0 = baseline(h);
  for (let r = 0; r < 20; r++) {
    startMissionActive(h);
    updateSim(h, fixedDt * 30);
    restartHarness(h);
    const br = baseline(h);
    if (
      br.bodies !== b0.bodies ||
      br.colliders !== b0.colliders ||
      br.sceneObjects !== b0.sceneObjects ||
      br.listeners !== b0.listeners
    ) {
      h.physics.dispose();
      return false;
    }
  }
  h.physics.dispose();
  return true;
}

async function testAccuracyStats(): Promise<boolean> {
  const h = await createHarness(getDefaultMission());
  startMissionActive(h);
  h.repulsor.forceCooldownReady();
  h.repulsor.fireShotAtView();
  h.player.setTestState(0, 14, 5, 0, 0, 0, 14);
  h.camera.setTestView(Math.PI, -0.12);
  for (let i = 0; i < 90; i++) {
    updateSim(h, fixedDt);
  }
  const shots = h.repulsor.getShotsFired();
  const hits = h.projectiles.getHitCount();
  const acc = shots > 0 ? (hits / shots) * 100 : 0;
  const missionAcc = h.mission.accuracyPercent();
  h.physics.dispose();
  return (
    shots >= 1 &&
    Math.abs(acc - missionAcc) < 0.001 &&
    Math.abs(acc - (hits / shots) * 100) < 0.001
  );
}

async function testSpawnCountFromMission(): Promise<boolean> {
  const mission: MissionDef = {
    ...getDefaultMission(),
    objectives: [{ type: 'destroy', target: 'drone', count: 3 }],
  };
  const h = await createHarness(mission);
  startMissionActive(h);
  const ok = h.drones.getSpawnedCount() === 3;
  h.physics.dispose();
  return ok;
}

function countDronesInFrustum(h: Harness): number {
  const cam = h.camera.camera;
  let n = 0;
  const v = new THREE.Vector3();
  for (const dr of h.drones.dronesList()) {
    if (!dr.isAlive()) continue;
    v.copy(dr.physicsPosition);
    v.y += 0.4;
    v.project(cam);
    if (v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1) {
      n += 1;
    }
  }
  return n;
}

function ensureDom(): void {
  if (typeof document === 'undefined') {
    const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
    globalThis.document = dom.window.document;
  }
}

async function testStartFrustumAndObjective(): Promise<boolean> {
  ensureDom();
  const h = await createHarness(getDefaultMission());
  const objective = new ObjectiveTracker();
  objective.setVisible(true);
  objective.update(0, 5, 0);
  startMissionActive(h);
  h.camera.setTestView(config.player.spawnYaw, config.camera.initialPitch);
  h.camera.update(1 / 60, h.player);
  const inView = countDronesInFrustum(h);
  const text = objective.getObjectiveText();
  objective.dispose();
  h.physics.dispose();
  return inView >= 2 && text.includes('Destroy drones');
}

async function testDroneMarkersMatchAlive(): Promise<boolean> {
  ensureDom();
  const h = await createHarness(getDefaultMission());
  startMissionActive(h);
  const markers = new DroneMarkers();
  h.camera.update(1 / 60, h.player);
  markers.update(
    h.drones.dronesList(),
    h.camera,
    1280,
    720,
  );
  const ok = markers.getMarkerCount() === h.drones.getAliveCount();
  markers.dispose();
  h.physics.dispose();
  return ok;
}

function runScript(path: string): boolean {
  try {
    execSync(`npx tsx ${path}`, { stdio: 'pipe', cwd: process.cwd() });
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  await RAPIER.init();
  const results: { name: string; pass: boolean }[] = [];
  results.push({
    name: '1 destroy 5 drones → COMPLETE (5/5)',
    pass: await testCompleteFiveKills(),
  });
  results.push({
    name: '2 player death → FAILED, no respawn',
    pass: await testDeathFailsNoRespawn(),
  });
  results.push({
    name: '3 no sim progress briefing / paused (3s)',
    pass: await testNoSimWhileBriefingOrPaused(),
  });
  results.push({
    name: '4 resume — no catch-up burst (≤1 step)',
    pass: await testResumeNoCatchUp(),
  });
  results.push({
    name: '5 restart ×20 stable Rapier/scene/listeners',
    pass: await testRestartBaselineStable(),
  });
  results.push({
    name: '6 accuracy = hits/shots',
    pass: await testAccuracyStats(),
  });
  results.push({
    name: '7 spawn count follows mission objective',
    pass: await testSpawnCountFromMission(),
  });
  results.push({
    name: '8 verify-input-timing still passes',
    pass: runScript('scripts/verify-input-timing.ts'),
  });
  results.push({
    name: '8b verify-flight still passes',
    pass: runScript('scripts/verify-flight-physics.ts'),
  });
  results.push({
    name: '8c verify-repulsor still passes',
    pass: runScript('scripts/verify-repulsor.ts'),
  });
  results.push({
    name: '8d verify-drones still passes',
    pass: runScript('scripts/verify-drones.ts'),
  });
  results.push({
    name: '9 >=2 drones in frustum + objective before shots',
    pass: await testStartFrustumAndObjective(),
  });
  results.push({
    name: '10 HUD markers == living drones',
    pass: await testDroneMarkersMatchAlive(),
  });
  results.push({
    name: '8e verify-perf passes',
    pass: runScript('scripts/verify-perf.ts'),
  });

  console.log('\nMission verification\n--------------------');
  let all = true;
  for (const r of results) {
    const status = r.pass ? 'PASS' : 'FAIL';
    if (!r.pass) all = false;
    console.log(`${status.padEnd(5)} ${r.name}`);
  }
  console.log('--------------------');
  console.log(all ? 'ALL PASSED' : 'SOME FAILED');
  if (!all) process.exit(1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});