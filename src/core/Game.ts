import * as THREE from 'three';
import { config } from '../config';
import { DebugHud } from '../debug/DebugHud';
import { FollowCamera } from '../camera/FollowCamera';
import { Player, type PlayerInput } from '../entities/Player';
import { DroneManager } from '../entities/DroneManager';
import { Physics } from '../physics/Physics';
import { Arena } from '../world/Arena';
import { Input } from './Input';
import { Events } from './Events';
import { HitRegistry } from '../combat/HitRegistry';
import { ColliderFactionMap } from '../combat/ColliderFaction';
import { ProjectilePool } from '../combat/Projectile';
import { Repulsor } from '../combat/Repulsor';
import { ImpactFx } from '../fx/ImpactFx';
import { MuzzleFlash } from '../fx/MuzzleFlash';
import { KillPopFx } from '../fx/KillPopFx';
import { Crosshair } from '../ui/Crosshair';
import { HealthBar } from '../ui/HealthBar';
import { PlayerLifecycle } from '../game/PlayerLifecycle';
import { getDefaultMission } from '../missions/missions';
import { MissionRunner, MissionPhase } from '../missions/MissionRunner';
import { missionDroneSpawnCount } from '../missions/missionUtils';
import { BriefingOverlay } from '../ui/BriefingOverlay';
import { ObjectiveTracker } from '../ui/ObjectiveTracker';
import { PauseOverlay } from '../ui/PauseOverlay';
import { MissionEndOverlay } from '../ui/MissionEndOverlay';
import { DroneMarkers } from '../ui/DroneMarkers';
import { installPlaytestApi } from '../debug/PlaytestApi';

const fixedDt = 1 / config.physics.fixedHz;
const maxFrameDt = config.physics.maxFrameDt;

function isBrowserPlaytestHarness(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('playtest') === '1';
}
const introInput: PlayerInput & import('./Input').FireInput = {
  isDown: () => false,
  wasPressed: () => false,
  isBoost: () => false,
  isFireDown: () => false,
};

export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  readonly physics: Physics;
  readonly input: Input;
  readonly player: Player;
  readonly camera: FollowCamera;
  readonly canvas: HTMLCanvasElement;
  private readonly hud: DebugHud;
  readonly arena: Arena;
  private readonly registry: HitRegistry;
  private readonly factions: ColliderFactionMap;
  private readonly impactFx: ImpactFx;
  private readonly muzzleFlash: MuzzleFlash;
  private readonly killPopFx: KillPopFx;
  private readonly muzzleScratch = new THREE.Vector3();
  readonly projectiles: ProjectilePool;
  readonly repulsor: Repulsor;
  readonly drones: DroneManager;
  private readonly crosshair: Crosshair;
  private readonly healthBar: HealthBar;
  readonly lifecycle: PlayerLifecycle;
  private readonly events: Events;
  readonly mission: MissionRunner;
  private readonly briefing: BriefingOverlay;
  private readonly objective: ObjectiveTracker;
  private readonly pauseOverlay: PauseOverlay;
  private readonly endOverlay: MissionEndOverlay;
  private accumulator = 0;
  private lastTime = 0;
  private running = false;
  private rafId = 0;
  private lastObjectiveCurrent = -1;
  private endOverlayShown = false;
  private lastHpForDamageFx: number = config.playerLife.maxHp;
  private introTimeLeft = 0;
  private controlsUnlocked = false;
  private readonly hintEl: HTMLElement | null;
  readonly droneMarkers: DroneMarkers;
  private readonly browserPlaytestHarness = isBrowserPlaytestHarness();
  /** Headless / verification: fixed steps executed on the last updateSim call. */
  lastFixedSteps = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.hintEl = document.querySelector('#hint');
    const urlParams =
      typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search)
        : null;
    const captureFriendly =
      urlParams?.get('playtest') === '1' || urlParams?.get('debug') === '1';
    const playtestLowRes = urlParams?.get('playtest') === '1';
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: playtestLowRes ? false : config.renderer.antialias,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: captureFriendly,
    });
    this.renderer.setPixelRatio(
      playtestLowRes
        ? 1
        : Math.min(window.devicePixelRatio || 1, config.renderer.maxPixelRatio),
    );
    this.renderer.shadowMap.enabled = config.renderer.shadows;
    this.renderer.shadowMap.autoUpdate = config.renderer.shadows;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = config.renderer.toneMappingExposure;
    this.renderer.shadowMap.enabled = config.renderer.shadows;

    this.scene = new THREE.Scene();
    this.physics = new Physics();
    this.events = new Events();
    this.registry = new HitRegistry();
    this.factions = new ColliderFactionMap();
    this.input = new Input(this.canvas);
    this.input.setAllowPointerLockRequest(false);
    this.arena = new Arena(this.scene, this.physics);
    this.player = new Player(this.physics, this.scene, this.events);
    this.factions.register(this.player.collider, 'player');
    this.registry.register(this.player.collider, this.player);

    this.impactFx = new ImpactFx(this.scene);
    this.projectiles = new ProjectilePool(
      this.scene,
      this.physics,
      this.registry,
      this.impactFx,
      this.factions,
    );
    this.drones = new DroneManager(
      this.scene,
      this.physics,
      this.registry,
      this.factions,
      this.projectiles,
      this.events,
      0,
    );
    this.camera = new FollowCamera(
      this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight),
    );
    this.camera.setPhysics(this.physics);
    this.camera.bindPlayerCollider(this.player);
    this.camera.setTestView(config.camera.initialYaw, config.camera.initialPitch);
    this.repulsor = new Repulsor(
      this.player,
      this.camera,
      this.physics,
      this.projectiles,
    );
    this.muzzleFlash = new MuzzleFlash(this.scene);
    this.killPopFx = new KillPopFx(this.scene);
    this.lifecycle = new PlayerLifecycle(this.player, this.drones, () => {});
    this.lifecycle.setAutoRespawn(false);
    this.player.setDeathHandler(() => this.lifecycle.markDead());

    this.mission = new MissionRunner(getDefaultMission(), this.events, {
      getShotsFired: () => this.repulsor.getShotsFired(),
      getHits: () => this.projectiles.getPlayerLandedHitCount(),
      getDamageTaken: () => this.player.getDamageTaken(),
    });

    this.briefing = new BriefingOverlay();
    this.briefing.setMission(
      this.mission.getMission().title,
      this.mission.getMission().briefing,
    );
    this.briefing.setOnStart(() => this.startMissionActive());
    this.briefing.setVisible(true);

    this.objective = new ObjectiveTracker();
    this.pauseOverlay = new PauseOverlay();
    this.pauseOverlay.setOnResume(() => this.resumeFromPause());
    this.endOverlay = new MissionEndOverlay();
    this.endOverlay.setOnRestart(() => this.restartMission());
    this.droneMarkers = new DroneMarkers();
    this.droneMarkers.setVisible(false);

    document.addEventListener('pointerlockchange', this.onPointerLockChange);

    this.crosshair = new Crosshair();
    this.repulsor.setFireListener(() => {
      this.player.getMuzzleWorldPosition(this.muzzleScratch);
      this.muzzleFlash.trigger(this.muzzleScratch);
    });
    this.projectiles.setPlayerHitListener(() => {
      this.crosshair.pulseHit();
    });
    this.events.on('droneKilled', (payload) => {
      this.killPopFx.spawn(
        this.muzzleScratch.set(payload.x, payload.y, payload.z),
      );
    });
    this.hud = new DebugHud(this.repulsor, this.drones);
    this.hud.bindCamera(this.camera);
    this.healthBar = new HealthBar();

    window.addEventListener('resize', this.onResize);
    this.onResize();
  }

  private readonly onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    if (
      !locked &&
      this.mission.phase === MissionPhase.ACTIVE &&
      !this.browserPlaytestHarness
    ) {
      this.mission.pauseFromPointerUnlock();
      this.accumulator = 0;
      this.pauseOverlay.setVisible(true);
      this.input.pointerLocked = false;
    } else if (
      locked &&
      this.mission.phase === MissionPhase.PAUSED
    ) {
      this.resumeFromPause();
    }
  };

  private startMissionActive(): void {
    this.mission.beginFromBriefing();
    const count = missionDroneSpawnCount(this.mission.getMission());
    this.drones.spawnForMission(count);
    this.briefing.setVisible(false);
    this.objective.setVisible(true);
    this.objective.update(0, count, 0);
    this.input.setAllowPointerLockRequest(false);
    this.controlsUnlocked = false;
    this.introTimeLeft = config.camera.intro.durationSec;
    this.camera.resetIntro();
    this.camera.setIntroBlend(0);
    this.droneMarkers.setVisible(true);
    if (this.hintEl) {
      this.hintEl.style.display = 'none';
    }
    this.lastObjectiveCurrent = -1;
    this.endOverlayShown = false;
    this.lastHpForDamageFx = this.player.getMaxHp();
  }

  private resumeFromPause(): void {
    if (this.mission.phase !== MissionPhase.PAUSED) return;
    this.accumulator = 0;
    this.mission.resumeFromPause();
    this.pauseOverlay.setVisible(false);
    this.input.requestPointerLock();
  }

  restartMission(): void {
    if (document.pointerLockElement === this.canvas) {
      this.input.exitPointerLock();
    }
    this.endOverlay.setVisible(false);
    this.pauseOverlay.setVisible(false);
    this.endOverlayShown = false;
    this.accumulator = 0;
    this.mission.resetToBriefing();
    this.lifecycle.resetAfterMissionRestart();
    this.drones.clearAll();
    this.projectiles.clearAllActive();
    this.impactFx.clearAll();
    this.repulsor.resetStats();
    this.player.resetMissionStats();
    this.lastHpForDamageFx = this.player.getMaxHp();
    this.arena.resetCrates();
    this.objective.setVisible(false);
    this.briefing.setVisible(true);
    this.input.setAllowPointerLockRequest(false);
    this.controlsUnlocked = false;
    this.introTimeLeft = 0;
    this.camera.setIntroBlend(1);
    this.droneMarkers.setVisible(false);
    this.lastObjectiveCurrent = -1;
  }

  private readonly onResize = (): void => {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.setAspect(w / Math.max(1, h));
  };

  /** Advance simulation by frame delta (seconds). Used by game loop and headless tests. */
  updateSim(frameDt: number): number {
    const clamped = Math.min(frameDt, maxFrameDt);
    let steps = 0;
  if (!this.mission.shouldRunSim()) {
      this.lastFixedSteps = 0;
      if (this.lifecycle.isDead()) {
        this.lifecycle.fixedUpdate(fixedDt);
      }
      return 0;
    }

    const scale = this.mission.timeScale;
    this.accumulator += clamped * scale;
    const maxSteps = config.physics.maxStepsPerFrame;
    while (this.accumulator >= fixedDt && steps < maxSteps) {
      this.player.savePrevPhysicsState();
      if (this.lifecycle.isDead()) {
        this.lifecycle.fixedUpdate(fixedDt);
      } else {
        if (this.controlsUnlocked || this.mission.phase !== MissionPhase.ACTIVE) {
          this.player.fixedUpdate(fixedDt, this.input, this.camera.getYaw());
          this.repulsor.fixedUpdate(fixedDt, this.input);
        } else {
          this.player.fixedUpdate(fixedDt, introInput, this.camera.getYaw());
          this.repulsor.fixedUpdate(fixedDt, introInput);
        }
      }
      if (this.drones.isSimActive()) {
        this.drones.fixedUpdate(fixedDt, this.player);
      }
      this.projectiles.fixedUpdate(fixedDt);
      this.mission.fixedUpdate(fixedDt);
      this.physics.step(fixedDt);
      this.arena.syncDynamicMeshes();
      this.accumulator -= fixedDt;
      steps += 1;
    }
    if (steps >= maxSteps) {
      this.accumulator = 0;
    }
    this.lastFixedSteps = steps;
    return steps;
  }

  updateMissionUi(frameDt: number): void {
    const prog = this.mission.getDestroyProgress();
    if (
      this.mission.phase === MissionPhase.ACTIVE ||
      this.mission.phase === MissionPhase.COMPLETING
    ) {
      this.objective.setVisible(true);
      this.objective.update(prog.current, prog.total, frameDt);
      if (prog.current !== this.lastObjectiveCurrent) {
        this.lastObjectiveCurrent = prog.current;
        if (prog.current > 0) {
          this.objective.pulse();
        }
      }
    }

    if (
      !this.endOverlayShown &&
      (this.mission.phase === MissionPhase.COMPLETE ||
        this.mission.phase === MissionPhase.FAILED)
    ) {
      this.endOverlayShown = true;
      this.objective.setVisible(false);
      this.input.exitPointerLock();
      const stats = this.mission.getStats();
      this.endOverlay.show({
        success: this.mission.phase === MissionPhase.COMPLETE,
        elapsedSec: stats.elapsedSec,
        shotsFired: stats.shotsFired,
        accuracyPercent: this.mission.accuracyPercent(),
        damageTaken: stats.damageTaken,
      });
    }
  }

  start(): void {
    this.running = true;
    this.lastTime = performance.now();
    const loop = (now: number): void => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      let frameDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      if (frameDt > maxFrameDt) frameDt = maxFrameDt;

      const lookActive =
        this.controlsUnlocked &&
        (this.input.pointerLocked ||
          (this.browserPlaytestHarness && this.input.isPlaytestLookActive()));
      if (lookActive) {
        this.camera.updateFromInput(this.input);
      } else {
        this.input.consumeMouseDelta();
      }
      const aimUiActive =
        this.input.pointerLocked ||
        (this.browserPlaytestHarness &&
          this.controlsUnlocked &&
          this.input.isPlaytestLookActive());
      this.crosshair.setVisible(
        aimUiActive && this.mission.shouldRunSim() && this.controlsUnlocked,
      );

      if (
        this.mission.phase === MissionPhase.ACTIVE &&
        this.introTimeLeft > 0
      ) {
        this.introTimeLeft = Math.max(0, this.introTimeLeft - frameDt);
        const duration = config.camera.intro.durationSec;
        const blend = 1 - this.introTimeLeft / duration;
        this.camera.setIntroBlend(blend);
        if (this.introTimeLeft <= 0 && !this.controlsUnlocked) {
          this.controlsUnlocked = true;
          this.drones.activateMissionDrones();
          if (this.browserPlaytestHarness) {
            this.input.setAllowPointerLockRequest(false);
            this.input.enablePlaytestLook();
          } else {
            this.input.setAllowPointerLockRequest(true);
            this.input.requestPointerLock();
          }
        }
      }

      const steps = this.updateSim(frameDt);
      const alpha = this.mission.shouldRunSim()
        ? this.accumulator / fixedDt
        : 0;

      this.player.updateVisualDynamics(frameDt);
      if (this.mission.shouldRunSim() || !this.lifecycle.isDead()) {
        this.player.interpolateRender(alpha);
      }
      this.drones.updateVisual(frameDt);
      this.impactFx.update(frameDt);
      this.muzzleFlash.update(frameDt);
      this.killPopFx.update(frameDt);
      this.crosshair.update(frameDt);
      this.arena.updateVisuals(frameDt);
      this.camera.update(frameDt, this.player);
      const camDist = this.camera.getDistanceToPlayer(this.player);
      this.player.setSuitMeshVisible(camDist > 2.85);
      this.hud.update(frameDt, this.player);
      const hpNow = this.player.getHp();
      if (hpNow < this.lastHpForDamageFx - 0.01) {
        this.healthBar.pulseDamage();
      }
      this.lastHpForDamageFx = hpNow;
      this.healthBar.update(
        hpNow,
        this.player.getMaxHp(),
        this.drones.getAliveCount(),
        frameDt,
      );
      this.healthBar.setVignette(this.player.getHitVignette());
      this.updateMissionUi(frameDt);
      if (
        this.mission.phase === MissionPhase.ACTIVE ||
        this.mission.phase === MissionPhase.COMPLETING
      ) {
        this.droneMarkers.update(
          this.drones.dronesList(),
          this.camera,
          this.canvas.clientWidth,
          this.canvas.clientHeight,
        );
      }

      this.renderer.render(this.scene, this.camera.camera);
      if (window.__skyforge) {
        window.__skyforge.tickFrame(frameDt);
      }
      this.input.endFrame(steps);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  enablePlaytestHook(): void {
    installPlaytestApi(this);
  }

  areControlsUnlocked(): boolean {
    return this.controlsUnlocked;
  }

  isCrosshairHitMarked(): boolean {
    return this.crosshair.isHitMarkVisible();
  }

  isDamageFlashActive(): boolean {
    return this.healthBar.isDamageFlashActive();
  }

  getRenderer(): THREE.WebGLRenderer {
    return this.renderer;
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.hud.dispose();
    this.crosshair.dispose();
    this.healthBar.dispose();
    this.briefing.dispose();
    this.objective.dispose();
    this.pauseOverlay.dispose();
    this.endOverlay.dispose();
    this.droneMarkers.dispose();
    this.mission.dispose();
    this.drones.dispose();
    this.projectiles.dispose();
    this.impactFx.dispose();
    this.muzzleFlash.dispose();
    this.killPopFx.dispose();
    this.physics.dispose();
    this.renderer.dispose();
  }

  /** Headless / verification baseline counts. */
  getWorldBaseline(): {
    bodies: number;
    colliders: number;
    sceneObjects: number;
    eventListeners: number;
  } {
    return {
      bodies: this.physics.getBodyCount(),
      colliders: this.physics.getColliderCount(),
      sceneObjects: this.arena.countSceneObjects(),
      eventListeners: this.events.listenerCount(),
    };
  }
}