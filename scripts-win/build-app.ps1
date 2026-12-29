# 打 Windows 免安装包（PyInstaller）—— 产物 dist\ArmClient\ArmClient.exe
#   用法： powershell -ExecutionPolicy Bypass -File scripts-win\build-app.ps1
#   前置： pip install pyinstaller pyserial paho-mqtt
param()

$ErrorActionPreference = "Stop"
$PcDir = Split-Path -Parent (Split-Path -Parent $PSCommandPath)
Set-Location $PcDir

$py = $null
foreach ($c in @("python", "py")) {
    $cmd = Get-Command $c -ErrorAction SilentlyContinue
    if ($cmd) { $py = $cmd.Source; break }
}
if (-not $py) { throw "找不到 python。" }

& $py -c "import PyInstaller" 2>$null
if ($LASTEXITCODE -ne 0) { throw "缺少 PyInstaller：$py -m pip install pyinstaller" }

# Windows 下 --add-data 用 ';' 分隔；hidden-import 与 Mac 版一致
$buildArgs = @(
    "-m", "PyInstaller", "--noconfirm", "--clean", "--windowed",
    "--name", "ArmClient",
    "--add-data", "web_viewer;web_viewer",
    "--hidden-import", "arm_sim", "--hidden-import", "angle_monitor",
    "--hidden-import", "robot_link", "--hidden-import", "calibration_window",
    "--hidden-import", "pose_calibration", "--hidden-import", "offset_window",
    "--hidden-import", "web_viewer.server",
    "--hidden-import", "paho.mqtt.client",
    "--hidden-import", "serial.tools.list_ports",
    "client_app.py"
)
& $py @buildArgs
if ($LASTEXITCODE -ne 0) { throw "PyInstaller 失败，退出码 $LASTEXITCODE" }

$exe = Join-Path $PcDir "dist\ArmClient\ArmClient.exe"
if (-not (Test-Path $exe)) { throw "没有找到产物 $exe" }
Write-Host "已生成：$exe"
Write-Host "标定文件默认写到：$env:APPDATA\ArmClient\calibration.json"
