import { MAP_LIST } from '../../shared/data/maps';
import { getSkinById, SKINS } from '../../shared/data/skins';
import type {
  LeaderboardEntry,
  MapId,
  PlayerProfile,
  RoomInfo,
  WeaponType,
  WorldEvent,
  WorldSnapshot,
} from '../../shared/types';
import { renderKartPreviewOnCanvas } from '../game/KartRenderer';
import { renderArenaPreviewOnCanvas } from './ArenaPreview';

export interface UIActions {
  onNicknameChange: (name: string) => void;
  onMapSelect: (mapId: MapId) => void;
  onCreatePrivateRoom: (withBots: boolean) => void;
  onJoinPrivateRoom: (code: string) => void;
  onPlayOfflineBots: () => void;
  onBuySkin: (skinId: string) => void;
  onEquipSkin: (skinId: string) => void;
  onToggleMute: () => boolean;
  onResumeGame: () => void;
  onExitToMenu: () => void;
  onPlayAgain: () => void;
}

const WEAPON_LABELS: Record<WeaponType, string> = {
  rocket: 'Ракета',
  shots: 'Автомат',
  spikes: 'Шипи',
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createHeadphonesIcon(muted: boolean): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const band = document.createElementNS(SVG_NS, 'path');
  band.setAttribute('d', 'M4 14v-2a8 8 0 0 1 16 0v2');
  band.setAttribute('stroke', 'currentColor');
  band.setAttribute('stroke-width', '2.1');
  band.setAttribute('stroke-linecap', 'round');

  const leftCup = document.createElementNS(SVG_NS, 'rect');
  leftCup.setAttribute('x', '3');
  leftCup.setAttribute('y', '13');
  leftCup.setAttribute('width', '4.2');
  leftCup.setAttribute('height', '7');
  leftCup.setAttribute('rx', '2');
  leftCup.setAttribute('fill', 'currentColor');

  const rightCup = document.createElementNS(SVG_NS, 'rect');
  rightCup.setAttribute('x', '16.8');
  rightCup.setAttribute('y', '13');
  rightCup.setAttribute('width', '4.2');
  rightCup.setAttribute('height', '7');
  rightCup.setAttribute('rx', '2');
  rightCup.setAttribute('fill', 'currentColor');

  svg.append(band, leftCup, rightCup);

  if (muted) {
    const slash = document.createElementNS(SVG_NS, 'line');
    slash.setAttribute('x1', '3.5');
    slash.setAttribute('y1', '3.5');
    slash.setAttribute('x2', '20.5');
    slash.setAttribute('y2', '20.5');
    slash.setAttribute('stroke', '#ef4444');
    slash.setAttribute('stroke-width', '2.6');
    slash.setAttribute('stroke-linecap', 'round');
    svg.append(slash);
  }

  return svg;
}

function renderSoundButton(btn: HTMLButtonElement, muted: boolean): void {
  btn.textContent = '';
  btn.append(createHeadphonesIcon(muted));
  btn.classList.toggle('muted', muted);
  btn.setAttribute('aria-pressed', String(muted));
  btn.setAttribute('aria-label', muted ? 'Увімкнути звук' : 'Вимкнути звук');
  btn.title = muted ? 'Звук вимкнено' : 'Звук увімкнено';
}

/**
 * Ukrainian HTML/CSS HUD & menu controller built on native <dialog> top-layer modals
 * and safe DOM text updates (zero untrusted innerHTML).
 */
export class UIController {
  private readonly root: HTMLElement;
  private readonly actions: UIActions;

  private profile: PlayerProfile;
  private selectedMapId: MapId = 'city_polygon';
  private muted: boolean;
  private killFeedItems: Array<{ killer: string; victim: string; weapon: WeaponType }> = [];
  private currentMode: 'menu' | 'offline' | 'online' = 'menu';
  private lastTimerSec = -1;
  private lastLbKey = '';
  private lastBannerText = '';

  // Screens & modals
  private menuScreen!: HTMLElement;
  private hudLayer!: HTMLElement;
  private garageDialog!: HTMLDialogElement;
  private roomDialog!: HTMLDialogElement;
  private pauseDialog!: HTMLDialogElement;
  private resultsDialog!: HTMLDialogElement;
  private toastEl!: HTMLElement;
  private toastTimer: number | null = null;

  // Menu widgets
  private menuCoinsValue!: HTMLElement;
  private menuPreviewCanvas!: HTMLCanvasElement;
  private menuSkinName!: HTMLElement;
  private nicknameInput!: HTMLInputElement;
  private mapButtons = new Map<MapId, HTMLButtonElement>();
  private menuSoundBtn!: HTMLButtonElement;

  // Garage widgets
  private garageCoinsValue!: HTMLElement;
  private skinsGrid!: HTMLElement;

  // Private room modal widgets
  private roomBotsCheckbox!: HTMLInputElement;
  private roomCodeInput!: HTMLInputElement;

  // HUD widgets
  private hudCoinsValue!: HTMLElement;
  private hudModeBadge!: HTMLElement;
  private hudKillFeed!: HTMLElement;
  private hudArenaName!: HTMLElement;
  private hudTimer!: HTMLElement;
  private hudLeaderboard!: HTMLElement;
  private hudRespawnBanner!: HTMLElement;
  private pauseSoundBtn!: HTMLButtonElement;

  // Results widgets
  private resultsSubtitle!: HTMLElement;
  private resultsTableBody!: HTMLElement;
  private resultsBalanceNote!: HTMLElement;

  constructor(
    root: HTMLElement,
    initialProfile: PlayerProfile,
    initialMuted: boolean,
    actions: UIActions,
  ) {
    this.root = root;
    this.profile = initialProfile;
    this.muted = initialMuted;
    this.actions = actions;

    this.buildDom();
    this.syncProfile(initialProfile);
    this.showMainMenu();
  }

  private buildDom(): void {
    this.root.textContent = '';

    // 1. Main Menu
    this.menuScreen = el('div', 'menu-screen');
    const card = el('div', 'glass-panel menu-card');

    const head = el('div', 'menu-header');
    const brandWrap = el('div');
    brandWrap.append(el('div', 'brand-title', 'KART CLASH'));

    const headActions = el('div', 'header-actions');
    const coinsBadge = el('div', 'coins-badge');
    this.menuCoinsValue = el('span', undefined, '0 монет');
    coinsBadge.append(el('span', 'coin-dot'), this.menuCoinsValue);

    this.menuSoundBtn = el('button', 'icon-btn sound-icon-btn');
    this.menuSoundBtn.type = 'button';
    renderSoundButton(this.menuSoundBtn, this.muted);
    this.menuSoundBtn.addEventListener('click', () => this.handleToggleMute());
    headActions.append(coinsBadge, this.menuSoundBtn);
    head.append(brandWrap, headActions);

    const grid = el('div', 'menu-grid');

    // Left: Kart preview + Garage button
    const previewBox = el('div', 'preview-box');
    this.menuPreviewCanvas = el('canvas');
    this.menuPreviewCanvas.width = 160;
    this.menuPreviewCanvas.height = 96;

    const skinCaption = el('div', 'skin-caption');
    skinCaption.append('Активний скін: ');
    this.menuSkinName = el('strong');
    skinCaption.append(this.menuSkinName);

    const garageBtn = el('button', 'btn-gold', 'Гараж (Магазин скінів)');
    garageBtn.type = 'button';
    garageBtn.addEventListener('click', () => this.openGarage());

    previewBox.append(this.menuPreviewCanvas, skinCaption, garageBtn);

    // Right: Nickname + Arena selector
    const formCol = el('div', 'room-actions-stack');
    const nickGroup = el('div', 'field-group');
    const nickLabel = el('label', undefined, 'Ваш нікнейм');
    nickLabel.htmlFor = 'kc-nickname-input';
    this.nicknameInput = el('input');
    this.nicknameInput.id = 'kc-nickname-input';
    this.nicknameInput.type = 'text';
    this.nicknameInput.maxLength = 18;
    this.nicknameInput.placeholder = 'Введіть нікнейм...';
    this.nicknameInput.addEventListener('change', () => {
      this.actions.onNicknameChange(this.nicknameInput.value);
    });
    nickGroup.append(nickLabel, this.nicknameInput);

    const mapGroup = el('div', 'field-group');
    mapGroup.append(el('label', undefined, 'АРЕНА'));
    const mapRow = el('div', 'map-selector');
    for (const map of MAP_LIST) {
      const btn = el('button', `map-tile ${map.id === this.selectedMapId ? 'active' : ''}`);
      btn.type = 'button';
      btn.dataset.mapId = map.id;
      btn.setAttribute('aria-label', map.name);
      btn.title = map.name;

      const previewCanvas = el('canvas', 'map-preview-canvas');
      previewCanvas.width = 240;
      previewCanvas.height = 150;
      renderArenaPreviewOnCanvas(previewCanvas, map);

      btn.append(previewCanvas, el('span', 'map-tile-caption', map.name));
      btn.addEventListener('click', () => {
        this.selectedMapId = map.id;
        for (const [id, b] of this.mapButtons.entries()) {
          b.classList.toggle('active', id === map.id);
        }
        this.actions.onMapSelect(map.id);
      });
      this.mapButtons.set(map.id, btn);
      mapRow.append(btn);
    }
    mapGroup.append(mapRow);
    formCol.append(nickGroup, mapGroup);

    grid.append(previewBox, formCol);

    const modeButtons = el('div', 'mode-buttons');
    const privateBtn = el('button', 'btn-primary', 'Грати (приватна кімната)');
    privateBtn.type = 'button';
    privateBtn.addEventListener('click', () => this.openRoomDialog());

    const botsBtn = el('button', 'btn-secondary', 'Гра з ботами (Офлайн)');
    botsBtn.type = 'button';
    botsBtn.addEventListener('click', () => this.actions.onPlayOfflineBots());

    modeButtons.append(privateBtn, botsBtn);

    const controlsStrip = el(
      'div',
      'controls-strip',
      'Керування: Миша — кермо • ЛКМ (утримання) — газ • Пробіл — постріл / шипи • Esc — пауза',
    );

    card.append(head, grid, modeButtons, controlsStrip);
    this.menuScreen.append(card);

    // 2. Garage Modal (<dialog>)
    this.garageDialog = el('dialog', 'garage-dialog');
    this.garageDialog.setAttribute('aria-labelledby', 'garage-title');
    const gHead = el('div', 'dialog-head');
    const gTitle = el('h1', undefined, 'Гараж — Магазин скінів');
    gTitle.id = 'garage-title';
    const gRight = el('div', 'header-actions');
    const gCoins = el('div', 'coins-badge');
    this.garageCoinsValue = el('span', undefined, '0 монет');
    gCoins.append(el('span', 'coin-dot'), this.garageCoinsValue);
    const gClose = el('button', 'icon-btn close-x-btn', '×');
    gClose.type = 'button';
    gClose.setAttribute('aria-label', 'Закрити');
    gClose.title = 'Закрити';
    gClose.addEventListener('click', () => this.garageDialog.close());
    gRight.append(gCoins, gClose);
    gHead.append(gTitle, gRight);

    this.skinsGrid = el('div', 'skins-grid');
    this.garageDialog.append(gHead, this.skinsGrid);

    // 3. Private Room Modal (<dialog>)
    this.roomDialog = el('dialog', 'room-dialog');
    this.roomDialog.setAttribute('aria-labelledby', 'room-dialog-title');
    const rHead = el('div', 'dialog-head');
    const rTitle = el('h1', undefined, 'Приватна кімната');
    rTitle.id = 'room-dialog-title';
    const rClose = el('button', 'icon-btn close-x-btn', '×');
    rClose.type = 'button';
    rClose.setAttribute('aria-label', 'Закрити');
    rClose.title = 'Закрити';
    rClose.addEventListener('click', () => this.roomDialog.close());
    rHead.append(rTitle, rClose);

    const rBody = el('div', 'room-actions-stack');
    const botsLabel = el('label', 'checkbox-row');
    botsLabel.htmlFor = 'kc-room-bots-checkbox';
    this.roomBotsCheckbox = el('input');
    this.roomBotsCheckbox.id = 'kc-room-bots-checkbox';
    this.roomBotsCheckbox.type = 'checkbox';
    this.roomBotsCheckbox.checked = true;
    botsLabel.append(
      this.roomBotsCheckbox,
      el('span', 'checkbox-label-text', 'Боти'),
    );

    const createRoomBtn = el('button', 'btn-primary', 'Створити нову кімнату');
    createRoomBtn.type = 'button';
    createRoomBtn.addEventListener('click', () => {
      const withBots = this.roomBotsCheckbox.checked;
      this.roomDialog.close();
      this.actions.onCreatePrivateRoom(withBots);
    });

    const joinGroup = el('div', 'field-group');
    const joinLabel = el('label', undefined, 'Або приєднатися за 4-символьним кодом');
    joinLabel.htmlFor = 'kc-room-code-input';
    const joinRow = el('div', 'join-row');
    this.roomCodeInput = el('input', 'code-input');
    this.roomCodeInput.id = 'kc-room-code-input';
    this.roomCodeInput.type = 'text';
    this.roomCodeInput.maxLength = 4;
    this.roomCodeInput.placeholder = 'ABCD';
    const joinSubmitBtn = el('button', 'btn-secondary', 'Увійти');
    joinSubmitBtn.type = 'button';
    joinSubmitBtn.addEventListener('click', () => {
      const code = this.roomCodeInput.value.trim().toUpperCase();
      if (code.length < 4) {
        this.showToast('Введіть 4-символьний код кімнати.');
        return;
      }
      this.roomDialog.close();
      this.actions.onJoinPrivateRoom(code);
    });
    joinRow.append(this.roomCodeInput, joinSubmitBtn);
    joinGroup.append(joinLabel, joinRow);
    rBody.append(botsLabel, createRoomBtn, joinGroup);
    this.roomDialog.append(rHead, rBody);

    // 4. HUD Layer
    this.hudLayer = el('div', 'hud-layer hidden');
    const hudTop = el('div', 'hud-top');

    const hudLeft = el('div', 'hud-left');
    const statusRow = el('div', 'hud-status-row');
    const hudCoins = el('div', 'hud-pill coins-badge');
    this.hudCoinsValue = el('span', undefined, '0 монет');
    hudCoins.append(el('span', 'coin-dot'), this.hudCoinsValue);
    this.hudModeBadge = el('div', 'room-code-badge', 'Офлайн • Боти');
    statusRow.append(hudCoins, this.hudModeBadge);
    this.hudKillFeed = el('div', 'kill-feed');
    hudLeft.append(statusRow, this.hudKillFeed);

    const hudCenter = el('div', 'hud-pill hud-center');
    this.hudArenaName = el('span', 'arena-title', 'Міський полігон');
    this.hudTimer = el('span', 'match-timer', '03:00');
    hudCenter.append(this.hudArenaName, this.hudTimer);

    const hudRight = el('div', 'hud-right');
    const lbPanel = el('div', 'hud-pill leaderboard-panel');
    const lbHead = el('div', 'lb-head');
    lbHead.append(el('span', undefined, 'Таблиця матчу'), el('span', undefined, 'Кіли'));
    this.hudLeaderboard = el('div');
    const lbFoot = el('div', 'lb-foot', 'Монети за 1–6 місця');
    lbPanel.append(lbHead, this.hudLeaderboard, lbFoot);
    hudRight.append(lbPanel);
    hudTop.append(hudLeft, hudCenter, hudRight);

    this.hudRespawnBanner = el('div', 'hud-pill respawn-banner hidden');

    const hudBottom = el('div', 'hud-bottom');

    const hudBottomRight = el('div', 'hud-bottom-right');
    const hudLegend = el(
      'div',
      'hud-pill controls-strip',
      'Миша — кермо • ЛКМ — газ • Пробіл — вогонь • Esc — пауза',
    );
    hudBottomRight.append(hudLegend);
    hudBottom.append(hudBottomRight);

    this.hudLayer.append(hudTop, this.hudRespawnBanner, hudBottom);

    // 5. Pause Dialog (<dialog>)
    this.pauseDialog = el('dialog', 'pause-dialog');
    this.pauseDialog.setAttribute('aria-labelledby', 'pause-title');
    const pHead = el('div', 'dialog-head');
    const pTitle = el('h1', undefined, 'Пауза');
    pTitle.id = 'pause-title';
    this.pauseSoundBtn = el('button', 'icon-btn sound-icon-btn');
    this.pauseSoundBtn.type = 'button';
    renderSoundButton(this.pauseSoundBtn, this.muted);
    this.pauseSoundBtn.addEventListener('click', () => this.handleToggleMute());
    pHead.append(pTitle, this.pauseSoundBtn);

    const pStack = el('div', 'room-actions-stack');
    const resumeBtn = el('button', 'btn-primary', 'Продовжити гру');
    resumeBtn.type = 'button';
    resumeBtn.addEventListener('click', () => {
      this.pauseDialog.close();
      this.actions.onResumeGame();
    });

    const exitBtn = el('button', 'btn-ghost', 'Вийти в головне меню');
    exitBtn.type = 'button';
    exitBtn.addEventListener('click', () => {
      this.pauseDialog.close();
      this.actions.onExitToMenu();
    });
    pStack.append(resumeBtn, exitBtn);
    this.pauseDialog.append(pHead, pStack);
    this.pauseDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.pauseDialog.close();
      this.actions.onResumeGame();
    });

    // 6. Results Dialog (<dialog>)
    this.resultsDialog = el('dialog', 'results-dialog');
    this.resultsDialog.setAttribute('aria-labelledby', 'results-title');
    this.resultsDialog.setAttribute('closedby', 'none');
    this.resultsDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
    });

    const resHead = el('div', 'dialog-head');
    const resTitle = el('h1', undefined, 'Підсумки матчу');
    resTitle.id = 'results-title';
    this.resultsSubtitle = el('span', 'brand-sub');
    resHead.append(resTitle, this.resultsSubtitle);

    const table = el('table', 'results-table');
    const thead = el('thead');
    const thr = el('tr');
    thr.append(
      el('th', undefined, 'Місце'),
      el('th', undefined, 'Гравець'),
      el('th', undefined, 'Кіли'),
      el('th', undefined, 'Смерті'),
      el('th', undefined, 'Монети'),
    );
    thead.append(thr);
    this.resultsTableBody = el('tbody');
    table.append(thead, this.resultsTableBody);

    this.resultsBalanceNote = el('div', 'controls-strip');

    const resActions = el('div', 'results-actions');
    const playAgainBtn = el('button', 'btn-primary', 'Грати ще');
    playAgainBtn.type = 'button';
    playAgainBtn.addEventListener('click', () => {
      this.resultsDialog.close();
      this.actions.onPlayAgain();
    });

    const toGarageBtn = el('button', 'btn-gold', 'У гараж');
    toGarageBtn.type = 'button';
    toGarageBtn.addEventListener('click', () => {
      this.resultsDialog.close();
      this.actions.onExitToMenu();
      this.openGarage();
    });

    const toMenuBtn = el('button', 'btn-ghost', 'В меню');
    toMenuBtn.type = 'button';
    toMenuBtn.addEventListener('click', () => {
      this.resultsDialog.close();
      this.actions.onExitToMenu();
    });

    resActions.append(playAgainBtn, toGarageBtn, toMenuBtn);
    this.resultsDialog.append(resHead, table, this.resultsBalanceNote, resActions);

    // 7. Toast
    this.toastEl = el('div', 'toast-banner hidden');

    this.root.append(
      this.menuScreen,
      this.hudLayer,
      this.garageDialog,
      this.roomDialog,
      this.pauseDialog,
      this.resultsDialog,
      this.toastEl,
    );
  }

  private handleToggleMute(): void {
    this.muted = this.actions.onToggleMute();
    renderSoundButton(this.menuSoundBtn, this.muted);
    renderSoundButton(this.pauseSoundBtn, this.muted);
  }

  public syncProfile(profile: PlayerProfile): void {
    this.profile = profile;
    const coinsText = `${profile.coins} монет`;
    this.menuCoinsValue.textContent = coinsText;
    this.garageCoinsValue.textContent = coinsText;
    this.hudCoinsValue.textContent = coinsText;

    if (document.activeElement !== this.nicknameInput) {
      this.nicknameInput.value = profile.nickname;
    }

    const equipped = getSkinById(profile.equippedSkin);
    this.menuSkinName.textContent = equipped.name;
    renderKartPreviewOnCanvas(this.menuPreviewCanvas, equipped, 1.55);

    if (this.garageDialog.open) {
      this.renderGarageSkins();
    }
  }

  public showMainMenu(): void {
    this.currentMode = 'menu';
    this.killFeedItems = [];
    this.lastTimerSec = -1;
    this.lastLbKey = '';
    this.lastBannerText = '';
    if (this.pauseDialog.open) this.pauseDialog.close();
    if (this.resultsDialog.open) this.resultsDialog.close();
    this.hudLayer.classList.add('hidden');
    this.menuScreen.classList.remove('hidden');
  }

  public showMatchHud(mode: 'offline' | 'online', mapId: MapId, room: RoomInfo | null): void {
    this.currentMode = mode;
    this.killFeedItems = [];
    this.lastTimerSec = -1;
    this.lastLbKey = '';
    this.lastBannerText = '';
    this.hudKillFeed.textContent = '';

    this.menuScreen.classList.add('hidden');
    if (this.garageDialog.open) this.garageDialog.close();
    if (this.roomDialog.open) this.roomDialog.close();
    if (this.pauseDialog.open) this.pauseDialog.close();
    if (this.resultsDialog.open) this.resultsDialog.close();
    this.hudLayer.classList.remove('hidden');

    const map = MAP_LIST.find((m) => m.id === mapId) ?? MAP_LIST[0];
    this.hudArenaName.textContent = map.name;
    this.updateRoomBadge(mode, room);
  }

  public updateRoomBadge(mode: 'offline' | 'online', room: RoomInfo | null): void {
    this.currentMode = mode;
    this.hudModeBadge.textContent = '';

    if (mode === 'offline' || !room) {
      this.hudModeBadge.textContent = 'Офлайн • Боти (6/6)';
      return;
    }

    if (room.isPrivate) {
      const botsNote = room.withBots ? '' : ' • Без ботів';
      this.hudModeBadge.append(
        `Приватна: ${room.roomCode} • ${room.playersCount}/${room.maxPlayers}${botsNote} `,
      );
      const copyBtn = el('button', 'copy-mini-btn', 'Копіювати');
      copyBtn.type = 'button';
      copyBtn.addEventListener('click', () => {
        navigator.clipboard?.writeText(room.roomCode).catch(() => {});
        this.showToast(`Код кімнати ${room.roomCode} скопійовано!`);
      });
      this.hudModeBadge.append(copyBtn);
    } else {
      this.hudModeBadge.textContent = `Онлайн • ${room.playersCount}/${room.maxPlayers}`;
    }
  }

  public openGarage(): void {
    this.renderGarageSkins();
    if (!this.garageDialog.open) {
      this.garageDialog.showModal();
    }
  }

  private openRoomDialog(): void {
    this.roomCodeInput.value = '';
    if (!this.roomDialog.open) {
      this.roomDialog.showModal();
    }
  }

  public openPause(): void {
    if (this.currentMode === 'menu' || this.resultsDialog.open) return;
    if (!this.pauseDialog.open) {
      this.pauseDialog.showModal();
    }
  }

  public closePause(): void {
    if (this.pauseDialog.open) {
      this.pauseDialog.close();
    }
  }

  public isPauseOpen(): boolean {
    return this.pauseDialog.open;
  }

  private renderGarageSkins(): void {
    this.skinsGrid.textContent = '';

    for (const skin of SKINS) {
      const owned = this.profile.ownedSkins.includes(skin.id);
      const equipped = this.profile.equippedSkin === skin.id;

      const card = el('div', `skin-card ${equipped ? 'equipped' : ''}`);
      const preview = el('canvas');
      preview.width = 112;
      preview.height = 68;
      renderKartPreviewOnCanvas(preview, skin, 1.18);

      const nameEl = el('div', 'skin-name', skin.name);
      const priceText = owned
        ? equipped
          ? 'Екіпіровано'
          : 'Придбано'
        : skin.price === 0
          ? 'Безкоштовно'
          : `${skin.price} монет`;
      const priceEl = el('div', 'skin-price', priceText);

      const actionBtn = el('button');
      actionBtn.type = 'button';

      if (equipped) {
        actionBtn.className = 'btn-ghost';
        actionBtn.textContent = 'Обрано';
        actionBtn.disabled = true;
      } else if (owned) {
        actionBtn.className = 'btn-secondary';
        actionBtn.textContent = 'Обрати';
        actionBtn.addEventListener('click', () => this.actions.onEquipSkin(skin.id));
      } else {
        actionBtn.className = 'btn-gold';
        actionBtn.textContent = `Купити (${skin.price})`;
        actionBtn.disabled = this.profile.coins < skin.price;
        actionBtn.addEventListener('click', () => this.actions.onBuySkin(skin.id));
      }

      card.append(preview, nameEl, priceEl, actionBtn);
      this.skinsGrid.append(card);
    }
  }

  public pushGameEvent(event: WorldEvent): void {
    if (event.type !== 'kill') return;

    this.killFeedItems.unshift({
      killer: event.killerName,
      victim: event.victimName,
      weapon: event.weapon,
    });
    if (this.killFeedItems.length > 4) {
      this.killFeedItems.pop();
    }

    this.hudKillFeed.textContent = '';
    for (const item of this.killFeedItems) {
      const row = el('div', 'hud-pill kill-item');
      const k = el('strong', undefined, item.killer);
      const v = el('span', undefined, item.victim);
      const w = el('span', 'kill-weapon-tag', WEAPON_LABELS[item.weapon]);
      row.append(k, ' знищив ', v, ' • ', w);
      this.hudKillFeed.append(row);
    }
  }

  public updateHudSnapshot(snapshot: WorldSnapshot, localKartId: string | null): void {
    if (this.currentMode === 'menu') return;

    // Timer MM:SS (skip redundant DOM write if integer seconds did not change)
    const sec = Math.max(0, Math.ceil(snapshot.timeRemaining));
    if (sec !== this.lastTimerSec) {
      this.lastTimerSec = sec;
      const mm = String(Math.floor(sec / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      this.hudTimer.textContent = `${mm}:${ss}`;
      this.hudTimer.classList.toggle('urgent', sec <= 15);
    }

    // Leaderboard (rebuild DOM only when places, IDs, or kill counts change)
    let lbKey = '';
    for (const entry of snapshot.leaderboard) {
      lbKey += `${entry.place}:${entry.id}:${entry.kills}|`;
    }
    if (lbKey !== this.lastLbKey) {
      this.lastLbKey = lbKey;
      this.hudLeaderboard.textContent = '';
      for (const entry of snapshot.leaderboard) {
        const isMe = entry.id === localKartId;
        const row = el('div', `lb-row ${isMe ? 'me' : ''}`);
        const left = el('span');
        const rank = el('span', 'lb-rank', String(entry.place));
        left.append(rank, entry.name);
        const kills = el('span', undefined, String(entry.kills));
        row.append(left, kills);
        this.hudLeaderboard.append(row);
      }
    }

    // Local kart respawn / invulnerability banner (avoid redundant DOM updates)
    const me = snapshot.karts.find((k) => k.id === localKartId);
    if (!me) return;

    let bannerText = '';
    if (!me.alive) {
      bannerText = `Знищено! Респавн через ${me.respawnTimer.toFixed(1)} с`;
    } else if (me.invulnTimer > 0) {
      bannerText = `Невразливість: ${me.invulnTimer.toFixed(1)} с`;
    }

    if (bannerText !== this.lastBannerText) {
      this.lastBannerText = bannerText;
      if (bannerText) {
        this.hudRespawnBanner.classList.remove('hidden');
        this.hudRespawnBanner.textContent = bannerText;
      } else {
        this.hudRespawnBanner.classList.add('hidden');
      }
    }
  }

  public showResults(
    leaderboard: LeaderboardEntry[],
    localKartId: string,
    rewardCoins: number,
    updatedBalance: number,
  ): void {
    this.closePause();
    const myEntry = leaderboard.find((e) => e.id === localKartId);
    this.resultsSubtitle.textContent = myEntry
      ? `Ваше місце: #${myEntry.place} (+${rewardCoins} монет)`
      : 'Матч завершено';

    this.resultsTableBody.textContent = '';
    for (const entry of leaderboard) {
      const tr = el('tr', entry.id === localKartId ? 'me' : undefined);
      tr.append(
        el('td', undefined, `${entry.place}`),
        el('td', undefined, entry.name),
        el('td', undefined, `${entry.kills}`),
        el('td', undefined, `${entry.deaths}`),
        el('td', undefined, entry.rewardCoins > 0 ? `+${entry.rewardCoins}` : '0'),
      );
      this.resultsTableBody.append(tr);
    }

    this.resultsBalanceNote.textContent = `Отримано за матч: +${rewardCoins} монет • Загальний баланс: ${updatedBalance} монет (нагорода за 1–6 місця)`;

    if (!this.resultsDialog.open) {
      this.resultsDialog.showModal();
    }
  }

  public showToast(message: string, durationMs = 3400): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = null;
    }, durationMs);
  }
}
