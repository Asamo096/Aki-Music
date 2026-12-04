<template>
  <div
    id="app"
    :class="{ 'user-select-none': userSelectNone }"
    @dragover.prevent
    @drop.prevent="handleFileDrop"
  >
    <Scrollbar v-show="!showLyrics" ref="scrollbar" />
    <Navbar v-show="showNavbar" ref="navbar" />
    <main
      ref="main"
      :style="{ overflow: enableScrolling ? 'auto' : 'hidden' }"
      @scroll="handleScroll"
    >
      <keep-alive>
        <router-view v-if="$route.meta.keepAlive"></router-view>
      </keep-alive>
      <router-view v-if="!$route.meta.keepAlive"></router-view>
    </main>
    <transition name="slide-up">
      <Player v-if="enablePlayer" v-show="showPlayer" ref="player" />
    </transition>
    <Toast />
    <MapleLeaves :active="leafActive" />
    <ModalAddTrackToPlaylist v-if="isAccountLoggedIn" />
    <ModalNewPlaylist v-if="isAccountLoggedIn" />
    <ModalListenTogether />
    <transition v-if="enablePlayer" name="slide-up">
      <Lyrics v-show="showLyrics" />
    </transition>
  </div>
</template>

<script>
import ModalAddTrackToPlaylist from './components/ModalAddTrackToPlaylist.vue';
import ModalNewPlaylist from './components/ModalNewPlaylist.vue';
import ModalListenTogether from './components/ModalListenTogether.vue';
import Scrollbar from './components/Scrollbar.vue';
import Navbar from './components/Navbar.vue';
import Player from './components/Player.vue';
import Toast from './components/Toast.vue';
import MapleLeaves from './components/MapleLeaves.vue';
import { ipcRenderer } from './electron/ipcRenderer';
import { isAccountLoggedIn, isLooseLoggedIn } from '@/utils/auth';
import Lyrics from './views/lyrics.vue';
import {
  buildLyricsState,
  startLyricsStateBroadcast,
  stopLyricsStateBroadcast,
} from '@/desktopLyrics/broadcast';
import { CHANNELS } from '@/shared/lyricsSnapshot';
import {
  ipcRenderer as electronIpcRenderer,
  getPathForFile,
} from '@/utils/electronBridge';
import { mapState } from 'vuex';
import { REQUEST_ERROR_EVENT } from '@/utils/requestErrors';

export default {
  name: 'App',
  components: {
    Navbar,
    Player,
    Toast,
    MapleLeaves,
    ModalAddTrackToPlaylist,
    ModalNewPlaylist,
    ModalListenTogether,
    Lyrics,
    Scrollbar,
  },
  data() {
    return {
      isElectron: process.env.IS_ELECTRON, // true || undefined
      userSelectNone: false,
      lastRequestErrorAt: 0,
      leafActive: false,
      leafTimer: null,
      keyBuffer: '',
    };
  },
  computed: {
    ...mapState(['showLyrics', 'settings', 'player', 'enableScrolling']),
    isAccountLoggedIn() {
      return isAccountLoggedIn();
    },
    showPlayer() {
      return (
        [
          'mv',
          'loginUsername',
          'login',
          'loginAccount',
          'lastfmCallback',
        ].includes(this.$route.name) === false
      );
    },
    enablePlayer() {
      return this.player.enabled && this.$route.name !== 'lastfmCallback';
    },
    showNavbar() {
      return this.$route.name !== 'lastfmCallback';
    },
  },
  created() {
    if (this.isElectron) {
      ipcRenderer(this);
      // 桌面歌词 / 远程控制的数据源：主窗口往外推播放态（500ms）
      startLyricsStateBroadcast(() => buildLyricsState(this.player));

      // 本地文件：claim 启动参数队列 + 监听后续二次实例/文件关联
      this.setupLocalFileOpen();
      // 远程控制窗口的播放命令：音频始终在主窗口执行（M3-B）
      if (electronIpcRenderer) {
        // preload 的 on() 回调签名是 (占位 event, ...args)，第一个参数拿不到数据
        electronIpcRenderer.on(CHANNELS.remoteCommand, (_event, command) => {
          const player = this.player;
          if (!player) return;
          const type = typeof command === 'string' ? command : command?.type;
          if (type === 'play-pause') player.playOrPause();
          else if (type === 'next') player.playNextTrack();
          else if (type === 'previous') player.playPrevTrack();
          else if (type === 'seek' && typeof command?.position === 'number') {
            player.seek(command.position);
          }
        });
      }
    }
    window.addEventListener('keydown', this.handleKeydown);
    window.addEventListener(REQUEST_ERROR_EVENT, this.handleRequestError);
    this.fetchData();
  },
  beforeDestroy() {
    stopLyricsStateBroadcast();
    clearTimeout(this.leafTimer);
    window.removeEventListener('keydown', this.handleKeydown);
    window.removeEventListener(REQUEST_ERROR_EVENT, this.handleRequestError);
  },
  methods: {
    handleRequestError() {
      // 一个页面并发 5 个请求失败时只提示一次
      const now = Date.now();
      if (now - this.lastRequestErrorAt < 4000) return;
      this.lastRequestErrorAt = now;
      this.$store.dispatch('showToast', this.$t('toast.networkError'));
    },
    handleKeydown(e) {
      if (this.isTypingTarget(e.target)) return false;
      if (e.code === 'Space') {
        if (this.$route.name === 'mv') return false;
        e.preventDefault();
        this.player.playOrPause();
        return;
      }
      this.trackAkiSequence(e);
    },
    isTypingTarget(target) {
      if (!target) return false;
      return (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
        target.isContentEditable === true
      );
    },
    trackAkiSequence(e) {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        this.keyBuffer = '';
        return;
      }
      if (typeof e.key !== 'string' || e.key.length !== 1) return;
      this.keyBuffer = `${this.keyBuffer}${e.key.toLowerCase()}`.slice(-8);
      if (!this.keyBuffer.endsWith('aki')) return;
      this.keyBuffer = '';
      this.triggerMapleLeaves();
    },
    triggerMapleLeaves() {
      this.leafActive = true;
      clearTimeout(this.leafTimer);
      this.leafTimer = setTimeout(() => {
        this.leafActive = false;
        this.leafTimer = null;
      }, 7000);
      this.$store.dispatch('showToast', this.$t('toast.akiEasterEgg'));
    },
    fetchData() {
      if (!isLooseLoggedIn()) return;
      this.$store.dispatch('fetchLikedSongs');
      this.$store.dispatch('fetchLikedSongsWithDetails');
      this.$store.dispatch('fetchLikedPlaylist');
      if (isAccountLoggedIn()) {
        this.$store.dispatch('fetchLikedAlbums');
        this.$store.dispatch('fetchLikedArtists');
        this.$store.dispatch('fetchLikedMVs');
        this.$store.dispatch('fetchCloudDisk');
      }
    },
    handleScroll() {
      this.$refs.scrollbar.handleScroll();
    },
    setupLocalFileOpen() {
      if (!electronIpcRenderer) return;
      electronIpcRenderer.on('local:open-paths', (_event, paths) => {
        this.playLocalPaths(paths);
      });
      electronIpcRenderer
        .invoke('local:claim-pending')
        .then(paths => {
          if (paths?.length) this.playLocalPaths(paths);
        })
        .catch(() => {});
    },
    async playLocalPaths(paths) {
      if (!electronIpcRenderer || !paths?.length) return;
      try {
        const tracks = await electronIpcRenderer.invoke(
          'local:parse-paths',
          paths
        );
        if (!tracks?.length) return;
        await this.player.playLocalTracks(tracks);
      } catch (error) {
        this.$store.dispatch('showToast', '打开本地文件失败');
      }
    },
    async handleFileDrop(event) {
      if (!electronIpcRenderer) return;
      const files = Array.from(event.dataTransfer?.files || []);
      const paths = files.map(file => getPathForFile(file)).filter(Boolean);
      if (!paths.length) return;
      try {
        const tracks = await electronIpcRenderer.invoke(
          'local:parse-paths',
          paths
        );
        if (!tracks?.length) {
          this.$store.dispatch('showToast', '没有可播放的音频文件');
          return;
        }
        await this.player.playLocalTracks(tracks);
      } catch (error) {
        this.$store.dispatch('showToast', '打开本地文件失败');
      }
    },
  },
};
</script>

<style lang="scss">
#app {
  width: 100%;
  transition: all 0.4s;
}

main {
  position: fixed;
  top: 0;
  bottom: 0;
  right: 0;
  left: 0;
  overflow: auto;
  padding: 64px 10vw 96px 10vw;
  box-sizing: border-box;
  scrollbar-width: none; // firefox
}

@media (max-width: 1336px) {
  main {
    padding: 64px 5vw 96px 5vw;
  }
}

main::-webkit-scrollbar {
  width: 0px;
}

.slide-up-enter-active,
.slide-up-leave-active {
  transition: transform 0.4s;
}
.slide-up-enter,
.slide-up-leave-to {
  transform: translateY(100%);
}
</style>
