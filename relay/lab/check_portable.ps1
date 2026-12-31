#Requires -Version 7.0
# 仅用于本次可信的本机构建，在同一工作副本内完成打包与复验。
# pwsh -NoProfile -File relay/lab/check_portable.ps1 -Package .\artifacts -Output ".\qa\便携 复验"
# 只启动解压后的 Windows\Relay.exe --verify。安装器始终只读，绝不执行。
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Package,
    [Parameter(Mandatory)][string]$Output,
    [string]$PythonExe = 'python',
    [string]$Source = (Split-Path -Parent $PSScriptRoot)
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw '需要 64 位 Windows 和 PowerShell 7。' }

function Get-RelayLocalPath([string]$Name) {
    if ($Name -match '^[\\/]{2}|::') { throw '仅接受本地文件系统路径。' }
    $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Name)
    if ($full -notmatch '^[A-Za-z]:\\' -or $full.Substring(3).Contains(':')) {
        throw '本机路径无效。'
    }
    $full = [IO.Path]::TrimEndingDirectorySeparator($full)
    # 逐级检查，不能只看末尾文件的 LinkType。新目录允许尚不存在。
    $part = $full.Substring(0,3)
    foreach ($namePart in $full.Substring(3).Split('\',[StringSplitOptions]::RemoveEmptyEntries)) {
        if ($namePart -match '[. ]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') {
            throw 'Windows 文件名无效。'
        }
        $part = [IO.Path]::Combine($part,$namePart)
        $attributes = [IO.FileInfo]::new($part).Attributes
        if ([int]$attributes -ne -1 -and ($attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw '拒绝路径跳转。'
        }
    }
    return $full
}

function Assert-RelayLocalFile([string]$Path) {
    $file = Get-RelayLocalPath $Path
    if (![IO.File]::Exists($file)) { throw '缺少本次构建文件。' }
    if (Get-Item -LiteralPath $file -Stream Zone.Identifier -ErrorAction SilentlyContinue) {
        throw '拒绝带下载标记的文件。'
    }
}

function Get-RelayArchiveHashes($Archive, [string]$Prefix, [int]$ExpectedCount) {
    $summary = $Archive.GetEntry($Prefix + 'SHA256.txt')
    if (!$summary -or $Archive.Entries.Count -ne $ExpectedCount + 1) { throw 'Windows 归档条目数量异常。' }
    $hashes = [Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)
    $reader = [IO.StreamReader]::new($summary.Open(),[Text.UTF8Encoding]::new($false,$true))
    try {
        while ($null -ne ($line = $reader.ReadLine())) {
            if ($line -notmatch '^([0-9a-f]{64})  (.+)$') { throw 'Windows 归档内部校验表格式异常。' }
            $hashes.Add($Matches[2],$Matches[1])
        }
    } finally { $reader.Dispose() }
    if ($hashes.Count -ne $ExpectedCount) { throw 'Windows 归档内部校验表不完整。' }
    $stream = $summary.Open()
    try { $hashes.Add('SHA256.txt',(Get-FileHash -InputStream $stream -Algorithm SHA256).Hash) }
    finally { $stream.Dispose() }
    return $hashes
}

function Test-RelayArchive($Archive, [string]$Prefix, $Hashes, [string]$Stage) {
    # verify_release.py 已按源码白名单核过整个 ZIP。这里复核 .NET 解码的名称、
    # Windows 路径语义和本次构建的可信副本，归档本身不能提供运行授权。
    $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $count = 0
    foreach ($entry in $Archive.Entries) {
        $unixType = ($entry.ExternalAttributes -shr 16) -band 0xf000
        if (!$entry.FullName.StartsWith($Prefix,[StringComparison]::Ordinal) -or
            $unixType -notin @(0,0x8000) -or ($entry.ExternalAttributes -band 0x410)) {
            throw "Windows 归档包含异常条目 $($entry.FullName)"
        }
        $name = $entry.FullName.Substring($Prefix.Length)
        if (!$Hashes.ContainsKey($name) -or !$seen.Add($name) -or
            $name -match '[\\:*?"<>|\x00-\x1f]|(^|/)(?:\.{1,2}|[^/]*[. ]|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.[^/]*)?)(/|$)|^/|//|/$') {
            throw "Windows 归档文件未登记、重名或路径无效 $name"
        }
        if (!$name.StartsWith('Windows/',[StringComparison]::Ordinal)) { continue }
        $local = [IO.Path]::Combine($Stage,$name.Substring(8))
        Assert-RelayLocalFile $local
        if ((Get-FileHash -LiteralPath $local -Algorithm SHA256).Hash -ne $Hashes[$name]) {
            throw "Windows 文件与本机构建不一致 $name"
        }
        $count++
    }
    foreach ($name in @('Relay.exe','Qt6Core.dll','Qt6WebEngineWidgets.dll','Qt6SerialPort.dll','QtWebEngineProcess.exe','platforms/qwindows.dll')) {
        if (!$Hashes.ContainsKey('Windows/' + $name)) { throw "便携包缺少必要文件 $name" }
    }
    # 主程序同时核对编译目录原件，避免把另一个解压件误当作部署目录。
    $built = Join-Path (Split-Path -Parent $Stage) 'Relay.exe'
    Assert-RelayLocalFile $built
    if ((Get-FileHash -LiteralPath $built).Hash -ne $Hashes['Windows/Relay.exe']) {
        throw '便携主程序与本次编译输出不同。'
    }
    return $count
}

function Expand-RelayArchive($Archive, [string]$Prefix, $Hashes, [string]$Destination) {
    foreach ($entry in $Archive.Entries) {
        $name = $entry.FullName.Substring($Prefix.Length)
        $file = Get-RelayLocalPath ([IO.Path]::Combine($Destination,$name))
        if (!$file.StartsWith($Destination+'\',[StringComparison]::OrdinalIgnoreCase)) { throw "越界路径 $name" }
        [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$file,$false)
    }
    $files = @(Get-ChildItem -LiteralPath $Destination -Recurse -File -Force)
    if ($files.Count -ne $Hashes.Count) { throw '解压后的文件数量异常。' }
    foreach ($file in $files) {
        $name = [IO.Path]::GetRelativePath($Destination,$file.FullName).Replace('\','/')
        if (!$Hashes.ContainsKey($name) -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $Hashes[$name]) {
            throw "解压后的文件未登记或摘要不符 $name"
        }
    }
}

function New-RelayCheckStartInfo([string]$Program, [string]$Proof, [string]$ProfileDirectory) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $Program
    $start.ArgumentList.Add('--verify')
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WorkingDirectory = $Proof
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true

    # 只调整子进程。排除开发版 Qt、QML、WebEngine 路径、调试开关和旧用户配置。
    $envMap = $start.Environment
    $envMap.Clear()
    $win = [Environment]::GetFolderPath([Environment+SpecialFolder]::Windows)
    $envMap['SystemRoot'] = $win
    $envMap['WINDIR'] = $win
    $envMap['PATH'] = [Environment]::SystemDirectory + ';' + $win
    $envMap['SystemDrive'] = [IO.Path]::GetPathRoot($win).TrimEnd('\')
    $envMap['USERPROFILE'] = $ProfileDirectory
    $envMap['HOME'] = $ProfileDirectory
    foreach ($key in @('APPDATA','LOCALAPPDATA','TEMP')) {
        $envMap[$key] = [IO.Directory]::CreateDirectory((Join-Path $ProfileDirectory $key)).FullName
    }
    $envMap['TMP'] = $envMap['TEMP']
    return $start
}

function Invoke-RelayPortable([string]$Program, [string]$Proof, [string]$ProfileDirectory) {
    $proc = [Diagnostics.Process]::new()
    $proc.StartInfo = New-RelayCheckStartInfo $Program $Proof $ProfileDirectory
    $stdout = [IO.File]::Open((Join-Path $Proof 'run.log'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
    try {
        $stderr = [IO.File]::Open((Join-Path $Proof 'error.log'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write)
        try {
            if (!$proc.Start()) { throw '无法启动便携程序自检。' }
            $outCopy = $proc.StandardOutput.BaseStream.CopyToAsync($stdout)
            $errCopy = $proc.StandardError.BaseStream.CopyToAsync($stderr)
            if (!$proc.WaitForExit(90000)) {
                $proc.Kill($true)
                [void]$proc.WaitForExit(5000)
                throw '便携程序自检超过 90 秒。'
            }
            if (!$outCopy.Wait(5000) -or !$errCopy.Wait(5000)) { throw '等待自检日志超时。' }
            if ($proc.ExitCode -ne 0) {
                $failure = Join-Path $Proof 'verify-failure.json'
                if (Test-Path -LiteralPath $failure) {
                    $detail = Get-Content -LiteralPath $failure -Encoding utf8 -Raw | ConvertFrom-Json
                    $phase = if ($detail.stage -cmatch '^[a-z-]{1,32}$') { $detail.stage } else { 'unknown' }
                    throw "便携自检失败，退出码 $($proc.ExitCode)，阶段 $phase。"
                }
                throw "便携自检失败，退出码 $($proc.ExitCode)。请查看 proof 下的日志。"
            }
        } finally { $stderr.Dispose() }
    } finally {
        $stdout.Dispose()
        $proc.Dispose()
    }
}

function Test-RelayReports([string]$Proof, [string]$Version, [string]$QtVersion) {
    if (Test-Path -LiteralPath (Join-Path $Proof 'verify-failure.json')) { throw '自检生成了失败报告。' }
    $reports = @{}
    foreach ($label in @('relay','cad','loads','project')) {
        $path = Join-Path $Proof ($label + '-qa.json')
        Assert-RelayLocalFile $path
        $reports[$label] = Get-Content -LiteralPath $path -Raw -Encoding utf8 | ConvertFrom-Json
    }
    $health = $reports.relay
    $cad = $reports.cad
    $loads = $reports.loads
    $project = $reports.project
    $platform = $project.platformInfo
    if ($health.backend -notmatch ('(?m)^v' + [regex]::Escape($Version) + '\r?$') -or
        $health.backend -notmatch 'C\+\+' -or $health.status -notmatch 'Hz' -or
        $health.issue -isnot [array] -or $health.issue.Count -or !$health.renderer -or
        $health.cards -ne 5 -or $health.joints.Count -ne 6 -or !$true.Equals($health.driveInfo)) {
        throw 'relay-qa.json 的界面状态、版本或布局检查失败。'
    }
    if ($cad.model -cne 'bracket.step' -or $cad.triangles -ne '264' -or $cad.size -notmatch '80') {
        throw 'cad-qa.json 的内置示例检查失败。'
    }
    if (!$true.Equals($loads.ok) -or !$true.Equals($loads.csv) -or !$true.Equals($loads.profile) -or
        $loads.status -cne 'ready' -or $loads.joint -cne 'IM6014' -or $loads.nm.Count -ne 6 -or
        $loads.columns -ne 6 -or $loads.cells -ne 6) {
        throw 'loads-qa.json 的内置示例或导出检查失败。'
    }
    if (!$true.Equals($project.platformChecked) -or $platform.appVersion -cne $Version -or
        $platform.qtVersion -cne $QtVersion -or $platform.platform -cne 'windows' -or
        $platform.architecture -cne 'x86_64' -or !$true.Equals($platform.serialPort)) {
        throw 'project-qa.json 的版本、Windows x64 平台或 Qt 模块信息不匹配。'
    }
    # 原生 --verify 只提供 TEST-CSV 内存端口，三行温湿度共六点。serialPort 标识编译能力。
    if (!$true.Equals($project.ok) -or $project.status -cne 'ready' -or !$true.Equals($project.savedPoint) -or
        !$true.Equals($project.inputCsv) -or !$true.Equals($project.controllerCsv) -or $project.observationPoints -ne 6 -or
        $project.cooperation.sources -ne 4 -or $project.cooperation.points -ne 48 -or $project.cooperation.marks -ne 25 -or
        $project.bytes -le 0 -or $project.mappingBytes -le 0 -or $project.clips -ne 1 -or
        $project.frames -lt 2 -or $project.recordingFrames -ne $project.frames) {
        throw 'project-qa.json 的工程、内存端口或 CSV 检查失败。'
    }
    # ConvertFrom-Json 将整数读为 Int64。严格比较，拒绝把字符串或数字 1 当作验证通过。
    $expected = @{ width = 960L; height = 540L; bars = 6L; cameraHidden = $true; recordDisabled = $true }
    if ($project.PSObject.Properties.Name -cnotcontains 'videoPreview' -or
        $project.videoPreview -isnot [pscustomobject] -or
        @($project.videoPreview.PSObject.Properties).Count -ne $expected.Count) {
        throw 'project-qa.json 缺少完整的合成视频预览记录。'
    }
    foreach ($key in $expected.Keys) {
        $entry = $project.videoPreview.PSObject.Properties[$key]
        if ($null -eq $entry -or $entry.Name -cne $key -or !$expected[$key].Equals($entry.Value)) {
            throw 'project-qa.json 的合成视频画面或桌面限制不符。'
        }
    }
    if ($project.PSObject.Properties.Name -cnotcontains 'extensionCards' -or
        !(3L).Equals($project.extensionCards)) {
        throw 'project-qa.json 缺少原生端核验的三张环境卡片。'
    }
    if ($project.PSObject.Properties.Name -cnotcontains 'sharedProjectFrames' -or
        $project.sharedProjectFrames -isnot [long] -or
        !$project.sharedProjectFrames.Equals($project.frames)) {
        throw 'project-qa.json 分享副本的帧数或类型不符。'
    }
    return $project
}

$packagePath = Get-RelayLocalPath $Package
$sourcePath = Get-RelayLocalPath $Source
$outputPath = Get-RelayLocalPath $Output
$stage = Get-RelayLocalPath (Join-Path $sourcePath 'project\build-windows\portable')
if (Test-Path -LiteralPath $outputPath) { throw '输出目录已存在，请指定新的目录。' }
foreach ($folder in @($packagePath,$stage)) {
    if ($outputPath.StartsWith($folder+'\',[StringComparison]::OrdinalIgnoreCase)) {
        throw '输出目录须独立于下载包和部署目录。'
    }
}
$checker = Join-Path $PSScriptRoot 'verify_release.py'
# 解释器由维护者指定，不能误将待检安装器或包目录下的同名文件作为解释器运行。
$python = Get-Command -Name $PythonExe -CommandType Application | Select-Object -First 1
if ($python.Name -notmatch '^(?:py|python(?:[0-9]+(?:\.[0-9]+)*)?)\.exe$' -or
    $python.Source.StartsWith($packagePath+'\',[StringComparison]::OrdinalIgnoreCase) -or
    $python.Source.StartsWith($stage+'\',[StringComparison]::OrdinalIgnoreCase)) {
    throw '请使用包外可信的 Python 解释器。'
}
$zipPath = Join-Path $packagePath 'Relay-Windows-x64.zip'
Assert-RelayLocalFile $zipPath
Assert-RelayLocalFile (Join-Path $packagePath 'SHA256SUMS.txt')

# 持有只读共享句柄，确保核验、计算归档摘要和解压针对同一 ZIP。
$stream = [IO.File]::Open($zipPath,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read)
try {
    # 公共日志仅保留摘要和失败阶段，不展开 Python 的本地路径或样例内容。
    $PSNativeCommandUseErrorActionPreference = $false
    $summary = & $python.Source -I -B -X utf8 $checker $packagePath --source $sourcePath --json 2>&1
    if ($LASTEXITCODE -ne 0 -or !$summary) { throw '下载包预检失败，未启动便携程序。' }
    $plan = $summary | ConvertFrom-Json
    if ($plan.mode -notin @('portable','preview','release') -or
        $plan.artifacts -cnotcontains 'Relay-Windows-x64.zip' -or $plan.windowsFiles -lt 1) {
        throw '没有可复验的 Windows 便携包。'
    }
    $zipHash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
    $stream.Position = 0
    $archive = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read,$true)
    try {
        $prefix = 'Relay-Windows-' + $plan.version + '/'
        $hashes = Get-RelayArchiveHashes $archive $prefix $plan.windowsFiles
        $localCount = Test-RelayArchive $archive $prefix $hashes $stage
        $qt = [Diagnostics.FileVersionInfo]::GetVersionInfo((Join-Path $stage 'Qt6Core.dll'))
        if ($qt.FileMajorPart -ne 6) { throw '本机构建缺少有效的 Qt 6 版本信息。' }
        $qtVersion = "$($qt.FileMajorPart).$($qt.FileMinorPart).$($qt.FileBuildPart)"
        Write-Host "Relay-Windows-x64.zip SHA-256 $zipHash"
        Write-Host "Windows/Relay.exe SHA-256 $($hashes['Windows/Relay.exe'])"
        $destination = Join-Path $outputPath $prefix.TrimEnd('/')
        New-Item -ItemType Directory -Path $outputPath | Out-Null
        Expand-RelayArchive $archive $prefix $hashes $destination
    } finally { $archive.Dispose() }
} finally { $stream.Dispose() }

$proof = [IO.Directory]::CreateDirectory((Join-Path $outputPath 'proof')).FullName
$profilePath = Join-Path $outputPath 'profile'
$program = Join-Path $destination 'Windows\Relay.exe'
Invoke-RelayPortable $program $proof $profilePath
$project = Test-RelayReports $proof $plan.version $qtVersion
if (Test-Path -LiteralPath (Join-Path $destination 'RelayData')) {
    throw '临时自检意外生成了持久化的 RelayData。'
}
$receipt = [ordered]@{
    ok = $true
    mode = $plan.mode
    version = $plan.version
    zipSha256 = $zipHash.ToLowerInvariant()
    exeSha256 = $hashes['Windows/Relay.exe'].ToLowerInvariant()
    windowsFiles = $plan.windowsFiles
    localFilesMatched = $localCount
    platformInfo = $project.platformInfo
    observationPoints = $project.observationPoints
    cooperation = $project.cooperation
    videoPreview = $project.videoPreview
    extensionCards = $project.extensionCards
            sharedProjectFrames = $project.sharedProjectFrames
    frames = $project.frames
    reports = @('relay-qa.json','cad-qa.json','loads-qa.json','project-qa.json')
}
$receipt | ConvertTo-Json -Depth 4 | Out-File -LiteralPath (Join-Path $outputPath 'receipt.json') -Encoding utf8 -NoClobber
