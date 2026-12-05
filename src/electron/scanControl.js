// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 本地文件夹扫描的取消/暂停控制器。
 *
 * 扫描是主进程里的长任务：解析 music-metadata、递归目录、读网络盘都可能
 * 持续很久。这里只维护状态和等待队列，不依赖 Electron/DOM，便于单测。
 */

export class ScanCancelledError extends Error {
  constructor() {
    super('scan cancelled');
    this.name = 'ScanCancelledError';
    this.code = 'SCAN_CANCELLED';
  }
}

export const isScanCancelled = error =>
  error?.code === 'SCAN_CANCELLED' || error?.name === 'ScanCancelledError';

export class ScanSession {
  constructor(id = '') {
    this.id = id;
    this.cancelled = false;
    this.paused = false;
    this._waiters = [];
  }

  pause() {
    if (this.cancelled) return;
    this.paused = true;
  }

  resume() {
    if (this.cancelled) return;
    this.paused = false;
    this._flush();
  }

  cancel() {
    this.cancelled = true;
    this.paused = false;
    this._flush();
  }

  /**
   * 每个目录/文件处理前调用。取消时抛 ScanCancelledError；暂停时挂起，
   * 直到 resume/cancel 唤醒。
   */
  async checkpoint() {
    if (this.cancelled) throw new ScanCancelledError();
    while (this.paused && !this.cancelled) {
      await new Promise(resolve => this._waiters.push(resolve));
    }
    if (this.cancelled) throw new ScanCancelledError();
  }

  _flush() {
    const waiters = this._waiters;
    this._waiters = [];
    for (const resolve of waiters) resolve();
  }
}

/**
 * 扫描结果只有在完整、没有被截断、没有目录读取错误时，才允许替换旧曲库。
 * 单文件被删除/解析失败属于正常增量行为，不阻止替换。
 */
export const isTrustworthyScan = result =>
  Boolean(result) &&
  Array.isArray(result.tracks) &&
  !result.cancelled &&
  !result.truncated &&
  (result.invalidRoots?.length ?? 0) === 0 &&
  (result.readErrors?.length ?? 0) === 0;

export const createScanResult = () => ({
  tracks: [],
  cancelled: false,
  truncated: false,
  invalidRoots: [],
  readErrors: [],
  roots: [],
});
