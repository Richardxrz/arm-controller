# 重复启动复用当前项目的实例，-Stop 仅请求该实例自行退出。
param(
    [switch]$Stop,
    [switch]$NoBrowser,
    [switch]$Status,
    [ValidateRange(0,65535)][int]$Port = 0
)
. "$PSScriptRoot\python-env.ps1"
$launchArgs = @("$PSScriptRoot\manage_web.py", "--port", "$Port")
if ($Stop) { $launchArgs += "--stop" }
elseif ($Status) { $launchArgs += "--status" }
if ($NoBrowser) { $launchArgs += "--no-browser" }
& $py @launchArgs
exit $LASTEXITCODE
