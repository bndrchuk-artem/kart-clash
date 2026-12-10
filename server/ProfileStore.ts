import fs from 'node:fs';
import path from 'node:path';
import {
  applyMatchRewardToProfile,
  buySkin as applyBuySkin,
  createDefaultProfile,
  equipSkin as applyEquipSkin,
  sanitizeProfile,
  type SkinActionResult,
} from '../shared/core/Economy';
import type { LeaderboardEntry, PlayerProfile } from '../shared/types';

function cloneProfile(p: PlayerProfile): PlayerProfile {
  return {
    ...p,
    ownedSkins: [...p.ownedSkins],
  };
}

/**
 * Authoritative JSON profile store keyed by anonymous playerId.
 * Uses atomic temp-file writes to prevent corruption on server restart.
 */
export class ProfileStore {
  private readonly filePath: string;
  private readonly profiles = new Map<string, PlayerProfile>();

  constructor(
    filePath = path.resolve(process.cwd(), 'server', 'data', 'profiles.json'),
  ) {
    this.filePath = filePath;
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) {
        return;
      }
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.trim()) {
        return;
      }
      const parsed = JSON.parse(raw) as Record<string, Partial<PlayerProfile>>;
      if (!parsed || typeof parsed !== 'object') {
        return;
      }
      for (const [id, data] of Object.entries(parsed)) {
        if (!id || typeof id !== 'string') continue;
        this.profiles.set(id, sanitizeProfile({ ...data, playerId: id }));
      }
    } catch {
      // Fall back to empty store if profiles file is unreadable or corrupt.
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });

    const serialized: Record<string, PlayerProfile> = {};
    for (const [id, profile] of this.profiles.entries()) {
      serialized[id] = profile;
    }

    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(serialized, null, 2), 'utf8');

    try {
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      // Fallback for Windows NTFS if target file is momentarily locked.
      fs.copyFileSync(tmpPath, this.filePath);
      fs.unlinkSync(tmpPath);
    }
  }

  public get(playerId: string): PlayerProfile | null {
    const p = this.profiles.get(playerId);
    return p ? cloneProfile(p) : null;
  }

  /**
   * Retrieve an existing profile or create a new default one, updating nickname
   * and (only if already owned) equippedSkin.
   */
  public getOrCreate(
    playerId: string,
    nickname?: string,
    requestedEquippedSkin?: string,
  ): PlayerProfile {
    const cleanId = playerId.trim().slice(0, 64);
    const existing = this.profiles.get(cleanId);
    let dirty = false;

    let profile: PlayerProfile;
    if (!existing) {
      profile = createDefaultProfile(cleanId, nickname);
      this.profiles.set(cleanId, profile);
      dirty = true;
    } else {
      profile = existing;
      const trimmedNick = (nickname ?? '').trim().slice(0, 18);
      if (trimmedNick.length > 0 && trimmedNick !== profile.nickname) {
        profile.nickname = trimmedNick;
        dirty = true;
      }
      if (
        typeof requestedEquippedSkin === 'string' &&
        requestedEquippedSkin !== profile.equippedSkin &&
        profile.ownedSkins.includes(requestedEquippedSkin)
      ) {
        profile.equippedSkin = requestedEquippedSkin;
        dirty = true;
      }
    }

    if (dirty) {
      this.save();
    }
    return cloneProfile(profile);
  }

  /** Credit 1st–4th placement coins after a 3-minute match and persist atomically. */
  public creditMatchReward(
    playerId: string,
    leaderboard: readonly LeaderboardEntry[],
  ): { profile: PlayerProfile; rewardCoins: number; place: number } | null {
    const existing = this.profiles.get(playerId);
    if (!existing) {
      return null;
    }
    const result = applyMatchRewardToProfile(existing, leaderboard, playerId);
    this.profiles.set(playerId, result.profile);
    if (result.rewardCoins > 0) {
      this.save();
    }
    return {
      profile: cloneProfile(result.profile),
      rewardCoins: result.rewardCoins,
      place: result.place,
    };
  }

  public buySkin(playerId: string, skinId: string): SkinActionResult {
    const existing = this.profiles.get(playerId);
    if (!existing) {
      return {
        ok: false,
        reason: 'Профіль гравця не ідентифіковано.',
        profile: createDefaultProfile(playerId),
      };
    }
    const result = applyBuySkin(existing, skinId);
    if (result.ok) {
      this.profiles.set(playerId, result.profile);
      this.save();
    }
    return {
      ok: result.ok,
      reason: result.reason,
      profile: cloneProfile(result.profile),
    };
  }

  public equipSkin(playerId: string, skinId: string): SkinActionResult {
    const existing = this.profiles.get(playerId);
    if (!existing) {
      return {
        ok: false,
        reason: 'Профіль гравця не ідентифіковано.',
        profile: createDefaultProfile(playerId),
      };
    }
    const result = applyEquipSkin(existing, skinId);
    if (result.ok) {
      this.profiles.set(playerId, result.profile);
      this.save();
    }
    return {
      ok: result.ok,
      reason: result.reason,
      profile: cloneProfile(result.profile),
    };
  }
}
