import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';

async function bootstrap(): Promise<void> {
  await RAPIER.init();
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) {
    throw new Error('Canvas #game not found');
  }
  const game = new Game(canvas);
  const params = new URLSearchParams(window.location.search);
  if (
    params.has('debug') ||
    import.meta.env.MODE === 'development' ||
    import.meta.env.MODE === 'preview' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1'
  ) {
    game.enablePlaytestHook();
  }
  game.start();
}

bootstrap().catch((err: unknown) => {
  console.error(err);
});