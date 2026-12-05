import { getAlbum } from '@/api/album';
import listenTogetherService from '@/utils/listenTogether';
import { getArtist } from '@/api/artist';
import { trackScrobble, trackUpdateNowPlaying } from '@/api/lastfm';
import { fmTrash, personalFM } from '@/api/others';
import { getPlaylistDetail, intelligencePlaylist } from '@/api/playlist';
import { getLyric, getMP3, getTrackDetail, scrobble } from '@/api/track';
import store from '@/store';
import { isAccountLoggedIn } from '@/utils/auth';
import {
  cacheTrackSource,
  getTrackSource,
  hasCachedTrackSource,
  prefetchCover,
  upsertLocalTracks,
} from '@/utils/db';
import { loadLyrics } from '@/lyrics';
import requestScheduler, { isAbortError } from '@/net/requestScheduler';
import { isCreateMpris, isCreateTray } from '@/utils/platform';
import { handleRequestError } from '@/utils/requestErrors';
import { PRODUCT_NAME } from '@/config/app';
import { Howl } from 'howler';
import shuffle from 'lodash/shuffle';
import { decode as base642Buffer } from '@/utils/base64';
import { ipcRenderer as electronIpcRenderer } from '@/utils/electronBridge';

const PLAY_PAUSE_FADE_DURATION = 200;

const INDEX_IN_PLAY_NEXT = -1;

/**
 * @readonly
 * @enum {string}
 */
import { UNPLAYABLE_CONDITION } from '@/utils/playbackConditions';
import audioBus from '@/visual/audioBus';

const ipcRenderer =
  process.env.IS_ELECTRON === true ? electronIpcRenderer : null;
const delay = ms =>
  new Promise(resolve => {
    setTimeout(() => {
      resolve('');
    }, ms);
  });
const excludeSaveKeys = [
  '_playing',
  '_personalFMLoading',
  '_personalFMNextLoading',
  // Map / AbortController 不能 JSON 序列化；本地曲目 token 也不能跨进程重启复用
  '_localTracks',
  '_prefetchAbort',
  '_howlStats',
];

function setTitle(track) {
  document.title = track
    ? `${track.name} · ${track.ar[0].name} - ${PRODUCT_NAME}`
    : PRODUCT_NAME;
  if (isCreateTray) {
    ipcRenderer?.send('updateTrayTooltip', document.title);
  }
  store.commit('updateTitle', document.title);
}

function setTrayLikeState(isLiked) {
  if (isCreateTray) {
    ipcRenderer?.send('updateTrayLikeState', isLiked);
  }
}

export default class {
  constructor() {
    // 播放器状态
    this._playing = false; // 是否正在播放中
    this._progress = 0; // 当前播放歌曲的进度
    this._enabled = false; // 是否启用Player
    this._repeatMode = 'off'; // off | on | one
    this._shuffle = false; // true | false
    this._reversed = false;
    this._volume = 1; // 0 to 1
    this._volumeBeforeMuted = 1; // 用于保存静音前的音量
    this._personalFMLoading = false; // 是否正在私人FM中加载新的track
    this._personalFMNextLoading = false; // 是否正在缓存私人FM的下一首歌曲

    // 播放信息
    this._list = []; // 播放列表
    this._current = 0; // 当前播放歌曲在播放列表里的index
    this._shuffledList = []; // 被随机打乱的播放列表，随机播放模式下会使用此播放列表
    this._shuffledCurrent = 0; // 当前播放歌曲在随机列表里面的index
    this._playlistSource = { type: 'album', id: 123 }; // 当前播放列表的信息
    this._currentTrack = { id: 86827685 }; // 当前播放歌曲的详细信息
    this._playNextList = []; // 当这个list不为空时，会优先播放这个list的歌
    this._isPersonalFM = false; // 是否是私人FM模式
    this._personalFMTrack = { id: 0 }; // 私人FM当前歌曲
    this._personalFMNextTrack = {
      id: 0,
    }; // 私人FM下一首歌曲信息（为了快速加载下一首）

    /**
     * The blob records for cleanup.
     *
     * @private
     * @type {string[]}
     */
    this.createdBlobRecords = [];

    /** 本地曲目：id -> 元数据（M6-A，打开文件时建立） */
    this._localTracks = new Map();
    /** 本地队列路径（跨重启恢复 token 用，保存在 localStorage） */
    this._localQueuePaths = [];
    /** 当前播放请求序号/预取状态：异步结果回来时用于丢弃过期请求 */
    this._replaceSeq = 0;
    this._prefetchingTrack = null;
    this._prefetchAbort = null;

    // howler (https://github.com/goldfire/howler.js)
    this._howler = null;
    /** 诊断计数：验证 50 次切歌时 Howl/Blob 是否成对创建与释放 */
    this._howlStats = { howlsCreated: 0, howlsUnloaded: 0 };
    Object.defineProperty(this, '_howler', {
      enumerable: false,
    });

    // init
    this._init();

    window.yesplaymusic = {};
    window.yesplaymusic.player = this;
  }

  get repeatMode() {
    return this._repeatMode;
  }
  set repeatMode(mode) {
    if (this._isPersonalFM) return;
    if (!['off', 'on', 'one'].includes(mode)) {
      console.warn("repeatMode: invalid args, must be 'on' | 'off' | 'one'");
      return;
    }
    this._repeatMode = mode;
  }
  get shuffle() {
    return this._shuffle;
  }
  set shuffle(shuffle) {
    if (this._isPersonalFM) return;
    if (shuffle !== true && shuffle !== false) {
      console.warn('shuffle: invalid args, must be Boolean');
      return;
    }
    this._shuffle = shuffle;
    if (shuffle) {
      this._shuffleTheList();
    }
    // 同步当前歌曲在列表中的下标
    this.current = this.list.indexOf(this.currentTrackID);
  }
  get reversed() {
    return this._reversed;
  }
  set reversed(reversed) {
    if (this._isPersonalFM) return;
    if (reversed !== true && reversed !== false) {
      console.warn('reversed: invalid args, must be Boolean');
      return;
    }
    console.log('changing reversed to:', reversed);
    this._reversed = reversed;
  }
  get volume() {
    return this._volume;
  }
  set volume(volume) {
    this._volume = volume;
    this._howler?.volume(volume);
  }
  get list() {
    return this.shuffle ? this._shuffledList : this._list;
  }
  set list(list) {
    this._list = list;
  }
  get current() {
    return this.shuffle ? this._shuffledCurrent : this._current;
  }
  set current(current) {
    if (this.shuffle) {
      this._shuffledCurrent = current;
    } else {
      this._current = current;
    }
  }
  get enabled() {
    return this._enabled;
  }
  get playing() {
    return this._playing;
  }
  get currentTrack() {
    return this._currentTrack;
  }
  get currentTrackID() {
    return this._currentTrack?.id ?? 0;
  }
  get playlistSource() {
    return this._playlistSource;
  }
  get playNextList() {
    return this._playNextList;
  }
  get isPersonalFM() {
    return this._isPersonalFM;
  }
  get personalFMTrack() {
    return this._personalFMTrack;
  }
  get currentTrackDuration() {
    const trackDuration = this._currentTrack.dt || 1000;
    let duration = ~~(trackDuration / 1000);
    return duration > 1 ? duration - 1 : duration;
  }
  get progress() {
    return this._progress;
  }
  set progress(value) {
    if (this._howler) {
      this._howler.seek(value);
      if (isCreateMpris) {
        ipcRenderer?.send('seeked', this._howler.seek());
      }
    }
  }
  get isCurrentTrackLiked() {
    return store.state.liked.songs.includes(this.currentTrack.id);
  }

  _init() {
    this._loadSelfFromLocalStorage();
    this._howler?.volume(this.volume);

    if (this._currentTrack?.source === 'local') {
      this._restoreLocalQueue();
    } else if (this._enabled) {
      // 恢复当前播放歌曲
      this._replaceCurrentTrack(this.currentTrackID, false).then(() => {
        this._howler?.seek(localStorage.getItem('playerCurrentTrackTime') ?? 0);
      }); // update audio source and init howler
      this._initMediaSession();
    }

    this._setIntervals();

    // 初始化私人FM
    if (
      this._personalFMTrack.id === 0 ||
      this._personalFMNextTrack.id === 0 ||
      this._personalFMTrack.id === this._personalFMNextTrack.id
    ) {
      personalFM()
        .then(result => {
          this._personalFMTrack = result?.data?.[0] ?? { id: 0 };
          this._personalFMNextTrack = result?.data?.[1] ?? { id: 0 };
          return this._personalFMTrack;
        })
        .catch(handleRequestError('Player.personalFMInit'));
    }
  }
  _resetLocalPlayback() {
    this._enabled = false;
    this._playing = false;
    this._currentTrack = { id: 0 };
    this._list = [];
    this._current = 0;
    this._playNextList = [];
    this._localTracks = new Map();
    this._localQueuePaths = [];
    this._playlistSource = { type: 'album', id: 123 };
  }
  _restoreLocalQueue() {
    const paths = Array.isArray(this._localQueuePaths)
      ? this._localQueuePaths.filter(Boolean)
      : [];
    const savedTime = Number(
      localStorage.getItem('playerCurrentTrackTime') || 0
    );
    if (!this._enabled || !ipcRenderer || !paths.length) {
      this._resetLocalPlayback();
      return;
    }
    const savedTrackID = this.currentTrackID;
    ipcRenderer
      .invoke('local:parse-paths', paths)
      .then(async tracks => {
        if (!tracks?.length) {
          this._resetLocalPlayback();
          return;
        }
        this._localTracks = new Map(tracks.map(track => [track.id, track]));
        this._list = tracks.map(track => track.id);
        const savedIndex = tracks.findIndex(track => track.id === savedTrackID);
        this._current = savedIndex < 0 ? 0 : savedIndex;
        this._shuffledList = [];
        this._shuffledCurrent = 0;
        this._playlistSource = { type: 'local', id: 0 };
        const targetID = tracks[this._current]?.id || tracks[0].id;
        await this._replaceCurrentTrack(targetID, false);
        if (savedTime > 0) this._howler?.seek(savedTime);
        this._initMediaSession();
      })
      .catch(error => {
        console.debug('[Player] restore local queue failed', error);
        this._resetLocalPlayback();
      });
  }
  _setPlaying(isPlaying) {
    this._playing = isPlaying;
    if (isCreateTray) {
      ipcRenderer?.send('updateTrayPlayState', this._playing);
    }
  }
  _setIntervals() {
    // 同步播放进度
    // TODO: 如果 _progress 在别的地方被改变了，
    // 这个定时器会覆盖之前改变的值，是bug
    setInterval(() => {
      if (this._howler === null) return;
      this._progress = this._howler.seek();
      localStorage.setItem('playerCurrentTrackTime', this._progress);
      if (isCreateMpris) {
        ipcRenderer?.send('playerCurrentTrackTime', this._progress);
      }
    }, 1000);
  }
  _getNextTrack() {
    const next = this._reversed ? this.current - 1 : this.current + 1;

    if (this._playNextList.length > 0) {
      let trackID = this._playNextList[0];
      return [trackID, INDEX_IN_PLAY_NEXT];
    }

    // 循环模式开启，则重新播放当前模式下的相对的下一首
    if (this.repeatMode === 'on') {
      if (this._reversed && this.current === 0) {
        // 倒序模式，当前歌曲是第一首，则重新播放列表最后一首
        return [this.list[this.list.length - 1], this.list.length - 1];
      } else if (this.list.length === this.current + 1) {
        // 正序模式，当前歌曲是最后一首，则重新播放第一首
        return [this.list[0], 0];
      }
    }

    // 返回 [trackID, index]
    return [this.list[next], next];
  }
  _getPrevTrack() {
    const next = this._reversed ? this.current + 1 : this.current - 1;

    // 循环模式开启，则重新播放当前模式下的相对的下一首
    if (this.repeatMode === 'on') {
      if (this._reversed && this.current === 0) {
        // 倒序模式，当前歌曲是最后一首，则重新播放列表第一首
        return [this.list[0], 0];
      } else if (this.list.length === this.current + 1) {
        // 正序模式，当前歌曲是第一首，则重新播放列表最后一首
        return [this.list[this.list.length - 1], this.list.length - 1];
      }
    }

    // 返回 [trackID, index]
    return [this.list[next], next];
  }
  async _shuffleTheList(firstTrackID = this.currentTrackID) {
    let list = this._list.filter(tid => tid !== firstTrackID);
    if (firstTrackID === 'first') list = this._list;
    this._shuffledList = shuffle(list);
    if (firstTrackID !== 'first') this._shuffledList.unshift(firstTrackID);
  }
  async _scrobble(track, time, completed = false) {
    // 本地文件没有网易云 id，也没有一起听/打卡语义
    if (!track || track.source === 'local') return;
    console.debug(
      `[debug][Player.js] scrobble track 👉 ${track.name} by ${track.ar[0].name} 👉 time:${time} completed: ${completed}`
    );
    const trackDuration = ~~(track.dt / 1000);
    time = completed ? trackDuration : ~~time;

    // 一次播放只上报一次：歌曲自然播完时会先走 _nextTrackCallback，
    // 紧接着切歌又会走 _replaceCurrentTrack，两边都会调用到这里。
    // 没有真正播放过的歌曲 (时长为 0) 也不需要上报。
    const howler = this._howler;
    if (howler?._scrobbled || time < 1) return;
    if (howler) howler._scrobbled = true;

    scrobble({
      id: track.id,
      sourceid: this.playlistSource.id,
      time,
    }).catch(error => {
      console.debug('[debug][Player.js] scrobble failed', error);
    });
    if (
      store.state.lastfm.key !== undefined &&
      (time >= trackDuration / 2 || time >= 240)
    ) {
      const timestamp = ~~(new Date().getTime() / 1000) - time;
      trackScrobble({
        artist: track.ar[0].name,
        track: track.name,
        timestamp,
        album: track.al.name,
        trackNumber: track.no,
        duration: trackDuration,
      });
    }
  }
  _revokeBlobRecordsExcept(keepSource) {
    const keep = this.createdBlobRecords.includes(keepSource)
      ? keepSource
      : null;
    for (const url of this.createdBlobRecords) {
      if (url !== keep) URL.revokeObjectURL(url);
    }
    this.createdBlobRecords = keep ? [keep] : [];
  }
  _playAudioSource(source, autoplay = true) {
    // 断开上一首的频谱连接（AudioContext 复用，不重建）
    audioBus.detach();
    // 远程/本地源不会走 _getAudioSourceBlobURL，若不在这里主动撤销，
    // 上一首缓存音频的 Blob URL 会一直存活到下一次缓存曲目。
    this._revokeBlobRecordsExcept(source);

    // 只卸载当前 Howl，不调用 Howler.unload()：后者会关闭全局
    // AudioContext，连续切歌时造成关闭/重建抖动和额外内存。
    const previousHowl = this._howler;
    this._howler = null;
    if (previousHowl) {
      try {
        previousHowl.stop();
        previousHowl.unload();
        this._howlStats.howlsUnloaded += 1;
      } catch (error) {
        console.debug('[Player] unload previous howl failed', error);
      }
    }

    this._howler = new Howl({
      src: [source],
      html5: true,
      preload: true,
      // 本地协议 URL 没有扩展名，必须显式告诉 Howler 容器格式
      format:
        this._currentTrack?.source === 'local'
          ? [this._currentTrack.localFormat || 'mp3']
          : ['mp3', 'flac'],
      onend: () => {
        this._nextTrackCallback();
      },
    });
    this._howlStats.howlsCreated += 1;
    // 让视觉层能拿到本首的音频信号（同源 blob 接 analyser，远程用 captureStream）
    audioBus.attach(this._howler);
    this._howler.on('loaderror', (_, errCode) => {
      // https://developer.mozilla.org/en-US/docs/Web/API/MediaError/code
      // code 3: MEDIA_ERR_DECODE
      if (errCode === 3) {
        this._playNextTrack(this._isPersonalFM);
      } else if (errCode === 4) {
        // code 4: MEDIA_ERR_SRC_NOT_SUPPORTED
        store.dispatch('showToast', `无法播放: 不支持的音频格式`);
        this._playNextTrack(this._isPersonalFM);
      } else {
        const t = this.progress;
        this._replaceCurrentTrackAudio(this.currentTrack, false, false).then(
          replaced => {
            // 如果 replaced 为 false，代表当前的 track 已经不是这里想要替换的track
            // 此时则不修改当前的歌曲进度
            if (replaced) {
              this._howler?.seek(t);
              this.play();
            }
          }
        );
      }
    });
    if (autoplay) {
      this.play();
      if (this._currentTrack.name) {
        setTitle(this._currentTrack);
      }
      setTrayLikeState(store.state.liked.songs.includes(this.currentTrack.id));
    }
    this.setOutputDevice();
  }
  _getAudioSourceBlobURL(data) {
    // Create a new object URL.
    const source = URL.createObjectURL(new Blob([data]));

    // Clean up the previous object URLs since we've created a new one.
    // Revoke object URLs can release the memory taken by a Blob,
    // which occupied a large proportion of memory.
    // 注意必须用 for...of：for...in 遍历的是数组下标（"0"），
    // 之前实际从未撤销过任何 URL，切歌时音频 Blob 会一直留在内存里。
    for (const url of this.createdBlobRecords) {
      URL.revokeObjectURL(url);
    }

    // Then, we replace the createBlobRecords with new one with
    // our newly created object URL.
    this.createdBlobRecords = [source];

    return source;
  }
  _getAudioSourceFromCache(id) {
    return getTrackSource(id).then(t => {
      if (!t) return null;
      return this._getAudioSourceBlobURL(t.source);
    });
  }
  /** 诊断用：只查元数据，不读音频 Blob */
  async getCachedTrackIDs(ids = []) {
    const result = [];
    for (const id of [...new Set(ids)]) {
      try {
        if (await hasCachedTrackSource(String(id))) result.push(id);
      } catch (error) {
        // 单条元数据异常不影响其余候选
      }
    }
    return result;
  }
  _getAudioSourceFromNetease(track, options = {}) {
    if (isAccountLoggedIn()) {
      return getMP3(track.id, options).then(result => {
        if (!result.data[0]) return null;
        if (!result.data[0].url) return null;
        if (result.data[0].freeTrialInfo !== null) return null; // 跳过只能试听的歌曲
        const source = result.data[0].url.replace(/^http:/, 'https:');
        if (store.state.settings.automaticallyCacheSongs) {
          cacheTrackSource(track, source, result.data[0].br, 'netease', {
            signal: options.signal,
          }).catch(() => {});
        }
        return source;
      });
    } else {
      return new Promise(resolve => {
        resolve(`https://music.163.com/song/media/outer/url?id=${track.id}`);
      });
    }
  }
  async _getAudioSourceFromUnblockMusic(track) {
    console.debug(`[debug][Player.js] _getAudioSourceFromUnblockMusic`);

    if (
      process.env.IS_ELECTRON !== true ||
      store.state.settings.enableUnblockNeteaseMusic === false
    ) {
      return null;
    }

    /**
     *
     * @param {string=} searchMode
     * @returns {import("@unblockneteasemusic/rust-napi").SearchMode}
     */
    const determineSearchMode = searchMode => {
      /**
       * FastFirst = 0
       * OrderFirst = 1
       */
      switch (searchMode) {
        case 'fast-first':
          return 0;
        case 'order-first':
          return 1;
        default:
          return 0;
      }
    };

    const retrieveSongInfo = await ipcRenderer.invoke(
      'unblock-music',
      store.state.settings.unmSource,
      track,
      {
        enableFlac: store.state.settings.unmEnableFlac || null,
        proxyUri: store.state.settings.unmProxyUri || null,
        searchMode: determineSearchMode(store.state.settings.unmSearchMode),
        config: {
          'joox:cookie': store.state.settings.unmJooxCookie || null,
          'qq:cookie': store.state.settings.unmQQCookie || null,
          'ytdl:exe': store.state.settings.unmYtDlExe || null,
        },
      }
    );

    if (store.state.settings.automaticallyCacheSongs && retrieveSongInfo?.url) {
      // 对于来自 bilibili 的音源
      // retrieveSongInfo.url 是音频数据的base64编码
      // 其他音源为实际url
      const url =
        retrieveSongInfo.source === 'bilibili'
          ? `data:application/octet-stream;base64,${retrieveSongInfo.url}`
          : retrieveSongInfo.url;
      cacheTrackSource(track, url, 128000, `unm:${retrieveSongInfo.source}`);
    }

    if (!retrieveSongInfo) {
      return null;
    }

    if (retrieveSongInfo.source !== 'bilibili') {
      return retrieveSongInfo.url;
    }

    const buffer = base642Buffer(retrieveSongInfo.url);
    return this._getAudioSourceBlobURL(buffer);
  }
  _getAudioSource(track, options = {}) {
    if (track.source === 'local') {
      return Promise.resolve(track.localUrl);
    }
    return this._getAudioSourceFromCache(String(track.id))
      .then(source => {
        return source ?? this._getAudioSourceFromNetease(track, options);
      })
      .then(source => {
        return source ?? this._getAudioSourceFromUnblockMusic(track);
      });
  }
  async playLocalTracks(tracks, startIndex = 0) {
    const sanitized = (tracks || []).filter(
      track => track?.source === 'local' && track.localPath
    );
    if (!sanitized.length) return false;
    let list = sanitized.filter(track => track.id && track.localUrl);
    // 从曲库恢复的旧条目没有 token：重新解析一次，拿到新的 localUrl/封面
    if (list.length !== sanitized.length && ipcRenderer) {
      try {
        const parsed = await ipcRenderer.invoke(
          'local:parse-paths',
          sanitized.map(track => track.localPath)
        );
        if (parsed?.length) list = parsed;
      } catch (error) {
        // 解析失败则只能播放已有 token 的条目
      }
    }
    if (!list.length) return false;
    upsertLocalTracks(list).catch(() => {});
    const index = Math.min(
      Math.max(0, Number(startIndex) || 0),
      Math.max(0, list.length - 1)
    );
    this._localTracks = new Map(list.map(track => [track.id, track]));
    this._localQueuePaths = list.map(track => track.localPath);
    this._isPersonalFM = false;
    this._playlistSource = { type: 'local', id: 0 };
    this._playNextList = [];
    this._list = list.map(track => track.id);
    this._current = index;
    this._shuffledList = [];
    this._shuffledCurrent = 0;
    this._shuffle = false;
    return this._replaceCurrentTrack(list[index].id, true);
  }

  _resolveTrackDetail(id, options) {
    if (typeof id === 'string' && id.startsWith('local:')) {
      const track = this._localTracks.get(id);
      return track
        ? Promise.resolve({ songs: [track] })
        : Promise.reject(new Error(`本地曲目不存在: ${id}`));
    }
    return getTrackDetail(id, options);
  }

  _replaceCurrentTrack(
    id,
    autoplay = true,
    ifUnplayableThen = UNPLAYABLE_CONDITION.PLAY_NEXT_TRACK
  ) {
    // 新的一次切歌开始：中止上一次的详情/音源请求，避免旧结果晚到覆盖新歌。
    const seq = ++this._replaceSeq;
    if (!(typeof id === 'string' && id.startsWith('local:'))) {
      this._localQueuePaths = [];
    }
    requestScheduler.cancelGroup('playback');
    this._cancelPrefetch();
    if (autoplay && this._currentTrack.name) {
      this._scrobble(this.currentTrack, this._howler?.seek());
    }
    return this._resolveTrackDetail(id, {
      priority: 'P0',
      group: 'playback',
    })
      .then(data => {
        if (seq !== this._replaceSeq) return false;
        const track = data.songs[0];
        // 曲目一旦切换，界面就立刻显示新歌了；旧音源必须**同一时刻**停掉。
        // 否则在新音源下载完成前（网易云取不到时会走解锁插件，可能要数秒），
        // 用户会听到上一首歌而界面已经是新歌 —— 表现为"播放的歌曲和播放页不符"。
        if (autoplay && this._howler) {
          this._howler.stop();
        }
        this._currentTrack = track;
        this._updateMediaSessionMetaData(track);
        listenTogetherService.onTrackChange();
        return this._replaceCurrentTrackAudio(
          track,
          autoplay,
          true,
          ifUnplayableThen
        );
      })
      .catch(error => {
        if (isAbortError(error)) return false;
        handleRequestError('Player.replaceTrack')(error);
        return false;
      });
  }
  /**
   * @returns 是否成功加载音频，并使用加载完成的音频替换了howler实例
   */
  _replaceCurrentTrackAudio(
    track,
    autoplay,
    isCacheNextTrack,
    ifUnplayableThen = UNPLAYABLE_CONDITION.PLAY_NEXT_TRACK
  ) {
    const requestOptions = { priority: 'P0', group: 'playback' };
    return this._getAudioSource(track, requestOptions)
      .then(source => {
        if (source) {
          let replaced = false;
          if (track.id === this.currentTrackID) {
            this._playAudioSource(source, autoplay);
            replaced = true;
            // 只给真正上屏的当前曲目预取下一首；被取消的旧请求即使
            // 从缓存里晚到，也不能再触发一次预取。
            if (isCacheNextTrack) this._cacheNextTrack();
          }
          return replaced;
        }
        store.dispatch('showToast', `无法播放 ${track.name}`);
        switch (ifUnplayableThen) {
          case UNPLAYABLE_CONDITION.PLAY_NEXT_TRACK:
            this._playNextTrack(this.isPersonalFM);
            break;
          case UNPLAYABLE_CONDITION.PLAY_PREV_TRACK:
            this.playPrevTrack();
            break;
          case UNPLAYABLE_CONDITION.STOP:
            // 一起听：房间指定的歌本机放不了 → 停下并提示，保持与房间一致
            this.pause();
            break;
          default:
            store.dispatch(
              'showToast',
              `undefined Unplayable condition: ${ifUnplayableThen}`
            );
            break;
        }
        return false;
      })
      .catch(error => {
        if (isAbortError(error)) return false;
        handleRequestError('Player.replaceAudio')(error);
        return false;
      });
  }
  _cancelPrefetch() {
    this._prefetchAbort?.abort();
    this._prefetchAbort = null;
    this._prefetchingTrack = null;
  }
  /**
   * 预取下一首的「四件套」：详情 ∥ 歌词 ∥ 音源；封面 URL 来自详情，
   * 详情一到位就并行预热。全部走 P2，播放路径（P0）永远优先。
   */
  _cacheNextTrack() {
    let nextTrackID = this._isPersonalFM
      ? this._personalFMNextTrack?.id ?? 0
      : this._getNextTrack()[0];
    if (!nextTrackID) return;
    if (this._personalFMTrack.id == nextTrackID) return;
    if (String(nextTrackID).startsWith('local:')) return;
    if (this._prefetchingTrack === nextTrackID) return;

    this._prefetchAbort?.abort();
    const controller = new AbortController();
    this._prefetchAbort = controller;
    this._prefetchingTrack = nextTrackID;

    const requestOptions = {
      priority: 'P2',
      group: 'prefetch',
      signal: controller.signal,
    };
    const detailPromise = getTrackDetail(nextTrackID, requestOptions);
    const lyricPromise = loadLyrics(nextTrackID, {
      ...requestOptions,
      preferredLangs:
        typeof navigator !== 'undefined' && navigator.language
          ? [navigator.language]
          : [],
    }).catch(error => {
      if (!isAbortError(error)) {
        console.debug('[Player] prefetch lyric failed', error);
      }
      return null;
    });
    // 已缓存音频就不再请求 /song/url，也不重复下载整首歌；
    // 元数据表查询只有几十字节，不触碰音频 Blob。
    const cachedPromise = hasCachedTrackSource(nextTrackID);
    const sourcePromise = cachedPromise.then(cached => {
      if (cached || !isAccountLoggedIn()) return null;
      return getMP3(nextTrackID, requestOptions).catch(error => {
        if (!isAbortError(error)) {
          console.debug('[Player] prefetch source failed', error);
        }
        return null;
      });
    });

    Promise.all([detailPromise, lyricPromise, sourcePromise, cachedPromise])
      .then(([detail, , mp3, cached]) => {
        if (controller.signal.aborted) return;
        const track = detail?.songs?.[0];
        if (!track) return;
        // 音频已缓存时封面通常也已预热过；重复下载只会增加图片缓存
        if (!cached && track.al?.picUrl) {
          prefetchCover(track.al.picUrl, controller.signal);
        }
        const item = mp3?.data?.[0];
        if (
          item?.url &&
          !item.freeTrialInfo &&
          store.state.settings.automaticallyCacheSongs
        ) {
          const url = item.url.replace(/^http:/, 'https:');
          cacheTrackSource(track, url, item.br, 'netease', {
            signal: controller.signal,
          }).catch(() => {});
        }
      })
      .catch(error => {
        if (!isAbortError(error)) {
          console.debug('[Player] prefetch failed', error);
        }
      })
      .finally(() => {
        if (this._prefetchAbort === controller) {
          this._prefetchAbort = null;
          this._prefetchingTrack = null;
        }
      });
  }
  _loadSelfFromLocalStorage() {
    const player = JSON.parse(localStorage.getItem('player'));
    if (!player) return;
    for (const [key, value] of Object.entries(player)) {
      this[key] = value;
    }
  }
  _initMediaSession() {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.setActionHandler('play', () => {
        this.play();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        this.pause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        this.playPrevTrack();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        this._playNextTrack(this.isPersonalFM);
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        this.pause();
      });
      navigator.mediaSession.setActionHandler('seekto', event => {
        this.seek(event.seekTime);
        this._updateMediaSessionPositionState();
      });
      navigator.mediaSession.setActionHandler('seekbackward', event => {
        this.seek(this.seek() - (event.seekOffset || 10));
        this._updateMediaSessionPositionState();
      });
      navigator.mediaSession.setActionHandler('seekforward', event => {
        this.seek(this.seek() + (event.seekOffset || 10));
        this._updateMediaSessionPositionState();
      });
    }
  }
  _updateMediaSessionMetaData(track) {
    if ('mediaSession' in navigator === false) {
      return;
    }
    let artists = track.ar.map(a => a.name);
    const isLocal = track.source === 'local';
    const coverUrl = track.al?.picUrl || '';
    const metadata = {
      title: track.name,
      artist: artists.join(','),
      album: track.al.name,
      ...(coverUrl
        ? {
            artwork: isLocal
              ? [
                  {
                    src: coverUrl,
                    type: 'image/jpeg',
                    sizes: '512x512',
                  },
                ]
              : [
                  {
                    src: coverUrl + '?param=224y224',
                    type: 'image/jpg',
                    sizes: '224x224',
                  },
                  {
                    src: coverUrl + '?param=512y512',
                    type: 'image/jpg',
                    sizes: '512x512',
                  },
                ],
          }
        : {}),
      length: this.currentTrackDuration,
      trackId: this.current,
      url: isLocal ? track.localPath : '/trackid/' + track.id,
    };

    navigator.mediaSession.metadata = new window.MediaMetadata(metadata);
    if (isCreateMpris) {
      this._updateMprisState(track, metadata);
    }
  }
  // OSDLyrics 会检测 Mpris 状态并寻找对应歌词文件，所以要在更新 Mpris 状态之前保证歌词下载完成
  async _updateMprisState(track, metadata) {
    if (
      !store.state.settings.enableOsdlyricsSupport ||
      track.source === 'local'
    ) {
      return ipcRenderer?.send('metadata', metadata);
    }

    let lyricContent = await getLyric(track.id);

    if (!lyricContent.lrc || !lyricContent.lrc.lyric) {
      return ipcRenderer?.send('metadata', metadata);
    }

    ipcRenderer.send('sendLyrics', {
      track,
      lyrics: lyricContent.lrc.lyric,
    });

    ipcRenderer.on('saveLyricFinished', () => {
      ipcRenderer?.send('metadata', metadata);
    });
  }
  _updateMediaSessionPositionState() {
    if ('mediaSession' in navigator === false) {
      return;
    }
    if ('setPositionState' in navigator.mediaSession) {
      navigator.mediaSession.setPositionState({
        duration: ~~(this.currentTrack.dt / 1000),
        playbackRate: 1.0,
        position: this.seek(),
      });
    }
  }
  _nextTrackCallback() {
    this._scrobble(this._currentTrack, 0, true);
    if (!this.isPersonalFM && this.repeatMode === 'one') {
      this._replaceCurrentTrack(this.currentTrackID);
    } else {
      this._playNextTrack(this.isPersonalFM);
    }
  }
  _loadPersonalFMNextTrack() {
    if (this._personalFMNextLoading) {
      return [false, undefined];
    }
    this._personalFMNextLoading = true;
    return personalFM()
      .then(result => {
        if (!result || !result.data) {
          this._personalFMNextTrack = undefined;
        } else {
          this._personalFMNextTrack = result.data[0];
          this._cacheNextTrack(); // cache next track
        }
        this._personalFMNextLoading = false;
        return [true, this._personalFMNextTrack];
      })
      .catch(() => {
        this._personalFMNextTrack = undefined;
        this._personalFMNextLoading = false;
        return [false, this._personalFMNextTrack];
      });
  }
  _playDiscordPresence(track, seekTime = 0) {
    if (
      process.env.IS_ELECTRON !== true ||
      store.state.settings.enableDiscordRichPresence === false
    ) {
      return null;
    }
    let copyTrack = { ...track };
    copyTrack.dt -= seekTime * 1000;
    ipcRenderer?.send('playDiscordPresence', copyTrack);
  }
  _pauseDiscordPresence(track) {
    if (
      process.env.IS_ELECTRON !== true ||
      store.state.settings.enableDiscordRichPresence === false
    ) {
      return null;
    }
    ipcRenderer?.send('pauseDiscordPresence', track);
  }
  _playNextTrack(isPersonal) {
    if (isPersonal) {
      this.playNextFMTrack();
    } else {
      this.playNextTrack();
    }
  }

  appendTrack(trackID) {
    this.list.append(trackID);
  }
  playNextTrack() {
    // TODO: 切换歌曲时增加加载中的状态
    const [trackID, index] = this._getNextTrack();
    if (trackID === undefined) {
      this._howler?.stop();
      this._setPlaying(false);
      return false;
    }
    let next = index;
    if (index === INDEX_IN_PLAY_NEXT) {
      this._playNextList.shift();
      next = this.current;
    }
    this.current = next;
    this._replaceCurrentTrack(trackID);
    return true;
  }
  async playNextFMTrack() {
    if (this._personalFMLoading) {
      return false;
    }

    this._isPersonalFM = true;
    if (!this._personalFMNextTrack) {
      this._personalFMLoading = true;
      let result = null;
      let retryCount = 5;
      for (; retryCount >= 0; retryCount--) {
        result = await personalFM().catch(() => null);
        if (!result) {
          this._personalFMLoading = false;
          store.dispatch('showToast', 'personal fm timeout');
          return false;
        }
        if (result.data?.length > 0) {
          break;
        } else if (retryCount > 0) {
          await delay(1000);
        }
      }
      this._personalFMLoading = false;

      if (retryCount < 0) {
        let content = '获取私人FM数据时重试次数过多，请手动切换下一首';
        store.dispatch('showToast', content);
        console.log(content);
        return false;
      }
      // 这里只能拿到一条数据
      this._personalFMTrack = result.data[0];
    } else {
      if (this._personalFMNextTrack.id === this._personalFMTrack.id) {
        return false;
      }
      this._personalFMTrack = this._personalFMNextTrack;
    }
    if (this._isPersonalFM) {
      this._replaceCurrentTrack(this._personalFMTrack.id);
    }
    this._loadPersonalFMNextTrack();
    return true;
  }
  playPrevTrack() {
    const [trackID, index] = this._getPrevTrack();
    if (trackID === undefined) return false;
    this.current = index;
    this._replaceCurrentTrack(
      trackID,
      true,
      UNPLAYABLE_CONDITION.PLAY_PREV_TRACK
    );
    return true;
  }
  saveSelfToLocalStorage() {
    let player = {};
    for (let [key, value] of Object.entries(this)) {
      if (excludeSaveKeys.includes(key)) continue;
      player[key] = value;
    }

    localStorage.setItem('player', JSON.stringify(player));
  }

  pause() {
    this._howler?.fade(this.volume, 0, PLAY_PAUSE_FADE_DURATION);

    this._howler?.once('fade', () => {
      this._howler?.pause();
      this._setPlaying(false);
      setTitle(null);
      if (this._currentTrack?.source !== 'local') {
        this._pauseDiscordPresence(this._currentTrack);
        listenTogetherService.onPause();
      }
    });
  }
  play() {
    if (this._howler?.playing()) return;

    this._howler?.play();
    audioBus.attach(this._howler);

    this._howler?.once('play', () => {
      this._howler?.fade(0, this.volume, PLAY_PAUSE_FADE_DURATION);

      // 播放时确保开启player.
      // 避免因"忘记设置"导致在播放时播放器不显示的Bug
      this._enabled = true;
      this._setPlaying(true);
      if (this._currentTrack.source !== 'local') {
        listenTogetherService.onPlay();
        this._playDiscordPresence(this._currentTrack, this.seek());
      }
      if (this._currentTrack.name) {
        setTitle(this._currentTrack);
      }
      if (
        this._currentTrack.source !== 'local' &&
        store.state.lastfm.key !== undefined
      ) {
        trackUpdateNowPlaying({
          artist: this.currentTrack.ar[0].name,
          track: this.currentTrack.name,
          album: this.currentTrack.al.name,
          trackNumber: this.currentTrack.no,
          duration: ~~(this.currentTrack.dt / 1000),
        });
      }
    });
  }
  playOrPause() {
    if (this._howler?.playing()) {
      this.pause();
    } else {
      this.play();
    }
  }
  seek(time = null, sendMpris = true) {
    if (isCreateMpris && sendMpris && time) {
      ipcRenderer?.send('seeked', time);
    }
    if (time !== null) {
      this._howler?.seek(time);
      if (this._playing)
        this._playDiscordPresence(this._currentTrack, this.seek(null, false));
      // 一起听：把拖动进度上报给房间（跟随远端产生的 seek 会被抑制窗口挡住）
      listenTogetherService.onSeek();
    }
    return this._howler === null ? 0 : this._howler.seek();
  }
  mute() {
    if (this.volume === 0) {
      this.volume = this._volumeBeforeMuted;
    } else {
      this._volumeBeforeMuted = this.volume;
      this.volume = 0;
    }
  }
  setOutputDevice() {
    if (this._howler?._sounds.length <= 0 || !this._howler?._sounds[0]._node) {
      return;
    }
    this._howler?._sounds[0]._node.setSinkId(store.state.settings.outputDevice);
  }

  replacePlaylist(
    trackIDs,
    playlistSourceID,
    playlistSourceType,
    autoPlayTrackID = 'first'
  ) {
    this._isPersonalFM = false;
    this.list = trackIDs;
    this.current = 0;
    this._playlistSource = {
      type: playlistSourceType,
      id: playlistSourceID,
    };
    if (this.shuffle) this._shuffleTheList(autoPlayTrackID);
    if (autoPlayTrackID === 'first') {
      this._replaceCurrentTrack(this.list[0]);
    } else {
      this.current = this.list.indexOf(autoPlayTrackID);
      this._replaceCurrentTrack(autoPlayTrackID);
    }
  }
  playAlbumByID(id, trackID = 'first') {
    getAlbum(id)
      .then(data => {
        let trackIDs = data.songs.map(t => t.id);
        this.replacePlaylist(trackIDs, id, 'album', trackID);
      })
      .catch(handleRequestError('Player.playAlbum'));
  }
  playPlaylistByID(id, trackID = 'first', noCache = false) {
    console.debug(
      `[debug][Player.js] playPlaylistByID 👉 id:${id} trackID:${trackID} noCache:${noCache}`
    );
    getPlaylistDetail(id, noCache)
      .then(data => {
        let trackIDs = data.playlist.trackIds.map(t => t.id);
        this.replacePlaylist(trackIDs, id, 'playlist', trackID);
      })
      .catch(handleRequestError('Player.playPlaylist'));
  }
  playArtistByID(id, trackID = 'first') {
    getArtist(id)
      .then(data => {
        let trackIDs = data.hotSongs.map(t => t.id);
        this.replacePlaylist(trackIDs, id, 'artist', trackID);
      })
      .catch(handleRequestError('Player.playArtist'));
  }
  playTrackOnListByID(id, listName = 'default') {
    if (listName === 'default') {
      this._current = this._list.findIndex(t => t === id);
    }
    this._replaceCurrentTrack(id);
  }
  playIntelligenceListById(id, trackID = 'first', noCache = false) {
    getPlaylistDetail(id, noCache)
      .then(data => {
        const randomId = Math.floor(
          Math.random() * (data.playlist.trackIds.length + 1)
        );
        const songId = data.playlist.trackIds[randomId].id;
        intelligencePlaylist({ id: songId, pid: id })
          .then(result => {
            let trackIDs = result.data.map(t => t.id);
            this.replacePlaylist(trackIDs, id, 'playlist', trackID);
          })
          .catch(handleRequestError('Player.intelligenceList'));
      })
      .catch(handleRequestError('Player.playIntelligenceList'));
  }
  addTrackToPlayNext(trackID, playNow = false) {
    this._playNextList.push(trackID);
    if (playNow) {
      this.playNextTrack();
    }
  }
  playPersonalFM() {
    this._isPersonalFM = true;
    if (this.currentTrackID !== this._personalFMTrack.id) {
      this._replaceCurrentTrack(this._personalFMTrack.id, true);
    } else {
      this.playOrPause();
    }
  }
  async moveToFMTrash() {
    this._isPersonalFM = true;
    let id = this._personalFMTrack.id;
    if (await this.playNextFMTrack()) {
      fmTrash(id);
    }
  }

  sendSelfToIpcMain() {
    if (process.env.IS_ELECTRON !== true) return false;
    let liked = store.state.liked.songs.includes(this.currentTrack.id);
    ipcRenderer?.send('player', {
      playing: this.playing,
      likedCurrentTrack: liked,
    });
    setTrayLikeState(liked);
  }

  switchRepeatMode() {
    if (this._repeatMode === 'on') {
      this.repeatMode = 'one';
    } else if (this._repeatMode === 'one') {
      this.repeatMode = 'off';
    } else {
      this.repeatMode = 'on';
    }
    if (isCreateMpris) {
      ipcRenderer?.send('switchRepeatMode', this.repeatMode);
    }
  }
  switchShuffle() {
    this.shuffle = !this.shuffle;
    if (isCreateMpris) {
      ipcRenderer?.send('switchShuffle', this.shuffle);
    }
  }
  switchReversed() {
    this.reversed = !this.reversed;
  }

  clearPlayNextList() {
    this._playNextList = [];
  }
  removeTrackFromQueue(index) {
    this._playNextList.splice(index, 1);
  }
}
