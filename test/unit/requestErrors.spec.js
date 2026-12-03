// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_ERROR_EVENT, reportRequestError } from '@/utils/requestErrors';

const abortError = () => {
  const error = new Error('aborted');
  error.name = 'AbortError';
  return error;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('requestErrors', () => {
  it('主动取消不写日志、不弹提示', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });

    reportRequestError('test.cancel', abortError());

    expect(warn).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('真实失败写日志并派发一次提示事件', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });

    reportRequestError('test.fail', new Error('boom'));

    expect(warn).toHaveBeenCalledTimes(1);
    expect(dispatchEvent).toHaveBeenCalledTimes(1);
    expect(dispatchEvent.mock.calls[0][0].type).toBe(REQUEST_ERROR_EVENT);
  });
});
