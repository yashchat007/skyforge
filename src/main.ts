import RAPIER from '@dimforge/rapier3d-compat';
import { Game } from './core/Game';

async function bootstrap(): Promise<void> {
  await RAPIER.init();
  const canvas = document.querySelector<HTMLCanvasElement>('#game');
  if (!canvas) {
    throw new Error('Canvas #game not found');
  }
  const game = new Game(canvas);
  game.start();
}

bootstrap().catch((err: unknown) => {
  console.error(err);
});