<#
    Deploy-PSWindowsUpdate.ps1
    
    Deploy this via GPO Startup Script to ensure PSWindowsUpdate module
    is installed on all target PCs for centralized patch management.
#>

# Ensure NuGet provider is present
$nuget = Get-PackageProvider -Name NuGet -ErrorAction SilentlyContinue
if (-not $nuget -or $nuget.Version -lt [Version]"2.8.5.201") {
    Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Force -Scope AllUsers
}

# Install PSWindowsUpdate if not already present
if (-not (Get-Module -ListAvailable -Name PSWindowsUpdate)) {
    Install-Module -Name PSWindowsUpdate -Force -Scope AllUsers -Confirm:$false -AllowClobber
    Write-Host "PSWindowsUpdate installed on $(hostname)"
} else {
    Write-Host "PSWindowsUpdate already present on $(hostname)"
}
