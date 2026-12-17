<#
    enable_winrm_remote.ps1

    Run from the SSO server as a domain admin. Scans the USER-PC range only
    (10.3.101.51 - 10.3.101.254), finds online Windows PCs where WinRM (5985)
    is closed, and enables WinRM on them via WMI.

    Every other IP is critical and is never contacted: the range check runs
    again immediately before each remote action. PCs that do not report
    themselves as members of the domain are skipped, so the admin credential
    is not sent to them.

    Runs daily as the scheduled task SSO_EnableWinRM (log: sso_be/logs).

    Usage:
        powershell -ExecutionPolicy Bypass -File enable_winrm_remote.ps1
        powershell -ExecutionPolicy Bypass -File enable_winrm_remote.ps1 -WhatIf   # scan only
#>
[CmdletBinding(SupportsShouldProcess)]
param(
    [PSCredential]$Credential,
    # Use the same domain admin account the SSO backend uses
    # (env vars -> sso_be/.env; only the user name has a default in ldapcode.py). Never printed.
    [switch]$UseBackendCredential,
    # Only these user-PC IPs instead of sweeping the whole range
    [string[]]$Target,
    # Only PCs that report this AD domain are touched
    [string]$DomainDns = 'erldc.net',
    # Append all output to this file (used by the scheduled task)
    [string]$LogFile
)

if ($LogFile) {
    New-Item -ItemType Directory -Force (Split-Path $LogFile -Parent) -WhatIf:$false | Out-Null
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) {
        Move-Item $LogFile "$LogFile.old" -Force -WhatIf:$false
    }
    Start-Transcript -Path $LogFile -Append -WhatIf:$false | Out-Null
}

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

# Ask a Windows PC for its name and domain through the NTLM challenge of an
# anonymous RPC bind (port 135). No credential is sent. $null if no answer.
function Get-PcIdentity([string]$ip) {
    $c = New-Object Net.Sockets.TcpClient
    try {
        if (-not $c.ConnectAsync($ip, 135).Wait(3000)) { return $null }
        $ntlm = [byte[]]([Text.Encoding]::ASCII.GetBytes("NTLMSSP`0") + [BitConverter]::GetBytes([uint32]1) +
                [BitConverter]::GetBytes([uint32]2726855175) + (New-Object byte[] 16) + [byte[]](10, 0, 0x61, 0x4A, 0, 0, 0, 15))
        $body = [byte[]]([byte[]](0xB8, 0x10, 0xB8, 0x10, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0) +
                ([guid]'e1af8308-5d1f-11c9-91a4-08002b14a0fa').ToByteArray() + [byte[]](3, 0, 0, 0) +
                ([guid]'8a885d04-1ceb-11c9-9fe8-08002b104860').ToByteArray() + [byte[]](2, 0, 0, 0) +
                [byte[]](10, 2, 0, 0, 1, 0, 0, 0) + $ntlm)
        $pkt = [byte[]]([byte[]](5, 0, 11, 3, 0x10, 0, 0, 0) + [BitConverter]::GetBytes([uint16](16 + $body.Length)) +
               [BitConverter]::GetBytes([uint16]$ntlm.Length) + [byte[]](1, 0, 0, 0) + $body)
        $st = $c.GetStream(); $st.ReadTimeout = 4000
        $st.Write($pkt, 0, $pkt.Length)
        $buf = New-Object byte[] 8192
        $n = $st.Read($buf, 0, $buf.Length)
        $m = [Text.Encoding]::GetEncoding(28591).GetString($buf, 0, $n).IndexOf("NTLMSSP`0", [StringComparison]::Ordinal)
        if ($m -lt 0) { return $null }
        $i = $m + [BitConverter]::ToUInt32($buf, $m + 44)
        $end = $i + [BitConverter]::ToUInt16($buf, $m + 40)
        $id = @{}
        while ($i + 4 -le $end) {
            $type = [BitConverter]::ToUInt16($buf, $i); $len = [BitConverter]::ToUInt16($buf, $i + 2)
            if ($type -eq 0) { break }
            $id[[int]$type] = [Text.Encoding]::Unicode.GetString($buf, $i + 4, $len)
            $i += 4 + $len
        }
        [pscustomobject]@{ Name = $id[1]; Domain = $id[4] }
    } catch { return $null }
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
    $id = Get-PcIdentity $ip
    if (-not $id -or $id.Domain -ne $DomainDns) {
        Write-Host "  $ip : $(if ($id) { "$($id.Name) is not in $DomainDns" } else { 'could not confirm domain membership' }) - skipped"
        continue
    }
    Write-Host "  $ip : $($id.Name) needs WinRM"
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

if ($WhatIfPreference) { return }

# 4. Verify
Start-Sleep -Seconds 20
Write-Host "`nVerification:"
foreach ($ip in $targets) {
    $state = if (Test-Port $ip 5985) { 'WinRM OPEN' } else { 'still closed' }
    Write-Host "  $ip : $state"
}
