# Run inside an x64 Visual Studio developer shell.
param([string]$QtPrefix=$env:QTDIR, [string]$SerialPrefix="")
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $QtPrefix -or -not (Test-Path -LiteralPath "$QtPrefix/bin/windeployqt.exe")) {
    throw '请使用 -QtPrefix 指定 Qt 目录，例如 C:\Qt\6.10.3\msvc2022_64'
}
$QtPrefix = (Resolve-Path -LiteralPath $QtPrefix).Path
$build = Join-Path $root 'build-windows'
$env:PATH = "$QtPrefix\bin;$env:PATH"
$serialArgs=@()
if ($SerialPrefix) {
    $SerialPrefix=(Resolve-Path -LiteralPath $SerialPrefix).Path
    $config=Join-Path $SerialPrefix 'lib/cmake/Qt6SerialPort'
    if(!(Test-Path -LiteralPath "$config/Qt6SerialPortConfig.cmake") -or !(Test-Path -LiteralPath "$SerialPrefix/bin/Qt6SerialPort.dll")){
        throw '找不到配套的 Qt SerialPort 模块'
    }
    $serialArgs=@("-DQt6SerialPort_DIR=$config")
    $env:PATH="$SerialPrefix\bin;$env:PATH"
}
cmake -S $root -B $build -G Ninja -DCMAKE_BUILD_TYPE=Release "-DCMAKE_PREFIX_PATH=$QtPrefix" @serialArgs
if ($LASTEXITCODE) { throw 'CMake 配置失败' }
cmake --build $build --parallel 4
if ($LASTEXITCODE) { throw '编译失败' }
ctest --test-dir $build --output-on-failure
if ($LASTEXITCODE) { throw '测试失败' }
$target = (New-Item -ItemType Directory -Path "$build/portable" -Force).FullName
Copy-Item -LiteralPath "$build/Relay.exe","$build/RelayMass.exe","$build/RelayLoad.exe","$root/Relay-demo.csv" -Destination $target -Force
if($SerialPrefix){Copy-Item -LiteralPath "$SerialPrefix/bin/Qt6SerialPort.dll" -Destination $target -Force}
$crt=$null
if ($env:VCToolsRedistDir) {
    $crt = Get-ChildItem -LiteralPath (Join-Path $env:VCToolsRedistDir 'x64') -Directory -Filter 'Microsoft.VC*.CRT' | Select-Object -First 1
}
$runtime = if ($crt) { '--no-compiler-runtime' } else { '--compiler-runtime' }
$pathArgs=@()
if($SerialPrefix){
    # 单独安装的 Qt 模块与基础套件分开时，给 windeployqt 一个临时的合并目录。
    # 只在本工程的构建目录放置副本，不改写用户的 Qt 安装。
    $stage=Join-Path $build 'qt-paths'
    $bin=Join-Path $stage 'bin'
    $modules=Join-Path $stage 'modules'
    foreach($folder in @($bin,$modules)){New-Item -ItemType Directory -Path $folder -Force|Out-Null}
    $manifest=Get-Content -LiteralPath "$root/tools/release-files.json" -Raw -Encoding UTF8|ConvertFrom-Json
    foreach($file in ($manifest.windows + @('qtpaths.exe','lconvert.exe','windeployqt.exe'))){
        if($file -eq 'Qt6SerialPort.dll'){
            Copy-Item -LiteralPath "$SerialPrefix/bin/$file" -Destination $bin -Force
        } elseif ($file -match '^[a-zA-Z0-9._-]+\.(dll|exe)$' -and (Test-Path -LiteralPath "$QtPrefix/bin/$file")) {
            Copy-Item -LiteralPath "$QtPrefix/bin/$file" -Destination $bin -Force
        }
    }
    foreach($kit in @($QtPrefix,$SerialPrefix)){
        Get-ChildItem -LiteralPath "$kit/modules" -File|Copy-Item -Destination $modules -Force
    }
    $cfg=@('[Paths]',"Prefix=$QtPrefix","Binaries=$bin","HostBinaries=$bin","ArchData=$stage") -join [System.Environment]::NewLine
    [System.IO.File]::WriteAllText("$bin/qt.conf",$cfg.Replace('\','/'),[System.Text.UTF8Encoding]::new($false))
    $env:PATH="$bin;$env:PATH"
    $pathArgs=@('--qtpaths',"$bin/qtpaths.exe")
}
& "$QtPrefix/bin/windeployqt.exe" @pathArgs --release $runtime --translations zh_CN,en --exclude-plugins qtposition_nmea "$target/Relay.exe"
if ($LASTEXITCODE) { throw '部署失败' }
if ($crt) {
    Get-ChildItem -LiteralPath $crt.FullName -File -Filter '*.dll' | Copy-Item -Destination $target -Force
}
if (Test-Path -LiteralPath "$root/notices") {Copy-Item -LiteralPath "$root/notices" -Destination $target -Recurse -Force}
Write-Output "Windows 程序位于 $target\Relay.exe"
