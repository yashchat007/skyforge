import * as THREE from 'three';
import type { Game } from '../core/Game';

export interface SkyforgePlaytestSnapshot {
  cameraPos: { x: number; y: number; z: number };
  playerPos: { x: number; y: number; z: number };
  cameraToPlayerDistance: number;
  playerInFrustum: boolean;
  playerScreen: { x: number; y: number } | null;
  pointerLocked: boolean;
  shots: number;
  hp: number;
  dronesRemaining: number;
  averageFps: number;
  rollRadians: number;
  droneScreens: Array<{ x: number; y: number; onScreen: boolean; dist: number }>;
}

export function installPlaytestApi(game: Game): void {
  const frustum = new THREE.Frustum();
  const projScreen = new THREE.Matrix4();
  const worldPos = new THREE.Vector3();
  const dronesOnScreen: SkyforgePlaytestSnapshot['droneScreens'] = [];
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
        playerInFrustum,
        playerScreen,
        pointerLocked: game.input.pointerLocked,
        shots: game.repulsor.getShotsFired(),
        hp: player.getHp(),
        dronesRemaining: game.drones.getAliveCount(),
        averageFps: fpsAccum > 0 ? fpsFrames / fpsAccum : 0,
        rollRadians: game.camera.getRollRadians(),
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