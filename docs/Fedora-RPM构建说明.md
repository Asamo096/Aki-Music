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
- 安装：`sudo dnf install ./aki-music-linux-<version>-x86_64.rpm`

## 2. Fedora 依赖

`electron-builder.yml` 的 `rpm.depends` 使用 Fedora 包名：

```text
gtk3 libnotify nss libXScrnSaver libXtst xdg-utils
at-spi2-core libuuid libsecret
```

此外 rpmbuild 会按 ELF 自动生成 glibc/图形库等底层依赖。

## 3. 平台差异

- 桌面歌词壁纸层仅 Windows；Linux 包不携带 koffi 原生库，相关入口应保持不可用。
- Linux 文件关联暂未注册（M6-C 当前针对 Windows）；双击音频仍需先做 Linux MIME/desktop 关联。
- WSL/Ubuntu 构建出的 RPM 是通用 RPM，不依赖 Ubuntu 特有运行时；Electron 二进制自带 Chromium 依赖，但目标机仍需 GTK3 等系统库。
- 未签名 RPM：`rpm -qip` 显示 `Signature: (none)`，Fedora 会提示未签名包，安装时需 `dnf --nogpgcheck` 或先导入自己的 RPM GPG key。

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
- 播放、歌词、搜索正常；
- 本地文件打开、设置、缓存目录可写；
- 卸载：`sudo dnf remove aki-music`，用户数据目录保留。
