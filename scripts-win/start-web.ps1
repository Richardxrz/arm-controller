# 机械臂客户端（Web 版）一键启动 —— Windows PowerShell 5.1+
#   用法： powershell -ExecutionPolicy Bypass -File scripts-win\start-web.ps1
#          powershell -ExecutionPolicy Bypass -File scripts-win\start-web.ps1 -Stop
#   行为： 已在跑 → 直接开页面（不重启，保住串口连接）；没跑 → 后台起 host.py，等端口就绪再开浏览器
param(
    [switch]$Stop,
    [int]$Port = 8765
)

$ErrorActionPreference = "Stop"
$PcDir  = Split-Path -Parent (Split-Path -Parent $PSCommandPath)   # ...\pc
$HostPy = Join-Path $PcDir "client_web\host.py"
$OutLog = Join-Path $env:TEMP "arm_client.out.log"
$ErrLog = Join-Path $env:TEMP "arm_client.err.log"

function Get-Python {
    foreach ($c in @("python", "py")) {
        $cmd = Get-Command $c -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    throw "找不到 python。请安装 Python 3.10+（安装时勾选 Add python.exe to PATH）。"
}

function Get-HostPids {
    Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -like "*client_web*host.py*" } |
        Select-Object -ExpandProperty ProcessId
}

function Test-HostPort {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/api/state" -TimeoutSec 1
        return ($r.StatusCode -eq 200)
    } catch { return $false }
}

if ($Stop) {
    $pids = @(Get-HostPids)
    if ($pids.Count -eq 0) { Write-Host "客户端没在跑"; exit 0 }
    foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
    Write-Host "已关闭客户端（PID: $($pids -join ', ')）"
    exit 0
}

if (Test-HostPort) {
    Write-Host "已在运行 -> 直接开页面 http://127.0.0.1:$Port"
    Start-Process "http://127.0.0.1:$Port"
    exit 0
}

foreach ($p in @(Get-HostPids)) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 300

$py = Get-Python
Write-Host "启动 host.py（$py）..."
Start-Process -FilePath $py -ArgumentList @("`"$HostPy`"") -WorkingDirectory $PcDir `
    -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog -WindowStyle Hidden

$ok = $false
for ($i = 0; $i -lt 40; $i++) {
    if (Test-HostPort) { $ok = $true; break }
    Start-Sleep -Milliseconds 150
}
if (-not $ok) {
    Write-Host "启动失败。日志：" -ForegroundColor Red
    Write-Host "  $OutLog"
    Write-Host "  $ErrLog"
    if (Test-Path $ErrLog) { Get-Content $ErrLog -Tail 30 }
    exit 1
}
Write-Host "已启动：http://127.0.0.1:$Port"
Start-Process "http://127.0.0.1:$Port"
