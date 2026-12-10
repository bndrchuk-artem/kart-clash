import Phaser from 'phaser';

/**
 * Boot scene that pre-bakes projectile and VFX Canvas textures once (avoiding
 * runtime Graphics allocations and expensive WebGL PostFX shaders) and launches ArenaScene.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  public create(): void {
    this.bakeProjectileAndVfxTextures();
    this.scene.start('ArenaScene');
  }

  private bakeProjectileAndVfxTextures(): void {
    // 1. Rocket sprite (64x36) with soft baked red-orange glow
    if (!this.textures.exists('proj_rocket')) {
      const tex = this.textures.createCanvas('proj_rocket', 64, 36);
      if (tex) {
        const ctx = tex.getContext();
        ctx.save();
        ctx.translate(32, 18);

        const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 28);
        glow.addColorStop(0, 'rgba(255, 89, 94, 0.55)');
        glow.addColorStop(0.55, 'rgba(255, 89, 94, 0.18)');
        glow.addColorStop(1, 'rgba(255, 89, 94, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 28, 0, Math.PI * 2);
        ctx.fill();

        // Exhaust flame
        ctx.fillStyle = '#ffbe0b';
        ctx.beginPath();
        ctx.moveTo(-10, -4.5);
        ctx.lineTo(-24, 0);
        ctx.lineTo(-10, 4.5);
        ctx.closePath();
        ctx.fill();

        // Rocket body
        ctx.fillStyle = '#ff595e';
        ctx.beginPath();
        ctx.roundRect(-12, -5.5, 24, 11, 5);
        ctx.fill();

        // Bright nose tip
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.roundRect(4, -3, 6, 6, 2);
        ctx.fill();

        ctx.restore();
        tex.refresh();
      }
    }

    // 2. Auto-rifle bullet sprite (40x22) with soft baked cyan glow
    if (!this.textures.exists('proj_bullet')) {
      const tex = this.textures.createCanvas('proj_bullet', 40, 22);
      if (tex) {
        const ctx = tex.getContext();
        ctx.save();
        ctx.translate(20, 11);

        const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 17);
        glow.addColorStop(0, 'rgba(56, 189, 248, 0.55)');
        glow.addColorStop(0.6, 'rgba(56, 189, 248, 0.18)');
        glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, 17, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.roundRect(-8, -3, 16, 6, 3);
        ctx.fill();

        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.roundRect(1, -1.5, 6, 3, 1.5);
        ctx.fill();

        ctx.restore();
        tex.refresh();
      }
    }

    // 3. Tintable soft particle circle (24x24) for pooled smoke & bursts
    if (!this.textures.exists('vfx_particle')) {
      const tex = this.textures.createCanvas('vfx_particle', 24, 24);
      if (tex) {
        const ctx = tex.getContext();
        const grad = ctx.createRadialGradient(12, 12, 2, 12, 12, 11);
        grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
        grad.addColorStop(0.7, 'rgba(255, 255, 255, 0.85)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(12, 12, 11, 0, Math.PI * 2);
        ctx.fill();
        tex.refresh();
      }
    }

    // 4. Tintable explosion shockwave ring (64x64)
    if (!this.textures.exists('vfx_ring')) {
      const tex = this.textures.createCanvas('vfx_ring', 64, 64);
      if (tex) {
        const ctx = tex.getContext();
        ctx.fillStyle = 'rgba(255, 190, 11, 0.35)';
        ctx.beginPath();
        ctx.arc(32, 32, 26, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(32, 32, 26, 0, Math.PI * 2);
        ctx.stroke();
        tex.refresh();
      }
    }
  }
}
