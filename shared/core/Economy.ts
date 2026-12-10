import { PLACEMENT_REWARDS, STARTER_SKIN_ID, STARTING_COINS } from '../config/balance';
import { getSkinById, isValidSkinId } from '../data/skins';
import type { KartState, LeaderboardEntry, PlayerProfile } from '../types';

export interface SkinActionResult {
  ok: boolean;
  reason?: string;
  profile: PlayerProfile;
}

/** Return coin payout for a 1-based match placement (1–6: 100, 75, 50, 30, 20, 15). */
export function getRewardForPlace(place: number): number {
  if (!Number.isInteger(place) || place < 1 || place > PLACEMENT_REWARDS.length) {
    return 0;
  }
  return PLACEMENT_REWARDS[place - 1];
}

/**
 * Sort karts by kills DESC -> deaths ASC -> stable original index / id ASC
 * and attach placement + coin rewards.
 */
export function buildLeaderboard(karts: readonly KartState[]): LeaderboardEntry[] {
  const indexed = karts.map((kart, idx) => ({ kart, idx }));
  indexed.sort((a, b) => {
    if (b.kart.kills !== a.kart.kills) {
      return b.kart.kills - a.kart.kills;
    }
    if (a.kart.deaths !== b.kart.deaths) {
      return a.kart.deaths - b.kart.deaths;
    }
    if (a.idx !== b.idx) {
      return a.idx - b.idx;
    }
    return a.kart.id.localeCompare(b.kart.id);
  });

  return indexed.map(({ kart }, i) => {
    const place = i + 1;
    return {
      id: kart.id,
      name: kart.name,
      isBot: kart.isBot,
      skinId: kart.skinId,
      kills: kart.kills,
      deaths: kart.deaths,
      place,
      rewardCoins: getRewardForPlace(place),
    };
  });
}

function cleanNickname(nickname?: string): string {
  const trimmed = (nickname ?? '').trim().slice(0, 18);
  return trimmed.length > 0 ? trimmed : 'Гравець';
}

/** Create a clean default profile with starting coins and the free starter skin. */
export function createDefaultProfile(playerId: string, nickname?: string): PlayerProfile {
  return {
    playerId,
    nickname: cleanNickname(nickname),
    coins: STARTING_COINS,
    ownedSkins: [STARTER_SKIN_ID],
    equippedSkin: STARTER_SKIN_ID,
  };
}

/** Normalize an untrusted/persisted profile object so invariants always hold. */
export function sanitizeProfile(
  raw: Partial<PlayerProfile> & { playerId: string },
): PlayerProfile {
  const ownedSet = new Set<string>([STARTER_SKIN_ID]);
  if (Array.isArray(raw.ownedSkins)) {
    for (const skinId of raw.ownedSkins) {
      if (typeof skinId === 'string' && isValidSkinId(skinId)) {
        ownedSet.add(skinId);
      }
    }
  }

  const equipped =
    typeof raw.equippedSkin === 'string' && ownedSet.has(raw.equippedSkin)
      ? raw.equippedSkin
      : STARTER_SKIN_ID;

  const coins =
    typeof raw.coins === 'number' && Number.isFinite(raw.coins)
      ? Math.max(0, Math.floor(raw.coins))
      : 0;

  return {
    playerId: raw.playerId,
    nickname: cleanNickname(raw.nickname),
    coins,
    ownedSkins: Array.from(ownedSet),
    equippedSkin: equipped,
  };
}

/** Credit placement coins to a player's profile after a finished 3-minute match. */
export function applyMatchRewardToProfile(
  profile: PlayerProfile,
  leaderboard: readonly LeaderboardEntry[],
  kartId: string,
): { profile: PlayerProfile; rewardCoins: number; place: number } {
  const entry = leaderboard.find((e) => e.id === kartId);
  const place = entry?.place ?? leaderboard.length + 1;
  const rewardCoins = entry?.rewardCoins ?? 0;

  return {
    profile: {
      ...profile,
      ownedSkins: [...profile.ownedSkins],
      coins: profile.coins + rewardCoins,
    },
    rewardCoins,
    place,
  };
}

/** Validate and execute a cosmetic skin purchase in the Garage. */
export function buySkin(profile: PlayerProfile, skinId: string): SkinActionResult {
  if (!isValidSkinId(skinId)) {
    return { ok: false, reason: 'Невідомий скін.', profile };
  }
  if (profile.ownedSkins.includes(skinId)) {
    return { ok: false, reason: 'Цей скін уже придбано.', profile };
  }

  const skin = getSkinById(skinId);
  if (profile.coins < skin.price) {
    return { ok: false, reason: 'Недостатньо монет.', profile };
  }

  return {
    ok: true,
    profile: {
      ...profile,
      coins: profile.coins - skin.price,
      ownedSkins: [...profile.ownedSkins, skinId],
      equippedSkin: skinId,
    },
  };
}

/** Equip a skin that the player already owns. */
export function equipSkin(profile: PlayerProfile, skinId: string): SkinActionResult {
  if (!isValidSkinId(skinId)) {
    return { ok: false, reason: 'Невідомий скін.', profile };
  }
  if (!profile.ownedSkins.includes(skinId)) {
    return { ok: false, reason: 'Скін ще не придбано.', profile };
  }

  return {
    ok: true,
    profile: {
      ...profile,
      ownedSkins: [...profile.ownedSkins],
      equippedSkin: skinId,
    },
  };
}
