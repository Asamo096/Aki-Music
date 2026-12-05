// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 本地曲库的少量持久化配置。
 *
 * 这些不是曲目数据，不值得为它们升级 Dexie schema；统一放在
 * <userData>/local-library.conf（JSON 内容，.conf 扩展名），由主进程
 * 读写。渲染进程只通过 IPC 拿合并后的配置，拿不到文件路径。
 */
import { app, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const CONFIG_FILE = 'local-library.conf';
const CONFIG_VERSION = 1;
const MAX_LABEL_LENGTH = 80;

let cached = null;

const configPath = () => path.join(app.getPath('userData'), CONFIG_FILE);

const emptyConfig = () => ({
  version: CONFIG_VERSION,
  folderLabels: {},
});

const normalizeLabel = value =>
  typeof value === 'string' ? value.trim().slice(0, MAX_LABEL_LENGTH) : '';

const normalizeConfig = raw => {
  const config = emptyConfig();
  if (!raw || typeof raw !== 'object') return config;
  if (raw.folderLabels && typeof raw.folderLabels === 'object') {
    for (const [folder, label] of Object.entries(raw.folderLabels)) {
      if (typeof folder !== 'string' || !folder) continue;
      const normalized = normalizeLabel(label);
      if (normalized) config.folderLabels[folder] = normalized;
    }
  }
  return config;
};

const readConfig = async () => {
  if (cached) return cached;
  const file = configPath();
  try {
    const text = await fs.promises.readFile(file, 'utf8');
    cached = normalizeConfig(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      // 文件损坏时备份一份，避免用户配置被静默覆盖后无法找回
      try {
        await fs.promises.copyFile(file, `${file}.bak`);
      } catch (backupError) {
        // 备份失败不影响回退默认值
      }
      console.debug('[localConfig] read failed, using defaults', error);
    }
    cached = emptyConfig();
  }
  return cached;
};

const writeConfig = async config => {
  const file = configPath();
  const normalized = normalizeConfig(config);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(normalized, null, 2), 'utf8');
  await fs.promises.rename(tmp, file);
  cached = normalized;
  return normalized;
};

export const getLibraryConfig = async () => {
  const config = await readConfig();
  return {
    version: config.version,
    folderLabels: { ...config.folderLabels },
  };
};

export const setFolderLabel = async (folder, label) => {
  if (typeof folder !== 'string' || !folder) {
    throw new Error('folder required');
  }
  const config = await readConfig();
  const normalized = normalizeLabel(label);
  const next = {
    ...config,
    folderLabels: { ...config.folderLabels },
  };
  if (normalized) next.folderLabels[folder] = normalized;
  else delete next.folderLabels[folder];
  const saved = await writeConfig(next);
  return { folderLabels: { ...saved.folderLabels } };
};

export function initLocalConfig() {
  ipcMain.handle('local:get-library-config', () => getLibraryConfig());
  ipcMain.handle('local:set-folder-label', (event, folder, label) =>
    setFolderLabel(folder, label)
  );
}
