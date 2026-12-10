import type { SkinDef } from '../types';

export const SKINS: readonly SkinDef[] = [
  {
    id: 'classic_red',
    name: 'Класичний червоний',
    pattern: 'solid',
    primaryColor: '#e63946',
    secondaryColor: '#e63946',
    price: 0,
  },
  {
    id: 'cobalt_storm',
    name: 'Кобальтовий шторм',
    pattern: 'solid',
    primaryColor: '#2563eb',
    secondaryColor: '#2563eb',
    price: 100,
  },
  {
    id: 'emerald_drive',
    name: 'Смарагдовий драйв',
    pattern: 'solid',
    primaryColor: '#10b981',
    secondaryColor: '#10b981',
    price: 120,
  },
  {
    id: 'crimson_sprint',
    name: 'Багряний спринт',
    pattern: 'center-stripe',
    primaryColor: '#e63946',
    secondaryColor: '#ffffff',
    price: 160,
  },
  {
    id: 'night_flash',
    name: 'Нічний спалах',
    pattern: 'center-stripe',
    primaryColor: '#1e293b',
    secondaryColor: '#ffd166',
    price: 200,
  },
  {
    id: 'asphalt_turbo',
    name: 'Асфальт турбо',
    pattern: 'twin-stripes',
    primaryColor: '#3d405b',
    secondaryColor: '#f4a261',
    price: 240,
  },
  {
    id: 'arctic_line',
    name: 'Арктичний рейс',
    pattern: 'twin-stripes',
    primaryColor: '#0284c7',
    secondaryColor: '#e0f2fe',
    price: 260,
  },
  {
    id: 'ukraine_spirit',
    name: 'Синьо-жовтий дух',
    pattern: 'split-lr',
    primaryColor: '#3a86ff',
    secondaryColor: '#ffbe0b',
    price: 300,
  },
  {
    id: 'mint_ice',
    name: "М'ятний лід",
    pattern: 'split-fb',
    primaryColor: '#06d6a0',
    secondaryColor: '#f1faee',
    price: 340,
  },
  {
    id: 'magma_core',
    name: 'Магмовий корпус',
    pattern: 'split-fb',
    primaryColor: '#dc2626',
    secondaryColor: '#facc15',
    price: 380,
  },
  {
    id: 'neon_vortex',
    name: 'Неоновий вихор',
    pattern: 'diagonal',
    primaryColor: '#8338ec',
    secondaryColor: '#00bbf9',
    price: 420,
  },
  {
    id: 'golden_ace',
    name: 'Золотий ас',
    pattern: 'diagonal',
    primaryColor: '#111827',
    secondaryColor: '#ffb703',
    price: 450,
  },
];

export const SKIN_MAP: Readonly<Record<string, SkinDef>> = Object.fromEntries(
  SKINS.map((skin) => [skin.id, skin]),
);

export function getSkinById(id: string): SkinDef {
  return SKIN_MAP[id] ?? SKINS[0];
}

export function isValidSkinId(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(SKIN_MAP, id);
}
