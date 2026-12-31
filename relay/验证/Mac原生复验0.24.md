# Relay 0.24.0 · Mac 原生试用

在苹果菜单「关于本机」查看芯片。M 系列选 Apple 芯片版，Intel 处理器选 Intel 版。请登录 GitHub 后点击下方下载。试用包保留 7 天，表中为北京时间。

| 版本 | 下载 | 到期时间 | 托管机复验 |
| --- | --- | --- | --- |
| Apple 芯片 | [arm64 试用包](https://github.com/Richardxrz/arm-controller/actions/runs/53026929719/artifacts/18354943310) | 2027-01-08 03:42:36 | CPU 软件绘制 |
| Intel | [x86_64 试用包](https://github.com/Richardxrz/arm-controller/actions/runs/52995985328/artifacts/18342697547) | 2027-01-08 00:11:19 | 系统默认图形配置 |

## 在 Mac 上打开

1. 解压 ZIP，在所在目录运行 `shasum -a 256 -c SHA256SUMS.txt` 核对 3 个文件。若有不匹配，请不要打开。
2. 打开对应的 DMG，保留原有应用与工程。两个包只用临时签名，没有 Developer ID 分发签名或 Apple 公证。若系统阻止打开，请直接使用[网页工作台](https://richardxrz.github.io/arm-controller/relay/)。
3. 在底栏点版本号，核对 0.24.0 和芯片架构。单个来源可用 .relayio。多路 .relaycoop 需要 0.25 或兼容新版，可在[网页联合回放](https://richardxrz.github.io/arm-controller/relay/#sync)打开。

## 已核对的范围

两个包分别通过 8 项原生测试、4 份应用内检查、镜像校验及归档解压复验。下载后再次比对 GitHub 的 ZIP 摘要和包内 3 个文件的摘要。两份编译所用的 0.24 源码提交不同，后一次加强了隔离自测和故障记录。

Apple 芯片托管机在默认配置下未完成图形自测。后续只在隔离自测进程中启用软件绘制，并核对实际使用了 CPU 路径。两种应用正常启动都保留系统默认配置。这里没有覆盖 Apple 芯片真机 GPU、触控板、用户权限或外设。

## Apple 芯片 · arm64

[构建记录](https://github.com/Richardxrz/arm-controller/actions/runs/53026929719) · [源码 350909b](https://github.com/Richardxrz/arm-controller/commit/350909bef41dadeedb942a28b04b98c79d13fb61)

ZIP 的 SHA-256 为 8a4bdf91df52920fd0b14fe0ca6557eb4256713058a2778d5ea7d8e89cb5f271

Relay-0.24.0-macOS-arm64.dmg 的 SHA-256 为 52d85023b03f0daf6cb53325105598d5b12977261a9e2f0f80dbd42b5bc880df

## Intel · x86_64

[构建记录](https://github.com/Richardxrz/arm-controller/actions/runs/52995985328) · [源码 d4353e6](https://github.com/Richardxrz/arm-controller/commit/d4353e6d7d52de4109fdd68f786134899831ea5e)

ZIP 的 SHA-256 为 4521453b21b317bdc9ce8b419d940c8890c078561a98bd3245819dfbf424e3d3

Relay-0.24.0-macOS-x86_64.dmg 的 SHA-256 为 07f5ee6484c9e78c19f2db26d79b96f8988a9e7fbf4085c27e945e8d7aea7d88
