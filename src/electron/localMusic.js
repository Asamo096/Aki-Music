// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 本地音乐服务（M6-A）。
 *
 * 职责：
 *   - 打开文件对话框 / 解析拖拽或启动参数传入的路径；
 *   - 用 music-metadata 读取标题/艺术家/专辑/时长/内嵌封面；
 *   - 把本地音频通过 aki-local:// 自定义协议交给渲染进程，支持 Range；
 *   - 读取同名 .lrc，供歌词页复用现有 LRC 解析器。
 *
 * 安全边界：渲染进程拿不到任意文件读取能力，只能访问这里登记过 token 的文件。
 */
import { app, BrowserWindow, dialog, ipcMain, protocol } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { parseFile } from 'music-metadata';
import { ScanSession, createScanResult, isScanCancelled } from './scanControl';
import { initLocalConfig } from './localConfig';

const SCHEME = 'aki-local';
const AUDIO_EXTENSIONS = [
  'mp3',
  'flac',
  'm4a',
  'mp4',
  'wav',
  'ogg',
  'opus',
  'aac',
  'webm',
];
const AUDIO_MIME = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  webm: 'audio/webm',
};

/** token → { path, mime, ext } / { path | buffer, mime } */
const audioTokens = new Map();
const coverTokens = new Map();
const audioTokenByPath = new Map();
const coverTokenByPath = new Map();
const knownPaths = new Set();
/** scanId → ScanSession，供渲染端暂停/继续/取消 */
const scanSessions = new Map();

let defaultCoverToken = null;

const registerSchemes = () => {
  try {
    protocol.registerSchemesAsPrivileged([
      {
        scheme: SCHEME,
        privileges: {
          standard: true,
          secure: true,
          supportFetchAPI: true,
          stream: true,
          corsEnabled: true,
        },
      },
    ]);
  } catch (error) {
    // 开发热重载时可能重复注册，忽略即可
    console.debug('[localMusic] register scheme skipped', error);
  }
};

registerSchemes();

const audioMime = ext => AUDIO_MIME[ext] || 'application/octet-stream';

const ensureDefaultCover = () => {
  if (defaultCoverToken) return defaultCoverToken;
  const candidate = path.join(
    app.getAppPath(),
    'dist',
    'img',
    'icons',
    '512x512.png'
  );
  if (!fs.existsSync(candidate)) return null;
  const token = crypto.randomUUID();
  coverTokens.set(token, { path: candidate, mime: 'image/png' });
  defaultCoverToken = token;
  return token;
};

const coverDir = () => path.join(app.getPath('userData'), 'local-covers');

const coverFileFor = (id, ext = '.jpg') =>
  path.join(coverDir(), `${String(id).replace(/^local:/, '')}${ext}`);

const findSidecarCover = async audioPath => {
  const dir = path.dirname(audioPath);
  const candidates = [
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'folder.jpg',
    'folder.jpeg',
    'folder.png',
    'front.jpg',
    'front.jpeg',
    'album.jpg',
    'album.jpeg',
  ];
  for (const name of candidates) {
    const candidate = path.join(dir, name);
    try {
      const stat = await fs.promises.stat(candidate);
      if (stat.isFile()) return candidate;
    } catch (error) {
      // 继续找下一个
    }
  }
  return null;
};

const existingCoverPath = id => {
  for (const ext of ['.jpg', '.png', '.webp']) {
    const candidate = coverFileFor(id, ext);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
};

const saveCover = async (id, picture) => {
  if (!picture?.data?.length) return existingCoverPath(id);
  const mime = picture.format || 'image/jpeg';
  const ext = /png/i.test(mime)
    ? '.png'
    : /webp/i.test(mime)
    ? '.webp'
    : '.jpg';
  await fs.promises.mkdir(coverDir(), { recursive: true });
  const target = coverFileFor(id, ext);
  await fs.promises.writeFile(target, Buffer.from(picture.data));
  return target;
};

const isLocalCoverPath = candidate => {
  if (typeof candidate !== 'string' || !candidate) return false;
  if (!/\.(jpe?g|png|webp)$/i.test(candidate)) return false;
  const root = path.resolve(coverDir());
  const resolved = path.resolve(candidate);
  return (
    resolved.startsWith(root + path.sep) &&
    fs.existsSync(resolved) &&
    fs.statSync(resolved).isFile()
  );
};

const coverUrlForPath = coverPath => {
  if (!isLocalCoverPath(coverPath)) {
    const token = ensureDefaultCover();
    return token ? `${SCHEME}://cover/${token}` : '';
  }
  const cached = coverTokenByPath.get(coverPath);
  if (cached) return `${SCHEME}://cover/${cached}`;
  const ext = path.extname(coverPath).slice(1).toLowerCase();
  const token = crypto.randomUUID();
  coverTokens.set(token, {
    path: coverPath,
    mime:
      ext === 'png'
        ? 'image/png'
        : ext === 'webp'
        ? 'image/webp'
        : 'image/jpeg',
  });
  coverTokenByPath.set(coverPath, token);
  return `${SCHEME}://cover/${token}`;
};

const audioUrlFor = (audioPath, ext) => {
  const cached = audioTokenByPath.get(audioPath);
  if (cached) return `${SCHEME}://audio/${cached}`;
  const token = crypto.randomUUID();
  audioTokens.set(token, {
    path: audioPath,
    mime: audioMime(ext),
    ext,
  });
  audioTokenByPath.set(audioPath, token);
  return `${SCHEME}://audio/${token}`;
};

const hashPath = filePath =>
  `local:${crypto.createHash('sha1').update(filePath).digest('hex')}`;

const baseName = filePath => {
  const name = path.basename(filePath);
  const ext = path.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
};

/**
 * 解析一首本地文件。
 *
 * 元数据读取失败不阻断播放：用文件名兜底，时长由播放器从音频流读取。
 */
const parseLocalFile = async inputPath => {
  const ext = path.extname(inputPath).slice(1).toLowerCase();
  if (!AUDIO_EXTENSIONS.includes(ext)) {
    throw new Error('不支持的音频格式');
  }
  const realPath = await fs.promises.realpath(inputPath);
  const stat = await fs.promises.stat(realPath);
  if (!stat.isFile()) throw new Error('不是文件');
  knownPaths.add(realPath);

  let meta = null;
  try {
    meta = await parseFile(realPath, { duration: true });
  } catch (error) {
    console.debug('[localMusic] metadata failed', realPath, error?.message);
  }

  const common = meta?.common || {};
  const format = meta?.format || {};
  const duration = Number(format.duration) || 0;
  const title = (common.title || baseName(realPath)).trim();
  const artist = (common.artist || '未知艺术家').trim();
  const album = (common.album || '未知专辑').trim();
  const picture = common.picture?.[0];
  const trackId = hashPath(realPath);
  let coverPath = await saveCover(trackId, picture);
  if (!coverPath) {
    const sidecar = await findSidecarCover(realPath);
    if (sidecar) {
      const ext = path.extname(sidecar).toLowerCase();
      const target = coverFileFor(trackId, ext);
      await fs.promises.mkdir(coverDir(), { recursive: true });
      await fs.promises.copyFile(sidecar, target);
      coverPath = target;
    }
  }
  const coverUrl = coverUrlForPath(coverPath);
  const localUrl = audioUrlFor(realPath, ext);

  return {
    id: trackId,
    source: 'local',
    localPath: realPath,
    localUrl,
    localFormat: ext,
    name: title,
    ar: [{ id: 0, name: artist }],
    al: { id: 0, name: album, picUrl: coverUrl },
    coverPath,
    dt: Math.round(duration * 1000),
    fee: 0,
    noCopyrightRcmd: null,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
  };
};

export const isAudioPath = candidate => {
  if (typeof candidate !== 'string' || !candidate) return false;
  const ext = path.extname(candidate).slice(1).toLowerCase();
  if (!AUDIO_EXTENSIONS.includes(ext)) return false;
  try {
    return fs.existsSync(candidate);
  } catch (error) {
    return false;
  }
};

const parsePaths = async paths => {
  const unique = [
    ...new Set((paths || []).filter(item => typeof item === 'string')),
  ];
  const tracks = [];
  for (const filePath of unique.slice(0, 200)) {
    try {
      tracks.push(await parseLocalFile(filePath));
    } catch (error) {
      console.debug('[localMusic] skip file', filePath, error?.message);
    }
  }
  return tracks;
};

const SCAN_LIMIT = 5000;
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '$RECYCLE.BIN',
  'System Volume Information',
]);

const collectAudioFiles = async (root, files, session, readErrors) => {
  let entries = [];
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch (error) {
    // 子目录读失败会得到不完整结果；记录后由调用方放弃整次替换，避免误删曲目
    readErrors.push(root);
    return;
  }
  for (const entry of entries) {
    if (files.length >= SCAN_LIMIT) return;
    await session.checkpoint();
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      await collectAudioFiles(fullPath, files, session, readErrors);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).slice(1).toLowerCase();
    if (AUDIO_EXTENSIONS.includes(ext)) files.push(fullPath);
  }
};

const scanFolders = async (
  folders,
  onProgress = () => {},
  knownByPath = {},
  session = new ScanSession()
) => {
  const result = createScanResult();
  const roots = [];
  try {
    for (const folder of [...new Set(folders || [])]) {
      if (typeof folder !== 'string') continue;
      await session.checkpoint();
      try {
        const real = await fs.promises.realpath(folder);
        const stat = await fs.promises.stat(real);
        if (stat.isDirectory()) roots.push({ requested: folder, real });
      } catch (error) {
        console.debug('[localMusic] invalid folder', folder, error?.message);
        result.invalidRoots.push(folder);
      }
    }
    result.roots = roots.map(root => ({ ...root }));

    const seen = new Set();
    for (let rootIndex = 0; rootIndex < roots.length; rootIndex += 1) {
      const root = roots[rootIndex];
      const files = [];
      onProgress({
        folder: root.requested,
        phase: 'collecting',
        scanned: 0,
        total: 0,
        folderIndex: rootIndex,
        folderTotal: roots.length,
      });
      await collectAudioFiles(root.real, files, session, result.readErrors);
      if (files.length >= SCAN_LIMIT) {
        result.truncated = true;
        break;
      }
      files.sort((a, b) => a.localeCompare(b));
      for (let index = 0; index < files.length; index += 1) {
        await session.checkpoint();
        const filePath = files[index];
        try {
          const stat = await fs.promises.stat(filePath);
          const known = knownByPath[filePath];
          let track = null;
          if (
            known &&
            Math.abs(Number(known.mtimeMs) - stat.mtimeMs) < 1 &&
            Number(known.size) === stat.size
          ) {
            // 增量扫描：文件未变就复用曲库元数据，只重新注册 URL/token
            const ext = path.extname(filePath).slice(1).toLowerCase();
            knownPaths.add(filePath);
            track = {
              ...known,
              localUrl: audioUrlFor(filePath, ext),
              al: {
                ...known.al,
                picUrl: coverUrlForPath(known.coverPath),
              },
              // 持久化用户选择的原始路径，而不是 realpath，保证
              // localFolders 记录与 track.folder 能精确对应
              folder: root.requested,
              relativeDir:
                path.relative(root.real, path.dirname(filePath)) || '',
            };
          } else {
            track = await parseLocalFile(filePath);
            track.folder = root.requested;
            track.relativeDir =
              path.relative(root.real, path.dirname(filePath)) || '';
          }
          if (!seen.has(track.localPath)) {
            seen.add(track.localPath);
            result.tracks.push(track);
          }
        } catch (error) {
          console.debug('[localMusic] scan skip', filePath, error?.message);
        }
        if (index % 10 === 0 || index === files.length - 1) {
          onProgress({
            folder: root.requested,
            phase: 'parsing',
            scanned: index + 1,
            total: files.length,
            folderIndex: rootIndex,
            folderTotal: roots.length,
          });
          await new Promise(resolve => setImmediate(resolve));
        }
      }
    }
  } catch (error) {
    if (!isScanCancelled(error)) throw error;
    result.cancelled = true;
  }
  return result;
};

const tokenizePaths = entries => {
  return (entries || []).map(entry => {
    const localPath = entry?.localPath;
    if (!isAudioPath(localPath)) {
      return { localPath, missing: true };
    }
    knownPaths.add(localPath);
    const ext = path.extname(localPath).slice(1).toLowerCase();
    return {
      localPath,
      localUrl: audioUrlFor(localPath, ext),
      coverUrl: coverUrlForPath(entry.coverPath),
      coverPath: entry.coverPath || null,
    };
  });
};

/**
 * 只检查文件是否还存在，不注册 token/封面。用于“清理失效条目”。
 * 返回真实缺失的路径列表；网络盘离线也算缺失，但只会在用户显式
 * 点击清理时使用。
 */
const checkLocalPaths = async paths => {
  const missing = [];
  for (const candidate of [...new Set(paths || [])]) {
    if (typeof candidate !== 'string' || !candidate) continue;
    const ext = path.extname(candidate).slice(1).toLowerCase();
    let valid = AUDIO_EXTENSIONS.includes(ext);
    if (valid) {
      try {
        const stat = await fs.promises.stat(candidate);
        valid = stat.isFile();
      } catch (error) {
        valid = false;
      }
    }
    if (!valid) missing.push(candidate);
  }
  return missing;
};

/**
 * 只删除应用自己写进 userData/local-covers 的封面，绝不碰用户目录里的
 * 侧车图片。
 */
const deleteLocalCovers = async coverPaths => {
  let removed = 0;
  for (const candidate of [...new Set(coverPaths || [])]) {
    if (!isLocalCoverPath(candidate)) continue;
    try {
      await fs.promises.unlink(candidate);
      removed += 1;
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        console.debug('[localMusic] delete cover failed', candidate, error);
      }
    }
  }
  return { removed };
};

const readLocalLyrics = async localPath => {
  if (!knownPaths.has(localPath)) return null;
  const dir = path.dirname(localPath);
  const base = baseName(localPath);
  const candidates = [
    path.join(dir, `${base}.lrc`),
    path.join(dir, `${base}.LRC`),
  ];
  for (const candidate of candidates) {
    try {
      const text = await fs.promises.readFile(candidate, 'utf8');
      return text.replace(/^\uFEFF/, '');
    } catch (error) {
      // 继续尝试下一个大小写
    }
  }
  // 没有侧车 .lrc 时尝试内嵌歌词
  try {
    const meta = await parseFile(localPath, {
      duration: false,
      skipCovers: true,
    });
    const embedded = meta?.common?.lyrics;
    const entries = Array.isArray(embedded)
      ? embedded
          .map(item => (typeof item === 'string' ? item : item?.text))
          .filter(Boolean)
      : typeof embedded === 'string'
      ? [embedded]
      : [];
    return entries.length ? entries.join('\n') : null;
  } catch (error) {
    return null;
  }
};

const parseRange = (rangeHeader, size) => {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader || '');
  if (!match) return null;
  let start = match[1] === '' ? null : Number(match[1]);
  let end = match[2] === '' ? null : Number(match[2]);
  if (start === null) {
    if (end === null) return null;
    start = Math.max(0, size - end);
    end = size - 1;
  } else {
    if (end === null || end >= size) end = size - 1;
  }
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start > end ||
    start >= size
  ) {
    return { invalid: true };
  }
  return { start, end };
};

const streamFile = (filePath, request, mime) => {
  return fs.promises.stat(filePath).then(stat => {
    const size = stat.size;
    const rangeHeader = request.headers.get('range');
    const range = rangeHeader ? parseRange(rangeHeader, size) : null;
    if (range?.invalid) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${size}` },
      });
    }
    const start = range?.start ?? 0;
    const end = range?.end ?? Math.max(0, size - 1);
    const headers = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(Math.max(0, end - start + 1)),
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers':
        'Content-Range, Content-Length, Accept-Ranges',
      'Cache-Control': 'no-store',
    };
    if (range) {
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    if (request.method === 'HEAD') {
      return new Response(null, { status: range ? 206 : 200, headers });
    }
    const nodeStream = fs.createReadStream(filePath, { start, end });
    return new Response(Readable.toWeb(nodeStream), {
      status: range ? 206 : 200,
      headers,
    });
  });
};

const serveCover = token => {
  const cover = coverTokens.get(token);
  if (!cover) return new Response(null, { status: 404 });
  if (cover.buffer) {
    return new Response(cover.buffer, {
      status: 200,
      headers: {
        'Content-Type': cover.mime,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      },
    });
  }
  return fs.promises
    .readFile(cover.path)
    .then(
      buffer =>
        new Response(buffer, {
          status: 200,
          headers: {
            'Content-Type': cover.mime || 'image/jpeg',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          },
        })
    )
    .catch(() => new Response(null, { status: 404 }));
};

const handleProtocol = request => {
  try {
    const url = new URL(request.url);
    if (url.hostname === 'audio') {
      const token = url.pathname.replace(/^\//, '');
      const audio = audioTokens.get(token);
      if (!audio) return new Response(null, { status: 404 });
      return streamFile(audio.path, request, audio.mime);
    }
    if (url.hostname === 'cover') {
      return serveCover(url.pathname.replace(/^\//, ''));
    }
    return new Response(null, { status: 404 });
  } catch (error) {
    console.debug('[localMusic] protocol error', error);
    return new Response(null, { status: 500 });
  }
};

export function initLocalMusic() {
  initLocalConfig();
  ipcMain.handle('local:open-files', async event => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: '打开本地音频',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '音频文件', extensions: AUDIO_EXTENSIONS },
        { name: '所有文件', extensions: ['*'] },
      ],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return [];
    return parsePaths(result.filePaths);
  });

  ipcMain.handle('local:parse-paths', (event, paths) => parsePaths(paths));
  ipcMain.handle('local:tokenize-paths', (event, entries) =>
    tokenizePaths(entries)
  );
  ipcMain.handle('local:choose-folders', async event => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: '选择本地音乐文件夹',
      properties: ['openDirectory', 'multiSelections'],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  });
  ipcMain.handle(
    'local:scan-folders',
    async (event, folders, knownByPath, scanId) => {
      const id =
        typeof scanId === 'string' && scanId ? scanId : crypto.randomUUID();
      const session = new ScanSession(id);
      scanSessions.set(id, session);
      const onDestroyed = () => session.cancel();
      event.sender.once('destroyed', onDestroyed);
      try {
        return await scanFolders(
          folders,
          progress => {
            if (!event.sender.isDestroyed()) {
              event.sender.send('local:scan-progress', {
                ...progress,
                scanId: id,
              });
            }
          },
          knownByPath || {},
          session
        );
      } finally {
        scanSessions.delete(id);
        if (!event.sender.isDestroyed()) {
          event.sender.removeListener('destroyed', onDestroyed);
        }
      }
    }
  );
  ipcMain.handle('local:scan-control', (event, payload = {}) => {
    const session = scanSessions.get(payload?.scanId);
    if (!session) return { ok: false, state: null };
    if (payload.action === 'cancel') session.cancel();
    else if (payload.action === 'pause') session.pause();
    else if (payload.action === 'resume') session.resume();
    else return { ok: false, state: null };
    return {
      ok: true,
      state: { paused: session.paused, cancelled: session.cancelled },
    };
  });
  ipcMain.handle('local:check-paths', (event, paths) => checkLocalPaths(paths));
  ipcMain.handle('local:delete-covers', (event, coverPaths) =>
    deleteLocalCovers(coverPaths)
  );
  ipcMain.handle('local:get-lyrics', (event, localPath) =>
    readLocalLyrics(localPath)
  );

  app.whenReady().then(() => {
    try {
      protocol.handle(SCHEME, handleProtocol);
    } catch (error) {
      console.debug('[localMusic] protocol.handle failed', error);
    }
  });
}
