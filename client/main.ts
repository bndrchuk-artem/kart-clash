import './ui/styles.css';
import Phaser from 'phaser';
import type { MapId } from '../shared/types';
import { SfxSynth } from './audio/SfxSynth';
import { ArenaScene } from './game/scenes/ArenaScene';
import { BootScene } from './game/scenes/BootScene';
import { NetworkClient } from './net/NetworkClient';
import { LocalProfileStore } from './storage/LocalProfile';
import { UIController } from './ui/UIController';

function bootstrap(): void {
  const overlayRoot = document.getElementById('ui-overlay');
  if (!overlayRoot) {
    throw new Error('Missing #ui-overlay element');
  }

  const profileStore = new LocalProfileStore();
  const sfx = new SfxSynth();
  const network = new NetworkClient();

  let selectedMapId: MapId = 'city_polygon';
  let activeMode: 'menu' | 'offline' | 'online' = 'menu';
  let lastOnlineRoomMode: 'quick' | 'private' = 'quick';
  let lastPrivateWithBots = true;
  let localKartId = 'local_player';
  let currentRoomCode: string | null = null;

  const bootScene = new BootScene();
  const arenaScene = new ArenaScene();

  const ui = new UIController(
    overlayRoot,
    profileStore.getProfile(),
    sfx.isMuted(),
    {
      onNicknameChange: (name) => {
        sfx.playUiClick();
        const updated = profileStore.setNickname(name);
        ui.syncProfile(updated);
        if (network.isConnected()) {
          network.identify(updated);
        }
      },
      onMapSelect: (mapId) => {
        sfx.playUiClick();
        selectedMapId = mapId;
        if (activeMode === 'menu') {
          arenaScene.startAttractMode(mapId);
        }
      },
      onPlayQuickOnline: async () => {
        sfx.unlock();
        sfx.playUiClick();
        lastOnlineRoomMode = 'quick';
        const ok = await network.connect();
        if (!ok) {
          ui.showToast('Сервер недоступний — запущено офлайн-матч із ботами!');
          startOffline();
          return;
        }
        network.joinQuick(profileStore.getProfile(), selectedMapId);
      },
      onCreatePrivateRoom: async (withBots) => {
        sfx.unlock();
        sfx.playUiClick();
        lastOnlineRoomMode = 'private';
        lastPrivateWithBots = withBots;
        const ok = await network.connect();
        if (!ok) {
          ui.showToast('Сервер недоступний — запущено офлайн-матч із ботами!');
          startOffline();
          return;
        }
        network.createRoom(profileStore.getProfile(), selectedMapId, withBots);
      },
      onJoinPrivateRoom: async (code) => {
        sfx.unlock();
        sfx.playUiClick();
        lastOnlineRoomMode = 'private';
        const ok = await network.connect();
        if (!ok) {
          ui.showToast('Сервер недоступний — приєднання до кімнати неможливе.');
          return;
        }
        network.joinRoom(profileStore.getProfile(), code);
      },
      onPlayOfflineBots: () => {
        sfx.unlock();
        sfx.playUiClick();
        startOffline();
      },
      onBuySkin: (skinId) => {
        sfx.unlock();
        sfx.playUiClick();
        if (network.isConnected()) {
          network.buySkin(skinId);
        } else {
          const res = profileStore.buySkinOffline(skinId);
          if (!res.ok) {
            ui.showToast(res.reason ?? 'Не вдалося придбати скін.');
            return;
          }
          ui.syncProfile(res.profile);
          arenaScene.updateLocalSkinPreview(res.profile.equippedSkin);
        }
      },
      onEquipSkin: (skinId) => {
        sfx.unlock();
        sfx.playUiClick();
        if (network.isConnected()) {
          network.equipSkin(skinId);
        } else {
          const res = profileStore.equipSkinOffline(skinId);
          if (!res.ok) {
            ui.showToast(res.reason ?? 'Не вдалося обрати скін.');
            return;
          }
          ui.syncProfile(res.profile);
          arenaScene.updateLocalSkinPreview(res.profile.equippedSkin);
        }
      },
      onToggleMute: () => {
        sfx.unlock();
        return sfx.toggleMute();
      },
      onResumeGame: () => {
        sfx.playUiClick();
        arenaScene.setPaused(false);
      },
      onOpenPause: () => {
        if (activeMode === 'menu') return;
        sfx.playUiClick();
        arenaScene.setPaused(true);
        ui.openPause();
      },
      onExitToMenu: () => {
        sfx.playUiClick();
        if (activeMode === 'online') {
          network.leaveRoom();
        }
        activeMode = 'menu';
        currentRoomCode = null;
        arenaScene.setPaused(false);
        arenaScene.startAttractMode(selectedMapId);
        ui.showMainMenu();
      },
      onPlayAgain: async () => {
        sfx.unlock();
        sfx.playUiClick();
        if (activeMode === 'online' && network.isConnected()) {
          currentRoomCode = null;
          if (lastOnlineRoomMode === 'private') {
            network.createRoom(profileStore.getProfile(), selectedMapId, lastPrivateWithBots);
          } else {
            network.joinQuick(profileStore.getProfile(), selectedMapId);
          }
        } else {
          startOffline();
        }
      },
    },
  );

  function startOffline(): void {
    activeMode = 'offline';
    currentRoomCode = null;
    const profile = profileStore.getProfile();
    localKartId = 'local_player';
    ui.showMatchHud('offline', selectedMapId, null);
    arenaScene.startOfflineMatch(selectedMapId, profile.nickname, profile.equippedSkin);
  }

  arenaScene.configure(sfx, network, {
    onSnapshotUpdate: (snapshot, kartId) => {
      ui.updateHudSnapshot(snapshot, kartId);
    },
    onGameEvent: (event) => {
      ui.pushGameEvent(event);
    },
    onOfflineMatchEnd: (leaderboard, kartId) => {
      arenaScene.setPaused(true);
      const payout = profileStore.applyOfflineMatchReward(leaderboard, kartId);
      ui.syncProfile(payout.profile);
      sfx.playMatchFinish(payout.rewardCoins > 0);
      ui.showResults(leaderboard, kartId, payout.rewardCoins, payout.profile.coins);
    },
    onTogglePause: () => {
      if (ui.isPauseOpen()) {
        ui.closePause();
        arenaScene.setPaused(false);
      } else {
        arenaScene.setPaused(true);
        ui.openPause();
      }
    },
  });

  network.setHandlers({
    onWelcome: (serverProfile) => {
      const synced = profileStore.syncFromServer(serverProfile);
      ui.syncProfile(synced);
    },
    onRoomState: (room) => {
      const isNewJoin =
        activeMode !== 'online' ||
        localKartId !== room.yourKartId ||
        currentRoomCode !== room.roomCode;
      activeMode = 'online';
      localKartId = room.yourKartId;
      currentRoomCode = room.roomCode;
      if (isNewJoin) {
        ui.showMatchHud('online', room.mapId, room);
        arenaScene.startOnlineMatch(room.mapId, room.yourKartId);
      } else {
        ui.updateRoomBadge('online', room);
      }
    },
    onSnapshot: (snapshot) => {
      arenaScene.receiveOnlineSnapshot(snapshot);
    },
    onGameEvent: (event) => {
      arenaScene.receiveOnlineEvent(event);
    },
    onMatchEnd: ({ leaderboard, rewardCoins, profile }) => {
      arenaScene.setPaused(true);
      const synced = profileStore.syncFromServer(profile);
      ui.syncProfile(synced);
      sfx.playMatchFinish(rewardCoins > 0);
      ui.showResults(leaderboard, localKartId, rewardCoins, synced.coins);
    },
    onProfileSync: (profile) => {
      const synced = profileStore.syncFromServer(profile);
      ui.syncProfile(synced);
    },
    onError: (_code, message) => {
      ui.showToast(message);
    },
    onDisconnect: () => {
      if (activeMode === 'online') {
        activeMode = 'menu';
        currentRoomCode = null;
        arenaScene.setPaused(false);
        arenaScene.startAttractMode(selectedMapId);
        ui.showMainMenu();
        ui.showToast("З'єднання з сервером розірвано.");
      }
    },
  });

  new Phaser.Game({
    type: Phaser.AUTO,
    parent: 'game-container',
    width: window.innerWidth,
    height: window.innerHeight,
    backgroundColor: '#0d1117',
    scale: {
      mode: Phaser.Scale.RESIZE,
      autoCenter: Phaser.Scale.CENTER_BOTH,
    },
    scene: [bootScene, arenaScene],
  });

  // Attempt background server identification so online Garage works immediately if server is up.
  void network.connect().then((connected) => {
    if (connected) {
      network.identify(profileStore.getProfile());
    }
  });
}

bootstrap();
