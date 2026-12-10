import { LOCAL_STORAGE_PROFILE_KEY } from '../../shared/config/balance';
import {
  applyMatchRewardToProfile,
  buySkin,
  createDefaultProfile,
  equipSkin,
  sanitizeProfile,
  type SkinActionResult,
} from '../../shared/core/Economy';
import type { LeaderboardEntry, PlayerProfile } from '../../shared/types';

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

function generateDefaultNickname(): string {
  const num = 100 + Math.floor(Math.random() * 900);
  return `Гонщик-${num}`;
}

/**
 * Manages the anonymous player profile in localStorage (UUID playerId, nickname, coins, skins).
 */
export class LocalProfileStore {
  private profile: PlayerProfile;

  constructor() {
    this.profile = this.loadProfile();
  }

  public loadProfile(): PlayerProfile {
    try {
      const raw = window.localStorage.getItem(LOCAL_STORAGE_PROFILE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
        if (parsed && typeof parsed.playerId === 'string' && parsed.playerId.trim().length > 0) {
          const clean = sanitizeProfile({
            ...parsed,
            playerId: parsed.playerId,
          });
          this.saveProfile(clean);
          return clean;
        }
      }
    } catch {
      // Ignore corrupt storage and recreate default profile below.
    }

    const fresh = createDefaultProfile(generateUuidV4(), generateDefaultNickname());
    this.saveProfile(fresh);
    return fresh;
  }

  public getProfile(): PlayerProfile {
    return {
      ...this.profile,
      ownedSkins: [...this.profile.ownedSkins],
    };
  }

  public saveProfile(next: PlayerProfile): PlayerProfile {
    const clean = sanitizeProfile(next);
    this.profile = clean;
    try {
      window.localStorage.setItem(LOCAL_STORAGE_PROFILE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore storage quota / private mode restrictions.
    }
    return this.getProfile();
  }

  public setNickname(nickname: string): PlayerProfile {
    const trimmed = nickname.trim().slice(0, 18);
    const updated: PlayerProfile = {
      ...this.profile,
      nickname: trimmed.length > 0 ? trimmed : this.profile.nickname,
    };
    return this.saveProfile(updated);
  }

  public buySkinOffline(skinId: string): SkinActionResult {
    const res = buySkin(this.profile, skinId);
    if (res.ok) {
      this.saveProfile(res.profile);
    }
    return {
      ok: res.ok,
      reason: res.reason,
      profile: this.getProfile(),
    };
  }

  public equipSkinOffline(skinId: string): SkinActionResult {
    const res = equipSkin(this.profile, skinId);
    if (res.ok) {
      this.saveProfile(res.profile);
    }
    return {
      ok: res.ok,
      reason: res.reason,
      profile: this.getProfile(),
    };
  }

  public applyOfflineMatchReward(
    leaderboard: readonly LeaderboardEntry[],
    kartId: string,
  ): { profile: PlayerProfile; rewardCoins: number; place: number } {
    const res = applyMatchRewardToProfile(this.profile, leaderboard, kartId);
    const saved = this.saveProfile(res.profile);
    return {
      profile: saved,
      rewardCoins: res.rewardCoins,
      place: res.place,
    };
  }

  public syncFromServer(serverProfile: PlayerProfile): PlayerProfile {
    const merged = sanitizeProfile({
      ...serverProfile,
      playerId: this.profile.playerId,
    });
    return this.saveProfile(merged);
  }
}
