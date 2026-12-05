# Fedora RPM 构建说明

> 目标：Fedora 45 x86_64，产物 `aki-music-linux-<version>-x86_64.rpm`

## 1. 构建环境

RPM 不能在 Windows 原生构建：electron-builder 需要 `fpm` / `rpmbuild`。

推荐在 Linux（或 WSL Ubuntu）中构建：

```bash
sudo apt-get install -y ruby ruby-dev rpm build-essential
sudo gem install fpm --no-document
```

项目目录执行：

```bash
pnpm install --frozen-lockfile
pnpm build:electron
npx electron-builder --config electron-builder.yml --linux rpm --x64 --publish never
```

产物：

- `dist_electron/aki-music-linux-<version>-x86_64.rpm`
- `dist_electron/latest-linux.yml`：RPM 更新检查元数据（必须和 RPM 一起上传）
- 安装：`sudo dnf install ./aki-music-linux-<version>-x86_64.rpm`

> 本项目 Linux 正式支持产物为 **x86_64 RPM**。AppImage/deb/snap/arm 仍保留构建配置，但不在当前发布验收范围内。

## 2. Fedora 依赖

`electron-builder.yml` 的 `rpm.depends` 使用 Fedora 包名：

```text
gtk3 libnotify nss libXScrnSaver libXtst xdg-utils
at-spi2-core libuuid libsecret
```

此外 rpmbuild 会按 ELF 自动生成 glibc/图形库等底层依赖。

## 3. 平台差异

- 桌面歌词壁纸层仅 Windows；Linux 包不携带 koffi 原生库，相关入口应保持不可用。
- Linux 文件关联：`.desktop` 写入音频 MIME，`Exec` 使用 `%F`；代码同时兼容文件管理器/xdg-open 传来的 `file://` URI。
- WSL/Ubuntu 构建出的 RPM 是通用 RPM，不依赖 Ubuntu 特有运行时；Electron 二进制自带 Chromium 依赖，但目标机仍需 GTK3 等系统库。
- 未签名 RPM：`rpm -qip` 显示 `Signature: (none)`，Fedora 会提示未签名包，安装时需 `dnf --nogpgcheck` 或先导入自己的 RPM GPG key。
- RPM 更新检查只读取 `latest-linux.yml`；只有 `latest.yml` 时 Linux 会 404 并静默跳过更新提示。

## 4. 验收

```bash
rpm -qip aki-music-linux-*.rpm
rpm -qp --requires aki-music-linux-*.rpm
dnf install ./aki-music-*.rpm
aki-music
```

检查：

- 开始菜单「Aki Music」可启动；
- 任务栏图标不重复（StartupWMClass）；
- 文件管理器双击 mp3/flac：未运行时可启动并播放，已运行时转发到当前窗口；
- `/usr/share/applications/aki-music.desktop` 包含 `MimeType=audio/...` 与 `Exec=... %F`；
- 播放、歌词、搜索正常；
- 本地文件打开、设置、缓存目录可写；
- `latest-linux.yml` 与 RPM 同版本并已上传 Release；
- 卸载：`sudo dnf remove aki-music`，用户数据目录保留。
