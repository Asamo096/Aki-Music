// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * 剪贴板工具（替代 Vue 2 专用的 vue-clipboard2）。
 *
 * 优先使用异步 Clipboard API；旧环境/无权限时退回临时 textarea +
 * execCommand。调用方只需要处理 Promise 的成功/失败。
 */
export const copyText = async text => {
  const value = String(text ?? '');

  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    await navigator.clipboard.writeText(value);
    return true;
  }

  if (typeof document === 'undefined' || !document.body) {
    throw new Error('clipboard unavailable');
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.style.cssText =
    'position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none';
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  try {
    const ok = document.execCommand('copy');
    if (!ok) throw new Error('copy command failed');
    return true;
  } finally {
    textarea.remove();
  }
};
