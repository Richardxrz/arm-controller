# Run inside an x64 Visual Studio developer shell.
param([string]$QtPrefix=$env:QTDIR)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $QtPrefix -or -not (Test-Path -LiteralPath "$QtPrefix/bin/windeployqt.exe")) {
    throw '请使用 -QtPrefix 指定 Qt 目录，例如 C:\Qt\6.10.3\msvc2022_64'
}
$QtPrefix = (Resolve-Path -LiteralPath $QtPrefix).Path
$build = Join-Path $root 'build-windows'
$env:PATH = "$QtPrefix\bin;$env:PATH"
cmake -S $root -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release "-DCMAKE_PREFIX_PATH=$QtPrefix"
if ($LASTEXITCODE) { throw 'CMake 配置失败' }
cmake --build $build --parallel 4
if ($LASTEXITCODE) { throw '编译失败' }
ctest --test-dir $build --output-on-failure
if ($LASTEXITCODE) { throw '测试失败' }
$target = (New-Item -ItemType Directory -Path "$build/portable" -Force).FullName
Copy-Item -LiteralPath "$build/Relay.exe","$build/RelayMass.exe","$build/RelayLoad.exe","$root/Relay-demo.csv" -Destination $target -Force
$crt=$null
if ($env:VCToolsRedistDir) {
    $crt = Get-ChildItem -LiteralPath (Join-Path $env:VCToolsRedistDir 'x64') -Directory -Filter 'Microsoft.VC*.CRT' | Select-Object -First 1
}
$runtime = if ($crt) { '--no-compiler-runtime' } else { '--compiler-runtime' }
& "$QtPrefix/bin/windeployqt.exe" --release $runtime --translations zh_CN,en --exclude-plugins qtposition_nmea "$target/Relay.exe"
if ($LASTEXITCODE) { throw '部署失败' }
if ($crt) {
    Get-ChildItem -LiteralPath $crt.FullName -File -Filter '*.dll' | Copy-Item -Destination $target -Force
}
if (Test-Path -LiteralPath "$root/notices") {Copy-Item -LiteralPath "$root/notices" -Destination $target -Recurse -Force}
Write-Output "Windows 程序位于 $target\Relay.exe"
