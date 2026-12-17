"""Login sessions and refresh tokens (SQLite, so a backend restart keeps them).

A session lives until `idle_seconds` pass without activity. The access token
(JWT) only names its session; whether it is still valid is decided here. The
refresh token is a random value used once: every refresh hands out a new one.
Only its hash is stored. A refresh token used again later was copied, so the
whole session is ended.
"""

import hashlib
import json
import secrets
import sqlite3
import threading
import time
import uuid
from contextlib import closing

# Two browser tabs may refresh at the same moment, or a reply may get lost:
# a used refresh token still works for this long.
REUSE_GRACE_SECONDS = 60
# A request that counts as activity is written down at most this often.
_TOUCH_EVERY_SECONDS = 15


def _hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


class SessionStore:
    def __init__(self, path, idle_seconds):
        self.path = path
        self.idle_seconds = idle_seconds
        self._lock = threading.Lock()
        with self._lock, closing(self._open()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS sessions (
                    sid TEXT PRIMARY KEY, username TEXT NOT NULL, claims TEXT NOT NULL,
                    created REAL NOT NULL, last_active REAL NOT NULL, checked REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS sessions_user ON sessions (username);
                CREATE TABLE IF NOT EXISTS refresh_tokens (
                    hash TEXT PRIMARY KEY, sid TEXT NOT NULL, used REAL);
                CREATE INDEX IF NOT EXISTS refresh_sid ON refresh_tokens (sid);
            """)

    def _open(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        return db

    def _row(self, db, sid):
        """The live session, or None if it was ended or has been idle too long."""
        row = db.execute("SELECT * FROM sessions WHERE sid = ?", (sid,)).fetchone()
        if not row or time.time() - row["last_active"] >= self.idle_seconds:
            return None
        return self._as_dict(row)

    def _as_dict(self, row):
        return {"sid": row["sid"], "username": row["username"], "claims": json.loads(row["claims"]),
                "created": row["created"], "checked": row["checked"],
                "expires": row["last_active"] + self.idle_seconds}

    @staticmethod
    def _delete(db, sids):
        for sid in sids:
            db.execute("DELETE FROM sessions WHERE sid = ?", (sid,))
            db.execute("DELETE FROM refresh_tokens WHERE sid = ?", (sid,))

    @staticmethod
    def _new_refresh_token(db, sid):
        token = secrets.token_urlsafe(48)
        db.execute("INSERT INTO refresh_tokens (hash, sid) VALUES (?, ?)", (_hash(token), sid))
        return token

    def create(self, username, claims):
        """Start a session. Returns (session, refresh_token)."""
        now, sid = time.time(), uuid.uuid4().hex
        with self._lock, closing(self._open()) as db, db:
            self._delete(db, [r["sid"] for r in db.execute(
                "SELECT sid FROM sessions WHERE last_active <= ?", (now - self.idle_seconds,)).fetchall()])
            db.execute("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?)",
                       (sid, username, json.dumps(claims), now, now, now))
            return self._row(db, sid), self._new_refresh_token(db, sid)

    def get(self, sid, active=False):
        """The live session or None. `active` restarts its idle time."""
        with self._lock, closing(self._open()) as db, db:
            session = self._row(db, sid)
            now = time.time()
            if session and active and now + self.idle_seconds - session["expires"] >= _TOUCH_EVERY_SECONDS:
                db.execute("UPDATE sessions SET last_active = ? WHERE sid = ?", (now, sid))
                session = self._row(db, sid)
            return session

    def refresh(self, token, active):
        """Swap a refresh token for a new one. Returns (session, new_token), or
        (None, reason) with reason "ended" or "reused"."""
        now = time.time()
        with self._lock, closing(self._open()) as db, db:
            found = db.execute("SELECT * FROM refresh_tokens WHERE hash = ?", (_hash(token),)).fetchone()
            session = self._row(db, found["sid"]) if found else None
            if not session:
                return None, "ended"
            sid = session["sid"]
            if found["used"] and now - found["used"] > REUSE_GRACE_SECONDS:
                self._delete(db, [sid])
                return None, "reused"
            if not found["used"]:
                db.execute("UPDATE refresh_tokens SET used = ? WHERE hash = ?", (now, found["hash"]))
            if active:
                db.execute("UPDATE sessions SET last_active = ? WHERE sid = ?", (now, sid))
            return self._row(db, sid), self._new_refresh_token(db, sid)

    def update_claims(self, sid, claims):
        """Store what Active Directory says about the user now."""
        with self._lock, closing(self._open()) as db, db:
            db.execute("UPDATE sessions SET claims = ?, checked = ? WHERE sid = ?",
                       (json.dumps(claims), time.time(), sid))
            return self._row(db, sid)

    def end(self, sid):
        with self._lock, closing(self._open()) as db, db:
            self._delete(db, [sid])

    def end_user(self, username):
        """End every session of a user."""
        with self._lock, closing(self._open()) as db, db:
            self._delete(db, [r["sid"] for r in db.execute(
                "SELECT sid FROM sessions WHERE username = ? COLLATE NOCASE", (username,)).fetchall()])

    def active_users(self):
        """{username: time the last of their sessions expires}"""
        with self._lock, closing(self._open()) as db, db:
            rows = db.execute("SELECT username, MAX(last_active) AS last FROM sessions "
                              "WHERE last_active > ? GROUP BY username",
                              (time.time() - self.idle_seconds,)).fetchall()
            return {r["username"]: r["last"] + self.idle_seconds for r in rows}
