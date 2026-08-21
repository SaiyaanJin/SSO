<#
    install_software.ps1
    
    Silently install software on the local machine.
    Called remotely by the SSO backend via PSRP.
    
    Parameters:
      -InstallerPath   Full local path to the installer file
      -InstallerType   "msi" or "exe"
      -SilentArgs      Custom silent install arguments (optional)
#>
param(
    [Parameter(Mandatory=$true)]
    [string]$InstallerPath,
    
    [Parameter(Mandatory=$true)]
    [ValidateSet("msi","exe")]
    [string]$InstallerType,
    
    [string]$SilentArgs = ""
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $InstallerPath)) {
    Write-Error "Installer not found: $InstallerPath"
    exit 1
}

try {
    if ($InstallerType -eq "msi") {
        # Default MSI silent args if none provided
        if ([string]::IsNullOrWhiteSpace($SilentArgs)) {
            $SilentArgs = "/qn /norestart"
        }
        $proc = Start-Process -FilePath "msiexec.exe" `
            -ArgumentList "/i `"$InstallerPath`" $SilentArgs" `
            -Wait -PassThru -NoNewWindow
    } else {
        # Default EXE silent args if none provided
        if ([string]::IsNullOrWhiteSpace($SilentArgs)) {
            $SilentArgs = "/S /silent /quiet /norestart"
        }
        $proc = Start-Process -FilePath $InstallerPath `
            -ArgumentList $SilentArgs `
            -Wait -PassThru -NoNewWindow
    }
    
    if ($proc.ExitCode -eq 0 -or $proc.ExitCode -eq 3010) {
        Write-Output "SUCCESS: Installation completed (exit code: $($proc.ExitCode))"
        if ($proc.ExitCode -eq 3010) {
            Write-Output "NOTE: A reboot is required to complete the installation."
        }
    } else {
        Write-Error "Installation failed with exit code: $($proc.ExitCode)"
        exit $proc.ExitCode
    }
} catch {
    Write-Error "Installation error: $_"
    exit 1
} finally {
    # Clean up the installer from temp
    if (Test-Path $InstallerPath) {
        Remove-Item $InstallerPath -Force -ErrorAction SilentlyContinue
    }
}
