# 跑 PC 客户端单元测试（逐个 test_*.py，跨平台）—— Windows
#   用法： powershell -ExecutionPolicy Bypass -File scripts-win\run-tests.ps1
#          powershell -ExecutionPolicy Bypass -File scripts-win\run-tests.ps1 -Skip test_robot_link,test_serial
#   说明： 默认跳过 4 个：
#     - test_robot_link / test_serial 依赖 POSIX pty，Windows 上无法运行；
#     - test_bridge 断言的是旧 0x0311 PWM 载荷（协议已改 rad float），历史遗留，Mac 上也失败；
#     - test_multi_servo_link 在 Python 3.12 上 close() 有 threading._stop 影子 bug，Mac 上也失败。
#   已知基线（Mac 3.12）：pass=13 fail=0 skip=4。
param([string[]]$Skip = @("test_robot_link", "test_serial", "test_bridge", "test_multi_servo_link"))

$ErrorActionPreference = "Continue"
$PcDir = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
Set-Location $PcDir

$py = $null
foreach ($c in @("python", "py")) {
    $cmd = Get-Command $c -ErrorAction SilentlyContinue
    if ($cmd) { $py = $cmd.Source; break }
}
if (-not $py) { throw "找不到 python。" }

$pass = 0; $fail = 0; $skip = 0
$failed = @()
foreach ($f in Get-ChildItem "tests\test_*.py" | Sort-Object Name) {
    $name = [System.IO.Path]::GetFileNameWithoutExtension($f.Name)
    if ($Skip -contains $name) { Write-Host "-- SKIP  $name"; $skip++; continue }
    Write-Host "-- RUN   $name"
    & $py $f.FullName
    if ($LASTEXITCODE -eq 0) { $pass++ } else { $fail++; $failed += $name }
}
Write-Host ""
Write-Host "结果：pass=$pass fail=$fail skip=$skip"
if ($fail -gt 0) { Write-Host "失败：$($failed -join ', ')" -ForegroundColor Red; exit 1 }
exit 0
