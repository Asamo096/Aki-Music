// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  ScanSession,
  createScanResult,
  isScanCancelled,
  isTrustworthyScan,
} from '@/electron/scanControl';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe('ScanSession', () => {
  it('取消后 checkpoint 立即抛出可识别错误', async () => {
    const session = new ScanSession('scan-1');
    session.cancel();
    expect(session.cancelled).toBe(true);
    await expect(session.checkpoint()).rejects.toSatisfy(isScanCancelled);
  });

  it('暂停会挂起，继续后恢复', async () => {
    const session = new ScanSession('scan-2');
    session.pause();
    let resumed = false;
    const pending = session.checkpoint().then(() => {
      resumed = true;
    });
    await tick();
    expect(resumed).toBe(false);
    session.resume();
    await pending;
    expect(resumed).toBe(true);
  });

  it('暂停中取消会唤醒等待者并抛出取消', async () => {
    const session = new ScanSession('scan-3');
    session.pause();
    const pending = session.checkpoint();
    session.cancel();
    await expect(pending).rejects.toSatisfy(isScanCancelled);
  });
});

describe('isTrustworthyScan', () => {
  it('完整结果可信', () => {
    const result = createScanResult();
    result.tracks.push({ id: 'local:1' });
    expect(isTrustworthyScan(result)).toBe(true);
  });

  it('取消、截断、无效根目录、目录读取失败均不可替换', () => {
    expect(isTrustworthyScan([])).toBe(false);
    expect(isTrustworthyScan({ ...createScanResult(), cancelled: true })).toBe(
      false
    );
    expect(isTrustworthyScan({ ...createScanResult(), truncated: true })).toBe(
      false
    );
    expect(
      isTrustworthyScan({
        ...createScanResult(),
        invalidRoots: ['/missing'],
      })
    ).toBe(false);
    expect(
      isTrustworthyScan({
        ...createScanResult(),
        readErrors: ['/unreadable'],
      })
    ).toBe(false);
  });
});
