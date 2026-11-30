// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 本地音乐库（M6-B 前置）：记录打开过的本地曲目。
 *
 * 只保存展示所需元数据和 localPath，不保存 aki-local token / 音频字节；
 * token 在应用重启后失效，重新进入本地音乐页时由主进程重新解析。
 */
const STORAGE_KEY = 'aki-local-library';
const MAX_TRACKS = 200;

const cleanTrack = track => ({
  id: track.id,
  source: 'local',
  localPath: track.localPath,
  localFormat: track.localFormat,
  name: track.name,
  ar: track.ar,
  al: {
    id: 0,
    name: track.al?.name || '未知专辑',
    // token 不跨进程复用；列表刷新时重新生成
    picUrl: '',
  },
  dt: track.dt || 0,
  mtimeMs: track.mtimeMs || 0,
  size: track.size || 0,
});

export function readLocalLibrary() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(raw)
      ? raw.filter(track => track?.source === 'local' && track.localPath)
      : [];
  } catch (error) {
    return [];
  }
}

/** 合并并保存；新打开的曲目排在最前，按 localPath 去重。 */
export function rememberLocalTracks(tracks) {
  if (!Array.isArray(tracks) || !tracks.length) return [];
  const incoming = tracks.filter(track => track?.localPath);
  const byPath = new Map();
  for (const track of incoming) byPath.set(track.localPath, cleanTrack(track));
  for (const track of readLocalLibrary()) {
    if (!byPath.has(track.localPath)) byPath.set(track.localPath, track);
  }
  const result = [...byPath.values()].slice(0, MAX_TRACKS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(result));
  } catch (error) {
    // localStorage 满时不影响当前播放
  }
  return result;
}

export function removeLocalTrack(localPath) {
  const next = readLocalLibrary().filter(
    track => track.localPath !== localPath
  );
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (error) {
    // ignore
  }
  return next;
}
