// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 请求失败的统一出口。
 *
 * request 层现在会显式 reject，调用方必须自己决定如何降级。页面通常只需要
 * “停止 loading + 留一个可读日志”，用户提示则由 App.vue 监听事件后节流展示，
 * 避免一个页面并发失败时连弹多条 toast。
 */
import { isAbortError } from '@/net/requestScheduler';

export const REQUEST_ERROR_EVENT = 'aki:request-error';

export const reportRequestError = (scope, error) => {
  // 切歌/翻页主动取消不是故障，也不应该提示用户
  if (isAbortError(error)) return;
  console.warn(`[request] ${scope} failed`, error?.message || error);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(REQUEST_ERROR_EVENT, { detail: { scope } })
    );
  }
};

/** 生成可直接传给 Promise.catch 的处理函数 */
export const handleRequestError = scope => error => {
  reportRequestError(scope, error);
};
