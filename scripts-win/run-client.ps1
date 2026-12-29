# 机械臂客户端（Tkinter 桌面版）—— Windows
#   用法： powershell -ExecutionPolicy Bypass -File scripts-win\run-client.ps1
#          额外参数原样透传，例如： ... run-client.ps1 --port COM7
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest)

$ErrorActionPreference = "Stop"
$PcDir = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
Set-Location $PcDir

$py = $null
foreach ($c in @("python", "py")) {
    $cmd = Get-Command $c -ErrorAction SilentlyContinue
    if ($cmd) { $py = $cmd.Source; break }
}
if (-not $py) { throw "找不到 python，请先安装 Python 3.10+ 并加入 PATH。" }

$runArgs = @("client_app.py")
if ($Rest) { $runArgs += $Rest }
Write-Host "运行：$py $($runArgs -join ' ')"
& $py @runArgs
exit $LASTEXITCODE
