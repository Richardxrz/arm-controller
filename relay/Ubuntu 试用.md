# Relay 的 Ubuntu 试用版

## 0.29.0 试用包

| 系统 | GitHub 下载 | 到期时间（北京时间） | 安装包大小 |
| --- | --- | --- | --- |
| Ubuntu 22.04 | [下载 ZIP](https://github.com/Richardxrz/arm-controller/actions/runs/53046017578/artifacts/18362699862) | 2027-01-08 06:10:48 | 107.5 MiB |
| Ubuntu 24.04 | [下载 ZIP](https://github.com/Richardxrz/arm-controller/actions/runs/53046017578/artifacts/18364110027) | 2027-01-08 06:11:57 | 107.5 MiB |

登录 GitHub 后选择与操作系统相符的 ZIP。下载有效期为 7 天，过期后可使用[网页工作台](https://richardxrz.github.io/arm-controller/relay/)或查看[后续构建](https://github.com/Richardxrz/arm-controller/actions/workflows/relay-ubuntu.yml)。安装包未签名。

- [Ubuntu 22.04 验证记录](https://github.com/Richardxrz/arm-controller/actions/runs/53046017578/job/164256737450) · `Relay-0.29.0-Ubuntu-22.04-amd64.deb` 的 SHA-256 为 `e76ecbd94a2aaf70003c72f3d966d4c34b5abde29fea1c71512059b86d29ef82`。
- [Ubuntu 24.04 验证记录](https://github.com/Richardxrz/arm-controller/actions/runs/53046017578/job/164256737195) · `Relay-0.29.0-Ubuntu-24.04-amd64.deb` 的 SHA-256 为 `81d0a698c7220d211db16eedf238f4eb5506ae8a17ed3963aa9c4ee98371b7f4`。

两套系统都在 [b6d5b48](https://github.com/Richardxrz/arm-controller/commit/b6d5b4848d734c42da840a0e674c45e03c0bdd15) 上完成 13 项原生测试，安装后在虚拟 X11、Wayland 桌面分别启动。使用软件绘制和合成输入，未验证真实显卡与外设。

## 选择版本

两份软件包分别面向 Ubuntu 22.04 和 24.04 的 amd64 桌面，适用于常见的 64 位 Intel 与 AMD 电脑。先在「设置 → 关于」中查看 Ubuntu 版本。也可以在终端运行 `lsb_release -rs` 和 `dpkg --print-architecture`。ARM64 和其他发行版请先用[网页工作台](https://richardxrz.github.io/arm-controller/relay/)。

| 系统 | 要选的文件名 |
| --- | --- |
| Ubuntu 22.04 | `Relay-版本号-Ubuntu-22.04-amd64.deb` |
| Ubuntu 24.04 | `Relay-版本号-Ubuntu-24.04-amd64.deb` |

在 [Relay Ubuntu 构建记录](https://github.com/Richardxrz/arm-controller/actions/workflows/relay-ubuntu.yml) 选择对应的主分支运行。登录 GitHub 后向下滚动至 Artifacts，下载名称含系统版本的 ZIP。仅在维护者选择提供试用包、该系统的编译与验证通过后才会列出，保留 7 天。[GitHub 的下载说明](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)介绍了权限与入口。

## 安装与启动

1. 解压整个 ZIP。在解压目录打开终端，执行 `sha256sum -c SHA256SUMS.txt`。请确认三个文件均通过，`receipt.json` 中的 ubuntu、arch 和 revision 对应预期系统、架构和提交。校验表与包在同一下载中，只能帮助发现损坏。试用包未签名，请认准上面的仓库。
2. 打开对应的 .deb，或按「先读我.txt」中的完整命令运行 `sudo apt install ./文件名.deb`。APT 会列出待安装的软件，首次安装可能需要联网补齐系统库和中文字体。
3. 在应用列表搜索 Relay，或以普通用户执行 `relay-workbench`。点底栏版本号，核对版本、Linux、x64 和 Qt。工作台内的示例可以离线打开。
4. 按 Ctrl + S 查看「项目与存档」，用「打开文件」预览同伴的 .relay 工程。发送工程前核对片段、时间和文字，再另存一份副本。

## 存档和卸载

- 程序和私有 Qt 库安装在 `/opt/relay-workbench`。应用菜单图标来自随包资源，启动命令在 `/usr/bin/relay-workbench`。第三方声明位于 `/usr/share/doc/relay-workbench/notices`。
- 本机资料一般在 `~/.local/share/Relay/library`，缓存目录为同级的 `cache`。设置了 `XDG_DATA_HOME` 时使用对应的 Relay 子目录。可用的本机存储与网页相互独立。要在不同平台间转移，请导出 .relay 并在另一端预览。
- 本版会检查应用目录、library 和 cache 的可写性、归属及最后一级符号链接。目录无法安全使用时进入临时会话，关闭前请导出需要的工程。个人布局名、节点位置和临时来源快照不随工程传递。
- 卸载可用 `sudo apt remove relay-workbench`。需要同时移除包配置时使用 `sudo apt purge relay-workbench`。两者均不会删除个人目录中的工程。升级系统前请另存工程，完成升级后换用对应构建。

## 运行环境

Ubuntu 24.04 对用户命名空间有额外限制。该版本的包带有 `/etc/apparmor.d/relay-workbench`，范围为本软件安装目录内的主程序与 QtWebEngineProcess 两个固定路径，供渲染进程使用沙箱。安装时加载该配置，移除时卸载对应规则。没有全局关闭 AppArmor 或 Chromium 沙箱。相关机制见 [Ubuntu 24.04 发行说明](https://documentation.ubuntu.com/release-notes/24.04/) 与 [Qt WebEngine 平台说明](https://doc.qt.io/qt-6.10/qtwebengine-platform-notes.html)。

如窗口无法启动，请从普通用户的桌面环境运行 `relay-workbench`，查看第一条报错。保留原始工程，用[网页](https://richardxrz.github.io/arm-controller/relay/)临时工作。不要用 root 启动工作台。报告问题时可以附上系统版本、X11 或 Wayland、试用包版本和已清理个人信息的错误文本。

## 开发者验证

在对应发行版的独立桌面或一次性构建机上，使用仓库提交内的预构建离线页，Python 3.12、Node 24、Qt 6.10.3 gcc_64、CMake、Ninja、G++ 及系统桌面库。在仓库根目录按[手动构建流程](../.github/workflows/relay-ubuntu.yml)准备环境。构建和启动使用普通用户，系统安装步骤独立。

```bash
python -m unittest tests.test_ubuntu_delivery
python -m relay.project.tools.ubuntu_bundle build \
  --ubuntu "$(lsb_release -rs)" --revision "$(git rev-parse HEAD)" \
  --work "$HOME/relay-ubuntu-new" --qt "$HOME/Qt/6.10.3/gcc_64"
```

构建目录必须是新的空路径，放在源码仓库外。桌面界面已编入应用，安装后的机器不需要 Node、Python 或开发版 Qt。Qt 进程、资源目录和翻译文件的选择依据 [Qt WebEngine 部署说明](https://doc.qt.io/qt-6.10/qtwebengine-deploying.html)。

流程会检查系统库依赖、ELF 架构和 glibc 版本，复解后逐文件核对，在临时环境实际安装。移开构建用 Qt 后，用 Xvfb 与 Weston 分别运行已安装应用的隔离自测。网页与离线页也在同系统独立验证。虚拟桌面使用软件绘制和合成输入，未验证实体显卡、真实硬件和所有桌面配置。公开试用目录仅含 .deb、先读我.txt、receipt.json 和 SHA256SUMS.txt。
