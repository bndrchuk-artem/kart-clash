import { describe, expect, it } from 'vitest';
import { distancePointToOBB } from '../shared/core/Physics';
import { CITY_POLYGON_MAP, ICE_STADIUM_MAP, MAP_LIST } from '../shared/data/maps';

describe('Maps — OBB geometry and spawn point clearance validation', () => {
  it('defines exact obstacle, crate, and kart spawn counts for both approved arenas', () => {
    expect(CITY_POLYGON_MAP.width).toBe(1600);
    expect(CITY_POLYGON_MAP.height).toBe(1000);
    expect(CITY_POLYGON_MAP.wallThickness).toBe(40);
    expect(CITY_POLYGON_MAP.obstacles).toHaveLength(18);
    expect(CITY_POLYGON_MAP.crateSpawns).toHaveLength(13);
    expect(CITY_POLYGON_MAP.kartSpawns).toHaveLength(8);

    expect(ICE_STADIUM_MAP.width).toBe(1600);
    expect(ICE_STADIUM_MAP.height).toBe(1000);
    expect(ICE_STADIUM_MAP.wallThickness).toBe(40);
    expect(ICE_STADIUM_MAP.obstacles).toHaveLength(15);
    expect(ICE_STADIUM_MAP.crateSpawns).toHaveLength(12);
    expect(ICE_STADIUM_MAP.kartSpawns).toHaveLength(8);
  });

  it('includes both straight and diagonal OBB obstacles on both maps', () => {
    for (const map of MAP_LIST) {
      const hasStraight = map.obstacles.some((o) => Math.abs(o.angle) < 1e-6);
      const hasDiagonal = map.obstacles.some((o) => Math.abs(o.angle) > 0.1);
      expect(hasStraight).toBe(true);
      expect(hasDiagonal).toBe(true);
    }
  });

  it('keeps every crateSpawn and kartSpawn >= 40 px from inner walls and every OBB, and >= 60 px apart', () => {
    for (const map of MAP_LIST) {
      const wt = map.wallThickness;
      const allPoints = [
        ...map.crateSpawns.map((p, idx) => ({ ...p, label: `${map.id}:C${idx + 1}` })),
        ...map.kartSpawns.map((p, idx) => ({ x: p.x, y: p.y, label: `${map.id}:S${idx + 1}` })),
      ];

      for (const pt of allPoints) {
        const wallClearance = Math.min(
          pt.x - wt,
          map.width - wt - pt.x,
          pt.y - wt,
          map.height - wt - pt.y,
        );
        expect(wallClearance, `${pt.label} wall clearance`).toBeGreaterThanOrEqual(40);

        for (const obb of map.obstacles) {
          const obbDist = distancePointToOBB(pt.x, pt.y, obb);
          expect(obbDist, `${pt.label} OBB clearance`).toBeGreaterThanOrEqual(40);
        }
      }

      for (let i = 0; i < allPoints.length; i++) {
        for (let j = i + 1; j < allPoints.length; j++) {
          const dist = Math.hypot(
            allPoints[i].x - allPoints[j].x,
            allPoints[i].y - allPoints[j].y,
          );
          expect(dist, `${allPoints[i].label} vs ${allPoints[j].label}`).toBeGreaterThanOrEqual(
            60,
          );
        }
      }
    }
  });
});
