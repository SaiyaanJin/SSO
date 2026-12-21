"""IT Department Leave Management module for the ERLDC SSO Portal.

Self-contained Flask Blueprint with its own SQLite-backed store
(``workspace_data/leave_management.db``). Registered onto the shared Flask
app defined in ldapcode.py via ``register_leave_routes``, following the same
dependency-injection shape as ``conference_booking.register_conference_routes``:

- ``app``                   the shared Flask instance to attach routes to
- ``require_login_token``   the existing SSO auth decorator (sets
                             ``request.sso_user`` from the session JWT)
- ``get_employee_directory`` callable returning the cached LDAP employee
                             directory (list of dicts with Name/Emp_id/Mail/
                             Department/Designation)
- ``admin_department``      the AD department name used to seed the initial
                             IT roster (mirrors the IT-admin convention used
                             elsewhere in this backend)

Design decisions worth documenting:

- This module keeps its own roster table (``leave_employees``) instead of
  authorizing every request against ``request.sso_user["Department"]``
  directly. The reason is organizational, not technical: the Reviewing
  Officer/HOD for this module (A. B. Sengupta) is not guaranteed to carry an
  AD department of "Information Technology (IT)" — a real mismatch was found
  between the AD-derived department value and a separate company-wide HR
  spreadsheet used elsewhere in the frontend. Access to every ``/leave/*``
  route is therefore gated on *membership in this table* (``active = 1``),
  which is seeded from the live AD "Information Technology (IT)" roster plus
  two explicitly-matched officer rows, and can be corrected by an HOD/admin
  through the Hierarchy endpoints without a code change or redeploy.
- The reporting hierarchy is data, never a name string compared in business
  logic. Every approval decision reads ``role`` / ``reporting_officer_id`` /
  ``reviewing_officer_id`` off the ``leave_employees`` row for the acting
  employee. The *seed* step is the only place a name is ever matched, and
  only to bootstrap the two officer rows on first run.
- Storage is SQLite (stdlib, no new dependency), matching conference_booking:
  every write is wrapped in ``BEGIN IMMEDIATE`` ... ``COMMIT``/``ROLLBACK`` so
  overlap checks, sequence-number assignment and approval-status transitions
  happen inside one serialized transaction.
- There is no leave-balance/entitlement feature. This organization's real
  leave entitlement rules were never available, and showing a computed
  "days available" number backed by placeholder defaults was actively
  misleading — so balance tracking was removed rather than shipped wrong.
  The dashboard instead surfaces same-day headcount (who's on leave vs.
  available), which is real data derived directly from approved applications.
- The approval workflow only ever *rests* in ``PENDING_REPORTING_OFFICER``,
  ``PENDING_HOD_APPROVAL`` or a terminal status. The "Reporting Officer
  Approved" checkpoint from the product spec's diagram is recorded as an
  audit-log action (so the approval timeline UI can still show it as a
  distinct step) rather than as a status the row rests in, since the row
  moves straight on to the HOD queue in the same request.
- Email is sent via the existing ``mail_config.send_mail`` (Microsoft Graph)
  from a background thread, exactly like conference_booking, so approval
  actions never block on outbound mail latency.
"""

import csv
import datetime as dt
import io
import json
import logging
import os
import re
import shutil
import sqlite3
import threading
import uuid
from functools import wraps
from html import escape as _esc
from urllib.parse import quote

from flask import Blueprint, jsonify, request, send_file

from mail_config import send_mail

logger = logging.getLogger("sso_backend.leave")

# ---------------------------------------------------------------------------
#  Storage
# ---------------------------------------------------------------------------

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "workspace_data")
os.makedirs(DATA_DIR, exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "leave_management.db")
ATTACH_DIR = os.path.join(DATA_DIR, "leave_attachments")
os.makedirs(ATTACH_DIR, exist_ok=True)

ALLOWED_ATTACHMENT_EXTENSIONS = {".pdf", ".jpg", ".jpeg", ".png"}
MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024  # 5 MB

# Base URL of the deployed frontend, used to build the "take me to the
# application" link in outbound emails. Overridable via env for local/staging.
LEAVE_PORTAL_URL = os.getenv("SSO_LEAVE_PORTAL_URL", "https://sso.erldc.in").rstrip("/")

# ---------------------------------------------------------------------------
#  Domain constants
# ---------------------------------------------------------------------------

ROLE_EMPLOYEE = "EMPLOYEE"
ROLE_REPORTING_OFFICER = "REPORTING_OFFICER"
ROLE_HOD = "HOD"

STATUS_PENDING_RO = "PENDING_REPORTING_OFFICER"
STATUS_PENDING_HOD = "PENDING_HOD_APPROVAL"
STATUS_APPROVED = "APPROVED"
STATUS_REJECTED_RO = "REJECTED_BY_REPORTING_OFFICER"
STATUS_REJECTED_HOD = "REJECTED_BY_HOD"
STATUS_RETURNED = "RETURNED"
STATUS_WITHDRAWN = "WITHDRAWN"
STATUS_CANCELLED = "CANCELLED"

OPEN_STATUSES = (STATUS_PENDING_RO, STATUS_PENDING_HOD, STATUS_RETURNED)
OVERLAP_STATUSES = (STATUS_PENDING_RO, STATUS_PENDING_HOD, STATUS_RETURNED, STATUS_APPROVED)
TERMINAL_STATUSES = (STATUS_APPROVED, STATUS_REJECTED_RO, STATUS_REJECTED_HOD, STATUS_WITHDRAWN, STATUS_CANCELLED)

STATUS_LABELS = {
    STATUS_PENDING_RO: "Pending — Reporting Officer",
    STATUS_PENDING_HOD: "Pending — HOD Approval",
    STATUS_APPROVED: "Approved",
    STATUS_REJECTED_RO: "Rejected by Reporting Officer",
    STATUS_REJECTED_HOD: "Rejected by HOD",
    STATUS_RETURNED: "Returned for Correction",
    STATUS_WITHDRAWN: "Withdrawn",
    STATUS_CANCELLED: "Cancelled",
}

DAY_TYPES = ("FULL", "FIRST_HALF", "SECOND_HALF")

# Surnames used only to bootstrap the two officer rows on first run — see
# module docstring. Every runtime authorization decision after that reads
# the `leave_employees` table, never these constants.
HOD_NAME_FRAGMENT = "sengupta"
RO_NAME_FRAGMENT = "tapobrata"
HOD_DISPLAY_NAME = "A. B. Sengupta"
RO_DISPLAY_NAME = "Tapobrata Paul"
HOD_PLACEHOLDER_ID = "HOD-SENGUPTA"
RO_PLACEHOLDER_ID = "RO-TAPOBRATA-PAUL"

DEFAULT_LEAVE_TYPES = [
    # code, name, description, requires_document, max_consecutive_days, sort_order
    ("CL", "Casual Leave", "Short, planned absence for personal reasons.", 0, 10, 1),
    ("EL", "Earned Leave", "Accrued leave for planned, longer absences.", 0, None, 2),
    ("SL", "Sick Leave", "Leave for illness or medical treatment.", 1, None, 3),
    ("RH", "Restricted Holiday", "Optional holiday chosen from the holiday list.", 0, 1, 4),
    ("SPECIAL", "Special Leave", "Leave granted for special/exceptional circumstances.", 0, None, 5),
    ("OTHER", "Other", "Any leave not covered by the categories above.", 0, None, 6),
]

DEFAULT_CONFIG = {
    "exclude_weekends_from_count": "true",
    "exclude_holidays_from_count": "true",
    "allow_backdated_days": "3",
    "high_concentration_threshold": "3",
}

# 16-color, colorblind-considerate palette. Assigned once per employee and
# persisted — never regenerated. See ``_pick_color``.
COLOR_PALETTE = [
    "#2563eb", "#0d9488", "#7e22ce", "#b45309", "#be123c", "#4338ca",
    "#15803d", "#0e7490", "#c2410c", "#a21caf", "#0369a1", "#65a30d",
    "#9333ea", "#ca8a04", "#dc2626", "#0891b2",
]

# Casual Leave: yearly allowance per employee, starting afresh every 1 January.
CL_CODE = "CL"
CL_DAYS_PER_YEAR = 14

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


# ---------------------------------------------------------------------------
#  DB connection / schema
# ---------------------------------------------------------------------------

def _connect():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.isolation_level = None
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def init_db():
    conn = _connect()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("BEGIN")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS leave_employees (
                employee_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT DEFAULT '',
                designation TEXT DEFAULT '',
                ad_department TEXT DEFAULT '',
                role TEXT NOT NULL DEFAULT 'EMPLOYEE',
                reporting_officer_id TEXT,
                reviewing_officer_id TEXT,
                color TEXT NOT NULL DEFAULT '#2563eb',
                active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS leave_types (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                requires_document INTEGER NOT NULL DEFAULT 0,
                max_consecutive_days INTEGER,
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS holidays (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                holiday_date TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                holiday_type TEXT DEFAULT 'General',
                active INTEGER NOT NULL DEFAULT 1
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS leave_config (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS leave_applications (
                id TEXT PRIMARY KEY,
                application_no TEXT UNIQUE NOT NULL,
                employee_id TEXT NOT NULL,
                employee_name TEXT NOT NULL,
                employee_designation TEXT DEFAULT '',
                leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
                from_date TEXT NOT NULL,
                to_date TEXT NOT NULL,
                day_type TEXT NOT NULL DEFAULT 'FULL',
                total_days REAL NOT NULL,
                reason TEXT DEFAULT '',
                contact_number TEXT DEFAULT '',
                contact_address TEXT DEFAULT '',
                status TEXT NOT NULL,
                current_approver_id TEXT,
                current_approver_role TEXT,
                submitted_at TEXT,
                created_at TEXT NOT NULL,
                created_by TEXT NOT NULL,
                updated_at TEXT,
                withdrawn_at TEXT,
                withdrawn_by TEXT,
                close_reason TEXT
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_leaveapp_emp_status ON leave_applications(employee_id, status)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_leaveapp_dates ON leave_applications(from_date, to_date, status)")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS leave_attachments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                leave_application_id TEXT NOT NULL REFERENCES leave_applications(id) ON DELETE CASCADE,
                original_name TEXT NOT NULL,
                stored_name TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                uploaded_at TEXT NOT NULL,
                uploaded_by TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS leave_audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                leave_application_id TEXT NOT NULL,
                actor_id TEXT NOT NULL,
                actor_name TEXT NOT NULL,
                actor_role TEXT NOT NULL,
                action TEXT NOT NULL,
                remarks TEXT DEFAULT '',
                previous_status TEXT,
                new_status TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_auditlog_app ON leave_audit_log(leave_application_id)")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS leave_notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                recipient_employee_id TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                leave_application_id TEXT,
                type TEXT DEFAULT 'info',
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_notif_recipient ON leave_notifications(recipient_employee_id, is_read)")

        for code, name, desc, req_doc, max_days, order in DEFAULT_LEAVE_TYPES:
            conn.execute(
                "INSERT OR IGNORE INTO leave_types (code, name, description, requires_document, max_consecutive_days, sort_order) "
                "VALUES (?,?,?,?,?,?)",
                (code, name, desc, req_doc, max_days, order),
            )
        for key, value in DEFAULT_CONFIG.items():
            conn.execute("INSERT OR IGNORE INTO leave_config (key, value) VALUES (?, ?)", (key, value))

        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
#  Small pure helpers
# ---------------------------------------------------------------------------

def _valid_date(value):
    if not value or not DATE_RE.match(value):
        return False
    try:
        dt.date.fromisoformat(value)
        return True
    except ValueError:
        return False


def _now_iso():
    return dt.datetime.now().isoformat(timespec="seconds")


def _fmt_date_short(date_str):
    try:
        return dt.date.fromisoformat(date_str).strftime("%d %b %Y")
    except ValueError:
        return date_str


def _fmt_date_human(date_str):
    try:
        return dt.date.fromisoformat(date_str).strftime("%A, %d %B %Y")
    except ValueError:
        return date_str


def get_config(conn):
    rows = conn.execute("SELECT key, value FROM leave_config").fetchall()
    raw = {r["key"]: r["value"] for r in rows}
    merged = {**DEFAULT_CONFIG, **raw}
    return {
        "exclude_weekends_from_count": merged["exclude_weekends_from_count"].lower() == "true",
        "exclude_holidays_from_count": merged["exclude_holidays_from_count"].lower() == "true",
        "allow_backdated_days": int(merged["allow_backdated_days"]),
        "high_concentration_threshold": int(merged["high_concentration_threshold"]),
    }


def get_holidays_set(conn):
    rows = conn.execute("SELECT holiday_date FROM holidays WHERE active = 1").fetchall()
    return {r["holiday_date"] for r in rows}


def calculate_leave_days(from_date, to_date, day_type, holidays_set, config):
    """Returns (total_days, error_message). error_message is None on success."""
    try:
        start = dt.date.fromisoformat(from_date)
        end = dt.date.fromisoformat(to_date)
    except ValueError:
        return None, "Invalid date."
    if start > end:
        return None, "From Date cannot be after To Date."
    if day_type not in DAY_TYPES:
        return None, "Invalid day type."
    if day_type in ("FIRST_HALF", "SECOND_HALF"):
        if start != end:
            return None, "Half-day leave must be applied for a single date (From Date and To Date must match)."
        return 0.5, None

    total = 0.0
    cur = start
    while cur <= end:
        is_weekend = cur.weekday() >= 5
        is_holiday = cur.isoformat() in holidays_set
        skip = (config["exclude_weekends_from_count"] and is_weekend) or (
            config["exclude_holidays_from_count"] and is_holiday
        )
        if not skip:
            total += 1.0
        cur += dt.timedelta(days=1)

    if total <= 0:
        total = 1.0  # a single non-working day still consumes the day it was taken on
    return total, None


def is_day_off(day, holidays_set):
    return day.weekday() >= 5 or day.isoformat() in holidays_set


def cl_days_by_year(from_date, to_date, day_type, holidays_set):
    """Casual Leave days as {year: days}. Weekends and holidays never count."""
    days = {}
    cur, end = dt.date.fromisoformat(from_date), dt.date.fromisoformat(to_date)
    while cur <= end:
        if not is_day_off(cur, holidays_set):
            days[cur.year] = days.get(cur.year, 0) + (1.0 if day_type == "FULL" else 0.5)
        cur += dt.timedelta(days=1)
    return days


def get_cl_balance(conn, employee_id, year, holidays_set, exclude_id=None):
    """Casual Leave of one calendar year. Open applications hold their days."""
    rows = conn.execute(
        "SELECT la.id, la.from_date, la.to_date, la.day_type, la.status FROM leave_applications la "
        "JOIN leave_types lt ON lt.id = la.leave_type_id "
        f"WHERE la.employee_id = ? AND lt.code = ? AND la.status IN ({','.join('?' for _ in OVERLAP_STATUSES)}) "
        "AND la.from_date <= ? AND la.to_date >= ?",
        (employee_id, CL_CODE, *OVERLAP_STATUSES, f"{year}-12-31", f"{year}-01-01"),
    ).fetchall()
    used = pending = 0.0
    for r in rows:
        if r["id"] == exclude_id:
            continue
        days = cl_days_by_year(r["from_date"], r["to_date"], r["day_type"], holidays_set).get(year, 0)
        if r["status"] == STATUS_APPROVED:
            used += days
        else:
            pending += days
    return {"year": year, "total": CL_DAYS_PER_YEAR, "used": used, "pending": pending,
            "available": max(0, CL_DAYS_PER_YEAR - used - pending)}


def check_casual_leave(conn, employee_id, from_date, to_date, day_type, holidays_set, exclude_id=None):
    """Returns (total_days, balances before this leave, error_message or None)."""
    by_year = cl_days_by_year(from_date, to_date, day_type, holidays_set)
    years = sorted(by_year) or [int(from_date[:4])]
    balances = [get_cl_balance(conn, employee_id, y, holidays_set, exclude_id) for y in years]
    total = sum(by_year.values())
    if not total:
        return 0, balances, "Casual Leave cannot be applied on weekends or public holidays."
    for b in balances:
        if by_year[b["year"]] > b["available"]:
            return total, balances, (
                f"Only {b['available']:g} of {b['total']} Casual Leave day(s) are available in {b['year']}, "
                f"but this application needs {by_year[b['year']]:g}."
            )
    return total, balances, None


def delete_expired_applications(conn, today):
    """Delete open applications whose dates have passed without approval.

    Leave applied for after its last day could otherwise be deleted before
    anyone saw it, so officers get the backdating period to decide on it.
    Returns the deleted applications. The audit log keeps a trace of them.
    """
    grace = dt.timedelta(days=get_config(conn)["allow_backdated_days"])
    conn.execute("BEGIN IMMEDIATE")
    try:
        expired = []
        for r in conn.execute(
            f"SELECT * FROM leave_applications WHERE status IN ({','.join('?' for _ in OPEN_STATUSES)}) AND to_date < ?",
            (*OPEN_STATUSES, today.isoformat()),
        ).fetchall():
            submitted = (r["submitted_at"] or r["created_at"])[:10]
            if submitted <= r["to_date"] or dt.date.fromisoformat(submitted) + grace < today:
                expired.append(r)
        for r in expired:
            now = _now_iso()
            conn.execute("DELETE FROM leave_notifications WHERE leave_application_id = ?", (r["id"],))
            conn.execute("DELETE FROM leave_applications WHERE id = ?", (r["id"],))  # and its attachment rows
            conn.execute(
                "INSERT INTO leave_audit_log (leave_application_id, actor_id, actor_name, actor_role, action, remarks, "
                "previous_status, new_status, created_at) VALUES (?,'SYSTEM','System','','DELETED',?,?,NULL,?)",
                (r["id"], f"{r['application_no']} of {r['employee_id']}, {r['from_date']} to {r['to_date']}: "
                          "not approved before its dates passed.", r["status"], now),
            )
            conn.execute(
                "INSERT INTO leave_notifications (recipient_employee_id, title, message, type, is_read, created_at) "
                "VALUES (?,?,?,'info',0,?)",
                (r["employee_id"], "Leave application deleted",
                 f"Your application {r['application_no']} for {_fmt_date_short(r['from_date'])} to "
                 f"{_fmt_date_short(r['to_date'])} was not approved before its dates passed, so it was deleted.", now),
            )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    for r in expired:
        shutil.rmtree(os.path.join(ATTACH_DIR, r["id"]), ignore_errors=True)
        logger.info("leave: deleted unapproved application %s, its dates have passed", r["application_no"])
    return expired


def _safe_filename(name: str) -> str:
    name = os.path.basename(name)
    return re.sub(r"[^\w\s\-.()]", "_", name).strip()


# ---------------------------------------------------------------------------
#  Roster / hierarchy
# ---------------------------------------------------------------------------

def _find_employee_by_fragment(employees, fragment):
    frag = fragment.strip().lower()
    for e in employees:
        if frag in (e.get("Name") or "").strip().lower():
            return e
    return None


def _pick_color(conn, seed_id):
    used = {r[0] for r in conn.execute("SELECT color FROM leave_employees WHERE active = 1").fetchall()}
    h = 0
    for ch in seed_id:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    start = h % len(COLOR_PALETTE)
    for offset in range(len(COLOR_PALETTE)):
        candidate = COLOR_PALETTE[(start + offset) % len(COLOR_PALETTE)]
        if candidate not in used:
            return candidate
    return COLOR_PALETTE[start]


def _seed_roster(get_employee_directory, admin_department):
    try:
        employees = get_employee_directory() or []
    except Exception:
        logger.exception("leave: could not load employee directory for roster seed")
        employees = []

    it_employees = [e for e in employees if e.get("Department") == admin_department and e.get("Emp_id")]

    # No IT staff at all means the directory lookup failed, not that everyone
    # left. Reconciling against it would deactivate the whole roster, and later
    # restarts would not undo that (see ``upsert``), so keep the roster as is.
    if not it_employees:
        logger.error("leave: no '%s' employees in the directory; leave roster left unchanged", admin_department)
        return

    hod = _find_employee_by_fragment(employees, HOD_NAME_FRAGMENT)
    ro = _find_employee_by_fragment(employees, RO_NAME_FRAGMENT)

    hod_id = hod.get("Emp_id") if hod else HOD_PLACEHOLDER_ID
    ro_id = ro.get("Emp_id") if ro else RO_PLACEHOLDER_ID

    if not hod:
        logger.warning(
            "leave: could not match HOD '%s' against the live employee directory; using placeholder id '%s'. "
            "Correct this via the Leave Admin > Hierarchy screen once the real account is known.",
            HOD_DISPLAY_NAME, hod_id,
        )
    if not ro:
        logger.warning(
            "leave: could not match Reporting Officer '%s' against the live employee directory; using placeholder id '%s'. "
            "Correct this via the Leave Admin > Hierarchy screen once the real account is known.",
            RO_DISPLAY_NAME, ro_id,
        )

    conn = _connect()
    try:
        conn.execute("BEGIN IMMEDIATE")
        existing = {r["employee_id"] for r in conn.execute("SELECT employee_id FROM leave_employees").fetchall()}

        def upsert(emp_id, name, email, designation, ad_dept, role, ro_officer_id, rev_officer_id):
            now = _now_iso()
            if emp_id in existing:
                # Deliberately does NOT touch `active` here. AD's department
                # tag can lag behind a real-world transfer/exit for a long
                # time, and an admin's manual deactivation (Leave Admin >
                # Hierarchy) must stick across restarts even while AD still
                # reports the person under this department — otherwise every
                # reseed would silently resurrect someone who no longer
                # belongs on the roster. New joiners still default to active
                # via the INSERT branch below; people who disappear from the
                # live AD list entirely are still auto-deactivated by the
                # "stale" sweep at the end of this function.
                conn.execute(
                    "UPDATE leave_employees SET name=?, email=?, designation=?, ad_department=?, role=?, "
                    "reporting_officer_id=?, reviewing_officer_id=?, updated_at=? WHERE employee_id=?",
                    (name, email, designation, ad_dept, role, ro_officer_id, rev_officer_id, now, emp_id),
                )
            else:
                color = _pick_color(conn, emp_id)
                conn.execute(
                    "INSERT INTO leave_employees (employee_id, name, email, designation, ad_department, role, "
                    "reporting_officer_id, reviewing_officer_id, color, active, created_at, updated_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?,1,?,?)",
                    (emp_id, name, email, designation, ad_dept, role, ro_officer_id, rev_officer_id, color, now, now),
                )
                existing.add(emp_id)

        upsert(
            hod_id, hod.get("Name") if hod else HOD_DISPLAY_NAME, hod.get("Mail", "") if hod else "",
            hod.get("Designation", "") if hod else "Reviewing Officer / HOD",
            hod.get("Department", "") if hod else "", ROLE_HOD, None, None,
        )
        upsert(
            ro_id, ro.get("Name") if ro else RO_DISPLAY_NAME, ro.get("Mail", "") if ro else "",
            ro.get("Designation", "") if ro else "Reporting Officer",
            ro.get("Department", "") if ro else admin_department, ROLE_REPORTING_OFFICER, hod_id, hod_id,
        )

        current_ids = {hod_id, ro_id}
        for e in it_employees:
            emp_id = e.get("Emp_id")
            if emp_id in current_ids:
                continue
            current_ids.add(emp_id)
            upsert(emp_id, e.get("Name", ""), e.get("Mail", ""), e.get("Designation", ""), e.get("Department", ""),
                   ROLE_EMPLOYEE, ro_id, hod_id)

        # Anyone previously seeded as a plain EMPLOYEE who has left the live IT
        # roster is deactivated (not deleted, to preserve their leave history).
        stale = conn.execute(
            "SELECT employee_id FROM leave_employees WHERE role = 'EMPLOYEE' AND active = 1"
        ).fetchall()
        for row in stale:
            if row["employee_id"] not in current_ids:
                conn.execute("UPDATE leave_employees SET active = 0, updated_at = ? WHERE employee_id = ?",
                             (_now_iso(), row["employee_id"]))

        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        logger.exception("leave: roster seed failed")
    finally:
        conn.close()


def get_roster_employee(conn, employee_id):
    row = conn.execute("SELECT * FROM leave_employees WHERE employee_id = ?", (employee_id,)).fetchone()
    return dict(row) if row else None


def list_roster(conn, active_only=True):
    q = "SELECT * FROM leave_employees"
    if active_only:
        q += " WHERE active = 1"
    q += " ORDER BY (role = 'HOD') DESC, (role = 'REPORTING_OFFICER') DESC, name"
    return [dict(r) for r in conn.execute(q).fetchall()]


# ---------------------------------------------------------------------------
#  Blueprint factory
# ---------------------------------------------------------------------------

def register_leave_routes(app, require_login_token, get_employee_directory, admin_department="Information Technology (IT)"):
    init_db()
    _seed_roster(get_employee_directory, admin_department)

    bp = Blueprint("leave", __name__)

    # -- generic helpers (closed over get_employee_directory / admin_department) --

    def json_error(message, status=400, fields=None, **extra):
        payload = {"error": message}
        if fields:
            payload["fields"] = fields
        payload.update(extra)
        resp = jsonify(payload)
        resp.status_code = status
        return resp

    def current_sso_user():
        u = request.sso_user
        return {
            "employee_id": u.get("User", ""),
            "name": u.get("Person_Name", ""),
            "department": u.get("Department", ""),
            "email": u.get("Email", ""),
        }

    last_cleanup = {"day": None}

    def _clean_up_once_a_day():
        """Runs with the first leave request of the day, before anyone sees old data."""
        today = dt.date.today()
        if last_cleanup["day"] == today:
            return
        conn = _connect()
        try:
            delete_expired_applications(conn, today)
            last_cleanup["day"] = today
        except Exception:
            logger.exception("leave: could not delete expired applications")
        finally:
            conn.close()

    def _require_leave_roster(view):
        @wraps(view)
        def wrapper(*args, **kwargs):
            emp_id = request.sso_user.get("User", "")
            conn = _connect()
            try:
                row = conn.execute(
                    "SELECT * FROM leave_employees WHERE employee_id = ? AND active = 1", (emp_id,)
                ).fetchone()
            finally:
                conn.close()
            if not row:
                return json_error(
                    "IT Department Leave Management access only. Your account is not part of the IT Department leave roster.",
                    403,
                )
            request.leave_employee = dict(row)
            _clean_up_once_a_day()
            return view(*args, **kwargs)
        return wrapper

    def _require_leave_hod(view):
        @wraps(view)
        def wrapper(*args, **kwargs):
            emp = getattr(request, "leave_employee", None)
            if not emp or emp.get("role") != ROLE_HOD:
                return json_error("This action is restricted to the Reviewing Officer / HOD.", 403)
            return view(*args, **kwargs)
        return wrapper

    def _load_employees():
        try:
            return get_employee_directory() or []
        except Exception:
            logger.exception("leave: employee directory unavailable")
            return []

    # -- serialization -------------------------------------------------

    def _employee_public(row):
        if not row:
            return None
        return {
            "employee_id": row["employee_id"],
            "name": row["name"],
            "designation": row["designation"],
            "role": row["role"],
            "color": row["color"],
            "reporting_officer_id": row["reporting_officer_id"],
        }

    def _can_see_detail(viewer_id, viewer_role, owner_id):
        return viewer_id == owner_id or viewer_role in (ROLE_REPORTING_OFFICER, ROLE_HOD)

    def _serialize_application(conn, row, viewer_id, viewer_role, include_timeline=False, include_attachments=True, include_balance=False):
        detail_visible = _can_see_detail(viewer_id, viewer_role, row["employee_id"])
        is_current_approver = row["status"] in (STATUS_PENDING_RO, STATUS_PENDING_HOD) and row["current_approver_id"] == viewer_id

        data = {
            "id": row["id"],
            "application_no": row["application_no"],
            "employee": {
                "employee_id": row["employee_id"],
                "name": row["employee_name"],
                "designation": row["employee_designation"],
            },
            "leave_type": {"id": row["leave_type_id"], "code": row["lt_code"], "name": row["lt_name"]},
            "from_date": row["from_date"],
            "to_date": row["to_date"],
            "day_type": row["day_type"],
            "total_days": row["total_days"],
            "status": row["status"],
            "status_label": STATUS_LABELS.get(row["status"], row["status"]),
            "current_approver_id": row["current_approver_id"] if detail_visible else None,
            "current_approver_role": row["current_approver_role"],
            "submitted_at": row["submitted_at"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "is_own": viewer_id == row["employee_id"],
            "can_withdraw": viewer_id == row["employee_id"] and row["status"] in OPEN_STATUSES + (STATUS_APPROVED,),
            "can_approve": is_current_approver,
            "can_reject": is_current_approver,
            "can_return": is_current_approver,
        }
        if detail_visible:
            data["reason"] = row["reason"]
            data["contact_number"] = row["contact_number"]
            data["contact_address"] = row["contact_address"]
            data["withdrawn_at"] = row["withdrawn_at"]
            data["withdrawn_by"] = row["withdrawn_by"]
            data["close_reason"] = row["close_reason"]
        else:
            data["reason"] = None
            data["contact_number"] = None
            data["contact_address"] = None

        if include_balance and detail_visible and row["lt_code"] == CL_CODE:
            holidays = get_holidays_set(conn)
            data["cl_balances"] = [
                get_cl_balance(conn, row["employee_id"], y, holidays)
                for y in range(int(row["from_date"][:4]), int(row["to_date"][:4]) + 1)
            ]

        if include_attachments:
            att_rows = conn.execute(
                "SELECT id, original_name, size_bytes, uploaded_at FROM leave_attachments WHERE leave_application_id = ? ORDER BY id",
                (row["id"],),
            ).fetchall()
            data["attachments"] = [dict(a) for a in att_rows] if detail_visible else []

        if include_timeline:
            audit_rows = conn.execute(
                "SELECT actor_id, actor_name, actor_role, action, remarks, previous_status, new_status, created_at "
                "FROM leave_audit_log WHERE leave_application_id = ? ORDER BY id",
                (row["id"],),
            ).fetchall()
            data["timeline"] = [dict(a) for a in audit_rows]
        return data


    APPLICATION_SELECT = (
        "SELECT la.*, lt.code AS lt_code, lt.name AS lt_name "
        "FROM leave_applications la JOIN leave_types lt ON lt.id = la.leave_type_id "
    )

    def _fetch_application_row(conn, app_id):
        return conn.execute(APPLICATION_SELECT + "WHERE la.id = ?", (app_id,)).fetchone()

    # -- audit / notifications / email ----------------------------------

    def _write_audit(conn, application_id, actor, action, remarks, previous_status, new_status):
        conn.execute(
            "INSERT INTO leave_audit_log (leave_application_id, actor_id, actor_name, actor_role, action, remarks, "
            "previous_status, new_status, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (application_id, actor["employee_id"], actor["name"], actor.get("role", ""), action, remarks or "",
             previous_status, new_status, _now_iso()),
        )

    def _notify(conn, recipient_id, title, message, application_id=None, ntype="info"):
        if not recipient_id:
            return
        conn.execute(
            "INSERT INTO leave_notifications (recipient_employee_id, title, message, leave_application_id, type, is_read, created_at) "
            "VALUES (?,?,?,?,?,0,?)",
            (recipient_id, title, message, application_id, ntype, _now_iso()),
        )

    def _email_html(heading, accent, application, extra_rows_html="", cta_label="View Leave Application"):
        action_url = f"{LEAVE_PORTAL_URL}/leave?open={quote(str(application['id']))}"
        return f"""
        <div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;">
          <div style="background:{accent};padding:20px 24px;border-radius:10px 10px 0 0;">
            <p style="margin:0;color:#ffffff;font-size:12px;letter-spacing:.06em;text-transform:uppercase;opacity:.85;">ERLDC SSO Portal &middot; Leave Management</p>
            <h2 style="margin:6px 0 0;color:#ffffff;font-size:19px;">{_esc(heading)}</h2>
          </div>
          <div style="background:#ffffff;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 10px 10px;padding:22px 24px;">
            <p style="margin:0 0 14px;color:#0f172a;font-size:16px;font-weight:700;">{_esc(application['application_no'])} — {_esc(application['employee']['name'])}</p>
            <table style="width:100%;border-collapse:collapse;">
              <tr><td style="padding:6px 0;color:#64748b;font-size:13px;width:140px;">Leave Type</td>
                  <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{_esc(application['leave_type']['name'])}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">From</td>
                  <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{_fmt_date_short(application['from_date'])}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">To</td>
                  <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{_fmt_date_short(application['to_date'])}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Total Days</td>
                  <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{application['total_days']}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Status</td>
                  <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{_esc(STATUS_LABELS.get(application['status'], application['status']))}</td></tr>
              {extra_rows_html}
            </table>
            <div style="text-align:center;margin:26px 0 4px;">
              <a href="{action_url}" style="display:inline-block;background:{accent};color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:13px 32px;border-radius:8px;">{_esc(cta_label)} &rarr;</a>
            </div>
          </div>
          <p style="text-align:center;color:#94a3b8;font-size:11px;margin:14px 0 0;">This is an automated notification from the ERLDC SSO Portal. Please do not reply to this email.</p>
        </div>
        """

    def _send_leave_email_async(to_emails, subject, html):
        to_emails = [e for e in dict.fromkeys(e.lower() for e in to_emails if e)]
        if not to_emails:
            return
        def _send():
            try:
                send_mail(to=to_emails, subject=subject, body=html, html=True)
            except Exception:
                logger.exception("leave: failed to send email '%s'", subject)
        threading.Thread(target=_send, daemon=True).start()

    # -- validation -------------------------------------------------

    def _get_active_leave_type(conn, leave_type_id):
        row = conn.execute("SELECT * FROM leave_types WHERE id = ? AND active = 1", (leave_type_id,)).fetchone()
        return dict(row) if row else None

    def _conflict_message(conflict):
        phrase = {
            STATUS_APPROVED: "an approved",
            STATUS_PENDING_RO: "a pending",
            STATUS_PENDING_HOD: "a pending",
            STATUS_RETURNED: "a returned",
        }.get(conflict["status"], "an existing")
        return (
            f"You already have {phrase} leave from {_fmt_date_short(conflict['from_date'])} "
            f"to {_fmt_date_short(conflict['to_date'])}."
        )

    def find_leave_conflicts(conn, employee_id, from_date, to_date, exclude_id=None):
        placeholders = ",".join("?" for _ in OVERLAP_STATUSES)
        query = (
            f"SELECT id, application_no, from_date, to_date, status FROM leave_applications "
            f"WHERE employee_id = ? AND status IN ({placeholders}) AND from_date <= ? AND to_date >= ?"
        )
        params = [employee_id, *OVERLAP_STATUSES, to_date, from_date]
        if exclude_id:
            query += " AND id != ?"
            params.append(exclude_id)
        return [dict(r) for r in conn.execute(query, params).fetchall()]

    def _validate_leave_payload(conn, body, employee, exclude_id=None):
        errors = {}
        try:
            leave_type_id = int(body.get("leave_type_id"))
        except (TypeError, ValueError):
            leave_type_id = None
            errors["leave_type_id"] = "Select a leave type."

        leave_type = _get_active_leave_type(conn, leave_type_id) if leave_type_id else None
        if leave_type_id and not leave_type:
            errors["leave_type_id"] = "Selected leave type is not available."

        from_date = str(body.get("from_date") or "").strip()
        to_date = str(body.get("to_date") or "").strip()
        if not _valid_date(from_date):
            errors["from_date"] = "Enter a valid From Date."
        if not _valid_date(to_date):
            errors["to_date"] = "Enter a valid To Date."
        if _valid_date(from_date) and _valid_date(to_date) and from_date > to_date:
            errors["to_date"] = "To Date cannot be before From Date."

        day_type = str(body.get("day_type") or "FULL").strip().upper()
        if day_type not in DAY_TYPES:
            errors["day_type"] = "Invalid day type."

        reason = str(body.get("reason") or "").strip()
        if not reason:
            errors["reason"] = "Reason is required."
        elif len(reason) > 2000:
            errors["reason"] = "Reason must be under 2000 characters."

        contact_number = str(body.get("contact_number") or "").strip()[:20]
        contact_address = str(body.get("contact_address") or "").strip()[:500]

        config = get_config(conn)
        total_days = None
        if not errors.get("from_date") and not errors.get("to_date") and not errors.get("day_type"):
            holidays = get_holidays_set(conn)
            total_days, calc_err = calculate_leave_days(from_date, to_date, day_type, holidays, config)
            if not calc_err and leave_type and leave_type["code"] == CL_CODE:
                total_days, _, calc_err = check_casual_leave(
                    conn, employee["employee_id"], from_date, to_date, day_type, holidays, exclude_id)
            if calc_err:
                errors["to_date"] = calc_err
            else:
                today_str = dt.date.today().isoformat()
                if from_date < today_str:
                    earliest = (dt.date.today() - dt.timedelta(days=config["allow_backdated_days"])).isoformat()
                    if from_date < earliest:
                        errors["from_date"] = (
                            f"Leave cannot be backdated more than {config['allow_backdated_days']} day(s). "
                            f"Please contact your Reporting Officer for older dates."
                        )
                if leave_type and leave_type.get("max_consecutive_days") and total_days and total_days > leave_type["max_consecutive_days"]:
                    errors["to_date"] = (
                        f"{leave_type['name']} cannot be applied for more than {leave_type['max_consecutive_days']} "
                        f"consecutive day(s)."
                    )

        conflicts = []
        if not errors.get("from_date") and not errors.get("to_date"):
            conflicts = find_leave_conflicts(conn, employee["employee_id"], from_date, to_date, exclude_id=exclude_id)

        data = {
            "leave_type_id": leave_type_id,
            "leave_type": leave_type,
            "from_date": from_date,
            "to_date": to_date,
            "day_type": day_type,
            "total_days": total_days,
            "reason": reason,
            "contact_number": contact_number,
            "contact_address": contact_address,
        }
        return errors, conflicts, data

    def _initial_routing(employee):
        """Returns (status, current_approver_id, current_approver_role) for a fresh submission."""
        role = employee["role"]
        if role == ROLE_HOD:
            return STATUS_APPROVED, None, None
        if role == ROLE_REPORTING_OFFICER:
            return STATUS_PENDING_HOD, employee["reviewing_officer_id"], ROLE_HOD
        return STATUS_PENDING_RO, employee["reporting_officer_id"], ROLE_REPORTING_OFFICER

    def _next_application_no(conn, year):
        prefix = f"LV-{year}-"
        row = conn.execute(
            "SELECT application_no FROM leave_applications WHERE application_no LIKE ? ORDER BY application_no DESC LIMIT 1",
            (prefix + "%",),
        ).fetchone()
        seq = 1
        if row:
            try:
                seq = int(row["application_no"].rsplit("-", 1)[-1]) + 1
            except ValueError:
                seq = 1
        return f"{prefix}{seq:06d}"

    # ==================================================================
    #  Roster / me / lookups
    # ==================================================================

    @bp.route("/leave/me", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def leave_me():
        emp = request.leave_employee
        conn = _connect()
        try:
            holidays = get_holidays_set(conn)
            this_year = dt.date.today().year
            cl_balances = [get_cl_balance(conn, emp["employee_id"], y, holidays) for y in (this_year, this_year + 1)]
        finally:
            conn.close()
        return jsonify({
            "cl_balances": cl_balances,
            "employee_id": emp["employee_id"],
            "name": emp["name"],
            "email": emp["email"],
            "designation": emp["designation"],
            "role": emp["role"],
            "color": emp["color"],
            "reporting_officer": _employee_public(get_roster_employee(_connect(), emp["reporting_officer_id"])) if emp["reporting_officer_id"] else None,
            "reviewing_officer": _employee_public(get_roster_employee(_connect(), emp["reviewing_officer_id"])) if emp["reviewing_officer_id"] else None,
        })

    @bp.route("/leave/employees", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def leave_employees():
        conn = _connect()
        try:
            return jsonify([_employee_public(r) for r in list_roster(conn)])
        finally:
            conn.close()

    @bp.route("/leave/leave-types", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def list_leave_types():
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM leave_types WHERE active = 1 ORDER BY sort_order, name").fetchall()
            return jsonify([dict(r) for r in rows])
        finally:
            conn.close()

    @bp.route("/leave/leave-types", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def create_leave_type():
        body = request.get_json(silent=True) or {}
        code = str(body.get("code") or "").strip().upper()
        name = str(body.get("name") or "").strip()
        if not code or not name:
            return json_error("Code and name are required.", 400, {"code": "Required", "name": "Required"})
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "INSERT INTO leave_types (code, name, description, requires_document, max_consecutive_days, active, sort_order) "
                "VALUES (?,?,?,?,?,1,?)",
                (code, name, str(body.get("description") or ""), int(bool(body.get("requires_document"))),
                 body.get("max_consecutive_days") or None, int(body.get("sort_order") or 99)),
            )
            conn.execute("COMMIT")
        except sqlite3.IntegrityError:
            conn.execute("ROLLBACK")
            return json_error(f"A leave type with code '{code}' already exists.", 409)
        finally:
            conn.close()
        return jsonify({"message": "Leave type created."}), 201

    @bp.route("/leave/leave-types/<int:type_id>", methods=["PUT"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def update_leave_type(type_id):
        body = request.get_json(silent=True) or {}
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM leave_types WHERE id = ?", (type_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Leave type not found.", 404)
            conn.execute(
                "UPDATE leave_types SET name=?, description=?, requires_document=?, max_consecutive_days=?, "
                "active=?, sort_order=? WHERE id=?",
                (
                    str(body.get("name", row["name"])), str(body.get("description", row["description"])),
                    int(bool(body.get("requires_document", row["requires_document"]))),
                    body.get("max_consecutive_days", row["max_consecutive_days"]),
                    int(bool(body.get("active", row["active"]))), int(body.get("sort_order", row["sort_order"])),
                    type_id,
                ),
            )
            conn.execute("COMMIT")
        finally:
            conn.close()
        return jsonify({"message": "Leave type updated."})

    @bp.route("/leave/holidays", methods=["GET"])
    @require_login_token  # every signed-in user, for the ERLDC Holidays page
    def list_holidays():
        conn = _connect()
        try:
            rows = conn.execute("SELECT * FROM holidays WHERE active = 1 ORDER BY holiday_date").fetchall()
            return jsonify([dict(r) for r in rows])
        finally:
            conn.close()

    @bp.route("/leave/holidays", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def create_holiday():
        body = request.get_json(silent=True) or {}
        holiday_date = str(body.get("holiday_date") or "").strip()
        name = str(body.get("name") or "").strip()
        if not _valid_date(holiday_date) or not name:
            return json_error("A valid date and name are required.", 400)
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "INSERT INTO holidays (holiday_date, name, holiday_type, active) VALUES (?,?,?,1)",
                (holiday_date, name, str(body.get("holiday_type") or "General")),
            )
            conn.execute("COMMIT")
        except sqlite3.IntegrityError:
            conn.execute("ROLLBACK")
            return json_error(f"A holiday is already defined for {holiday_date}.", 409)
        finally:
            conn.close()
        return jsonify({"message": "Holiday added."}), 201

    @bp.route("/leave/holidays/<int:holiday_id>", methods=["PUT"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def update_holiday(holiday_id):
        body = request.get_json(silent=True) or {}
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM holidays WHERE id = ?", (holiday_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Holiday not found.", 404)
            conn.execute(
                "UPDATE holidays SET name=?, holiday_type=?, active=? WHERE id=?",
                (str(body.get("name", row["name"])), str(body.get("holiday_type", row["holiday_type"])),
                 int(bool(body.get("active", row["active"]))), holiday_id),
            )
            conn.execute("COMMIT")
        finally:
            conn.close()
        return jsonify({"message": "Holiday updated."})

    @bp.route("/leave/config", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def get_leave_config():
        conn = _connect()
        try:
            return jsonify(get_config(conn))
        finally:
            conn.close()

    @bp.route("/leave/config", methods=["PUT"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def update_leave_config():
        body = request.get_json(silent=True) or {}
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            for key in DEFAULT_CONFIG:
                if key in body:
                    conn.execute(
                        "INSERT INTO leave_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                        (key, str(body[key]).lower() if isinstance(body[key], bool) else str(body[key])),
                    )
            conn.execute("COMMIT")
            return jsonify(get_config(conn))
        finally:
            conn.close()

    @bp.route("/leave/hierarchy", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def get_hierarchy():
        conn = _connect()
        try:
            return jsonify(list_roster(conn, active_only=False))
        finally:
            conn.close()

    @bp.route("/leave/hierarchy/<employee_id>", methods=["PUT"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def update_hierarchy(employee_id):
        body = request.get_json(silent=True) or {}
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM leave_employees WHERE employee_id = ?", (employee_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Employee not found in the leave roster.", 404)
            role = str(body.get("role", row["role"]))
            if role not in (ROLE_EMPLOYEE, ROLE_REPORTING_OFFICER, ROLE_HOD):
                conn.execute("ROLLBACK")
                return json_error("Invalid role.", 400)
            conn.execute(
                "UPDATE leave_employees SET role=?, reporting_officer_id=?, reviewing_officer_id=?, "
                "color=?, active=?, updated_at=? WHERE employee_id=?",
                (
                    role, body.get("reporting_officer_id", row["reporting_officer_id"]),
                    body.get("reviewing_officer_id", row["reviewing_officer_id"]),
                    str(body.get("color", row["color"])), int(bool(body.get("active", row["active"]))),
                    _now_iso(), employee_id,
                ),
            )
            conn.execute("COMMIT")
            updated = get_roster_employee(conn, employee_id)
        finally:
            conn.close()
        return jsonify(updated)

    # ==================================================================
    #  Calculation preview
    # ==================================================================

    @bp.route("/leave/calculate-days", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def calculate_days_preview():
        body = request.get_json(silent=True) or {}
        from_date = str(body.get("from_date") or "").strip()
        to_date = str(body.get("to_date") or "").strip()
        day_type = str(body.get("day_type") or "FULL").strip().upper()
        if not _valid_date(from_date) or not _valid_date(to_date):
            return json_error("Enter valid From/To dates.", 400)
        conn = _connect()
        try:
            config = get_config(conn)
            holidays = get_holidays_set(conn)
            total_days, err = calculate_leave_days(from_date, to_date, day_type, holidays, config)
            if err:
                return json_error(err, 400)
            leave_type = _get_active_leave_type(conn, body.get("leave_type_id"))
            if not leave_type or leave_type["code"] != CL_CODE:
                return jsonify({"total_days": total_days})
            total_days, balances, problem = check_casual_leave(
                conn, request.leave_employee["employee_id"], from_date, to_date, day_type, holidays,
                exclude_id=body.get("application_id"))
            return jsonify({"total_days": total_days, "cl_balances": balances, "problem": problem})
        finally:
            conn.close()

    # ==================================================================
    #  Applications — create / list / detail / edit
    # ==================================================================

    @bp.route("/leave/applications", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def create_application():
        employee = request.leave_employee
        body = request.get_json(silent=True) or {}
        conn = _connect()
        try:
            errors, conflicts, data = _validate_leave_payload(conn, body, employee)
            if errors:
                return json_error("Please fix the highlighted fields.", 400, errors)
            if conflicts:
                return jsonify({
                    "error": _conflict_message(conflicts[0]),
                    "conflicts": conflicts,
                }), 409

            conn.execute("BEGIN IMMEDIATE")
            # Re-check conflicts inside the serialized transaction to close the race window.
            conflicts = find_leave_conflicts(conn, employee["employee_id"], data["from_date"], data["to_date"])
            if conflicts:
                conn.execute("ROLLBACK")
                return jsonify({"error": _conflict_message(conflicts[0]), "conflicts": conflicts}), 409
            if data["leave_type"]["code"] == CL_CODE:
                _, _, cl_err = check_casual_leave(conn, employee["employee_id"], data["from_date"], data["to_date"],
                                                  data["day_type"], get_holidays_set(conn))
                if cl_err:
                    conn.execute("ROLLBACK")
                    return json_error("Please fix the highlighted fields.", 400, {"to_date": cl_err})

            status, approver_id, approver_role = _initial_routing(employee)
            app_id = uuid.uuid4().hex
            year = dt.date.fromisoformat(data["from_date"]).year
            application_no = _next_application_no(conn, year)
            now = _now_iso()
            conn.execute(
                "INSERT INTO leave_applications (id, application_no, employee_id, employee_name, employee_designation, "
                "leave_type_id, from_date, to_date, day_type, total_days, reason, contact_number, contact_address, "
                "status, current_approver_id, current_approver_role, submitted_at, created_at, created_by, updated_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    app_id, application_no, employee["employee_id"], employee["name"], employee["designation"],
                    data["leave_type_id"], data["from_date"], data["to_date"], data["day_type"], data["total_days"],
                    data["reason"], data["contact_number"], data["contact_address"], status, approver_id, approver_role,
                    now, now, employee["employee_id"], now,
                ),
            )
            _write_audit(conn, app_id, employee, "APPROVED" if status == STATUS_APPROVED else "SUBMITTED",
                         "Self-certified (HOD)." if status == STATUS_APPROVED else "", None, status)
            if approver_id:
                _notify(conn, approver_id, "New leave application awaiting your review",
                        f"{employee['name']} applied for {data['leave_type']['name']} from "
                        f"{_fmt_date_short(data['from_date'])} to {_fmt_date_short(data['to_date'])}.", app_id, "approval_pending")
            conn.execute("COMMIT")

            row = _fetch_application_row(conn, app_id)
            application = _serialize_application(conn, row, employee["employee_id"], employee["role"])
        except Exception:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            logger.exception("leave: failed to create application")
            return json_error("Could not submit the leave application. Please try again.", 500)
        finally:
            conn.close()

        if approver_id:
            approver = get_roster_employee(_connect(), approver_id)
            if approver and approver.get("email"):
                html = _email_html("New Leave Application", "#0d9488", application, cta_label="Review & Take Action")
                _send_leave_email_async([approver["email"]], f"Leave Application {application_no} — Awaiting Your Review", html)
        else:
            if employee.get("email"):
                html = _email_html("Leave Application Approved (Self-Certified)", "#15803d", application)
                _send_leave_email_async([employee["email"]], f"Leave Application {application_no} — Approved", html)

        return jsonify(application), 201

    def _application_scope_filter(conn, viewer, scope, employee_id_filter):
        """Returns (clause, params) restricting the query to what `viewer` may see."""
        role = viewer["role"]
        if role == ROLE_HOD:
            if scope == "mine":
                return "la.employee_id = ?", [viewer["employee_id"]]
            if employee_id_filter:
                return "la.employee_id = ?", [employee_id_filter]
            return "1=1", []
        if role == ROLE_REPORTING_OFFICER:
            if scope == "mine":
                return "la.employee_id = ?", [viewer["employee_id"]]
            team_ids = [r["employee_id"] for r in conn.execute(
                "SELECT employee_id FROM leave_employees WHERE reporting_officer_id = ? OR employee_id = ?",
                (viewer["employee_id"], viewer["employee_id"]),
            ).fetchall()]
            if employee_id_filter and employee_id_filter in team_ids:
                return "la.employee_id = ?", [employee_id_filter]
            placeholders = ",".join("?" for _ in team_ids) or "''"
            return f"la.employee_id IN ({placeholders})", team_ids
        # plain employee: always restricted to self, regardless of requested scope
        return "la.employee_id = ?", [viewer["employee_id"]]

    @bp.route("/leave/applications", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def list_applications():
        viewer = request.leave_employee
        conn = _connect()
        try:
            scope = request.args.get("scope", "mine")
            clause, params = _application_scope_filter(conn, viewer, scope, request.args.get("employee_id"))

            extra_clauses, extra_params = [], []
            status = request.args.get("status")
            if status and status != "all":
                extra_clauses.append("la.status = ?")
                extra_params.append(status)
            leave_type_id = request.args.get("leave_type_id")
            if leave_type_id:
                extra_clauses.append("la.leave_type_id = ?")
                extra_params.append(int(leave_type_id))
            date_from = request.args.get("date_from")
            date_to = request.args.get("date_to")
            if date_from:
                extra_clauses.append("la.to_date >= ?")
                extra_params.append(date_from)
            if date_to:
                extra_clauses.append("la.from_date <= ?")
                extra_params.append(date_to)
            q = (request.args.get("q") or "").strip()
            if q:
                extra_clauses.append("(la.employee_name LIKE ? OR la.application_no LIKE ? OR la.reason LIKE ?)")
                like = f"%{q}%"
                extra_params.extend([like, like, like])

            sql = APPLICATION_SELECT + "WHERE " + clause
            if extra_clauses:
                sql += " AND " + " AND ".join(extra_clauses)
            sql += " ORDER BY la.created_at DESC"

            rows = conn.execute(sql, params + extra_params).fetchall()
            return jsonify([_serialize_application(conn, r, viewer["employee_id"], viewer["role"]) for r in rows])
        finally:
            conn.close()

    @bp.route("/leave/applications/<app_id>", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def get_application(app_id):
        viewer = request.leave_employee
        conn = _connect()
        try:
            row = _fetch_application_row(conn, app_id)
            if not row:
                return json_error("Leave application not found.", 404)
            return jsonify(_serialize_application(conn, row, viewer["employee_id"], viewer["role"], include_timeline=True, include_balance=True))
        finally:
            conn.close()

    @bp.route("/leave/applications/<app_id>", methods=["PUT"])
    @require_login_token
    @_require_leave_roster
    def edit_application(app_id):
        employee = request.leave_employee
        body = request.get_json(silent=True) or {}
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM leave_applications WHERE id = ?", (app_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Leave application not found.", 404)
            if row["employee_id"] != employee["employee_id"]:
                conn.execute("ROLLBACK")
                return json_error("You can only edit your own leave applications.", 403)
            if row["status"] != STATUS_RETURNED:
                conn.execute("ROLLBACK")
                return json_error("Only an application returned for correction can be edited.", 400)

            errors, conflicts, data = _validate_leave_payload(conn, body, employee, exclude_id=app_id)
            if errors:
                conn.execute("ROLLBACK")
                return json_error("Please fix the highlighted fields.", 400, errors)
            if conflicts:
                conn.execute("ROLLBACK")
                return jsonify({"error": _conflict_message(conflicts[0]), "conflicts": conflicts}), 409

            status, approver_id, approver_role = _initial_routing(employee)
            now = _now_iso()
            conn.execute(
                "UPDATE leave_applications SET leave_type_id=?, from_date=?, to_date=?, day_type=?, total_days=?, "
                "reason=?, contact_number=?, contact_address=?, status=?, current_approver_id=?, current_approver_role=?, "
                "submitted_at=?, updated_at=? WHERE id=?",
                (
                    data["leave_type_id"], data["from_date"], data["to_date"], data["day_type"], data["total_days"],
                    data["reason"], data["contact_number"], data["contact_address"], status, approver_id, approver_role,
                    now, now, app_id,
                ),
            )
            _write_audit(conn, app_id, employee, "RESUBMITTED", "Edited and resubmitted after being returned.",
                         STATUS_RETURNED, status)
            if approver_id:
                _notify(conn, approver_id, "Leave application resubmitted",
                        f"{employee['name']} resubmitted application {row['application_no']} for your review.", app_id, "approval_pending")
            conn.execute("COMMIT")
            updated_row = _fetch_application_row(conn, app_id)
            return jsonify(_serialize_application(conn, updated_row, employee["employee_id"], employee["role"]))
        except Exception:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            logger.exception("leave: failed to edit application %s", app_id)
            return json_error("Could not update the leave application. Please try again.", 500)
        finally:
            conn.close()

    # ==================================================================
    #  Withdraw / Approve / Reject / Return
    # ==================================================================

    @bp.route("/leave/applications/<app_id>/withdraw", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def withdraw_application(app_id):
        employee = request.leave_employee
        body = request.get_json(silent=True) or {}
        reason = str(body.get("reason") or "").strip()[:500]
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM leave_applications WHERE id = ?", (app_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Leave application not found.", 404)
            if row["employee_id"] != employee["employee_id"]:
                conn.execute("ROLLBACK")
                return json_error("You can only withdraw your own leave applications.", 403)

            if row["status"] in OPEN_STATUSES:
                new_status = STATUS_WITHDRAWN
            elif row["status"] == STATUS_APPROVED and row["from_date"] > dt.date.today().isoformat():
                new_status = STATUS_CANCELLED
            else:
                conn.execute("ROLLBACK")
                return json_error("This application can no longer be withdrawn or cancelled.", 400)

            now = _now_iso()
            conn.execute(
                "UPDATE leave_applications SET status=?, current_approver_id=NULL, withdrawn_at=?, withdrawn_by=?, "
                "close_reason=?, updated_at=? WHERE id=?",
                (new_status, now, employee["employee_id"], reason, now, app_id),
            )
            _write_audit(conn, app_id, employee, new_status, reason, row["status"], new_status)
            if row["current_approver_id"]:
                _notify(conn, row["current_approver_id"], "Leave application withdrawn",
                        f"{employee['name']} withdrew application {row['application_no']}.", app_id, "info")
            conn.execute("COMMIT")
            updated_row = _fetch_application_row(conn, app_id)
            return jsonify(_serialize_application(conn, updated_row, employee["employee_id"], employee["role"]))
        except Exception:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            logger.exception("leave: failed to withdraw application %s", app_id)
            return json_error("Could not withdraw the leave application. Please try again.", 500)
        finally:
            conn.close()

    def _do_approval_action(app_id, action):
        actor = request.leave_employee
        body = request.get_json(silent=True) or {}
        remarks = str(body.get("remarks") or "").strip()
        if action in ("REJECT", "RETURN") and not remarks:
            return json_error("Remarks are required to reject or return a leave application.", 400, {"remarks": "Required"})

        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM leave_applications WHERE id = ?", (app_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Leave application not found.", 404)
            if row["status"] not in (STATUS_PENDING_RO, STATUS_PENDING_HOD):
                conn.execute("ROLLBACK")
                return json_error("This application is not currently awaiting your action.", 400)
            # Authorization is re-derived server-side; the acting employee must be the
            # application's recorded current_approver_id — never trust a client-supplied id.
            if row["current_approver_id"] != actor["employee_id"]:
                conn.execute("ROLLBACK")
                return json_error("You are not authorized to act on this leave application.", 403)
            if row["employee_id"] == actor["employee_id"]:
                conn.execute("ROLLBACK")
                return json_error("You cannot approve your own leave application.", 403)

            previous_status = row["status"]
            employee = get_roster_employee(conn, row["employee_id"])

            if action == "APPROVE":
                if previous_status == STATUS_PENDING_RO:
                    _write_audit(conn, app_id, actor, "REPORTING_OFFICER_APPROVED", remarks, previous_status, STATUS_PENDING_HOD)
                    new_status = STATUS_PENDING_HOD
                    new_approver_id = employee["reviewing_officer_id"] if employee else None
                    new_approver_role = ROLE_HOD
                else:  # PENDING_HOD
                    new_status = STATUS_APPROVED
                    new_approver_id = None
                    new_approver_role = None
                    _write_audit(conn, app_id, actor, "APPROVED", remarks, previous_status, new_status)
            elif action == "REJECT":
                new_status = STATUS_REJECTED_RO if previous_status == STATUS_PENDING_RO else STATUS_REJECTED_HOD
                new_approver_id, new_approver_role = None, None
                _write_audit(conn, app_id, actor, "REJECTED", remarks, previous_status, new_status)
            else:  # RETURN
                new_status = STATUS_RETURNED
                new_approver_id, new_approver_role = None, None
                _write_audit(conn, app_id, actor, "RETURNED", remarks, previous_status, new_status)

            conn.execute(
                "UPDATE leave_applications SET status=?, current_approver_id=?, current_approver_role=?, updated_at=? WHERE id=?",
                (new_status, new_approver_id, new_approver_role, _now_iso(), app_id),
            )

            # In-app notifications
            if action == "APPROVE" and new_status == STATUS_PENDING_HOD and new_approver_id:
                _notify(conn, new_approver_id, "Leave application awaiting final approval",
                        f"{row['employee_name']}'s application {row['application_no']} was approved by the Reporting Officer.",
                        app_id, "approval_pending")
            if new_status in (STATUS_APPROVED, STATUS_REJECTED_RO, STATUS_REJECTED_HOD, STATUS_RETURNED):
                verb = {"APPROVED": "approved", "REJECTED_BY_REPORTING_OFFICER": "rejected by your Reporting Officer",
                        "REJECTED_BY_HOD": "rejected by the HOD", "RETURNED": "returned for correction"}[new_status]
                _notify(conn, row["employee_id"], f"Leave application {verb}",
                        f"Your application {row['application_no']} has been {verb}." + (f" Remarks: {remarks}" if remarks else ""),
                        app_id, "decision")

            conn.execute("COMMIT")
            updated_row = _fetch_application_row(conn, app_id)
            application = _serialize_application(conn, updated_row, actor["employee_id"], actor["role"], include_timeline=True)
        except Exception:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            logger.exception("leave: failed to %s application %s", action, app_id)
            return json_error("Could not process this action. Please try again.", 500)
        finally:
            conn.close()

        # Email notifications (best-effort, async)
        try:
            recipients = []
            if action == "APPROVE" and application["status"] == STATUS_PENDING_HOD and new_approver_id:
                hod = get_roster_employee(_connect(), new_approver_id)
                if hod and hod.get("email"):
                    recipients = [hod["email"]]
                    html = _email_html("Leave Approved by Reporting Officer — Final Approval Needed", "#0d9488", application, cta_label="Review & Take Action")
                    _send_leave_email_async(recipients, f"Leave {application['application_no']} — Awaiting Final Approval", html)
            elif application["status"] in (STATUS_APPROVED, STATUS_REJECTED_RO, STATUS_REJECTED_HOD, STATUS_RETURNED):
                emp_row = get_roster_employee(_connect(), row["employee_id"])
                if emp_row and emp_row.get("email"):
                    accent = "#15803d" if application["status"] == STATUS_APPROVED else (
                        "#b45309" if application["status"] == STATUS_RETURNED else "#be123c")
                    heading = STATUS_LABELS.get(application["status"], application["status"])
                    extra = f"<tr><td style='padding:6px 0;color:#64748b;font-size:13px;vertical-align:top;'>Remarks</td><td style='padding:6px 0;color:#0f172a;font-size:14px;'>{_esc(remarks)}</td></tr>" if remarks else ""
                    decision_cta = "Edit & Resubmit Application" if application["status"] == STATUS_RETURNED else "View Leave Application"
                    html = _email_html(f"Leave Application {heading}", accent, application, extra, cta_label=decision_cta)
                    _send_leave_email_async([emp_row["email"]], f"Leave {application['application_no']} — {heading}", html)
        except Exception:
            logger.exception("leave: failed to dispatch decision email for %s", app_id)

        return jsonify(application)

    @bp.route("/leave/applications/<app_id>/approve", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def approve_application(app_id):
        return _do_approval_action(app_id, "APPROVE")

    @bp.route("/leave/applications/<app_id>/reject", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def reject_application(app_id):
        return _do_approval_action(app_id, "REJECT")

    @bp.route("/leave/applications/<app_id>/return", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def return_application(app_id):
        return _do_approval_action(app_id, "RETURN")

    # ==================================================================
    #  Attachments
    # ==================================================================

    @bp.route("/leave/applications/<app_id>/attachments", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def upload_attachment(app_id):
        employee = request.leave_employee
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM leave_applications WHERE id = ?", (app_id,)).fetchone()
            if not row:
                return json_error("Leave application not found.", 404)
            if row["employee_id"] != employee["employee_id"]:
                return json_error("You can only add documents to your own leave applications.", 403)
            if "file" not in request.files:
                return json_error("No file provided.", 400)
            f = request.files["file"]
            if not f.filename:
                return json_error("Empty filename.", 400)
            safe_name = _safe_filename(f.filename)
            ext = os.path.splitext(safe_name)[1].lower()
            if ext not in ALLOWED_ATTACHMENT_EXTENSIONS:
                return json_error(f"Invalid file type '{ext}'. Allowed: {', '.join(sorted(ALLOWED_ATTACHMENT_EXTENSIONS))}.", 400)

            app_dir = os.path.join(ATTACH_DIR, app_id)
            os.makedirs(app_dir, exist_ok=True)
            stored_name = f"{uuid.uuid4().hex}{ext}"
            dest = os.path.join(app_dir, stored_name)
            f.save(dest)
            size = os.path.getsize(dest)
            if size > MAX_ATTACHMENT_BYTES:
                os.remove(dest)
                return json_error("File too large. Maximum size is 5 MB.", 400)

            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "INSERT INTO leave_attachments (leave_application_id, original_name, stored_name, size_bytes, uploaded_at, uploaded_by) "
                "VALUES (?,?,?,?,?,?)",
                (app_id, safe_name, stored_name, size, _now_iso(), employee["employee_id"]),
            )
            _write_audit(conn, app_id, employee, "ATTACHMENT_ADDED", safe_name, row["status"], row["status"])
            conn.execute("COMMIT")
            return jsonify({"message": "Document uploaded.", "original_name": safe_name, "size": size}), 201
        finally:
            conn.close()

    @bp.route("/leave/applications/<app_id>/attachments/<int:attachment_id>", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def download_attachment(app_id, attachment_id):
        viewer = request.leave_employee
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM leave_applications WHERE id = ?", (app_id,)).fetchone()
            if not row:
                return json_error("Leave application not found.", 404)
            if not _can_see_detail(viewer["employee_id"], viewer["role"], row["employee_id"]):
                return json_error("You are not authorized to view this document.", 403)
            att = conn.execute(
                "SELECT * FROM leave_attachments WHERE id = ? AND leave_application_id = ?", (attachment_id, app_id)
            ).fetchone()
            if not att:
                return json_error("Document not found.", 404)
            path = os.path.join(ATTACH_DIR, app_id, att["stored_name"])
            if not os.path.exists(path):
                return json_error("Document file is missing on the server.", 404)
            return send_file(path, as_attachment=True, download_name=att["original_name"])
        finally:
            conn.close()

    # ==================================================================
    #  Calendar / today / team availability
    # ==================================================================

    def _calendar_query(conn, date_from, date_to, employee_id=None, leave_type_id=None, status=None):
        clauses = ["la.from_date <= ?", "la.to_date >= ?"]
        params = [date_to, date_from]
        if status and status != "all":
            clauses.append("la.status = ?")
            params.append(status)
        else:
            clauses.append(f"la.status IN ({','.join('?' for _ in (STATUS_APPROVED, STATUS_PENDING_RO, STATUS_PENDING_HOD, STATUS_RETURNED))})")
            params.extend([STATUS_APPROVED, STATUS_PENDING_RO, STATUS_PENDING_HOD, STATUS_RETURNED])
        if employee_id:
            clauses.append("la.employee_id = ?")
            params.append(employee_id)
        if leave_type_id:
            clauses.append("la.leave_type_id = ?")
            params.append(int(leave_type_id))
        sql = APPLICATION_SELECT + "WHERE " + " AND ".join(clauses) + " ORDER BY la.from_date"
        return conn.execute(sql, params).fetchall()

    def _leave_dates(row, date_from, date_to, holidays):
        """The dates within date_from..date_to that this leave covers; Casual Leave skips days off."""
        cur = max(dt.date.fromisoformat(row["from_date"]), dt.date.fromisoformat(date_from))
        last = min(dt.date.fromisoformat(row["to_date"]), dt.date.fromisoformat(date_to))
        dates = []
        while cur <= last:
            if row["lt_code"] != CL_CODE or not is_day_off(cur, holidays):
                dates.append(cur.isoformat())
            cur += dt.timedelta(days=1)
        return dates

    def _approved_leave(conn, date_from, date_to):
        """Approved applications with at least one day of leave within date_from..date_to."""
        holidays = get_holidays_set(conn)
        rows = _calendar_query(conn, date_from, date_to, status=STATUS_APPROVED)
        return [r for r in rows if _leave_dates(r, date_from, date_to, holidays)]

    @bp.route("/leave/calendar", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def leave_calendar():
        viewer = request.leave_employee
        date_from = request.args.get("from") or dt.date.today().replace(day=1).isoformat()
        date_to = request.args.get("to") or (dt.date.today().replace(day=1) + dt.timedelta(days=40)).isoformat()
        if not _valid_date(date_from) or not _valid_date(date_to):
            return json_error("Valid 'from' and 'to' dates are required.", 400)

        conn = _connect()
        try:
            rows = _calendar_query(
                conn, date_from, date_to,
                employee_id=request.args.get("employee_id"),
                leave_type_id=request.args.get("leave_type_id"),
                status=request.args.get("status"),
            )
            config = get_config(conn)
            events = []
            for r in rows:
                emp = get_roster_employee(conn, r["employee_id"])
                visible = _can_see_detail(viewer["employee_id"], viewer["role"], r["employee_id"])
                events.append({
                    "application_id": r["id"],
                    "application_no": r["application_no"],
                    "employee_id": r["employee_id"],
                    "employee_name": r["employee_name"],
                    "employee_color": emp["color"] if emp else "#64748b",
                    "leave_type_code": r["lt_code"],
                    "leave_type_name": r["lt_name"],
                    "from_date": r["from_date"],
                    "to_date": r["to_date"],
                    "day_type": r["day_type"],
                    "status": r["status"],
                    "is_pending": r["status"] in (STATUS_PENDING_RO, STATUS_PENDING_HOD, STATUS_RETURNED),
                    "reason": r["reason"] if visible else None,
                })

            # Per-date approved headcount, for the "high leave concentration" banner.
            counts = {}
            holidays = get_holidays_set(conn)
            for r in rows:
                if r["status"] != STATUS_APPROVED:
                    continue
                for day in _leave_dates(r, date_from, date_to, holidays):
                    counts[day] = counts.get(day, 0) + 1
            concentration_alerts = [d for d, c in counts.items() if c >= config["high_concentration_threshold"]]

            return jsonify({"events": events, "concentration_alerts": sorted(concentration_alerts)})
        finally:
            conn.close()

    @bp.route("/leave/today", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def leave_today():
        conn = _connect()
        try:
            today = dt.date.today().isoformat()
            rows = _approved_leave(conn, today, today)
            config = get_config(conn)
            on_leave = []
            for r in rows:
                emp = get_roster_employee(conn, r["employee_id"])
                on_leave.append({
                    "employee_id": r["employee_id"], "employee_name": r["employee_name"],
                    "employee_color": emp["color"] if emp else "#64748b",
                    "leave_type_name": r["lt_name"], "day_type": r["day_type"],
                })
            return jsonify({
                "date": today,
                "on_leave": on_leave,
                "high_concentration": len(on_leave) >= config["high_concentration_threshold"],
            })
        finally:
            conn.close()

    @bp.route("/leave/team-availability", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def team_availability():
        conn = _connect()
        try:
            today = dt.date.today()
            week_start = today - dt.timedelta(days=today.weekday())
            week_end = week_start + dt.timedelta(days=6)
            roster = list_roster(conn)
            today_rows = _approved_leave(conn, today.isoformat(), today.isoformat())
            week_rows = _approved_leave(conn, week_start.isoformat(), week_end.isoformat())
            today_ids = {r["employee_id"] for r in today_rows}
            week_ids = {r["employee_id"] for r in week_rows}
            result = [{
                "employee_id": e["employee_id"], "name": e["name"], "color": e["color"],
                "today": "On Leave" if e["employee_id"] in today_ids else "Available",
                "this_week": "On Leave" if e["employee_id"] in week_ids else "Available",
            } for e in roster]
            return jsonify(result)
        finally:
            conn.close()

    # ==================================================================
    #  Dashboard / pending approvals / history / export / reports
    # ==================================================================

    @bp.route("/leave/dashboard", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def leave_dashboard():
        viewer = request.leave_employee
        conn = _connect()
        try:
            today = dt.date.today().isoformat()

            my_rows = conn.execute(
                APPLICATION_SELECT + "WHERE la.employee_id = ? ORDER BY la.created_at DESC LIMIT 8",
                (viewer["employee_id"],),
            ).fetchall()
            recent = [_serialize_application(conn, r, viewer["employee_id"], viewer["role"], include_attachments=False) for r in my_rows]
            pending_count = sum(1 for r in my_rows if r["status"] in OPEN_STATUSES)
            approved_count = conn.execute(
                "SELECT COUNT(*) c FROM leave_applications WHERE employee_id = ? AND status = ?",
                (viewer["employee_id"], STATUS_APPROVED),
            ).fetchone()["c"]
            upcoming_rows = conn.execute(
                APPLICATION_SELECT + "WHERE la.employee_id = ? AND la.status = ? AND la.from_date >= ? ORDER BY la.from_date LIMIT 5",
                (viewer["employee_id"], STATUS_APPROVED, today),
            ).fetchall()
            upcoming = [_serialize_application(conn, r, viewer["employee_id"], viewer["role"], include_attachments=False) for r in upcoming_rows]

            today_rows = _approved_leave(conn, today, today)
            on_leave_by_id = {r["employee_id"]: r["lt_name"] for r in today_rows}
            roster_all = list_roster(conn)
            today_on_leave = [
                {"employee_id": e["employee_id"], "employee_name": e["name"], "designation": e["designation"],
                 "leave_type_name": on_leave_by_id[e["employee_id"]]}
                for e in roster_all if e["employee_id"] in on_leave_by_id
            ]
            available_today = [
                {"employee_id": e["employee_id"], "employee_name": e["name"], "designation": e["designation"]}
                for e in roster_all if e["employee_id"] not in on_leave_by_id
            ]
            manpower = {
                "total": len(roster_all), "on_leave": len(on_leave_by_id),
                "available": len(roster_all) - len(on_leave_by_id),
            }

            payload = {
                "pending_count": pending_count, "approved_count": approved_count,
                "upcoming": upcoming, "recent": recent,
                "manpower": manpower, "today_on_leave": today_on_leave, "available_today": available_today,
            }

            if viewer["role"] in (ROLE_REPORTING_OFFICER, ROLE_HOD):
                pending_status = STATUS_PENDING_RO if viewer["role"] == ROLE_REPORTING_OFFICER else STATUS_PENDING_HOD
                month_start = today[:7] + "-01"
                pending_mine = conn.execute(
                    "SELECT COUNT(*) c FROM leave_applications WHERE status = ? AND current_approver_id = ?",
                    (pending_status, viewer["employee_id"]),
                ).fetchone()["c"]
                approved_month = conn.execute(
                    "SELECT COUNT(*) c FROM leave_audit_log WHERE actor_id = ? AND action IN ('APPROVED','REPORTING_OFFICER_APPROVED') AND created_at >= ?",
                    (viewer["employee_id"], month_start),
                ).fetchone()["c"]
                rejected_month = conn.execute(
                    "SELECT COUNT(*) c FROM leave_audit_log WHERE actor_id = ? AND action = 'REJECTED' AND created_at >= ?",
                    (viewer["employee_id"], month_start),
                ).fetchone()["c"]
                team_ids = [viewer["employee_id"]] if viewer["role"] == ROLE_HOD else [
                    r["employee_id"] for r in conn.execute(
                        "SELECT employee_id FROM leave_employees WHERE reporting_officer_id = ?", (viewer["employee_id"],)
                    ).fetchall()
                ]
                team_today = [e for e in today_on_leave if e["employee_id"] in team_ids] if viewer["role"] == ROLE_REPORTING_OFFICER else today_on_leave
                payload["officer"] = {
                    "pending_my_approval": pending_mine, "approved_this_month": approved_month,
                    "rejected_this_month": rejected_month, "team_on_leave_today": team_today,
                }

            if viewer["role"] == ROLE_HOD:
                leaves_this_month = conn.execute(
                    "SELECT COUNT(*) c FROM leave_applications WHERE from_date >= ? AND status != 'WITHDRAWN'",
                    (today[:7] + "-01",),
                ).fetchone()["c"]
                pending_final = conn.execute(
                    "SELECT COUNT(*) c FROM leave_applications WHERE status = ?", (STATUS_PENDING_HOD,)
                ).fetchone()["c"]
                by_type = conn.execute(
                    "SELECT lt.name as name, COUNT(*) c FROM leave_applications la JOIN leave_types lt ON lt.id = la.leave_type_id "
                    "WHERE la.status = 'APPROVED' GROUP BY lt.name"
                ).fetchall()
                payload["hod"] = {
                    "leaves_this_month": leaves_this_month, "pending_final_approval": pending_final,
                    "leave_by_type": [{"name": r["name"], "count": r["c"]} for r in by_type],
                }

            return jsonify(payload)
        finally:
            conn.close()

    @bp.route("/leave/pending-approvals", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def pending_approvals():
        viewer = request.leave_employee
        if viewer["role"] not in (ROLE_REPORTING_OFFICER, ROLE_HOD):
            return jsonify([])
        status = STATUS_PENDING_RO if viewer["role"] == ROLE_REPORTING_OFFICER else STATUS_PENDING_HOD
        conn = _connect()
        try:
            rows = conn.execute(
                APPLICATION_SELECT + "WHERE la.status = ? AND la.current_approver_id = ? ORDER BY la.submitted_at",
                (status, viewer["employee_id"]),
            ).fetchall()
            return jsonify([_serialize_application(conn, r, viewer["employee_id"], viewer["role"], include_balance=True) for r in rows])
        finally:
            conn.close()

    @bp.route("/leave/history", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def leave_history():
        return list_applications()

    def _history_rows_for_export(conn, viewer):
        scope = request.args.get("scope", "mine" if viewer["role"] == ROLE_EMPLOYEE else "department")
        clause, params = _application_scope_filter(conn, viewer, scope, request.args.get("employee_id"))
        sql = APPLICATION_SELECT + "WHERE " + clause + " ORDER BY la.from_date DESC"
        return conn.execute(sql, params).fetchall()

    @bp.route("/leave/export", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def export_history():
        viewer = request.leave_employee
        conn = _connect()
        try:
            rows = _history_rows_for_export(conn, viewer)
            buf = io.StringIO()
            writer = csv.writer(buf)
            writer.writerow(["Application No", "Employee", "Leave Type", "From", "To", "Days", "Status", "Submitted On"])
            for r in rows:
                writer.writerow([r["application_no"], r["employee_name"], r["lt_name"], r["from_date"], r["to_date"],
                                  r["total_days"], STATUS_LABELS.get(r["status"], r["status"]), r["submitted_at"]])
            output = buf.getvalue().encode("utf-8-sig")
            return app.response_class(
                output, mimetype="text/csv",
                headers={"Content-Disposition": "attachment; filename=leave_history.csv"},
            )
        finally:
            conn.close()

    @bp.route("/leave/reports/monthly", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def report_monthly():
        viewer = request.leave_employee
        year = int(request.args.get("year") or dt.date.today().year)
        month = int(request.args.get("month") or dt.date.today().month)
        conn = _connect()
        try:
            prefix = f"{year}-{month:02d}"
            clause, params = _application_scope_filter(conn, viewer, "department", None)
            rows = conn.execute(
                APPLICATION_SELECT + f"WHERE {clause} AND (substr(la.from_date,1,7) = ? OR substr(la.to_date,1,7) = ?) "
                "ORDER BY la.from_date",
                params + [prefix, prefix],
            ).fetchall()
            return jsonify([{
                "employee_name": r["employee_name"], "leave_type": r["lt_name"], "from_date": r["from_date"],
                "to_date": r["to_date"], "days": r["total_days"], "status": STATUS_LABELS.get(r["status"], r["status"]),
            } for r in rows])
        finally:
            conn.close()

    @bp.route("/leave/reports/department", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def report_department():
        year = int(request.args.get("year") or dt.date.today().year)
        conn = _connect()
        try:
            rows = conn.execute(
                APPLICATION_SELECT + "WHERE la.status = 'APPROVED' AND strftime('%Y', la.from_date) = ?",
                (str(year),),
            ).fetchall()
            per_employee = {}
            for r in rows:
                bucket = per_employee.setdefault(r["employee_id"], {"employee_name": r["employee_name"], "total_days": 0, "by_type": {}})
                bucket["total_days"] += r["total_days"]
                bucket["by_type"][r["lt_code"]] = bucket["by_type"].get(r["lt_code"], 0) + r["total_days"]
            return jsonify(list(per_employee.values()))
        finally:
            conn.close()

    @bp.route("/leave/reports/pending", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    @_require_leave_hod
    def report_pending():
        conn = _connect()
        try:
            ro_rows = conn.execute(APPLICATION_SELECT + "WHERE la.status = ?", (STATUS_PENDING_RO,)).fetchall()
            hod_rows = conn.execute(APPLICATION_SELECT + "WHERE la.status = ?", (STATUS_PENDING_HOD,)).fetchall()
            viewer = request.leave_employee
            return jsonify({
                "reporting_officer_level": [_serialize_application(conn, r, viewer["employee_id"], viewer["role"]) for r in ro_rows],
                "hod_level": [_serialize_application(conn, r, viewer["employee_id"], viewer["role"]) for r in hod_rows],
            })
        finally:
            conn.close()

    # ==================================================================
    #  Notifications
    # ==================================================================

    @bp.route("/leave/notifications", methods=["GET"])
    @require_login_token
    @_require_leave_roster
    def list_notifications():
        viewer = request.leave_employee
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT * FROM leave_notifications WHERE recipient_employee_id = ? ORDER BY created_at DESC LIMIT 50",
                (viewer["employee_id"],),
            ).fetchall()
            unread = conn.execute(
                "SELECT COUNT(*) c FROM leave_notifications WHERE recipient_employee_id = ? AND is_read = 0",
                (viewer["employee_id"],),
            ).fetchone()["c"]
            return jsonify({"notifications": [dict(r) for r in rows], "unread_count": unread})
        finally:
            conn.close()

    @bp.route("/leave/notifications/<int:notif_id>/read", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def mark_notification_read(notif_id):
        viewer = request.leave_employee
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "UPDATE leave_notifications SET is_read = 1 WHERE id = ? AND recipient_employee_id = ?",
                (notif_id, viewer["employee_id"]),
            )
            conn.execute("COMMIT")
            return jsonify({"message": "ok"})
        finally:
            conn.close()

    @bp.route("/leave/notifications/read-all", methods=["POST"])
    @require_login_token
    @_require_leave_roster
    def mark_all_notifications_read():
        viewer = request.leave_employee
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute(
                "UPDATE leave_notifications SET is_read = 1 WHERE recipient_employee_id = ? AND is_read = 0",
                (viewer["employee_id"],),
            )
            conn.execute("COMMIT")
            return jsonify({"message": "ok"})
        finally:
            conn.close()

    app.register_blueprint(bp)
    return bp
