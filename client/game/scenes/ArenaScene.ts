import Phaser from 'phaser';
import {
  KART_MAX_SPEED,
  TICK_DT,
} from '../../../shared/config/balance';
import { GameWorld } from '../../../shared/core/GameWorld';
import { lerpAngle } from '../../../shared/core/Physics';
import { getArenaMap } from '../../../shared/data/maps';
import type {
  ArenaMap,
  CrateSlotState,
  LeaderboardEntry,
  MapId,
  PlayerInput,
  ProjectileState,
  WorldEvent,
  WorldSnapshot,
} from '../../../shared/types';
import type { SfxSynth } from '../../audio/SfxSynth';
import type { NetworkClient } from '../../net/NetworkClient';
import { KartVisual } from '../KartRenderer';

export type SceneMode = 'attract' | 'offline' | 'online';

export interface ArenaCallbacks {
  onSnapshotUpdate: (snapshot: WorldSnapshot, localKartId: string | null, mode: SceneMode) => void;
  onGameEvent: (event: WorldEvent) => void;
  onOfflineMatchEnd: (leaderboard: LeaderboardEntry[], localKartId: string) => void;
  onTogglePause: () => void;
}

interface CrateVisual {
  pad: Phaser.GameObjects.Graphics;
  box: Phaser.GameObjects.Container;
  lastActive: boolean;
}

interface ProjectileVisual {
  sprite: Phaser.GameObjects.Image;
  type: 'rocket' | 'bullet';
  vx: number;
  vy: number;
}

interface PooledParticle {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  age: number;
  life: number;
  vx: number;
  vy: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
}

interface InterpState {
  prevX: number;
  prevY: number;
  prevAngle: number;
  targetX: number;
  targetY: number;
  targetAngle: number;
  x: number;
  y: number;
  angle: number;
  snapshotTimeMs: number;
}

const SNAPSHOT_INTERP_MS = 55;

/**
 * Main Phaser 3.90 Arena Scene supporting both arenas, OBB obstacles,
 * fixed ?-crates, offline 60 Hz simulation, and smooth online 20 Hz interpolation.
 */
export class ArenaScene extends Phaser.Scene {
  private sfx!: SfxSynth;
  private network!: NetworkClient;
  private callbacks!: ArenaCallbacks;

  private mode: SceneMode = 'attract';
  private paused = false;
  private currentMap: ArenaMap = getArenaMap('city_polygon');
  private offlineWorld: GameWorld | null = null;
  private localKartId: string | null = null;

  private mapLayer: Phaser.GameObjects.Layer | null = null;
  private crateVisuals = new Map<string, CrateVisual>();
  private kartVisuals = new Map<string, KartVisual>();
  private projVisuals = new Map<string, ProjectileVisual>();
  private rocketPool: Phaser.GameObjects.Image[] = [];
  private bulletPool: Phaser.GameObjects.Image[] = [];
  private vfxParticlePool: PooledParticle[] = [];
  private vfxRingPool: PooledParticle[] = [];
  private interpStates = new Map<string, InterpState>();
  private aimGfx!: Phaser.GameObjects.Graphics;

  private latestSnapshot: WorldSnapshot | null = null;
  private accumulatorSec = 0;
  private smokeAccumSec = 0;
  private wreckSmokeAccumSec = 0;
  private lastCountdownSec = -1;

  // Input state (Mouse steering + LMB gas + Space fire + Esc pause; NO RMB/S)
  private gasHeld = false;
  private fireSeq = 0;
  private pointerScreenX = 0;
  private pointerScreenY = 0;
  private pointerInitialized = false;
  private worldAimX = 800;
  private worldAimY = 500;

  private boundKeyDown?: (e: KeyboardEvent) => void;
  private boundBlur?: () => void;
  private boundVisibility?: () => void;
  private boundMouseUp?: (e: MouseEvent) => void;
  private boundContextMenu?: (e: MouseEvent) => void;

  constructor() {
    super('ArenaScene');
  }

  public configure(
    sfx: SfxSynth,
    network: NetworkClient,
    callbacks: ArenaCallbacks,
  ): void {
    this.sfx = sfx;
    this.network = network;
    this.callbacks = callbacks;
  }

  public create(): void {
    this.cameras.main.setBounds(0, 0, this.currentMap.width, this.currentMap.height);
    this.cameras.main.setBackgroundColor('#0d1117');

    this.aimGfx = this.add.graphics().setDepth(45);
    this.initVfxPools();
    this.setupInputs();
    this.startAttractMode('city_polygon');

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cleanupWindowListeners();
    });
  }

  private setupInputs(): void {
    const canvas = this.game.canvas;

    this.boundContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    canvas.addEventListener('contextmenu', this.boundContextMenu);

    this.input.mouse?.disableContextMenu();

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      this.pointerScreenX = pointer.x;
      this.pointerScreenY = pointer.y;
      this.pointerInitialized = true;
    });

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      this.sfx?.unlock();
      this.pointerScreenX = pointer.x;
      this.pointerScreenY = pointer.y;
      this.pointerInitialized = true;

      if (this.mode === 'attract' || this.paused) {
        return;
      }
      // Strictly LMB (button === 0) for forward gas; RMB is ignored.
      if (pointer.button === 0) {
        this.gasHeld = true;
      }
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (pointer.button === 0) {
        this.gasHeld = false;
      }
    });

    this.boundMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        this.gasHeld = false;
      }
    };
    window.addEventListener('mouseup', this.boundMouseUp);

    this.boundBlur = () => {
      this.releaseGasAndFlush();
    };
    window.addEventListener('blur', this.boundBlur);

    this.boundVisibility = () => {
      if (document.hidden) {
        this.releaseGasAndFlush();
      }
    };
    document.addEventListener('visibilitychange', this.boundVisibility);

    this.boundKeyDown = (e: KeyboardEvent) => {
      if (this.mode === 'attract') return;

      if (e.code === 'Escape') {
        e.preventDefault();
        this.releaseGasAndFlush();
        this.callbacks?.onTogglePause();
        return;
      }

      if (this.paused) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          this.sfx?.unlock();
          this.fireSeq += 1;
          if (this.mode === 'online' && this.network) {
            this.network.sendInput(this.collectInput());
          }
        }
      }
    };
    window.addEventListener('keydown', this.boundKeyDown);
  }

  private releaseGasAndFlush(): void {
    this.gasHeld = false;
    if (this.mode === 'online' && this.network?.isConnected()) {
      this.network.sendInput({
        aimX: this.worldAimX,
        aimY: this.worldAimY,
        gas: false,
        fireSeq: this.fireSeq,
      });
    }
  }

  private cleanupWindowListeners(): void {
    const canvas = this.game?.canvas;
    if (canvas && this.boundContextMenu) {
      canvas.removeEventListener('contextmenu', this.boundContextMenu);
    }
    if (this.boundMouseUp) window.removeEventListener('mouseup', this.boundMouseUp);
    if (this.boundBlur) window.removeEventListener('blur', this.boundBlur);
    if (this.boundVisibility) document.removeEventListener('visibilitychange', this.boundVisibility);
    if (this.boundKeyDown) window.removeEventListener('keydown', this.boundKeyDown);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.releaseGasAndFlush();
      this.sfx?.updateEngine(0, false);
    }
  }

  public startAttractMode(mapId: MapId): void {
    this.mode = 'attract';
    this.paused = false;
    this.gasHeld = false;
    this.localKartId = null;
    this.lastCountdownSec = -1;
    this.offlineWorld = new GameWorld({
      mapId,
      seed: Math.floor(Math.random() * 0xffff),
      autoFillBots: true,
    });
    this.rebuildMapVisuals(this.offlineWorld.map);
    this.cameras.main.stopFollow();
    this.cameras.main.centerOn(this.currentMap.width * 0.5, this.currentMap.height * 0.5);
    this.applySnapshot(this.offlineWorld.getSnapshot(), true);
  }

  public startOfflineMatch(mapId: MapId, nickname: string, skinId: string): void {
    this.mode = 'offline';
    this.paused = false;
    this.gasHeld = false;
    this.fireSeq = 0;
    this.accumulatorSec = 0;
    this.lastCountdownSec = -1;
    this.localKartId = 'local_player';

    const world = new GameWorld({
      mapId,
      seed: Date.now() & 0xfffffff,
      autoFillBots: true,
    });
    world.addHumanPlayer({
      id: this.localKartId,
      name: nickname,
      skinId,
    });
    this.offlineWorld = world;

    this.rebuildMapVisuals(world.map);
    const snap = world.getSnapshot();
    this.applySnapshot(snap, true);
    this.focusCameraOnLocalKart();
    this.callbacks?.onSnapshotUpdate(snap, this.localKartId, 'offline');
  }

  public startOnlineMatch(mapId: MapId, yourKartId: string): void {
    this.mode = 'online';
    this.paused = false;
    this.gasHeld = false;
    this.fireSeq = 0;
    this.offlineWorld = null;
    this.localKartId = yourKartId;
    this.lastCountdownSec = -1;

    const map = getArenaMap(mapId);
    this.rebuildMapVisuals(map);
    this.latestSnapshot = null;
  }

  public updateLocalSkinPreview(skinId: string): void {
    if (this.mode === 'offline' && this.offlineWorld && this.localKartId) {
      const k = this.offlineWorld.karts.find((item) => item.id === this.localKartId);
      if (k) k.skinId = skinId;
    }
  }

  public receiveOnlineSnapshot(snapshot: WorldSnapshot): void {
    if (this.mode !== 'online') return;
    if (snapshot.mapId !== this.currentMap.id) {
      this.rebuildMapVisuals(getArenaMap(snapshot.mapId));
    }
    this.applySnapshot(snapshot, this.latestSnapshot === null);
    this.callbacks?.onSnapshotUpdate(snapshot, this.localKartId, 'online');
  }

  public receiveOnlineEvent(event: WorldEvent): void {
    if (this.mode !== 'online') return;
    this.handleWorldEvent(event);
  }

  private collectInput(): PlayerInput {
    if (this.pointerInitialized) {
      const wp = this.cameras.main.getWorldPoint(this.pointerScreenX, this.pointerScreenY);
      this.worldAimX = wp.x;
      this.worldAimY = wp.y;
    }
    return {
      aimX: this.worldAimX,
      aimY: this.worldAimY,
      gas: this.gasHeld && !this.paused,
      fireSeq: this.fireSeq,
    };
  }

  public update(_time: number, deltaMs: number): void {
    const dtSec = Math.min(0.1, deltaMs / 1000);
    const nowSec = this.time.now / 1000;

    if (this.mode === 'attract' && this.offlineWorld) {
      this.accumulatorSec += dtSec;
      while (this.accumulatorSec >= TICK_DT) {
        this.offlineWorld.step(TICK_DT);
        if (this.offlineWorld.matchEnded) {
          this.offlineWorld.resetMatch();
        }
        this.accumulatorSec -= TICK_DT;
      }
      this.applySnapshot(this.offlineWorld.getSnapshot(), true);
      this.aimGfx.clear();
      return;
    }

    if (this.mode === 'offline' && this.offlineWorld) {
      if (!this.paused && !this.offlineWorld.matchEnded) {
        const input = this.collectInput();
        if (this.localKartId) {
          this.offlineWorld.setPlayerInput(this.localKartId, input);
        }

        this.accumulatorSec += dtSec;
        let steps = 0;
        while (this.accumulatorSec >= TICK_DT && steps < 5) {
          const evs = this.offlineWorld.step(TICK_DT);
          for (const ev of evs) {
            this.handleWorldEvent(ev);
          }
          this.accumulatorSec -= TICK_DT;
          steps += 1;
          if (this.offlineWorld.matchEnded) break;
        }

        const snap = this.offlineWorld.getSnapshot();
        this.applySnapshot(snap, true);
        this.callbacks?.onSnapshotUpdate(snap, this.localKartId, 'offline');
      }
    } else if (this.mode === 'online') {
      if (!this.paused && this.network?.isConnected()) {
        this.network.sendInput(this.collectInput());
      }
      this.interpolateKarts(nowSec);
      if (!this.paused) {
        this.advanceOnlineProjectiles(dtSec);
      }
    }

    if (!this.paused) {
      this.updatePooledVfx(dtSec);
    }
    this.updateAimReticle();
    this.updateSmokeAndAudio(dtSec);
    this.focusCameraOnLocalKart();
  }

  private focusCameraOnLocalKart(): void {
    if (!this.localKartId) return;
    const vis = this.kartVisuals.get(this.localKartId);
    if (!vis) return;
    const targetX = vis.bodyContainer.x;
    const targetY = vis.bodyContainer.y;
    const cam = this.cameras.main;
    const desiredX = targetX - cam.width * 0.5;
    const desiredY = targetY - cam.height * 0.5;
    cam.scrollX = Phaser.Math.Clamp(
      Phaser.Math.Linear(cam.scrollX, desiredX, 0.16),
      0,
      Math.max(0, this.currentMap.width - cam.width),
    );
    cam.scrollY = Phaser.Math.Clamp(
      Phaser.Math.Linear(cam.scrollY, desiredY, 0.16),
      0,
      Math.max(0, this.currentMap.height - cam.height),
    );
  }

  private updateAimReticle(): void {
    this.aimGfx.clear();
    if (this.mode === 'attract' || this.paused || !this.localKartId) {
      return;
    }
    const vis = this.kartVisuals.get(this.localKartId);
    const localKart = this.latestSnapshot?.karts.find((k) => k.id === this.localKartId);
    if (!vis || !localKart || !localKart.alive) return;

    if (this.pointerInitialized) {
      const wp = this.cameras.main.getWorldPoint(this.pointerScreenX, this.pointerScreenY);
      this.worldAimX = wp.x;
      this.worldAimY = wp.y;
    }

    const px = vis.bodyContainer.x;
    const py = vis.bodyContainer.y;
    const ax = this.worldAimX;
    const ay = this.worldAimY;
    const dx = ax - px;
    const dy = ay - py;
    const dist = Math.hypot(dx, dy);

    if (dist > 26) {
      this.aimGfx.lineStyle(2, 0xffffff, 0.34);
      for (let d = 24; d < dist; d += 14) {
        const s = d / dist;
        const e = Math.min(d + 7, dist) / dist;
        this.aimGfx.lineBetween(px + dx * s, py + dy * s, px + dx * e, py + dy * e);
      }
    }

    this.aimGfx.lineStyle(2, 0xff6b6b, 0.95);
    this.aimGfx.strokeCircle(ax, ay, 11);
    this.aimGfx.lineBetween(ax - 16, ay, ax - 6, ay);
    this.aimGfx.lineBetween(ax + 6, ay, ax + 16, ay);
    this.aimGfx.lineBetween(ax, ay - 16, ax, ay - 6);
    this.aimGfx.lineBetween(ax, ay + 6, ax, ay + 16);
  }

  private updateSmokeAndAudio(dtSec: number): void {
    if (this.mode === 'attract' || this.paused) {
      this.sfx?.updateEngine(0, false);
      return;
    }

    // Engine hum & countdown chimes
    const snap = this.latestSnapshot;
    if (snap) {
      const secLeft = Math.ceil(snap.timeRemaining);
      if (secLeft <= 10 && secLeft >= 1 && secLeft !== this.lastCountdownSec) {
        this.lastCountdownSec = secLeft;
        this.sfx?.playCountdown(secLeft === 1);
      }

      const localKart = snap.karts.find((k) => k.id === this.localKartId);
      if (localKart && localKart.alive && !snap.matchEnded) {
        this.sfx?.updateEngine(localKart.speed / KART_MAX_SPEED, true);
      } else {
        this.sfx?.updateEngine(0, false);
      }
    }

    // Rocket smoke trail particles (object-pooled, zero allocations)
    this.smokeAccumSec += dtSec;
    if (this.smokeAccumSec >= 0.045) {
      this.smokeAccumSec = 0;
      for (const pv of this.projVisuals.values()) {
        if (pv.type !== 'rocket') continue;
        this.emitParticle(pv.sprite.x, pv.sprite.y, 0xe2e8f0, 0.42, 0.85, 0.24, 0.55, 0, 0);
      }
    }

    // Wrecked kart smoldering smoke while awaiting respawn (object-pooled)
    this.wreckSmokeAccumSec += dtSec;
    if (this.wreckSmokeAccumSec >= 0.14 && snap) {
      this.wreckSmokeAccumSec = 0;
      for (const kart of snap.karts) {
        if (kart.alive) continue;
        const vis = this.kartVisuals.get(kart.id);
        if (!vis) continue;
        const ox = (Math.random() - 0.5) * 14;
        const oy = (Math.random() - 0.5) * 10;
        this.emitParticle(
          vis.bodyContainer.x + ox,
          vis.bodyContainer.y + oy,
          0x475569,
          0.45,
          0.85,
          0.42,
          0.6,
          0,
          -42,
        );
      }
    }
  }

  private applySnapshot(snapshot: WorldSnapshot, snapImmediate: boolean): void {
    this.latestSnapshot = snapshot;
    const nowSec = this.time.now / 1000;
    const nowMs = performance.now();

    // 1. Crates
    for (const crate of snapshot.crates) {
      this.syncCrateVisual(crate);
    }

    // 2. Karts
    const seenKarts = new Set<string>();
    for (const kart of snapshot.karts) {
      seenKarts.add(kart.id);
      const isLocal = kart.id === this.localKartId;

      let vis = this.kartVisuals.get(kart.id);
      if (!vis) {
        vis = new KartVisual(this, kart, isLocal);
        this.kartVisuals.set(kart.id, vis);
      }
      vis.syncAppearance(kart, isLocal, nowSec);

      let interp = this.interpStates.get(kart.id);
      const teleported =
        !interp ||
        Math.hypot(kart.x - interp.targetX, kart.y - interp.targetY) > 180;

      if (snapImmediate || teleported || !interp) {
        interp = {
          prevX: kart.x,
          prevY: kart.y,
          prevAngle: kart.angle,
          targetX: kart.x,
          targetY: kart.y,
          targetAngle: kart.angle,
          x: kart.x,
          y: kart.y,
          angle: kart.angle,
          snapshotTimeMs: nowMs,
        };
        this.interpStates.set(kart.id, interp);
        vis.setTransform(kart.x, kart.y, kart.angle);
      } else {
        interp.prevX = interp.x;
        interp.prevY = interp.y;
        interp.prevAngle = interp.angle;
        interp.targetX = kart.x;
        interp.targetY = kart.y;
        interp.targetAngle = kart.angle;
        interp.snapshotTimeMs = nowMs;
      }
    }

    for (const [id, vis] of this.kartVisuals.entries()) {
      if (!seenKarts.has(id)) {
        vis.destroy();
        this.kartVisuals.delete(id);
        this.interpStates.delete(id);
      }
    }

    // 3. Projectiles (pooled Image sprites, zero runtime Graphics/PostFX allocation)
    const seenProj = new Set<string>();
    for (const proj of snapshot.projectiles) {
      seenProj.add(proj.id);
      let pv = this.projVisuals.get(proj.id);
      if (!pv) {
        pv = this.acquireProjectileVisual(proj);
        this.projVisuals.set(proj.id, pv);
      }
      pv.vx = proj.vx;
      pv.vy = proj.vy;
      pv.sprite.setPosition(proj.x, proj.y);
      pv.sprite.setRotation(proj.angle);
    }

    for (const [id, pv] of this.projVisuals.entries()) {
      if (!seenProj.has(id)) {
        this.releaseProjectileVisual(pv);
        this.projVisuals.delete(id);
      }
    }
  }

  private interpolateKarts(nowSec: number): void {
    if (!this.latestSnapshot) return;
    const nowMs = performance.now();

    for (const kart of this.latestSnapshot.karts) {
      const vis = this.kartVisuals.get(kart.id);
      const interp = this.interpStates.get(kart.id);
      if (!vis || !interp) continue;

      const t = Phaser.Math.Clamp((nowMs - interp.snapshotTimeMs) / SNAPSHOT_INTERP_MS, 0, 1);
      interp.x = Phaser.Math.Linear(interp.prevX, interp.targetX, t);
      interp.y = Phaser.Math.Linear(interp.prevY, interp.targetY, t);
      interp.angle = lerpAngle(interp.prevAngle, interp.targetAngle, t);

      vis.syncAppearance(kart, kart.id === this.localKartId, nowSec);
      vis.setTransform(interp.x, interp.y, interp.angle);
    }
  }

  private advanceOnlineProjectiles(dtSec: number): void {
    for (const pv of this.projVisuals.values()) {
      pv.sprite.x += pv.vx * dtSec;
      pv.sprite.y += pv.vy * dtSec;
    }
  }

  private acquireProjectileVisual(proj: ProjectileState): ProjectileVisual {
    const isRocket = proj.type === 'rocket';
    const pool = isRocket ? this.rocketPool : this.bulletPool;
    const sprite =
      pool.pop() ??
      this.add.image(proj.x, proj.y, isRocket ? 'proj_rocket' : 'proj_bullet').setDepth(25);

    sprite.setPosition(proj.x, proj.y);
    sprite.setRotation(proj.angle);
    sprite.setActive(true);
    sprite.setVisible(true);

    return {
      sprite,
      type: proj.type,
      vx: proj.vx,
      vy: proj.vy,
    };
  }

  private releaseProjectileVisual(pv: ProjectileVisual): void {
    pv.sprite.setActive(false);
    pv.sprite.setVisible(false);
    if (pv.type === 'rocket') {
      this.rocketPool.push(pv.sprite);
    } else {
      this.bulletPool.push(pv.sprite);
    }
  }

  private initVfxPools(): void {
    for (let i = 0; i < 72; i++) {
      const sprite = this.add.image(0, 0, 'vfx_particle').setDepth(24).setVisible(false).setActive(false);
      this.vfxParticlePool.push({
        sprite,
        active: false,
        age: 0,
        life: 0.25,
        vx: 0,
        vy: 0,
        startScale: 0.4,
        endScale: 0.8,
        startAlpha: 0.9,
      });
    }
    for (let i = 0; i < 8; i++) {
      const sprite = this.add.image(0, 0, 'vfx_ring').setDepth(35).setVisible(false).setActive(false);
      this.vfxRingPool.push({
        sprite,
        active: false,
        age: 0,
        life: 0.28,
        vx: 0,
        vy: 0,
        startScale: 0.4,
        endScale: 2,
        startAlpha: 0.9,
      });
    }
  }

  private resetVfxPools(): void {
    for (const p of this.vfxParticlePool) {
      p.active = false;
      p.sprite.setVisible(false).setActive(false);
    }
    for (const r of this.vfxRingPool) {
      r.active = false;
      r.sprite.setVisible(false).setActive(false);
    }
  }

  private emitParticle(
    x: number,
    y: number,
    tint: number,
    startScale: number,
    endScale: number,
    life: number,
    startAlpha: number,
    vx: number,
    vy: number,
  ): void {
    for (const slot of this.vfxParticlePool) {
      if (slot.active) continue;
      slot.active = true;
      slot.age = 0;
      slot.life = life;
      slot.vx = vx;
      slot.vy = vy;
      slot.startScale = startScale;
      slot.endScale = endScale;
      slot.startAlpha = startAlpha;
      slot.sprite
        .setPosition(x, y)
        .setTint(tint)
        .setScale(startScale)
        .setAlpha(startAlpha)
        .setActive(true)
        .setVisible(true);
      return;
    }
  }

  private emitRing(x: number, y: number, radius: number, tint: number): void {
    for (const slot of this.vfxRingPool) {
      if (slot.active) continue;
      slot.active = true;
      slot.age = 0;
      slot.life = 0.28;
      slot.vx = 0;
      slot.vy = 0;
      slot.startScale = 0.4;
      slot.endScale = Math.max(1.2, radius / 26);
      slot.startAlpha = 0.9;
      slot.sprite
        .setPosition(x, y)
        .setTint(tint)
        .setScale(0.4)
        .setAlpha(0.9)
        .setActive(true)
        .setVisible(true);
      return;
    }
  }

  private updatePooledVfx(dtSec: number): void {
    for (const p of this.vfxParticlePool) {
      if (!p.active) continue;
      p.age += dtSec;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.setVisible(false).setActive(false);
        continue;
      }
      const t = p.age / p.life;
      p.sprite.x += p.vx * dtSec;
      p.sprite.y += p.vy * dtSec;
      p.sprite.setScale(p.startScale + (p.endScale - p.startScale) * t);
      p.sprite.setAlpha(p.startAlpha * (1 - t));
    }

    for (const r of this.vfxRingPool) {
      if (!r.active) continue;
      r.age += dtSec;
      if (r.age >= r.life) {
        r.active = false;
        r.sprite.setVisible(false).setActive(false);
        continue;
      }
      const t = r.age / r.life;
      const easeOut = 1 - (1 - t) * (1 - t) * (1 - t);
      r.sprite.setScale(r.startScale + (r.endScale - r.startScale) * easeOut);
      r.sprite.setAlpha(r.startAlpha * (1 - t));
    }
  }

  private syncCrateVisual(crate: CrateSlotState): void {
    const vis = this.crateVisuals.get(crate.id);
    if (!vis) return;

    vis.box.setVisible(crate.active);
    vis.lastActive = crate.active;
  }

  private handleWorldEvent(ev: WorldEvent): void {
    this.callbacks?.onGameEvent(ev);

    if (ev.type === 'explosion') {
      this.spawnExplosionVfx(ev.x, ev.y, ev.radius);
      if (this.mode !== 'attract') {
        this.sfx?.playExplosion();
        this.cameras.main.shake(150, 0.0065);
      }
    } else if (ev.type === 'weapon_fired' && this.mode !== 'attract') {
      if (ev.kartId === this.localKartId || this.isNearCamera(ev.x, ev.y)) {
        if (ev.weapon === 'rocket') this.sfx?.playRocketLaunch();
        else if (ev.weapon === 'shots') this.sfx?.playShot();
        else if (ev.weapon === 'spikes') this.sfx?.playSpikes();
      }
    } else if (ev.type === 'crate_pickup' && this.mode !== 'attract') {
      this.spawnBurstVfx(ev.x, ev.y, 0xffb703, 7);
      if (ev.kartId === this.localKartId) {
        this.sfx?.playCratePickup();
      }
    } else if (ev.type === 'hit' && this.mode !== 'attract') {
      this.spawnBurstVfx(ev.x, ev.y, 0x38bdf8, 5);
      if (ev.targetId === this.localKartId || this.isNearCamera(ev.x, ev.y)) {
        this.sfx?.playHit();
      }
    } else if (ev.type === 'match_end' && this.mode === 'offline' && this.localKartId) {
      this.gasHeld = false;
      this.sfx?.updateEngine(0, false);
      this.callbacks?.onOfflineMatchEnd(ev.leaderboard, this.localKartId);
    }
  }

  private isNearCamera(x: number, y: number): boolean {
    const cam = this.cameras.main;
    const cx = cam.scrollX + cam.width * 0.5;
    const cy = cam.scrollY + cam.height * 0.5;
    return Math.hypot(x - cx, y - cy) <= 720;
  }

  private spawnExplosionVfx(x: number, y: number, radius: number): void {
    this.emitRing(x, y, radius, 0xff595e);
    this.spawnBurstVfx(x, y, 0xff595e, 12);
  }

  private spawnBurstVfx(x: number, y: number, color: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const dist = 24 + Math.random() * 34;
      const life = 0.26;
      const speed = dist / life;
      this.emitParticle(
        x,
        y,
        color,
        0.38,
        0.15,
        life,
        0.95,
        Math.cos(a) * speed,
        Math.sin(a) * speed,
      );
    }
  }

  private rebuildMapVisuals(map: ArenaMap): void {
    this.currentMap = map;
    this.cameras.main.setBounds(0, 0, map.width, map.height);

    if (this.mapLayer) {
      this.mapLayer.destroy(true);
    }
    for (const cv of this.crateVisuals.values()) {
      cv.pad.destroy();
      cv.box.destroy(true);
    }
    this.crateVisuals.clear();

    for (const kv of this.kartVisuals.values()) kv.destroy();
    this.kartVisuals.clear();
    this.interpStates.clear();

    for (const pv of this.projVisuals.values()) this.releaseProjectileVisual(pv);
    this.projVisuals.clear();
    this.resetVfxPools();

    const layer = this.add.layer().setDepth(0);
    this.mapLayer = layer;

    const bg = this.add.graphics();
    layer.add(bg);

    const W = map.width;
    const H = map.height;
    const WT = map.wallThickness;

    if (map.theme === 'city') {
      bg.fillStyle(0x2b303a, 1);
      bg.fillRect(0, 0, W, H);

      bg.lineStyle(1.5, 0xffffff, 0.035);
      for (let x = 100; x < W; x += 100) bg.lineBetween(x, WT, x, H - WT);
      for (let y = 100; y < H; y += 100) bg.lineBetween(WT, y, W - WT, y);

      // Dashed yellow outer loop & axis lines
      bg.lineStyle(5, 0xffd166, 0.24);
      this.drawDashedLine(bg, 155, 115, W - 155, 115);
      this.drawDashedLine(bg, 155, H - 115, W - 155, H - 115);
      this.drawDashedLine(bg, 115, 155, 115, H - 155);
      this.drawDashedLine(bg, W - 115, 155, W - 115, H - 155);
      this.drawDashedLine(bg, WT + 15, H / 2, 575, H / 2);
      this.drawDashedLine(bg, 1025, H / 2, W - WT - 15, H / 2);
      this.drawDashedLine(bg, W / 2, WT + 15, W / 2, 275);
      this.drawDashedLine(bg, W / 2, 725, W / 2, H - WT - 15);

      // Roundabout rings
      const segs = 28;
      for (let i = 0; i < segs; i++) {
        const a1 = (Math.PI * 2 * i) / segs;
        const a2 = a1 + (Math.PI * 2) / (segs * 1.8);
        bg.beginPath();
        bg.arc(W / 2, H / 2, 225, a1, a2);
        bg.strokePath();
      }
      bg.lineStyle(4, 0xffffff, 0.14);
      bg.strokeCircle(W / 2, H / 2, 165);

      // Crosswalks
      const drawCw = (cx: number, cy: number, horiz: boolean) => {
        bg.fillStyle(0xf1f5f9, 0.18);
        for (let i = 0; i < 6; i++) {
          if (horiz) bg.fillRect(cx + i * 24, cy, 14, 34);
          else bg.fillRect(cx, cy + i * 24, 34, 14);
        }
      };
      drawCw(730, 185, true);
      drawCw(730, 780, true);
      drawCw(210, 430, false);
      drawCw(1356, 430, false);

      // Border walls
      bg.fillStyle(0x4a5260, 1);
      bg.fillRect(0, 0, W, WT);
      bg.fillRect(0, H - WT, W, WT);
      bg.fillRect(0, 0, WT, H);
      bg.fillRect(W - WT, 0, WT, H);
      bg.lineStyle(4, 0x646e80, 1);
      bg.strokeRect(WT, WT, W - WT * 2, H - WT * 2);
    } else {
      bg.fillStyle(0xcce7f6, 1);
      bg.fillRect(0, 0, W, H);

      bg.fillStyle(0xffffff, 0.24);
      for (let i = -H; i < W + H; i += 280) {
        bg.fillTriangle(i, 0, i + 115, 0, i - H, H);
        bg.fillTriangle(i + 115, 0, i - H + 115, H, i - H, H);
      }

      bg.lineStyle(5, 0x4e6d8a, 0.28);
      bg.strokeRoundedRect(70, 70, W - 140, H - 140, 110);

      // Blue & red lines
      bg.fillStyle(0x3a86ff, 0.28);
      bg.fillRect(545, WT, 12, H - WT * 2);
      bg.fillRect(W - 557, WT, 12, H - WT * 2);
      bg.fillStyle(0xe63946, 0.34);
      bg.fillRect(W / 2 - 6, WT, 12, H - WT * 2);

      bg.lineStyle(6, 0x3a86ff, 0.42);
      bg.strokeCircle(W / 2, H / 2, 185);

      // Goalie creases
      bg.fillStyle(0x3a86ff, 0.16);
      bg.lineStyle(4, 0xe63946, 0.4);
      bg.beginPath();
      bg.arc(WT, H / 2, 120, -Math.PI / 2, Math.PI / 2);
      bg.fillPath();
      bg.strokePath();
      bg.beginPath();
      bg.arc(W - WT, H / 2, 120, Math.PI / 2, (Math.PI * 3) / 2);
      bg.fillPath();
      bg.strokePath();

      // Faceoff circles
      [
        { x: 345, y: 320 },
        { x: 1255, y: 320 },
        { x: 345, y: 680 },
        { x: 1255, y: 680 },
      ].forEach((d) => {
        bg.lineStyle(4, 0xe63946, 0.24);
        bg.strokeCircle(d.x, d.y, 68);
        bg.fillStyle(0xe63946, 0.35);
        bg.fillCircle(d.x, d.y, 9);
      });

      // Boards
      bg.fillStyle(0x4e6d8a, 1);
      bg.fillRect(0, 0, W, WT);
      bg.fillRect(0, H - WT, W, WT);
      bg.fillRect(0, 0, WT, H);
      bg.fillRect(W - WT, 0, WT, H);
      bg.lineStyle(5, 0xf8fafc, 1);
      bg.strokeRect(WT, WT, W - WT * 2, H - WT * 2);
    }

    // OBB obstacles (centered at cx, cy, rotated by angle)
    map.obstacles.forEach((b, idx) => {
      const hw = b.w / 2;
      const hh = b.h / 2;

      const shadow = this.add.graphics().setPosition(b.cx + 7, b.cy + 9).setRotation(b.angle);
      shadow.fillStyle(0x000000, map.theme === 'city' ? 0.4 : 0.2);
      shadow.fillRoundedRect(-hw, -hh, b.w, b.h, 8);
      layer.add(shadow);

      const obs = this.add.graphics().setPosition(b.cx, b.cy).setRotation(b.angle);
      obs.fillStyle(map.theme === 'city' ? 0x535d6e : 0x5c85a6, 1);
      obs.fillRoundedRect(-hw, -hh, b.w, b.h, 8);
      obs.lineStyle(3, map.theme === 'city' ? 0x7b899e : 0xf1f5f9, 1);
      obs.strokeRoundedRect(-hw, -hh, b.w, b.h, 8);

      if (map.theme === 'city') {
        obs.fillStyle(0xffd166, 0.26);
        if (b.w >= b.h) {
          obs.fillRect(-hw + 8, -hh + 4, Math.max(8, b.w - 16), 5);
        } else {
          obs.fillRect(-hw + 4, -hh + 8, 5, Math.max(8, b.h - 16));
        }
      } else if (idx === 0) {
        obs.fillStyle(0xe0f2fe, 0.48);
        obs.fillTriangle(0, -hh + 16, hw - 20, 0, 0, hh - 16);
        obs.fillTriangle(0, -hh + 16, -hw + 20, 0, 0, hh - 16);
      } else {
        obs.fillStyle(0xffffff, 0.24);
        obs.fillRoundedRect(-hw + 5, -hh + 5, Math.max(6, b.w - 10), Math.max(6, b.h - 12), 4);
      }
      layer.add(obs);
    });

    // Fixed ? crate spawn pads
    map.crateSpawns.forEach((pos, idx) => {
      const id = `crate_${idx}`;
      const pad = this.add.graphics().setDepth(10);
      pad.fillStyle(map.theme === 'city' ? 0x0f172a : 0x1e293b, map.theme === 'city' ? 0.62 : 0.24);
      pad.fillCircle(pos.x, pos.y, 26);
      pad.lineStyle(2, 0xffb703, 0.55);
      pad.strokeCircle(pos.x, pos.y, 26);

      const box = this.add.container(pos.x, pos.y).setDepth(12);
      const boxGfx = this.add.graphics();
      boxGfx.fillStyle(0xffc300, 0.22);
      boxGfx.fillRoundedRect(-21, -21, 42, 42, 10);
      boxGfx.fillStyle(0xffb703, 1);
      boxGfx.fillRoundedRect(-17, -17, 34, 34, 7);
      boxGfx.lineStyle(2.5, 0xfff3b0, 1);
      boxGfx.strokeRoundedRect(-17, -17, 34, 34, 7);
      const qText = this.add
        .text(0, 1, '?', {
          fontFamily: '"Segoe UI", system-ui, sans-serif',
          fontSize: '21px',
          fontStyle: 'bold',
          color: '#1e293b',
        })
        .setOrigin(0.5);
      box.add([boxGfx, qText]);

      this.crateVisuals.set(id, { pad, box, lastActive: true });
    });
  }

  private drawDashedLine(
    g: Phaser.GameObjects.Graphics,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): void {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy);
    for (let t = 0; t < dist; t += 44) {
      const s = t / dist;
      const e = Math.min(t + 24, dist) / dist;
      g.lineBetween(x1 + dx * s, y1 + dy * s, x1 + dx * e, y1 + dy * e);
    }
  }
}
