# 兼容旧入口。独立仓库提供网页客户端。
param(
    [switch]$Stop,
    [switch]$NoBrowser,
    [switch]$Status,
    [ValidateRange(0,65535)][int]$Port = 0
)
& "$PSScriptRoot\start-web.ps1" @PSBoundParameters
exit $LASTEXITCODE
