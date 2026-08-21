<#
    scan_updates.ps1
    
    Scan the local machine for available Windows Updates.
    Returns JSON array of pending updates.
    Called remotely by the SSO backend via PSRP.
#>

$ErrorActionPreference = "Stop"

try {
    Import-Module PSWindowsUpdate -ErrorAction Stop
    
    $updates = Get-WindowsUpdate -MicrosoftUpdate -ErrorAction Stop | ForEach-Object {
        [PSCustomObject]@{
            KB         = $_.KBArticleID -join ","
            Title      = $_.Title
            Size       = if ($_.MaxDownloadSize) { [math]::Round($_.MaxDownloadSize / 1MB, 2) } else { 0 }
            SizeMB     = if ($_.MaxDownloadSize) { "$([math]::Round($_.MaxDownloadSize / 1MB, 1)) MB" } else { "N/A" }
            Severity   = if ($_.MsrcSeverity) { $_.MsrcSeverity } else { "Unspecified" }
            IsDownloaded = $_.IsDownloaded
            IsMandatory  = $_.IsMandatory
            Type         = $_.Type
        }
    }
    
    if ($updates) {
        $updates | ConvertTo-Json -Depth 3 -Compress
    } else {
        Write-Output "[]"
    }
} catch {
    Write-Error "Update scan failed: $_"
    exit 1
}
