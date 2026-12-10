import Phaser from 'phaser';

/**
 * Boot scene that initializes Phaser 3.90 rendering and transitions immediately to ArenaScene.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('BootScene');
  }

  public create(): void {
    this.scene.start('ArenaScene');
  }
}
