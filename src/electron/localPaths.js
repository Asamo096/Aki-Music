// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 文件关联启动参数的路径归一化。
 *
 * Windows 文件关联传真实路径；Linux 的 .desktop/xdg-open 可能传
 * `file:///home/...` URI。这里统一成真实路径，再交给 isAudioPath 过滤。
 * 不依赖 Electron，便于单测。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const isFileUri = value => /^file:\/\//i.test(value);

export const normalizeArgvPaths = (argv = [], cwd = process.cwd()) => {
  const paths = [];
  for (const arg of argv || []) {
    if (typeof arg !== 'string' || !arg || arg.startsWith('-')) continue;
    let resolved;
    if (isFileUri(arg)) {
      try {
        resolved = fileURLToPath(arg);
      } catch (error) {
        continue;
      }
    } else {
      resolved = path.resolve(cwd, arg);
    }
    if (resolved) paths.push(resolved);
  }
  // Windows 大小写不敏感；用规范化后的 key 去重，同时保留首个路径
  const seen = new Set();
  return paths.filter(candidate => {
    const key =
      process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};
