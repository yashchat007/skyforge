import * as THREE from 'three';
import { config } from '../config';
import { DebugHud } from '../debug/DebugHud';
import { FollowCamera } from '../camera/FollowCamera';
import { Player } from '../entities/Player';
import { TargetDummyManager } from '../entities/TargetDummy';
import { Physics } from '../physics/Physics';
import { Arena } from '../world/Arena';
import { Input } from './Input';
import { HitRegistry } from '../combat/HitRegistry';
import { ProjectilePool } from '../combat/Projectile';
import { Repulsor } from '../combat/Repulsor';
import { ImpactFx } from '../fx/ImpactFx';
import { Crosshair } from '../ui/Crosshair';

const fixedDt = 1 / config.physics.fixedHz;
const maxFrameDt = config.physics.maxFrameDt;

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly physics: Physics;
  private readonly input: Input;
  private readonly player: Player;
  private readonly camera: FollowCamera;
  private readonly hud: DebugHud;
  private readonly arena: Arena;
  private readonly registry: HitRegistry;
  private readonly impactFx: ImpactFx;
  private readonly projectiles: ProjectilePool;
  private readonly repulsor: Repulsor;
  private readonly dummies: TargetDummyManager;
  private readonly crosshair: Crosshair;
  private accumulator = 0;
  private lastTime = 0;
  private running = false;
  private rafId = 0;

  private readonly canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: config.renderer.antialias,
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, config.renderer.maxPixelRatio),
    );
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = config.renderer.toneMappingExposure;

    this.scene = new THREE.Scene();
    this.physics = new Physics();
    this.registry = new HitRegistry();
    this.input = new Input(this.canvas);
    this.arena = new Arena(this.scene, this.physics);
    this.player = new Player(this.physics, this.scene);
    this.dummies = new TargetDummyManager(
      this.scene,
      this.physics,
      this.registry,
    );
    this.impactFx = new ImpactFx(this.scene);
    this.projectiles = new ProjectilePool(
      this.scene,
      this.physics,
      this.registry,
      this.impactFx,
    );
    this.camera = new FollowCamera(
      this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight),
    );
    this.repulsor = new Repulsor(
      this.player,
      this.camera,
      this.physics,
      this.projectiles,
    );
    this.hud = new DebugHud(this.repulsor, this.dummies);
    this.crosshair = new Crosshair();

    window.addEventListener('resize', this.onResize);
    this.onResize();
  }

  private readonly onResize = (): void => {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.setAspect(w / Math.max(1, h));
  };

  start(): void {
    this.running = true;
    this.lastTime = performance.now();
    const loop = (now: number): void => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      let frameDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      if (frameDt > maxFrameDt) frameDt = maxFrameDt;

      this.camera.updateFromInput(this.input);
      this.crosshair.setVisible(this.input.pointerLocked);

      this.accumulator += frameDt;
      let steps = 0;
      const maxSteps = config.physics.maxStepsPerFrame;
      while (this.accumulator >= fixedDt && steps < maxSteps) {
        this.player.savePrevPhysicsState();
        this.player.fixedUpdate(fixedDt, this.input, this.camera.getYaw());
        this.repulsor.fixedUpdate(fixedDt, this.input);
        this.projectiles.fixedUpdate(fixedDt);
        this.physics.step(fixedDt);
        this.arena.syncDynamicMeshes();
        this.accumulator -= fixedDt;
        steps += 1;
      }
      if (steps >= maxSteps) {
        this.accumulator = 0;
      }

      const alpha = this.accumulator / fixedDt;
      this.player.updateVisualDynamics(frameDt);
      this.player.interpolateRender(alpha);
      this.dummies.updateVisual(frameDt);
      this.impactFx.update(frameDt);
      this.camera.update(frameDt, this.player);
      this.hud.update(frameDt, this.player);

      this.renderer.render(this.scene, this.camera.camera);
      this.input.endFrame(steps);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.crosshair.dispose();
    this.dummies.dispose();
    this.projectiles.dispose();
    this.impactFx.dispose();
    this.physics.dispose();
    this.renderer.dispose();
  }
}