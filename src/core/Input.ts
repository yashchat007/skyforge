import * as THREE from 'three';
import { config } from '../config';

const { keys: keyMap } = config.input;

export interface FireInput {
  isFireDown(): boolean;
}

export class Input implements FireInput {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  readonly mouseDelta = { x: 0, y: 0 };
  pointerLocked = false;
  private fireDown = false;
  /** True only after LMB released at least once while pointer-locked. */
  private fireArmed = false;
  private allowPointerLockRequest = true;
  private ignoreNextMouseMove = false;
  private readonly mouseClamp = config.input.mouseDeltaClamp;
  private readonly playtestHarness: boolean;
  private playtestLookActive = false;
  private lastClientX = 0;
  private lastClientY = 0;

  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.playtestHarness =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('playtest') === '1';
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('pointerlockchange', this.onLockChange);
    this.canvas.addEventListener('click', this.onCanvasClick);
    document.addEventListener('mousemove', this.onMouseMove);
    this.canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.down.has(e.code)) {
      this.pressed.add(e.code);
    }
    this.down.add(e.code);
    if (
      e.code === keyMap.ascend ||
      e.code === keyMap.descend ||
      e.code === 'Space'
    ) {
      e.preventDefault();
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  private readonly onLockChange = (): void => {
    const wasLocked = this.pointerLocked;
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (!this.pointerLocked) {
      this.fireDown = false;
      this.fireArmed = false;
    } else if (!wasLocked) {
      this.fireDown = false;
      this.fireArmed = false;
      this.ignoreNextMouseMove = true;
      this.mouseDelta.x = 0;
      this.mouseDelta.y = 0;
    }
  };

  setAllowPointerLockRequest(allowed: boolean): void {
    this.allowPointerLockRequest = allowed;
  }

  private readonly onCanvasClick = (): void => {
    if (!this.allowPointerLockRequest) return;
    if (document.pointerLockElement !== this.canvas) {
      void this.canvas.requestPointerLock();
    }
  };

  requestPointerLock(): void {
    if (document.pointerLockElement !== this.canvas) {
      void this.canvas.requestPointerLock();
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
  }

  private readonly onMouseMove = (e: MouseEvent): void => {
    const locked = document.pointerLockElement === this.canvas;
    if (!locked && !(this.playtestHarness && this.playtestLookActive)) {
      this.lastClientX = e.clientX;
      this.lastClientY = e.clientY;
      return;
    }
    if (locked && this.ignoreNextMouseMove) {
      this.ignoreNextMouseMove = false;
      return;
    }
    let mx = 0;
    let my = 0;
    const hasMovement = e.movementX !== 0 || e.movementY !== 0;
    if (hasMovement) {
      mx = e.movementX;
      my = e.movementY;
    } else if (!locked && this.playtestHarness) {
      mx = e.clientX - this.lastClientX;
      my = e.clientY - this.lastClientY;
    }
    if (!locked && this.playtestHarness) {
      this.lastClientX = e.clientX;
      this.lastClientY = e.clientY;
      const jump = Math.abs(mx) + Math.abs(my);
      if (jump > this.mouseClamp * 2) {
        mx = 0;
        my = 0;
      }
    }
    if (this.mouseClamp > 0) {
      mx = THREE.MathUtils.clamp(mx, -this.mouseClamp, this.mouseClamp);
      my = THREE.MathUtils.clamp(my, -this.mouseClamp, this.mouseClamp);
    }
    this.mouseDelta.x += mx;
    this.mouseDelta.y += my;
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    if (!this.pointerLocked) {
      if (this.playtestHarness) {
        this.playtestLookActive = true;
        this.lastClientX = e.clientX;
        this.lastClientY = e.clientY;
        if (!this.fireArmed) return;
        this.fireDown = true;
        return;
      }
      this.fireDown = false;
      if (this.allowPointerLockRequest) {
        void this.canvas.requestPointerLock();
      }
      return;
    }
    if (!this.fireArmed) return;
    this.fireDown = true;
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.fireDown = false;
      if (this.pointerLocked || this.playtestHarness) {
        this.fireArmed = true;
      }
    }
  };

  /** Clear latched key presses after the sim consumed at least one fixed step. */
  endFrame(fixedStepsRan: number): void {
    if (fixedStepsRan > 0) {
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
    return this.isDown(keyMap.boost) || this.isDown(keyMap.boostAlt);
  }

  isFireDown(): boolean {
    const canFire =
      this.pointerLocked || (this.playtestHarness && this.playtestLookActive);
    return canFire && this.fireDown;
  }

  setFireDownForTest(down: boolean): void {
    this.fireDown = down;
    this.pointerLocked = true;
    this.fireArmed = true;
  }

  consumeMouseDelta(): { x: number; y: number } {
    const dx = this.mouseDelta.x;
    const dy = this.mouseDelta.y;
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
    return { x: dx, y: dy };
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    this.canvas.removeEventListener('click', this.onCanvasClick);
    document.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
  }
}