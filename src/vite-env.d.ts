/// <reference types="vite/client" />

import type { SkyforgePlaytestSnapshot } from './debug/PlaytestApi';

interface SkyforgePlaytestWindow {
  snapshot(): SkyforgePlaytestSnapshot;
  tickFrame(dt: number): void;
  resetFps(): void;
}

declare global {
  interface Window {
    __skyforge?: SkyforgePlaytestWindow;
  }
}

export {};