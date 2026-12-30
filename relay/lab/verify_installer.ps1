param([Parameter(Mandatory)][string]$Package,[Parameter(Mandatory)][string]$Round,[Parameter(Mandatory)][string]$TestRoot)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$work=(New-Item -ItemType Directory -Path $TestRoot -Force).FullName
if ($Round -notmatch '^[A-Za-z0-9-]{1,24}$'){throw '自检序号无效'}
$dest=Join-Path $work "安装自检 $Round"
$proof=Join-Path $work "记录-$Round"
$preserve=Join-Path $work "已有文件 $Round"
$reg='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Relay.ArmWorkbench'
$menu=Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::Programs)) 'Relay 机械臂工作台.lnk'
$desk=Join-Path ([Environment]::GetFolderPath([Environment+SpecialFolder]::DesktopDirectory)) 'Relay 机械臂工作台.lnk'
$packagePath=(Resolve-Path -LiteralPath $Package).Path
$installer=Join-Path $packagePath 'Relay-Setup-x64.exe'
$expected=(Get-Content -LiteralPath "$packagePath\SHA256SUMS.txt" -Encoding utf8 | Where-Object { $_ -like '*  Relay-Setup-x64.exe' }).Split(' ')[0]
if((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne $expected) {throw '安装包摘要不匹配'}
foreach($p in @($reg,$menu,$desk,$dest,$proof,$preserve)){if(Test-Path -LiteralPath $p) {throw "临时测试位置或同名产品已存在。未进行安装。$p"}}
New-Item -ItemType Directory -Path $proof,$preserve | Out-Null
$sentinel=Join-Path $preserve '保留.txt'
Set-Content -LiteralPath $sentinel -Value '已有文件' -NoNewline -Encoding utf8
$fail=Start-Process -FilePath $installer -ArgumentList "/S /D=$preserve" -WindowStyle Hidden -Wait -PassThru
if ($fail.ExitCode -eq 0 -or (Get-ChildItem -LiteralPath $preserve -Force).Count -ne 1 -or (Get-Content -LiteralPath $sentinel -Raw -Encoding utf8) -ne '已有文件' -or (Test-Path -LiteralPath $reg)){throw "非空文件夹保护异常 $($fail.ExitCode)"}
Write-Output "非空目录拒绝安装，退出码 $($fail.ExitCode)"
function Invoke-RelayTestInstall {
  $proc=Start-Process -FilePath $installer -ArgumentList "/S /D=$dest" -WindowStyle Hidden -Wait -PassThru
  if($proc.ExitCode -ne 0){throw "安装失败 $($proc.ExitCode)"}
  $rec=Get-ItemProperty -LiteralPath $reg
  if($rec.InstallLocation -ne $dest -or $rec.DisplayVersion -ne '0.18.0' -or $rec.UninstallString -ne ('"'+$dest+'\Uninstall.exe"')){throw '安装登记不匹配'}
  $shell=New-Object -ComObject WScript.Shell
  $shortcut=$shell.CreateShortcut($menu)
  if($shortcut.TargetPath -ne "$dest\Windows\Relay.exe" -or $shortcut.WorkingDirectory -ne "$dest\Windows"){throw '快捷方式路径不匹配'}
  Write-Output "安装记录、运行入口和开始菜单检查通过"
}
function Test-RelayPayload {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $f=[System.IO.Compression.ZipFile]::OpenRead("$packagePath\Relay-Windows-x64.zip")
  try {
    $record=$f.GetEntry("Relay-Windows-0.18.0/SHA256.txt")
    $reader=[System.IO.StreamReader]::new($record.Open(), [Text.Encoding]::UTF8)
    try {$entries=$reader.ReadToEnd().Trim().Split([char]10)} finally {$reader.Dispose()}
    foreach ($entry in $entries) {
      $split=$entry.Trim().IndexOf('  ')
      $file=Join-Path $dest $entry.Trim().Substring($split+2)
      if(-not [IO.Path]::GetFullPath($file).StartsWith($dest+'\')){throw '路径异常'}
      if ((Get-FileHash -LiteralPath $file).Hash -ne $entry.Substring(0,$split)) {throw "文件不一致 $file"}
    }
    Write-Output "对照免安装包验证 $($entries.Count) 项摘要"
  } finally { $f.Dispose() }
}
try {
  Invoke-RelayTestInstall
  Test-RelayPayload
  $started=Start-Process -FilePath "$dest\Windows\Relay.exe" -WorkingDirectory $proof -ArgumentList '--verify' -RedirectStandardOutput "$proof\run.log" -RedirectStandardError "$proof\error.log" -WindowStyle Hidden -Wait -PassThru
  if ($started.ExitCode -ne 0){throw "客户端自检失败 $($started.ExitCode)"}
  $loads=Get-Content -LiteralPath "$proof\loads-qa.json" -Encoding utf8 -Raw | ConvertFrom-Json
  $health=Get-Content -LiteralPath "$proof\relay-qa.json" -Encoding utf8 -Raw | ConvertFrom-Json
  $cad=Get-Content -LiteralPath "$proof\cad-qa.json" -Encoding utf8 -Raw | ConvertFrom-Json
  if (!$loads.ok -or !$loads.csv -or !$loads.profile -or $loads.joint -ne 'IM6014' -or $health.issue.Count -or $health.backend -notmatch '0.18.0' -or $cad.model -ne 'bracket.step') {throw '运行结果异常'}
  Write-Output "安装版已运行并通过 Qt、STEP 和六轴输出自检"
  $saved=Join-Path $dest 'RelayData\library'
  New-Item -ItemType Directory -Force -Path $saved | Out-Null
  Set-Content -LiteralPath "$saved\sample.txt" -Encoding utf8 -Value '模型库测试数据' -NoNewline
  Set-Content -LiteralPath "$dest\我的笔记.txt" -Encoding utf8 -Value '未收录的个人文件' -NoNewline
  Invoke-RelayTestInstall
  Test-RelayPayload
  Write-Output '重复安装自检通过'
} finally {
  $uninstaller=Join-Path $dest 'Uninstall.exe'
  if ((Test-Path -LiteralPath $uninstaller) -and (Test-Path -LiteralPath $reg) -and (Get-ItemProperty -LiteralPath $reg).InstallLocation -eq $dest -and $dest.StartsWith($work+'\安装自检 ')) {
    $removed=Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
    if($removed.ExitCode -ne 0){throw "卸载失败 $($removed.ExitCode)"}
  }
}
foreach($p in @($reg,$menu,$desk,"$dest\Windows","$dest\Uninstall.exe","$dest\Relay-install.ini","$dest\先读我.html")){if(Test-Path -LiteralPath $p){throw "残留程序文件 $p"}}
if ((Get-Content -LiteralPath "$saved\sample.txt" -Raw -Encoding utf8) -ne '模型库测试数据' -or (Get-Content -LiteralPath "$dest\我的笔记.txt" -Raw -Encoding utf8) -ne '未收录的个人文件'){throw '用户文件保留检查失败'}
Write-Output '卸载自检通过，保留两份个人测试数据，注册表和快捷方式无残留'
[ordered]@{ installer=$expected; version="0.18.0"; nonEmptyRefused=$true; installed=$true; shortcut=$true; appVerify=$true; reinstalled=$true; uninstalled=$true; dataPreserved=$true } | ConvertTo-Json | Set-Content -LiteralPath "$proof\receipt.json" -Encoding utf8
