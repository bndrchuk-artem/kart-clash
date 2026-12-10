import Phaser from 'phaser';
import { KART_VISUAL_HEIGHT, KART_VISUAL_WIDTH } from '../../shared/config/balance';
import { getSkinById } from '../../shared/data/skins';
import type { KartState, SkinDef } from '../../shared/types';

export function hexToNumber(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

/** Safely apply Phaser 3.90 WebGL PostFX glow (no-op under Canvas 2D fallback). */
export function applySafeGlow(
  obj: unknown,
  color: number,
  outerStrength = 3,
): void {
  try {
    const candidate = obj as {
      postFX?: {
        addGlow?: (
          color?: number,
          outerStrength?: number,
          innerStrength?: number,
          knockout?: boolean,
          quality?: number,
          distance?: number,
        ) => unknown;
      };
    };
    if (candidate && candidate.postFX && typeof candidate.postFX.addGlow === 'function') {
      candidate.postFX.addGlow(color, outerStrength, 0, false, 0.15, 10);
    }
  } catch {
    // Safe fallback if WebGL PostFX is unavailable
  }
}

function drawKartChassis(
  g: Phaser.GameObjects.Graphics,
  skin: SkinDef,
  isLocalPlayer: boolean,
): void {
  const bw = KART_VISUAL_WIDTH;
  const bh = KART_VISUAL_HEIGHT;
  const c1 = hexToNumber(skin.primaryColor);
  const c2 = hexToNumber(skin.secondaryColor);

  g.clear();

  // Drop shadow
  g.fillStyle(0x000000, 0.42);
  g.fillRoundedRect(-bw / 2 + 3, -bh / 2 + 5, bw, bh, 7);

  // 4 wheels
  g.fillStyle(0x111827, 1);
  g.fillRoundedRect(-bw / 2 + 4, -bh / 2 - 4, 12, 5, 2);
  g.fillRoundedRect(bw / 2 - 16, -bh / 2 - 4, 12, 5, 2);
  g.fillRoundedRect(-bw / 2 + 4, bh / 2 - 1, 12, 5, 2);
  g.fillRoundedRect(bw / 2 - 16, bh / 2 - 1, 12, 5, 2);

  // Geometric skin pattern
  if (skin.pattern === 'solid') {
    g.fillStyle(c1, 1);
    g.fillRoundedRect(-bw / 2, -bh / 2, bw, bh, 7);
  } else if (skin.pattern === 'center-stripe') {
    g.fillStyle(c1, 1);
    g.fillRoundedRect(-bw / 2, -bh / 2, bw, bh, 7);
    g.fillStyle(c2, 1);
    g.fillRect(-bw / 2 + 2, -4, bw - 4, 8);
  } else if (skin.pattern === 'twin-stripes') {
    g.fillStyle(c1, 1);
    g.fillRoundedRect(-bw / 2, -bh / 2, bw, bh, 7);
    g.fillStyle(c2, 1);
    g.fillRect(-bw / 2 + 2, -7, bw - 4, 4);
    g.fillRect(-bw / 2 + 2, 3, bw - 4, 4);
  } else if (skin.pattern === 'split-lr') {
    g.fillStyle(c1, 1);
    g.fillRoundedRect(-bw / 2, -bh / 2, bw, bh / 2 + 3, { tl: 7, tr: 7, bl: 0, br: 0 });
    g.fillStyle(c2, 1);
    g.fillRoundedRect(-bw / 2, 0, bw, bh / 2, { tl: 0, tr: 0, bl: 7, br: 7 });
  } else if (skin.pattern === 'split-fb') {
    g.fillStyle(c1, 1);
    g.fillRoundedRect(-bw / 2, -bh / 2, bw / 2 + 3, bh, { tl: 7, bl: 7, tr: 0, br: 0 });
    g.fillStyle(c2, 1);
    g.fillRoundedRect(0, -bh / 2, bw / 2, bh, { tl: 0, bl: 0, tr: 7, br: 7 });
  } else {
    g.fillStyle(c1, 1);
    g.fillRoundedRect(-bw / 2, -bh / 2, bw, bh, 7);
    g.fillStyle(c2, 1);
    g.fillTriangle(-bw / 2 + 3, bh / 2 - 1, bw / 2 - 1, -bh / 2 + 3, bw / 2 - 2, bh / 2 - 2);
  }

  // Body outline & front bumper
  g.lineStyle(isLocalPlayer ? 2.4 : 1.7, isLocalPlayer ? 0xffffff : 0x0f172a, isLocalPlayer ? 1 : 0.85);
  g.strokeRoundedRect(-bw / 2, -bh / 2, bw, bh, 7);
  g.fillStyle(0xffffff, 0.45);
  g.fillRoundedRect(bw / 2 - 5, -7, 3, 14, 1.5);

  // Driver helmet + visor
  g.fillStyle(0xf8fafc, 1);
  g.fillCircle(-2, 0, 7.5);
  g.lineStyle(2, 0x0f172a, 1);
  g.strokeCircle(-2, 0, 7.5);
  g.fillStyle(0x1e293b, 1);
  g.fillRect(1, -4, 4, 8);
}

function drawSpikesRing(g: Phaser.GameObjects.Graphics): void {
  g.clear();
  // Lightweight outer aura baked directly into static Graphics (avoids runtime PostFX FBO shaders)
  g.lineStyle(6, 0x94a3b8, 0.22);
  g.strokeCircle(0, 0, 34);
  g.lineStyle(2, 0xe2e8f0, 0.85);
  g.strokeCircle(0, 0, 32);

  const spikeCount = 10;
  for (let i = 0; i < spikeCount; i++) {
    const a = (Math.PI * 2 * i) / spikeCount;
    const x1 = Math.cos(a - 0.14) * 31;
    const y1 = Math.sin(a - 0.14) * 31;
    const x2 = Math.cos(a) * 41;
    const y2 = Math.sin(a) * 41;
    const x3 = Math.cos(a + 0.14) * 31;
    const y3 = Math.sin(a + 0.14) * 31;
    g.fillStyle(0xe2e8f0, 1);
    g.fillTriangle(x1, y1, x2, y2, x3, y3);
    g.lineStyle(1.2, 0x334155, 1);
    g.strokeTriangle(x1, y1, x2, y2, x3, y3);
  }
}

function drawRocketMount(g: Phaser.GameObjects.Graphics): void {
  g.clear();
  // Launcher rail mounted over the kart chassis pointing forward (+X)
  g.fillStyle(0x1e293b, 0.96);
  g.fillRoundedRect(-10, -5, 25, 10, 3);
  g.lineStyle(1.2, 0x94a3b8, 0.9);
  g.strokeRoundedRect(-10, -5, 25, 10, 3);

  // Tail fins
  g.fillStyle(0xffbe0b, 1);
  g.fillTriangle(-7, -4.5, -1, -7, 2, -4.5);
  g.fillTriangle(-7, 4.5, -1, 7, 2, 4.5);

  // Rocket tube
  g.fillStyle(0xff595e, 1);
  g.fillRoundedRect(-3, -4, 22, 8, 3);
  g.lineStyle(1, 0x7f1d1d, 0.9);
  g.strokeRoundedRect(-3, -4, 22, 8, 3);

  // White nose cone
  g.fillStyle(0xf8fafc, 1);
  g.fillTriangle(18, -4, 27, 0, 18, 4);
}

function drawRifleMount(g: Phaser.GameObjects.Graphics): void {
  g.clear();
  // Heavy receiver housing
  g.fillStyle(0x1e293b, 0.96);
  g.fillRoundedRect(-8, -5.5, 21, 11, 3);
  g.lineStyle(1.3, 0x94a3b8, 0.95);
  g.strokeRoundedRect(-8, -5.5, 21, 11, 3);

  // Cyan energy/ammo core
  g.fillStyle(0x38bdf8, 1);
  g.fillRoundedRect(-3, -3, 10, 6, 2);

  // Twin steel barrels extending forward (+X)
  g.fillStyle(0xe2e8f0, 1);
  g.fillRect(12, -4, 15, 2.5);
  g.fillRect(12, 1.5, 15, 2.5);

  // Dark muzzle tips
  g.fillStyle(0x0f172a, 1);
  g.fillRect(25, -4, 3, 2.5);
  g.fillRect(25, 1.5, 3, 2.5);
}

function drawWreckOverlay(g: Phaser.GameObjects.Graphics): void {
  g.clear();
  const bw = KART_VISUAL_WIDTH;
  const bh = KART_VISUAL_HEIGHT;

  // Soot & charred surface over chassis
  g.fillStyle(0x0f172a, 0.62);
  g.fillRoundedRect(-bw / 2 - 1, -bh / 2 - 1, bw + 2, bh + 2, 7);

  // Scorch marks
  g.fillStyle(0x090d15, 0.8);
  g.fillCircle(-8, -3, 6.5);
  g.fillCircle(9, 4, 5.5);

  // Glowing ember cracks
  g.lineStyle(2, 0xf97316, 0.85);
  g.lineBetween(-14, -9, 2, 1);
  g.lineBetween(2, 1, 15, -7);
  g.lineStyle(1.5, 0xef4444, 0.8);
  g.lineBetween(-11, 8, 5, -2);

  // Dark X crack across wrecked frame
  g.lineStyle(2.4, 0x020617, 0.92);
  g.lineBetween(-15, -10, 15, 10);
  g.lineBetween(-15, 10, 15, -10);
}

/**
 * Manages Phaser 3.90 display objects for a single kart (chassis, spikes ring, HP bar, label).
 */
export class KartVisual {
  public readonly bodyContainer: Phaser.GameObjects.Container;
  public readonly hudContainer: Phaser.GameObjects.Container;

  private readonly chassisGfx: Phaser.GameObjects.Graphics;
  private readonly shieldGfx: Phaser.GameObjects.Graphics;
  private readonly wreckGfx: Phaser.GameObjects.Graphics;
  private readonly rocketMountGfx: Phaser.GameObjects.Graphics;
  private readonly rifleMountGfx: Phaser.GameObjects.Graphics;
  private readonly spikesGfx: Phaser.GameObjects.Graphics;
  private readonly hpGfx: Phaser.GameObjects.Graphics;
  private readonly nameText: Phaser.GameObjects.Text;
  private readonly spikeBadgeBg: Phaser.GameObjects.Graphics;
  private readonly spikeBadgeText: Phaser.GameObjects.Text;

  private lastSkinId = '';
  private lastIsLocal = false;
  private lastHp = -1;
  private lastName = '';

  constructor(scene: Phaser.Scene, state: KartState, isLocalPlayer: boolean) {
    this.bodyContainer = scene.add.container(state.x, state.y).setDepth(20);
    this.hudContainer = scene.add.container(state.x, state.y).setDepth(30);

    this.shieldGfx = scene.add.graphics();
    this.shieldGfx.lineStyle(2.5, 0x38bdf8, 0.75);
    this.shieldGfx.strokeCircle(0, 0, 27);
    this.shieldGfx.setVisible(false);

    this.chassisGfx = scene.add.graphics();
    this.wreckGfx = scene.add.graphics();
    drawWreckOverlay(this.wreckGfx);
    this.wreckGfx.setVisible(false);

    this.rocketMountGfx = scene.add.graphics();
    drawRocketMount(this.rocketMountGfx);
    this.rocketMountGfx.setVisible(false);

    this.rifleMountGfx = scene.add.graphics();
    drawRifleMount(this.rifleMountGfx);
    this.rifleMountGfx.setVisible(false);

    this.spikesGfx = scene.add.graphics();
    drawSpikesRing(this.spikesGfx);
    this.spikesGfx.setVisible(false);

    this.bodyContainer.add([
      this.shieldGfx,
      this.chassisGfx,
      this.wreckGfx,
      this.rocketMountGfx,
      this.rifleMountGfx,
      this.spikesGfx,
    ]);

    this.nameText = scene.add
      .text(0, -40, state.name, {
        fontFamily: '"Segoe UI", system-ui, sans-serif',
        fontSize: isLocalPlayer ? '12.5px' : '11.5px',
        fontStyle: isLocalPlayer ? 'bold' : 'normal',
        color: isLocalPlayer ? '#ffe066' : '#f1f5f9',
        stroke: '#0b0f17',
        strokeThickness: 3,
      })
      .setOrigin(0.5);

    this.hpGfx = scene.add.graphics();

    this.spikeBadgeBg = scene.add.graphics();
    this.spikeBadgeBg.fillStyle(0x0f172a, 0.88);
    this.spikeBadgeBg.fillRoundedRect(-20, 33, 40, 17, 4);
    this.spikeBadgeBg.lineStyle(1, 0xcbd5e1, 1);
    this.spikeBadgeBg.strokeRoundedRect(-20, 33, 40, 17, 4);

    this.spikeBadgeText = scene.add
      .text(0, 41.5, '6.0с', {
        fontFamily: '"Segoe UI", system-ui, sans-serif',
        fontSize: '10.5px',
        fontStyle: 'bold',
        color: '#f8fafc',
      })
      .setOrigin(0.5);

    this.spikeBadgeBg.setVisible(false);
    this.spikeBadgeText.setVisible(false);

    this.hudContainer.add([
      this.nameText,
      this.hpGfx,
      this.spikeBadgeBg,
      this.spikeBadgeText,
    ]);

    this.syncAppearance(state, isLocalPlayer, 0);
  }

  private redrawHp(hp: number): void {
    this.hpGfx.clear();
    const barW = 38;
    const segW = 11;
    const startX = -barW / 2;
    const barY = -29;

    for (let i = 0; i < 3; i++) {
      const active = i < hp;
      const color = active ? (hp === 1 ? 0xef4444 : hp === 2 ? 0xf59e0b : 0x22c55e) : 0x0f172a;
      this.hpGfx.fillStyle(color, active ? 1 : 0.78);
      this.hpGfx.fillRect(startX + i * (segW + 2.5), barY, segW, 5);
      this.hpGfx.lineStyle(0.8, 0xffffff, 0.22);
      this.hpGfx.strokeRect(startX + i * (segW + 2.5), barY, segW, 5);
    }
  }

  public syncAppearance(
    state: KartState,
    isLocalPlayer: boolean,
    timeSec: number,
  ): void {
    if (state.skinId !== this.lastSkinId || isLocalPlayer !== this.lastIsLocal) {
      drawKartChassis(this.chassisGfx, getSkinById(state.skinId), isLocalPlayer);
      this.lastSkinId = state.skinId;
      this.lastIsLocal = isLocalPlayer;
    }

    this.bodyContainer.setVisible(true);

    if (!state.alive) {
      this.hudContainer.setVisible(false);
      this.bodyContainer.setAlpha(0.72);
      this.wreckGfx.setVisible(true);
      this.shieldGfx.setVisible(false);
      this.rocketMountGfx.setVisible(false);
      this.rifleMountGfx.setVisible(false);
      this.spikesGfx.setVisible(false);
      this.spikeBadgeBg.setVisible(false);
      this.spikeBadgeText.setVisible(false);
      return;
    }

    this.hudContainer.setVisible(true);
    this.wreckGfx.setVisible(false);

    if (state.name !== this.lastName) {
      this.nameText.setText(state.name);
      this.lastName = state.name;
    }

    if (state.hp !== this.lastHp) {
      this.redrawHp(state.hp);
      this.lastHp = state.hp;
    }

    // Mounted weapon visuals directly on the kart chassis
    this.rocketMountGfx.setVisible(state.weapon === 'rocket');
    this.rifleMountGfx.setVisible(state.weapon === 'shots' || state.burstRemaining > 0);

    // 2.0 s post-respawn invulnerability flicker
    if (state.invulnTimer > 0) {
      const flicker = Math.sin(timeSec * 32) > 0 ? 0.85 : 0.32;
      this.bodyContainer.setAlpha(flicker);
      this.shieldGfx.setVisible(true);
    } else {
      this.bodyContainer.setAlpha(1);
      this.shieldGfx.setVisible(false);
    }

    // Spikes ring & countdown badge
    const spikesActive = state.spikesTimer > 0;
    this.spikesGfx.setVisible(spikesActive);
    this.spikeBadgeBg.setVisible(spikesActive);
    this.spikeBadgeText.setVisible(spikesActive);
    if (spikesActive) {
      this.spikesGfx.setRotation(timeSec * 3.8);
      this.spikeBadgeText.setText(`${state.spikesTimer.toFixed(1)}с`);
    }
  }

  public setTransform(x: number, y: number, angle: number): void {
    this.bodyContainer.setPosition(x, y);
    this.bodyContainer.setRotation(angle);
    this.hudContainer.setPosition(x, y);
  }

  public destroy(): void {
    this.bodyContainer.destroy(true);
    this.hudContainer.destroy(true);
  }
}

/** Render a crisp 2D kart skin preview on an HTML5 canvas (for Menu & Garage cards). */
export function renderKartPreviewOnCanvas(
  canvas: HTMLCanvasElement,
  skin: SkinDef,
  scale = 1.45,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.scale(scale, scale);

  const bw = KART_VISUAL_WIDTH;
  const bh = KART_VISUAL_HEIGHT;

  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.roundRect(-bw / 2 + 2, -bh / 2 + 4, bw, bh, 7);
  ctx.fill();

  // Wheels
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.roundRect(-bw / 2 + 4, -bh / 2 - 4, 12, 5, 2);
  ctx.roundRect(bw / 2 - 16, -bh / 2 - 4, 12, 5, 2);
  ctx.roundRect(-bw / 2 + 4, bh / 2 - 1, 12, 5, 2);
  ctx.roundRect(bw / 2 - 16, bh / 2 - 1, 12, 5, 2);
  ctx.fill();

  // Body clip
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 7);
  ctx.clip();

  ctx.fillStyle = skin.primaryColor;
  ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
  ctx.fillStyle = skin.secondaryColor;

  if (skin.pattern === 'center-stripe') {
    ctx.fillRect(-bw / 2, -4, bw, 8);
  } else if (skin.pattern === 'twin-stripes') {
    ctx.fillRect(-bw / 2, -7, bw, 4);
    ctx.fillRect(-bw / 2, 3, bw, 4);
  } else if (skin.pattern === 'split-lr') {
    ctx.fillRect(-bw / 2, 0, bw, bh / 2);
  } else if (skin.pattern === 'split-fb') {
    ctx.fillRect(0, -bh / 2, bw / 2, bh);
  } else if (skin.pattern === 'diagonal') {
    ctx.beginPath();
    ctx.moveTo(-bw / 2, bh / 2);
    ctx.lineTo(bw / 2, -bh / 2);
    ctx.lineTo(bw / 2, bh / 2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 7);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.beginPath();
  ctx.roundRect(bw / 2 - 5, -7, 3, 14, 1.5);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(-2, 0, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(1, -4, 4, 8);

  ctx.restore();
}
