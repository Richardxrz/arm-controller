# 构建浏览器版免安装包。若需旧桌面 Tkinter 版，完整工程中另有 build-desktop.ps1。
param([string]$Python = 'python.exe', [string]$Dist = '', [string]$Work = '', [switch]$LocalPreview)
$ErrorActionPreference = 'Stop'
$opts = @('-B','-X','utf8', "$PSScriptRoot\build-web.py")
if ($Dist) { $opts += @('--dist', $Dist) }
if ($Work) { $opts += @('--work', $Work) }
if ($LocalPreview) { $opts += '--local-preview' }
& $Python @opts
exit $LASTEXITCODE
