/// <reference types="vite/client" />

import type { SkyforgePlaytestSnapshot } from './debug/PlaytestApi';

interface SkyforgePlaytestWindow {
  snapshot(): SkyforgePlaytestSnapshot;
  snapViewOntoDrone(index?: number): boolean;
  getAimCorrectionTowardClosest(): {
    movementX: number;
    movementY: number;
  } | null;
  getAimCorrectionTowardDrone(index: number): {
    movementX: number;
    movementY: number;
  } | null;
  getClosestDroneAim(): {
    index: number;
    x: number;
    y: number;
    alive: boolean;
  } | null;
  getDroneScreenPosition(
    index: number,
  ): { x: number; y: number; alive: boolean } | null;
  tickFrame(dt: number): void;
  resetFps(): void;
}

declare global {
  interface Window {
    __skyforge?: SkyforgePlaytestWindow;
  }
}

export {};