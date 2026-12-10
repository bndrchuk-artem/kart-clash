import { describe, expect, it } from 'vitest';
import {
  CRATE_RESPAWN_SEC,
  ROCKET_AMMO,
  SHOTS_AMMO,
  SPIKES_AMMO,
  TICK_DT,
  TICK_RATE,
} from '../shared/config/balance';
import {
  canKartPickupCrate,
  createCrateSlots,
  rollRandomWeapon,
  stepCrates,
} from '../shared/core/Crates';
import { CITY_POLYGON_MAP, ICE_STADIUM_MAP } from '../shared/data/maps';
import type { KartState, WorldEvent } from '../shared/types';

function makeKart(overrides: Partial<KartState> = {}): KartState {
  return {
    id: 'k1',
    name: 'Test',
    isBot: false,
    skinId: 'classic_red',
    x: 800,
    y: 500,
    vx: 0,
    vy: 0,
    angle: 0,
    speed: 0,
    hp: 3,
    maxHp: 3,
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
    ...overrides,
  };
}

describe('Crates — fixed spawn points, pickup eligibility and 6.0 s respawn', () => {
  it('spawns crates exclusively on the exact fixed crateSpawns coordinates of each map', () => {
    for (const map of [CITY_POLYGON_MAP, ICE_STADIUM_MAP]) {
      const slots = createCrateSlots(map);
      expect(slots).toHaveLength(map.crateSpawns.length);
      slots.forEach((slot, idx) => {
        expect(slot.x).toBe(map.crateSpawns[idx].x);
        expect(slot.y).toBe(map.crateSpawns[idx].y);
        expect(slot.active).toBe(true);
        expect(slot.respawnTimer).toBe(0);
      });
    }
  });

  it('rolls all 3 weapons uniformly with exact starting ammo', () => {
    expect(rollRandomWeapon(() => 0.05)).toBe('rocket');
    expect(rollRandomWeapon(() => 0.5)).toBe('shots');
    expect(rollRandomWeapon(() => 0.95)).toBe('spikes');

    const crates = createCrateSlots(CITY_POLYGON_MAP);
    const center = crates[0];
    const events: WorldEvent[] = [];

    const k1 = makeKart({ id: 'k1', x: center.x, y: center.y });
    stepCrates([center], [k1], events, TICK_DT, () => 0.1);
    expect(k1.weapon).toBe('rocket');
    expect(k1.ammo).toBe(ROCKET_AMMO);
    expect(center.active).toBe(false);
    expect(center.respawnTimer).toBe(CRATE_RESPAWN_SEC);
    expect(events.some((e) => e.type === 'crate_pickup' && e.weapon === 'rocket')).toBe(true);

    const k2 = makeKart({ id: 'k2', x: 800, y: 255 });
    const c2 = { ...crates[1] };
    stepCrates([c2], [k2], events, TICK_DT, () => 0.45);
    expect(k2.weapon).toBe('shots');
    expect(k2.ammo).toBe(SHOTS_AMMO);

    const k3 = makeKart({ id: 'k3', x: 800, y: 745 });
    const c3 = { ...crates[2] };
    stepCrates([c3], [k3], events, TICK_DT, () => 0.85);
    expect(k3.weapon).toBe('spikes');
    expect(k3.ammo).toBe(SPIKES_AMMO);
  });

  it('ignores crate pickup when weapon slot is occupied or spikes are active', () => {
    const crates = createCrateSlots(CITY_POLYGON_MAP);
    const slot = crates[0];
    const events: WorldEvent[] = [];

    const armedKart = makeKart({
      x: slot.x,
      y: slot.y,
      weapon: 'shots',
      ammo: 4,
    });
    expect(canKartPickupCrate(armedKart)).toBe(false);
    stepCrates([slot], [armedKart], events, TICK_DT);
    expect(slot.active).toBe(true);
    expect(armedKart.weapon).toBe('shots');
    expect(armedKart.ammo).toBe(4);

    const spikedKart = makeKart({
      x: slot.x,
      y: slot.y,
      weapon: null,
      ammo: 0,
      spikesTimer: 5.0,
    });
    expect(canKartPickupCrate(spikedKart)).toBe(false);
    stepCrates([slot], [spikedKart], events, TICK_DT);
    expect(slot.active).toBe(true);
    expect(spikedKart.weapon).toBeNull();
    expect(events).toHaveLength(0);
  });

  it('respawns picked-up crate at the exact same coordinates after 6.0 s', () => {
    const crates = createCrateSlots(ICE_STADIUM_MAP);
    const slot = crates[0];
    const origX = slot.x;
    const origY = slot.y;
    const events: WorldEvent[] = [];

    const kart = makeKart({ x: origX, y: origY });
    stepCrates([slot], [kart], events, TICK_DT, () => 0.1);
    expect(slot.active).toBe(false);

    // Move kart away and tick for 5.95 s (357 ticks at 60 Hz)
    kart.x = 120;
    kart.y = 120;
    for (let i = 0; i < TICK_RATE * 6 - 3; i++) {
      stepCrates([slot], [kart], events, TICK_DT);
    }
    expect(slot.active).toBe(false);
    expect(slot.respawnTimer).toBeGreaterThan(0);

    // Remaining 3 ticks reach 6.0 s
    for (let i = 0; i < 3; i++) {
      stepCrates([slot], [kart], events, TICK_DT);
    }
    expect(slot.active).toBe(true);
    expect(slot.respawnTimer).toBe(0);
    expect(slot.x).toBe(origX);
    expect(slot.y).toBe(origY);
  });
});
