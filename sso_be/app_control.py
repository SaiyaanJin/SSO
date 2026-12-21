"""Windows application control (WDAC / App Control for Business) on user PCs.

Run on the SSO server as an administrator:

    python app_control.py build                 make the audit policy
    python app_control.py audit  PC [PC ...]    put it on these PCs (blocks nothing)
    python app_control.py status PC [PC ...]    is it active there?
    python app_control.py report PC [PC ...]    list what would have been blocked (CSV in exports/)
    python app_control.py remove PC [PC ...]    take it off again

`all` instead of PC names means every user PC that was online at the last
status check. Servers and critical PCs are always refused.

This is the first of two stages. The policy trusts Windows, Microsoft-signed
software and certified drivers, and runs in AUDIT mode: Windows writes down what
it would have blocked, but blocks nothing. The reports give the list of other
publishers to trust. Only after that can a blocking policy be made without
stopping people's work; this tool refuses to send out a policy that blocks.

It is not reachable from the admin console on purpose, so a stolen admin login
cannot switch it off.
"""

import base64
import csv
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "exports", "app_control")
POLICY_ID = "{7C1E5B0A-3D52-4E6B-9B0E-5A6D1F0E1C51}"
POLICY_NAME = "ERLDC user PCs (audit)"
XML, BINARY = os.path.join(OUT, "audit_policy.xml"), os.path.join(OUT, POLICY_ID + ".cip")

_BUILD = r"""
$ErrorActionPreference = 'Stop'
Copy-Item "$env:WINDIR\schemas\CodeIntegrity\ExamplePolicies\AllowMicrosoft.xml" $env:AC_XML -Force
Set-ItemProperty $env:AC_XML IsReadOnly $false
[xml]$x = Get-Content $env:AC_XML -Raw
$x.SiPolicy.PolicyID = $env:AC_ID; $x.SiPolicy.BasePolicyID = $env:AC_ID
$x.Save($env:AC_XML)
Set-CIPolicyIdInfo -FilePath $env:AC_XML -PolicyName $env:AC_NAME -PolicyId (Get-Date -Format yyyy-MM-dd)
Set-RuleOption -FilePath $env:AC_XML -Option 0     # programs, not only drivers
Set-RuleOption -FilePath $env:AC_XML -Option 3     # audit: block nothing
Set-RuleOption -FilePath $env:AC_XML -Option 6     # needs no signature of its own
Set-RuleOption -FilePath $env:AC_XML -Option 11    # leave PowerShell scripts alone
Set-RuleOption -FilePath $env:AC_XML -Option 16    # update without a restart
ConvertFrom-CIPolicy -XmlFilePath $env:AC_XML -BinaryFilePath $env:AC_BIN | Out-Null
"""

_DEPLOY = r"""
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Version.Build -lt 18362) { throw 'Windows is too old (1903 or later is needed)' }
$dst = "$env:WINDIR\System32\CodeIntegrity\CiPolicies\Active\__ID__.cip"
$log = Get-WinEvent -ListLog 'Microsoft-Windows-CodeIntegrity/Operational'
if ($log.MaximumSizeInBytes -lt 32MB) { $log.MaximumSizeInBytes = 32MB; $log.SaveChanges() }
$tmp = "$env:WINDIR\Temp\__ID__.cip"
[IO.File]::WriteAllBytes($tmp, [Convert]::FromBase64String('__DATA__'))
if (Test-Path "$env:WINDIR\System32\CiTool.exe") {
    $o = & "$env:WINDIR\System32\CiTool.exe" --update-policy $tmp -json
    $code = $LASTEXITCODE
    Remove-Item $tmp -Force
    if ($code -ne 0) { throw "CiTool returned ${code}: $o" }
    'active now'
} else {
    Move-Item $tmp $dst -Force
    'copied; active after the next restart'
}
"""

_STATUS = r"""
$p = "$env:WINDIR\System32\CodeIntegrity\CiPolicies\Active\__ID__.cip"
if (-not (Test-Path $p)) { 'not installed'; return }
if (Test-Path "$env:WINDIR\System32\CiTool.exe") {
    $me = ((& "$env:WINDIR\System32\CiTool.exe" --list-policies -json) -join "`n" | ConvertFrom-Json).Policies |
        Where-Object { "{$($_.PolicyID)}" -eq '__ID__' }
    if ($me.IsEnforced) { "active: $($me.FriendlyName), options: $($me.PolicyOptions -join ', ')" } else { 'installed, not active' }
} else { 'installed' }
"""

_REMOVE = r"""
$ErrorActionPreference = 'Stop'
$p = "$env:WINDIR\System32\CodeIntegrity\CiPolicies\Active\__ID__.cip"
if (-not (Test-Path $p)) { 'was not installed'; return }
if (Test-Path "$env:WINDIR\System32\CiTool.exe") {
    $o = & "$env:WINDIR\System32\CiTool.exe" --remove-policy '__ID__' -json
    if ($LASTEXITCODE -ne 0) { throw "CiTool returned ${LASTEXITCODE}: $o" }
}
if (Test-Path $p) { Remove-Item $p -Force }
'removed'
"""

# 3076: would have been blocked. 3089 with the same ActivityId: one event per
# signature on the file. Windows often logs a placeholder "Unknown" signature
# next to the real one, so every real signer is kept, not just the first.
_REPORT = r"""
$found = @{}; $signer = @{}; $issuer = @{}
Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-CodeIntegrity/Operational'; Id = 3076, 3089 } -ErrorAction SilentlyContinue |
ForEach-Object {
    $d = @{}; foreach ($n in ([xml]$_.ToXml()).Event.EventData.Data) { $d[$n.Name] = $n.'#text' }
    $a = "$($_.ActivityId)"
    if ($_.Id -eq 3089) {
        if ($d['PublisherName'] -and $d['PublisherName'] -ne 'Unknown') {
            if (-not $signer[$a]) { $signer[$a] = New-Object System.Collections.Generic.List[string]; $issuer[$a] = New-Object System.Collections.Generic.List[string] }
            if (-not $signer[$a].Contains($d['PublisherName'])) { $signer[$a].Add($d['PublisherName']) }
            if ($d['IssuerName'] -and $d['IssuerName'] -ne 'Unknown' -and -not $issuer[$a].Contains($d['IssuerName'])) { $issuer[$a].Add($d['IssuerName']) }
        }
    } elseif ($d['PolicyName'] -eq '__NAME__') {
        $k = "$($d['File Name'])|$($d['SHA256 Hash'])"
        if ($found[$k]) { $found[$k].times++; $found[$k].activities += $a }
        else { $found[$k] = [PSCustomObject]@{ file = $d['File Name']; product = $d['ProductName']; version = $d['FileVersion']
            startedBy = $d['Process Name']; sha256 = $d['SHA256 Hash']; last = $_.TimeCreated.ToString('s'); times = 1
            activities = @($a); publisher = ''; issuer = '' } }
    }
}
foreach ($f in $found.Values) {
    $p = @(); $i = @()
    foreach ($a in $f.activities) { if ($signer[$a]) { $p += $signer[$a]; $i += $issuer[$a] } }
    $p = @($p | Select-Object -Unique); $i = @($i | Select-Object -Unique)
    $f.publisher = if ($p.Count) { $p -join '; ' } else { 'Unsigned' }
    $f.issuer = $i -join '; '
    $f.PSObject.Properties.Remove('activities')
}
ConvertTo-Json @($found.Values) -Compress -Depth 3
"""


def build():
    os.makedirs(OUT, exist_ok=True)
    env = {**os.environ, "AC_XML": XML, "AC_BIN": BINARY, "AC_ID": POLICY_ID, "AC_NAME": POLICY_NAME}
    done = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", _BUILD],
                          capture_output=True, text=True, env=env, timeout=300)
    if done.returncode or not os.path.exists(BINARY):
        sys.exit(f"The policy could not be made: {done.stderr.strip()}")
    print(f"Made {BINARY}")


def _is_audit_policy():
    with open(XML, encoding="utf-8-sig") as f:
        return "Enabled:Audit Mode" in f.read()


def _targets(names):
    import ldapcode
    if [n.lower() for n in names] == ["all"]:
        saved = (ldapcode._load_saved_status() or {}).get("computers", [])
        names = [c["Emp_id"] for c in saved if c.get("Online") and ldapcode._is_user_pc_ip(c.get("IP"))]
    for name in names:
        host = ldapcode._resolve_dns_for_computer(name)
        reason = ldapcode._critical_pc_reason(host) if host else "not found in Active Directory"
        yield name.rstrip("$"), host, reason


def run(command, names):
    import ldapcode
    if command == "audit":
        if not os.path.exists(BINARY):
            sys.exit("Run 'build' first")
        if not _is_audit_policy():
            sys.exit("Refused: the policy is not in audit mode and would block programs")
        with open(BINARY, "rb") as f:
            script = _DEPLOY.replace("__DATA__", base64.b64encode(f.read()).decode("ascii"))
    else:
        script = {"status": _STATUS, "remove": _REMOVE, "report": _REPORT}[command]
    script = script.replace("__ID__", POLICY_ID).replace("__NAME__", POLICY_NAME)

    rows, failed = [], 0
    for name, host, reason in _targets(names):
        ok, out, err = (False, "", reason) if reason else ldapcode._execute_remote(host, script, 300)
        if ok and command == "report":
            items = json.loads(out or "[]")
            rows += [{"pc": name, **i} for i in items]
            out = f"{len(items)} different files would have been blocked"
        failed += not ok
        print(f"{name}: {out if ok else 'FAILED: ' + (err or out)}")
    if command == "report" and rows:
        path = os.path.join(OUT, f"would_block_{time.strftime('%Y-%m-%d_%H%M')}.csv")
        with open(path, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.DictWriter(f, ["pc", "publisher", "issuer", "product", "version", "file", "startedBy", "times",
                                        "last", "sha256"], extrasaction="ignore")
            writer.writeheader()
            writer.writerows(sorted(rows, key=lambda r: (r["publisher"] or "", r["file"] or "", r["pc"])))
        print(f"Saved {path}")
    return 1 if failed else 0


if __name__ == "__main__":
    command, names = (sys.argv[1] if len(sys.argv) > 1 else ""), sys.argv[2:]
    if command == "build" and not names:
        build()
    elif command in ("audit", "status", "report", "remove") and names:
        sys.exit(run(command, names))
    else:
        sys.exit(__doc__)
