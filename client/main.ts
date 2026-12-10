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
  let lastPrivateWithBots = true;
  let lastOnlineMapId: MapId = 'city_polygon';
  let pendingPlayAgainRejoin = false;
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
      onCreatePrivateRoom: async (withBots) => {
        sfx.unlock();
        sfx.playUiClick();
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
      onExitToMenu: () => {
        sfx.playUiClick();
        if (activeMode === 'online') {
          network.leaveRoom();
        }
        activeMode = 'menu';
        pendingPlayAgainRejoin = false;
        currentRoomCode = null;
        arenaScene.setPaused(false);
        arenaScene.startAttractMode(selectedMapId);
        ui.showMainMenu();
      },
      onPlayAgain: async () => {
        sfx.unlock();
        sfx.playUiClick();
        if (activeMode === 'online' && network.isConnected()) {
          const roomCodeToRejoin = currentRoomCode;
          currentRoomCode = null;
          if (roomCodeToRejoin) {
            pendingPlayAgainRejoin = true;
            network.joinRoom(profileStore.getProfile(), roomCodeToRejoin);
          } else {
            network.createRoom(profileStore.getProfile(), lastOnlineMapId, lastPrivateWithBots);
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
      pendingPlayAgainRejoin = false;
      const isNewJoin =
        activeMode !== 'online' ||
        localKartId !== room.yourKartId ||
        currentRoomCode !== room.roomCode;
      activeMode = 'online';
      localKartId = room.yourKartId;
      currentRoomCode = room.roomCode;
      lastOnlineMapId = room.mapId;
      if (room.isPrivate) {
        lastPrivateWithBots = room.withBots;
      }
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
    onError: (code, message) => {
      if (code === 'ROOM_NOT_FOUND' && pendingPlayAgainRejoin) {
        pendingPlayAgainRejoin = false;
        network.createRoom(profileStore.getProfile(), lastOnlineMapId, lastPrivateWithBots);
        return;
      }
      pendingPlayAgainRejoin = false;
      ui.showToast(message);
    },
    onDisconnect: () => {
      pendingPlayAgainRejoin = false;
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
