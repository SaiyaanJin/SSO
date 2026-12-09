<#
    enable_winrm_remote.ps1

    Run from the SSO server as a domain admin. Scans the USER-PC range only
    (10.3.101.51 - 10.3.101.254), finds online Windows PCs where WinRM (5985)
    is closed, and enables WinRM on them via WMI.

    Every other IP is critical and is never contacted: the range check runs
    again immediately before each remote action.

    Usage:
        powershell -ExecutionPolicy Bypass -File enable_winrm_remote.ps1
        powershell -ExecutionPolicy Bypass -File enable_winrm_remote.ps1 -WhatIf   # scan only
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [PSCredential]$Credential,
    # Use the same domain admin account the SSO backend uses
    # (env vars -> sso_be/.env -> ldapcode.py defaults). Never printed.
    [switch]$UseBackendCredential,
    # Only these user-PC IPs instead of sweeping the whole range
    [string[]]$Target
)

function Get-BackendCredential {
    $beDir = Split-Path $PSScriptRoot -Parent
    $vals = @{ SSO_LDAP_ADMIN_USER = $env:SSO_LDAP_ADMIN_USER; SSO_LDAP_ADMIN_PASSWORD = $env:SSO_LDAP_ADMIN_PASSWORD }
    $envFile = Join-Path $beDir '.env'
    if (Test-Path $envFile) {
        foreach ($line in Get-Content $envFile) {
            if ($line -match '^\s*(SSO_LDAP_ADMIN_USER|SSO_LDAP_ADMIN_PASSWORD)\s*=\s*(.*)$' -and -not $vals[$Matches[1]]) {
                $vals[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
            }
        }
    }
    $src = Get-Content (Join-Path $beDir 'ldapcode.py') -Raw
    foreach ($k in @($vals.Keys)) {
        if (-not $vals[$k]) {
            $m = [regex]::Match($src, [regex]::Escape($k) + '", "([^"]*)"')
            if ($m.Success) { $vals[$k] = $m.Groups[1].Value -replace '\\\\', '\' }
        }
    }
    if (-not $vals.SSO_LDAP_ADMIN_USER -or -not $vals.SSO_LDAP_ADMIN_PASSWORD) { throw "Backend credential not found" }
    New-Object PSCredential($vals.SSO_LDAP_ADMIN_USER, (ConvertTo-SecureString $vals.SSO_LDAP_ADMIN_PASSWORD -AsPlainText -Force))
}

function Test-UserPcIp([string]$ip) {
    if ($ip -notmatch '^10\.3\.101\.(\d{1,3})$') { return $false }
    $o = [int]$Matches[1]
    return ($o -ge 51 -and $o -le 254)
}

function Test-Port([string]$ip, [int]$port, [int]$ms = 1500) {
    $c = New-Object Net.Sockets.TcpClient
    try { return ($c.ConnectAsync($ip, $port).Wait($ms) -and $c.Connected) }
    catch { return $false }
    finally { $c.Close() }
}

# 1. Find online PCs in the user range
$ips = if ($Target) { $Target -split '[,\s]+' | Where-Object { Test-UserPcIp $_ } } else { 51..254 | ForEach-Object { "10.3.101.$_" } }
$pings = foreach ($ip in $ips) {
    @{ ip = $ip; task = (New-Object Net.NetworkInformation.Ping).SendPingAsync($ip, 1000) }
}
$online = foreach ($p in $pings) {
    try { if ($p.task.Result.Status -eq 'Success') { $p.ip } } catch {}
}
Write-Host "Online user PCs: $(@($online).Count)"

# 2. Keep those with WinRM closed but RPC open (Windows, reachable by WMI)
$targets = foreach ($ip in $online) {
    if (Test-Port $ip 5985) { continue }
    if (-not (Test-Port $ip 135)) { Write-Host "  $ip : no WinRM and no RPC (not Windows?) - skipped"; continue }
    $ip
}
Write-Host "Need WinRM: $(@($targets).Count) -> $($targets -join ', ')"
if (-not $targets) { return }

if (-not $Credential -and $UseBackendCredential) {
    $Credential = Get-BackendCredential
    Write-Host "Using backend account: $($Credential.UserName)"
}
if (-not $Credential -and -not $WhatIfPreference) {
    $Credential = Get-Credential -Message "Domain admin (e.g. erldc\ssoadmin)"
}

$cmd = 'cmd /c "sc config WinRM start= auto & net start WinRM & winrm quickconfig -quiet -force & ' +
       'powershell -NoProfile -ExecutionPolicy Bypass -Command Enable-PSRemoting -Force -SkipNetworkProfileCheck; ' +
       'Set-NetFirewallRule -Name WINRM-HTTP-In-TCP -Enabled True"'

# 3. Enable WinRM, re-checking the range right before acting
foreach ($ip in $targets) {
    if (-not (Test-UserPcIp $ip)) { Write-Warning "$ip is outside the user range - SKIPPED"; continue }
    if (-not $PSCmdlet.ShouldProcess($ip, "Enable WinRM")) { continue }
    try {
        $r = Invoke-WmiMethod -ComputerName $ip -Credential $Credential -Class Win32_Process `
                              -Name Create -ArgumentList $cmd -ErrorAction Stop
        Write-Host "  $ip : launched (ReturnValue=$($r.ReturnValue))"
    } catch {
        Write-Host "  $ip : FAILED - $($_.Exception.Message.Trim())" -ForegroundColor Red
    }
}

# 4. Verify
Start-Sleep -Seconds 20
Write-Host "`nVerification:"
foreach ($ip in $targets) {
    $state = if (Test-Port $ip 5985) { 'WinRM OPEN' } else { 'still closed' }
    Write-Host "  $ip : $state"
}
