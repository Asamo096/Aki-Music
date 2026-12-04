import Vue from 'vue';
import App from './App.vue';
import router from './router';
import store from './store';
import i18n from '@/locale';
import '@/assets/icons';
import '@/utils/filters';
// Service Worker 改由 vite-plugin-pwa 在 Web 构建时自动注入
// （Electron 构建不启用 PWA，见 vite.config.ts）
import { dailyTask } from '@/utils/common';
import '@/assets/css/global.scss';
import NProgress from 'nprogress';
import '@/assets/css/nprogress.css';
import { reportRequestError } from '@/utils/requestErrors';
import { isAbortError } from '@/net/requestScheduler';
import { REPO_URL } from '@/config/app';

// 最后一道兜底：未显式 catch 的 Axios 失败不再以 “Uncaught (in promise)”
// 形式刷屏；仍会写日志并触发一次节流后的用户提示。非请求异常不拦截，
// 避免把真正的代码 bug 藏起来。
window.addEventListener('unhandledrejection', event => {
  const error = event.reason;
  if (isAbortError(error)) {
    event.preventDefault();
    return;
  }
  if (error?.isAxiosError || error?.config) {
    event.preventDefault();
    reportRequestError('unhandled', error);
  }
});

window.resetApp = () => {
  localStorage.clear();
  indexedDB.deleteDatabase('akimusic');
  document.cookie.split(';').forEach(function (c) {
    document.cookie = c
      .replace(/^ +/, '')
      .replace(/=.*/, '=;expires=' + new Date().toUTCString() + ';path=/');
  });
  return '已重置应用，请刷新页面（按Ctrl/Command + R）';
};
console.log(
  '如出现问题，可尝试在本页输入 %cresetApp()%c 然后按回车重置应用。',
  'background: #eaeffd;color:#335eea;padding: 4px 6px;border-radius:3px;',
  'background:unset;color:unset;'
);

// 控制台彩蛋：只在首次加载时打印一次，HMR 重载不重复刷屏。
if (!window.__akiConsoleEgg) {
  window.__akiConsoleEgg = true;
  const banner = [
    '   _    _  __ _____',
    '  /_\\  | |/ /|_   _|',
    " / _ \\ | ' <   | |",
    '/_/ \\_\\|_|\\_\\  |_|',
  ].join('\n');
  console.log(
    `%c${banner}`,
    'color:#335eea;font-weight:700;font-family:monospace;line-height:1.05'
  );
  console.log(
    '%cAki Music%c · 秋天快乐\n%c在任意页面输入 %caki%c 试试看 · %s',
    'font-size:16px;font-weight:700;color:#335eea;',
    'color:inherit;',
    'color:#888;',
    'color:#e67e22;font-weight:700;',
    'color:#888;',
    REPO_URL
  );
}

// 上游在此处接入 Google Analytics（vue-gtag, id G-KMJJCFZDKF）。
// 本项目不向任何第三方统计服务上报使用数据，故直接移除。
Vue.config.productionTip = false;

NProgress.configure({ showSpinner: false, trickleSpeed: 100 });

// 副窗口（桌面歌词 / 远程控制）用查询参数区分：它们只挂一个轻量根组件，
// 不初始化路由与主界面，避免把整套应用再加载一遍。
const windowRole = new URLSearchParams(window.location.search).get('win');

if (windowRole === 'remote') {
  document.documentElement.classList.add('is-remote-control');
  const RemoteControl = () => import('@/views/remoteControl.vue');
  new Vue({
    i18n,
    store,
    render: h => h(RemoteControl),
  }).$mount('#app');
} else if (windowRole === 'desktop-lyrics') {
  document.documentElement.classList.add('is-desktop-lyrics');
  const DesktopLyrics = () => import('@/views/desktopLyrics.vue');
  new Vue({
    i18n,
    store,
    render: h => h(DesktopLyrics),
  }).$mount('#app');
} else {
  // 日常任务（签到/刷新 cookie/清理缓存）只在主窗口跑；副窗口跑一遍没有意义，
  // 还会重复发请求、重复写 localStorage。
  dailyTask();
  new Vue({
    i18n,
    store,
    router,
    render: h => h(App),
  }).$mount('#app');
}
