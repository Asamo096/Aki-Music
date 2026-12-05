<template>
  <div v-show="show" ref="library">
    <h1>
      <img
        class="avatar"
        :src="data.user.avatarUrl | resizeImage"
        loading="lazy"
      />{{ data.user.nickname }}{{ $t('library.sLibrary') }}
    </h1>
    <div class="section-one">
      <div class="liked-songs" @click="goToLikedSongsList">
        <div class="top">
          <p>
            <span
              v-for="(line, index) in pickedLyric"
              v-show="line !== ''"
              :key="`${line}${index}`"
              >{{ line }}<br
            /></span>
          </p>
        </div>
        <div class="bottom">
          <div class="titles">
            <div class="title">{{ $t('library.likedSongs') }}</div>
            <div class="sub-title">
              {{ liked.songs.length }} {{ $t('common.songs') }}
            </div>
          </div>
          <button @click.stop="openPlayModeTabMenu">
            <svg-icon icon-class="play" />
          </button>
        </div>
      </div>
      <div class="songs">
        <TrackList
          :id="liked.playlists.length > 0 ? liked.playlists[0].id : 0"
          :tracks="liked.songsWithDetails"
          :column-number="3"
          type="tracklist"
          dbclick-track-func="playPlaylistByID"
        />
      </div>
    </div>

    <div class="section-two">
      <div class="tabs-row">
        <div class="tabs">
          <div
            class="tab dropdown"
            :class="{ active: currentTab === 'playlists' }"
            @click="updateCurrentTab('playlists')"
          >
            <span class="text">{{
              {
                all: $t('contextMenu.allPlaylists'),
                mine: $t('contextMenu.minePlaylists'),
                liked: $t('contextMenu.likedPlaylists'),
              }[playlistFilter]
            }}</span>
            <span class="icon" @click.stop="openPlaylistTabMenu"
              ><svg-icon icon-class="dropdown"
            /></span>
          </div>
          <div
            class="tab"
            :class="{ active: currentTab === 'local' }"
            @click="updateCurrentTab('local')"
          >
            {{ $t('library.localMusic') }}
          </div>
          <div
            class="tab"
            :class="{ active: currentTab === 'albums' }"
            @click="updateCurrentTab('albums')"
          >
            {{ $t('library.albums') }}
          </div>
          <div
            class="tab"
            :class="{ active: currentTab === 'artists' }"
            @click="updateCurrentTab('artists')"
          >
            {{ $t('library.artists') }}
          </div>
          <div
            class="tab"
            :class="{ active: currentTab === 'mvs' }"
            @click="updateCurrentTab('mvs')"
          >
            {{ $t('library.mvs') }}
          </div>
          <div
            class="tab"
            :class="{ active: currentTab === 'cloudDisk' }"
            @click="updateCurrentTab('cloudDisk')"
          >
            {{ $t('library.cloudDisk') }}
          </div>
          <div
            class="tab"
            :class="{ active: currentTab === 'playHistory' }"
            @click="updateCurrentTab('playHistory')"
          >
            {{ $t('library.playHistory.title') }}
          </div>
        </div>
        <button
          v-show="currentTab === 'playlists'"
          class="tab-button"
          @click="openAddPlaylistModal"
          ><svg-icon icon-class="plus" />{{ $t('library.newPlayList') }}
        </button>
        <button
          v-show="currentTab === 'cloudDisk'"
          class="tab-button"
          @click="selectUploadFiles"
          ><svg-icon icon-class="arrow-up-alt" />{{ $t('library.uploadSongs') }}
        </button>
      </div>

      <div v-show="currentTab === 'playlists'">
        <div v-if="liked.playlists.length > 1">
          <CoverRow
            :items="filterPlaylists"
            type="playlist"
            sub-text="creator"
            :show-play-button="true"
          />
        </div>
      </div>

      <div v-show="currentTab === 'local'" class="local-music-panel">
        <div class="local-music-actions">
          <button
            class="tab-button"
            :disabled="localScanning"
            @click="addLocalFolders"
          >
            <svg-icon icon-class="plus" />{{ $t('library.localAddFolder') }}
          </button>
          <button
            v-if="localFolders.length"
            class="tab-button"
            :disabled="localScanning"
            @click="rescanLocalFolders"
          >
            {{ $t('library.localRescan') }}
          </button>
          <button
            v-if="localFolderFilter"
            class="tab-button"
            :disabled="localScanning"
            @click="removeCurrentLocalFolder"
          >
            {{ $t('library.localRemoveFolder') }}
          </button>
          <button
            v-if="localFolderFilter"
            class="tab-button"
            :disabled="localScanning"
            @click="renameLocalFolder"
          >
            {{ $t('library.localRenameFolder') }}
          </button>
          <button
            v-if="localTracks.length"
            class="tab-button"
            :disabled="localScanning"
            @click="cleanupMissingLocalTracks"
          >
            {{ $t('library.localScanClean') }}
          </button>
          <input
            v-model="localQuery"
            class="local-music-search"
            type="search"
            :placeholder="$t('library.localSearch')"
          />
          <select v-model="localFolderFilter" class="local-music-select">
            <option value="">{{ $t('library.localAllFolders') }}</option>
            <option
              v-for="folder in localFolders"
              :key="folder.path"
              :value="folder.path"
              :title="folder.path"
            >
              {{ localFolderLabel(folder.path) }}
            </option>
          </select>
          <select v-model="localGroup" class="local-music-select">
            <option value="tracks">
              {{ $t('library.localGroupTracks') }}
            </option>
            <option value="albums">
              {{ $t('library.localGroupAlbums') }}
            </option>
            <option value="artists">
              {{ $t('library.localGroupArtists') }}
            </option>
            <option value="folders">
              {{ $t('library.localGroupFolders') }}
            </option>
          </select>
          <span class="local-music-count">
            {{ localFilteredTracks.length }} / {{ localTracks.length }}
            {{ $t('common.songs') }}
          </span>
        </div>
        <div v-if="localScanning" class="local-music-scan">
          <span>
            {{
              localScanPaused
                ? $t('library.localScanPaused')
                : $t('library.localScanning', {
                    folder: localFolderLabel(localScanProgress?.folder),
                    scanned: localScanProgress?.scanned || 0,
                    total: localScanProgress?.total || 0,
                  })
            }}
          </span>
          <button class="local-scan-control" @click="toggleLocalScanPause">
            {{
              localScanPaused
                ? $t('library.localScanResume')
                : $t('library.localScanPause')
            }}
          </button>
          <button class="local-scan-control" @click="cancelLocalScan">
            {{ $t('library.localScanCancel') }}
          </button>
        </div>
        <div
          v-for="section in localSections"
          :key="section.key"
          class="local-music-section"
        >
          <h3 v-if="section.title" class="local-music-section-title">
            {{ section.title }}
            <span v-if="section.visibleCount < section.count"
              >{{ section.visibleCount }} / {{ section.count }}</span
            >
            <span v-else>{{ section.count }}</span>
          </h3>
          <TrackList
            :tracks="section.tracks"
            :column-number="1"
            type="local"
            dbclick-track-func="playLocalTracks"
            @play-local-track="playLocalTrack"
            @remove-local-track="removeLocalTrack"
          />
        </div>
        <button
          v-if="localHasMore"
          class="local-load-more"
          @click="loadMoreLocalTracks"
        >
          {{
            $t('library.localLoadMore', {
              shown: Math.min(localRenderLimit, localFilteredTracks.length),
              total: localFilteredTracks.length,
            })
          }}
        </button>
        <div v-if="!localSections.length" class="local-music-empty">
          {{
            localTracks.length
              ? $t('library.localNoMatch')
              : $t('library.localEmpty')
          }}
        </div>
      </div>

      <div v-show="currentTab === 'albums'">
        <CoverRow
          :items="liked.albums"
          type="album"
          sub-text="artist"
          :show-play-button="true"
        />
      </div>

      <div v-show="currentTab === 'artists'">
        <CoverRow
          :items="liked.artists"
          type="artist"
          :show-play-button="true"
        />
      </div>

      <div v-show="currentTab === 'mvs'">
        <MvRow :mvs="liked.mvs" />
      </div>

      <div v-show="currentTab === 'cloudDisk'">
        <TrackList
          :id="-8"
          :tracks="liked.cloudDisk"
          :column-number="3"
          type="cloudDisk"
          dbclick-track-func="playCloudDisk"
          :extra-context-menu-item="['removeTrackFromCloudDisk']"
        />
      </div>

      <div v-show="currentTab === 'playHistory'">
        <button
          :class="{
            'playHistory-button': true,
            'playHistory-button--selected': playHistoryMode === 'week',
          }"
          @click="playHistoryMode = 'week'"
        >
          {{ $t('library.playHistory.week') }}
        </button>
        <button
          :class="{
            'playHistory-button': true,
            'playHistory-button--selected': playHistoryMode === 'all',
          }"
          @click="playHistoryMode = 'all'"
        >
          {{ $t('library.playHistory.all') }}
        </button>
        <TrackList
          :tracks="playHistoryList"
          :column-number="1"
          type="tracklist"
        />
      </div>
    </div>

    <input
      ref="cloudDiskUploadInput"
      type="file"
      style="display: none"
      @change="uploadSongToCloudDisk"
    />

    <ContextMenu ref="playlistTabMenu">
      <div class="item" @click="changePlaylistFilter('all')">{{
        $t('contextMenu.allPlaylists')
      }}</div>
      <hr />
      <div class="item" @click="changePlaylistFilter('mine')">{{
        $t('contextMenu.minePlaylists')
      }}</div>
      <div class="item" @click="changePlaylistFilter('liked')">{{
        $t('contextMenu.likedPlaylists')
      }}</div>
    </ContextMenu>

    <ContextMenu ref="playModeTabMenu">
      <div class="item" @click="playLikedSongs">{{
        $t('library.likedSongs')
      }}</div>
      <hr />
      <div class="item" @click="playIntelligenceList">{{
        $t('contextMenu.cardiacMode')
      }}</div>
    </ContextMenu>
  </div>
</template>

<script>
import { mapActions, mapMutations, mapState } from 'vuex';
import { randomNum, dailyTask } from '@/utils/common';
import { isAccountLoggedIn } from '@/utils/auth';
import { uploadSong } from '@/api/user';
import { getLyric } from '@/api/track';
import { handleRequestError } from '@/utils/requestErrors';
import NProgress from 'nprogress';
import locale from '@/locale';

import ContextMenu from '@/components/ContextMenu.vue';
import TrackList from '@/components/TrackList.vue';
import CoverRow from '@/components/CoverRow.vue';
import SvgIcon from '@/components/SvgIcon.vue';
import MvRow from '@/components/MvRow.vue';
import { ipcRenderer as electronIpcRenderer } from '@/utils/electronBridge';
import { isTrustworthyScan } from '@/electron/scanControl';
import { readLocalLibrary } from '@/utils/localLibrary';
import {
  addLocalFolder,
  getLocalFolders,
  getLocalTracks,
  removeLocalFolder,
  removeLocalTracksByPaths,
  replaceLocalTracksForFolder,
  upsertLocalTracks,
} from '@/utils/db';

/**
 * Pick the lyric part from a string formed in `[timecode] lyric`.
 *
 * @param {string} rawLyric The raw lyric string formed in `[timecode] lyric`
 * @returns {string} The lyric part
 */
function extractLyricPart(rawLyric) {
  return rawLyric.split(']').pop().trim();
}

export default {
  name: 'Library',
  components: { SvgIcon, CoverRow, TrackList, MvRow, ContextMenu },
  data() {
    return {
      show: false,
      likedSongs: [],
      lyric: undefined,
      currentTab: 'playlists',
      playHistoryMode: 'week',
      localFolders: [],
      localTracks: [],
      localQuery: '',
      localFolderFilter: '',
      localGroup: 'tracks',
      localScanning: false,
      localScanProgress: null,
      localScanId: null,
      localScanPaused: false,
      localScanCancelRequested: false,
      localFolderLabels: {},
      localRenderLimit: 200,
    };
  },
  computed: {
    ...mapState(['data', 'liked']),
    /**
     * @returns {string[]}
     */
    pickedLyric() {
      /** @type {string?} */
      const lyric = this.lyric;

      // Returns [] if we got no lyrics.
      if (!lyric) return [];

      const lyricLine = lyric
        .split('\n')
        .filter(line => !line.includes('作词') && !line.includes('作曲'));

      // Pick 3 or fewer lyrics based on the lyric lines.
      const lyricsToPick = Math.min(lyricLine.length, 3);

      // The upperBound of the lyric line to pick
      const randomUpperBound = lyricLine.length - lyricsToPick;
      const startLyricLineIndex = randomNum(0, randomUpperBound - 1);

      // Pick lyric lines to render.
      return lyricLine
        .slice(startLyricLineIndex, startLyricLineIndex + lyricsToPick)
        .map(extractLyricPart);
    },
    playlistFilter() {
      return this.data.libraryPlaylistFilter || 'all';
    },
    filterPlaylists() {
      const playlists = this.liked.playlists.slice(1);
      const userId = this.data.user.userId;
      if (this.playlistFilter === 'mine') {
        return playlists.filter(p => p.creator.userId === userId);
      } else if (this.playlistFilter === 'liked') {
        return playlists.filter(p => p.creator.userId !== userId);
      }
      return playlists;
    },
    playHistoryList() {
      if (this.show && this.playHistoryMode === 'week') {
        return this.liked.playHistory.weekData;
      }
      if (this.show && this.playHistoryMode === 'all') {
        return this.liked.playHistory.allData;
      }
      return [];
    },
    localFilteredTracks() {
      const query = this.localQuery.trim().toLowerCase();
      return this.localTracks.filter(track => {
        if (this.localFolderFilter && track.folder !== this.localFolderFilter) {
          return false;
        }
        if (!query) return true;
        const haystack = [
          track.name,
          track.ar?.[0]?.name,
          track.al?.name,
          track.relativeDir,
          this.localFolderLabel(track.folder),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return haystack.includes(query);
      });
    },
    localHasMore() {
      return this.localFilteredTracks.length > this.localRenderLimit;
    },
    localSections() {
      const all = this.localFilteredTracks;
      const visible = all.slice(0, this.localRenderLimit);
      if (this.localGroup === 'tracks') {
        return visible.length
          ? [
              {
                key: 'all',
                title: '',
                count: all.length,
                visibleCount: visible.length,
                tracks: visible,
              },
            ]
          : [];
      }

      const groupOf = track => {
        if (this.localGroup === 'albums') {
          const title = track.al?.name || this.$t('library.localUnknownAlbum');
          return { key: `album:${title}`, title };
        }
        if (this.localGroup === 'artists') {
          const title =
            track.ar?.[0]?.name || this.$t('library.localUnknownArtist');
          return { key: `artist:${title}`, title };
        }
        const folder = track.folder || '';
        return {
          // 用完整路径做 key：两个同名目录不会被合并成一个分组
          key: `folder:${folder}`,
          title: folder
            ? this.localFolderLabel(folder)
            : this.$t('library.localLooseFiles'),
        };
      };

      const totals = new Map();
      for (const track of all) {
        const { key } = groupOf(track);
        totals.set(key, (totals.get(key) || 0) + 1);
      }

      const groups = new Map();
      for (const track of visible) {
        const { key, title } = groupOf(track);
        if (!groups.has(key)) groups.set(key, { title, tracks: [] });
        groups.get(key).tracks.push(track);
      }

      return [...groups.entries()]
        .sort((a, b) => a[1].title.localeCompare(b[1].title))
        .map(([key, group]) => ({
          key: `${this.localGroup}:${key}`,
          title: group.title,
          count: totals.get(key) || group.tracks.length,
          visibleCount: group.tracks.length,
          tracks: group.tracks,
        }));
    },
  },
  watch: {
    localQuery() {
      this.localRenderLimit = 200;
    },
    localFolderFilter() {
      this.localRenderLimit = 200;
    },
    localGroup() {
      this.localRenderLimit = 200;
    },
  },
  created() {
    setTimeout(() => {
      if (!this.show) NProgress.start();
    }, 1000);
    this.loadData();
    this.loadLocalLibrary();
    this.loadLocalConfig();
    if (electronIpcRenderer) {
      electronIpcRenderer.on('local:scan-progress', (_event, progress) => {
        if (
          progress?.scanId &&
          this.localScanId &&
          progress.scanId !== this.localScanId
        ) {
          return;
        }
        this.localScanProgress = progress;
      });
    }
  },
  activated() {
    this.$parent.$refs.scrollbar.restorePosition();
    this.loadData();
    this.loadLocalLibrary();
    dailyTask();
  },
  methods: {
    ...mapActions(['showToast']),
    ...mapMutations(['updateModal', 'updateData']),
    loadData() {
      if (this.liked.songsWithDetails.length > 0) {
        NProgress.done();
        this.show = true;
        this.$store.dispatch('fetchLikedSongsWithDetails');
        this.getRandomLyric();
      } else {
        this.$store.dispatch('fetchLikedSongsWithDetails').then(() => {
          NProgress.done();
          this.show = true;
          this.getRandomLyric();
        });
      }
      this.$store.dispatch('fetchLikedSongs');
      this.$store.dispatch('fetchLikedPlaylist');
      this.$store.dispatch('fetchLikedAlbums');
      this.$store.dispatch('fetchLikedArtists');
      this.$store.dispatch('fetchLikedMVs');
      this.$store.dispatch('fetchCloudDisk');
      this.$store.dispatch('fetchPlayHistory');
    },
    playLikedSongs() {
      this.$store.state.player.playPlaylistByID(
        this.liked.playlists[0].id,
        'first',
        true
      );
    },
    playIntelligenceList() {
      this.$store.state.player.playIntelligenceListById(
        this.liked.playlists[0].id,
        'first',
        true
      );
    },
    updateCurrentTab(tab) {
      if (!isAccountLoggedIn() && tab !== 'playlists' && tab !== 'local') {
        this.showToast(locale.t('toast.needToLogin'));
        return;
      }
      this.currentTab = tab;
      if (tab === 'local') this.loadLocalLibrary();
      this.$parent.$refs.main.scrollTo({ top: 375, behavior: 'smooth' });
    },
    goToLikedSongsList() {
      this.$router.push({ path: '/library/liked-songs' });
    },
    getRandomLyric() {
      if (this.liked.songs.length === 0) return;
      getLyric(this.liked.songs[randomNum(0, this.liked.songs.length - 1)])
        .then(data => {
          if (data.lrc !== undefined) {
            const isInstrumental = data.lrc.lyric
              .split('\n')
              .filter(l => l.includes('纯音乐，请欣赏'));
            if (isInstrumental.length === 0) {
              this.lyric = data.lrc.lyric;
            }
          }
        })
        .catch(handleRequestError('library.randomLyric'));
    },
    openAddPlaylistModal() {
      if (!isAccountLoggedIn()) {
        this.showToast(locale.t('toast.needToLogin'));
        return;
      }
      this.updateModal({
        modalName: 'newPlaylistModal',
        key: 'show',
        value: true,
      });
    },
    openPlaylistTabMenu(e) {
      this.$refs.playlistTabMenu.openMenu(e);
    },
    openPlayModeTabMenu(e) {
      this.$refs.playModeTabMenu.openMenu(e);
    },
    changePlaylistFilter(type) {
      this.updateData({ key: 'libraryPlaylistFilter', value: type });
      this.$parent.$refs.main.scrollTo({ top: 375, behavior: 'smooth' });
    },
    localFolderLabel(folder) {
      if (!folder) return this.$t('library.localLooseFiles');
      const alias = this.localFolderLabels?.[folder];
      if (alias) return alias;
      const index = Math.max(folder.lastIndexOf('\\'), folder.lastIndexOf('/'));
      return String(folder).slice(index + 1) || folder;
    },
    async loadLocalConfig() {
      if (!electronIpcRenderer) return;
      try {
        const config = await electronIpcRenderer.invoke(
          'local:get-library-config'
        );
        this.localFolderLabels = config?.folderLabels || {};
      } catch (error) {
        console.debug('[library] load local config failed', error);
      }
    },
    async purgeLocalCovers(tracks) {
      if (!electronIpcRenderer) return;
      const coverPaths = [
        ...new Set(
          (tracks || []).map(track => track.coverPath).filter(Boolean)
        ),
      ];
      if (!coverPaths.length) return;
      try {
        await electronIpcRenderer.invoke('local:delete-covers', coverPaths);
      } catch (error) {
        console.debug('[library] delete local covers failed', error);
      }
    },
    async hydrateLocalTracks(tracks) {
      if (!electronIpcRenderer) return tracks;
      const tokens = await electronIpcRenderer.invoke(
        'local:tokenize-paths',
        tracks.map(track => ({
          localPath: track.localPath,
          coverPath: track.coverPath,
        }))
      );
      const byPath = new Map(
        (tokens || []).map(token => [token.localPath, token])
      );
      return tracks.map(track => {
        const token = byPath.get(track.localPath);
        if (!token || token.missing) {
          return { ...track, localUrl: null, missing: true };
        }
        return {
          ...track,
          localUrl: token.localUrl,
          al: { ...track.al, picUrl: token.coverUrl },
          missing: false,
        };
      });
    },
    async loadLocalLibrary() {
      try {
        let tracks = await getLocalTracks();
        // 兼容 M6-A 的 localStorage 列表：迁移一次后清掉
        if (!tracks.length) {
          const legacy = readLocalLibrary();
          if (legacy.length) {
            await upsertLocalTracks(legacy);
            localStorage.removeItem('aki-local-library');
            tracks = await getLocalTracks();
          }
        }
        this.localFolders = await getLocalFolders();
        this.localTracks = await this.hydrateLocalTracks(tracks);
      } catch (error) {
        console.debug('[library] load local tracks failed', error);
      }
    },
    async addLocalFolders() {
      if (!electronIpcRenderer || this.localScanning) return;
      try {
        const folders = await electronIpcRenderer.invoke(
          'local:choose-folders'
        );
        if (!folders?.length) return;
        let unsafe = false;
        let failed = false;
        for (const folder of folders) {
          await addLocalFolder(folder);
          const result = await this.scanLocalFolder(folder);
          if (result.cancelled) break;
          if (result.untrusted) unsafe = true;
          if (result.error) failed = true;
        }
        await this.loadLocalLibrary();
        if (unsafe) this.showToast(this.$t('library.localScanUnsafe'));
        else if (failed) this.showToast(this.$t('library.localScanFailed'));
      } catch (error) {
        this.showToast(this.$t('library.localAddFolderFailed'));
      }
    },
    async scanLocalFolder(folder) {
      if (!electronIpcRenderer) return { ok: false };
      const scanId = `scan-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;
      this.localScanId = scanId;
      this.localScanPaused = false;
      this.localScanCancelRequested = false;
      this.localScanning = true;
      this.localScanProgress = { folder, scanned: 0, total: 0 };
      try {
        const existing = await getLocalTracks();
        const known = {};
        for (const track of existing) {
          if (track.folder === folder) known[track.localPath] = track;
        }
        const result = await electronIpcRenderer.invoke(
          'local:scan-folders',
          [folder],
          known,
          scanId
        );
        if (this.localScanCancelRequested || result?.cancelled) {
          return { ok: false, cancelled: true };
        }
        if (!isTrustworthyScan(result)) {
          // 根目录失效、5000 截断、子目录读失败都会让结果不完整；
          // 此时绝不能整文件夹替换，否则会把旧曲目误删。
          console.warn('[library] untrusted scan result', {
            folder,
            truncated: result?.truncated,
            invalidRoots: result?.invalidRoots,
            readErrors: result?.readErrors,
          });
          return { ok: false, untrusted: true };
        }
        // 旧版本把 realpath 写进 track.folder；清理同一真实目录下的
        // 遗留记录，避免升级后出现两份路径不同的曲目。
        for (const root of result.roots || []) {
          if (root.real && root.real !== folder) {
            await replaceLocalTracksForFolder(root.real, []);
          }
        }
        await replaceLocalTracksForFolder(folder, result.tracks || []);
        return { ok: true };
      } catch (error) {
        console.debug('[library] scan local folder failed', folder, error);
        return { ok: false, error };
      } finally {
        this.localScanning = false;
        this.localScanId = null;
        this.localScanPaused = false;
        this.localScanProgress = null;
        this.localScanCancelRequested = false;
      }
    },
    async cancelLocalScan() {
      if (!this.localScanning || !this.localScanId) return;
      this.localScanCancelRequested = true;
      this.localScanPaused = false;
      try {
        await electronIpcRenderer.invoke('local:scan-control', {
          scanId: this.localScanId,
          action: 'cancel',
        });
        this.showToast(this.$t('library.localScanCanceled'));
      } catch (error) {
        console.debug('[library] cancel local scan failed', error);
      }
    },
    async toggleLocalScanPause() {
      if (!this.localScanning || !this.localScanId) return;
      const action = this.localScanPaused ? 'resume' : 'pause';
      try {
        const result = await electronIpcRenderer.invoke('local:scan-control', {
          scanId: this.localScanId,
          action,
        });
        if (result?.ok) this.localScanPaused = action === 'pause';
      } catch (error) {
        console.debug('[library] pause local scan failed', error);
      }
    },
    async removeCurrentLocalFolder() {
      const folder = this.localFolderFilter;
      if (!folder || this.localScanning) return;
      if (
        !confirm(`${this.$t('library.localRemoveFolderConfirm')}\n${folder}`)
      ) {
        return;
      }
      const tracks = await getLocalTracks();
      await this.purgeLocalCovers(
        tracks.filter(track => track.folder === folder)
      );
      await removeLocalFolder(folder);
      this.localFolderFilter = '';
      await this.loadLocalLibrary();
      this.showToast(this.$t('library.localFolderRemoved'));
    },
    async renameLocalFolder() {
      const folder = this.localFolderFilter;
      if (!folder || !electronIpcRenderer) return;
      const next = prompt(
        this.$t('library.localRenameFolderPrompt'),
        this.localFolderLabel(folder)
      );
      if (next === null) return;
      try {
        const config = await electronIpcRenderer.invoke(
          'local:set-folder-label',
          folder,
          next
        );
        this.localFolderLabels = config?.folderLabels || {};
        this.showToast(
          next.trim()
            ? this.$t('library.localFolderRenamed')
            : this.$t('library.localFolderRenamedReset')
        );
      } catch (error) {
        console.debug('[library] rename local folder failed', error);
        this.showToast(this.$t('library.localAddFolderFailed'));
      }
    },
    async rescanLocalFolders() {
      if (!electronIpcRenderer || this.localScanning) return;
      let unsafe = false;
      let cancelled = false;
      let failed = false;
      try {
        for (const folder of this.localFolders) {
          const result = await this.scanLocalFolder(folder.path);
          if (result.cancelled) {
            cancelled = true;
            break;
          }
          if (result.untrusted) unsafe = true;
          if (result.error) failed = true;
        }
        await this.loadLocalLibrary();
        if (cancelled) return;
        this.showToast(
          unsafe
            ? this.$t('library.localScanUnsafe')
            : failed
            ? this.$t('library.localScanFailed')
            : this.$t('library.localScanDone')
        );
      } catch (error) {
        this.showToast(this.$t('library.localScanFailed'));
      }
    },
    loadMoreLocalTracks() {
      this.localRenderLimit += 200;
    },
    async cleanupMissingLocalTracks() {
      if (!electronIpcRenderer || this.localScanning) return;
      const tracks = await getLocalTracks();
      if (!tracks.length) {
        this.showToast(this.$t('library.localScanNoMissing'));
        return;
      }
      let missing = [];
      try {
        missing = await electronIpcRenderer.invoke(
          'local:check-paths',
          tracks.map(track => track.localPath)
        );
      } catch (error) {
        console.debug('[library] check local paths failed', error);
        return;
      }
      if (!missing?.length) {
        this.showToast(this.$t('library.localScanNoMissing'));
        return;
      }
      if (
        !confirm(
          this.$t('library.localScanCleanConfirm', { count: missing.length })
        )
      ) {
        return;
      }
      const missingSet = new Set(missing);
      await this.purgeLocalCovers(
        tracks.filter(track => missingSet.has(track.localPath))
      );
      await removeLocalTracksByPaths(missing);
      await this.loadLocalLibrary();
      this.showToast(
        this.$t('library.localScanCleanDone', { count: missing.length })
      );
    },
    async openLocalFiles() {
      if (!electronIpcRenderer) return;
      try {
        const tracks = await electronIpcRenderer.invoke('local:open-files');
        if (!tracks?.length) return;
        await upsertLocalTracks(tracks);
        await this.loadLocalLibrary();
        await this.$store.state.player.playLocalTracks(tracks);
      } catch (error) {
        this.showToast(this.$t('library.localOpenFailed'));
      }
    },
    async removeLocalTrack(track) {
      if (!track?.localPath) return;
      await this.purgeLocalCovers([track]);
      await removeLocalTracksByPaths([track.localPath]);
      await this.loadLocalLibrary();
      this.showToast(this.$t('library.localRemoved'));
    },
    async playLocalTrack({ tracks, index }) {
      const target = tracks?.[index];
      if (!target) return;
      if (!electronIpcRenderer) {
        await this.$store.state.player.playLocalTracks(tracks, index);
        return;
      }
      try {
        const tokens = await electronIpcRenderer.invoke(
          'local:tokenize-paths',
          tracks.map(track => ({
            localPath: track.localPath,
            coverPath: track.coverPath,
          }))
        );
        const byPath = new Map(
          (tokens || []).map(token => [token.localPath, token])
        );
        const missing = (tokens || [])
          .filter(token => token.missing)
          .map(token => token.localPath);
        if (missing.length) {
          const missingSet = new Set(missing);
          await this.purgeLocalCovers(
            tracks.filter(track => missingSet.has(track.localPath))
          );
          await removeLocalTracksByPaths(missing);
        }
        const fresh = tracks
          .map(track => {
            const token = byPath.get(track.localPath);
            if (!token || token.missing) return null;
            return {
              ...track,
              localUrl: token.localUrl,
              al: { ...track.al, picUrl: token.coverUrl },
            };
          })
          .filter(Boolean);
        if (!byPath.get(target.localPath)?.localUrl) {
          await this.loadLocalLibrary();
          this.showToast(this.$t('library.localMissingRemoved'));
          return;
        }
        const nextIndex = fresh.findIndex(
          track => track.localPath === target.localPath
        );
        await this.$store.state.player.playLocalTracks(
          fresh,
          nextIndex < 0 ? 0 : nextIndex
        );
        if (missing.length) await this.loadLocalLibrary();
      } catch (error) {
        this.showToast(this.$t('library.localReadFailed'));
      }
    },
    selectUploadFiles() {
      this.$refs.cloudDiskUploadInput.click();
    },
    uploadSongToCloudDisk(e) {
      const files = e.target.files;
      uploadSong(files[0])
        .then(result => {
          if (result.code === 200) {
            let newCloudDisk = this.liked.cloudDisk;
            newCloudDisk.unshift(result.privateCloud);
            this.$store.commit('updateLikedXXX', {
              name: 'cloudDisk',
              data: newCloudDisk,
            });
          }
        })
        .catch(handleRequestError('library.upload'));
    },
  },
};
</script>

<style lang="scss" scoped>
h1 {
  font-size: 42px;
  color: var(--color-text);
  display: flex;
  align-items: center;
  .avatar {
    height: 44px;
    margin-right: 12px;
    vertical-align: -7px;
    border-radius: 50%;
    border: rgba(0, 0, 0, 0.2);
  }
}

.section-one {
  display: flex;
  margin-top: 24px;
  .songs {
    flex: 7;
    margin-top: 8px;
    margin-left: 36px;
    overflow: hidden;
  }
}

.liked-songs {
  flex: 3;
  margin-top: 8px;
  cursor: pointer;
  border-radius: 16px;
  padding: 18px 24px;
  display: flex;
  flex-direction: column;
  transition: all 0.4s;
  box-sizing: border-box;

  background: var(--color-primary-bg);

  .bottom {
    display: flex;
    justify-content: space-between;
    align-items: center;
    color: var(--color-primary);

    .title {
      font-size: 24px;
      font-weight: 700;
    }
    .sub-title {
      font-size: 15px;
      margin-top: 2px;
    }

    button {
      margin-bottom: 2px;
      display: flex;
      justify-content: center;
      align-items: center;
      height: 44px;
      width: 44px;
      background: var(--color-primary-gradient);
      border-radius: 50%;
      transition: 0.2s;
      box-shadow: 0 6px 12px -4px rgba(0, 0, 0, 0.2);
      cursor: default;

      .svg-icon {
        color: var(--color-primary-bg);
        margin-left: 4px;
        height: 16px;
        width: 16px;
      }
      &:hover {
        transform: scale(1.06);
        box-shadow: 0 6px 12px -4px rgba(0, 0, 0, 0.4);
      }
      &:active {
        transform: scale(0.94);
      }
    }
  }

  .top {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    font-size: 14px;
    opacity: 0.88;
    color: var(--color-primary);
    p {
      margin-top: 2px;
    }
  }
}

.section-two {
  margin-top: 54px;
  min-height: calc(100vh - 182px);
}

.tabs-row {
  display: flex;
  justify-content: space-between;
  margin-bottom: 24px;
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  font-size: 18px;
  color: var(--color-text);
  .tab {
    font-weight: 600;
    padding: 8px 14px;
    margin-right: 14px;
    border-radius: 8px;
    cursor: pointer;
    user-select: none;
    transition: 0.2s;
    opacity: 0.68;
    &:hover {
      opacity: 0.88;
      background-color: var(--color-secondary-bg);
    }
  }
  .tab.active {
    opacity: 0.88;
    background-color: var(--color-secondary-bg);
  }
  .tab.dropdown {
    display: flex;
    align-items: center;
    padding: 0;
    overflow: hidden;
    .text {
      padding: 8px 3px 8px 14px;
    }
    .icon {
      height: 100%;
      display: flex;
      align-items: center;
      padding: 0 8px 0 3px;
      .svg-icon {
        height: 16px;
        width: 16px;
      }
    }
  }
}

button.tab-button {
  color: var(--color-text);
  border-radius: 8px;
  padding: 0 14px;
  display: flex;
  justify-content: center;
  align-items: center;
  transition: 0.2s;
  opacity: 0.68;
  font-weight: 500;
  .svg-icon {
    width: 14px;
    height: 14px;
    margin-right: 8px;
  }
  &:hover {
    opacity: 1;
    background: var(--color-secondary-bg);
  }
  &:active {
    opacity: 1;
    transform: scale(0.92);
  }
}

button.playHistory-button {
  color: var(--color-text);
  border-radius: 8px;
  padding: 6px 8px;
  margin-bottom: 12px;
  margin-right: 4px;
  transition: 0.2s;
  opacity: 0.68;
  font-weight: 500;
  cursor: pointer;
  &:hover {
    opacity: 1;
    background: var(--color-secondary-bg);
  }
  &:active {
    transform: scale(0.95);
  }
}

button.playHistory-button--selected {
  color: var(--color-text);
  background: var(--color-secondary-bg);
  opacity: 1;
  font-weight: 700;
  &:active {
    transform: none;
  }
}

.local-music-panel {
  padding-top: 8px;
}

.local-music-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.local-music-search,
.local-music-select {
  height: 34px;
  border: none;
  border-radius: 8px;
  padding: 0 10px;
  color: var(--color-text);
  background: var(--color-secondary-bg);
  font-family: inherit;
  font-size: 13px;
  outline: none;
}

.local-music-search {
  width: 200px;
}

.local-music-select {
  cursor: pointer;
}

.local-music-count {
  font-size: 13px;
  opacity: 0.6;
  margin-left: auto;
}

.local-music-scan {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 8px 0 14px;
  font-size: 13px;
  color: var(--color-primary);
  opacity: 0.8;
}

.local-scan-control {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--color-secondary-bg);
  color: var(--color-text);
  font-size: 12px;
  cursor: pointer;
}

.local-load-more {
  display: block;
  margin: 18px auto 0;
  padding: 8px 18px;
  border-radius: 999px;
  background: var(--color-secondary-bg);
  color: var(--color-text);
  font-size: 13px;
  cursor: pointer;

  &:hover {
    background: var(--color-primary-bg);
  }
}

.local-music-section {
  margin-top: 18px;
}

.local-music-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 6px;
  font-size: 17px;
  font-weight: 700;
  opacity: 0.86;

  span {
    font-size: 12px;
    font-weight: 500;
    opacity: 0.55;
  }
}

.local-music-empty {
  padding: 48px 0;
  color: var(--color-text);
  opacity: 0.55;
  text-align: center;
}
</style>
