<# 
    Enable-WinRM-Targets.ps1
    
    Deploy this via GPO Startup Script or run manually on each target PC.
    Enables WinRM and PowerShell Remoting so the SSO Admin Console
    can perform remote operations (shutdown, software install, patching).
#>

# Enable WinRM service
Set-Service -Name WinRM -StartupType Automatic
Start-Service WinRM

# Enable PS Remoting (skip network profile check for domain PCs)
Enable-PSRemoting -Force -SkipNetworkProfileCheck -ErrorAction SilentlyContinue

# Allow remote management through firewall
Set-NetFirewallRule -Name "WINRM-HTTP-In-TCP" -Enabled True -ErrorAction SilentlyContinue
Set-NetFirewallRule -Name "WINRM-HTTP-In-TCP-PUBLIC" -Enabled True -ErrorAction SilentlyContinue

# Configure WinRM
winrm set winrm/config/service '@{AllowUnencrypted="false"}'
winrm set winrm/config/service/auth '@{Kerberos="true"}'
winrm set winrm/config/service/auth '@{Negotiate="true"}'

Write-Host "WinRM enabled and configured on $(hostname)"
