"""Conference Room Booking module for the ERLDC SSO Portal.

Self-contained Flask Blueprint with its own SQLite-backed store
(``workspace_data/conference_bookings.db``). It is registered onto the
shared Flask app defined in ldapcode.py via ``register_conference_routes``,
which is handed just enough from the host module to stay decoupled:

- ``app``                  the shared Flask instance to attach routes to
- ``require_login_token``  the existing SSO auth decorator (sets
                            ``request.sso_user`` from the session JWT)
- ``get_employee_directory`` callable returning the cached LDAP employee
                            directory (list of dicts with Name/Emp_id/Mail/
                            Department/Designation)
- ``admin_department``     the department name treated as having
                            unrestricted (admin) access to every booking,
                            mirroring the IT-admin convention already used
                            by the Admin Console (see ``is_admin`` below)

Design decisions worth documenting:

- Storage is SQLite (stdlib, no new dependency) rather than the JSON files
  used elsewhere in this backend, because room-booking conflict checks must
  be race-free under concurrent requests. Each write uses ``BEGIN
  IMMEDIATE`` so the conflict check and the insert/update happen inside a
  single serialized transaction — no two overlapping bookings can ever be
  created for the same room, even if two users submit at the same instant.
- "Admin" access is not a separate role/flag on the SSO token yet, so it is
  approximated with the same rule the Admin Console already uses:
  ``Department == "Information Technology (IT)"``. This is isolated to the
  single ``is_admin()`` helper below so it is trivial to swap for a real
  role claim later without touching every authorization check.
- Booking status stored in the DB is only ever "confirmed" or "cancelled".
  "Ongoing" / "Completed" are derived at read time from the current server
  time vs. the booking's date/time window, so there is no background job
  needed to keep status in sync.
- Notification recipients are resolved into three additive groups that are
  merged into a single de-duplicated set before sending, so a person who is
  both a selected participant and a member of the notified department only
  receives one email:
    1. Selected participants (if "notify participants" is on)
    2. Either the organizer's whole department, or the ERLDC-wide address
       (erldcgr@grid-india.in) if "notify all" is on — gated by a
       "send broadcast" master switch so a quick, informal booking doesn't
       have to email an entire department by default reflex.
  Email is sent from a background thread so booking create/update/cancel
  responses never wait on Microsoft Graph latency.
"""

import datetime as dt
import json
import logging
import os
import re
import sqlite3
import threading
import uuid
from html import escape as _esc

from flask import Blueprint, jsonify, request

from mail_config import send_mail

logger = logging.getLogger("sso_backend.conference")

# ---------------------------------------------------------------------------
#  Storage
# ---------------------------------------------------------------------------

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "workspace_data")
os.makedirs(DATA_DIR, exist_ok=True)
DB_PATH = os.path.join(DATA_DIR, "conference_bookings.db")

ERLDC_ALL_MAIL = "erldcgr@grid-india.in"
WORK_DAY_START = "08:00"
WORK_DAY_END = "19:00"

# Once a booking's start time is more than this many minutes in the past, it
# is permanently locked: no one — including the organizing department and
# admins — can edit, reschedule or cancel it any more. It is never deleted
# (bookings are soft-cancelled, not removed from the table) and stays fully
# visible to every employee, so this is the only enforcement point needed to
# turn a past booking into an immutable historical record.
EDIT_LOCK_GRACE_MINUTES = 15

DEFAULT_ROOMS = [
    # (slug, name, description, location, capacity, facilities, sort_order)
    (
        "main",
        "ERLDC Main Conference Room",
        "Primary conference room for large meetings, reviews and presentations.",
        "ERLDC, Ground Floor",
        30,
        json.dumps(["Projector", "Video Conference", "Whiteboard", "Podium"]),
        1,
    ),
    (
        "fifth-floor",
        "5th Floor Conference Room",
        "Compact meeting room suited for team discussions and small reviews.",
        "5th Floor",
        12,
        json.dumps(["TV Display", "Whiteboard"]),
        2,
    ),
]


def _connect():
    conn = sqlite3.connect(DB_PATH, timeout=30)
    conn.isolation_level = None  # autocommit off; transactions are managed explicitly below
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
            CREATE TABLE IF NOT EXISTS conference_rooms (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                slug TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                location TEXT DEFAULT '',
                capacity INTEGER DEFAULT 0,
                facilities TEXT DEFAULT '[]',
                active INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS conference_bookings (
                id TEXT PRIMARY KEY,
                room_id INTEGER NOT NULL REFERENCES conference_rooms(id),
                booking_date TEXT NOT NULL,
                start_time TEXT NOT NULL,
                end_time TEXT NOT NULL,
                title TEXT NOT NULL,
                purpose TEXT DEFAULT '',
                organizer_employee_id TEXT NOT NULL,
                organizer_name TEXT NOT NULL,
                organizer_department TEXT NOT NULL,
                organizer_email TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'confirmed',
                notify_participants INTEGER NOT NULL DEFAULT 0,
                notify_all INTEGER NOT NULL DEFAULT 0,
                send_broadcast INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                created_by TEXT NOT NULL,
                updated_at TEXT,
                updated_by TEXT,
                cancelled_at TEXT,
                cancelled_by TEXT,
                cancel_reason TEXT
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS conference_booking_participants (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                booking_id TEXT NOT NULL REFERENCES conference_bookings(id) ON DELETE CASCADE,
                employee_id TEXT NOT NULL,
                employee_name TEXT NOT NULL,
                employee_email TEXT DEFAULT '',
                department TEXT DEFAULT '',
                designation TEXT DEFAULT '',
                sort_order INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_bookings_room_date ON conference_bookings(room_id, booking_date, status)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_participants_booking ON conference_booking_participants(booking_id)"
        )

        for slug, name, desc, loc, cap, facilities, order in DEFAULT_ROOMS:
            conn.execute(
                "INSERT OR IGNORE INTO conference_rooms "
                "(slug, name, description, location, capacity, facilities, sort_order) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (slug, name, desc, loc, cap, facilities, order),
            )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
#  Small helpers
# ---------------------------------------------------------------------------

TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _valid_time(value):
    return bool(value) and bool(TIME_RE.match(value))


def _valid_date(value):
    if not value or not DATE_RE.match(value):
        return False
    try:
        dt.date.fromisoformat(value)
        return True
    except ValueError:
        return False


def _minutes(hhmm):
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _fmt_hhmm(total_minutes):
    total_minutes = max(0, min(total_minutes, 23 * 60 + 59))
    return f"{total_minutes // 60:02d}:{total_minutes % 60:02d}"


def _fmt_date_human(date_str):
    return dt.date.fromisoformat(date_str).strftime("%A, %d %B %Y")


def _fmt_time_human(hhmm):
    return dt.datetime.strptime(hhmm, "%H:%M").strftime("%I:%M %p").lstrip("0")


def compute_status(booking_date, start_time, end_time, status):
    if status == "cancelled":
        return "cancelled"
    now = dt.datetime.now()
    try:
        start_dt = dt.datetime.combine(dt.date.fromisoformat(booking_date), dt.time.fromisoformat(start_time))
        end_dt = dt.datetime.combine(dt.date.fromisoformat(booking_date), dt.time.fromisoformat(end_time))
    except ValueError:
        return status
    if now < start_dt:
        return "confirmed"
    if start_dt <= now < end_dt:
        return "ongoing"
    return "completed"


def is_locked_for_editing(booking_date, start_time):
    """True once EDIT_LOCK_GRACE_MINUTES have passed since the booking's
    start time — independent of status, department or admin rights."""
    try:
        start_dt = dt.datetime.combine(dt.date.fromisoformat(booking_date), dt.time.fromisoformat(start_time))
    except ValueError:
        return False
    return dt.datetime.now() >= start_dt + dt.timedelta(minutes=EDIT_LOCK_GRACE_MINUTES)


# ---------------------------------------------------------------------------
#  Room / booking data access
# ---------------------------------------------------------------------------

def _row_to_room(row):
    return {
        "id": row["id"],
        "slug": row["slug"],
        "name": row["name"],
        "description": row["description"],
        "location": row["location"],
        "capacity": row["capacity"],
        "facilities": json.loads(row["facilities"] or "[]"),
        "active": bool(row["active"]),
    }


def get_rooms(conn, include_inactive=False):
    q = "SELECT * FROM conference_rooms"
    if not include_inactive:
        q += " WHERE active = 1"
    q += " ORDER BY sort_order, name"
    return [_row_to_room(r) for r in conn.execute(q).fetchall()]


def get_room(conn, room_id):
    if room_id is None:
        return None
    row = conn.execute("SELECT * FROM conference_rooms WHERE id = ?", (room_id,)).fetchone()
    return _row_to_room(row) if row else None


def find_conflicts(conn, room_id, booking_date, start_time, end_time, exclude_id=None):
    query = (
        "SELECT id, title, start_time, end_time, organizer_name, organizer_department "
        "FROM conference_bookings "
        "WHERE room_id = ? AND booking_date = ? AND status = 'confirmed' "
        "AND start_time < ? AND end_time > ?"
    )
    params = [room_id, booking_date, end_time, start_time]
    if exclude_id:
        query += " AND id != ?"
        params.append(exclude_id)
    return [dict(r) for r in conn.execute(query, params).fetchall()]


def suggest_slots(conn, room_id, booking_date, start_time, end_time, exclude_id=None, max_suggestions=3):
    duration = _minutes(end_time) - _minutes(start_time)
    if duration <= 0:
        duration = 60

    query = "SELECT start_time, end_time FROM conference_bookings WHERE room_id = ? AND booking_date = ? AND status = 'confirmed'"
    params = [room_id, booking_date]
    if exclude_id:
        query += " AND id != ?"
        params.append(exclude_id)
    rows = conn.execute(query, params).fetchall()
    busy = sorted((_minutes(r["start_time"]), _minutes(r["end_time"])) for r in rows)

    day_start, day_end = _minutes(WORK_DAY_START), _minutes(WORK_DAY_END)
    free_gaps = []
    cursor = day_start
    for b_start, b_end in busy:
        if b_start > cursor:
            free_gaps.append((cursor, b_start))
        cursor = max(cursor, b_end)
    if cursor < day_end:
        free_gaps.append((cursor, day_end))

    candidates = [(g_start, g_start + duration) for g_start, g_end in free_gaps if g_end - g_start >= duration]
    requested_start = _minutes(start_time)
    candidates.sort(key=lambda s: abs(s[0] - requested_start))
    return [{"start_time": _fmt_hhmm(s), "end_time": _fmt_hhmm(e)} for s, e in candidates[:max_suggestions]]


def _row_to_booking(conn, row, viewer_department=None, admin_department=None):
    participants = [dict(p) for p in conn.execute(
        "SELECT employee_id, employee_name AS name, employee_email AS email, department, designation "
        "FROM conference_booking_participants WHERE booking_id = ? ORDER BY sort_order, employee_name",
        (row["id"],),
    ).fetchall()]
    room = get_room(conn, row["room_id"])
    locked = is_locked_for_editing(row["booking_date"], row["start_time"])

    can_manage = False
    if viewer_department is not None and row["status"] != "cancelled" and not locked:
        can_manage = (viewer_department == row["organizer_department"]) or (
            admin_department is not None and viewer_department == admin_department
        )

    return {
        "id": row["id"],
        "room": room,
        "booking_date": row["booking_date"],
        "start_time": row["start_time"],
        "end_time": row["end_time"],
        "title": row["title"],
        "purpose": row["purpose"] or "",
        "organizer": {
            "employee_id": row["organizer_employee_id"],
            "name": row["organizer_name"],
            "department": row["organizer_department"],
            "email": row["organizer_email"] or "",
        },
        "status": row["status"],
        "computed_status": compute_status(row["booking_date"], row["start_time"], row["end_time"], row["status"]),
        "notify_participants": bool(row["notify_participants"]),
        "notify_all": bool(row["notify_all"]),
        "send_broadcast": bool(row["send_broadcast"]),
        "participants": participants,
        "participant_count": len(participants),
        "can_manage": can_manage,
        "locked": locked,
        "is_own_department": viewer_department is not None and viewer_department == row["organizer_department"],
        "created_at": row["created_at"],
        "created_by": row["created_by"],
        "updated_at": row["updated_at"],
        "updated_by": row["updated_by"],
        "cancelled_at": row["cancelled_at"],
        "cancelled_by": row["cancelled_by"],
        "cancel_reason": row["cancel_reason"],
    }


# ---------------------------------------------------------------------------
#  Email notifications
# ---------------------------------------------------------------------------

_EMAIL_ACCENTS = {
    "created": ("Conference Room Booking", "#0f766e"),
    "updated": ("Conference Room Booking Updated", "#b45309"),
    "cancelled": ("Conference Room Booking Cancelled", "#be123c"),
}


def _build_email_html(action, booking):
    heading, accent = _EMAIL_ACCENTS[action]
    room = booking["room"]
    date_human = _esc(_fmt_date_human(booking["booking_date"]))
    time_range = f'{_fmt_time_human(booking["start_time"])} – {_fmt_time_human(booking["end_time"])}'
    organizer = booking["organizer"]

    rows = f"""
      <tr><td style="padding:6px 0;color:#64748b;font-size:13px;width:130px;">Room</td>
          <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{_esc(room['name'])}</td></tr>
      <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Date</td>
          <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{date_human}</td></tr>
      <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Time</td>
          <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{_esc(time_range)}</td></tr>
      <tr><td style="padding:6px 0;color:#64748b;font-size:13px;">Booked By</td>
          <td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600;">{_esc(organizer['name'])} ({_esc(organizer['department'])})</td></tr>
    """
    if booking.get("purpose"):
        rows += f"""<tr><td style="padding:6px 0;color:#64748b;font-size:13px;vertical-align:top;">Purpose</td>
          <td style="padding:6px 0;color:#0f172a;font-size:14px;">{_esc(booking['purpose'])}</td></tr>"""
    if action == "cancelled" and booking.get("cancel_reason"):
        rows += f"""<tr><td style="padding:6px 0;color:#64748b;font-size:13px;vertical-align:top;">Reason</td>
          <td style="padding:6px 0;color:#0f172a;font-size:14px;">{_esc(booking['cancel_reason'])}</td></tr>"""

    participants = booking.get("participants") or []
    participants_html = ""
    if participants:
        shown = participants[:10]
        items = "".join(f"<li>{_esc(p['name'])} ({_esc(p.get('department') or '')})</li>" for p in shown)
        more = f"<li>and {len(participants) - 10} more</li>" if len(participants) > 10 else ""
        participants_html = (
            f'<p style="margin:16px 0 0;color:#64748b;font-size:13px;">Participants</p>'
            f'<ul style="margin:6px 0 0;padding-left:18px;color:#334155;font-size:13px;">{items}{more}</ul>'
        )

    return f"""
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;">
      <div style="background:{accent};padding:20px 24px;border-radius:10px 10px 0 0;">
        <p style="margin:0;color:#ffffff;font-size:12px;letter-spacing:.06em;text-transform:uppercase;opacity:.85;">ERLDC SSO Portal &middot; Conference Room Booking</p>
        <h2 style="margin:6px 0 0;color:#ffffff;font-size:19px;">{heading}</h2>
      </div>
      <div style="background:#ffffff;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 10px 10px;padding:22px 24px;">
        <p style="margin:0 0 14px;color:#0f172a;font-size:16px;font-weight:700;">{_esc(booking['title'])}</p>
        <table style="width:100%;border-collapse:collapse;">{rows}</table>
        {participants_html}
      </div>
      <p style="text-align:center;color:#94a3b8;font-size:11px;margin:14px 0 0;">This is an automated notification from the ERLDC SSO Portal. Please do not reply to this email.</p>
    </div>
    """


def _send_booking_email(action, booking, get_employee_directory):
    try:
        dept_emails = []
        if booking["send_broadcast"] and not booking["notify_all"]:
            try:
                employees = get_employee_directory()
            except Exception:
                employees = []
            dept_emails = [
                e.get("Mail") for e in employees
                if e.get("Department") == booking["organizer"]["department"] and e.get("Mail") and e.get("Active", True)
            ]

        recipients = set()
        if booking["notify_participants"]:
            recipients.update(p["email"].lower() for p in booking["participants"] if p.get("email"))
        if booking["send_broadcast"]:
            if booking["notify_all"]:
                recipients.add(ERLDC_ALL_MAIL)
            else:
                recipients.update(e.lower() for e in dept_emails)

        if not recipients:
            return "skipped"

        organizer_email = (booking["organizer"].get("email") or "").lower()
        to = [organizer_email] if organizer_email else []
        bcc = sorted(r for r in recipients if r != organizer_email)
        if not to:
            to, bcc = bcc[:1], bcc[1:]
        if not to:
            return "skipped"

        subject_prefix = _EMAIL_ACCENTS[action][0]
        send_mail(
            to=to,
            subject=f"{subject_prefix}: {booking['title']}",
            body=_build_email_html(action, booking),
            bcc=bcc or None,
            html=True,
        )
        return "sent"
    except Exception:
        logger.exception("conference: failed to send %s notification for booking %s", action, booking.get("id"))
        return "failed"


def _send_booking_email_async(action, booking, get_employee_directory):
    threading.Thread(
        target=_send_booking_email, args=(action, booking, get_employee_directory), daemon=True
    ).start()


def _will_notify(booking):
    return bool((booking["notify_participants"] and booking["participants"]) or booking["send_broadcast"])


# ---------------------------------------------------------------------------
#  Blueprint factory
# ---------------------------------------------------------------------------

def register_conference_routes(app, require_login_token, get_employee_directory, admin_department="Information Technology (IT)"):
    init_db()
    bp = Blueprint("conference", __name__)

    def json_error(message, status=400, fields=None):
        payload = {"error": message}
        if fields:
            payload["fields"] = fields
        response = jsonify(payload)
        response.status_code = status
        return response

    def is_admin(department):
        return bool(admin_department) and department == admin_department

    def current_user():
        u = request.sso_user
        return {
            "employee_id": u.get("User", ""),
            "name": u.get("Person_Name", ""),
            "department": u.get("Department", ""),
            "email": u.get("Email", ""),
        }

    def _resolve_participants(raw_ids, employees):
        by_id = {e.get("Emp_id"): e for e in employees}
        seen = set()
        resolved = []
        for idx, emp_id in enumerate(raw_ids or []):
            emp_id = str(emp_id).strip()
            if not emp_id or emp_id in seen:
                continue
            emp = by_id.get(emp_id)
            if not emp:
                continue
            seen.add(emp_id)
            resolved.append({
                "employee_id": emp_id,
                "employee_name": emp.get("Name", ""),
                "employee_email": emp.get("Mail", ""),
                "department": emp.get("Department", ""),
                "designation": emp.get("Designation", ""),
                "sort_order": idx,
            })
        return resolved

    def _validate_booking_payload(body, employees):
        errors = {}

        try:
            room_id = int(body.get("room_id"))
        except (TypeError, ValueError):
            room_id = None
            errors["room_id"] = "Select a conference room."

        booking_date = str(body.get("booking_date") or "").strip()
        if not _valid_date(booking_date):
            errors["booking_date"] = "Enter a valid date."

        start_time = str(body.get("start_time") or "").strip()
        end_time = str(body.get("end_time") or "").strip()
        if not _valid_time(start_time):
            errors["start_time"] = "Enter a valid start time."
        if not _valid_time(end_time):
            errors["end_time"] = "Enter a valid end time."
        if _valid_time(start_time) and _valid_time(end_time) and start_time >= end_time:
            errors["end_time"] = "End time must be after the start time."

        if not errors.get("booking_date") and not errors.get("start_time"):
            start_dt = dt.datetime.combine(dt.date.fromisoformat(booking_date), dt.time.fromisoformat(start_time))
            if start_dt < dt.datetime.now() - dt.timedelta(minutes=5):
                errors["booking_date"] = "Cannot book a conference room in the past."

        title = str(body.get("title") or "").strip()
        if not title:
            errors["title"] = "Meeting title is required."
        elif len(title) > 200:
            errors["title"] = "Meeting title must be under 200 characters."

        purpose = str(body.get("purpose") or "").strip()
        if len(purpose) > 2000:
            errors["purpose"] = "Purpose/agenda must be under 2000 characters."

        participants = _resolve_participants(body.get("participants"), employees)

        data = {
            "room_id": room_id,
            "booking_date": booking_date,
            "start_time": start_time,
            "end_time": end_time,
            "title": title,
            "purpose": purpose,
            "participants": participants,
            "notify_participants": bool(body.get("notify_participants")) and len(participants) > 0,
            "notify_all": bool(body.get("notify_all")),
            "send_broadcast": bool(body.get("send_broadcast", True)),
        }
        return errors, data

    def _load_employees():
        try:
            return get_employee_directory()
        except Exception:
            logger.exception("conference: employee directory unavailable")
            return []

    # ------------------------------------------------------------------
    #  Rooms / directory helpers
    # ------------------------------------------------------------------

    @bp.route("/conference/rooms", methods=["GET"])
    @require_login_token
    def list_rooms():
        conn = _connect()
        try:
            return jsonify(get_rooms(conn))
        finally:
            conn.close()

    @bp.route("/conference/departments", methods=["GET"])
    @require_login_token
    def list_departments():
        employees = _load_employees()
        depts = sorted({e.get("Department", "") for e in employees if e.get("Department")})
        return jsonify(depts)

    @bp.route("/conference/employees", methods=["GET"])
    @require_login_token
    def search_employees():
        employees = _load_employees()
        q = (request.args.get("q") or "").strip().lower()
        department = request.args.get("department") or ""
        designation = (request.args.get("designation") or "").strip().lower()
        try:
            limit = min(int(request.args.get("limit", 200) or 200), 500)
        except ValueError:
            limit = 200

        def matches(e):
            if department and e.get("Department") != department:
                return False
            if designation and designation not in (e.get("Designation") or "").lower():
                return False
            if q:
                haystack = " ".join([
                    e.get("Name", ""), e.get("Emp_id", ""), e.get("Mail", ""),
                    e.get("Department", ""), e.get("Designation", ""),
                ]).lower()
                if q not in haystack:
                    return False
            return True

        return jsonify([e for e in employees if matches(e)][:limit])

    # ------------------------------------------------------------------
    #  Bookings — read
    # ------------------------------------------------------------------

    @bp.route("/conference/bookings", methods=["GET"])
    @require_login_token
    def list_bookings():
        user = current_user()
        conn = _connect()
        try:
            clauses, params = [], []

            date = request.args.get("date")
            date_from = request.args.get("date_from")
            date_to = request.args.get("date_to")
            if date:
                clauses.append("booking_date = ?"); params.append(date)
            else:
                if date_from:
                    clauses.append("booking_date >= ?"); params.append(date_from)
                if date_to:
                    clauses.append("booking_date <= ?"); params.append(date_to)

            room_id = request.args.get("room_id")
            if room_id:
                try:
                    clauses.append("room_id = ?"); params.append(int(room_id))
                except ValueError:
                    pass

            department = request.args.get("department") or ""
            if request.args.get("my_department") == "true":
                department = user["department"]
            if department:
                clauses.append("organizer_department = ?"); params.append(department)

            organizer = request.args.get("organizer") or ""
            if request.args.get("mine") == "true":
                organizer = user["employee_id"]
            if organizer:
                clauses.append("organizer_employee_id = ?"); params.append(organizer)

            status = request.args.get("status")
            if status and status != "all":
                clauses.append("status = ?"); params.append(status)
            elif not status:
                clauses.append("status != 'cancelled'")

            q = (request.args.get("q") or "").strip()
            if q:
                like = f"%{q}%"
                clauses.append("(title LIKE ? OR purpose LIKE ? OR organizer_name LIKE ? OR organizer_department LIKE ?)")
                params.extend([like, like, like, like])

            sql = "SELECT * FROM conference_bookings"
            if clauses:
                sql += " WHERE " + " AND ".join(clauses)
            sql += " ORDER BY booking_date, start_time"

            rows = conn.execute(sql, params).fetchall()
            return jsonify([_row_to_booking(conn, r, user["department"], admin_department) for r in rows])
        finally:
            conn.close()

    @bp.route("/conference/bookings/<booking_id>", methods=["GET"])
    @require_login_token
    def get_booking(booking_id):
        user = current_user()
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM conference_bookings WHERE id = ?", (booking_id,)).fetchone()
            if not row:
                return json_error("Booking not found.", 404)
            return jsonify(_row_to_booking(conn, row, user["department"], admin_department))
        finally:
            conn.close()

    @bp.route("/conference/availability", methods=["GET"])
    @require_login_token
    def availability():
        conn = _connect()
        try:
            try:
                room_id = int(request.args.get("room_id", ""))
            except (TypeError, ValueError):
                return json_error("A valid room_id is required.", 400)
            date = request.args.get("date")
            if not _valid_date(date or ""):
                return json_error("A valid date is required.", 400)

            start_time = request.args.get("start_time")
            end_time = request.args.get("end_time")
            exclude_id = request.args.get("exclude_id")

            query = (
                "SELECT id, title, start_time, end_time, organizer_name, organizer_department "
                "FROM conference_bookings WHERE room_id = ? AND booking_date = ? AND status = 'confirmed'"
            )
            params = [room_id, date]
            if exclude_id:
                query += " AND id != ?"
                params.append(exclude_id)
            rows = conn.execute(query, params).fetchall()

            result = {"room_id": room_id, "date": date, "bookings": [dict(r) for r in rows]}
            if _valid_time(start_time or "") and _valid_time(end_time or ""):
                conflicts = find_conflicts(conn, room_id, date, start_time, end_time, exclude_id=exclude_id)
                result["available"] = len(conflicts) == 0
                result["conflicts"] = conflicts
                if conflicts:
                    result["suggestions"] = suggest_slots(conn, room_id, date, start_time, end_time, exclude_id=exclude_id)
            return jsonify(result)
        finally:
            conn.close()

    @bp.route("/conference/dashboard", methods=["GET"])
    @require_login_token
    def dashboard():
        user = current_user()
        today = dt.date.today().isoformat()
        now_time = dt.datetime.now().strftime("%H:%M")
        conn = _connect()
        try:
            rooms = get_rooms(conn)

            today_rows = conn.execute(
                "SELECT * FROM conference_bookings WHERE booking_date = ? AND status = 'confirmed' ORDER BY start_time",
                (today,),
            ).fetchall()
            today_bookings = [_row_to_booking(conn, r, user["department"], admin_department) for r in today_rows]

            occupied_room_ids = {
                b["room"]["id"] for b in today_bookings
                if b["start_time"] <= now_time < b["end_time"]
            }

            def _free_minutes_for_room(room_id):
                cursor = max(_minutes(now_time), _minutes(WORK_DAY_START))
                day_end_m = _minutes(WORK_DAY_END)
                if cursor >= day_end_m:
                    return 0
                busy = sorted(
                    (_minutes(b["start_time"]), _minutes(b["end_time"]))
                    for b in today_bookings if b["room"]["id"] == room_id and _minutes(b["end_time"]) > cursor
                )
                free = 0
                for b_start, b_end in busy:
                    b_start = max(b_start, cursor)
                    if b_start > cursor:
                        free += b_start - cursor
                    cursor = max(cursor, b_end)
                if cursor < day_end_m:
                    free += day_end_m - cursor
                return free

            available_slots = sum(_free_minutes_for_room(r["id"]) // 60 for r in rooms)

            upcoming_rows = conn.execute(
                "SELECT * FROM conference_bookings WHERE organizer_department = ? AND status = 'confirmed' "
                "AND (booking_date > ? OR (booking_date = ? AND end_time > ?)) "
                "ORDER BY booking_date, start_time LIMIT 6",
                (user["department"], today, today, now_time),
            ).fetchall()
            upcoming_dept = [_row_to_booking(conn, r, user["department"], admin_department) for r in upcoming_rows]

            return jsonify({
                "rooms_count": len(rooms),
                "todays_meetings": len(today_bookings),
                "currently_occupied": len(occupied_room_ids),
                "available_slots": available_slots,
                "todays_schedule": today_bookings,
                "my_department_upcoming": upcoming_dept,
            })
        finally:
            conn.close()

    # ------------------------------------------------------------------
    #  Bookings — write
    # ------------------------------------------------------------------

    @bp.route("/conference/bookings", methods=["POST"])
    @require_login_token
    def create_booking():
        body = request.get_json(silent=True) or {}
        employees = _load_employees()
        errors, data = _validate_booking_payload(body, employees)
        if errors:
            return json_error("Please fix the highlighted fields.", 400, errors)

        user = current_user()
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            room = get_room(conn, data["room_id"])
            if not room or not room["active"]:
                conn.execute("ROLLBACK")
                return json_error("Selected conference room is not available.", 404)

            conflicts = find_conflicts(conn, data["room_id"], data["booking_date"], data["start_time"], data["end_time"])
            if conflicts:
                conn.execute("ROLLBACK")
                suggestions = suggest_slots(conn, data["room_id"], data["booking_date"], data["start_time"], data["end_time"])
                return jsonify({
                    "error": "This conference room is already booked during the selected time.",
                    "conflicts": conflicts,
                    "suggestions": suggestions,
                }), 409

            booking_id = uuid.uuid4().hex
            now_iso = dt.datetime.now().isoformat(timespec="seconds")
            conn.execute(
                "INSERT INTO conference_bookings ("
                "id, room_id, booking_date, start_time, end_time, title, purpose, "
                "organizer_employee_id, organizer_name, organizer_department, organizer_email, "
                "status, notify_participants, notify_all, send_broadcast, created_at, created_by"
                ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    booking_id, data["room_id"], data["booking_date"], data["start_time"], data["end_time"],
                    data["title"], data["purpose"],
                    user["employee_id"], user["name"], user["department"], user["email"],
                    "confirmed", int(data["notify_participants"]), int(data["notify_all"]), int(data["send_broadcast"]),
                    now_iso, user["employee_id"],
                ),
            )
            for p in data["participants"]:
                conn.execute(
                    "INSERT INTO conference_booking_participants "
                    "(booking_id, employee_id, employee_name, employee_email, department, designation, sort_order) "
                    "VALUES (?,?,?,?,?,?,?)",
                    (booking_id, p["employee_id"], p["employee_name"], p["employee_email"], p["department"], p["designation"], p["sort_order"]),
                )
            conn.execute("COMMIT")

            row = conn.execute("SELECT * FROM conference_bookings WHERE id = ?", (booking_id,)).fetchone()
            booking = _row_to_booking(conn, row, user["department"], admin_department)
        except Exception:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            logger.exception("conference: failed to create booking")
            return json_error("Could not create the booking. Please try again.", 500)
        finally:
            conn.close()

        notify_now = _will_notify(booking)
        if notify_now:
            _send_booking_email_async("created", booking, get_employee_directory)
        booking["notification_status"] = "queued" if notify_now else "skipped"
        return jsonify(booking), 201

    @bp.route("/conference/bookings/<booking_id>", methods=["PUT"])
    @require_login_token
    def update_booking(booking_id):
        user = current_user()
        body = request.get_json(silent=True) or {}
        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM conference_bookings WHERE id = ?", (booking_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Booking not found.", 404)
            if row["status"] == "cancelled":
                conn.execute("ROLLBACK")
                return json_error("This booking has been cancelled and can no longer be edited.", 400)
            if row["organizer_department"] != user["department"] and not is_admin(user["department"]):
                conn.execute("ROLLBACK")
                return json_error("Only employees from the organizing department can modify this booking.", 403)
            if is_locked_for_editing(row["booking_date"], row["start_time"]):
                conn.execute("ROLLBACK")
                return json_error(
                    f"This booking started more than {EDIT_LOCK_GRACE_MINUTES} minutes ago and is now a permanent record. It can no longer be edited.",
                    400,
                )

            employees = _load_employees()
            errors, data = _validate_booking_payload(body, employees)
            if errors:
                conn.execute("ROLLBACK")
                return json_error("Please fix the highlighted fields.", 400, errors)

            room = get_room(conn, data["room_id"])
            if not room or not room["active"]:
                conn.execute("ROLLBACK")
                return json_error("Selected conference room is not available.", 404)

            conflicts = find_conflicts(conn, data["room_id"], data["booking_date"], data["start_time"], data["end_time"], exclude_id=booking_id)
            if conflicts:
                conn.execute("ROLLBACK")
                suggestions = suggest_slots(conn, data["room_id"], data["booking_date"], data["start_time"], data["end_time"], exclude_id=booking_id)
                return jsonify({
                    "error": "This conference room is already booked during the selected time.",
                    "conflicts": conflicts,
                    "suggestions": suggestions,
                }), 409

            now_iso = dt.datetime.now().isoformat(timespec="seconds")
            conn.execute(
                "UPDATE conference_bookings SET room_id=?, booking_date=?, start_time=?, end_time=?, "
                "title=?, purpose=?, notify_participants=?, notify_all=?, send_broadcast=?, "
                "updated_at=?, updated_by=? WHERE id=?",
                (
                    data["room_id"], data["booking_date"], data["start_time"], data["end_time"],
                    data["title"], data["purpose"],
                    int(data["notify_participants"]), int(data["notify_all"]), int(data["send_broadcast"]),
                    now_iso, user["employee_id"], booking_id,
                ),
            )
            conn.execute("DELETE FROM conference_booking_participants WHERE booking_id = ?", (booking_id,))
            for p in data["participants"]:
                conn.execute(
                    "INSERT INTO conference_booking_participants "
                    "(booking_id, employee_id, employee_name, employee_email, department, designation, sort_order) "
                    "VALUES (?,?,?,?,?,?,?)",
                    (booking_id, p["employee_id"], p["employee_name"], p["employee_email"], p["department"], p["designation"], p["sort_order"]),
                )
            conn.execute("COMMIT")

            row = conn.execute("SELECT * FROM conference_bookings WHERE id = ?", (booking_id,)).fetchone()
            booking = _row_to_booking(conn, row, user["department"], admin_department)
        except Exception:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            logger.exception("conference: failed to update booking %s", booking_id)
            return json_error("Could not update the booking. Please try again.", 500)
        finally:
            conn.close()

        notify_changes = bool(body.get("notify_changes", True))
        notify_now = notify_changes and _will_notify(booking)
        if notify_now:
            _send_booking_email_async("updated", booking, get_employee_directory)
        booking["notification_status"] = "queued" if notify_now else "skipped"
        return jsonify(booking)

    @bp.route("/conference/bookings/<booking_id>", methods=["DELETE"])
    @require_login_token
    def cancel_booking(booking_id):
        user = current_user()
        body = request.get_json(silent=True) or {}
        reason = str(body.get("reason") or "").strip()[:500]
        notify = bool(body.get("notify", True))

        conn = _connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            row = conn.execute("SELECT * FROM conference_bookings WHERE id = ?", (booking_id,)).fetchone()
            if not row:
                conn.execute("ROLLBACK")
                return json_error("Booking not found.", 404)
            if row["status"] == "cancelled":
                conn.execute("ROLLBACK")
                return json_error("This booking has already been cancelled.", 400)
            if row["organizer_department"] != user["department"] and not is_admin(user["department"]):
                conn.execute("ROLLBACK")
                return json_error("Only employees from the organizing department can cancel this booking.", 403)
            if is_locked_for_editing(row["booking_date"], row["start_time"]):
                conn.execute("ROLLBACK")
                return json_error(
                    f"This booking started more than {EDIT_LOCK_GRACE_MINUTES} minutes ago and is now a permanent record. It can no longer be cancelled.",
                    400,
                )

            now_iso = dt.datetime.now().isoformat(timespec="seconds")
            conn.execute(
                "UPDATE conference_bookings SET status='cancelled', cancelled_at=?, cancelled_by=?, cancel_reason=? WHERE id=?",
                (now_iso, user["employee_id"], reason, booking_id),
            )
            conn.execute("COMMIT")

            row = conn.execute("SELECT * FROM conference_bookings WHERE id = ?", (booking_id,)).fetchone()
            booking = _row_to_booking(conn, row, user["department"], admin_department)
        except Exception:
            try:
                conn.execute("ROLLBACK")
            except Exception:
                pass
            logger.exception("conference: failed to cancel booking %s", booking_id)
            return json_error("Could not cancel the booking. Please try again.", 500)
        finally:
            conn.close()

        notify_now = notify and _will_notify(booking)
        if notify_now:
            _send_booking_email_async("cancelled", booking, get_employee_directory)
        booking["notification_status"] = "queued" if notify_now else "skipped"
        return jsonify(booking)

    @bp.route("/conference/bookings/<booking_id>/notify", methods=["POST"])
    @require_login_token
    def resend_notification(booking_id):
        user = current_user()
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM conference_bookings WHERE id = ?", (booking_id,)).fetchone()
            if not row:
                return json_error("Booking not found.", 404)
            if row["organizer_department"] != user["department"] and not is_admin(user["department"]):
                return json_error("Only employees from the organizing department can resend this notification.", 403)
            if row["status"] == "cancelled":
                return json_error("Cannot notify participants for a cancelled booking.", 400)
            booking = _row_to_booking(conn, row, user["department"], admin_department)
        finally:
            conn.close()

        if not _will_notify(booking):
            return jsonify({"notification_status": "skipped"})
        _send_booking_email_async("created", booking, get_employee_directory)
        return jsonify({"notification_status": "queued"})

    app.register_blueprint(bp)
    return bp
