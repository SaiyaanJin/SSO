<#
    install_updates.ps1
    
    Install Windows Updates on the local machine.
    Can install all available updates or specific KBs.
    Called remotely by the SSO backend via PSRP (via Invoke-WUJob pattern).
    
    Parameters:
      -KBArticleIDs   Comma-separated KB IDs to install (empty = install all)
      -AutoReboot     If true, allow automatic reboot after install
#>
param(
    [string]$KBArticleIDs = "",
    [switch]$AutoReboot
)

$ErrorActionPreference = "Stop"

try {
    Import-Module PSWindowsUpdate -ErrorAction Stop
    
    $params = @{
        AcceptAll   = $true
        Confirm     = $false
    }
    
    if (-not $AutoReboot) {
        $params["IgnoreReboot"] = $true
    } else {
        $params["AutoReboot"] = $true
    }
    
    if (-not [string]::IsNullOrWhiteSpace($KBArticleIDs)) {
        $kbArray = $KBArticleIDs -split "," | ForEach-Object { $_.Trim() }
        $params["KBArticleID"] = $kbArray
    }
    
    $results = Install-WindowsUpdate @params | ForEach-Object {
        [PSCustomObject]@{
            KB     = $_.KB
            Title  = $_.Title
            Status = $_.Status
            Result = $_.Result
        }
    }
    
    if ($results) {
        $results | ConvertTo-Json -Depth 3 -Compress
    } else {
        Write-Output "[]"
    }
} catch {
    Write-Error "Update installation failed: $_"
    exit 1
}
