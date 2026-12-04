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
const BASE = `http://${HOST}:${PORT}/?debug=1`;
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
  hp: number;
  rollRadians: number;
  introBlend: number;
  droneScreens: Array<{ onScreen: boolean }>;
  averageFps: number;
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

async function assertCameraPlayer(page: Page, label: string): Promise<Snapshot> {
  const s = await snap(page);
  assert(
    s.cameraToPlayerDistance >= 2.5 && s.cameraToPlayerDistance <= 12,
    `${label}: camera distance ${s.cameraToPlayerDistance} not in [2.5, 12]`,
  );
  assertThirdPersonFraming(s, label, false);
  return s;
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

    const canvas = page.locator('#game');
    await canvas.click();
    await page.waitForFunction(
      () => document.pointerLockElement instanceof HTMLCanvasElement,
      null,
      { timeout: 12000 },
    );
    await page.waitForTimeout(700);
    const afterLock = await snap(page);
    assert(afterLock.shots === 0, `pointer-lock click fired shots: ${afterLock.shots}`);
    assertThirdPersonFraming(afterLock, '02-after-lock', true);
    await shot(page, '02-after-lock');

    await assertCameraPlayer(page, 'after-lock');

    await page.mouse.move(VIEW_W / 2, VIEW_H / 2);
    const lookSteps = 8;
    for (let i = 1; i <= lookSteps; i++) {
      await page.mouse.move(
        VIEW_W / 2 + Math.round((100 * i) / lookSteps),
        VIEW_H / 2 + Math.round((20 * i) / lookSteps),
      );
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(400);
    const afterLook = await snap(page);
    assert(
      afterLook.cameraPitchDeg >= -60 && afterLook.cameraPitchDeg <= 60,
      `pitch after small look ${afterLook.cameraPitchDeg.toFixed(1)}° out of clamp`,
    );
    await assertCameraPlayer(page, 'after-look');
    await shot(page, '03-after-look');

    const missionView = await snap(page);
    const dronesVisible = missionView.droneScreens.filter((d) => d.onScreen).length;
    const dronesTracked = missionView.droneScreens.length;
    assert(
      dronesVisible >= 1 || dronesTracked >= 1,
      `expected drones in view (onScreen=${dronesVisible}, tracked=${dronesTracked})`,
    );

    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1200);
    await page.keyboard.up('KeyW');
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(900);
    const duringS = await snap(page);
    await page.keyboard.up('KeyS');
    await page.keyboard.down('Space');
    await page.keyboard.down('KeyC');
    await page.waitForTimeout(400);
    await page.keyboard.up('Space');
    await page.keyboard.up('KeyC');
    assertThirdPersonFraming(await snap(page), '04-after-move', false);
    await shot(page, '04-after-move');

    await page.waitForTimeout(5500);
    const grace = await snap(page);
    assert(grace.hp === 100, `hp during grace ${grace.hp}, expected 100`);

    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(700);
    await page.mouse.up({ button: 'left' });
    const afterFire = await snap(page);
    assert(afterFire.shots > afterLock.shots, 'shots should increase while LMB held');
    await shot(page, '05-after-fire');

    await page.waitForTimeout(2000);
    const final = await snap(page);
    console.log(
      `playtest avg fps (swiftshader): ${final.averageFps.toFixed(1)} (during S speed check hp=${duringS.hp})`,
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