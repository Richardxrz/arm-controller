# 仅修改当前启动器进程，主界面和模拟测试使用 Python 标准库。
$ErrorActionPreference = 'Stop'
$PcDir = Split-Path -Parent $PSScriptRoot
$env:PYTHONUTF8 = '1'
$env:PYTHONDONTWRITEBYTECODE = '1'
$py = $null
foreach ($name in 'python.exe','py.exe') {
    $candidate = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $candidate -or $candidate.Source -like '*\Microsoft\WindowsApps\python.exe') { continue }
    & $candidate.Source -c "import sys; sys.exit(sys.version_info < (3, 10))"
    if ($LASTEXITCODE -eq 0) { $py = $candidate.Source; break }
}
if (-not $py) { throw '需要 Python 3.10 或更高版本。' }
if (Test-Path -LiteralPath "$PcDir\.runtime\python") {
    $env:PYTHONPATH = "$PcDir\.runtime\python"
}
