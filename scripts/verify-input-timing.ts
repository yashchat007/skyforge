/**
 * Headless-ish check: DOM events arrive between rAF ticks; input must survive
 * until camera/sim read it. Run: npx tsx scripts/verify-input-timing.ts
 */
import { JSDOM } from 'jsdom';
import { config } from '../src/config';
import { FollowCamera } from '../src/camera/FollowCamera';
import { Input } from '../src/core/Input';

const dom = new JSDOM(
  '<!DOCTYPE html><html><body><canvas id="game" width="800" height="600"></canvas></body></html>',
);
const { window } = dom;
const g = globalThis as Record<string, unknown>;
g.window = window;
g.document = window.document;
g.KeyboardEvent = window.KeyboardEvent;
g.MouseEvent = window.MouseEvent;
g.HTMLElement = window.HTMLElement;
class FakePointerEvent extends window.MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: MouseEventInit & { pointerType?: string }) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'mouse';
  }
}
(window as unknown as { PointerEvent: typeof FakePointerEvent }).PointerEvent =
  FakePointerEvent;

const canvas = window.document.querySelector('#game') as HTMLCanvasElement;
Object.defineProperty(window.document, 'pointerLockElement', {
  configurable: true,
  get: () => canvas,
});

const input = new Input(canvas);
const camera = new FollowCamera(800 / 600);
const dodgeKey = config.input.keys.dodge;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

// --- Mouse: accumulate between frames, read once, not cleared prematurely ---
canvas.dispatchEvent(
  new FakePointerEvent('pointermove', {
    pointerId: 1,
    pointerType: 'mouse',
    movementX: 40,
    movementY: 0,
    clientX: 400,
    clientY: 300,
  }),
);
camera.updateFromInput(input);
const yawAfterMouse = camera.getYaw();
assert(yawAfterMouse !== 0, 'camera yaw should change after mousemove');
input.endFrame(0);
const leftover = input.consumeMouseDelta();
assert(leftover.x === 0 && leftover.y === 0, 'mouse delta consumed for frame');

// Next frame movement still applies
canvas.dispatchEvent(
  new FakePointerEvent('pointermove', {
    pointerId: 1,
    pointerType: 'mouse',
    movementX: 20,
    movementY: 0,
    clientX: 420,
    clientY: 300,
  }),
);
const yawBefore = camera.getYaw();
camera.updateFromInput(input);
assert(camera.getYaw() !== yawBefore, 'second frame mouse delta should apply');

// --- Press latch survives 0-step frames (144 Hz style) ---
window.dispatchEvent(new window.KeyboardEvent('keydown', { code: dodgeKey }));
assert(input.wasPressed(dodgeKey), 'dodge should latch on keydown');

input.endFrame(0);
assert(
  input.wasPressed(dodgeKey),
  'dodge press must remain when no fixed step ran',
);

input.endFrame(1);
assert(
  !input.wasPressed(dodgeKey),
  'dodge press clears after a frame with fixed steps',
);

console.log('verify-input-timing: ok');