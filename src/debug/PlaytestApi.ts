import * as THREE from 'three';
import { config } from '../config';
import type { Game } from '../core/Game';

export interface SkyforgePlaytestSnapshot {
  cameraPos: { x: number; y: number; z: number };
  playerPos: { x: number; y: number; z: number };
  playerVel: { x: number; y: number; z: number };
  cameraForwardFlat: { x: number; z: number };
  moveForwardDot: number;
  playerHorizontalSpeed: number;
  cameraToPlayerDistance: number;
  cameraPitchDeg: number;
  inputPitchDeg: number;
  camYawDeg: number;
  suitBankDeg: number;
  suitPitchDeg: number;
  cameraHeightAbovePlayer: number;
  horizonScreen: { x: number; y: number } | null;
  suitScreenBBox: { minX: number; maxX: number; minY: number; maxY: number } | null;
  screenCenterInsideSuit: boolean;
  markerLabelTransforms: string[];
  playerInFrustum: boolean;
  playerScreen: { x: number; y: number } | null;
  pointerLocked: boolean;
  shots: number;
  hits: number;
  enemyShotsFired: number;
  hp: number;
  missionKills: number;
  missionTotal: number;
  dronesRemaining: number;
  nearestDroneDistance: number;
  minDroneHp: number;
  averageFps: number;
  rollRadians: number;
  introBlend: number;
  droneScreens: Array<{ x: number; y: number; onScreen: boolean; dist: number }>;
  attackTokenCount: number;
  attackEngagedCount: number;
  combatGraceActive: boolean;
  glowSpriteTransparent: boolean;
  glowSpriteHasMap: boolean;
  minFps: number;
  maxFrameMs: number;
  sampleSeconds: number;
  minLivingDroneDistance: number;
  crosshairHitMarkActive: boolean;
}

export function installPlaytestApi(game: Game): void {
  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const worldPos = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const dronesOnScreen: SkyforgePlaytestSnapshot['droneScreens'] = [];
  const suitSamples: THREE.Vector3[] = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ];
  let fpsFrames = 0;
  let fpsAccum = 0;
  let minFps = Infinity;
  let maxFrameMs = 0;
  let sampleSeconds = 0;
  let minLivingDroneDistance = Infinity;

  const api = {
    snapshot(): SkyforgePlaytestSnapshot {
      const cam = game.camera.camera;
      const player = game.player;
      const canvas = game.canvas;

      projScreen.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projScreen);

      worldPos.copy(player.renderPosition);
      worldPos.y += 1.05;
      const playerInFrustum = frustum.containsPoint(worldPos);

      let playerScreen: { x: number; y: number } | null = null;
      const clip = worldPos.clone().project(cam);
      if (clip.z > -1 && clip.z < 1) {
        playerScreen = {
          x: ((clip.x + 1) * 0.5) * canvas.clientWidth,
          y: ((-clip.y + 1) * 0.5) * canvas.clientHeight,
        };
      }

      const base = player.renderPosition;
      const offsets = [
        { x: 0, y: 0.35, z: 0 },
        { x: 0, y: 1.05, z: 0 },
        { x: 0, y: 1.65, z: 0 },
        { x: -0.45, y: 1.05, z: 0 },
        { x: 0.45, y: 1.05, z: 0 },
      ];
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let suitCount = 0;
      for (let i = 0; i < offsets.length; i++) {
        const o = offsets[i]!;
        suitSamples[i]!.set(base.x + o.x, base.y + o.y, base.z + o.z);
        const p = suitSamples[i]!.clone().project(cam);
        if (p.z < -1 || p.z > 1) continue;
        const sx = ((p.x + 1) * 0.5) * canvas.clientWidth;
        const sy = ((-p.y + 1) * 0.5) * canvas.clientHeight;
        minX = Math.min(minX, sx);
        maxX = Math.max(maxX, sx);
        minY = Math.min(minY, sy);
        maxY = Math.max(maxY, sy);
        suitCount += 1;
      }
      const suitScreenBBox =
        suitCount >= 3
          ? { minX, maxX, minY, maxY }
          : null;
      const cx = canvas.clientWidth * 0.5;
      const cy = canvas.clientHeight * 0.5;
      const screenCenterInsideSuit =
        suitScreenBBox !== null &&
        cx >= suitScreenBBox.minX &&
        cx <= suitScreenBBox.maxX &&
        cy >= suitScreenBBox.minY &&
        cy <= suitScreenBBox.maxY;

      cam.getWorldDirection(fwd);
      const horizLen = Math.hypot(fwd.x, fwd.z) || 1;
      const cameraForwardFlat = { x: fwd.x / horizLen, z: fwd.z / horizLen };

      vel.copy(player.velocity);
      const playerHorizontalSpeed = Math.hypot(vel.x, vel.z);
      const moveForwardDot =
        playerHorizontalSpeed > 0.01
          ? (vel.x * cameraForwardFlat.x + vel.z * cameraForwardFlat.z) /
            playerHorizontalSpeed
          : 0;

      const horizonWorld = new THREE.Vector3(
        cam.position.x + fwd.x * 400,
        cam.position.y,
        cam.position.z + fwd.z * 400,
      );
      const hClip = horizonWorld.project(cam);
      let horizonScreen: { x: number; y: number } | null = null;
      if (hClip.z > -1 && hClip.z < 1) {
        horizonScreen = {
          x: ((hClip.x + 1) * 0.5) * canvas.clientWidth,
          y: ((-hClip.y + 1) * 0.5) * canvas.clientHeight,
        };
      }

      dronesOnScreen.length = 0;
      let nearestDroneDistance = Infinity;
      const list = game.drones.dronesList();
      for (const drone of list) {
        if (!drone.isAlive()) continue;
        const p = drone.physicsPosition.clone();
        p.y += 0.5;
        const dWorld = player.renderPosition.distanceTo(drone.physicsPosition);
        nearestDroneDistance = Math.min(nearestDroneDistance, dWorld);
        const dClip = p.project(cam);
        const onScreen =
          dClip.z > -1 &&
          dClip.z < 1 &&
          Math.abs(dClip.x) <= 1 &&
          Math.abs(dClip.y) <= 1;
        dronesOnScreen.push({
          x: ((dClip.x + 1) * 0.5) * canvas.clientWidth,
          y: ((-dClip.y + 1) * 0.5) * canvas.clientHeight,
          onScreen,
          dist: cam.position.distanceTo(p),
        });
      }
      if (nearestDroneDistance === Infinity) nearestDroneDistance = 999;

      let minDroneHp = Infinity;
      for (const drone of list) {
        if (!drone.isAlive()) continue;
        minDroneHp = Math.min(minDroneHp, drone.getHpForTest());
      }
      if (minDroneHp === Infinity) minDroneHp = -1;

      const prog = game.mission.getDestroyProgress();

      return {
        cameraPos: {
          x: cam.position.x,
          y: cam.position.y,
          z: cam.position.z,
        },
        playerPos: {
          x: player.renderPosition.x,
          y: player.renderPosition.y,
          z: player.renderPosition.z,
        },
        playerVel: { x: vel.x, y: vel.y, z: vel.z },
        cameraForwardFlat,
        moveForwardDot,
        playerHorizontalSpeed,
        cameraToPlayerDistance: game.camera.getDistanceToPlayer(player),
        cameraPitchDeg: game.camera.getViewPitchDegrees(),
        inputPitchDeg: THREE.MathUtils.radToDeg(game.camera.getPitchRadians()),
        camYawDeg: game.camera.getYawDegrees(),
        suitBankDeg: THREE.MathUtils.radToDeg(
          Math.abs(player.getBodyBankRadians()),
        ),
        suitPitchDeg: THREE.MathUtils.radToDeg(
          Math.abs(player.getBodyPitchRadians()),
        ),
        cameraHeightAbovePlayer: game.camera.getHeightAbovePlayer(player),
        horizonScreen,
        suitScreenBBox,
        screenCenterInsideSuit,
        markerLabelTransforms: game.droneMarkers.getLabelTransforms(),
        playerInFrustum,
        playerScreen,
        pointerLocked: game.input.pointerLocked,
        shots: game.repulsor.getShotsFired(),
        hits: game.projectiles.getPlayerLandedHitCount(),
        enemyShotsFired: game.projectiles.getEnemyShotsFired(),
        hp: player.getHp(),
        missionKills: prog.current,
        missionTotal: prog.total,
        dronesRemaining: game.drones.getAliveCount(),
        nearestDroneDistance,
        minDroneHp,
        averageFps: fpsAccum > 0 ? fpsFrames / fpsAccum : 0,
        rollRadians: game.camera.getRollRadians(),
        introBlend: game.camera.getIntroBlend(),
        droneScreens: [...dronesOnScreen],
        attackTokenCount: game.drones.getAttackTokenCount(),
        attackEngagedCount: game.drones.getAttackEngagedCount(),
        combatGraceActive: game.drones.isCombatGraceActive(),
        glowSpriteTransparent: list[0]?.getGlowMaterialForTest().transparent ?? false,
        glowSpriteHasMap: list[0]?.getGlowMaterialForTest().map != null,
        minFps: minFps === Infinity ? 0 : minFps,
        maxFrameMs,
        sampleSeconds,
        minLivingDroneDistance:
          minLivingDroneDistance === Infinity ? 999 : minLivingDroneDistance,
        crosshairHitMarkActive: game.isCrosshairHitMarked(),
      };
    },

    getDroneIndexInCrosshair(): number | null {
      const cam = game.camera.camera;
      const origin = cam.position.clone();
      const dir = new THREE.Vector3();
      cam.getWorldDirection(dir);
      const list = game.drones.dronesList();
      let bestIdx: number | null = null;
      let bestT = Infinity;
      for (let i = 0; i < list.length; i++) {
        const drone = list[i]!;
        if (!drone.isAlive()) continue;
        const center = drone.physicsPosition.clone();
        center.y += 0.35;
        const to = center.sub(origin);
        const t = to.dot(dir);
        if (t < 0 || t > config.repulsor.aimMaxDistance) continue;
        const closest = origin.clone().addScaledVector(dir, t);
        const hitR = config.drone.hitSphereRadius + 0.2;
        if (closest.distanceTo(drone.physicsPosition) < hitR && t < bestT) {
          bestT = t;
          bestIdx = i;
        }
      }
      return bestIdx;
    },

    snapViewOntoDrone(index = -1): boolean {
      const list = game.drones.dronesList();
      let target: THREE.Vector3 | null = null;
      if (index >= 0 && list[index]?.isAlive()) {
        target = list[index]!.physicsPosition.clone();
        target.y += 0.35;
      } else {
        const playerPos = game.player.renderPosition;
        let best = Infinity;
        for (const drone of list) {
          if (!drone.isAlive()) continue;
          const d = playerPos.distanceTo(drone.physicsPosition);
          if (d < best) {
            best = d;
            target = drone.physicsPosition.clone();
            target.y += 0.35;
          }
        }
      }
      if (!target) return false;
      const camPos = game.camera.camera.position;
      const to = target.sub(camPos);
      const horiz = Math.hypot(to.x, to.z);
      const yaw = Math.atan2(to.x, to.z);
      const pitch = THREE.MathUtils.clamp(
        Math.atan2(to.y, horiz),
        config.camera.pitchMin,
        config.camera.pitchMax,
      );
      game.camera.setTestView(yaw, pitch);
      game.camera.update(1 / 60, game.player);
      return true;
    },

    getAimCorrectionTowardDrone(index: number): {
      movementX: number;
      movementY: number;
    } | null {
      const list = game.drones.dronesList();
      const drone = list[index];
      if (!drone?.isAlive()) return null;
      const target = drone.physicsPosition.clone();
      target.y += 0.35;

      game.camera.update(0, game.player);
      const cam = game.camera.camera;
      cam.getWorldDirection(fwd);
      const to = target.sub(cam.position);
      if (to.lengthSq() < 0.01) return null;
      to.normalize();

      const wishYaw = Math.atan2(to.x, to.z);
      const currentYaw = game.camera.getYaw();
      let dy = wishYaw - currentYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;

      const horiz = Math.hypot(to.x, to.z);
      const wishPitch = Math.atan2(to.y, horiz);
      const dp = wishPitch - game.camera.getPitchRadians();

      const sens = config.input.mouseSensitivity;
      return {
        movementX: (-dy / sens) * 0.42,
        movementY: (-dp / sens) * 0.42,
      };
    },

    getAimCorrectionTowardClosest(): {
      movementX: number;
      movementY: number;
    } | null {
      const list = game.drones.dronesList();
      const playerPos = game.player.renderPosition;
      let target: THREE.Vector3 | null = null;
      let best = Infinity;
      for (const drone of list) {
        if (!drone.isAlive()) continue;
        const d = playerPos.distanceTo(drone.physicsPosition);
        if (d < best) {
          best = d;
          target = drone.physicsPosition.clone();
          target.y += 0.35;
        }
      }
      if (!target) return null;

      game.camera.update(0, game.player);
      const cam = game.camera.camera;
      cam.getWorldDirection(fwd);
      const to = target.sub(cam.position);
      if (to.lengthSq() < 0.01) return null;
      to.normalize();

      const wishYaw = Math.atan2(to.x, to.z);
      const currentYaw = game.camera.getYaw();
      let dy = wishYaw - currentYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;

      const horiz = Math.hypot(to.x, to.z);
      const wishPitch = Math.atan2(to.y, horiz);
      const dp = wishPitch - game.camera.getPitchRadians();

      const sens = config.input.mouseSensitivity;
      return {
        movementX: (-dy / sens) * 0.4,
        movementY: (-dp / sens) * 0.4,
      };
    },

    getClosestDroneAim(): {
      index: number;
      x: number;
      y: number;
      alive: boolean;
    } | null {
      const cam = game.camera.camera;
      const canvas = game.canvas;
      const playerPos = game.player.renderPosition;
      const list = game.drones.dronesList();
      let bestIdx = -1;
      let bestWorld = Infinity;
      let bestSx = canvas.clientWidth / 2;
      let bestSy = canvas.clientHeight / 3;
      let alive = false;
      for (let i = 0; i < list.length; i++) {
        const drone = list[i]!;
        if (!drone.isAlive()) continue;
        const d = playerPos.distanceTo(drone.physicsPosition);
        if (d >= bestWorld) continue;
        const p = drone.physicsPosition.clone();
        p.y += 0.35;
        const clip = p.project(cam);
        bestWorld = d;
        bestIdx = i;
        alive = true;
        if (clip.z > -1 && clip.z < 1) {
          bestSx = ((clip.x + 1) * 0.5) * canvas.clientWidth;
          bestSy = ((-clip.y + 1) * 0.5) * canvas.clientHeight;
        }
      }
      if (bestIdx < 0) return null;
      return { index: bestIdx, x: bestSx, y: bestSy, alive };
    },

    getDroneScreenPosition(
      index: number,
    ): { x: number; y: number; alive: boolean } | null {
      const drones = game.drones.dronesList();
      const drone = drones[index];
      if (!drone) return null;
      const cam = game.camera.camera;
      const canvas = game.canvas;
      const p = drone.physicsPosition.clone();
      p.y += 0.35;
      const clip = p.project(cam);
      if (clip.z < -1 || clip.z > 1) {
        return { x: canvas.clientWidth / 2, y: canvas.clientHeight / 3, alive: drone.isAlive() };
      }
      return {
        x: ((clip.x + 1) * 0.5) * canvas.clientWidth,
        y: ((-clip.y + 1) * 0.5) * canvas.clientHeight,
        alive: drone.isAlive(),
      };
    },
    isLookInputReady(): boolean {
      return (
        game.areControlsUnlocked() &&
        game.input.isPlaytestLookActive()
      );
    },

    seedPlaytestPointer(clientX: number, clientY: number): void {
      game.input.seedPlaytestClientPosition(clientX, clientY);
    },

    applyPlaytestPointerStep(clientX: number, clientY: number): void {
      game.input.applyPlaytestClientPosition(clientX, clientY);
    },

    applyPlaytestRelativeDelta(movementX: number, movementY: number): void {
      game.input.applyPlaytestRelativeDelta(movementX, movementY);
    },

    /** Advance camera look by consuming pending input (playtest harness). */
    tickLookInput(frames = 1): void {
      for (let i = 0; i < frames; i++) {
        if (!game.areControlsUnlocked() || !game.input.isPlaytestLookActive()) {
          continue;
        }
        game.camera.updateFromInput(game.input);
      }
    },

    peekLookDelta(): { x: number; y: number } {
      return {
        x: game.input.mouseDelta.x,
        y: game.input.mouseDelta.y,
      };
    },

    bottomQuarterMeanLuminance(): number {
      const renderer = game.getRenderer();
      const canvas = game.canvas;
      const gl = renderer.getContext();
      const pr = renderer.getPixelRatio();
      const w = Math.max(1, Math.floor(canvas.clientWidth * pr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * pr));
      const qH = Math.max(1, Math.floor(h * 0.25));
      const pixels = new Uint8Array(4 * w * qH);
      gl.readPixels(0, 0, w, qH, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let sum = 0;
      const n = pixels.length / 4;
      for (let i = 0; i < pixels.length; i += 4) {
        sum +=
          pixels[i]! * 0.299 + pixels[i + 1]! * 0.587 + pixels[i + 2]! * 0.114;
      }
      return sum / n;
    },

    tickFrame(dt: number): void {
      fpsFrames += 1;
      fpsAccum += dt;
      sampleSeconds += dt;
      if (fpsFrames > 20 && dt > 0) {
        minFps = Math.min(minFps, 1 / dt);
        maxFrameMs = Math.max(maxFrameMs, dt * 1000);
      }
      const playerPos = game.player.renderPosition;
      for (const drone of game.drones.dronesList()) {
        if (!drone.isAlive()) continue;
        const dx = drone.physicsPosition.x - playerPos.x;
        const dy = drone.physicsPosition.y - playerPos.y;
        const dz = drone.physicsPosition.z - playerPos.z;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < minLivingDroneDistance) minLivingDroneDistance = dist;
      }
    },
    resetFps(): void {
      fpsFrames = 0;
      fpsAccum = 0;
      minFps = Infinity;
      maxFrameMs = 0;
    },

    centerNonSkyFraction(): number {
      const renderer = game.getRenderer();
      const canvas = game.canvas;
      const gl = renderer.getContext();
      const pr = renderer.getPixelRatio();
      const w = Math.max(1, Math.floor(canvas.clientWidth * pr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * pr));
      const cw = Math.max(8, Math.floor(w * 0.35));
      const ch = Math.max(8, Math.floor(h * 0.35));
      const x0 = Math.floor((w - cw) / 2);
      const y0 = Math.floor((h - ch) / 2);
      const pixels = new Uint8Array(4 * cw * ch);
      gl.readPixels(x0, y0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let nonSky = 0;
      const total = pixels.length / 4;
      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i]!;
        const g = pixels[i + 1]!;
        const b = pixels[i + 2]!;
        const isSky = b > 175 && g > 130 && r < 170;
        if (!isSky) nonSky += 1;
      }
      return nonSky / total;
    },

    playtestTeleport(x: number, y: number, z: number): void {
      game.player.setTestState(x, y, z, 0, 0, 0, y);
    },

    advanceSimSteps(steps: number): void {
      const dt = 1 / config.physics.fixedHz;
      for (let i = 0; i < steps; i++) {
        game.updateSim(dt);
        game.camera.update(dt, game.player);
      }
    },

    getCarrierColliderIds(): string[] {
      return game.arena.carrierColliders.map((c) => c.id);
    },

    probeVoidFall(): boolean {
      const killY = config.arena.voidKillY;
      game.player.setTestState(0, killY - 8, 200, 0, -2, 0, killY - 8);
      const dt = 1 / config.physics.fixedHz;
      for (let i = 0; i < 120; i++) {
        game.updateSim(dt);
      }
      return game.lifecycle.isDead();
    },

    playtestPushCarrier(
      colliderId: string,
    ): { penetrated: boolean; samples: number } {
      const box = game.arena.carrierColliders.find((c) => c.id === colliderId);
      if (!box) return { penetrated: true, samples: 0 };
      const approachX = box.min.x - 5;
      const midY = (box.min.y + box.max.y) * 0.5;
      const midZ = (box.min.z + box.max.z) * 0.5;
      game.player.setTestState(approachX, midY, midZ, 0, 0, 0, midY);
      const fwd = config.input.keys.forward;
      const pushInput = {
        isDown: (code: string) => code === fwd,
        wasPressed: () => false,
        isBoost: () => false,
      };
      let penetrated = false;
      const dt = 1 / config.physics.fixedHz;
      const tx = (box.min.x + box.max.x) * 0.5;
      const tz = (box.min.z + box.max.z) * 0.5;
      const yaw = Math.atan2(tx - approachX, tz - midZ);
      for (let step = 0; step < 80; step++) {
        game.player.savePrevPhysicsState();
        game.player.fixedUpdate(dt, pushInput, yaw);
        game.physics.step(dt);
        game.player.interpolateRender(1);
        const p = game.player.physicsPosition;
        if (
          p.x > box.min.x &&
          p.x < box.max.x &&
          p.y > box.min.y &&
          p.y < box.max.y &&
          p.z > box.min.z &&
          p.z < box.max.z
        ) {
          penetrated = true;
          break;
        }
      }
      return { penetrated, samples: 80 };
    },

    playtestDescendOntoDeck(): boolean {
      const deck = config.arena.carrier.deckY;
      game.player.setTestState(0, 18, 115, 0, 0, 0, deck + 2);
      const cut = config.input.keys.descend;
      const stub = {
        isDown: (code: string) => code === cut,
        wasPressed: () => false,
        isBoost: () => false,
      };
      const dt = 1 / config.physics.fixedHz;
      const yaw = game.camera.getYaw();
      for (let i = 0; i < 200; i++) {
        game.player.savePrevPhysicsState();
        game.player.fixedUpdate(dt, stub, yaw);
        game.physics.step(dt);
      }
      const p = game.player.physicsPosition;
      return p.y >= deck && p.y <= deck + 6 && Math.abs(p.x) < 28 && p.z > 80;
    },

    dronesInsideCarrierColliders(): number {
      let n = 0;
      for (const drone of game.drones.dronesList()) {
        if (!drone.isAlive()) continue;
        const p = drone.physicsPosition;
        if (game.arena.pointInsideCarrierCollider(p.x, p.y, p.z)) n += 1;
      }
      return n;
    },

    measureAimConvergence30m(): number {
      const savedPos = game.player.physicsPosition.clone();
      const savedYaw = game.camera.getYaw();
      const savedPitch = game.camera.getPitchRadians();
      game.player.setTestState(0, 22, 8, 0, 0, 0, 22);
      game.camera.setTestView(Math.PI, config.camera.initialPitch);
      game.camera.update(0, game.player);
      const origin = new THREE.Vector3();
      const dir = new THREE.Vector3();
      game.camera.sampleCrosshairRay(origin, dir);
      const boxPos = origin.clone().addScaledVector(dir, 30);
      const body = game.physics.addStaticBox(
        { x: 0.45, y: 0.45, z: 0.45 },
        boxPos,
      );
      const dt = 1 / config.physics.fixedHz;
      game.physics.step(dt);
      game.repulsor.forceCooldownReady();
      game.projectiles.clearLastHit();
      const aim = new THREE.Vector3();
      game.repulsor.fireShotAtView();
      game.repulsor.getLastAimPoint(aim);
      for (let i = 0; i < 90; i++) {
        game.projectiles.fixedUpdate(dt);
        game.physics.step(dt);
      }
      const hit = new THREE.Vector3();
      let err = 999;
      if (game.projectiles.getLastHitPoint(hit)) {
        err = hit.distanceTo(aim);
      }
      game.physics.world.removeRigidBody(body);
      game.player.setTestState(
        savedPos.x,
        savedPos.y,
        savedPos.z,
        0,
        0,
        0,
        savedPos.y,
      );
      game.camera.setTestView(savedYaw, savedPitch);
      return err;
    },

    isCrosshairHitVisible(): boolean {
      return game.isCrosshairHitMarked();
    },

    isDamageFlashVisible(): boolean {
      return game.isDamageFlashActive();
    },

    snapViewToCarrierFeature(feature: 'runway' | 'island' | 'rotor'): void {
      const c = config.arena.carrier;
      const deck = c.deckY;
      let target = new THREE.Vector3(0, deck + 2, 0);
      if (feature === 'runway') {
        target.set(0, deck + 1, 40);
      } else if (feature === 'island') {
        target.set(c.island.x - 8, deck + 18, c.island.z);
      } else {
        target.set(-c.halfWidth + 6, deck + 8, c.halfLength - 22);
      }
      const camPos = game.camera.camera.position;
      const to = target.sub(camPos);
      const horiz = Math.hypot(to.x, to.z);
      const yaw = Math.atan2(to.x, to.z);
      const pitch = THREE.MathUtils.clamp(
        Math.atan2(to.y, horiz),
        config.camera.pitchMin,
        config.camera.pitchMax,
      );
      game.camera.setTestView(yaw, pitch);
      game.camera.update(1 / 60, game.player);
    },
  };

  (
    window as unknown as { __skyforge?: typeof api }
  ).__skyforge = api;
}