// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 歌曲缓存目录（M5）。
 *
 * 音频缓存从 IndexedDB 大 Blob 改为磁盘文件：
 *   - 文件写入/读取由主进程完成，渲染进程只通过白名单 IPC 传递字节；
 *   - Dexie 只保留元数据（id / bytes / bitRate / file=true），不再把整首歌
 *     存进 IndexedDB，缓存目录也可由用户/安装程序指定；
 *   - 旧版本缓存（trackSources.source 为 Blob）继续可读，新缓存一律写文件。
 *
 * 目录优先级：
 *   1. 用户在设置页选择的目录（electron-store: trackCacheDir）
 *   2. 安装程序写入 exe 同目录的 cache-dir.txt
 *   3. <userData>/song-cache
 */
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DIR_NAME = 'song-cache';
const CACHE_FILE_EXT = '.bin';

let cacheDir = null;
let storeRef = null;

const installerCacheDir = () => {
  // 安装版 exe 在安装根目录；NSIS 自定义页会把选择写入同目录 cache-dir.txt
  const exeDir = path.dirname(process.execPath);
  const file = path.join(exeDir, 'cache-dir.txt');
  try {
    const value = fs.readFileSync(file, 'utf8').trim();
    return value || null;
  } catch (error) {
    return null;
  }
};

const canWriteDir = dir => {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.aki-write-test-${process.pid}`);
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch (error) {
    return false;
  }
};

const resolveCacheDir = () => {
  if (cacheDir) return cacheDir;
  const fallback = path.join(app.getPath('userData'), DEFAULT_DIR_NAME);
  const stored = storeRef?.get('trackCacheDir');
  const installerDir = installerCacheDir();
  // perMachine 安装时 cache-dir.txt 可能指向安装者的 AppData；标准用户
  // 没有写权限。不可写就退回当前用户自己的 userData，避免缓存静默失败。
  const chosen = stored || installerDir;
  if (chosen && canWriteDir(chosen)) {
    cacheDir = path.resolve(chosen);
  } else {
    if (chosen) {
      console.debug(
        '[trackCache] configured dir is not writable, fallback to',
        fallback
      );
    }
    cacheDir = path.resolve(fallback);
  }
  return cacheDir;
};

const ensureCacheDir = async dir => {
  await fs.promises.mkdir(dir, { recursive: true });
};

const safeId = id => String(id).replace(/[^a-zA-Z0-9_-]/g, '_');

const fileFor = id =>
  path.join(resolveCacheDir(), `${safeId(id)}${CACHE_FILE_EXT}`);

const sameDir = (a, b) => path.resolve(a) === path.resolve(b);

/**
 * 切换缓存目录：把已有 *.bin 搬过去，避免用户切目录后旧缓存突然全部失效。
 * 跨盘符 rename 会失败，退回复制 + 删除。
 */
const moveCacheFiles = async (from, to) => {
  if (sameDir(from, to)) return;
  await ensureCacheDir(to);
  let entries = [];
  try {
    entries = await fs.promises.readdir(from, { withFileTypes: true });
  } catch (error) {
    return;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(CACHE_FILE_EXT)) continue;
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    try {
      await fs.promises.rename(source, target);
    } catch (error) {
      try {
        await fs.promises.copyFile(source, target);
        await fs.promises.unlink(source);
      } catch (copyError) {
        console.debug('[trackCache] move failed', entry.name, copyError);
      }
    }
  }
};

const setCacheDir = async nextDir => {
  const oldDir = resolveCacheDir();
  const normalized = path.resolve(nextDir);
  await ensureCacheDir(normalized);
  if (!sameDir(oldDir, normalized)) {
    await moveCacheFiles(oldDir, normalized);
    cacheDir = normalized;
    storeRef?.set('trackCacheDir', normalized);
  }
  return cacheDir;
};

const toBuffer = data => {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(data);
};

export function initTrackCache(store) {
  storeRef = store;
  resolveCacheDir();

  ipcMain.handle('cache:get-dir', () => resolveCacheDir());

  ipcMain.handle('cache:choose-dir', async event => {
    const parent = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: '选择歌曲缓存目录',
      defaultPath: resolveCacheDir(),
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths?.[0]) {
      return { ok: false, dir: resolveCacheDir() };
    }
    try {
      const dir = await setCacheDir(result.filePaths[0]);
      return { ok: true, dir };
    } catch (error) {
      return {
        ok: false,
        dir: resolveCacheDir(),
        error: error?.message || String(error),
      };
    }
  });

  ipcMain.handle('cache:open-dir', async () => {
    const result = await shell.openPath(resolveCacheDir());
    return { ok: !result, error: result || null };
  });

  ipcMain.handle('cache:write', async (event, payload) => {
    const id = payload?.id;
    if (id === undefined || id === null) throw new Error('cache id required');
    await ensureCacheDir(resolveCacheDir());
    const target = fileFor(id);
    const buffer = toBuffer(payload.data);
    await fs.promises.writeFile(target, buffer);
    return { bytes: buffer.length, dir: resolveCacheDir() };
  });

  ipcMain.handle('cache:read', async (event, id) => {
    const target = fileFor(id);
    try {
      return await fs.promises.readFile(target);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  });

  ipcMain.handle('cache:delete', async (event, id) => {
    try {
      await fs.promises.unlink(fileFor(id));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    return true;
  });

  ipcMain.handle('cache:clear', async () => {
    const dir = resolveCacheDir();
    let entries = [];
    try {
      entries = await fs.promises.readdir(dir);
    } catch (error) {
      return { removed: 0 };
    }
    let removed = 0;
    for (const name of entries) {
      if (!name.endsWith(CACHE_FILE_EXT)) continue;
      try {
        await fs.promises.unlink(path.join(dir, name));
        removed += 1;
      } catch (error) {
        // 单个文件被占用时跳过，下一次清缓存可继续
      }
    }
    return { removed };
  });
}

export const getTrackCacheDir = () => resolveCacheDir();
