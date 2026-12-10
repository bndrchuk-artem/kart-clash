import type { ArenaMap, MapId } from '../types';

export const CITY_POLYGON_MAP: ArenaMap = {
  id: 'city_polygon',
  name: 'Міський полігон',
  width: 1600,
  height: 1000,
  wallThickness: 40,
  theme: 'city',
  obstacles: [
    { cx: 800, cy: 414, w: 180, h: 32, angle: 0 },
    { cx: 800, cy: 586, w: 180, h: 32, angle: 0 },
    { cx: 580, cy: 330, w: 105, h: 26, angle: -0.78 },
    { cx: 1020, cy: 330, w: 105, h: 26, angle: 0.78 },
    { cx: 580, cy: 670, w: 105, h: 26, angle: 0.78 },
    { cx: 1020, cy: 670, w: 105, h: 26, angle: -0.78 },
    { cx: 260, cy: 203, w: 130, h: 26, angle: 0 },
    { cx: 208, cy: 256, w: 26, h: 80, angle: 0 },
    { cx: 360, cy: 377, w: 130, h: 26, angle: 0 },
    { cx: 412, cy: 324, w: 26, h: 80, angle: 0 },
    { cx: 1340, cy: 797, w: 130, h: 26, angle: 0 },
    { cx: 1392, cy: 744, w: 26, h: 80, angle: 0 },
    { cx: 1240, cy: 623, w: 130, h: 26, angle: 0 },
    { cx: 1188, cy: 676, w: 26, h: 80, angle: 0 },
    { cx: 267, cy: 764, w: 170, h: 26, angle: 0.68 },
    { cx: 363, cy: 646, w: 170, h: 26, angle: 0.68 },
    { cx: 1333, cy: 236, w: 170, h: 26, angle: 0.68 },
    { cx: 1237, cy: 354, w: 170, h: 26, angle: 0.68 },
  ],
  crateSpawns: [
    { x: 800, y: 500 },
    { x: 800, y: 255 },
    { x: 800, y: 745 },
    { x: 135, y: 500 },
    { x: 1465, y: 500 },
    { x: 310, y: 290 },
    { x: 1285, y: 295 },
    { x: 315, y: 705 },
    { x: 1290, y: 710 },
    { x: 120, y: 120 },
    { x: 1480, y: 120 },
    { x: 120, y: 880 },
    { x: 1480, y: 880 },
  ],
  kartSpawns: [
    { x: 350, y: 115, angle: 0 },
    { x: 800, y: 115, angle: 1.57 },
    { x: 1250, y: 115, angle: 3.14 },
    { x: 1480, y: 310, angle: 1.57 },
    { x: 1480, y: 690, angle: -1.57 },
    { x: 1250, y: 885, angle: 3.14 },
    { x: 350, y: 885, angle: 0 },
    { x: 120, y: 310, angle: 1.57 },
  ],
};

export const ICE_STADIUM_MAP: ArenaMap = {
  id: 'ice_stadium',
  name: 'Крижаний стадіон',
  width: 1600,
  height: 1000,
  wallThickness: 40,
  theme: 'ice',
  obstacles: [
    { cx: 800, cy: 500, w: 150, h: 130, angle: 0 },
    { cx: 800, cy: 230, w: 250, h: 32, angle: 0 },
    { cx: 800, cy: 770, w: 250, h: 32, angle: 0 },
    { cx: 290, cy: 214, w: 160, h: 28, angle: 0 },
    { cx: 224, cy: 283, w: 28, h: 110, angle: 0 },
    { cx: 400, cy: 426, w: 160, h: 28, angle: 0 },
    { cx: 466, cy: 357, w: 28, h: 110, angle: 0 },
    { cx: 1310, cy: 786, w: 160, h: 28, angle: 0 },
    { cx: 1376, cy: 717, w: 28, h: 110, angle: 0 },
    { cx: 1200, cy: 574, w: 160, h: 28, angle: 0 },
    { cx: 1134, cy: 643, w: 28, h: 110, angle: 0 },
    { cx: 292, cy: 743, w: 190, h: 28, angle: 0.68 },
    { cx: 398, cy: 617, w: 190, h: 28, angle: 0.68 },
    { cx: 1308, cy: 257, w: 190, h: 28, angle: 0.68 },
    { cx: 1202, cy: 383, w: 190, h: 28, angle: 0.68 },
  ],
  crateSpawns: [
    { x: 800, y: 340 },
    { x: 800, y: 660 },
    { x: 345, y: 320 },
    { x: 1255, y: 320 },
    { x: 345, y: 680 },
    { x: 1255, y: 680 },
    { x: 140, y: 500 },
    { x: 1460, y: 500 },
    { x: 125, y: 125 },
    { x: 1475, y: 125 },
    { x: 125, y: 875 },
    { x: 1475, y: 875 },
  ],
  kartSpawns: [
    { x: 360, y: 120, angle: 0 },
    { x: 800, y: 120, angle: 1.57 },
    { x: 1240, y: 120, angle: 3.14 },
    { x: 1475, y: 320, angle: 1.57 },
    { x: 1475, y: 680, angle: -1.57 },
    { x: 1240, y: 880, angle: 3.14 },
    { x: 360, y: 880, angle: 0 },
    { x: 125, y: 320, angle: 1.57 },
  ],
};

export const MAPS: Record<MapId, ArenaMap> = {
  city_polygon: CITY_POLYGON_MAP,
  ice_stadium: ICE_STADIUM_MAP,
};

export const MAP_LIST: readonly ArenaMap[] = [CITY_POLYGON_MAP, ICE_STADIUM_MAP];
export const DEFAULT_MAP_ID: MapId = 'city_polygon';

export function getArenaMap(id: string): ArenaMap {
  if (id === 'ice_stadium') {
    return ICE_STADIUM_MAP;
  }
  return CITY_POLYGON_MAP;
}
