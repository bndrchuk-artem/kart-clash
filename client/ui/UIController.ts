import { SPIKES_DURATION_SEC } from '../../shared/config/balance';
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

export interface UIActions {
  onNicknameChange: (name: string) => void;
  onMapSelect: (mapId: MapId) => void;
  onPlayQuickOnline: () => void;
  onCreatePrivateRoom: (withBots: boolean) => void;
  onJoinPrivateRoom: (code: string) => void;
  onPlayOfflineBots: () => void;
  onBuySkin: (skinId: string) => void;
  onEquipSkin: (skinId: string) => void;
  onToggleMute: () => boolean;
  onResumeGame: () => void;
  onOpenPause: () => void;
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
  private currentRoom: RoomInfo | null = null;
  private currentMode: 'menu' | 'offline' | 'online' = 'menu';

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
  private hudWeaponIcon!: HTMLElement;
  private hudWeaponName!: HTMLElement;
  private hudWeaponPips!: HTMLElement;
  private hudRespawnBanner!: HTMLElement;
  private hudSoundBtn!: HTMLButtonElement;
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
    brandWrap.append(
      el('div', 'brand-title', 'KART CLASH'),
      el('div', 'brand-sub', '2D Бойова карт-арена • 6 гравців • 3 хвилини'),
    );

    const headActions = el('div', 'header-actions');
    const coinsBadge = el('div', 'coins-badge');
    this.menuCoinsValue = el('span', undefined, '0 монет');
    coinsBadge.append(el('span', 'coin-dot'), this.menuCoinsValue);

    this.menuSoundBtn = el('button', 'btn-ghost', this.muted ? 'Звук: Вимк' : 'Звук: Увімк');
    this.menuSoundBtn.type = 'button';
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
    mapGroup.append(el('label', undefined, 'Оберіть арену (однакова фізика)'));
    const mapRow = el('div', 'map-selector');
    for (const map of MAP_LIST) {
      const btn = el('button', `map-pill ${map.id === this.selectedMapId ? 'active' : ''}`);
      btn.type = 'button';
      btn.dataset.mapId = map.id;
      btn.append(
        el('strong', undefined, map.name),
        el('small', undefined, `${map.obstacles.length} OBB • ${map.crateSpawns.length} коробок`),
      );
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
    const quickBtn = el('button', 'btn-primary', 'Швидка гра (Онлайн)');
    quickBtn.type = 'button';
    quickBtn.addEventListener('click', () => this.actions.onPlayQuickOnline());

    const privateBtn = el('button', 'btn-secondary', 'Приватна кімната');
    privateBtn.type = 'button';
    privateBtn.addEventListener('click', () => this.openRoomDialog());

    const botsBtn = el('button', 'btn-ghost', 'Гра з ботами (Офлайн)');
    botsBtn.type = 'button';
    botsBtn.addEventListener('click', () => this.actions.onPlayOfflineBots());

    modeButtons.append(quickBtn, privateBtn, botsBtn);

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
    const gClose = el('button', 'btn-ghost', 'Закрити');
    gClose.type = 'button';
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
    const rClose = el('button', 'btn-ghost', 'Закрити');
    rClose.type = 'button';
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
    const weaponPanel = el('div', 'hud-pill weapon-panel');
    this.hudWeaponIcon = el('div', 'weapon-badge', '—');
    const wInfo = el('div');
    this.hudWeaponName = el('div', 'weapon-name', 'Зброя: порожньо');
    this.hudWeaponPips = el('div', 'ammo-pips');
    wInfo.append(this.hudWeaponName, this.hudWeaponPips);
    weaponPanel.append(this.hudWeaponIcon, wInfo);

    const hudBottomRight = el('div', 'hud-bottom-right');
    const quickBtns = el('div', 'hud-quick-btns');
    this.hudSoundBtn = el('button', 'btn-ghost', this.muted ? 'Звук: Вимк' : 'Звук: Увімк');
    this.hudSoundBtn.type = 'button';
    this.hudSoundBtn.addEventListener('click', () => this.handleToggleMute());

    const pauseBtn = el('button', 'btn-ghost', 'Пауза (Esc)');
    pauseBtn.type = 'button';
    pauseBtn.addEventListener('click', () => this.actions.onOpenPause());
    quickBtns.append(this.hudSoundBtn, pauseBtn);

    const hudLegend = el(
      'div',
      'hud-pill controls-strip',
      'Миша — кермо • ЛКМ — газ • Пробіл — вогонь • Esc — пауза',
    );
    hudBottomRight.append(quickBtns, hudLegend);
    hudBottom.append(weaponPanel, hudBottomRight);

    this.hudLayer.append(hudTop, this.hudRespawnBanner, hudBottom);

    // 5. Pause Dialog (<dialog>)
    this.pauseDialog = el('dialog', 'pause-dialog');
    this.pauseDialog.setAttribute('aria-labelledby', 'pause-title');
    const pHead = el('div', 'dialog-head');
    const pTitle = el('h1', undefined, 'Пауза');
    pTitle.id = 'pause-title';
    pHead.append(pTitle);

    const pStack = el('div', 'room-actions-stack');
    const resumeBtn = el('button', 'btn-primary', 'Продовжити гру');
    resumeBtn.type = 'button';
    resumeBtn.addEventListener('click', () => {
      this.pauseDialog.close();
      this.actions.onResumeGame();
    });

    this.pauseSoundBtn = el('button', 'btn-ghost', this.muted ? 'Звук: Вимк' : 'Звук: Увімк');
    this.pauseSoundBtn.type = 'button';
    this.pauseSoundBtn.addEventListener('click', () => this.handleToggleMute());

    const exitBtn = el('button', 'btn-ghost', 'Вийти в головне меню');
    exitBtn.type = 'button';
    exitBtn.addEventListener('click', () => {
      this.pauseDialog.close();
      this.actions.onExitToMenu();
    });
    pStack.append(resumeBtn, this.pauseSoundBtn, exitBtn);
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
    const label = this.muted ? 'Звук: Вимк' : 'Звук: Увімк';
    this.menuSoundBtn.textContent = label;
    this.hudSoundBtn.textContent = label;
    this.pauseSoundBtn.textContent = label;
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
    this.currentRoom = null;
    this.killFeedItems = [];
    if (this.pauseDialog.open) this.pauseDialog.close();
    if (this.resultsDialog.open) this.resultsDialog.close();
    this.hudLayer.classList.add('hidden');
    this.menuScreen.classList.remove('hidden');
  }

  public showMatchHud(mode: 'offline' | 'online', mapId: MapId, room: RoomInfo | null): void {
    this.currentMode = mode;
    this.currentRoom = room;
    this.killFeedItems = [];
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
    this.currentRoom = room;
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

    // Timer MM:SS
    const sec = Math.max(0, Math.ceil(snapshot.timeRemaining));
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    this.hudTimer.textContent = `${mm}:${ss}`;
    this.hudTimer.classList.toggle('urgent', sec <= 15);

    // Leaderboard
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

    // Local kart weapon / respawn status
    const me = snapshot.karts.find((k) => k.id === localKartId);
    if (!me) return;

    if (!me.alive) {
      this.hudRespawnBanner.classList.remove('hidden');
      this.hudRespawnBanner.textContent = `Знищено! Респавн через ${me.respawnTimer.toFixed(1)} с`;
    } else if (me.invulnTimer > 0) {
      this.hudRespawnBanner.classList.remove('hidden');
      this.hudRespawnBanner.textContent = `Невразливість: ${me.invulnTimer.toFixed(1)} с`;
    } else {
      this.hudRespawnBanner.classList.add('hidden');
    }

    this.hudWeaponPips.textContent = '';
    if (me.spikesTimer > 0) {
      this.hudWeaponIcon.textContent = '⚙';
      this.hudWeaponName.textContent = `Шипи активні • ${me.spikesTimer.toFixed(1)} с`;
      const pct = Math.max(1, Math.min(6, Math.ceil((me.spikesTimer / SPIKES_DURATION_SEC) * 6)));
      for (let i = 0; i < 6; i++) {
        this.hudWeaponPips.append(el('span', `pip ${i < pct ? '' : 'empty'}`));
      }
    } else if (me.weapon === 'rocket') {
      this.hudWeaponIcon.textContent = '🚀';
      this.hudWeaponName.textContent = 'Ракета • 1/1 (Пробіл)';
      this.hudWeaponPips.append(el('span', 'pip'));
    } else if (me.weapon === 'shots') {
      this.hudWeaponIcon.textContent = '•';
      this.hudWeaponName.textContent = `Автомат • ${me.ammo}/6 (Пробіл)`;
      for (let i = 0; i < 6; i++) {
        this.hudWeaponPips.append(el('span', `pip ${i < me.ammo ? '' : 'empty'}`));
      }
    } else if (me.weapon === 'spikes') {
      this.hudWeaponIcon.textContent = '⚙';
      this.hudWeaponName.textContent = `Шипи готові • ${SPIKES_DURATION_SEC.toFixed(1)} с (Пробіл)`;
      this.hudWeaponPips.append(el('span', 'pip'));
    } else {
      this.hudWeaponIcon.textContent = '—';
      this.hudWeaponName.textContent = 'Зброя: порожньо (зберіть ?)';
    }

    if (this.currentRoom) {
      this.updateRoomBadge(this.currentMode, this.currentRoom);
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
