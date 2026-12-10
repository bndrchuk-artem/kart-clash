import { describe, expect, it } from 'vitest';
import { KART_MAX_HP, TICK_DT } from '../shared/config/balance';
import { computeBotInput } from '../shared/core/BotAI';
import { createCrateSlots } from '../shared/core/Crates';
import { GameWorld } from '../shared/core/GameWorld';
import { CITY_POLYGON_MAP, ICE_STADIUM_MAP } from '../shared/data/maps';
import type { KartState } from '../shared/types';

function makeBot(overrides: Partial<KartState> = {}): KartState {
  return {
    id: 'bot_1',
    name: 'Бот Макс',
    isBot: true,
    skinId: 'cobalt_storm',
    x: 800,
    y: 500,
    vx: 0,
    vy: 0,
    angle: 0,
    speed: 220,
    hp: KART_MAX_HP,
    maxHp: KART_MAX_HP,
    alive: true,
    respawnTimer: 0,
    invulnTimer: 0,
    weapon: null,
    ammo: 0,
    spikesTimer: 0,
    fireCooldown: 0,
    lastProcessedFireSeq: 0,
    kills: 0,
    deaths: 0,
    botState: 'SEEK_CRATE',
    botTargetId: null,
    botUnstuckTimer: 0,
    botTurnDir: 1,
    botStuckAccum: 0,
    ...overrides,
  };
}

describe('BotAI — 4-state FSM, OBB LOS guard and room slot management', () => {
  it('enters SEEK_CRATE when unarmed and targets nearest active crate', () => {
    const crates = createCrateSlots(CITY_POLYGON_MAP);
    const bot = makeBot({ x: 760, y: 255 }); // near crate_1 at (800, 255)
    const rival = makeBot({ id: 'rival', x: 1400, y: 800, isBot: false });

    const input = computeBotInput(bot, [bot, rival], crates, CITY_POLYGON_MAP, TICK_DT);
    expect(bot.botState).toBe('SEEK_CRATE');
    expect(bot.botTargetId).toBe('crate_1');
    expect(input.gas).toBe(true);
  });

  it('enters EVADE when an enemy with active spikes is nearby', () => {
    const crates = createCrateSlots(CITY_POLYGON_MAP);
    const bot = makeBot({ x: 800, y: 500 });
    const spikedRival = makeBot({
      id: 'threat',
      x: 920,
      y: 500,
      spikesTimer: 5.0,
      invulnTimer: 0,
    });

    const input = computeBotInput(bot, [bot, spikedRival], crates, CITY_POLYGON_MAP, TICK_DT);
    expect(bot.botState).toBe('EVADE');
    expect(bot.botTargetId).toBe('threat');
    expect(input.aimX).toBeLessThan(bot.x); // Steering away from threat on the right
    expect(input.gas).toBe(true);
  });

  it('enters ENGAGE when armed and respects OBB line of sight before firing rocket', () => {
    const crates = createCrateSlots(CITY_POLYGON_MAP);

    // Blocked by upper central tunnel obstacle { cx: 800, cy: 414, w: 180, h: 32, angle: 0 }
    const botBlocked = makeBot({
      x: 800,
      y: 350,
      angle: Math.PI * 0.5,
      weapon: 'rocket',
      ammo: 1,
    });
    const enemyBehindWall = makeBot({ id: 'e1', x: 800, y: 500, invulnTimer: 0 });
    const blockedInput = computeBotInput(
      botBlocked,
      [botBlocked, enemyBehindWall],
      crates,
      CITY_POLYGON_MAP,
      TICK_DT,
    );
    expect(botBlocked.botState).toBe('ENGAGE');
    expect(blockedInput.fireSeq).toBe(botBlocked.lastProcessedFireSeq);

    // Clear horizontal corridor at y = 255 -> fires rocket when aimed
    const botClear = makeBot({
      x: 680,
      y: 255,
      angle: 0,
      weapon: 'rocket',
      ammo: 1,
    });
    const enemyClear = makeBot({ id: 'e2', x: 880, y: 255, invulnTimer: 0 });
    const clearInput = computeBotInput(
      botClear,
      [botClear, enemyClear],
      crates,
      CITY_POLYGON_MAP,
      TICK_DT,
    );
    expect(botClear.botState).toBe('ENGAGE');
    expect(clearInput.fireSeq).toBe(botClear.lastProcessedFireSeq + 1);
  });

  it('triggers UNSTUCK after sustained low speed against an OBB obstacle', () => {
    const crates = createCrateSlots(ICE_STADIUM_MAP);
    const bot = makeBot({
      x: 800,
      y: 268,
      angle: -Math.PI * 0.5,
      speed: 5,
      botStuckAccum: 0.34,
    });
    const rival = makeBot({ id: 'e', x: 200, y: 200 });

    const input = computeBotInput(bot, [bot, rival], crates, ICE_STADIUM_MAP, 0.05);
    expect(bot.botState).toBe('UNSTUCK');
    expect((bot.botUnstuckTimer ?? 0)).toBeGreaterThan(0);
    expect(input.gas).toBe(true);
  });

  it('replaces bots dynamically on human join/leave and simulates crate pickups without exceptions', () => {
    const world = new GameWorld({ mapId: 'city_polygon', seed: 123 });
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(6);

    expect(world.addHumanPlayer({ id: 'p1', name: 'Артем', skinId: 'golden_ace' })).toBe(true);
    expect(world.karts).toHaveLength(6);
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(5);

    let pickups = 0;
    let fired = 0;
    for (let i = 0; i < 600; i++) {
      const evs = world.step(TICK_DT);
      for (const ev of evs) {
        if (ev.type === 'crate_pickup') pickups += 1;
        if (ev.type === 'weapon_fired') fired += 1;
      }
      for (const k of world.karts) {
        expect(Number.isNaN(k.x)).toBe(false);
        expect(Number.isNaN(k.y)).toBe(false);
      }
    }

    expect(pickups).toBeGreaterThan(0);
    expect(fired).toBeGreaterThan(0);

    // Leaving room restores 6 AI bots
    expect(world.removeHumanPlayer('p1')).toBe(true);
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(6);
  });
});
