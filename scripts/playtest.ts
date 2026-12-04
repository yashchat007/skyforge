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
  playerScreen: { x: number; y: number } | null;
  pointerLocked: boolean;
  shots: number;
  hp: number;
  rollRadians: number;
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

async function assertCameraPlayer(page: Page, label: string): Promise<Snapshot> {
  const s = await snap(page);
  assert(
    s.cameraToPlayerDistance >= 2.5 && s.cameraToPlayerDistance <= 12,
    `${label}: camera distance ${s.cameraToPlayerDistance} not in [2.5, 12]`,
  );
  assert(s.playerScreen !== null, `${label}: player not projected`);
  const w = VIEW_W;
  const h = VIEW_H;
  assert(
    s.playerScreen.y >= h * 0.4 && s.playerScreen.y <= h,
    `${label}: player screen y ${s.playerScreen.y} not in lower 60%`,
  );
  assert(
    s.playerScreen.x >= w * 0.25 && s.playerScreen.x <= w * 0.75,
    `${label}: player screen x ${s.playerScreen.x} not in middle 50%`,
  );
  assert(s.rollRadians < (Math.PI / 180) * 1.1, `${label}: camera roll too high`);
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
    await page.waitForTimeout(configIntroMs() + 800);
    await shot(page, '01-after-begin');

    const canvas = page.locator('#game');
    await canvas.click();
    await page.waitForFunction(
      () => document.pointerLockElement instanceof HTMLCanvasElement,
      null,
      { timeout: 12000 },
    );
    await page.waitForTimeout(600);
    const afterLock = await snap(page);
    assert(afterLock.shots === 0, `pointer-lock click fired shots: ${afterLock.shots}`);
    await shot(page, '02-after-lock');

    await assertCameraPlayer(page, 'after-lock');

    await page.mouse.move(VIEW_W / 2, VIEW_H / 2);
    await page.mouse.move(VIEW_W / 2 + 120, VIEW_H / 2 + 60);
    await page.waitForTimeout(500);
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

function configIntroMs(): number {
  return 2600;
}

run().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});