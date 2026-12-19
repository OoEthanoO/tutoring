[CmdletBinding()]
param([string]$Root = 'C:\ProgramData\YanLearn', [string]$Ref = 'origin/master', [switch]$PrepareOnly)
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-Administrator
$lock = $null
$next = $null
$activated = $false
try {
    try { $lock = [IO.File]::Open((Join-Path $Root 'deploy.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
    catch { throw 'Another YanLearn deployment is running.' }
    $config = Read-Json (Join-Path $Root 'server.json')
    if (-not $config) { throw 'Run install.ps1 first.' }
    Import-ProductionEnvironment $Root -WebRelease
    $repo = Join-Path $Root 'repo'
    $log = Join-Path $Root 'logs\deploy.log'
    $gitOptions = @('-c', ('safe.directory=' + ($repo -replace '\\','/')), '-C', $repo)
    Invoke-Tool $config.git ($gitOptions + @('fetch','origin','master')) $log
    $commit = (& $config.git @gitOptions rev-parse --verify ($Ref + '^{commit}')).Trim()
    if ($LASTEXITCODE -ne 0 -or $commit -notmatch '^[a-f0-9]{40}$') { throw 'Cannot resolve the requested revision.' }
    $active = Read-Json (Join-Path $Root 'active.json')
    if ($active -and $active.commit -eq $commit -and (Test-Release $active 5) -and (Test-ReleaseDatabase $active) -and (Test-RoutedWebRelease $commit)) { Write-Output "Already serving $commit"; exit 0 }
    if ($config.externalWebFallback -and $active -and -not (Test-RoutedWebRelease $active.commit)) { throw 'Public routing does not match the saved working release. Inspect status before deploying.' }
    $port = Get-StagingWebPort $config $active
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw "Staging port $port is occupied; inspect status before deploying." }
    Invoke-Tool $config.git ($gitOptions + @('checkout','--detach',$commit)) $log
    $env:YANLEARN_COMMIT_SHA = $commit
    # Keep build tools in npm ci even though the eventual server is production.
    $env:NODE_ENV = 'development'
    Set-Location $repo
    Invoke-Tool $config.npm @('ci','--include=dev','--allow-remote=all','--no-audit','--no-fund') $log
    $env:NODE_ENV = 'production'
    Invoke-Tool $config.npm @('run','build') $log
    $releaseId = $commit.Substring(0,12) + '-' + (Get-Date -Format 'yyyyMMddHHmmss')
    $release = Join-Path $Root ('releases\' + $releaseId)
    $app = Join-Path $release 'app'
    New-Item -ItemType Directory -Path $app,(Join-Path $release 'ops') -Force | Out-Null
    Copy-Item -Path (Join-Path $repo '.next\standalone\*') -Destination $app -Recurse -Force
    Copy-DirectoryContents (Join-Path $repo 'public') (Join-Path $app 'public')
    Copy-DirectoryContents (Join-Path $repo '.next\static') (Join-Path $app '.next\static')
    Copy-DirectoryContents (Join-Path $repo 'assets') (Join-Path $app 'assets')
    Copy-Item -Path (Join-Path $repo 'deploy\windows\*.ps1') -Destination (Join-Path $release 'ops') -Force
    # Retain old immutable chunks for browsers still open across a deployment.
    Copy-DirectoryContents (Join-Path $repo '.next\static') (Join-Path $Root 'static')
    foreach ($asset in @('public\Letter of Support from SickKids Foundation.pdf', 'assets\service-hours-form-template.pdf')) {
        $sourceHash = (Get-FileHash -LiteralPath (Join-Path $repo $asset) -Algorithm SHA256).Hash
        $releaseHash = (Get-FileHash -LiteralPath (Join-Path $app $asset) -Algorithm SHA256).Hash
        if ($sourceHash -ne $releaseHash) { throw "Release asset does not match its source: $asset" }
    }
    $next = [pscustomobject]@{ commit=$commit; release=$release; port=$port; taskName=('yanlearn-web-' + $releaseId); createdAt=(Get-Date).ToUniversalTime().ToString('o') }
    Write-Json (Join-Path $release 'release.json') $next
    Register-WebTask $Root $next
    if (-not (Test-Release $next)) { throw 'The new release failed its readiness probe. Existing traffic is unchanged.' }
    if (-not (Test-ReleaseDatabase $next)) { throw 'The new release cannot read the actual course list. Existing traffic is unchanged.' }
    if ($active -and $config.externalWebFallback -and $active.taskName -eq $config.externalWebFallback.taskName -and $config.bootstrapCourseId) {
        $before = @( (Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/courses" -f $active.port) -TimeoutSec 15).courses | Where-Object id -eq $config.bootstrapCourseId )
        $after = @( (Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/courses" -f $next.port) -TimeoutSec 15).courses | Where-Object id -eq $config.bootstrapCourseId )
        if ($before.Count -ne 1 -or $after.Count -ne 1 -or $before[0].description -cne $after[0].description -or
            $before[0].enrollment_count -ne $after[0].enrollment_count -or
            ($before[0].course_classes | ConvertTo-Json -Depth 12 -Compress) -cne ($after[0].course_classes | ConvertTo-Json -Depth 12 -Compress)) {
            throw 'The first staged release does not match the verified class and enrollment. Existing traffic is unchanged.'
        }
    }
    $letter = Invoke-WebRequest -UseBasicParsing -Method Head -Uri ("http://127.0.0.1:$port/Letter%20of%20Support%20from%20SickKids%20Foundation.pdf") -TimeoutSec 20
    if ($letter.StatusCode -ne 200 -or $letter.Headers['Content-Type'] -notlike 'application/pdf*') {
        throw 'The Letter of Support is not served as a PDF. Existing traffic is unchanged.'
    }
    if ($PrepareOnly) {
        Write-Json (Join-Path $Root 'prepared.json') $next
        $activated = $true
        Write-Output "Prepared $commit on loopback port $port; public traffic is unchanged."
        exit 0
    }
    Switch-Caddy $Root $config $port
    # The database gateway is in the same Caddy configuration, so the new one
    # must still reach the database before the switch is kept.
    if ($active -and (-not (Test-ReleaseDatabase $next) -or -not (Test-RoutedWebRelease $next.commit))) {
        Switch-Caddy $Root $config $active.port
        throw 'The new commit or course list failed through HTTPS after Caddy reload; traffic is back on the previous release.'
    }
    # Traffic already reaches this process. A later metadata/logging failure
    # must not make the finally block kill the server Caddy is now using.
    $activated = $true
    if ($active) { Write-Json (Join-Path $Root 'previous.json') $active }
    Write-Json (Join-Path $Root 'active.json') $next
    Copy-Item -Path (Join-Path $repo 'deploy\windows\*.ps1') -Destination (Join-Path $Root 'ops') -Force
    # The reminders tick can take several minutes; retain the previous process
    # long enough for in-flight cron work and recording streams to finish.
    if ($active) { Start-Sleep -Seconds 300; Stop-WebTask $Root $active }
    Write-Output "Serving $commit on port $port."
} finally {
    if ($next -and -not $activated) { Stop-WebTask $Root $next }
    if ($lock) { $lock.Dispose() }
}
