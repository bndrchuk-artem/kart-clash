import { describe, expect, it } from 'vitest';
import {
  MATCH_DURATION_SEC,
  STARTER_SKIN_ID,
  TICK_DT,
  TICK_RATE,
} from '../shared/config/balance';
import {
  applyMatchRewardToProfile,
  buildLeaderboard,
  buySkin,
  createDefaultProfile,
  equipSkin,
  getRewardForPlace,
  sanitizeProfile,
} from '../shared/core/Economy';
import { GameWorld } from '../shared/core/GameWorld';
import { SKINS } from '../shared/data/skins';
import type { KartState } from '../shared/types';

function makeKart(id: string, kills: number, deaths: number): KartState {
  return {
    id,
    name: id,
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
    kills,
    deaths,
  };
}

describe('Economy & Match Lifecycle — 180 s timer, leaderboard, rewards and skins', () => {
  it('runs a match for exactly 180 seconds and emits match_end once', () => {
    const world = new GameWorld({ mapId: 'city_polygon', seed: 7 });
    expect(world.timeRemaining).toBe(MATCH_DURATION_SEC);
    expect(world.karts).toHaveLength(6);

    const totalTicks = MATCH_DURATION_SEC * TICK_RATE;
    let matchEndEvents = 0;

    for (let i = 0; i < totalTicks - 1; i++) {
      const evs = world.step(TICK_DT);
      matchEndEvents += evs.filter((e) => e.type === 'match_end').length;
      expect(world.matchEnded).toBe(false);
    }

    const finalEvs = world.step(TICK_DT);
    matchEndEvents += finalEvs.filter((e) => e.type === 'match_end').length;

    expect(world.matchEnded).toBe(true);
    expect(world.timeRemaining).toBe(0);
    expect(matchEndEvents).toBe(1);

    // Subsequent steps after match end do nothing
    expect(world.step(TICK_DT)).toEqual([]);
  });

  it('sorts leaderboard by kills DESC -> deaths ASC -> stable tie-breaker and awards 100/75/55/40/0/0', () => {
    expect(getRewardForPlace(1)).toBe(100);
    expect(getRewardForPlace(2)).toBe(75);
    expect(getRewardForPlace(3)).toBe(55);
    expect(getRewardForPlace(4)).toBe(40);
    expect(getRewardForPlace(5)).toBe(0);
    expect(getRewardForPlace(6)).toBe(0);
    expect(getRewardForPlace(0)).toBe(0);

    const karts = [
      makeKart('k_tie_second', 4, 3),
      makeKart('k_fifth', 2, 1),
      makeKart('k_first', 7, 2),
      makeKart('k_fourth', 4, 3),
      makeKart('k_sixth', 1, 5),
      makeKart('k_second', 5, 1),
    ];

    const lb = buildLeaderboard(karts);
    expect(lb.map((e) => e.id)).toEqual([
      'k_first',
      'k_second',
      'k_tie_second',
      'k_fourth',
      'k_fifth',
      'k_sixth',
    ]);
    expect(lb.map((e) => e.place)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(lb.map((e) => e.rewardCoins)).toEqual([100, 75, 55, 40, 0, 0]);

    const profile = createDefaultProfile('k_third', 'Гравець');
    const payout = applyMatchRewardToProfile(profile, lb, 'k_tie_second');
    expect(payout.place).toBe(3);
    expect(payout.rewardCoins).toBe(55);
    expect(payout.profile.coins).toBe(55);

    const noPayout = applyMatchRewardToProfile(payout.profile, lb, 'k_fifth');
    expect(noPayout.place).toBe(5);
    expect(noPayout.rewardCoins).toBe(0);
    expect(noPayout.profile.coins).toBe(55);
  });

  it('validates 12 geometric skins, skin purchases, equipping and profile sanitization', () => {
    expect(SKINS).toHaveLength(12);
    expect(SKINS[0].id).toBe(STARTER_SKIN_ID);
    expect(SKINS[0].price).toBe(0);
    expect(SKINS.slice(1).every((s) => s.price >= 100 && s.price <= 450)).toBe(true);

    let profile = createDefaultProfile('u1', 'Артем');
    expect(profile.ownedSkins).toEqual([STARTER_SKIN_ID]);

    // Reject buying without enough coins
    const failCoins = buySkin(profile, 'cobalt_storm');
    expect(failCoins.ok).toBe(false);
    expect(failCoins.profile.coins).toBe(0);

    // Reject unknown skin or unowned equip
    expect(buySkin(profile, 'nonexistent_skin').ok).toBe(false);
    expect(equipSkin(profile, 'cobalt_storm').ok).toBe(false);

    // Buy & equip valid skin
    profile = { ...profile, coins: 250 };
    const bought = buySkin(profile, 'crimson_sprint'); // price 160
    expect(bought.ok).toBe(true);
    expect(bought.profile.coins).toBe(90);
    expect(bought.profile.ownedSkins).toContain('crimson_sprint');
    expect(bought.profile.equippedSkin).toBe('crimson_sprint');

    // Reject duplicate purchase
    expect(buySkin(bought.profile, 'crimson_sprint').ok).toBe(false);

    // Equip starter skin again
    const equipped = equipSkin(bought.profile, STARTER_SKIN_ID);
    expect(equipped.ok).toBe(true);
    expect(equipped.profile.equippedSkin).toBe(STARTER_SKIN_ID);

    // Sanitize untrusted profile
    const clean = sanitizeProfile({
      playerId: 'u2',
      nickname: '   ',
      coins: -50,
      ownedSkins: ['fake_skin', 'golden_ace'],
      equippedSkin: 'fake_skin',
    });
    expect(clean.nickname).toBe('Гравець');
    expect(clean.coins).toBe(0);
    expect(clean.ownedSkins).toEqual([STARTER_SKIN_ID, 'golden_ace']);
    expect(clean.equippedSkin).toBe(STARTER_SKIN_ID);
  });
});
