import { describe, expect, it } from 'vitest';
import {
  CRATE_RESPAWN_SEC,
  ROCKET_AMMO,
  SHOTS_AMMO,
  SPIKES_DURATION_SEC,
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
    burstRemaining: 0,
    burstTimer: 0,
    spikesTimer: 0,
    fireCooldown: 0,
    lastProcessedFireSeq: 0,
    kills: 0,
    deaths: 0,
    ...overrides,
  };
}

describe('Crates — fixed spawns, 40/40/20 weights, auto-spikes & 10.0 s respawn', () => {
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

  it('uses 40% rocket / 40% shots / 20% spikes probabilities and auto-activates spikes on pickup', () => {
    expect(rollRandomWeapon(() => 0.05)).toBe('rocket');
    expect(rollRandomWeapon(() => 0.39)).toBe('rocket');
    expect(rollRandomWeapon(() => 0.41)).toBe('shots');
    expect(rollRandomWeapon(() => 0.79)).toBe('shots');
    expect(rollRandomWeapon(() => 0.81)).toBe('spikes');
    expect(rollRandomWeapon(() => 0.99)).toBe('spikes');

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
    stepCrates([c2], [k2], events, TICK_DT, () => 0.55);
    expect(k2.weapon).toBe('shots');
    expect(k2.ammo).toBe(SHOTS_AMMO);

    const k3 = makeKart({ id: 'k3', x: 800, y: 745 });
    const c3 = { ...crates[2] };
    stepCrates([c3], [k3], events, TICK_DT, () => 0.9);
    // Spikes auto-activate immediately on pickup for 6.0 s
    expect(k3.weapon).toBeNull();
    expect(k3.ammo).toBe(0);
    expect(k3.spikesTimer).toBe(SPIKES_DURATION_SEC);
    expect(events.some((e) => e.type === 'weapon_fired' && e.weapon === 'spikes')).toBe(true);
  });

  it('ignores crate pickup when weapon slot is occupied, burst is active, or spikes are active', () => {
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

    const burstingKart = makeKart({
      x: slot.x,
      y: slot.y,
      weapon: null,
      ammo: 2,
      burstRemaining: 2,
      burstTimer: 0.2,
    });
    expect(canKartPickupCrate(burstingKart)).toBe(false);
    stepCrates([slot], [burstingKart], events, TICK_DT);
    expect(slot.active).toBe(true);

    const spikedKart = makeKart({
      x: slot.x,
      y: slot.y,
      weapon: null,
      ammo: 0,
      spikesTimer: 4.0,
    });
    expect(canKartPickupCrate(spikedKart)).toBe(false);
    stepCrates([slot], [spikedKart], events, TICK_DT);
    expect(slot.active).toBe(true);
    expect(spikedKart.weapon).toBeNull();
    expect(events).toHaveLength(0);
  });

  it('respawns picked-up crate at the exact same coordinates after 10.0 s', () => {
    const crates = createCrateSlots(ICE_STADIUM_MAP);
    const slot = crates[0];
    const origX = slot.x;
    const origY = slot.y;
    const events: WorldEvent[] = [];

    const kart = makeKart({ x: origX, y: origY });
    stepCrates([slot], [kart], events, TICK_DT, () => 0.1);
    expect(slot.active).toBe(false);
    expect(slot.respawnTimer).toBe(10.0);

    // Move kart away and tick for 9.95 s (597 ticks at 60 Hz)
    kart.x = 120;
    kart.y = 120;
    for (let i = 0; i < TICK_RATE * 10 - 3; i++) {
      stepCrates([slot], [kart], events, TICK_DT);
    }
    expect(slot.active).toBe(false);
    expect(slot.respawnTimer).toBeGreaterThan(0);

    // Remaining 3 ticks reach 10.0 s
    for (let i = 0; i < 3; i++) {
      stepCrates([slot], [kart], events, TICK_DT);
    }
    expect(slot.active).toBe(true);
    expect(slot.respawnTimer).toBe(0);
    expect(slot.x).toBe(origX);
    expect(slot.y).toBe(origY);
  });
});
