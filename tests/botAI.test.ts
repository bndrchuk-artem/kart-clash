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
    name: 'Бот Нік',
    isBot: true,
    skinId: 'cobalt_storm',
    x: 800,
    y: 500,
    vx: 0,
    vy: 0,
    angle: 0,
    speed: 180,
    hp: KART_MAX_HP,
    maxHp: KART_MAX_HP,
    alive: true,
    respawnTimer: 0,
    invulnTimer: 0,
    weapon: null,
    ammo: 0,
    burstRemaining: 0,
    burstTimer: 0,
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
    botAimTimer: 0,
    botAimNoise: 0,
    ...overrides,
  };
}

describe('BotAI — 4-state FSM, aim delay, OBB LOS guard and room slot management', () => {
  it('enters SEEK_CRATE when unarmed and targets nearest active crate', () => {
    const crates = createCrateSlots(CITY_POLYGON_MAP);
    const bot = makeBot({ x: 760, y: 255 });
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
      spikesTimer: 4.0,
      invulnTimer: 0,
    });

    const input = computeBotInput(bot, [bot, spikedRival], crates, CITY_POLYGON_MAP, TICK_DT);
    expect(bot.botState).toBe('EVADE');
    expect(bot.botTargetId).toBe('threat');
    expect(input.aimX).toBeLessThan(bot.x);
    expect(input.gas).toBe(true);
  });

  it('enters ENGAGE when armed, enforces OBB LOS and applies aim reaction delay before firing', () => {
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
    for (let i = 0; i < 45; i++) {
      const blockedInput = computeBotInput(
        botBlocked,
        [botBlocked, enemyBehindWall],
        crates,
        CITY_POLYGON_MAP,
        TICK_DT,
      );
      expect(blockedInput.fireSeq).toBe(botBlocked.lastProcessedFireSeq);
    }
    expect(botBlocked.botState).toBe('ENGAGE');

    // Clear horizontal corridor at y = 255 -> waits for aim delay (0.55 s), then fires rocket
    const botClear = makeBot({
      x: 680,
      y: 255,
      angle: 0,
      weapon: 'rocket',
      ammo: 1,
    });
    const enemyClear = makeBot({ id: 'e2', x: 880, y: 255, invulnTimer: 0 });

    const firstTick = computeBotInput(
      botClear,
      [botClear, enemyClear],
      crates,
      CITY_POLYGON_MAP,
      TICK_DT,
    );
    expect(firstTick.fireSeq).toBe(botClear.lastProcessedFireSeq); // Delayed on first tick

    let firedAfterDelay = false;
    for (let i = 0; i < 40; i++) {
      const inp = computeBotInput(
        botClear,
        [botClear, enemyClear],
        crates,
        CITY_POLYGON_MAP,
        TICK_DT,
      );
      if (inp.fireSeq > botClear.lastProcessedFireSeq) {
        firedAfterDelay = true;
        break;
      }
    }
    expect(firedAfterDelay).toBe(true);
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
    for (let i = 0; i < 900; i++) {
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

    expect(world.removeHumanPlayer('p1')).toBe(true);
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(6);
  });

  it('keeps 0 bots when autoFillBots is false (human-only private room)', () => {
    const world = new GameWorld({ mapId: 'ice_stadium', seed: 456, autoFillBots: false });
    expect(world.karts).toHaveLength(0);

    expect(world.addHumanPlayer({ id: 'h1', name: 'Гравець 1', skinId: 'classic_red' })).toBe(true);
    expect(world.karts).toHaveLength(1);
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(0);

    expect(world.addHumanPlayer({ id: 'h2', name: 'Гравець 2', skinId: 'cobalt_storm' })).toBe(true);
    expect(world.karts).toHaveLength(2);
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(0);

    for (let i = 0; i < 60; i++) {
      world.step(TICK_DT);
    }
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(0);

    expect(world.removeHumanPlayer('h1')).toBe(true);
    expect(world.karts).toHaveLength(1);
    expect(world.karts.filter((k) => k.isBot)).toHaveLength(0);
  });
});
