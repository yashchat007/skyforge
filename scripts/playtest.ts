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
  combatGraceActive: boolean;
  glowSpriteTransparent: boolean;
  glowSpriteHasMap: boolean;
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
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

async function armCanvasAim(page: Page): Promise<void> {
  const canvas = page.locator('#game');
  const box = await canvas.boundingBox();
  assert(box !== null, 'canvas bounding box missing');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'left' });
  await page.mouse.up({ button: 'left' });
}

async function nudgeAimTowardClosest(page: Page): Promise<void> {
  await page.evaluate(() => {
    const corr = window.__skyforge!.getAimCorrectionTowardClosest();
    if (!corr) return;
    document.dispatchEvent(
      new MouseEvent('mousemove', {
        movementX: corr.movementX,
        movementY: corr.movementY,
        bubbles: true,
      }),
    );
  });
}

async function aimAtClosestDrone(page: Page, maxIter = 24): Promise<number> {
  let index = 0;
  for (let i = 0; i < maxIter; i++) {
    const t = await page.evaluate(() => window.__skyforge!.getClosestDroneAim());
    if (!t || !t.alive) break;
    index = t.index;
    const dx = t.x - VIEW_W / 2;
    const dy = t.y - VIEW_H / 2;
    if (Math.hypot(dx, dy) < 22) return index;
    await nudgeAimTowardClosest(page);
    const step = 36;
    await page.mouse.move(
      VIEW_W / 2 + Math.max(-step, Math.min(step, dx)),
      VIEW_H / 2 + Math.max(-step, Math.min(step, dy)),
    );
    await page.waitForTimeout(45);
  }
  return index;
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
    await shot(page, '01-after-begin');

    assert(at01.glowSpriteTransparent, 'drone glow sprite must be transparent');
    assert(at01.glowSpriteHasMap, 'drone glow sprite must use radial map');

    const beforeLockShots = at01.shots;
    await armCanvasAim(page);
    await page.waitForTimeout(500);
    const afterLock = await snap(page);
    assert(
      afterLock.shots === beforeLockShots,
      `aim arm click fired shots: ${afterLock.shots} (was ${beforeLockShots})`,
    );
    assertThirdPersonFraming(afterLock, '02-after-lock', true);
    await shot(page, '02-after-lock');

    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(250);
    const heldWithoutArm = await snap(page);
    await page.mouse.up({ button: 'left' });
    assert(
      heldWithoutArm.shots === beforeLockShots,
      'held LMB before arm should not fire',
    );

    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(400);
    await page.mouse.up({ button: 'left' });
    const afterArmFire = await snap(page);
    assert(
      afterArmFire.shots > beforeLockShots,
      'fresh mousedown after arm should fire',
    );

    await page.waitForTimeout(2000);
    const duringGrace = await snap(page);
    assert(duringGrace.hp === 100, `hp during grace ${duringGrace.hp}`);
    assert(duringGrace.combatGraceActive, 'expected combat grace window');
    assert(duringGrace.enemyShotsFired === 0, 'enemy shots during grace');
    assert(duringGrace.attackTokenCount === 0, 'attack tokens during grace');

    let maxAttackTokens = 0;
    for (let t = 0; t < 30 && (await snap(page)).combatGraceActive; t++) {
      const g = await snap(page);
      assert(g.enemyShotsFired === 0, 'enemy fired before grace ended');
      assert(g.attackTokenCount === 0, 'tokens issued during grace');
      await page.waitForTimeout(250);
    }

    for (let t = 0; t < 90; t++) {
      const s = await snap(page);
      maxAttackTokens = Math.max(maxAttackTokens, s.attackTokenCount);
      assert(s.attackTokenCount <= 2, `attackers ${s.attackTokenCount} > 2`);
      await page.waitForTimeout(500);
    }
    const afterIdle = await snap(page);
    assert(afterIdle.hp > 0, `idle player died within 45s (hp=${afterIdle.hp})`);
    assert(maxAttackTokens <= 2, `max attackers ${maxAttackTokens} > 2`);

    await page.keyboard.up('KeyW');
    await page.keyboard.up('KeyS');
    await page.keyboard.up('ShiftLeft');
    await page.waitForTimeout(300);

    await page.keyboard.down('KeyW');
    await page.waitForTimeout(2000);
    const wMove = await snap(page);
    await page.keyboard.up('KeyW');
    assert(
      wMove.playerHorizontalSpeed >= 9,
      `W speed ${wMove.playerHorizontalSpeed.toFixed(1)} < 9 m/s`,
    );
    assert(
      wMove.moveForwardDot > 0.9,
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
      sMove.moveForwardDot < -0.9,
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
    await page.waitForTimeout(600);

    await page.mouse.move(VIEW_W / 2, VIEW_H / 2);
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(
        VIEW_W / 2 + Math.round((100 * i) / 8),
        VIEW_H / 2 + Math.round((20 * i) / 8),
      );
      await page.waitForTimeout(40);
    }
    const afterLook = await snap(page);
    assert(
      afterLook.cameraToPlayerDistance >= 2.5 && afterLook.cameraToPlayerDistance <= 12,
      `camera distance after look ${afterLook.cameraToPlayerDistance}`,
    );
    assert(!afterLook.screenCenterInsideSuit, 'crosshair on suit after look');
    assertMarkersScreenAligned(afterLook, '04-after-look');
    await shot(page, '04-after-look');

    let engaged = false;
    for (let t = 0; t < 30; t++) {
      const s = await snap(page);
      if (s.nearestDroneDistance <= 35 && s.enemyShotsFired >= 1) {
        engaged = true;
        break;
      }
      await page.waitForTimeout(500);
    }
    assert(engaged, 'no drone within 35m and enemy fire within 15s after grace');

    const canvas = page.locator('#game');
    const box = await canvas.boundingBox();
    assert(box !== null, 'canvas missing for kill aim');
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'left' });

    const aimIndex = 0;
    const hits0 = (await snap(page)).hits;
    for (let aim = 0; aim < 55; aim++) {
      await page.evaluate((idx) => {
        const corr = window.__skyforge!.getAimCorrectionTowardDrone(idx);
        if (!corr) return;
        document.dispatchEvent(
          new MouseEvent('mousemove', {
            movementX: corr.movementX,
            movementY: corr.movementY,
            bubbles: true,
          }),
        );
      }, aimIndex);
      const pos = await page.evaluate((idx) => {
        return window.__skyforge!.getDroneScreenPosition(idx);
      }, aimIndex);
      if (pos) {
        await page.mouse.move(
          cx + (pos.x - VIEW_W / 2) * 0.2,
          cy + (pos.y - VIEW_H / 2) * 0.2,
        );
      }
      await page.waitForTimeout(45);
      const onTarget = await page.evaluate((idx) => {
        return window.__skyforge!.getDroneIndexInCrosshair() === idx;
      }, aimIndex);
      if (onTarget) break;
    }
    const onDrone = await page.evaluate((idx) => {
      return window.__skyforge!.getDroneIndexInCrosshair() === idx;
    }, aimIndex);
    assert(onDrone, `crosshair not on drone ${aimIndex} after mouse aim`);

    await page.mouse.down({ button: 'left' });
    let afterKill = await snap(page);
    for (let t = 0; t < 50; t++) {
      await page.waitForTimeout(180);
      afterKill = await snap(page);
      maxAttackTokens = Math.max(maxAttackTokens, afterKill.attackTokenCount);
      if (afterKill.missionKills >= 1) break;
      const pos = await page.evaluate((idx) => {
        return window.__skyforge!.getDroneScreenPosition(idx);
      }, aimIndex);
      if (pos) {
        await page.mouse.move(
          VIEW_W / 2 + (pos.x - VIEW_W / 2) * 0.35,
          VIEW_H / 2 + (pos.y - VIEW_H / 2) * 0.35,
        );
      }
    }
    await page.mouse.up({ button: 'left' });

    assert(
      afterKill.hits > hits0,
      `expected player hits landed (got ${afterKill.hits}, was ${hits0})`,
    );
    assert(
      afterKill.missionKills >= 1,
      `drone ${aimIndex} not killed (kills=${afterKill.missionKills}, hits=${afterKill.hits}, minHp=${afterKill.minDroneHp})`,
    );
    assert(maxAttackTokens <= 2, `max attackers during combat ${maxAttackTokens}`);
    await shot(page, '05-drone-hit');

    await page.waitForTimeout(800);
    await shot(page, '05b-drone-explosion');

    await page.waitForTimeout(1200);
    const final = await snap(page);
    console.log(
      `playtest avg fps: ${final.averageFps.toFixed(1)} nearestDrone=${final.nearestDroneDistance.toFixed(0)}m`,
    );
    await shot(page, '06-final');
    await browser.close();
    console.log('playtest: ok');
  } finally {
    preview?.kill('SIGTERM');
  }
}

function introDoneMs(): number {
  return 3400;
}

run().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});