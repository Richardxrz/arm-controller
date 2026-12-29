# Windows 跑全套测试。默认不跳过，按文件分进程以免相互影响。
param([string[]]$Skip = @())
. "$PSScriptRoot\python-env.ps1"
$passed = 0
$skipped = 0
$failed = @()
$files = @(Get-ChildItem -LiteralPath "$PcDir\tests" -Filter 'test_*.py' -File | Sort-Object Name)
if (-not $files.Count) { throw "未找到测试文件。" }
Push-Location -LiteralPath $PcDir
try {
    foreach ($file in $files) {
        if ($Skip -contains $file.BaseName) {
            Write-Host "-- SKIP  $($file.BaseName)"
            $skipped++
            continue
        }
        Write-Host "-- RUN   $($file.BaseName)"
        & $py $file.FullName
        if ($LASTEXITCODE -eq 0) { $passed++ }
        else { $failed += $file.BaseName }
    }
} finally { Pop-Location }
Write-Host "结果  pass=$passed fail=$($failed.Count) skip=$skipped"
if ($failed.Count) {
    Write-Host ("失败  " + ($failed -join ', ')) -ForegroundColor Red
    exit 1
}
exit 0
