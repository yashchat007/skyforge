/**
 * Real-browser playtest against vite preview build.
 * Run: npm run playtest
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type Page } from 'playwright';

const HOST = '127.0.0.1';
const PORT = 4173 + Math.floor(Math.random() * 200);
const BASE = `http://${HOST}:${PORT}/?debug=1&playtest=1`;
const VIEW_W = 1280;
const VIEW_H = 720;
const SHOTS_DIR = path.join(process.cwd(), 'playtest-shots');

interface Snapshot {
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
  playerScreen: { x: number; y: number } | null;
  pointerLocked: boolean;
  shots: number;
  hits: number;
  enemyShotsFired: number;
  hp: number;
  missionKills: number;
  minDroneHp: number;
  rollRadians: number;
  introBlend: number;
  droneScreens: Array<{ onScreen: boolean }>;
  averageFps: number;
  playerHorizontalSpeed: number;
  moveForwardDot: number;
  nearestDroneDistance: number;
  playerPos: { x: number; y: number; z: number };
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

const LOOK_SENS = 0.0022;
const LUMA_MIN = 25;
const FPS_BASELINE_7G = 39.9;
const FPS_MIN_RATIO = 0.8;

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

function yawDeltaDeg(a: number, b: number): number {
  let d = b - a;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return Math.abs(d);
}

async function waitForHook(page: Page): Promise<void> {
  await page.waitForFunction(() => typeof window.__skyforge !== 'undefined', null, {
    timeout: 45_000,
  });
}

async function snap(page: Page): Promise<Snapshot> {
  return page.evaluate(() => window.__skyforge!.snapshot());
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`) });
}

function assertMarkersScreenAligned(s: Snapshot, label: string): void {
  for (const t of s.markerLabelTransforms) {
    assert(
      !/rotate/i.test(t),
      `${label}: marker label transform must not rotate: "${t}"`,
    );
  }
}

function assertThirdPersonFraming(s: Snapshot, label: string, pitchBand: boolean): void {
  const w = VIEW_W;
  const h = VIEW_H;

  if (pitchBand) {
    assert(
      s.cameraPitchDeg >= -20 && s.cameraPitchDeg <= 5,
      `${label}: camera pitch ${s.cameraPitchDeg.toFixed(1)}° not in [-20, 5]`,
    );
  }

  assert(
    s.cameraHeightAbovePlayer >= 1.0 && s.cameraHeightAbovePlayer <= 3.5,
    `${label}: camera height above player ${s.cameraHeightAbovePlayer.toFixed(2)}m not in [1, 3.5]`,
  );

  assert(s.horizonScreen !== null, `${label}: horizon not projected`);
  assert(
    s.horizonScreen!.x >= 0 &&
      s.horizonScreen!.x <= w &&
      s.horizonScreen!.y >= 0 &&
      s.horizonScreen!.y <= h,
    `${label}: horizon off-screen`,
  );
  assert(
    s.horizonScreen!.y < h * 0.55,
    `${label}: horizon should appear in upper frame (y=${s.horizonScreen!.y.toFixed(0)})`,
  );

  assert(!s.screenCenterInsideSuit, `${label}: crosshair center inside suit bbox`);
  assert(s.playerScreen !== null, `${label}: player not projected`);
  assert(
    s.playerScreen!.x < w * 0.48,
    `${label}: suit should sit left-of-center (x=${s.playerScreen!.x.toFixed(0)})`,
  );
  assert(
    s.playerScreen!.y > h * 0.45,
    `${label}: suit should be in lower half (y=${s.playerScreen!.y.toFixed(0)})`,
  );

  assertMarkersScreenAligned(s, label);
  assert(s.rollRadians < (Math.PI / 180) * 1.1, `${label}: camera roll too high`);
}

let mouseX = VIEW_W / 2;
let mouseY = VIEW_H / 2;

async function relMouse(page: Page, dx: number, dy: number): Promise<void> {
  const steps = Math.max(4, Math.ceil((Math.abs(dx) + Math.abs(dy)) / 48));
  await page.evaluate(
    ({ mx, my, n }) => {
      for (let i = 0; i < n; i++) {
        window.__skyforge!.applyPlaytestRelativeDelta(mx / n, my / n);
      }
      window.__skyforge!.tickLookInput(12);
    },
    { mx: dx, my: dy, n: steps },
  );
  mouseX = Math.max(8, Math.min(VIEW_W - 8, mouseX + dx));
  mouseY = Math.max(8, Math.min(VIEW_H - 8, mouseY + dy));
  await page.waitForTimeout(120);
}

async function mouseMoveRel(
  page: Page,
  dx: number,
  dy: number,
): Promise<{
  pending: { x: number; y: number };
  yawBefore: number;
  yawAfter: number;
  span: { sx: number; ex: number; steps: number };
} | void> {
  const startX = mouseX;
  const startY = mouseY;
  const nx = Math.max(8, Math.min(VIEW_W - 8, startX + dx));
  const ny = Math.max(8, Math.min(VIEW_H - 8, startY + dy));
  const moveDiag = await page.evaluate(
    ({ sx, sy, ex, ey, steps }) => {
      for (let i = 1; i <= steps; i++) {
        const cx = sx + ((ex - sx) * i) / steps;
        const cy = sy + ((ey - sy) * i) / steps;
        window.__skyforge!.applyPlaytestPointerStep(cx, cy);
      }
      const pending = window.__skyforge!.peekLookDelta();
      const yawBefore = window.__skyforge!.snapshot().camYawDeg;
      window.__skyforge!.tickLookInput(12);
      const yawAfter = window.__skyforge!.snapshot().camYawDeg;
      return {
        pending,
        yawBefore,
        yawAfter,
        span: { sx, ex, steps },
      };
    },
    { sx: startX, sy: startY, ex: nx, ey: ny, steps: 14 },
  );
  if (moveDiag.pending.x === 0 && moveDiag.y === 0 && Math.abs(dx) + Math.abs(dy) > 0) {
    throw new Error(
      `mouseMoveRel applied no delta span=${JSON.stringify(moveDiag.span)}`,
    );
  }
  mouseX = nx;
  mouseY = ny;
  await page.waitForTimeout(120);
  return moveDiag;
}

function wrapPi(a: number): number {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

async function setLook(page: Page, yawRad: number, pitchRad: number): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const s = await snap(page);
    const dyaw = wrapPi(yawRad - (s.camYawDeg * Math.PI) / 180);
    const dpitch = pitchRad - (s.inputPitchDeg * Math.PI) / 180;
    if (Math.abs(dyaw) < 0.02 && Math.abs(dpitch) < 0.02) return;
    await relMouse(page, -dyaw / LOOK_SENS, -dpitch / LOOK_SENS);
  }
}

async function assertNoDarkSlab(page: Page, label: string): Promise<void> {
  const cells = await page.evaluate(() => {
    const src = document.querySelector('canvas#game') as HTMLCanvasElement | null;
    if (!src) return [] as number[];
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 4;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [] as number[];
    ctx.drawImage(src, 0, 0, 4, 4);
    const data = ctx.getImageData(0, 0, 4, 4).data;
    const out: number[] = [];
    for (let i = 0; i < 16; i++) {
      const o = i * 4;
      out.push(0.2126 * data[o]! + 0.7152 * data[o + 1]! + 0.0722 * data[o + 2]!);
    }
    return out;
  });
  assert(cells.length === 16, `${label}: luminance grid unreadable`);
  let min = 255;
  for (const v of cells) min = Math.min(min, v);
  assert(
    min >= LUMA_MIN,
    `${label}: dark slab cell luma ${min.toFixed(1)} < ${LUMA_MIN} [${cells.map((v) => v.toFixed(0)).join(',')}]`,
  );
}

async function assertLookPose(page: Page, label: string): Promise<void> {
  const s = await snap(page);
  assert(
    s.inputPitchDeg >= -60.05 && s.inputPitchDeg <= 60.05,
    `${label}: pitch ${s.inputPitchDeg.toFixed(2)}° outside ±60`,
  );
  assert(
    Math.abs(s.rollRadians) < (0.35 * Math.PI) / 180,
    `${label}: camera roll ${((s.rollRadians * 180) / Math.PI).toFixed(3)}°`,
  );
  assert(
    s.suitPitchDeg <= 15.05 && s.suitBankDeg <= 15.05,
    `${label}: suit pitch ${s.suitPitchDeg.toFixed(2)}° bank ${s.suitBankDeg.toFixed(2)}°`,
  );
  await assertNoDarkSlab(page, label);
}

async function armCanvasAim(page: Page): Promise<void> {
  const canvas = page.locator('#game');
  const box = await canvas.boundingBox();
  assert(box !== null, 'canvas bounding box missing');
  mouseX = box.x + box.width / 2;
  mouseY = box.y + box.height / 2;
  await page.mouse.move(mouseX, mouseY);
  await page.mouse.down({ button: 'left' });
  await page.mouse.up({ button: 'left' });
  await page.evaluate(
    ({ x, y }) => window.__skyforge!.seedPlaytestPointer(x, y),
    { x: mouseX, y: mouseY },
  );
}

async function fireClick(page: Page): Promise<void> {
  await page.mouse.up({ button: 'left' });
  await page.waitForTimeout(50);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(320);
  await page.mouse.up({ button: 'left' });
  await page.waitForTimeout(60);
}

async function aimDroneByIndex(page: Page, index: number, steps = 52): Promise<boolean> {
  for (let i = 0; i < steps; i++) {
    const corr = await page.evaluate((idx) => {
      return window.__skyforge!.getAimCorrectionTowardDrone(idx);
    }, index);
    if (corr) {
      await relMouse(page, corr.movementX * 0.95, corr.movementY * 0.95);
    }
    await page.waitForTimeout(36);
    const on = await page.evaluate((idx) => {
      return window.__skyforge!.getDroneIndexInCrosshair() === idx;
    }, index);
    if (on) return true;
  }
  return false;
}

async function run(): Promise<void> {
  await rm(SHOTS_DIR, { recursive: true, force: true });
  await mkdir(SHOTS_DIR, { recursive: true });

  let preview: ChildProcess | null = null;
  try {
    await new Promise<void>((resolve, reject) => {
      const build = spawn('npm', ['run', 'build'], {
        cwd: process.cwd(),
        stdio: 'inherit',
        shell: true,
      });
      build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('build failed'))));
    });

    preview = spawn(
      'npx',
      ['vite', 'preview', '--host', HOST, '--port', String(PORT), '--strictPort'],
      { cwd: process.cwd(), stdio: 'pipe', shell: true },
    );
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('preview timeout')), 30_000);
      preview!.stdout?.on('data', (buf: Buffer) => {
        if (buf.toString().includes('Local:')) {
          clearTimeout(timer);
          resolve();
        }
      });
      preview!.stderr?.on('data', (buf: Buffer) => {
        process.stderr.write(buf);
      });
      preview!.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`preview exited ${code}`));
      });
    });

    const browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--ignore-gpu-blocklist',
        '--disable-dev-shm-usage',
      ],
    });
    const page = await browser.newPage({ viewport: { width: VIEW_W, height: VIEW_H } });
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await waitForHook(page);

    await page.click('button:has-text("Begin")');
    await page.waitForTimeout(introDoneMs());
    const at01 = await snap(page);
    assertThirdPersonFraming(at01, '01-after-begin', true);
  const carrierFill = await page.evaluate(() =>
    window.__skyforge!.centerNonSkyFraction(),
  );
    assert(
      carrierFill >= 0.28,
      `carrier silhouette too small in frame (non-sky center ${(carrierFill * 100).toFixed(0)}%)`,
    );
    await shot(page, '01-after-begin');
    await shot(page, 'carrier-silhouette-begin');
    await page.evaluate(() => window.__skyforge!.snapViewToCarrierFeature('runway'));
    await page.waitForTimeout(200);
    await shot(page, 'carrier-runway');
    await page.evaluate(() => window.__skyforge!.snapViewToCarrierFeature('island'));
    await page.waitForTimeout(200);
    await shot(page, 'carrier-island');
    await page.evaluate(() => window.__skyforge!.snapViewToCarrierFeature('rotor'));
    await page.waitForTimeout(200);
    await shot(page, 'carrier-rotor');

    assert(at01.glowSpriteTransparent, 'drone glow sprite must be transparent');
    assert(at01.glowSpriteHasMap, 'drone glow sprite must use radial map');

    const beforeLockShots = at01.shots;
    await armCanvasAim(page);
    await page.waitForFunction(() => window.__skyforge!.isLookInputReady());
    await page.waitForTimeout(200);
    await mouseMoveRel(page, 40, 12);
    await page.waitForTimeout(120);
    const lum = await page.evaluate(() =>
      window.__skyforge!.bottomQuarterMeanLuminance(),
    );
    assert(
      lum >= 42,
      `bottom-quarter luminance too dark after first look (${lum.toFixed(1)})`,
    );
    await shot(page, '02-first-look');

    const yaw0 = (await snap(page)).camYawDeg;
    const pitch0 = (await snap(page)).inputPitchDeg;
    await mouseMoveRel(page, 200, 0);
    await page.waitForTimeout(150);
    const afterMouseX = await snap(page);
    const dyaw = yawDeltaDeg(yaw0, afterMouseX.camYawDeg);
    assert(
      dyaw >= 20,
      `client mouse yaw Δ ${dyaw.toFixed(1)}° < 20° (yaw ${yaw0.toFixed(1)}→${afterMouseX.camYawDeg.toFixed(1)})`,
    );
    assert(
      afterMouseX.suitBankDeg <= 2.05 && afterMouseX.suitPitchDeg <= 2.05,
      `suit tilt during look bank=${afterMouseX.suitBankDeg.toFixed(2)} pitch=${afterMouseX.suitPitchDeg.toFixed(2)}`,
    );
    const yawSens0 = (await snap(page)).camYawDeg;
    await mouseMoveRel(page, 100, 0);
    await page.waitForTimeout(150);
    const afterSens = await snap(page);
    const dyawSens = yawDeltaDeg(yawSens0, afterSens.camYawDeg);
    assert(
      dyawSens >= 11.1 && dyawSens <= 14.1,
      `100px yaw sensitivity ${dyawSens.toFixed(2)}° not in 12.6° ± 1.5°`,
    );

    const convErr = await page.evaluate(() =>
      window.__skyforge!.measureAimConvergence30m(),
    );
    assert(
      convErr <= 1.5,
      `crosshair convergence error ${convErr.toFixed(2)}m > 1.5m at 30m`,
    );

    await mouseMoveRel(page, 0, 100);
    await page.waitForTimeout(150);
    const afterMouseY = await snap(page);
    const dpitch = Math.abs(afterMouseY.inputPitchDeg - pitch0);
    assert(dpitch >= 10, `client mouse pitch Δ ${dpitch.toFixed(1)}° < 10°`);
    assert(
      afterMouseY.suitBankDeg <= 2.05 && afterMouseY.suitPitchDeg <= 2.05,
      `suit tilt after pitch look`,
    );

    const yawRel0 = (await snap(page)).camYawDeg;
    await relMouse(page, 200, 0);
    await page.waitForTimeout(120);
    for (let f = 0; f < 8; f++) {
      await page.waitForTimeout(40);
    }
    const afterRelX = await snap(page);
    assert(
      yawDeltaDeg(yawRel0, afterRelX.camYawDeg) >= 20,
      `movementX yaw Δ ${yawDeltaDeg(yawRel0, afterRelX.camYawDeg).toFixed(1)}° < 20°`,
    );
    assert(
      afterRelX.suitBankDeg <= 2.05 && afterRelX.suitPitchDeg <= 2.05,
      `suit tilt during movementX look`,
    );

    const hitsBeforeFirst = (await snap(page)).hits;
    for (let w = 0; w < 25; w++) {
      const s = await snap(page);
      if (s.nearestDroneDistance >= 18 && s.nearestDroneDistance <= 42) break;
      await page.waitForTimeout(300);
    }
    const firstTarget = await page.evaluate(() => {
      const t = window.__skyforge!.getClosestDroneAim();
      return t?.alive ? t.index : 0;
    });
    await page.mouse.up({ button: 'left' });
    await page.mouse.down({ button: 'left' });
    await page.mouse.up({ button: 'left' });
    await page.mouse.down({ button: 'left' });
    let afterFirstShot = await snap(page);
    for (let attempt = 0; attempt < 4; attempt++) {
      await aimDroneByIndex(page, firstTarget, 72);
      await page.waitForTimeout(220);
      for (let f = 0; f < 3; f++) {
        await fireClick(page);
        await page.waitForTimeout(180);
        afterFirstShot = await snap(page);
        if (afterFirstShot.hits > hitsBeforeFirst) break;
      }
      if (afterFirstShot.hits > hitsBeforeFirst) break;
      await page.waitForTimeout(400);
    }
    assert(
      afterFirstShot.hits > hitsBeforeFirst,
      `first aimed shot missed (hits ${hitsBeforeFirst} -> ${afterFirstShot.hits})`,
    );

    await shot(page, '02-after-lock');

    await page.mouse.down({ button: 'left' });
    let pitchedDown = (await snap(page)).inputPitchDeg;
    for (let i = 0; i < 70; i++) {
      await relMouse(page, 0, 9);
      await page.waitForTimeout(22);
      pitchedDown = (await snap(page)).inputPitchDeg;
      if (pitchedDown <= -24) break;
    }
    assert(
      pitchedDown <= -20 && pitchedDown >= -55,
      `expected downward pitch extreme (got ${pitchedDown.toFixed(1)}°)`,
    );
    let pitchRecovered = pitchedDown;
    for (let i = 0; i < 12; i++) {
      await relMouse(page, 0, -10);
      await page.waitForTimeout(22);
      pitchRecovered = (await snap(page)).inputPitchDeg;
      if (Math.abs(pitchRecovered) <= 15) break;
    }
    assert(
      pitchRecovered > pitchedDown + 6,
      `pitch stuck at extreme (${pitchedDown.toFixed(1)}° -> ${pitchRecovered.toFixed(1)}°)`,
    );
    assert(
      Math.abs(pitchRecovered) <= 15.01,
      `pitch recovery failed (${pitchRecovered.toFixed(2)}°, wanted within 15° of level)`,
    );
    await page.mouse.up({ button: 'left' });

    await page.evaluate(() => {
      window.__skyforge!.playtestTeleport(-34, 26, -55);
    });
    await page.waitForTimeout(300);

    const pitches = [(-20 * Math.PI) / 180, 0, (30 * Math.PI) / 180];
    for (const pitch of pitches) {
      for (let step = 0; step < 12; step++) {
        const yaw = (step * 30 * Math.PI) / 180;
        await setLook(page, yaw, pitch);
        const tag = `yaw${step * 30}-pitch${Math.round((pitch * 180) / Math.PI)}`;
        await assertLookPose(page, tag);
      }
    }
    await page.evaluate(() => {
      window.__skyforge!.applyPlaytestRelativeDelta(4500, 0);
      window.__skyforge!.applyPlaytestRelativeDelta(-9000, 2200);
      window.__skyforge!.applyPlaytestRelativeDelta(0, 6000);
      window.__skyforge!.applyPlaytestRelativeDelta(0, -12000);
      window.__skyforge!.tickLookInput(4);
    });
    await assertLookPose(page, 'extreme-mouse');
    await setLook(page, Math.PI, (-11 * Math.PI) / 180);

    const onDeck = await page.evaluate(() => window.__skyforge!.playtestDescendOntoDeck());
    assert(onDeck, 'player did not land/hover on carrier deck');
    await shot(page, 'carrier-deck-landing');

    const pushIds = ['island-tier-1', 'rotor-0', 'deck'];
    for (const id of pushIds) {
      const push = await page.evaluate((cid) => {
        return window.__skyforge!.playtestPushCarrier(cid);
      }, id);
      assert(!push.penetrated, `penetrated carrier collider "${id}" while pushing`);
    }

    await page.evaluate(() => {
      window.__skyforge!.playtestTeleport(0, 14, 128);
    });
    await page.waitForTimeout(400);

    await page.waitForTimeout(2000);
    const duringGrace = await snap(page);
    if (duringGrace.combatGraceActive) {
      assert(duringGrace.hp >= 95, `hp during grace ${duringGrace.hp}`);
    }
    if (duringGrace.combatGraceActive) {
      assert(duringGrace.enemyShotsFired === 0, 'enemy shots during grace');
    }
    if (duringGrace.combatGraceActive) {
      assert(duringGrace.attackTokenCount === 0, 'attack tokens during grace');
    }

    let maxAttackTokens = 0;
    let maxAttackEngaged = 0;
    for (let t = 0; t < 30 && (await snap(page)).combatGraceActive; t++) {
      const g = await snap(page);
      assert(g.enemyShotsFired === 0, 'enemy fired before grace ended');
      if (g.combatGraceActive) {
        assert(g.attackTokenCount === 0, 'tokens issued during grace');
      }
      await page.waitForTimeout(250);
    }

    await page.mouse.up({ button: 'left' });
    await page.keyboard.up('KeyW');
    await page.keyboard.up('KeyS');
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyD');
    await page.keyboard.up('ShiftLeft');
    await page.click('#game', { position: { x: VIEW_W / 2, y: VIEW_H / 2 } });
    await page.waitForTimeout(400);

    await page.keyboard.down('KeyW');
    await page.waitForTimeout(2600);
    const wMove = await snap(page);
    await page.keyboard.up('KeyW');
    assert(
      wMove.playerHorizontalSpeed >= 8.5,
      `W speed ${wMove.playerHorizontalSpeed.toFixed(1)} < 8.5 m/s`,
    );
    assert(
      wMove.moveForwardDot > 0.78,
      `W not along camera forward (dot=${wMove.moveForwardDot.toFixed(2)})`,
    );
    assert(
      wMove.cameraToPlayerDistance >= 2.5 && wMove.cameraToPlayerDistance <= 12,
      `camera distance during W ${wMove.cameraToPlayerDistance.toFixed(1)}`,
    );
    assert(wMove.suitScreenBBox !== null, 'suit bbox missing during W');
    assert(wMove.playerScreen !== null, 'suit not on screen during W');
    await shot(page, '03-w-moving');

    await page.keyboard.down('KeyS');
    await page.waitForTimeout(2000);
    const sMove = await snap(page);
    await page.keyboard.up('KeyS');
    assert(
      sMove.moveForwardDot < -0.78,
      `S not toward camera (dot=${sMove.moveForwardDot.toFixed(2)})`,
    );

    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1100);
    const cruiseW = (await snap(page)).playerHorizontalSpeed;
    await page.keyboard.up('KeyW');
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1100);
    const boostW = (await snap(page)).playerHorizontalSpeed;
    await page.keyboard.up('KeyW');
    await page.keyboard.up('ShiftLeft');
    assert(boostW > cruiseW, `boost ${boostW.toFixed(1)} not > cruise ${cruiseW.toFixed(1)}`);

    await page.keyboard.down('KeyC');
    await page.waitForTimeout(1800);
    await page.keyboard.up('KeyC');
    await page.waitForTimeout(400);

    for (let w = 0; w < 20; w++) {
      const s = await snap(page);
      if (s.nearestDroneDistance >= 18 && s.nearestDroneDistance <= 45) break;
      await page.waitForTimeout(350);
    }
    const dist30 = (await snap(page)).nearestDroneDistance;
    assert(
      dist30 >= 6 && dist30 <= 48,
      `no drone in hit-test range (nearest=${dist30.toFixed(0)}m)`,
    );
    let totalHits30 = 0;
    let dist30snap = dist30;
    let totalShots30 = 0;
    let hitMarkerSeen = false;
    for (let attempt = 0; attempt < 2 && totalHits30 < 3; attempt++) {
      const targetDrone = await page.evaluate(() => {
        const t = window.__skyforge!.getClosestDroneAim();
        return t?.alive ? t.index : 0;
      });
      const before30 = await snap(page);
      const hitsBefore30 = before30.hits;
      const shotsBefore30 = before30.shots;
      await page.mouse.up({ button: 'left' });
      await page.mouse.down({ button: 'left' });
      await page.mouse.up({ button: 'left' });
      await page.mouse.down({ button: 'left' });
      const aimed30 = await aimDroneByIndex(page, targetDrone, 80);
      assert(aimed30, `could not aim at drone ${targetDrone} for hit test`);
      await page.waitForTimeout(450);
      if (attempt === 0) {
        await shot(page, '07-crosshair-on-drone');
      }
      let savedHitFx = false;
      for (let c = 0; c < 12; c++) {
        await aimDroneByIndex(page, targetDrone, 12);
        await page.mouse.up({ button: 'left' });
        await page.mouse.down({ button: 'left' });
        for (let p = 0; p < 14; p++) {
          await page.waitForTimeout(30);
          const mid = await snap(page);
          const landedNow = mid.hits - hitsBefore30;
          if (!savedHitFx && landedNow >= 1) {
            let markVisible = mid.crosshairHitMarkActive;
            for (let m = 0; !markVisible && m < 4; m++) {
              await page.waitForTimeout(25);
              markVisible = (await snap(page)).crosshairHitMarkActive;
            }
            assert(markVisible, 'hit marker not visible within 100ms of hit');
            hitMarkerSeen = true;
            await shot(page, 'hit-marker');
            await shot(page, 'impact-spark');
            savedHitFx = true;
          }
          if (landedNow >= 3) break;
        }
        await page.mouse.up({ button: 'left' });
        if ((await snap(page)).hits - hitsBefore30 >= 3) break;
      }
      const afterAttempt = await snap(page);
      dist30snap = afterAttempt.nearestDroneDistance;
      totalShots30 += afterAttempt.shots - shotsBefore30;
      totalHits30 += afterAttempt.hits - hitsBefore30;
    }
    assert(
      totalHits30 >= 3,
      `expected >=3 hits (got ${totalHits30} at ${dist30snap.toFixed(0)}m)`,
    );
    assert(hitMarkerSeen, 'hit marker never shown during 30m hits');
    if (totalShots30 > 0) {
      assert(
        totalHits30 / totalShots30 >= 0.25,
        `30m hit ratio ${((100 * totalHits30) / totalShots30).toFixed(0)}% < 25% (${totalHits30}/${totalShots30})`,
      );
    }
    await shot(page, '08-hit-marker');

    for (let t = 0; t < 600; t++) {
      const s = await snap(page);
      maxAttackTokens = Math.max(maxAttackTokens, s.attackTokenCount);
      maxAttackEngaged = Math.max(maxAttackEngaged, s.attackEngagedCount);
      assert(s.attackTokenCount <= 2, `attack tokens ${s.attackTokenCount} > 2`);
      assert(
        s.attackEngagedCount <= 2,
        `ATTACK engaged ${s.attackEngagedCount} > 2`,
      );
      await page.waitForTimeout(100);
    }
    assert(maxAttackEngaged <= 2, `max ATTACK engaged ${maxAttackEngaged} > 2`);

    const hpStrafeStart = (await snap(page)).hp;
    let sawDamageFlash = false;
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyA');
    for (let tick = 0; tick < 150; tick++) {
      await page.waitForTimeout(100);
      const mid = await snap(page);
      if (mid.hp < hpStrafeStart - 0.2) {
        sawDamageFlash = await page.evaluate(() =>
          window.__skyforge!.isDamageFlashVisible(),
        );
        if (sawDamageFlash) {
          await shot(page, 'damage-flash');
          break;
        }
      }
    }
    await page.keyboard.up('KeyA');
    await page.keyboard.down('KeyD');
    for (let tick = 0; tick < 150 && !sawDamageFlash; tick++) {
      await page.waitForTimeout(100);
      const mid = await snap(page);
      if (mid.hp < hpStrafeStart - 0.2) {
        sawDamageFlash = await page.evaluate(() =>
          window.__skyforge!.isDamageFlashVisible(),
        );
        if (sawDamageFlash) {
          await shot(page, 'damage-flash');
          break;
        }
      }
    }
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    const hpStrafeEnd = (await snap(page)).hp;
    if (hpStrafeStart - hpStrafeEnd > 0.5) {
      assert(sawDamageFlash, 'damage flash did not fire when HP dropped during strafe');
    }
    assert(
      hpStrafeStart - hpStrafeEnd <= 30,
      `active strafe lost ${(hpStrafeStart - hpStrafeEnd).toFixed(0)} HP in 30s (>${30})`,
    );

    const afterIdle = await snap(page);
    assert(afterIdle.hp > 0, `idle player died during combat stress (hp=${afterIdle.hp})`);
    assert(maxAttackTokens <= 2, `max attackers ${maxAttackTokens} > 2`);

    await mouseMoveRel(page, 80, 24);
    await page.waitForTimeout(200);
    const afterLook = await snap(page);
    assert(
      afterLook.cameraToPlayerDistance >= 2.2 && afterLook.cameraToPlayerDistance <= 12,
      `camera distance after look ${afterLook.cameraToPlayerDistance}`,
    );
    assert(!afterLook.screenCenterInsideSuit, 'crosshair on suit after look');
    assertMarkersScreenAligned(afterLook, '04-after-look');
    await shot(page, '04-after-look');

    await page.evaluate(() => {
      window.__skyforge!.playtestTeleport(0, 12, 108);
    });
    await page.waitForTimeout(800);

    let engaged = false;
    for (let t = 0; t < 45; t++) {
      const s = await snap(page);
      if (s.nearestDroneDistance <= 35 && s.enemyShotsFired >= 1) {
        engaged = true;
        break;
      }
      await page.waitForTimeout(500);
    }
    assert(engaged, 'no drone within 35m and enemy fire within 15s after grace');

    await page.keyboard.down('KeyW');
    await page.mouse.down({ button: 'left' });
    let killsBeforeAll = (await snap(page)).missionKills;
    for (let round = 0; round < 36 && (await snap(page)).missionKills < 5; round++) {
      const s = await snap(page);
      maxAttackTokens = Math.max(maxAttackTokens, s.attackTokenCount);
      assert(s.attackTokenCount <= 2, `attackers ${s.attackTokenCount} > 2 during kill spree`);
      const target = await page.evaluate(() => {
        const t = window.__skyforge!.getClosestDroneAim();
        return t?.alive ? t.index : -1;
      });
      if (target < 0) break;
      const killsStart = (await snap(page)).missionKills;
      await aimDroneByIndex(page, target, 60);
      let savedKill = false;
      for (let burst = 0; burst < 10 && !savedKill; burst++) {
        await aimDroneByIndex(page, target, 6);
        await page.mouse.up({ button: 'left' });
        await page.mouse.down({ button: 'left' });
        for (let p = 0; p < 14; p++) {
          await page.waitForTimeout(30);
          const killsMid = (await snap(page)).missionKills;
          if (killsMid > killsStart) {
            await shot(page, 'kill-explosion');
            savedKill = true;
            break;
          }
        }
        await page.mouse.up({ button: 'left' });
      }
      const killsNow = (await snap(page)).missionKills;
      if (killsNow > killsBeforeAll) {
        for (let k = killsBeforeAll + 1; k <= killsNow; k++) {
          await shot(page, k <= 3 ? `05-kill-pop-${k}` : `05-kill-pop-${k}`);
        }
        killsBeforeAll = killsNow;
      } else if (killsNow === killsStart) {
        await page.waitForTimeout(300);
      }
    }
    await page.keyboard.up('KeyW');
    await page.mouse.up({ button: 'left' });
    const afterAllKills = await snap(page);
    assert(
      afterAllKills.missionKills >= 5,
      `expected 5 drone kills (got ${afterAllKills.missionKills})`,
    );
    await shot(page, '05-drone-hit');
    await page.waitForTimeout(400);
    await shot(page, '05b-drone-explosion');

    await page.waitForTimeout(1200);
    const final = await snap(page);
    assert(
      final.sampleSeconds >= 60,
      `standoff sample window ${final.sampleSeconds.toFixed(1)}s < 60s`,
    );
    assert(
      final.minLivingDroneDistance >= 12,
      `living drone within 12m (min ${final.minLivingDroneDistance.toFixed(2)}m)`,
    );
    assert(final.maxFrameMs < 400, `long hitch ${final.maxFrameMs.toFixed(0)}ms`);
    assert(
      final.averageFps >= FPS_BASELINE_7G * FPS_MIN_RATIO,
      `avg fps ${final.averageFps.toFixed(1)} < ${(FPS_BASELINE_7G * FPS_MIN_RATIO).toFixed(1)} (80% of 7g baseline)`,
    );
    const dronesInGeo = await page.evaluate(() =>
      window.__skyforge!.dronesInsideCarrierColliders(),
    );
    assert(dronesInGeo === 0, `${dronesInGeo} drones inside carrier colliders`);

    const voidDead = await page.evaluate(() => window.__skyforge!.probeVoidFall());
    assert(voidDead, 'void fall below cloud layer did not trigger player death');
    console.log(
      `playtest avg fps: ${final.averageFps.toFixed(1)} min fps: ${final.minFps.toFixed(1)} maxFrameMs: ${final.maxFrameMs.toFixed(0)} nearestDrone=${final.nearestDroneDistance.toFixed(0)}m minLiving=${final.minLivingDroneDistance.toFixed(1)}m`,
    );
    await shot(page, '06-final');
    await browser.close();
    console.log(
      'playtest assertions: carrier-silhouette ok, deck-landing ok, carrier-push ok, void-death ok, look-luminance ok, mouse-yaw-pitch ok, movementX ok, first-shot ok, attack-cap ok, strafe-hp ok, pitch-recovery ok, view-sweep pitch/roll/suit/luma ok, 30m-hits>=3 ok, standoff>=12m ok, mission-kills=5 ok, ' +
        `fps avg=${final.averageFps.toFixed(1)} min=${final.minFps.toFixed(1)}`,
    );
    console.log('playtest: ok');
    process.exit(0);
  } finally {
    if (preview?.pid) {
      try {
        process.kill(-preview.pid, 'SIGKILL');
      } catch {
        preview.kill('SIGKILL');
      }
    }
  }
}

function introDoneMs(): number {
  return 3600;
}

run().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});