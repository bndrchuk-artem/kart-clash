import {
  CRATE_PICKUP_RADIUS,
  CRATE_RESPAWN_SEC,
  ROCKET_AMMO,
  SHOTS_AMMO,
  SPIKES_AMMO,
  SPIKES_DURATION_SEC,
  TICK_DT,
  WEAPON_DROP_WEIGHTS,
} from '../config/balance';
import type {
  ArenaMap,
  CrateSlotState,
  KartState,
  WeaponType,
  WorldEvent,
} from '../types';

/** Create fixed mystery-crate slots solely at the coordinates defined by the arena map. */
export function createCrateSlots(map: ArenaMap): CrateSlotState[] {
  return map.crateSpawns.map((pos, index) => ({
    id: `crate_${index}`,
    x: pos.x,
    y: pos.y,
    active: true,
    respawnTimer: 0,
  }));
}

/** Pick one of the three weapon types using configured weights (40% rocket, 40% shots, 20% spikes). */
export function rollRandomWeapon(rng: () => number = Math.random): WeaponType {
  const r = Math.min(0.999999999, Math.max(0, rng()));
  if (r < WEAPON_DROP_WEIGHTS.rocket) {
    return 'rocket';
  }
  if (r < WEAPON_DROP_WEIGHTS.rocket + WEAPON_DROP_WEIGHTS.shots) {
    return 'shots';
  }
  return 'spikes';
}

/** Return starting ammunition/charges for a picked-up weapon. */
export function getInitialWeaponAmmo(weapon: WeaponType): number {
  switch (weapon) {
    case 'rocket':
      return ROCKET_AMMO;
    case 'shots':
      return SHOTS_AMMO;
    case 'spikes':
      return SPIKES_AMMO;
  }
}

/**
 * A kart can pick up a crate only if it is alive, its weapon slot is empty,
 * no burst is running, and spikes are not currently active.
 */
export function canKartPickupCrate(kart: KartState): boolean {
  return (
    kart.alive &&
    kart.weapon === null &&
    kart.burstRemaining <= 0 &&
    kart.spikesTimer <= 0
  );
}

/**
 * Update fixed crate respawn timers and process pickups against eligible karts.
 */
export function stepCrates(
  crates: CrateSlotState[],
  karts: KartState[],
  events: WorldEvent[],
  dt = TICK_DT,
  rng: () => number = Math.random,
): void {
  const pickupSq = CRATE_PICKUP_RADIUS * CRATE_PICKUP_RADIUS;

  for (const crate of crates) {
    if (!crate.active) {
      crate.respawnTimer = Math.max(0, crate.respawnTimer - dt);
      if (crate.respawnTimer <= 1e-9) {
        crate.respawnTimer = 0;
        crate.active = true;
      }
      continue;
    }

    for (const kart of karts) {
      if (!canKartPickupCrate(kart)) {
        continue;
      }
      const dx = kart.x - crate.x;
      const dy = kart.y - crate.y;
      if (dx * dx + dy * dy <= pickupSq) {
        const weapon = rollRandomWeapon(rng);
        crate.active = false;
        crate.respawnTimer = CRATE_RESPAWN_SEC;

        if (weapon === 'spikes') {
          kart.weapon = null;
          kart.ammo = 0;
          kart.spikesTimer = SPIKES_DURATION_SEC;
        } else {
          kart.weapon = weapon;
          kart.ammo = getInitialWeaponAmmo(weapon);
        }

        events.push({
          type: 'crate_pickup',
          crateId: crate.id,
          kartId: kart.id,
          weapon,
          x: crate.x,
          y: crate.y,
        });

        if (weapon === 'spikes') {
          events.push({
            type: 'weapon_fired',
            kartId: kart.id,
            weapon: 'spikes',
            x: kart.x,
            y: kart.y,
            angle: kart.angle,
          });
        }
        break;
      }
    }
  }
}
