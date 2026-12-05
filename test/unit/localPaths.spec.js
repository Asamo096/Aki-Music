// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeArgvPaths } from '@/electron/localPaths';

describe('normalizeArgvPaths', () => {
  it('解析普通相对路径和绝对路径', () => {
    const cwd = path.resolve('/tmp/aki');
    const result = normalizeArgvPaths(['music/a.mp3', '/tmp/b.flac'], cwd);
    expect(result).toEqual([
      path.resolve(cwd, 'music/a.mp3'),
      path.resolve('/tmp/b.flac'),
    ]);
  });

  it('解析 file:// URI，包括空格和中文', () => {
    const file = path.resolve('/tmp/本地 音乐/test.mp3');
    const uri = pathToFileURL(file).href;
    expect(normalizeArgvPaths([uri], '/tmp')).toEqual([file]);
  });

  it('忽略参数、空值和重复路径', () => {
    const cwd = path.resolve('/tmp');
    expect(
      normalizeArgvPaths(['--flag', '', 'a.mp3', 'a.mp3', './a.mp3'], cwd)
    ).toEqual([path.resolve(cwd, 'a.mp3')]);
  });

  it('损坏的 file URI 被忽略而不是抛出', () => {
    expect(normalizeArgvPaths(['file://%E0%A4%A'], '/tmp')).toEqual([]);
  });
});
