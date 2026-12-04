import * as THREE from 'three';
import type { Game } from '../core/Game';

export interface SkyforgePlaytestSnapshot {
  cameraPos: { x: number; y: number; z: number };
  playerPos: { x: number; y: number; z: number };
  cameraToPlayerDistance: number;
  cameraPitchDeg: number;
  cameraHeightAbovePlayer: number;
  horizonScreen: { x: number; y: number } | null;
  suitScreenBBox: { minX: number; maxX: number; minY: number; maxY: number } | null;
  screenCenterInsideSuit: boolean;
  markerLabelTransforms: string[];
  playerInFrustum: boolean;
  playerScreen: { x: number; y: number } | null;
  pointerLocked: boolean;
  shots: number;
  hp: number;
  dronesRemaining: number;
  averageFps: number;
  rollRadians: number;
  introBlend: number;
  droneScreens: Array<{ x: number; y: number; onScreen: boolean; dist: number }>;
}

export function installPlaytestApi(game: Game): void {
  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const worldPos = new THREE.Vector3();
  const fwd = new THREE.Vector3();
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
      const list = game.drones.dronesList();
      for (const drone of list) {
        if (!drone.isAlive()) continue;
        const p = drone.physicsPosition.clone();
        p.y += 0.5;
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
        cameraToPlayerDistance: game.camera.getDistanceToPlayer(player),
        cameraPitchDeg: game.camera.getViewPitchDegrees(),
        cameraHeightAbovePlayer: game.camera.getHeightAbovePlayer(player),
        horizonScreen,
        suitScreenBBox,
        screenCenterInsideSuit,
        markerLabelTransforms: game.droneMarkers.getLabelTransforms(),
        playerInFrustum,
        playerScreen,
        pointerLocked: game.input.pointerLocked,
        shots: game.repulsor.getShotsFired(),
        hp: player.getHp(),
        dronesRemaining: game.drones.getAliveCount(),
        averageFps: fpsAccum > 0 ? fpsFrames / fpsAccum : 0,
        rollRadians: game.camera.getRollRadians(),
        introBlend: game.camera.getIntroBlend(),
        droneScreens: [...dronesOnScreen],
      };
    },
    tickFrame(dt: number): void {
      fpsFrames += 1;
      fpsAccum += dt;
    },
    resetFps(): void {
      fpsFrames = 0;
      fpsAccum = 0;
    },
  };

  (
    window as unknown as { __skyforge?: typeof api }
  ).__skyforge = api;
}