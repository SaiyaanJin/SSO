"""Two-person approval for software installs.

Nothing here touches a PC. This module keeps the records (which installer files
may be used, which installs were asked for and approved), issues the emailed
codes, and checks an uploaded file: publisher signature and virus scan.

Rules enforced here, whatever the web page sends:
  * an installer is locked until an approver other than its uploader releases
    it, and the release is for that exact content (SHA-256), not for a name;
  * an install runs once, after an approver other than the requester approved
    that exact file, switches and list of PCs;
  * every one of these steps needs a password and a code emailed to the person,
    and the code works only for the step it was issued for.
"""

import errno
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import sqlite3
import subprocess
import threading
import time
import uuid
from contextlib import closing

logger = logging.getLogger("sso_backend")

CODE_SECONDS = 600
CODE_ATTEMPTS = 5
CODE_COOLDOWN_SECONDS = 30
LOCK_FAILURES = 5
LOCK_SECONDS = 900
REQUEST_SECONDS = 24 * 3600


class Refused(Exception):
    """A step that is not allowed; the text is shown to the user."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def parse_approvers(text):
    """{"id": "email"} from "id=email,id=email". The addresses are fixed here
    on purpose: an attacker who can edit Active Directory through the console
    must not be able to send an approver's codes to another mailbox."""
    found = {}
    for part in (text or "").split(","):
        user, _, email = part.partition("=")
        if user.strip() and "@" in email:
            found[user.strip().lower()] = email.strip()
    return found


# ── Emailed codes ─────────────────────────────────────────────────────────

class StepUp:
    """One-time codes. Each belongs to one person, one login session and one
    action, which is kept on the server: confirming runs exactly what the
    email described. In memory only, so a restart cancels open codes."""

    def __init__(self):
        self._lock = threading.Lock()
        self._open = {}
        self._failures = {}

    def check_locked(self, user):
        with self._lock:
            recent = [t for t in self._failures.get(user, []) if time.time() - t < LOCK_SECONDS]
            self._failures[user] = recent
            if len(recent) >= LOCK_FAILURES:
                wait = int((recent[0] + LOCK_SECONDS - time.time()) // 60) + 1
                raise Refused(f"Too many wrong passwords or codes. Try again in {wait} minutes.", 429)

    def failed(self, user):
        """Note a wrong password or code. True when this one locks the user."""
        with self._lock:
            entries = self._failures.setdefault(user, [])
            entries.append(time.time())
            return len(entries) == LOCK_FAILURES

    def start(self, user, sid, action):
        now = time.time()
        with self._lock:
            self._open = {k: c for k, c in self._open.items() if c["expires"] > now}
            mine = [k for k, c in self._open.items() if c["user"] == user]
            for key in mine:
                if now - self._open[key]["created"] < CODE_COOLDOWN_SECONDS:
                    raise Refused("A code was sent a moment ago. Wait 30 seconds before asking for another.", 429)
                del self._open[key]  # only the newest code works
            challenge, code = uuid.uuid4().hex, f"{secrets.randbelow(1_000_000):06d}"
            self._open[challenge] = {"user": user, "sid": sid, "action": action, "code": code,
                                     "created": now, "expires": now + CODE_SECONDS, "attempts": 0}
            return challenge, code

    def cancel(self, challenge):
        with self._lock:
            self._open.pop(challenge, None)

    def confirm(self, challenge, user, sid, code):
        """The action this code was issued for, or Refused (401 = wrong code)."""
        with self._lock:
            entry = self._open.get(challenge)
            if not entry or entry["user"] != user or entry["sid"] != sid or entry["expires"] <= time.time():
                raise Refused("This code has expired. Start again.", 410)
            if not hmac.compare_digest(entry["code"].encode(), code.encode("utf-8", "replace")):
                entry["attempts"] += 1
                left = CODE_ATTEMPTS - entry["attempts"]
                if left <= 0:
                    del self._open[challenge]
                raise Refused(f"Wrong code. {left} attempt(s) left." if left > 0
                              else "Wrong code. Start again to get a new one.", 401)
            del self._open[challenge]
            self._failures.pop(user, None)
            return entry["action"]


# ── Records ───────────────────────────────────────────────────────────────

class ApprovalStore:
    """Installer files and install requests (SQLite)."""

    def __init__(self, path):
        self.path = path
        self._lock = threading.Lock()
        with self._lock, closing(self._connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS files (
                    name TEXT PRIMARY KEY COLLATE NOCASE, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
                    mtime REAL NOT NULL, status TEXT NOT NULL, checks TEXT NOT NULL,
                    uploaded_by TEXT NOT NULL, uploaded_name TEXT NOT NULL, uploaded_at REAL NOT NULL,
                    decided_by TEXT, decided_name TEXT, decided_at REAL, note TEXT);
                CREATE TABLE IF NOT EXISTS requests (
                    id TEXT PRIMARY KEY, file_name TEXT NOT NULL, sha256 TEXT NOT NULL,
                    silent_args TEXT NOT NULL, reason TEXT NOT NULL, pcs TEXT NOT NULL,
                    status TEXT NOT NULL, requested_by TEXT NOT NULL, requested_name TEXT NOT NULL,
                    requested_at REAL NOT NULL, decided_by TEXT, decided_name TEXT, decided_at REAL,
                    note TEXT, finished_at REAL, results TEXT NOT NULL);
            """)

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        return db

    @staticmethod
    def _dict(row):
        if row is None:
            return None
        out = dict(row)
        for key in ("checks", "pcs", "results"):
            if key in out:
                out[key] = json.loads(out[key])
        return out

    def _query(self, sql, args=()):
        with self._lock, closing(self._connect()) as db, db:
            return [self._dict(r) for r in db.execute(sql, args).fetchall()]

    def _change(self, sql, args):
        with self._lock, closing(self._connect()) as db, db:
            return db.execute(sql, args).rowcount

    # files: checking -> pending | refused; pending -> approved | rejected
    def files(self):
        return {f["name"].lower(): f for f in self._query("SELECT * FROM files")}

    def file(self, name):
        return next(iter(self._query("SELECT * FROM files WHERE name = ?", (name,))), None)

    def add_file(self, name, size, mtime, user="", person=""):
        self._change("INSERT OR REPLACE INTO files (name, sha256, size, mtime, status, checks, uploaded_by, "
                     "uploaded_name, uploaded_at) VALUES (?, '', ?, ?, 'checking', '{}', ?, ?, ?)",
                     (name, size, mtime, user, person, time.time()))

    def file_checked(self, name, sha256, ok, checks):
        self._change("UPDATE files SET sha256 = ?, status = ?, checks = ? WHERE name = ? AND status = 'checking'",
                     (sha256, "pending" if ok else "refused", json.dumps(checks), name))

    def decide_file(self, name, sha256, approved, user, person, note=""):
        done = self._change(
            "UPDATE files SET status = ?, decided_by = ?, decided_name = ?, decided_at = ?, note = ? "
            "WHERE name = ? AND sha256 = ? AND status = 'pending' AND lower(uploaded_by) != lower(?)",
            ("approved" if approved else "rejected", user, person, time.time(), note, name, sha256, user))
        if not done:
            raise Refused("This file is no longer waiting for your approval. Refresh the list.", 409)

    def remove_file(self, name):
        self._change("DELETE FROM files WHERE name = ?", (name,))

    # requests: pending -> running | rejected | cancelled | expired; running -> done | interrupted
    def requests(self, limit=100):
        self._change("UPDATE requests SET status = 'expired' WHERE status = 'pending' AND requested_at < ?",
                     (time.time() - REQUEST_SECONDS,))
        return self._query("SELECT * FROM requests ORDER BY requested_at DESC LIMIT ?", (limit,))

    def request(self, request_id):
        return next(iter(self._query("SELECT * FROM requests WHERE id = ?", (request_id,))), None)

    def open_requests_for(self, name):
        return self._query("SELECT * FROM requests WHERE file_name = ? COLLATE NOCASE AND "
                           "(status = 'running' OR (status = 'pending' AND requested_at >= ?))",
                           (name, time.time() - REQUEST_SECONDS))

    def add_request(self, file_name, sha256, silent_args, reason, pcs, user, person):
        request_id = uuid.uuid4().hex[:12]
        self._change("INSERT INTO requests (id, file_name, sha256, silent_args, reason, pcs, status, requested_by, "
                     "requested_name, requested_at, results) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, '[]')",
                     (request_id, file_name, sha256, silent_args, reason, json.dumps(pcs), user, person, time.time()))
        return self.request(request_id)

    def decide_request(self, request_id, status, user, person, note=""):
        """Move a pending request on. The requester can only cancel; everyone
        else can only approve ('running') or reject."""
        own = "=" if status == "cancelled" else "!="
        done = self._change(
            "UPDATE requests SET status = ?, decided_by = ?, decided_name = ?, decided_at = ?, note = ? "
            f"WHERE id = ? AND status = 'pending' AND requested_at >= ? AND lower(requested_by) {own} lower(?)",
            (status, user, person, time.time(), note, request_id, time.time() - REQUEST_SECONDS, user))
        if not done:
            raise Refused("This request is no longer waiting for you. Refresh the list.", 409)
        return self.request(request_id)

    def set_results(self, request_id, results, finished=False):
        self._change("UPDATE requests SET results = ?, status = ?, finished_at = ? WHERE id = ?",
                     (json.dumps(results), "done" if finished else "running",
                      time.time() if finished else None, request_id))

    def recover(self):
        """After a restart: an install that was running is not tracked any more."""
        self._change("UPDATE requests SET status = 'interrupted', finished_at = ? WHERE status = 'running'",
                     (time.time(),))


# ── File checks ───────────────────────────────────────────────────────────

_SIGNATURE_PS = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$s = Get-AuthenticodeSignature -LiteralPath $env:SSO_CHECK_FILE
$v = (Get-Item -LiteralPath $env:SSO_CHECK_FILE).VersionInfo
$c = $s.SignerCertificate
$revoked = $false
if ($c) {
    $chain = New-Object Security.Cryptography.X509Certificates.X509Chain
    $chain.ChainPolicy.RevocationMode = 'Online'
    $chain.ChainPolicy.RevocationFlag = 'ExcludeRoot'
    $chain.ChainPolicy.UrlRetrievalTimeout = [TimeSpan]::FromSeconds(10)
    [void]$chain.Build($c)
    $revoked = @($chain.ChainStatus | Where-Object { $_.Status -eq 'Revoked' }).Count -gt 0
}
[PSCustomObject]@{
    status = [string]$s.Status; detail = [string]$s.StatusMessage; revoked = $revoked
    publisher = $(if ($c) { $c.GetNameInfo('SimpleName', $false) })
    issuer = $(if ($c) { $c.GetNameInfo('SimpleName', $true) })
    thumbprint = $(if ($c) { $c.Thumbprint })
    product = ([string]$v.ProductName).Trim(); version = ([string]$v.ProductVersion).Trim()
} | ConvertTo-Json -Compress
"""


def check_signature(path):
    """Publisher signature as Windows judges it. {"ok", "text", "publisher", ...}"""
    try:
        done = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", _SIGNATURE_PS],
            capture_output=True, timeout=300, env={**os.environ, "SSO_CHECK_FILE": path},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        out = done.stdout.decode("utf-8", "replace")
        info = json.loads(out[out.index("{"):])
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        logger.error("Signature check of %s failed: %s", path, exc)
        return {"ok": False, "text": "The publisher signature could not be checked"}
    # PowerShell writes a missing value as {}
    info = {k: "" if v in (None, {}) else v for k, v in info.items()}
    signed = info["status"] == "Valid" and not info["revoked"]
    info["ok"] = signed
    if signed:
        info["text"] = f"Signed by {info['publisher']}"
    elif info["revoked"]:
        info["text"] = f"The certificate of {info['publisher']} was revoked"
    elif info["status"] == "NotSigned":
        info["text"] = "Not signed by any publisher"
    elif info["status"] == "HashMismatch":
        info["text"] = "The file was changed after the publisher signed it"
    else:
        info["text"] = f"The signature is not valid: {info['detail']}"
    return info


# The standard harmless antivirus test file, in two halves so that this source
# file is not taken for it.
_EICAR = (r"X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-", "STANDARD-ANTIVIRUS-TEST-FILE!$H+H*")


def _read_hash(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def antivirus_awake(folder, wait=20):
    """True if the server's antivirus removes or blocks a harmless test virus."""
    path = os.path.join(folder, f"SSO_antivirus_selftest_{uuid.uuid4().hex[:8]}.com")
    try:
        with open(path, "w", encoding="ascii") as f:
            f.write("".join(_EICAR))
        deadline = time.time() + wait
        while time.time() < deadline:
            time.sleep(1)
            _read_hash(path)
        return False
    except OSError as exc:
        return exc.errno != errno.ENOSPC
    finally:
        try:
            os.remove(path)
        except OSError:
            pass


def check_file(path, allow_unsigned=False, settle=5):
    """(sha256, ok, checks) for an uploaded installer. Anything that cannot be
    checked counts as refused."""
    checks = {}
    folder = os.path.dirname(path)
    sha256 = ""
    if not antivirus_awake(folder):
        checks["virus"] = {"ok": False, "text": "The server's antivirus did not react to a test file, so this "
                                                "installer could not be scanned"}
    else:
        try:
            # Opening the file makes the antivirus scan it; it may also act a
            # few seconds after the file was written.
            sha256 = _read_hash(path)
            time.sleep(settle)
            if _read_hash(path) != sha256:
                raise OSError("changed during the check")
            checks["virus"] = {"ok": True, "text": "No virus found"}
        except OSError as exc:
            logger.warning("Antivirus blocked or removed %s: %s", path, exc)
            checks["virus"] = {"ok": False, "infected": True,
                               "text": "The server's antivirus blocked or removed this file"}
    if checks["virus"]["ok"]:
        checks["signature"] = check_signature(path)
        if not checks["signature"]["ok"] and allow_unsigned and checks["signature"].get("status") == "NotSigned":
            checks["signature"]["unsigned_allowed"] = True
    ok = checks["virus"]["ok"] and (checks["signature"]["ok"] or checks["signature"].get("unsigned_allowed", False))
    return sha256, ok, checks


def clean_text(value, limit):
    """One line of user text without control characters."""
    return re.sub(r"[\x00-\x1f\x7f  ‪-‮⁦-⁩]+", " ", str(value or "")).strip()[:limit]
