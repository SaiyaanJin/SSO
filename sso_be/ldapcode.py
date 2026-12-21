import datetime as dt
import json
import logging
import os
import random
import re
import threading
import time
import uuid
from dataclasses import dataclass
from functools import wraps

from exchangelib import Account, Configuration, Credentials, DELEGATE, Message, HTMLBody

import jwt
import ldap
from flask import Flask, Response, copy_current_request_context, jsonify, request
from flask_cors import CORS
from ldap.filter import escape_filter_chars
from mail_config import send_mail
import install_approval
from install_approval import Refused, clean_text
from sessions import SessionStore


logging.basicConfig(
    level=os.getenv("SSO_LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("sso_backend")


def _required_secret(name: str) -> str:
    """A secret from the environment or sso_be/.env (loaded by mail_config).
    There is no default on purpose: never write a secret in this file."""
    value = os.getenv(name, "")
    if not value or value == "change-me":
        raise RuntimeError(f"{name} is not set. Add it to sso_be/.env (see .env.example).")
    return value


@dataclass(frozen=True)
class Settings:
    ldap_uri: str = os.getenv("SSO_LDAP_URI", "ldap://10.3.110.120")
    ldap_base_dn: str = os.getenv("SSO_LDAP_BASE_DN", "dc=erldc,dc=net")
    ldap_domain: str = os.getenv("SSO_LDAP_DOMAIN", "erldc")
    ldap_upn_domain: str = os.getenv("SSO_LDAP_UPN_DOMAIN", "erldc.net")
    ldap_admin_user: str = os.getenv("SSO_LDAP_ADMIN_USER", "erldc\\ssoadmin")
    ldap_admin_password: str = _required_secret("SSO_LDAP_ADMIN_PASSWORD")
    employee_api_key: str = _required_secret("SSO_EMPLOYEE_API_KEY")
    frontend_secret: str = _required_secret("SSO_FRONTEND_SECRET")
    login_token_secret: str = _required_secret("SSO_LOGIN_TOKEN_SECRET")
    final_token_secret: str = _required_secret("SSO_FINAL_TOKEN_SECRET")
    # A session ends after this long without activity
    session_hours: float = float(os.getenv("SSO_SESSION_HOURS", "1"))
    # Only pages of these sites may use the refresh cookie (comma separated)
    app_origins: str = os.getenv("SSO_APP_ORIGINS", "https://sso.erldc.in")
    ldap_timeout_seconds: int = int(os.getenv("SSO_LDAP_TIMEOUT_SECONDS", "5"))
    cors_origins: str = os.getenv("SSO_CORS_ORIGINS", "*")
    debug: bool = os.getenv("SSO_DEBUG", "false").lower() == "true"
    mail_server: str = os.getenv("SSO_MAIL_SERVER", "mail.grid-india.in")
    mail_user: str = os.getenv("SSO_MAIL_USER", "nldc\\erldcnotifications")
    mail_from: str = os.getenv("SSO_MAIL_FROM", "erldcnotifications@grid-india.in")
    otp_expiry_seconds: int = int(os.getenv("SSO_OTP_EXPIRY_SECONDS", "600"))
    otp_cooldown_seconds: int = int(os.getenv("SSO_OTP_COOLDOWN_SECONDS", "60"))
    # Who may approve software installs, with the mailbox their codes go to:
    # "id=email,id=email". Empty: nothing can be approved or installed.
    install_approvers: str = os.getenv("SSO_INSTALL_APPROVERS", "")
    allow_unsigned_installers: bool = os.getenv("SSO_ALLOW_UNSIGNED_INSTALLERS", "false").lower() == "true"


settings = Settings()
app = Flask(__name__)
CORS(app, resources={r"/*": {"origins": settings.cors_origins}})

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "workspace_data")
os.makedirs(DATA_DIR, exist_ok=True)

session_store = SessionStore(os.path.join(DATA_DIR, "sessions.db"), settings.session_hours * 3600)

# In-memory OTP store: { username: { otp, email, expires_at, created_at, attempts } }
otp_store = {}

# ---------------------------------------------------------------------------
#  In-memory TTL cache (no external deps — thread-safe via threading.Lock)
# ---------------------------------------------------------------------------

class _TTLCache:
    """A simple {key -> (value, stored_at)} dict with per-entry TTL.

    Thread-safe: a single lock guards all reads and writes.
    """

    def __init__(self, default_ttl: float):
        self._ttl = default_ttl
        self._store: dict = {}
        self._lock = threading.Lock()

    def get(self, key, ttl: float = None):
        """Return cached value if still fresh, else None."""
        ttl = ttl if ttl is not None else self._ttl
        with self._lock:
            entry = self._store.get(key)
            if entry and (time.time() - entry[1]) < ttl:
                return entry[0]
            return None

    def set(self, key, value):
        with self._lock:
            self._store[key] = (value, time.time())

    def delete(self, key):
        with self._lock:
            self._store.pop(key, None)

    def clear(self):
        with self._lock:
            self._store.clear()

    def age(self, key) -> float:
        """Seconds since the entry was stored, or inf if absent."""
        with self._lock:
            entry = self._store.get(key)
            return time.time() - entry[1] if entry else float("inf")


# -- Employee directory cache (24 h) ----------------------------------------
_EMP_CACHE_TTL = 24 * 60 * 60  # seconds
_emp_cache: dict = {"data": None, "cached_at": 0.0}   # kept as-is (existing logic)

# -- Per-user password-expiry cache (24 h) ----------------------------------
_PWD_EXPIRY_CACHE_TTL = 24 * 60 * 60   # 24 hours
_pwd_expiry_cache = _TTLCache(default_ttl=_PWD_EXPIRY_CACHE_TTL)

# -- Admin stats cache (15 min) ---------------------------------------------
_ADMIN_STATS_CACHE_TTL = 15 * 60        # 15 minutes
_admin_stats_cache = _TTLCache(default_ttl=_ADMIN_STATS_CACHE_TTL)

# -- Admin user-list cache (5 min) ------------------------------------------
_ADMIN_USERS_CACHE_TTL = 5 * 60         # 5 minutes
_admin_users_cache = _TTLCache(default_ttl=_ADMIN_USERS_CACHE_TTL)


def _invalidate_admin_caches(username: str = None):
    """Call after any user-mutating admin action to flush stale data.

    Clears both the stats and user-list caches (they cover all users).
    If *username* is given the per-user password-expiry entry is also dropped.
    """
    _admin_stats_cache.clear()
    _admin_users_cache.clear()
    if username:
        _pwd_expiry_cache.delete(username)
    logger.debug("Admin caches invalidated (username=%s)", username)

DEPARTMENT_MAP = {
    "IT": "Information Technology (IT)",
    "IT-TS": "Information Technology (IT)",
    "MO": "Market Operation (MO)",
    "MO-I": "Market Operation (MO)",
    "MO-II": "Market Operation (MO)",
    "MO-III": "Market Operation (MO)",
    "MO-IV": "Market Operation (MO)",
    "MIS": "System Operation (SO)",
    "SO": "System Operation (SO)",
    "SS": "System Operation (SO)",
    "CR": "Control Room (CR)",
    "SCADA": "SCADA",
    "CS": "Contracts & Services (CS)",
    "TS": "Technical Services (TS)",
    "HR": "Human Resource (HR)",
    "COMMUNICATION": "Communication",
    "F&A": "Finance & Accounts (F&A)",
}

# Reverse map: full department name -> primary OU code used when moving a user
DEPT_TO_OU = {
    "Information Technology (IT)": "IT",
    "Market Operation (MO)": "MO",
    "System Operation (SO)": "SO",
    "Control Room (CR)": "CR",
    "SCADA": "SCADA",
    "Contracts & Services (CS)": "CS",
    "Technical Services (TS)": "TS",
    "Human Resource (HR)": "HR",
    "Communication": "COMMUNICATION",
    "Finance & Accounts (F&A)": "F&A",
}

SERVICE_ACCOUNTS = {
    "raju",
    "pritam",
    "code exchange",
    "RTSD",
    "schedule",
    "shift-in-charge",
}


def now_utc():
    return dt.datetime.now(dt.timezone.utc)


def token_time_string(moment=None):
    moment = moment or now_utc()
    return moment.isoformat(timespec="seconds")


def encode_token(payload, secret):
    token = jwt.encode(payload, secret, algorithm="HS256")
    if isinstance(token, bytes):
        return token.decode("utf-8")
    return token


def json_error(message, status_code=400):
    response = jsonify({"error": message})
    response.status_code = status_code
    return response


def get_nested_token():
    payload = request.get_json(silent=True) or {}
    token = payload.get("token")
    if token:
        return token
    return payload.get("headers", {}).get("token")


def decode_bytes(value):
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="ignore")
    return str(value)


def first_attr(attrs, name, default=""):
    values = attrs.get(name) or []
    if not values:
        return default
    return decode_bytes(values[0])


def ldap_connection(bind_user=None, password=None):
    connection = ldap.initialize(settings.ldap_uri)
    connection.protocol_version = ldap.VERSION3
    connection.set_option(ldap.OPT_REFERRALS, 0)
    connection.set_option(ldap.OPT_NETWORK_TIMEOUT, settings.ldap_timeout_seconds)
    connection.set_option(ldap.OPT_TIMEOUT, settings.ldap_timeout_seconds)
    if bind_user and password is not None:
        connection.simple_bind_s(bind_user, password)
    return connection


def bind_as_user(username, password):
    user = username.strip()
    bind_name = f"{settings.ldap_domain}\\{user}"
    connection = ldap_connection(bind_name, password)
    return connection


def user_filter(username):
    safe_username = escape_filter_chars(username.strip())
    return f"(userPrincipalName={safe_username}@{settings.ldap_upn_domain})"


def search_user(connection, username):
    result = connection.search_s(
        settings.ldap_base_dn,
        ldap.SCOPE_SUBTREE,
        user_filter(username),
        ["cn", "distinguishedName", "mail", "sAMAccountName", "telephoneNumber"],
    )
    return next((item for item in result if item and item[0]), None)


def organizational_unit_from_dn(dn):
    if not dn:
        return "Others"
    parts = dn.split(",")
    if len(parts) < 2:
        return "Others"
    ou_part = parts[1]
    if "=" in ou_part:
        return ou_part.split("=", 1)[1]
    return ou_part[3:]


def department_name_from_dn(dn):
    return DEPARTMENT_MAP.get(organizational_unit_from_dn(dn), ".Others")


def should_include_employee(attrs):
    username = first_attr(attrs, "sAMAccountName")
    return username.isdigit() or username in SERVICE_ACCOUNTS


def format_mail(attrs):
    mail = first_attr(attrs, "mail")
    if mail.lower().endswith("@posoco.in"):
        return mail.rsplit("@", 1)[0] + "@grid-india.in"
    return mail


def format_employee(dn, attrs):
    return {
        "Name": first_attr(attrs, "cn"),
        "Emp_id": first_attr(attrs, "sAMAccountName"),
        "Mail": format_mail(attrs),
        "Mobile": first_attr(attrs, "telephoneNumber"),
        "Department": department_name_from_dn(first_attr(attrs, "distinguishedName") or dn),
        "Designation": first_attr(attrs, "title"),
    }


def make_login_payload(login, username, department=None, person_name=None, email=None, reason=None):
    issued_at = now_utc()
    expires_at = issued_at + dt.timedelta(hours=settings.session_hours)
    payload = {
        "Login": login,
        "Token_Time": token_time_string(issued_at),
        "User": username,
        "iat": int(issued_at.timestamp()),
        "exp": int(expires_at.timestamp()),
        "jti": uuid.uuid4().hex,
    }
    if department is not None:
        payload["Department"] = department
    if person_name is not None:
        payload["Person_Name"] = person_name
    if email is not None:
        payload["Email"] = email
    if reason:
        payload["Reason"] = reason
    return payload


def invalid_login_token(username="", reason="Login Failed"):
    payload = make_login_payload(False, username, reason=reason)
    return jsonify({"Token": encode_token(payload, settings.login_token_secret)})


def make_session_token(session):
    """Access token for a live session; it expires when the session would."""
    claims = session["claims"]
    payload = make_login_payload(True, session["username"], claims["Department"],
                                 claims["Person_Name"], claims["Email"])
    payload["exp"] = int(session["expires"])
    payload["sid"] = session["sid"]
    return encode_token(payload, settings.login_token_secret)


class SessionEnded(jwt.InvalidTokenError):
    """The token is genuine but its session was ended or never existed."""


def decode_login_token(token, active=False):
    """Claims of a login token whose session is still alive, else a
    jwt.InvalidTokenError. The session decides, not the signature alone, so
    logout works at once and a token made up outside this server is refused.

    active=True is for /verify: other applications keep the token they were
    opened with, so its own expiry is ignored while the session lives, and
    the check counts as activity."""
    decoded = jwt.decode(token, settings.login_token_secret, algorithms=["HS256"],
                         options={"verify_exp": not active})
    if not decoded.get("Login"):
        return decoded
    session = session_store.get(str(decoded.get("sid") or ""), active=active)
    if not session or session["username"] != decoded.get("User"):
        if decoded.get("exp", 0) <= time.time():
            raise jwt.ExpiredSignatureError("Session expired")
        raise SessionEnded("Session ended")
    decoded.update(session["claims"])  # department as last read from AD
    return decoded


_REFRESH_COOKIE = "sso_refresh"
_REFRESH_COOKIE_PATH = "/token"
_ACCOUNT_CHECK_SECONDS = 300


def _app_origins():
    return {o.strip().rstrip("/").lower() for o in settings.app_origins.split(",") if o.strip()}


def _set_refresh_cookie(response, token):
    response.set_cookie(_REFRESH_COOKIE, token, httponly=True, secure=True, samesite="Strict",
                        path=_REFRESH_COOKIE_PATH, max_age=int(session_store.idle_seconds))
    return response


def _clear_refresh_cookie(response):
    response.delete_cookie(_REFRESH_COOKIE, path=_REFRESH_COOKIE_PATH, httponly=True, secure=True,
                           samesite="Strict")
    return response


def _filetime_to_unix(value):
    return int(value) / 10_000_000 - 11_644_473_600


def _current_account_claims(username, session_created):
    """Claims of the user as Active Directory has them now, or None if the
    session must end: account gone, disabled or expired, or its password was
    changed after signing in. Raises ldap.LDAPError if AD does not answer."""
    conn = admin_ldap_connection()
    try:
        result = conn.search_s(settings.ldap_base_dn, ldap.SCOPE_SUBTREE, user_filter(username),
                               ["cn", "mail", "userAccountControl", "accountExpires", "pwdLastSet"])
    finally:
        conn.unbind_s()
    record = next((item for item in result if item and item[0]), None)
    if not record:
        return None
    dn, attrs = record
    if int(first_attr(attrs, "userAccountControl", "0")) & 2:
        return None
    expires = int(first_attr(attrs, "accountExpires", "0"))
    if expires not in (0, 0x7FFFFFFFFFFFFFFF) and _filetime_to_unix(expires) < time.time():
        return None
    # A minute of slack for clocks that differ
    if _filetime_to_unix(first_attr(attrs, "pwdLastSet", "0")) > session_created + 60:
        return None
    return _account_claims(dn, attrs)


def _account_claims(dn, attrs):
    return {"Department": department_name_from_dn(dn),
            "Person_Name": first_attr(attrs, "cn") or dn.split(",", 1)[0][3:],
            "Email": format_mail(attrs)}


def require_login_token(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        token = request.headers.get("Token") or get_nested_token()
        if not token:
            return json_error("Missing token", 401)
        try:
            decoded = decode_login_token(token)
        except jwt.ExpiredSignatureError:
            return json_error("Session expired", 401)
        except jwt.InvalidTokenError:
            return json_error("Bad token", 401)
        if not decoded.get("Login"):
            return json_error(decoded.get("Reason", "Login failed"), 401)
        request.sso_user = decoded
        return view(*args, **kwargs)

    return wrapper


@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Cache-Control", "no-store")
    # Let only our own site send and receive the refresh cookie
    if (request.path in ("/token", "/token/refresh", "/logout")
            and request.headers.get("Origin", "").lower() in _app_origins()):
        response.headers["Access-Control-Allow-Credentials"] = "true"
    return response


@app.route("/", methods=["GET"])
def default():
    return jsonify({"status": "working", "service": "ERLDC SSO", "version": "2.0"})


@app.route("/health", methods=["GET"])
def health():
    checks = {"api": "ok", "ldap": "unknown"}
    status_code = 200
    try:
        connection = ldap_connection()
        connection.unbind_s()
        checks["ldap"] = "reachable"
    except ldap.LDAPError as exc:
        checks["ldap"] = "unreachable"
        status_code = 503
        logger.warning("LDAP health check failed: %s", exc)
    return jsonify(checks), status_code


def get_employee_directory(force_refresh=False):
    """Return the cached employee directory, refreshing from LDAP when stale.

    Shared by /emp_data and by other modules (e.g. conference_booking) that
    need to resolve employee name/department/email/designation without
    duplicating the LDAP fetch-and-cache logic.
    """
    now = time.time()

    if not force_refresh and _emp_cache["data"] is not None and (now - _emp_cache["cached_at"]) < _EMP_CACHE_TTL:
        logger.debug("emp_data: serving from cache (age %.0fs)", now - _emp_cache["cached_at"])
        return _emp_cache["data"]

    logger.info("emp_data: refreshing employee cache from LDAP")
    connection = None
    try:
        connection = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        result = connection.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            "(userPrincipalName=*)",
            ["cn", "distinguishedName", "mail", "sAMAccountName", "telephoneNumber", "title"],
        )
    except ldap.LDAPError:
        logger.exception("Employee LDAP query failed")
        if _emp_cache["data"] is not None:
            logger.warning("emp_data: LDAP failed, serving stale cache")
            return _emp_cache["data"]
        raise
    finally:
        if connection:
            try:
                connection.unbind_s()
            except Exception:
                pass

    employees = []
    for dn, attrs in result:
        if dn and should_include_employee(attrs):
            employees.append(format_employee(dn, attrs))

    employees.sort(key=lambda item: (item["Department"], item["Name"], item["Emp_id"]))

    _emp_cache["data"] = employees
    _emp_cache["cached_at"] = now
    logger.info("emp_data: cache updated with %d employees", len(employees))

    return employees


@app.route("/emp_data", methods=["GET", "POST"])
def emp_data():
    if request.headers.get("Data") != settings.employee_api_key:
        return json_error("invalid request", 401)

    try:
        return jsonify(get_employee_directory())
    except ldap.LDAPError as exc:
        return json_error(f"LDAP query failed: {exc}", 503)


@app.route("/token", methods=["POST"])
def token():
    login_token = get_nested_token()
    if not login_token:
        return invalid_login_token(reason="Missing token"), 400

    try:
        login_token_decoded = jwt.decode(
            login_token,
            settings.frontend_secret,
            algorithms=["HS256"],
        )
    except jwt.InvalidTokenError:
        return invalid_login_token(reason="Bad frontend token"), 400

    username = str(login_token_decoded.get("username", "")).strip()
    password = str(login_token_decoded.get("password", ""))
    if not username or not password:
        return invalid_login_token(username, "Username and password are required"), 400

    try:
        connection = bind_as_user(username, password)
        user_record = search_user(connection, username)
        if not user_record:
            logger.warning("LDAP bind succeeded but user was not found: %s", username)
            return invalid_login_token(username, "User not found")

        dn, attrs = user_record
        session, refresh_token = session_store.create(username, _account_claims(dn, attrs))
        logger.info("Successful login for %s", username)
        return _set_refresh_cookie(jsonify({"Token": make_session_token(session)}), refresh_token)
    except ldap.INVALID_CREDENTIALS:
        logger.info("Invalid credentials for %s", username)
        return invalid_login_token(username, "Login Failed")
    except ldap.LDAPError:
        logger.exception("LDAP login failed for %s", username)
        return invalid_login_token(username, "LDAP unavailable"), 503
    finally:
        try:
            connection.unbind_s()
        except Exception:
            pass


@app.route("/token/refresh", methods=["POST"])
def refresh_login_token():
    """New access token for the session of the refresh cookie.

    Body (JSON): active : bool — the user did something since the last call.
    Only then does the idle time start again; otherwise the new token just
    covers what is left of the session (it may have been used in another app).
    """
    origin = request.headers.get("Origin")
    if origin and origin.lower() not in _app_origins():
        return json_error("Not allowed from this site", 403)
    body = request.get_json(silent=True) or {}
    session, new_token = session_store.refresh(request.cookies.get(_REFRESH_COOKIE, ""),
                                               body.get("active") is True)
    if not session:
        if new_token == "reused":
            logger.warning("A used refresh token was sent again from %s: session ended", request.remote_addr)
        return _clear_refresh_cookie(json_error("Session expired", 401))

    # A session can now last all day, so ask AD again whether it still may
    if time.time() - session["checked"] >= _ACCOUNT_CHECK_SECONDS:
        try:
            claims = _current_account_claims(session["username"], session["created"])
        except ldap.LDAPError as exc:
            logger.warning("Could not re-check account %s: %s", session["username"], exc)
        else:
            if not claims:
                session_store.end(session["sid"])
                logger.info("Session of %s ended: account disabled, expired or password changed",
                            session["username"])
                return _clear_refresh_cookie(json_error("Session expired", 401))
            session = session_store.update_claims(session["sid"], claims) or session
    return _set_refresh_cookie(jsonify({"Token": make_session_token(session)}), new_token)


@app.route("/verify", methods=["GET", "POST"])
def verify():
    token_value = request.headers.get("Token")
    if not token_value:
        return jsonify("Bad Token"), 401

    try:
        decoded_jwt = decode_login_token(token_value, active=True)
    except jwt.ExpiredSignatureError:
        final_token = encode_token(
            {"Login": False, "Reason": "Session Expired"},
            settings.final_token_secret,
        )
        return jsonify({"Final_Token": final_token}), 401
    except SessionEnded:
        return jsonify("User has logout"), 401
    except jwt.InvalidTokenError:
        return jsonify("Bad Token"), 401

    user = decoded_jwt.get("User")

    if decoded_jwt.get("Login"):
        final_payload = {
            "Login": True,
            "User": user,
            "Department": decoded_jwt.get("Department", ""),
            "Person_Name": decoded_jwt.get("Person_Name", ""),
            "Email": decoded_jwt.get("Email", ""),
            "iat": int(time.time()),
            "jti": uuid.uuid4().hex,
        }
    else:
        final_payload = {"Login": False, "Reason": "Login Failed"}

    final_token = encode_token(final_payload, settings.final_token_secret)
    return jsonify({"Final_Token": final_token})


@app.route("/logout", methods=["POST"])
def logout():
    logout_token = get_nested_token()
    if not logout_token:
        return json_error("Missing token", 400)

    try:
        logout_data = jwt.decode(
            logout_token,
            settings.login_token_secret,
            algorithms=["HS256"],
            options={"verify_exp": False},
        )
    except jwt.InvalidTokenError:
        return json_error("Bad token", 401)

    session = session_store.get(str(logout_data.get("sid") or ""))
    if session:
        session_store.end_user(session["username"])
        logger.info("Logged out %s", session["username"])
    return _clear_refresh_cookie(jsonify({"status": "logged_out"}))


@app.route("/me", methods=["GET"])
@require_login_token
def me():
    user = request.sso_user
    return jsonify(
        {
            "User": user.get("User"),
            "Department": user.get("Department", ""),
            "Person_Name": user.get("Person_Name", ""),
            "Email": user.get("Email", ""),
            "Token_Time": user.get("Token_Time"),
        }
    )


def get_active_users():
    return list(session_store.active_users())


@app.route("/active-users", methods=["GET"])
@require_login_token
def active_users():
    current_user = request.sso_user.get("User")
    if current_user != "00162":
        return json_error("Unauthorized", 403)
    return jsonify(get_active_users())


def _validate_password_strength(password):
    """Return an error message if the password is too weak, else None."""
    if len(password) < 8:
        return "Password must be at least 8 characters long"
    has_upper = any(c.isupper() for c in password)
    has_lower = any(c.islower() for c in password)
    has_digit = any(c.isdigit() for c in password)
    has_special = any(c in '!@#$%^&*()-_=+[]{}|;:,.<>?/' for c in password)
    categories = sum([has_upper, has_lower, has_digit, has_special])
    if categories < 3:
        return "Password must contain at least 3 of: uppercase, lowercase, digit, special character"
    return None


def _reset_password_adsi(user_dn, new_password):
    """Use ADSI to reset a user's password.
    
    This uses native Windows COM objects which handle the secure channel
    (LDAP Sign and Seal or RPC encryption) automatically, bypassing the
    need for the Domain Controller to have an SSL/TLS certificate installed.
    """
    import win32com.client
    import pywintypes
    import pythoncom

    dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
    
    # Initialize COM for the current Flask thread
    pythoncom.CoInitialize()
    try:
        dso = win32com.client.GetObject("LDAP:")
        # 1 = ADS_SECURE_AUTHENTICATION
        obj = dso.OpenDSObject(
            f"LDAP://{dc}/{user_dn}",
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )
        obj.SetPassword(new_password)
        return None  # Success
    except pywintypes.com_error as e:
        inner_hresult = None
        if e.excepinfo and len(e.excepinfo) > 5:
            inner_hresult = e.excepinfo[5]

        if inner_hresult == -2147023570 or e.hresult == -2147023570:  # ERROR_PASSWORD_RESTRICTION
            return "Password does not meet AD policy requirements (e.g. history, length, complexity)."
        if inner_hresult == -2147024891 or e.hresult == -2147024891:  # ERROR_ACCESS_DENIED
            return "Admin account lacks permission to reset passwords."
            
        error_msg = e.excepinfo[2] if e.excepinfo and len(e.excepinfo) > 2 else str(e)
        return f"ADSI Error resetting password: {error_msg}"
    except Exception as e:
        return f"Unexpected Error: {str(e)}"
    finally:
        # Uninitialize COM for the thread
        pythoncom.CoUninitialize()


def admin_ldap_connection():
    """Create a standard LDAP connection bound with admin credentials.

    We use plain ldap:// (port 389) for queries. Password resets are handled
    securely via ADSI (which encrypts automatically via RPC/Sign-and-Seal),
    bypassing the need for LDAPS or StartTLS on the Domain Controller.
    """
    uri = settings.ldap_uri

    # Disable TLS cert verification globally before initializing
    ldap.set_option(ldap.OPT_X_TLS_REQUIRE_CERT, ldap.OPT_X_TLS_NEVER)

    conn = ldap.initialize(uri)
    conn.protocol_version = ldap.VERSION3
    conn.set_option(ldap.OPT_REFERRALS, 0)
    conn.set_option(ldap.OPT_NETWORK_TIMEOUT, settings.ldap_timeout_seconds)
    conn.set_option(ldap.OPT_TIMEOUT, settings.ldap_timeout_seconds)
    conn.set_option(ldap.OPT_X_TLS_REQUIRE_CERT, ldap.OPT_X_TLS_NEVER)
    conn.set_option(ldap.OPT_X_TLS_NEWCTX, 0)

    conn.simple_bind_s(settings.ldap_admin_user, settings.ldap_admin_password)
    return conn


@app.route("/reset-password", methods=["POST"])
def reset_password():
    """Allow a user to reset their own password.

    Expects a JSON body (or a frontend-signed JWT in 'token') containing:
        - username        : sAMAccountName (e.g. "12345")
        - old_password    : current password for identity verification
        - new_password    : desired new password

    Flow:
        1. Verify identity by binding with the user's old credentials.
        2. Validate new-password strength.
        3. Bind as domain admin and modify the unicodePwd attribute.
    """
    body = request.get_json(silent=True) or {}

    # --- Support both raw JSON and frontend-JWT wrapped payloads -----------
    if "token" in body:
        try:
            body = jwt.decode(body["token"], settings.frontend_secret, algorithms=["HS256"])
        except jwt.InvalidTokenError:
            return json_error("Bad frontend token", 400)

    username = str(body.get("username", "")).strip()
    old_password = str(body.get("old_password", ""))
    new_password = str(body.get("new_password", ""))

    if not username or not old_password or not new_password:
        return json_error("username, old_password, and new_password are required", 400)

    if old_password == new_password:
        return json_error("New password must be different from the old password", 400)

    # --- Validate password complexity --------------------------------------
    strength_error = _validate_password_strength(new_password)
    if strength_error:
        return json_error(strength_error, 400)

    # --- Step 1: Verify identity with old credentials ----------------------
    user_conn = None
    try:
        user_conn = bind_as_user(username, old_password)
    except ldap.INVALID_CREDENTIALS:
        logger.info("Password-reset identity check failed for %s", username)
        return json_error("Current password is incorrect", 401)
    except ldap.LDAPError as exc:
        logger.exception("LDAP error during identity verification for %s", username)
        return json_error(f"LDAP error: {exc}", 503)
    finally:
        if user_conn:
            try:
                user_conn.unbind_s()
            except Exception:
                pass

    # --- Step 2: Lookup user DN using admin connection ----------------------
    admin_conn = None
    try:
        admin_conn = admin_ldap_connection()
        user_record = search_user(admin_conn, username)
        if not user_record:
            return json_error("User not found in directory", 404)

        user_dn = user_record[0]

        # --- Step 3: Reset the password using ADSI --------------------------
        error_msg = _reset_password_adsi(user_dn, new_password)
        if error_msg:
            return json_error(error_msg, 400)

        logger.info("Password successfully reset for %s", username)
        return jsonify({"status": "success", "message": "Password has been reset successfully"})

    except ldap.LDAPError as exc:
        logger.exception("LDAP error during password reset for %s", username)
        return json_error(f"LDAP error: {exc}", 503)
    finally:
        if admin_conn:
            try:
                admin_conn.unbind_s()
            except Exception:
                pass


# ---------------------------------------------------------------------------
#  Forgot-password OTP flow
# ---------------------------------------------------------------------------


def _mask_email(email):
    """Mask an email address for display, e.g. s***a@grid-india.in."""
    if not email or "@" not in email:
        return "***@***"
    local, domain = email.rsplit("@", 1)
    if len(local) <= 2:
        masked_local = local[0] + "***"
    else:
        masked_local = local[0] + "***" + local[-1]
    return f"{masked_local}@{domain}"


def _generate_otp():
    """Generate a 6-digit numeric OTP."""
    return str(random.randint(100000, 999999))


def _cleanup_expired_otps():
    """Remove expired entries from the OTP store."""
    now = time.time()
    expired = [u for u, data in otp_store.items() if data["expires_at"] < now]
    for u in expired:
        del otp_store[u]

# //old code 
# def _send_otp_email(to_email, otp_code, username):
#     """Send the OTP code to the user's email via Exchange (exchangelib)."""
#     html_body = (
#         '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;'
#         'margin:0 auto;padding:32px;background:#f8fafc;border-radius:12px;">'
#         '<div style="text-align:center;margin-bottom:24px;">'
#         '<span style="display:inline-block;background:#0f766e;color:#fff;'
#         'font-size:14px;font-weight:700;padding:6px 16px;border-radius:6px;'
#         'letter-spacing:1px;">ERLDC SSO</span></div>'
#         '<h2 style="color:#172033;font-size:20px;margin:0 0 8px;'
#         'text-align:center;">Password Reset OTP</h2>'
#         f'<p style="color:#667085;font-size:14px;text-align:center;'
#         f'margin:0 0 28px;">Use the code below to reset the password for '
#         f'<strong>{username}</strong></p>'
#         '<div style="text-align:center;margin:0 0 28px;">'
#         f'<span style="display:inline-block;font-size:32px;font-weight:800;'
#         f'letter-spacing:8px;color:#0f766e;background:#e0f2f1;'
#         f'padding:14px 28px;border-radius:10px;border:2px dashed #0f766e;">'
#         f'{otp_code}</span></div>'
#         f'<p style="color:#667085;font-size:13px;text-align:center;'
#         f'margin:0 0 6px;">This code expires in '
#         f'<strong>{settings.otp_expiry_seconds // 60} minutes</strong>.</p>'
#         '<p style="color:#98a2b3;font-size:12px;text-align:center;'
#         'margin:24px 0 0;">If you did not request this reset, '
#         'please ignore this email.</p></div>'
#     )

#     try:
#         credentials = Credentials(settings.mail_user, settings.mail_password)
#         config = Configuration(
#             server=settings.mail_server, credentials=credentials
#         )
#         account = Account(
#             primary_smtp_address=settings.mail_from,
#             config=config,
#             autodiscover=False,
#             access_type=DELEGATE,
#         )
#         m = Message(
#             account=account,
#             subject=f"ERLDC SSO \u2014 Password Reset OTP (User: {username})",
#             body=HTMLBody(html_body),
#             to_recipients=[to_email],
#         )
#         m.send()
#         logger.info("OTP email sent to %s for user %s", _mask_email(to_email), username)
#         return True
#     except Exception as exc:
#         logger.exception("Failed to send OTP email: %s", exc)
#         return False

# new code
def _send_otp_email(to_email, otp_code, username):
    """Send the OTP code to the user's email via Microsoft Graph API."""

    html_body = (
        '<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;'
        'margin:0 auto;padding:32px;background:#f8fafc;border-radius:12px;">'

        '<div style="text-align:center;margin-bottom:24px;">'
        '<span style="display:inline-block;background:#0f766e;color:#fff;'
        'font-size:14px;font-weight:700;padding:6px 16px;border-radius:6px;'
        'letter-spacing:1px;">ERLDC SSO</span>'
        '</div>'

        '<h2 style="color:#172033;font-size:20px;margin:0 0 8px;'
        'text-align:center;">Password Reset OTP</h2>'

        f'<p style="color:#667085;font-size:14px;text-align:center;'
        f'margin:0 0 28px;">Use the code below to reset the password for '
        f'<strong>{username}</strong></p>'

        '<div style="text-align:center;margin:0 0 28px;">'
        f'<span style="display:inline-block;font-size:32px;font-weight:800;'
        f'letter-spacing:8px;color:#0f766e;background:#e0f2f1;'
        f'padding:14px 28px;border-radius:10px;border:2px dashed #0f766e;">'
        f'{otp_code}</span>'
        '</div>'

        f'<p style="color:#667085;font-size:13px;text-align:center;'
        f'margin:0 0 6px;">This code expires in '
        f'<strong>{settings.otp_expiry_seconds // 60} minutes</strong>.</p>'

        '<p style="color:#98a2b3;font-size:12px;text-align:center;'
        'margin:24px 0 0;">If you did not request this reset, '
        'please ignore this email.</p>'

        '</div>'
    )

    try:
        subject = f"ERLDC SSO — Password Reset OTP (User: {username})"

        send_mail(
            to=[to_email],
            subject=subject,
            body=html_body,
            html=True
        )

        logger.info(
            "OTP email sent to %s for user %s",
            _mask_email(to_email),
            username
        )

        return True

    except Exception as exc:
        logger.exception(
            "Failed to send OTP email to %s: %s",
            _mask_email(to_email),
            exc
        )
        return False




def _lookup_user_email(username):
    """Look up the user's email and DN from AD using admin credentials."""
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        safe = escape_filter_chars(username.strip())
        fltr = f"(userPrincipalName={safe}@{settings.ldap_upn_domain})"
        result = conn.search_s(
            settings.ldap_base_dn, ldap.SCOPE_SUBTREE, fltr,
            ["mail", "distinguishedName", "cn"],
        )
        rec = next((item for item in result if item and item[0]), None)
        if not rec:
            return None, None, None
        dn, attrs = rec
        email = first_attr(attrs, "mail")
        name = first_attr(attrs, "cn") or username
        return dn, email, name
    except ldap.LDAPError as exc:
        logger.exception("LDAP lookup failed for %s: %s", username, exc)
        return None, None, None
    finally:
        if conn:
            try:
                conn.unbind_s()
            except Exception:
                pass


@app.route("/forgot-password/send-otp", methods=["POST"])
def forgot_password_send_otp():
    """Look up user email in AD and send a 6-digit OTP."""
    body = request.get_json(silent=True) or {}
    username = str(body.get("username", "")).strip()
    if not username:
        return json_error("Username is required", 400)

    _cleanup_expired_otps()

    existing = otp_store.get(username)
    if existing:
        elapsed = time.time() - existing["created_at"]
        if elapsed < settings.otp_cooldown_seconds:
            remaining = int(settings.otp_cooldown_seconds - elapsed)
            return json_error(
                f"Please wait {remaining}s before requesting another OTP", 429
            )

    dn, email, display_name = _lookup_user_email(username)
    if not dn:
        return json_error("User not found in directory", 404)

    # If no email is registered for the user, fall back to the IT helpdesk address
    FALLBACK_EMAIL = "erldcit@grid-india.in"
    is_fallback = False
    if not email:
        logger.warning(
            "No email found for user %s – OTP will be sent to fallback address %s",
            username, FALLBACK_EMAIL,
        )
        email = FALLBACK_EMAIL
        is_fallback = True

    otp_code = _generate_otp()
    otp_store[username] = {
        "otp": otp_code, "email": email, "dn": dn,
        "display_name": display_name,
        "expires_at": time.time() + settings.otp_expiry_seconds,
        "created_at": time.time(), "attempts": 0,
        "is_fallback": is_fallback,
    }

    if not _send_otp_email(email, otp_code, username):
        del otp_store[username]
        return json_error("Failed to send OTP email. Try again later.", 503)

    logger.info("OTP generated for %s, sent to %s", username, _mask_email(email))
    return jsonify({
        "status": "otp_sent",
        "masked_email": _mask_email(email),
        "expires_in": settings.otp_expiry_seconds,
        **({"note": "No registered email found. OTP sent to IT helpdesk."} if is_fallback else {}),
    })


@app.route("/forgot-password/verify-otp", methods=["POST"])
def forgot_password_verify_otp():
    """Verify the OTP and return a short-lived reset token."""
    body = request.get_json(silent=True) or {}
    username = str(body.get("username", "")).strip()
    otp_input = str(body.get("otp", "")).strip()
    if not username or not otp_input:
        return json_error("Username and OTP are required", 400)

    entry = otp_store.get(username)
    if not entry:
        return json_error("No OTP found. Please request a new one.", 400)
    if time.time() > entry["expires_at"]:
        del otp_store[username]
        return json_error("OTP has expired. Please request a new one.", 400)

    entry["attempts"] += 1
    if entry["attempts"] > 5:
        del otp_store[username]
        return json_error("Too many failed attempts. Request a new OTP.", 429)

    if entry["otp"] != otp_input:
        remaining = 5 - entry["attempts"]
        return json_error(f"Invalid OTP. {remaining} attempt(s) remaining.", 400)

    reset_payload = {
        "username": username, "purpose": "password_reset",
        "iat": int(time.time()),
        "exp": int(time.time()) + 300,
        "jti": uuid.uuid4().hex,
    }
    reset_token = encode_token(reset_payload, settings.login_token_secret)
    del otp_store[username]

    logger.info("OTP verified for %s, reset token issued", username)
    return jsonify({"status": "verified", "reset_token": reset_token})


@app.route("/forgot-password/reset", methods=["POST"])
def forgot_password_reset():
    """Reset the password using the verified reset token."""
    body = request.get_json(silent=True) or {}
    username = str(body.get("username", "")).strip()
    reset_token = str(body.get("reset_token", "")).strip()
    new_password = str(body.get("new_password", ""))

    if not username or not reset_token or not new_password:
        return json_error("username, reset_token, and new_password required", 400)

    try:
        td = jwt.decode(reset_token, settings.login_token_secret, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        return json_error("Reset token expired. Please start over.", 401)
    except jwt.InvalidTokenError:
        return json_error("Invalid reset token", 401)

    if td.get("purpose") != "password_reset" or td.get("username") != username:
        return json_error("Invalid reset token", 401)

    strength_error = _validate_password_strength(new_password)
    if strength_error:
        return json_error(strength_error, 400)

    admin_conn = None
    try:
        admin_conn = admin_ldap_connection()
        user_record = search_user(admin_conn, username)
        if not user_record:
            return json_error("User not found in directory", 404)

        user_dn = user_record[0]
        
        error_msg = _reset_password_adsi(user_dn, new_password)
        if error_msg:
            return json_error(error_msg, 400)

        logger.info("Password reset via OTP for %s", username)
        # Invalidate cached expiry so next login gets fresh LDAP data
        _pwd_expiry_cache.delete(username)
        return jsonify({"status": "success", "message": "Password reset successfully"})

    except ldap.LDAPError as exc:
        logger.exception("LDAP error during password reset for %s", username)
        return json_error(f"LDAP error: {exc}", 503)
    finally:
        if admin_conn:
            try:
                admin_conn.unbind_s()
            except Exception:
                pass


def get_password_expiry_days(username):
    """Return the number of days until the user's AD password expires.

    Active Directory stores timestamps as 100-nanosecond intervals since
    1601-01-01 (Windows FILETIME).  The domain ``maxPwdAge`` policy is stored
    as a *negative* 100-ns interval.

    Returns:
        (days_remaining, error_message)
        - days_remaining : int or None  (None when the password never expires)
        - error_message  : str or None  (set on failure)
    """
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)

        # 1. Fetch the user's pwdLastSet and userAccountControl
        safe = escape_filter_chars(username.strip())
        fltr = f"(userPrincipalName={safe}@{settings.ldap_upn_domain})"
        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            fltr,
            ["pwdLastSet", "userAccountControl", "msDS-UserPasswordExpiryTimeComputed"],
        )
        rec = next((item for item in result if item and item[0]), None)
        if not rec:
            return None, "User not found"

        _, attrs = rec

        # Check if the password never expires (flag bit 65536)
        uac_raw = first_attr(attrs, "userAccountControl", "512")
        try:
            uac = int(uac_raw)
        except ValueError:
            uac = 512
        if uac & 0x10000:  # DONT_EXPIRE_PASSWORD
            return None, None  # password never expires

        # Prefer the computed attribute if available (works even with Fine-Grained PSO)
        computed_raw = first_attr(attrs, "msDS-UserPasswordExpiryTimeComputed", "")
        if computed_raw and computed_raw not in ("0", "9223372036854775807"):
            try:
                expiry_filetime = int(computed_raw)
                if expiry_filetime == 9223372036854775807:
                    return None, None  # never expires
                # Convert FILETIME -> UTC datetime
                EPOCH_DIFF = 116444736000000000  # 100-ns ticks between 1601 and 1970
                expiry_ts = (expiry_filetime - EPOCH_DIFF) / 10_000_000
                expiry_dt = dt.datetime.fromtimestamp(expiry_ts, tz=dt.timezone.utc)
                delta = expiry_dt - now_utc()
                return max(int(delta.total_seconds() // 86400), 0), None
            except (ValueError, OverflowError, OSError):
                pass  # fall through to manual calculation

        # Manual fallback: pwdLastSet + domain maxPwdAge
        pwd_last_set_raw = first_attr(attrs, "pwdLastSet", "0")
        try:
            pwd_last_set = int(pwd_last_set_raw)
        except ValueError:
            pwd_last_set = 0

        if pwd_last_set == 0:
            return 0, None  # password must be changed at next logon

        # 2. Fetch domain maxPwdAge
        domain_result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_BASE,
            "(objectClass=*)",
            ["maxPwdAge"],
        )
        domain_rec = next((item for item in domain_result if item and item[0]), None)
        if not domain_rec:
            return None, "Could not read domain policy"

        max_pwd_age_raw = first_attr(domain_rec[1], "maxPwdAge", "0")
        try:
            max_pwd_age = int(max_pwd_age_raw)
        except ValueError:
            max_pwd_age = 0

        if max_pwd_age == 0:
            return None, None  # passwords never expire in this domain

        # maxPwdAge is a negative value in 100-ns ticks
        max_pwd_age_seconds = abs(max_pwd_age) / 10_000_000

        EPOCH_DIFF = 116444736000000000
        last_set_ts = (pwd_last_set - EPOCH_DIFF) / 10_000_000
        expiry_ts = last_set_ts + max_pwd_age_seconds
        expiry_dt = dt.datetime.fromtimestamp(expiry_ts, tz=dt.timezone.utc)
        delta = expiry_dt - now_utc()
        return max(int(delta.total_seconds() // 86400), 0), None

    except ldap.LDAPError as exc:
        logger.exception("LDAP error in get_password_expiry_days for %s", username)
        return None, f"LDAP error: {exc}"
    finally:
        if conn:
            try:
                conn.unbind_s()
            except Exception:
                pass


@app.route("/password-expiry", methods=["POST"])
@require_login_token
def password_expiry():
    """Return how many days remain before the logged-in user's password expires.

    Result is cached per-user for 24 hours and invalidated whenever the user
    (or an admin) resets their password.

    Frontend sends the standard Bearer token in the ``Token`` header.
    Response JSON:
        { "days_remaining": <int|null>, "never_expires": <bool> }
    ``days_remaining`` is null when the password never expires or on error.
    """
    username = request.sso_user.get("User", "")
    if not username:
        return json_error("Could not determine user from token", 400)

    # --- Cache read ---
    cached = _pwd_expiry_cache.get(username)
    if cached is not None:
        age_s = int(_pwd_expiry_cache.age(username))
        logger.debug("password_expiry: cache hit for %s (age %ds)", username, age_s)
        resp = jsonify(cached)
        resp.headers["X-Cache"] = f"HIT age={age_s}s"
        return resp

    # --- Cache miss: query LDAP ---
    days, err = get_password_expiry_days(username)
    if err:
        logger.warning("password_expiry check failed for %s: %s", username, err)
        # Do NOT cache errors — let the next request retry LDAP
        return jsonify({"days_remaining": None, "never_expires": False, "error": err})

    never_expires = days is None
    payload = {"days_remaining": days, "never_expires": never_expires}

    # Cache only clean results
    _pwd_expiry_cache.set(username, payload)
    logger.debug("password_expiry: cached result for %s (days=%s)", username, days)

    resp = jsonify(payload)
    resp.headers["X-Cache"] = "MISS"
    return resp



@app.route("/visit", methods=["GET", "POST"])
def visit():
    return Response(headers={"Authorization": "whatever"})


# ---------------------------------------------------------------------------
#  Admin Console API
# ---------------------------------------------------------------------------

def require_it_admin(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        token = request.headers.get("Token") or get_nested_token()
        if not token:
            return json_error("Missing token", 401)
        try:
            decoded = decode_login_token(token)
        except jwt.ExpiredSignatureError:
            return json_error("Session expired", 401)
        except jwt.InvalidTokenError:
            return json_error("Bad token", 401)
        if not decoded.get("Login"):
            return json_error(decoded.get("Reason", "Login failed"), 401)
        if decoded.get("Department") != "Information Technology (IT)":
            return json_error("Forbidden: IT Admin access required", 403)
        request.sso_user = decoded
        return view(*args, **kwargs)
    return wrapper

def _get_adsi_container(container_dn):
    import win32com.client
    dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
    dso = win32com.client.GetObject("LDAP:")
    return dso.OpenDSObject(
        f"LDAP://{dc}/{container_dn}",
        settings.ldap_admin_user,
        settings.ldap_admin_password,
        1,
    )

def _create_user_adsi(username, password, name, department, email, phone):
    import pywintypes
    import pythoncom
    pythoncom.CoInitialize()
    try:
        # Create in CN=Users by default
        container_dn = f"CN=Users,{settings.ldap_base_dn}"
        container = _get_adsi_container(container_dn)
        
        user = container.Create("user", f"CN={name}")
        user.Put("sAMAccountName", username)
        user.Put("userPrincipalName", f"{username}@{settings.ldap_upn_domain}")
        if email:
            user.Put("mail", email)
        if phone:
            user.Put("telephoneNumber", phone)
        user.SetInfo()
        
        user.SetPassword(password)
        user.Put("userAccountControl", 512)
        user.SetInfo()
        
        return None
    except Exception as e:
        return f"Failed to create user: {str(e)}"
    finally:
        pythoncom.CoUninitialize()

def _delete_user_adsi(user_dn):
    import pythoncom
    pythoncom.CoInitialize()
    try:
        parent_dn = user_dn.split(",", 1)[1]
        cn = user_dn.split(",", 1)[0].split("=")[1]
        container = _get_adsi_container(parent_dn)
        container.Delete("user", f"CN={cn}")
        return None
    except Exception as e:
        return f"Failed to delete user: {str(e)}"
    finally:
        pythoncom.CoUninitialize()

def _modify_user_adsi(user_dn, updates):
    """Modify non-RDN attributes on a user object via ADSI.
    Note: 'cn' is the RDN attribute and must NOT be in updates - use _rename_user_adsi instead.
    """
    import pythoncom
    pythoncom.CoInitialize()
    try:
        obj = _get_adsi_container(user_dn)
        for key, value in updates.items():
            if key == "cn":
                continue  # Cannot set RDN via Put — use _rename_user_adsi
            if value:
                obj.Put(key, value)
            else:
                obj.PutEx(1, key, 0)  # 1 = ADS_PROPERTY_CLEAR
        obj.SetInfo()
        return None
    except Exception as e:
        return f"Failed to modify user: {str(e)}"
    finally:
        pythoncom.CoUninitialize()

def _rename_user_adsi(user_dn, new_name):
    """Rename a user object in AD by moving it to a new CN.
    This uses ADSI MoveHere which is the correct way to change the RDN (cn) of an object.
    Also updates the displayName and givenName attributes to match.
    """
    import pythoncom
    pythoncom.CoInitialize()
    try:
        dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
        parent_dn = user_dn.split(",", 1)[1]
        parent_url = f"LDAP://{dc}/{parent_dn}"

        import win32com.client
        dso = win32com.client.GetObject("LDAP:")
        parent_obj = dso.OpenDSObject(
            parent_url,
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )
        # MoveHere renames within the same container
        parent_obj.MoveHere(f"LDAP://{dc}/{user_dn}", f"CN={new_name}")

        # Now update displayName and givenName on the renamed object
        new_dn = f"CN={new_name},{parent_dn}"
        renamed_obj = dso.OpenDSObject(
            f"LDAP://{dc}/{new_dn}",
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )
        renamed_obj.Put("displayName", new_name)
        renamed_obj.SetInfo()

        return None, new_dn  # Return success and the updated DN
    except Exception as e:
        return f"Failed to rename user: {str(e)}", None
    finally:
        pythoncom.CoUninitialize()


def _move_user_to_dept_adsi(user_dn, dept_ou_code):
    """Move a user to a different OU (department) in AD using ADSI MoveHere.
    dept_ou_code should be the OU name, e.g. 'IT', 'HR', 'MO'.
    Returns (error_string_or_None, new_dn_or_None).
    """
    import pythoncom
    import win32com.client
    pythoncom.CoInitialize()
    try:
        dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
        # Build target OU DN: OU=<code>,DC=erldc,DC=net
        target_ou_dn = f"OU={dept_ou_code},{settings.ldap_base_dn}"
        target_ou_url = f"LDAP://{dc}/{target_ou_dn}"

        # Get the CN portion of the current user DN
        cn_part = user_dn.split(",", 1)[0]  # e.g. 'CN=John Doe'

        dso = win32com.client.GetObject("LDAP:")
        target_container = dso.OpenDSObject(
            target_ou_url,
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )
        target_container.MoveHere(f"LDAP://{dc}/{user_dn}", cn_part)

        new_dn = f"{cn_part},{target_ou_dn}"
        return None, new_dn
    except Exception as e:
        return f"Failed to move user to department: {str(e)}", None
    finally:
        pythoncom.CoUninitialize()


def _toggle_user_status_adsi(user_dn, enable):
    import pythoncom
    pythoncom.CoInitialize()
    try:
        obj = _get_adsi_container(user_dn)
        uac = obj.Get("userAccountControl")
        if enable:
            uac = uac & ~2 # remove disabled bit
        else:
            uac = uac | 2 # set disabled bit
        obj.Put("userAccountControl", uac)
        obj.SetInfo()
        return None
    except Exception as e:
        return f"Failed to toggle status: {str(e)}"
    finally:
        pythoncom.CoUninitialize()

def _unlock_user_adsi(user_dn):
    """Unlock an AD account that has been locked out due to repeated failed logins.
    Sets lockoutTime to 0, which clears the lockout immediately.
    """
    import pythoncom
    pythoncom.CoInitialize()
    try:
        obj = _get_adsi_container(user_dn)
        obj.Put("lockoutTime", 0)
        obj.SetInfo()
        return None
    except Exception as e:
        return f"Failed to unlock account: {str(e)}"
    finally:
        pythoncom.CoUninitialize()


# ---------------------------------------------------------------------------
#  Admin Console Audit Email
# ---------------------------------------------------------------------------

AUDIT_EMAIL = "erldcit@grid-india.in"


def _fetch_target_info(username):
    """Return (display_name, emp_id, department) for an AD sAMAccountName.
    Falls back to the raw username if the lookup fails.
    """
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        result = conn.search_s(
            settings.ldap_base_dn, ldap.SCOPE_SUBTREE,
            f"(sAMAccountName={escape_filter_chars(username)})",
            ["cn", "distinguishedName"],
        )
        conn.unbind_s()
        rec = next((r for r in result if r and r[0]), None)
        if rec:
            dn, attrs = rec
            return (
                first_attr(attrs, "cn") or username,
                username,
                department_name_from_dn(dn),
            )
    except Exception:
        pass
    return username, username, "Unknown"


def _send_audit_email(action_label, performer, target_name, target_id,
                      target_dept, details_rows):
    """Build a rich HTML audit email and send it in a background thread.

    Args:
        action_label  : str  — e.g. "Create User", "Reset Password"
        performer     : dict — keys: name, id, dept, timestamp
        target_name   : str  — CN of the affected AD account
        target_id     : str  — sAMAccountName of the affected account
        target_dept   : str  — OU/department of the affected account
        details_rows  : list[tuple(field, old_val, new_val)] | list[tuple(field, value)]
                        If each tuple has 3 elements it is rendered as a before/after diff;
                        if 2 elements it is rendered as a simple field → value row.
    """

    # ── Build details table ─────────────────────────────────────────────
    is_diff = details_rows and len(details_rows[0]) == 3

    if is_diff:
        detail_header = (
            '<tr>'
            '<th style="background:#f1f5f9;padding:8px 14px;text-align:left;'
            'font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Field</th>'
            '<th style="background:#fef2f2;padding:8px 14px;text-align:left;'
            'font-size:12px;color:#991b1b;border-bottom:1px solid #e2e8f0;">Previous Value</th>'
            '<th style="background:#f0fdf4;padding:8px 14px;text-align:left;'
            'font-size:12px;color:#166534;border-bottom:1px solid #e2e8f0;">New Value</th>'
            '</tr>'
        )
        detail_body = "".join(
            f'<tr>'
            f'<td style="padding:7px 14px;font-size:13px;color:#334155;border-bottom:1px solid #f1f5f9;"><strong>{f}</strong></td>'
            f'<td style="padding:7px 14px;font-size:13px;color:#dc2626;border-bottom:1px solid #f1f5f9;">{o or "<em style=color:#94a3b8>—</em>"}</td>'
            f'<td style="padding:7px 14px;font-size:13px;color:#16a34a;border-bottom:1px solid #f1f5f9;">{n or "<em style=color:#94a3b8>—</em>"}</td>'
            f'</tr>'
            for f, o, n in details_rows
        )
    else:
        detail_header = (
            '<tr>'
            '<th style="background:#f1f5f9;padding:8px 14px;text-align:left;'
            'font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Detail</th>'
            '<th style="background:#f1f5f9;padding:8px 14px;text-align:left;'
            'font-size:12px;color:#475569;border-bottom:1px solid #e2e8f0;">Value</th>'
            '</tr>'
        )
        detail_body = "".join(
            f'<tr>'
            f'<td style="padding:7px 14px;font-size:13px;color:#334155;border-bottom:1px solid #f1f5f9;"><strong>{f}</strong></td>'
            f'<td style="padding:7px 14px;font-size:13px;color:#334155;border-bottom:1px solid #f1f5f9;">{v}</td>'
            f'</tr>'
            for f, v in details_rows
        )

    # ── Action badge colour ─────────────────────────────────────────────
    badge_colours = {
        "Create User":     ("#166534", "#dcfce7"),
        "Edit User":       ("#1e40af", "#dbeafe"),
        "Delete User":     ("#991b1b", "#fee2e2"),
        "Reset Password":  ("#92400e", "#fef3c7"),
        "Enable Account":  ("#166534", "#dcfce7"),
        "Disable Account": ("#7c2d12", "#ffedd5"),
        "Unlock Account":  ("#1e40af", "#dbeafe"),
    }
    fg, bg = badge_colours.get(action_label, ("#334155", "#f1f5f9"))

    html_body = f"""
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:640px;
                margin:0 auto;padding:0;background:#ffffff;border-radius:12px;
                border:1px solid #e2e8f0;overflow:hidden;">

      <!-- Header -->
      <div style="background:linear-gradient(135deg,#1e1b4b,#312e81);
                  padding:24px 28px;">
        <span style="display:inline-block;background:#dc2626;color:#fff;
                     font-size:11px;font-weight:800;padding:3px 10px;
                     border-radius:4px;letter-spacing:1px;margin-bottom:12px;">ERLDC SSO</span>
        <h1 style="margin:0;color:#ffffff;font-size:20px;font-weight:800;">
          Admin Activity Audit Log
        </h1>
        <p style="margin:4px 0 0;color:rgba(255,255,255,0.65);font-size:13px;">
          Active Directory Console — Automated Notification
        </p>
      </div>

      <!-- Action badge -->
      <div style="padding:20px 28px 0;">
        <span style="display:inline-block;background:{bg};color:{fg};
                     font-size:13px;font-weight:800;padding:5px 14px;
                     border-radius:6px;border:1px solid {fg}22;">
          &#9654;&nbsp; {action_label}
        </span>
        <p style="margin:6px 0 0;color:#64748b;font-size:12px;">
          Performed at &nbsp;<strong>{performer["timestamp"]}</strong>
        </p>
      </div>

      <!-- Two-column identity cards -->
      <div style="display:flex;gap:16px;padding:16px 28px;">

        <div style="flex:1;background:#f8fafc;border:1px solid #e2e8f0;
                    border-radius:8px;padding:14px 16px;">
          <p style="margin:0 0 8px;font-size:11px;font-weight:800;color:#64748b;
                    text-transform:uppercase;letter-spacing:.06em;">Performed By</p>
          <p style="margin:0;font-size:15px;font-weight:800;color:#0f172a;">{performer["name"]}</p>
          <p style="margin:2px 0 0;font-size:12px;color:#475569;">
            ID:&nbsp;<code style="background:#e2e8f0;padding:1px 5px;
            border-radius:4px;font-size:11px;">{performer["id"]}</code>
          </p>
          <p style="margin:4px 0 0;font-size:12px;color:#475569;">{performer["dept"]}</p>
        </div>

        <div style="flex:1;background:#f8fafc;border:1px solid #e2e8f0;
                    border-radius:8px;padding:14px 16px;">
          <p style="margin:0 0 8px;font-size:11px;font-weight:800;color:#64748b;
                    text-transform:uppercase;letter-spacing:.06em;">Target Account</p>
          <p style="margin:0;font-size:15px;font-weight:800;color:#0f172a;">{target_name}</p>
          <p style="margin:2px 0 0;font-size:12px;color:#475569;">
            ID:&nbsp;<code style="background:#e2e8f0;padding:1px 5px;
            border-radius:4px;font-size:11px;">{target_id}</code>
          </p>
          <p style="margin:4px 0 0;font-size:12px;color:#475569;">{target_dept}</p>
        </div>
      </div>

      <!-- Details table -->
      <div style="padding:0 28px 24px;">
        <p style="margin:0 0 8px;font-size:11px;font-weight:800;color:#64748b;
                  text-transform:uppercase;letter-spacing:.06em;">Action Details</p>
        <table style="width:100%;border-collapse:collapse;border-radius:8px;
                      overflow:hidden;border:1px solid #e2e8f0;">
          <thead>{detail_header}</thead>
          <tbody>{detail_body}</tbody>
        </table>
      </div>

      <!-- Footer -->
      <div style="background:#f8fafc;border-top:1px solid #e2e8f0;
                  padding:12px 28px;text-align:center;">
        <p style="margin:0;font-size:11px;color:#94a3b8;">
          This is an automated audit notification from the ERLDC SSO Admin Console.
          Do not reply to this email.
        </p>
      </div>
    </div>
    """

    subject = f"[AD Audit] {action_label} — {target_name} ({target_id}) by {performer['id']}"

    def _send():
        try:
            # credentials = Credentials(settings.mail_user, settings.mail_password)
            # config = Configuration(server=settings.mail_server, credentials=credentials)
            # account = Account(
            #     primary_smtp_address=settings.mail_from,
            #     config=config,
            #     autodiscover=False,
            #     access_type=DELEGATE,
            # )
            # m = Message(
            #     account=account,
            #     subject=subject,
            #     body=HTMLBody(html_body),
            #     to_recipients=[AUDIT_EMAIL],
            # )
            # m.send()
            send_mail(
                to=[AUDIT_EMAIL],
                subject=subject,
                body=HTMLBody(html_body),
                html=True
            )
            logger.info("Audit email sent: %s on %s by %s", action_label, target_id, performer["id"])
        except Exception as exc:
            logger.exception("Failed to send audit email: %s", exc)

    t = threading.Thread(target=_send, daemon=True)
    t.start()


def _performer_from_request():
    """Extract performer info dict from the current request's SSO token."""
    sso = getattr(request, "sso_user", {})
    return {
        "name":      sso.get("Person_Name", sso.get("User", "Unknown")),
        "id":        sso.get("User", "Unknown"),
        "dept":      sso.get("Department", "Unknown"),
        "timestamp": dt.datetime.now(dt.timezone.utc)
                         .astimezone(dt.timezone(dt.timedelta(hours=5, minutes=30)))
                         .strftime("%d %b %Y, %I:%M:%S %p IST"),
    }


@app.route("/admin/users", methods=["GET"])
@require_it_admin
def admin_get_users():
    # --- Cache read (5-min TTL) ---
    cached = _admin_users_cache.get("all")
    if cached is not None:
        age_s = int(_admin_users_cache.age("all"))
        logger.debug("admin_get_users: cache hit (age %ds)", age_s)
        resp = jsonify(cached)
        resp.headers["X-Cache"] = f"HIT age={age_s}s"
        return resp

    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)

        # Fetch domain maxPwdAge once (negative 100-ns interval; 0 = never expire)
        domain_result = conn.search_s(
            settings.ldap_base_dn, ldap.SCOPE_BASE, "(objectClass=*)", ["maxPwdAge"]
        )
        max_pwd_age_seconds = None  # None => domain never expires
        if domain_result and domain_result[0][0]:
            raw = first_attr(domain_result[0][1], "maxPwdAge", "0")
            try:
                val = int(raw)
                if val != 0:
                    max_pwd_age_seconds = abs(val) / 10_000_000
            except (ValueError, TypeError):
                pass

        _EPOCH_DIFF = 116444736000000000  # 100-ns ticks between 1601-01-01 and 1970-01-01
        now_ts = now_utc().timestamp()

        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            "(objectClass=user)",
            ["cn", "distinguishedName", "mail", "sAMAccountName", "telephoneNumber",
             "userAccountControl", "lockoutTime",
             "pwdLastSet", "msDS-UserPasswordExpiryTimeComputed",
             "dNSHostName", "operatingSystem", "operatingSystemVersion",
             "description", "location"],
        )
        users = []
        for dn, attrs in result:
            if not dn:
                continue

            uac_raw = first_attr(attrs, "userAccountControl", "512")
            uac = 512
            try:
                uac = int(uac_raw)
            except (ValueError, TypeError):
                pass
            disabled = bool(uac & 2)

            # Detect computer/workstation trust accounts (bit 0x1000) and DCs (0x2000)
            is_computer = bool(uac & 0x1000) or bool(uac & 0x2000)

            # lockoutTime > 0 means locked
            lockout_raw = first_attr(attrs, "lockoutTime", "0")
            locked = False
            try:
                locked = int(lockout_raw) > 0
            except (ValueError, TypeError):
                pass


            # ── Password expiry (users only — skip for computer accounts) ────────
            pwd_expiry_days = None  # default: unknown / never expires

            if not is_computer:
                never_expires_flag = bool(uac & 0x10000)  # DONT_EXPIRE_PASSWORD

                if not never_expires_flag:
                    # 1. Try the pre-computed attribute first (handles Fine-Grained PSO)
                    computed_raw = first_attr(attrs, "msDS-UserPasswordExpiryTimeComputed", "")
                    computed_ok = False
                    if computed_raw and computed_raw not in ("0", "9223372036854775807"):
                        try:
                            expiry_ft = int(computed_raw)
                            if expiry_ft != 9223372036854775807:
                                expiry_ts = (expiry_ft - _EPOCH_DIFF) / 10_000_000
                                delta_days = int((expiry_ts - now_ts) // 86400)
                                pwd_expiry_days = max(delta_days, 0)
                                computed_ok = True
                        except (ValueError, OverflowError, OSError):
                            pass

                    # 2. Manual fallback: pwdLastSet + domain maxPwdAge
                    if not computed_ok and max_pwd_age_seconds is not None:
                        pwd_last_raw = first_attr(attrs, "pwdLastSet", "0")
                        try:
                            pwd_last = int(pwd_last_raw)
                            if pwd_last == 0:
                                pwd_expiry_days = 0  # must change at next logon
                            else:
                                last_ts = (pwd_last - _EPOCH_DIFF) / 10_000_000
                                expiry_ts = last_ts + max_pwd_age_seconds
                                delta_days = int((expiry_ts - now_ts) // 86400)
                                pwd_expiry_days = max(delta_days, 0)
                        except (ValueError, OverflowError, OSError):
                            pass
                    # If computed_ok is False and max_pwd_age_seconds is None,
                    # pwd_expiry_days stays None (domain never expires).

            users.append({
                "Name":       first_attr(attrs, "cn"),
                "Emp_id":     first_attr(attrs, "sAMAccountName"),
                "Mail":       first_attr(attrs, "mail"),
                "Mobile":     first_attr(attrs, "telephoneNumber"),
                "Department": department_name_from_dn(dn),
                "DN":         dn,
                "Status":     "Disabled" if disabled else "Active",
                "Locked":     locked,
                "PwdExpiry":  pwd_expiry_days,  # int (days left) | null
                "ObjectType": "computer" if is_computer else "user",
                # Computer-specific fields (empty string for user accounts)
                "DNSHostName": first_attr(attrs, "dNSHostName"),
                "OS":          first_attr(attrs, "operatingSystem"),
                "OSVersion":   first_attr(attrs, "operatingSystemVersion"),
                "Description": first_attr(attrs, "description"),
                "Location":    first_attr(attrs, "location"),
            })


        # --- Cache write ---
        _admin_users_cache.set("all", users)
        logger.debug("admin_get_users: cached %d users", len(users))

        resp = jsonify(users)
        resp.headers["X-Cache"] = "MISS"
        return resp
    except Exception as exc:
        return json_error(f"Failed to fetch users: {exc}", 500)
    finally:
        if conn:
            try:
                conn.unbind_s()
            except Exception:
                pass

@app.route("/admin/users", methods=["POST"])
@require_it_admin
def admin_create_user():
    body = request.get_json(silent=True) or {}
    username = str(body.get("username", "")).strip()
    password = str(body.get("password", ""))
    name = str(body.get("name", "")).strip()
    department = str(body.get("department", "")).strip()
    email = str(body.get("email", "")).strip()
    phone = str(body.get("phone", "")).strip()
    
    if not username or not password or not name:
        return json_error("username, password, and name are required", 400)
        
    strength_error = _validate_password_strength(password)
    if strength_error:
        return json_error(strength_error, 400)
        
    error_msg = _create_user_adsi(username, password, name, department, email, phone)
    if error_msg:
        return json_error(error_msg, 500)

    _send_audit_email(
        "Create User",
        _performer_from_request(),
        name, username,
        department or "Not specified",
        [
            ("Full Name",   name),
            ("Employee ID", username),
            ("Department",  department or "Not specified"),
            ("Email",       email or "Not provided"),
            ("Phone",       phone or "Not provided"),
        ],
    )
    # Invalidate admin caches so list refreshes
    _invalidate_admin_caches()
    return jsonify({"status": "success", "message": "User created successfully"})

@app.route("/admin/users/<username>", methods=["PUT"])
@require_it_admin
def admin_modify_user(username):
    body = request.get_json(silent=True) or {}
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]

        # Snapshot old values for the audit diff BEFORE making any changes
        old_attrs = conn.search_s(
            dn, ldap.SCOPE_BASE, "(objectClass=*)",
            ["cn", "mail", "telephoneNumber", "distinguishedName"]
        )
        old = {}
        if old_attrs and old_attrs[0][1]:
            a = old_attrs[0][1]
            old["name"]   = first_attr(a, "cn") or ""
            old["email"]  = first_attr(a, "mail") or ""
            old["phone"]  = first_attr(a, "telephoneNumber") or ""
            old["dept"]   = department_name_from_dn(dn)
        old_target_name = old.get("name", username)

        # Step 1: Rename (change CN/displayName) if name was provided
        new_name = str(body.get("name", "")).strip()
        if new_name:
            rename_error, new_dn = _rename_user_adsi(dn, new_name)
            if rename_error:
                return json_error(rename_error, 500)
            dn = new_dn

        # Step 2: Move to a different department (OU) if requested
        new_dept = str(body.get("department", "")).strip()
        if new_dept:
            ou_code = DEPT_TO_OU.get(new_dept, new_dept)
            move_error, new_dn = _move_user_to_dept_adsi(dn, ou_code)
            if move_error:
                return json_error(move_error, 500)
            dn = new_dn

        # Step 3: Update non-RDN attributes (email, phone, title, description)
        attr_updates = {}
        if "email" in body:
            attr_updates["mail"] = body["email"]
        if "phone" in body:
            attr_updates["telephoneNumber"] = body["phone"]
        if "title" in body:
            attr_updates["title"] = body["title"]
        if "description" in body:
            attr_updates["description"] = body["description"]
        if attr_updates:
            error_msg = _modify_user_adsi(dn, attr_updates)
            if error_msg:
                return json_error(error_msg, 500)

        # Build before/after diff — only include fields that actually changed
        diff_rows = []
        new_name_val  = new_name  or old.get("name", "")
        new_dept_val  = new_dept  or old.get("dept", "")
        new_email_val = body.get("email", old.get("email", ""))
        new_phone_val = body.get("phone", old.get("phone", ""))
        new_title_val = body.get("title", old.get("title", ""))
        new_desc_val  = body.get("description", old.get("description", ""))
        for field, old_v, new_v in [
            ("Full Name",   old.get("name", ""),        new_name_val),
            ("Department",  old.get("dept", ""),        new_dept_val),
            ("Email",       old.get("email", ""),       new_email_val),
            ("Phone",       old.get("phone", ""),       new_phone_val),
            ("Job Title",   old.get("title", ""),       new_title_val),
            ("Description", old.get("description", ""), new_desc_val),
        ]:
            if old_v != new_v:
                diff_rows.append((field, old_v, new_v))

        if not diff_rows:
            diff_rows = [("Note", "No fields changed", "")]

        _send_audit_email(
            "Edit User",
            _performer_from_request(),
            old_target_name, username,
            old.get("dept", "Unknown"),
            diff_rows,
        )
        # Invalidate admin caches
        _invalidate_admin_caches(username)
        return jsonify({"status": "success", "message": "User modified successfully"})
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass

@app.route("/admin/users/<username>", methods=["DELETE"])
@require_it_admin
def admin_delete_user(username):
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]
        
        error_msg = _delete_user_adsi(dn)
        if error_msg: return json_error(error_msg, 500)

        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            "Delete User",
            _performer_from_request(),
            target_name, username, target_dept,
            [("Action", "Permanently deleted from Active Directory")],
        )
        # Invalidate admin caches
        _invalidate_admin_caches(username)
        return jsonify({"status": "success", "message": "User deleted successfully"})
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass

@app.route("/admin/users/<username>/reset-password", methods=["POST"])
@require_it_admin
def admin_reset_password(username):
    body = request.get_json(silent=True) or {}
    new_password = str(body.get("password", ""))
    if not new_password:
        return json_error("password is required", 400)
        
    strength_error = _validate_password_strength(new_password)
    if strength_error:
        return json_error(strength_error, 400)
        
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]
        
        error_msg = _reset_password_adsi(dn, new_password)
        if error_msg: return json_error(error_msg, 500)

        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            "Reset Password",
            _performer_from_request(),
            target_name, username, target_dept,
            [
                ("Action",   "Active Directory password reset by IT Admin"),
                ("Note",     "New password was set — value not logged for security"),
            ],
        )
        # Invalidate caches for this user
        _invalidate_admin_caches(username)
        return jsonify({"status": "success", "message": "Password reset successfully"})
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass

@app.route("/admin/users/<username>/toggle-status", methods=["POST"])
@require_it_admin
def admin_toggle_status(username):
    body = request.get_json(silent=True) or {}
    enable = body.get("enable", True)
    
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]
        
        error_msg = _toggle_user_status_adsi(dn, enable)
        if error_msg: return json_error(error_msg, 500)

        action_label = "Enable Account" if enable else "Disable Account"
        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            action_label,
            _performer_from_request(),
            target_name, username, target_dept,
            [("Account Status", "Disabled" if not enable else "Active",
                                "Active"   if enable      else "Disabled")],
        )
        status_msg = "enabled" if enable else "disabled"
        # Invalidate admin caches (status changed)
        _invalidate_admin_caches(username)
        return jsonify({"status": "success", "message": f"User {status_msg} successfully"})
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


@app.route("/admin/users/<username>/unlock", methods=["POST"])
@require_it_admin
def admin_unlock_user(username):
    """Unlock an AD account locked out after repeated wrong-password attempts."""
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]

        error_msg = _unlock_user_adsi(dn)
        if error_msg:
            return json_error(error_msg, 500)

        target_name, _, target_dept = _fetch_target_info(username)
        logger.info("Account unlocked for %s by admin", username)
        _send_audit_email(
            "Unlock Account",
            _performer_from_request(),
            target_name, username, target_dept,
            [
                ("Lockout Status", "Locked (repeated failed login attempts)", "Unlocked"),
            ],
        )
        # Invalidate admin caches (locked status changed)
        _invalidate_admin_caches(username)
        return jsonify({"status": "success", "message": "Account unlocked successfully"})
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


# ---------------------------------------------------------------------------
#  Admin — Force Password Change at Next Login
# ---------------------------------------------------------------------------

@app.route("/admin/users/<username>/force-password-change", methods=["POST"])
@require_it_admin
def admin_force_password_change(username):
    """Set pwdLastSet=0 so the user must change their password at next logon."""
    import pythoncom
    pythoncom.CoInitialize()
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        conn.unbind_s()
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]

        dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
        import win32com.client
        dso = win32com.client.GetObject("LDAP:")
        obj = dso.OpenDSObject(
            f"LDAP://{dc}/{dn}",
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )
        obj.Put("pwdLastSet", 0)
        obj.SetInfo()

        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            "Reset Password",
            _performer_from_request(),
            target_name, username, target_dept,
            [("Action", "Force password change flagged — user must change at next login", "")],
        )
        logger.info("Force-password-change set for %s by admin", username)
        # Invalidate admin caches
        _invalidate_admin_caches(username)
        return jsonify({"status": "success", "message": "User will be required to change password at next login."})
    except Exception as exc:
        logger.exception("force-password-change failed for %s", username)
        return json_error(f"Error: {exc}", 500)
    finally:
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


# ---------------------------------------------------------------------------
#  Admin — Send Password Reset OTP to User
# ---------------------------------------------------------------------------

@app.route("/admin/users/<username>/send-reset-otp", methods=["POST"])
@require_it_admin
def admin_send_reset_otp(username):
    """Admin-triggered: look up user's email and send a password reset OTP on their behalf."""
    _cleanup_expired_otps()

    dn, email, display_name = _lookup_user_email(username)
    if not dn:
        return json_error("User not found in directory", 404)

    FALLBACK_EMAIL = "erldcit@grid-india.in"
    is_fallback = False
    if not email:
        email = FALLBACK_EMAIL
        is_fallback = True

    otp_code = _generate_otp()
    otp_store[username] = {
        "otp": otp_code, "email": email, "dn": dn,
        "display_name": display_name,
        "expires_at": time.time() + settings.otp_expiry_seconds,
        "created_at": time.time(), "attempts": 0,
        "is_fallback": is_fallback,
    }

    if not _send_otp_email(email, otp_code, username):
        del otp_store[username]
        return json_error("Failed to send OTP email. Try again later.", 503)

    target_name, _, target_dept = _fetch_target_info(username)
    _send_audit_email(
        "Reset Password",
        _performer_from_request(),
        target_name, username, target_dept,
        [
            ("Action",    "Admin-initiated OTP password reset email sent"),
            ("Sent To",   _mask_email(email)),
            ("Expires In", f"{settings.otp_expiry_seconds // 60} minutes"),
        ],
    )
    logger.info("Admin sent reset OTP for %s to %s", username, _mask_email(email))
    return jsonify({
        "status": "otp_sent",
        "masked_email": _mask_email(email),
        "is_fallback": is_fallback,
        "expires_in": settings.otp_expiry_seconds,
    })


# ---------------------------------------------------------------------------
#  Admin — Extended User Detail
# ---------------------------------------------------------------------------

def _filetime_to_iso(raw):
    """Convert a Windows FILETIME string to an ISO-8601 datetime string (IST), or ''."""
    if not raw or raw in ("0", "9223372036854775807"):
        return ""
    try:
        ft = int(raw)
        if ft <= 0:
            return ""
        EPOCH_DIFF = 116444736000000000
        ts = (ft - EPOCH_DIFF) / 10_000_000
        utc_dt = dt.datetime.fromtimestamp(ts, tz=dt.timezone.utc)
        ist_dt = utc_dt.astimezone(dt.timezone(dt.timedelta(hours=5, minutes=30)))
        return ist_dt.strftime("%d %b %Y, %I:%M %p IST")
    except (ValueError, OverflowError, OSError):
        return ""


def _ad_datetime_to_iso(raw):
    """Convert an AD generalizedTime string (YYYYMMDDHHmmss.0Z) to human-readable IST."""
    if not raw:
        return ""
    try:
        # strip trailing .0Z / Z
        clean = raw.rstrip("Z").split(".")[0]
        utc_dt = dt.datetime.strptime(clean, "%Y%m%d%H%M%S").replace(tzinfo=dt.timezone.utc)
        ist_dt = utc_dt.astimezone(dt.timezone(dt.timedelta(hours=5, minutes=30)))
        return ist_dt.strftime("%d %b %Y, %I:%M %p IST")
    except ValueError:
        return raw


@app.route("/admin/users/<username>/detail", methods=["GET"])
@require_it_admin
def admin_user_detail(username):
    """Return extended AD attributes for a single user."""
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        safe = escape_filter_chars(username.strip())
        fltr = f"(userPrincipalName={safe}@{settings.ldap_upn_domain})"
        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            fltr,
            [
                "cn", "sAMAccountName", "mail", "telephoneNumber",
                "distinguishedName", "userAccountControl",
                "lockoutTime", "pwdLastSet",
                "msDS-UserPasswordExpiryTimeComputed",
                "lastLogonTimestamp", "whenCreated", "memberOf",
                "description", "title", "department",
                "badPwdCount", "badPasswordTime",
            ],
        )
        rec = next((item for item in result if item and item[0]), None)
        if not rec:
            return json_error("User not found", 404)

        dn, attrs = rec

        # Groups (memberOf) — show only CN part
        raw_groups = attrs.get("memberOf") or []
        groups = []
        for g in raw_groups:
            gdn = decode_bytes(g) if isinstance(g, bytes) else str(g)
            cn_part = gdn.split(",")[0]
            groups.append(cn_part[3:] if cn_part.upper().startswith("CN=") else gdn)

        uac = 512
        try:
            uac = int(first_attr(attrs, "userAccountControl", "512"))
        except ValueError:
            pass

        detail = {
            "Name":          first_attr(attrs, "cn"),
            "Emp_id":        first_attr(attrs, "sAMAccountName"),
            "Mail":          first_attr(attrs, "mail"),
            "Mobile":        first_attr(attrs, "telephoneNumber"),
            "Department":    department_name_from_dn(dn),
            "DN":            dn,
            "Title":         first_attr(attrs, "title"),
            "Description":   first_attr(attrs, "description"),
            "Status":        "Disabled" if (uac & 2) else "Active",
            "Locked":        bool(int(first_attr(attrs, "lockoutTime", "0") or "0") > 0),
            "NeverExpires":  bool(uac & 0x10000),
            "MustChangePwd": first_attr(attrs, "pwdLastSet", "1") == "0",
            "BadPwdCount":   first_attr(attrs, "badPwdCount", "0"),
            "LastLogon":     _filetime_to_iso(first_attr(attrs, "lastLogonTimestamp")),
            "WhenCreated":   _ad_datetime_to_iso(first_attr(attrs, "whenCreated")),
            "PwdLastSet":    _filetime_to_iso(first_attr(attrs, "pwdLastSet")),
            "BadPwdTime":    _filetime_to_iso(first_attr(attrs, "badPasswordTime")),
            "Groups":        groups,
        }

        # Compute expiry days using existing helper (reuse get_password_expiry_days)
        days, _ = get_password_expiry_days(username)
        detail["PwdExpiry"] = days

        return jsonify(detail)
    except Exception as exc:
        logger.exception("admin_user_detail failed for %s", username)
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


# ---------------------------------------------------------------------------
#  Admin — Dashboard Statistics
# ---------------------------------------------------------------------------

@app.route("/admin/stats", methods=["GET"])
@require_it_admin
def admin_stats():
    """Return aggregate statistics for the Admin Console dashboard."""
    # --- Cache read (15-min TTL) ---
    cached = _admin_stats_cache.get("stats")
    if cached is not None:
        age_s = int(_admin_stats_cache.age("stats"))
        logger.debug("admin_stats: cache hit (age %ds)", age_s)
        resp = jsonify(cached)
        resp.headers["X-Cache"] = f"HIT age={age_s}s"
        return resp

    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)

        # Domain maxPwdAge (for expiry calculations)
        domain_result = conn.search_s(
            settings.ldap_base_dn, ldap.SCOPE_BASE, "(objectClass=*)", ["maxPwdAge"]
        )
        max_pwd_age_seconds = None
        if domain_result and domain_result[0][0]:
            raw = first_attr(domain_result[0][1], "maxPwdAge", "0")
            try:
                val = int(raw)
                if val != 0:
                    max_pwd_age_seconds = abs(val) / 10_000_000
            except (ValueError, TypeError):
                pass

        _EPOCH_DIFF = 116444736000000000
        now_ts = now_utc().timestamp()

        result = conn.search_s(
            settings.ldap_base_dn, ldap.SCOPE_SUBTREE, "(objectClass=user)",
            ["sAMAccountName", "distinguishedName", "userAccountControl",
             "lockoutTime", "pwdLastSet", "msDS-UserPasswordExpiryTimeComputed"],
        )

        total = active = disabled = locked = 0
        expired = expiring_7 = expiring_30 = never_expires = 0
        dept_counts = {}

        for dn, attrs in result:
            if not dn:
                continue
            total += 1
            uac = 512
            try:
                uac = int(first_attr(attrs, "userAccountControl", "512"))
            except (ValueError, TypeError):
                pass

            is_disabled = bool(uac & 2)
            is_locked = False
            try:
                is_locked = int(first_attr(attrs, "lockoutTime", "0")) > 0
            except (ValueError, TypeError):
                pass

            if is_disabled:
                disabled += 1
            else:
                active += 1
            if is_locked:
                locked += 1

            # Department tally
            dept = department_name_from_dn(dn)
            dept_counts[dept] = dept_counts.get(dept, 0) + 1

            # Password expiry
            never_flag = bool(uac & 0x10000)
            if never_flag:
                never_expires += 1
                continue

            pwd_days = None
            computed_raw = first_attr(attrs, "msDS-UserPasswordExpiryTimeComputed", "")
            if computed_raw and computed_raw not in ("0", "9223372036854775807"):
                try:
                    ft = int(computed_raw)
                    if ft != 9223372036854775807:
                        expiry_ts = (ft - _EPOCH_DIFF) / 10_000_000
                        pwd_days = max(int((expiry_ts - now_ts) // 86400), 0)
                except (ValueError, OverflowError, OSError):
                    pass

            if pwd_days is None and max_pwd_age_seconds:
                pwd_last_raw = first_attr(attrs, "pwdLastSet", "0")
                try:
                    pwd_last = int(pwd_last_raw)
                    if pwd_last == 0:
                        pwd_days = 0
                    else:
                        last_ts = (pwd_last - _EPOCH_DIFF) / 10_000_000
                        expiry_ts = last_ts + max_pwd_age_seconds
                        pwd_days = max(int((expiry_ts - now_ts) // 86400), 0)
                except (ValueError, OverflowError, OSError):
                    pass

            if pwd_days is not None:
                if pwd_days == 0:
                    expired += 1
                elif pwd_days <= 7:
                    expiring_7 += 1
                elif pwd_days <= 30:
                    expiring_30 += 1

        payload = {
            "total":        total,
            "active":       active,
            "disabled":     disabled,
            "locked":       locked,
            "expired":      expired,
            "expiring_7":   expiring_7,
            "expiring_30":  expiring_30,
            "never_expires": never_expires,
            "by_department": sorted(
                [{"dept": k, "count": v} for k, v in dept_counts.items()],
                key=lambda x: -x["count"],
            ),
        }
        # --- Cache write ---
        _admin_stats_cache.set("stats", payload)
        logger.debug("admin_stats: cached fresh stats")

        resp = jsonify(payload)
        resp.headers["X-Cache"] = "MISS"
        return resp
    except Exception as exc:
        logger.exception("admin_stats failed")
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


# ---------------------------------------------------------------------------
#  Admin — CSV Export
# ---------------------------------------------------------------------------

@app.route("/admin/export", methods=["GET"])
@require_it_admin
def admin_export_csv():
    """Stream all users as a UTF-8 CSV file for download."""
    import csv, io

    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)

        # Domain maxPwdAge
        domain_result = conn.search_s(
            settings.ldap_base_dn, ldap.SCOPE_BASE, "(objectClass=*)", ["maxPwdAge"]
        )
        max_pwd_age_seconds = None
        if domain_result and domain_result[0][0]:
            raw = first_attr(domain_result[0][1], "maxPwdAge", "0")
            try:
                val = int(raw)
                if val != 0:
                    max_pwd_age_seconds = abs(val) / 10_000_000
            except (ValueError, TypeError):
                pass

        _EPOCH_DIFF = 116444736000000000
        now_ts = now_utc().timestamp()

        result = conn.search_s(
            settings.ldap_base_dn, ldap.SCOPE_SUBTREE, "(objectClass=user)",
            ["cn", "sAMAccountName", "mail", "telephoneNumber",
             "distinguishedName", "userAccountControl",
             "lockoutTime", "pwdLastSet", "msDS-UserPasswordExpiryTimeComputed",
             "lastLogonTimestamp", "whenCreated"],
        )

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([
            "Employee Name", "Employee ID", "Department", "Email",
            "Phone", "Status", "Locked", "Pwd Expiry (Days)",
            "Last Logon", "Account Created",
        ])

        for dn, attrs in result:
            if not dn:
                continue
            uac = 512
            try:
                uac = int(first_attr(attrs, "userAccountControl", "512"))
            except (ValueError, TypeError):
                pass
            disabled = bool(uac & 2)
            locked = False
            try:
                locked = int(first_attr(attrs, "lockoutTime", "0")) > 0
            except (ValueError, TypeError):
                pass

            # Expiry
            never_flag = bool(uac & 0x10000)
            pwd_days = "Never Expires" if never_flag else ""
            if not never_flag:
                computed_raw = first_attr(attrs, "msDS-UserPasswordExpiryTimeComputed", "")
                computed_ok = False
                if computed_raw and computed_raw not in ("0", "9223372036854775807"):
                    try:
                        ft = int(computed_raw)
                        if ft != 9223372036854775807:
                            expiry_ts = (ft - _EPOCH_DIFF) / 10_000_000
                            pwd_days = str(max(int((expiry_ts - now_ts) // 86400), 0))
                            computed_ok = True
                    except (ValueError, OverflowError, OSError):
                        pass
                if not computed_ok and max_pwd_age_seconds:
                    pwd_last_raw = first_attr(attrs, "pwdLastSet", "0")
                    try:
                        pwd_last = int(pwd_last_raw)
                        if pwd_last == 0:
                            pwd_days = "Expired"
                        else:
                            last_ts = (pwd_last - _EPOCH_DIFF) / 10_000_000
                            expiry_ts = last_ts + max_pwd_age_seconds
                            pwd_days = str(max(int((expiry_ts - now_ts) // 86400), 0))
                    except (ValueError, OverflowError, OSError):
                        pass

            # Last logon
            last_logon = _filetime_to_iso(first_attr(attrs, "lastLogonTimestamp"))
            # whenCreated
            created = _ad_datetime_to_iso(first_attr(attrs, "whenCreated"))

            writer.writerow([
                first_attr(attrs, "cn"),
                first_attr(attrs, "sAMAccountName"),
                department_name_from_dn(dn),
                first_attr(attrs, "mail"),
                first_attr(attrs, "telephoneNumber"),
                "Disabled" if disabled else "Active",
                "Yes" if locked else "No",
                pwd_days,
                last_logon,
                created,
            ])

        ist_now = now_utc().astimezone(dt.timezone(dt.timedelta(hours=5, minutes=30)))
        filename = f"ERLDC_AD_Users_{ist_now.strftime('%Y%m%d_%H%M')}.csv"
        csv_bytes = output.getvalue().encode("utf-8-sig")  # utf-8-sig for Excel compatibility

        return Response(
            csv_bytes,
            mimetype="text/csv",
            headers={
                "Content-Disposition": f'attachment; filename="{filename}"',
                "Content-Length": str(len(csv_bytes)),
            },
        )
    except Exception as exc:
        logger.exception("admin_export_csv failed")
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


def _read_json_file(filename):
    import json
    filepath = os.path.join(DATA_DIR, filename)
    if not os.path.exists(filepath):
        return []
    try:
        with open(filepath, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        logger.error("Error reading %s: %s", filename, e)
        return []


def _write_json_file(filename, data):
    import json
    filepath = os.path.join(DATA_DIR, filename)
    try:
        with open(filepath, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception as e:
        logger.error("Error writing %s: %s", filename, e)


@app.route("/workspace-data", methods=["GET"])
@require_login_token
def get_workspace_data():
    return jsonify({
        "custom_apps": _read_json_file("sso_custom_apps.json"),
        "deleted_static_apps": _read_json_file("sso_deleted_static_apps.json"),
        "modified_static_apps": _read_json_file("sso_modified_static_apps.json"),
        "custom_quick_links": _read_json_file("sso_custom_quick_links.json"),
        "deleted_static_quick_links": _read_json_file("sso_deleted_static_quick_links.json"),
        "modified_static_quick_links": _read_json_file("sso_modified_static_quick_links.json")
    })


@app.route("/workspace-data", methods=["POST"])
@require_login_token
def update_workspace_data():
    user_id = request.sso_user.get("User")
    user_dept = request.sso_user.get("Department")

    if user_dept != "Information Technology (IT)" and user_id != "00162":
        return json_error("Unauthorized", 403)

    data = request.get_json()
    if not data:
        return json_error("Invalid request body")

    if "custom_apps" in data:
        _write_json_file("sso_custom_apps.json", data["custom_apps"])
    if "custom_quick_links" in data:
        _write_json_file("sso_custom_quick_links.json", data["custom_quick_links"])
    if "deleted_static_quick_links" in data:
        _write_json_file("sso_deleted_static_quick_links.json", data["deleted_static_quick_links"])
    if "modified_static_quick_links" in data:
        _write_json_file("sso_modified_static_quick_links.json", data["modified_static_quick_links"])

    if user_id == "00162":
        if "deleted_static_apps" in data:
            _write_json_file("sso_deleted_static_apps.json", data["deleted_static_apps"])
        if "modified_static_apps" in data:
            _write_json_file("sso_modified_static_apps.json", data["modified_static_apps"])

    return jsonify({"status": "success"})


# ─────────────────────────────────────────────────────────────────
#  Site Visit Counter  (no auth required – public)
# ─────────────────────────────────────────────────────────────────
VISIT_COUNT_FILE = os.path.join(DATA_DIR, "site_visit_count.json")
VISIT_COUNT_SEED  = 4892   # assumed visits before this counter went live
_visit_lock = __import__("threading").Lock()


def _get_visit_count():
    """Read current visit count from disk, seeding if file absent."""
    import json
    if not os.path.exists(VISIT_COUNT_FILE):
        return VISIT_COUNT_SEED
    try:
        with open(VISIT_COUNT_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            return int(data.get("count", VISIT_COUNT_SEED))
    except Exception:
        return VISIT_COUNT_SEED


def _save_visit_count(count):
    import json
    try:
        with open(VISIT_COUNT_FILE, "w", encoding="utf-8") as f:
            json.dump({"count": count}, f)
    except Exception as e:
        logger.error("Failed to save visit count: %s", e)


@app.route("/site-visits", methods=["GET"])
def site_visits():
    """Return the total site visit count (read-only, does not increment)."""
    return jsonify({"count": _get_visit_count()})


@app.route("/site-visits/increment", methods=["POST"])
def site_visits_increment():
    """Increment and return the total site visit count. Call exactly once per successful login."""
    with _visit_lock:
        count = _get_visit_count() + 1
        _save_visit_count(count)
    return jsonify({"count": count})


# ─────────────────────────────────────────────────────────────────
#  Attendance Punch-In Time  (user 00162 only)
# ─────────────────────────────────────────────────────────────────
_AMS_URL = (
    "https://ams.posoco.in/ams/emptype.ashx"
    "?EN=icnzlQz0esVTB97tFfbyhSPJMNaUwGgIS69ss3aQAT3LqixsF%2B5xLioJNYfPhCrQ"
    "O4eg6SSCOCsg3qmDzseo%2F6uEtE1HNHLFvG1sdhaOy0BF71fzSoGCBd7QpHyOIPoFNaOV"
    "ryF0lxHQPnvSu5funlVq1z9C7j7QNbh%2FH%2BW6Dlk%3D"
)
_PUNCH_CACHE_FILE = os.path.join(DATA_DIR, "attendance_punch_cache.json")


def _parse_first_punch(html, target_day):
    """
    Scan <td> cells in the AMS calendar HTML.
    Return the first HH:MM:SS AM/PM time found in the cell whose
    first text token equals target_day (e.g. 16).
    """
    import re as _re
    # Normalise whitespace so regexes work across line breaks
    flat = _re.sub(r"\s+", " ", html)
    time_re = _re.compile(r"\d{1,2}:\d{2}:\d{2}\s*(?:AM|PM)", _re.IGNORECASE)
    day_str = str(target_day)

    for td in _re.finditer(r"<td\b[^>]*>(.*?)</td>", flat, _re.IGNORECASE | _re.DOTALL):
        # Strip inner HTML tags → plain text
        text = _re.sub(r"<[^>]+>", " ", td.group(1))
        tokens = text.split()
        if tokens and tokens[0] == day_str:
            m = time_re.search(text)
            if m:
                return m.group().strip()
    return None


@app.route("/attendance-punch", methods=["GET"])
@require_login_token
def get_attendance_punch():
    """Return the raw HTML from AMS."""
    import urllib.request as _urlreq
    import ssl as _ssl

    user_id = request.sso_user.get("User")
    if user_id != "00162":
        return json_error("Unauthorized", 403)

    #  1. Fetch AMS HTML server-side using requests to handle HTTP -> HTTPS redirect issues
    try:
        import requests
        session = requests.Session()
        session.verify = False  # bypass ssl check like ctx.verify_mode = CERT_NONE
        
        # Initial request
        ams_url = "https://ams.posoco.in/ams/emptype.ashx?EN=icnzlQz0esVTB97tFfbyhSPJMNaUwGgIS69ss3aQAT3LqixsF+5xLioJNYfPhCrQO4eg6SSCOCsg3qmDzseo/6uEtE1HNHLFvG1sdhaOy0BF71fzSoGCBd7QpHyOIPoFNaOVryF0lxHQPnvSu5funlVq1z9C7j7QNbh/H+W6Dlk="
        resp1 = session.get(ams_url, headers={"User-Agent": "Mozilla/5.0 (SSO/1.0)"}, allow_redirects=False, timeout=15)
        
        if resp1.status_code in (301, 302, 303, 307, 308) and 'Location' in resp1.headers:
            redirect_url = resp1.headers['Location']
            # Force HTTPS on the redirect since port 80 is firewalled
            if redirect_url.startswith("http://"):
                redirect_url = "https://" + redirect_url[7:]
            elif redirect_url.startswith("/"):
                redirect_url = "https://ams.posoco.in" + redirect_url
                
            resp2 = session.get(redirect_url, headers={"User-Agent": "Mozilla/5.0 (SSO/1.0)"}, timeout=15)
            html = resp2.text
        else:
            html = resp1.text
            
        return html, 200, {'Content-Type': 'text/html'}
    except Exception as exc:
        logger.error("AMS proxy fetch failed: %s", exc)
        return json_error("Could not reach attendance system", 503)


# ─────────────────────────────────────────────────────────────────
#  POSOCO / Grid-India Circulars & Provisions Hub API
# ─────────────────────────────────────────────────────────────────
CIRCULARS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sso_fe", "posoco_circulars")

@app.route("/api/circulars", methods=["GET"])
def get_circulars_list():
    """Return all circulars sorted in descending order of date."""
    if not os.path.exists(CIRCULARS_DIR):
        return jsonify([])

    items = []
    import re
    for fname in os.listdir(CIRCULARS_DIR):
        m = re.match(r"^(\d{4}-\d{2}-\d{2})\s*-\s*(.+?)\.(pdf|html)$", fname, re.IGNORECASE)
        if m:
            date_str, title, ext = m.groups()
            fpath = os.path.join(CIRCULARS_DIR, fname)
            size_bytes = os.path.getsize(fpath)

            if size_bytes > 1024 * 1024:
                size_str = f"{size_bytes / (1024 * 1024):.1f} MB"
            else:
                size_str = f"{max(1, int(size_bytes / 1024))} KB"

            title_lower = title.lower()
            if any(k in title_lower for k in ["perk", "allowance", "crockery", "laptop", "mobile", "conveyance", "lease", "hba", "briefcase", "cafeteria", "uniform", "da ", "ida", "pay"]):
                cat = "Perks & Allowances"
            elif any(k in title_lower for k in ["medical", "health", "hospital", "prmb", "cataract", "quarantine", "covid"]):
                cat = "Medical & Health"
            elif any(k in title_lower for k in ["ta ", "travelling", "journey", "air", "accommodation", "hotel"]):
                cat = "Travel & TA"
            elif any(k in title_lower for k in ["leave", "holiday", "ccl", "compensatory", "absence"]):
                cat = "Leave & Holidays"
            elif any(k in title_lower for k in ["promotion", "recruitment", "et ", "cda", "conduct", "career", "designation", "transfer"]):
                cat = "HR & Promotions"
            else:
                cat = "General & Welfare"

            items.append({
                "filename": fname,
                "date": date_str,
                "title": title,
                "ext": ext.lower(),
                "size": size_str,
                "category": cat
            })

    # Sort descending by date (latest first)
    items.sort(key=lambda x: x["date"], reverse=True)
    return jsonify(items)


@app.route("/api/circulars/file/<path:filename>", methods=["GET"])
def view_circular_file(filename):
    """Serve PDF/HTML inline in browser window (no auto download)."""
    from flask import send_from_directory
    safe_name = os.path.basename(filename)
    fpath = os.path.join(CIRCULARS_DIR, safe_name)
    if not os.path.exists(fpath):
        return json_error("File not found", 404)

    mimetype = "application/pdf" if safe_name.lower().endswith(".pdf") else "text/html"
    response = send_from_directory(CIRCULARS_DIR, safe_name, mimetype=mimetype)
    response.headers["Content-Disposition"] = f'inline; filename="{safe_name}"'
    return response


@app.route("/api/circulars/download/<path:filename>", methods=["GET"])
def download_circular_file(filename):
    """Force download of PDF/HTML file."""
    from flask import send_from_directory
    safe_name = os.path.basename(filename)
    fpath = os.path.join(CIRCULARS_DIR, safe_name)
    if not os.path.exists(fpath):
        return json_error("File not found", 404)

    return send_from_directory(CIRCULARS_DIR, safe_name, as_attachment=True)


@app.route("/api/circulars/provisions", methods=["GET"])
def get_circulars_provisions():
    """Return executive level provisions (E1 to E9) and category provisions db."""
    prov_file = os.path.join(DATA_DIR, "executive_level_provisions.json")
    db_file = os.path.join(DATA_DIR, "latest_provisions_db.json")

    provisions = {}
    db = {}
    if os.path.exists(prov_file):
        with open(prov_file, "r", encoding="utf-8") as f:
            provisions = json.load(f)

    if os.path.exists(db_file):
        with open(db_file, "r", encoding="utf-8") as f:
            db = json.load(f)

    return jsonify({
        "executiveLevels": provisions,
        "categoryProvisions": db
    })


# ─────────────────────────────────────────────────────────────────
#  Useful Information & HR Manuals API
# ─────────────────────────────────────────────────────────────────
USEFUL_INFO_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sso_fe", "posoco_useful_info")

@app.route("/api/useful-info", methods=["GET"])
def get_useful_info_list():
    """Return all Useful Information files and manuals."""
    index_file = os.path.join(DATA_DIR, "useful_info_index.json")
    if os.path.exists(index_file):
        with open(index_file, "r", encoding="utf-8") as f:
            return jsonify(json.load(f))

    if not os.path.exists(USEFUL_INFO_DIR):
        return jsonify([])

    items = []
    for fname in os.listdir(USEFUL_INFO_DIR):
        fpath = os.path.join(USEFUL_INFO_DIR, fname)
        if os.path.isdir(fpath):
            continue
        size_bytes = os.path.getsize(fpath)
        if size_bytes > 1024 * 1024:
            size_str = f"{size_bytes / (1024 * 1024):.1f} MB"
        else:
            size_str = f"{max(1, int(size_bytes / 1024))} KB"

        ext = fname.rsplit(".", 1)[-1].lower()
        clean_title = fname.rsplit(".", 1)[0].replace("TO-", "").replace("-", " ").replace("_", " ").title()

        items.append({
            "filename": fname,
            "title": clean_title,
            "category": "HR Policies & Useful Info",
            "ext": ext,
            "size": size_str,
            "sizeBytes": size_bytes
        })

    return jsonify(items)


@app.route("/api/useful-info/file/<path:filename>", methods=["GET"])
def view_useful_info_file(filename):
    """Serve Useful Information document inline in browser window (no auto download)."""
    from flask import send_from_directory
    safe_name = os.path.basename(filename)
    fpath = os.path.join(USEFUL_INFO_DIR, safe_name)
    if not os.path.exists(fpath):
        return json_error("File not found", 404)

    mimetype = "application/pdf" if safe_name.lower().endswith(".pdf") else "text/html"
    response = send_from_directory(USEFUL_INFO_DIR, safe_name, mimetype=mimetype)
    response.headers["Content-Disposition"] = f'inline; filename="{safe_name}"'
    return response


@app.route("/api/useful-info/download/<path:filename>", methods=["GET"])
def download_useful_info_file(filename):
    """Force download of Useful Information document."""
    from flask import send_from_directory
    safe_name = os.path.basename(filename)
    fpath = os.path.join(USEFUL_INFO_DIR, safe_name)
    if not os.path.exists(fpath):
        return json_error("File not found", 404)

    return send_from_directory(USEFUL_INFO_DIR, safe_name, as_attachment=True)


# ---------------------------------------------------------------------------
#  Admin — Toggle Password Never Expires
# ---------------------------------------------------------------------------

@app.route("/admin/users/<username>/toggle-pwd-expiry", methods=["POST"])
@require_it_admin
def admin_toggle_pwd_expiry(username):
    """Toggle the DONT_EXPIRE_PASSWORD flag (UAC bit 0x10000) for a user."""
    body = request.get_json(silent=True) or {}
    never_expires = bool(body.get("never_expires", False))
    import pythoncom
    pythoncom.CoInitialize()
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        conn.unbind_s()
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]

        dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
        import win32com.client
        dso = win32com.client.GetObject("LDAP:")
        obj = dso.OpenDSObject(
            f"LDAP://{dc}/{dn}",
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )
        uac = obj.Get("userAccountControl")
        if never_expires:
            uac = uac | 0x10000   # set flag
        else:
            uac = uac & ~0x10000  # clear flag
        obj.Put("userAccountControl", uac)
        obj.SetInfo()

        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            "Edit User",
            _performer_from_request(),
            target_name, username, target_dept,
            [("Password Expiry Policy",
              "Password Never Expires" if not never_expires else "Normal (Domain Policy)",
              "Password Never Expires" if never_expires else "Normal (Domain Policy)")],
        )
        _invalidate_admin_caches(username)
        logger.info("toggle-pwd-expiry: user=%s never_expires=%s", username, never_expires)
        return jsonify({"status": "success", "never_expires": never_expires})
    except Exception as exc:
        logger.exception("toggle-pwd-expiry failed for %s", username)
        return json_error(f"Error: {exc}", 500)
    finally:
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


# ---------------------------------------------------------------------------
#  Admin — Set Account Expiry Date
# ---------------------------------------------------------------------------

@app.route("/admin/users/<username>/set-expiry", methods=["POST"])
@require_it_admin
def admin_set_account_expiry(username):
    """Set or clear the account expiry date.

    Body: { "expires_on": "YYYY-MM-DD" } to set, or { "expires_on": null } to clear.
    """
    body = request.get_json(silent=True) or {}
    expires_on = body.get("expires_on")  # ISO date string or null

    import pythoncom
    pythoncom.CoInitialize()
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = search_user(conn, username)
        conn.unbind_s()
        if not rec:
            return json_error("User not found", 404)
        dn = rec[0]

        dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
        import win32com.client
        dso = win32com.client.GetObject("LDAP:")
        obj = dso.OpenDSObject(
            f"LDAP://{dc}/{dn}",
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )

        if expires_on:
            # Convert date string to Windows FILETIME (100-ns intervals since 1601-01-01)
            expiry_dt = dt.datetime.strptime(expires_on, "%Y-%m-%d").replace(
                hour=23, minute=59, second=59, tzinfo=dt.timezone.utc
            )
            EPOCH_DIFF = 116444736000000000
            filetime = int(expiry_dt.timestamp() * 10_000_000) + EPOCH_DIFF
            obj.Put("accountExpires", filetime)
            display_val = expires_on
        else:
            # 0 = never expires
            obj.Put("accountExpires", 0)
            display_val = "Never"

        obj.SetInfo()

        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            "Edit User",
            _performer_from_request(),
            target_name, username, target_dept,
            [("Account Expiry", "(previous)", display_val)],
        )
        _invalidate_admin_caches(username)
        logger.info("set-expiry: user=%s expires_on=%s", username, expires_on)
        return jsonify({"status": "success", "expires_on": display_val})
    except Exception as exc:
        logger.exception("set-expiry failed for %s", username)
        return json_error(f"Error: {exc}", 500)
    finally:
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


# ---------------------------------------------------------------------------
#  Admin — AD Group Management
# ---------------------------------------------------------------------------

@app.route("/admin/groups", methods=["GET"])
@require_it_admin
def admin_list_groups():
    """Return all AD groups with CN, description, and member count."""
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            "(objectClass=group)",
            ["cn", "description", "member"],
        )
        groups = []
        for dn, attrs in result:
            if not dn:
                continue
            members = attrs.get("member") or []
            groups.append({
                "CN":          first_attr(attrs, "cn"),
                "DN":          dn,
                "Description": first_attr(attrs, "description"),
                "MemberCount": len(members),
            })
        groups.sort(key=lambda g: g["CN"].lower())
        return jsonify(groups)
    except Exception as exc:
        return json_error(f"Failed to list groups: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


def _find_group_dn(conn, group_cn):
    """Return the DN of a group by its CN, or None."""
    safe = escape_filter_chars(group_cn)
    result = conn.search_s(
        settings.ldap_base_dn,
        ldap.SCOPE_SUBTREE,
        f"(&(objectClass=group)(cn={safe}))",
        ["distinguishedName"],
    )
    rec = next((r for r in result if r and r[0]), None)
    return rec[0] if rec else None


def _search_by_samaccount(conn, samaccount):
    """Return (dn, attrs) for any objectClass=user/computer by sAMAccountName."""
    safe = escape_filter_chars(samaccount.strip())
    result = conn.search_s(
        settings.ldap_base_dn,
        ldap.SCOPE_SUBTREE,
        f"(sAMAccountName={safe})",
        ["distinguishedName", "cn"],
    )
    return next((r for r in result if r and r[0]), None)


@app.route("/admin/users/<username>/groups", methods=["POST"])
@require_it_admin
def admin_add_user_to_group(username):
    """Add a user to an AD group.
    Body: { "group_cn": "GroupName" }
    """
    body = request.get_json(silent=True) or {}
    group_cn = str(body.get("group_cn", "")).strip()
    if not group_cn:
        return json_error("group_cn is required", 400)

    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        user_rec = search_user(conn, username)
        if not user_rec:
            return json_error("User not found", 404)
        user_dn = user_rec[0]

        group_dn = _find_group_dn(conn, group_cn)
        if not group_dn:
            return json_error(f"Group '{group_cn}' not found", 404)

        # Add user DN to group's member attribute
        mod_list = [(ldap.MOD_ADD, "member", [user_dn.encode("utf-8")])]
        try:
            conn.modify_s(group_dn, mod_list)
        except ldap.ALREADY_EXISTS:
            return jsonify({"status": "already_member", "message": f"User already in group '{group_cn}'"})
        except ldap.CONSTRAINT_VIOLATION:
            return json_error(f"Cannot add user to '{group_cn}' — constraint violation", 400)

        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            "Edit User", _performer_from_request(),
            target_name, username, target_dept,
            [("Group Membership", "(not a member)", f"Added to: {group_cn}")],
        )
        _invalidate_admin_caches(username)
        logger.info("Added %s to group %s", username, group_cn)
        return jsonify({"status": "success", "message": f"User added to group '{group_cn}'"})
    except ldap.LDAPError as exc:
        return json_error(f"LDAP error: {exc}", 500)
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


@app.route("/admin/users/<username>/groups/<path:group_cn>", methods=["DELETE"])
@require_it_admin
def admin_remove_user_from_group(username, group_cn):
    """Remove a user from an AD group."""
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        user_rec = search_user(conn, username)
        if not user_rec:
            return json_error("User not found", 404)
        user_dn = user_rec[0]

        group_dn = _find_group_dn(conn, group_cn)
        if not group_dn:
            return json_error(f"Group '{group_cn}' not found", 404)

        mod_list = [(ldap.MOD_DELETE, "member", [user_dn.encode("utf-8")])]
        try:
            conn.modify_s(group_dn, mod_list)
        except ldap.NO_SUCH_ATTRIBUTE:
            return jsonify({"status": "not_member", "message": f"User is not a member of '{group_cn}'"})

        target_name, _, target_dept = _fetch_target_info(username)
        _send_audit_email(
            "Edit User", _performer_from_request(),
            target_name, username, target_dept,
            [("Group Membership", f"Member of: {group_cn}", "(removed)")],
        )
        _invalidate_admin_caches(username)
        logger.info("Removed %s from group %s", username, group_cn)
        return jsonify({"status": "success", "message": f"User removed from group '{group_cn}'"})
    except ldap.LDAPError as exc:
        return json_error(f"LDAP error: {exc}", 500)
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


# ---------------------------------------------------------------------------
#  Admin — Bulk Operations
# ---------------------------------------------------------------------------

@app.route("/admin/bulk", methods=["POST"])
@require_it_admin
def admin_bulk_action():
    """Perform a bulk action on multiple user accounts.

    Body: { "action": "unlock|enable|disable|force_pwd_change", "usernames": ["u1", ...] }
    Returns a summary of successes and failures.
    """
    body = request.get_json(silent=True) or {}
    action    = str(body.get("action", "")).strip()
    usernames = body.get("usernames", [])

    VALID_ACTIONS = {"unlock", "enable", "disable", "force_pwd_change"}
    if action not in VALID_ACTIONS:
        return json_error(f"Invalid action. Must be one of: {', '.join(VALID_ACTIONS)}", 400)
    if not usernames or not isinstance(usernames, list):
        return json_error("usernames must be a non-empty list", 400)
    if len(usernames) > 100:
        return json_error("Maximum 100 users per bulk operation", 400)

    import pythoncom
    pythoncom.CoInitialize()
    conn = None
    results = {"success": [], "failed": []}
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
        import win32com.client

        for username in usernames:
            try:
                rec = search_user(conn, username)
                if not rec:
                    results["failed"].append({"username": username, "error": "Not found"})
                    continue
                dn = rec[0]

                if action == "unlock":
                    err = _unlock_user_adsi(dn)
                elif action in ("enable", "disable"):
                    err = _toggle_user_status_adsi(dn, action == "enable")
                elif action == "force_pwd_change":
                    dso = win32com.client.GetObject("LDAP:")
                    obj = dso.OpenDSObject(
                        f"LDAP://{dc}/{dn}",
                        settings.ldap_admin_user,
                        settings.ldap_admin_password,
                        1,
                    )
                    obj.Put("pwdLastSet", 0)
                    obj.SetInfo()
                    err = None
                else:
                    err = "Unknown action"

                if err:
                    results["failed"].append({"username": username, "error": err})
                else:
                    results["success"].append(username)
                    _invalidate_admin_caches(username)

            except Exception as exc:
                results["failed"].append({"username": username, "error": str(exc)})

        # Send one summary audit email
        performer = _performer_from_request()
        action_label_map = {
            "unlock": "Unlock Account",
            "enable": "Enable Account",
            "disable": "Disable Account",
            "force_pwd_change": "Reset Password",
        }
        _send_audit_email(
            action_label_map.get(action, "Bulk Action"),
            performer,
            f"{len(results['success'])} accounts",
            "(bulk)",
            "Multiple Departments",
            [
                ("Action",    action),
                ("Requested", str(len(usernames))),
                ("Succeeded", str(len(results["success"]))),
                ("Failed",    str(len(results["failed"]))),
                ("Accounts",  ", ".join(results["success"][:20]) + ("…" if len(results["success"]) > 20 else "")),
            ],
        )

        logger.info(
            "Bulk %s: %d/%d succeeded by %s",
            action, len(results["success"]), len(usernames), performer["id"],
        )
        return jsonify(results)

    except Exception as exc:
        logger.exception("admin_bulk_action failed")
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


# ---------------------------------------------------------------------------
#  Admin — Computer Machine Account Reset
# ---------------------------------------------------------------------------

@app.route("/admin/computers/<samaccount>/reset", methods=["POST"])
@require_it_admin
def admin_reset_computer(samaccount):
    """Reset a computer's machine account password in AD.

    This forces the workstation to re-negotiate trust on the next boot.
    Uses ADSI SetPassword with a random strong password.
    """
    import pythoncom, secrets, string
    pythoncom.CoInitialize()
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = _search_by_samaccount(conn, samaccount)
        if not rec:
            return json_error("Computer account not found", 404)
        dn = rec[0]
        conn.unbind_s()
        conn = None

        # Generate a cryptographically random password (AD allows any for machine accounts)
        alphabet = string.ascii_letters + string.digits + "!@#$%&*"
        new_pwd = "".join(secrets.choice(alphabet) for _ in range(32))

        dc = settings.ldap_uri.replace("ldap://", "").replace("ldaps://", "").strip()
        import win32com.client
        dso = win32com.client.GetObject("LDAP:")
        obj = dso.OpenDSObject(
            f"LDAP://{dc}/{dn}",
            settings.ldap_admin_user,
            settings.ldap_admin_password,
            1,
        )
        obj.SetPassword(new_pwd)

        # Also clear lockout if any
        obj.Put("lockoutTime", 0)
        obj.SetInfo()

        _send_audit_email(
            "Edit User",
            _performer_from_request(),
            samaccount.rstrip("$"),
            samaccount,
            "Computer Account",
            [("Action", "Machine account password reset — computer must rejoin domain trust", "")],
        )
        _invalidate_admin_caches()
        logger.info("Computer machine account reset: %s by admin", samaccount)
        return jsonify({"status": "success", "message": "Machine account password reset. The computer will re-authenticate on next boot."})
    except Exception as exc:
        logger.exception("admin_reset_computer failed for %s", samaccount)
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


# ---------------------------------------------------------------------------
#  Admin — Move Computer to Different OU
# ---------------------------------------------------------------------------

@app.route("/admin/computers/<samaccount>/move", methods=["POST"])
@require_it_admin
def admin_move_computer(samaccount):
    """Move a computer account to a different OU.
    Body: { "ou_code": "IT" }  — matches the DEPT_TO_OU keys.
    """
    body = request.get_json(silent=True) or {}
    ou_code = str(body.get("ou_code", "")).strip()
    if not ou_code:
        return json_error("ou_code is required", 400)

    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = _search_by_samaccount(conn, samaccount)
        if not rec:
            return json_error("Computer account not found", 404)
        dn = rec[0]
        conn.unbind_s()
        conn = None

        err, new_dn = _move_user_to_dept_adsi(dn, ou_code)
        if err:
            return json_error(err, 500)

        _send_audit_email(
            "Edit User",
            _performer_from_request(),
            samaccount.rstrip("$"),
            samaccount,
            "Computer Account",
            [("OU Move", department_name_from_dn(dn), ou_code)],
        )
        _invalidate_admin_caches()
        logger.info("Moved computer %s to OU=%s", samaccount, ou_code)
        return jsonify({"status": "success", "new_dn": new_dn})
    except Exception as exc:
        logger.exception("admin_move_computer failed for %s", samaccount)
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


# ---------------------------------------------------------------------------
#  Admin — Edit Computer Account (description / location)
# ---------------------------------------------------------------------------

@app.route("/admin/computers/<samaccount>", methods=["PUT"])
@require_it_admin
def admin_modify_computer(samaccount):
    """Edit a computer account's description / location in AD.

    Body: { "description": "...", "location": "..." } — either field optional.

    Deliberately scoped to these two free-text attributes only. Renaming the
    computer object's CN or moving its OU here (like the generic user-edit
    endpoint does) would risk drifting the AD object out of sync with the
    actual machine name — Reset Machine Account and Move to OU already cover
    those cases safely.
    """
    body = request.get_json(silent=True) or {}
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        rec = _search_by_samaccount(conn, samaccount)
        if not rec:
            return json_error("Computer account not found", 404)
        dn = rec[0]

        old_attrs = conn.search_s(dn, ldap.SCOPE_BASE, "(objectClass=*)", ["description", "location"])
        old_desc = first_attr(old_attrs[0][1], "description", "") if old_attrs and old_attrs[0][1] else ""
        old_loc = first_attr(old_attrs[0][1], "location", "") if old_attrs and old_attrs[0][1] else ""
        conn.unbind_s()
        conn = None

        attr_updates = {}
        if "description" in body:
            attr_updates["description"] = str(body["description"]).strip()
        if "location" in body:
            attr_updates["location"] = str(body["location"]).strip()

        if attr_updates:
            error_msg = _modify_user_adsi(dn, attr_updates)
            if error_msg:
                return json_error(error_msg, 500)

        new_desc = attr_updates.get("description", old_desc)
        new_loc = attr_updates.get("location", old_loc)
        diff_rows = [(f, o, n) for f, o, n in [
            ("Description", old_desc, new_desc),
            ("Location", old_loc, new_loc),
        ] if o != n] or [("Note", "No fields changed", "")]

        _send_audit_email(
            "Edit User",
            _performer_from_request(),
            samaccount.rstrip("$"),
            samaccount,
            "Computer Account",
            diff_rows,
        )
        _invalidate_admin_caches()
        logger.info("Computer account edited: %s", samaccount)
        return jsonify({"status": "success", "message": "Computer account updated successfully"})
    except Exception as exc:
        logger.exception("admin_modify_computer failed for %s", samaccount)
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass


# ---------------------------------------------------------------------------
#  Admin — Active Sessions (open to full IT dept)
# ---------------------------------------------------------------------------

@app.route("/admin/active-sessions", methods=["GET"])
@require_it_admin
def admin_active_sessions():
    """Return all currently active SSO sessions with expiry timestamps."""
    now = time.time()
    sessions = [
        {
            "username": u,
            "expires_at": int(exp),
            "expires_in_minutes": max(int((exp - now) / 60), 0),
        }
        for u, exp in session_store.active_users().items()
    ]
    sessions.sort(key=lambda s: -s["expires_in_minutes"])
    return jsonify({"count": len(sessions), "sessions": sessions})


@app.route("/admin/active-sessions/<username>/kick", methods=["POST"])
@require_it_admin
def admin_kick_session(username):
    """Force-logout a user by invalidating their SSO session."""
    session_store.end_user(username)
    performer = _performer_from_request()
    logger.info("Session kicked for %s by %s", username, performer["id"])
    _send_audit_email(
        "Disable Account",
        performer,
        username, username, "SSO Session",
        [("Action", "Session force-terminated by IT Admin", "")],
    )
    return jsonify({"status": "success", "message": f"{username} has been logged out"})


# ---------------------------------------------------------------------------
#  Admin — Fetch account expiry for a user
# ---------------------------------------------------------------------------

@app.route("/admin/users/<username>/expiry-info", methods=["GET"])
@require_it_admin
def admin_get_expiry_info(username):
    """Return accountExpires value for a user so the UI can pre-fill the date picker."""
    conn = None
    try:
        conn = ldap_connection(settings.ldap_admin_user, settings.ldap_admin_password)
        safe = escape_filter_chars(username.strip())
        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            f"(userPrincipalName={safe}@{settings.ldap_upn_domain})",
            ["accountExpires", "userAccountControl"],
        )
        rec = next((r for r in result if r and r[0]), None)
        if not rec:
            return json_error("User not found", 404)
        _, attrs = rec
        raw = first_attr(attrs, "accountExpires", "0")
        try:
            ae = int(raw)
        except ValueError:
            ae = 0

        if ae == 0 or ae == 9223372036854775807:
            return jsonify({"expires_on": None, "display": "Never"})

        EPOCH_DIFF = 116444736000000000
        ts = (ae - EPOCH_DIFF) / 10_000_000
        expiry_dt = dt.datetime.fromtimestamp(ts, tz=dt.timezone(dt.timedelta(hours=5, minutes=30)))
        return jsonify({
            "expires_on": expiry_dt.strftime("%Y-%m-%d"),
            "display": expiry_dt.strftime("%d %b %Y"),
        })
    except Exception as exc:
        return json_error(f"Error: {exc}", 500)
    finally:
        if conn:
            try: conn.unbind_s()
            except: pass



# ---------------------------------------------------------------------------
#  Remote Shutdown / Restart Endpoints
# ---------------------------------------------------------------------------
import subprocess  # stdlib — already available


def _short_hostname(fqdn: str) -> str:
    """Return just the NetBIOS / short name from a FQDN.

    'ERLDC-HPAIO-26.erldc.net' -> 'ERLDC-HPAIO-26'
    'ERLDC-HPAIO-26'           -> 'ERLDC-HPAIO-26'  (unchanged)
    """
    if not fqdn:
        return fqdn
    return fqdn.split(".")[0]


def _ps_single_quote(value: str) -> str:
    """Escape a string for embedding as a single-quoted PowerShell literal."""
    return (value or "").replace("'", "''")


def _run_remote_shutdown(hostname: str, shutdown_type: str, delay: int, message: str, force: bool):
    """Issue a remote shutdown or restart on `hostname`.

    Returns (success: bool, error_message: str | None).

    Local `shutdown.exe /m \\\\target` depends on the *calling process's own*
    Windows token carrying SeRemoteShutdownPrivilege on the target — but
    this backend runs as a scheduled task under NT AUTHORITY\\SYSTEM, whose
    network identity is the SSO server's own machine account. Target
    workstations have no reason to trust that account, so the call fails
    with "shutdown.exe exited 5: ... Access is denied," even once network
    connectivity (ports 135/445) is open.

    Instead, reuse the WinRM/PSRP channel (`_execute_remote`) already used
    for remote software install and patching, which authenticates with the
    real domain admin service account (`settings.ldap_admin_user`) — an
    account already proven to have admin rights on every workstation via
    that same channel. The shutdown then runs *locally* on the target
    inside that authenticated session (no `/m`), so it only needs ordinary
    local-admin rights, not SeRemoteShutdownPrivilege.
    """
    if not hostname:
        return False, "No hostname / DNS name available for this computer account"

    flag = "/r" if shutdown_type == "restart" else "/s"
    force_flag = " /f" if force else ""
    msg_flag = f" /c '{_ps_single_quote(message[:512])}'" if message else ""  # shutdown /c max = 512 chars
    script = (
        f'& "$env:WINDIR\\System32\\shutdown.exe" /t {int(delay)} {flag}{force_flag}{msg_flag}; '
        f'if ($LASTEXITCODE -ne 0) {{ Write-Error "shutdown.exe exited with code $LASTEXITCODE" }}'
    )

    logger.info("Issuing remote %s via WinRM: target=%s delay=%ds force=%s",
                shutdown_type, hostname, delay, force)

    ok, stdout, stderr = _execute_remote(hostname, script, timeout=30)
    if ok:
        return True, None
    return False, stderr or stdout or "Remote shutdown command failed (see server logs)"



def _require_it_admin(fn):
    """Decorator that checks the caller is an authenticated IT Department admin."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        token_val = request.headers.get("Token")
        if not token_val:
            return json_error("Missing token", 401)
        try:
            decoded = decode_login_token(token_val)
        except jwt.ExpiredSignatureError:
            return json_error("Your session has expired. Please sign in again.", 401)
        except Exception:
            return json_error("Bad token", 401)
        if not decoded.get("Login"):
            return json_error("Not logged in", 401)
        if decoded.get("Department") != "Information Technology (IT)":
            return json_error("IT Department access only", 403)
        request.sso_user = decoded
        return fn(*args, **kwargs)
    return wrapper


# ── Background jobs for long remote operations ────────────────────────────
# Installs and update scans can run far longer than a browser or the gateway
# keeps one request open. With ?async=1 the view runs in a thread and the
# client polls /admin/jobs/<id>. In memory only: a backend restart drops them.
_remote_jobs = {}
_remote_jobs_lock = threading.Lock()
_REMOTE_JOB_KEEP_SECONDS = 3600


def _background_job(fn):
    """Run the view in a thread when called with ?async=1. Place it below
    @_require_it_admin so the caller is already authorised."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if request.args.get("async") != "1":
            return fn(*args, **kwargs)
        request.get_json(silent=True)  # cache the body before this request ends
        job_id = uuid.uuid4().hex
        job = {"user": request.sso_user.get("User"), "status": "running", "finished": None}
        with _remote_jobs_lock:
            for old in [k for k, j in _remote_jobs.items()
                        if j["finished"] and time.time() - j["finished"] > _REMOTE_JOB_KEEP_SECONDS]:
                del _remote_jobs[old]
            _remote_jobs[job_id] = job

        @copy_current_request_context
        def run():
            try:
                resp = app.make_response(fn(*args, **kwargs))
                code, result = resp.status_code, resp.get_json(silent=True)
            except Exception as exc:
                logger.exception("Background job %s failed", fn.__name__)
                code, result = 500, {"error": f"Unexpected error: {exc}"}
            job.update(http_status=code, result=result, finished=time.time(), status="done")

        threading.Thread(target=run, daemon=True).start()
        return jsonify({"job_id": job_id}), 202
    return wrapper


@app.route("/admin/jobs/<job_id>", methods=["GET"])
@_require_it_admin
def admin_job_status(job_id):
    """State of a background job started by the same admin."""
    with _remote_jobs_lock:
        job = _remote_jobs.get(job_id)
    if not job or job["user"] != request.sso_user.get("User"):
        return json_error("This operation is no longer tracked (the server may have restarted). "
                          "Check the PC before trying again.", 404)
    if job["status"] != "done":
        return jsonify({"status": "running"})
    return jsonify({"status": "done", "http_status": job["http_status"], "result": job["result"]})


def _resolve_dns_for_computer(computer_id: str) -> str:
    """Look up the DNSHostName for a computer account by sAMAccountName."""
    conn = None
    try:
        conn = admin_ldap_connection()
        safe_id = escape_filter_chars(computer_id.strip())
        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            # exact name only: a prefix match could pick a different computer
            f"(&(objectClass=computer)(|(sAMAccountName={safe_id})(sAMAccountName={safe_id}$)))",
            ["dNSHostName"],
        )
        rec = next((r for r in result if r and r[0]), None)
        if rec:
            return first_attr(rec[1], "dNSHostName", "")
        return ""
    except Exception:
        return ""
    finally:
        if conn:
            try:
                conn.unbind_s()
            except Exception:
                pass


import socket  # stdlib — already available
from concurrent.futures import ThreadPoolExecutor, as_completed


def _resolve_ip(dns_hostname: str):
    """Resolve a DNS hostname to an IPv4 address, or None if it fails."""
    if not dns_hostname:
        return None
    try:
        return socket.gethostbyname(dns_hostname)
    except (socket.gaierror, socket.timeout, OSError):
        return None


@app.route("/admin/computers/ip-addresses", methods=["GET"])
@_require_it_admin
def admin_computers_ip_addresses():
    """Resolve the current IP address of every computer account via DNS.

    Always resolves live — there is no server-side cache here. The
    frontend fetches this once and caches it client-side, only calling
    again when the user clicks the Refresh button.
    """
    conn = None
    try:
        conn = admin_ldap_connection()
        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            "(objectClass=computer)",
            ["sAMAccountName", "dNSHostName"],
        )
    except Exception as exc:
        logger.error("admin_computers_ip_addresses: LDAP query failed: %s", exc)
        return json_error("Failed to query computer accounts from Active Directory", 500)
    finally:
        if conn:
            try:
                conn.unbind_s()
            except Exception:
                pass

    targets = []
    for dn, attrs in (result or []):
        if not dn:
            continue
        sam = first_attr(attrs, "sAMAccountName", "")
        if not sam:
            continue
        targets.append((sam, first_attr(attrs, "dNSHostName", "")))

    ip_by_account = {}
    with ThreadPoolExecutor(max_workers=20) as pool:
        future_map = {pool.submit(_resolve_ip, dns_hostname): sam for sam, dns_hostname in targets}
        for future in as_completed(future_map):
            ip_by_account[future_map[future]] = future.result()

    computers = [
        {"Emp_id": sam, "DNSHostName": dns_hostname, "IP": ip_by_account.get(sam)}
        for sam, dns_hostname in targets
    ]
    computers.sort(key=lambda c: c["Emp_id"] or "")

    return jsonify({"computers": computers, "resolved_at": now_utc().isoformat()})


@app.route("/admin/printers", methods=["GET"])
@_require_it_admin
def admin_printers():
    """Shared printers published in Active Directory. Read-only: neither the
    printers nor their print server are contacted."""
    conn = None
    try:
        conn = admin_ldap_connection()
        result = conn.search_s(
            settings.ldap_base_dn,
            ldap.SCOPE_SUBTREE,
            "(objectClass=printQueue)",
            ["printerName", "driverName", "portName", "serverName", "uNCName",
             "location", "printDuplexSupported"],
        )
    except Exception as exc:
        logger.error("admin_printers: LDAP query failed: %s", exc)
        return json_error("Failed to query printers from Active Directory", 500)
    finally:
        if conn:
            try:
                conn.unbind_s()
            except Exception:
                pass

    printers = [
        {
            "Name":     first_attr(attrs, "printerName", ""),
            "Driver":   first_attr(attrs, "driverName", ""),
            "Port":     first_attr(attrs, "portName", ""),
            "Server":   first_attr(attrs, "serverName", ""),
            "Share":    first_attr(attrs, "uNCName", ""),
            "Location": first_attr(attrs, "location", ""),
            "Duplex":   first_attr(attrs, "printDuplexSupported", "") == "TRUE",
        }
        for dn, attrs in (result or []) if dn
    ]
    printers.sort(key=lambda p: p["Name"].lower())
    return jsonify({"printers": printers})


# ── Live online / logged-on user status (user PCs only) ───────────────────
import ipaddress as _ipaddress

# User workstations. Anything outside this range is a critical PC/server and
# only ever pinged by the status check: no login, no port is opened.
_USER_PC_IP_MIN = _ipaddress.ip_address(os.getenv("SSO_USER_PC_IP_MIN", "10.3.101.51"))
_USER_PC_IP_MAX = _ipaddress.ip_address(os.getenv("SSO_USER_PC_IP_MAX", "10.3.101.254"))
# Last status check, persisted so the console shows it by default without
# contacting any PC; only an explicit refresh (?refresh=1) probes again.
_STATUS_FILE = os.path.join(DATA_DIR, "computer_status.json")
_status_cache = {"data": None}
_status_lock = threading.Lock()


def _load_saved_status():
    if _status_cache["data"] is None:
        try:
            with open(_STATUS_FILE, encoding="utf-8") as f:
                _status_cache["data"] = _json.load(f)
        except (OSError, ValueError):
            pass
    return _status_cache["data"]


def _save_status(data):
    _status_cache["data"] = data
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = _STATUS_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            _json.dump(data, f)
        os.replace(tmp, _STATUS_FILE)
    except OSError as exc:
        logger.warning("Could not persist computer status: %s", exc)

_LOGGED_ON_SCRIPT = r"""
$cs = Get-CimInstance Win32_ComputerSystem
$console = $cs.UserName
$chassis = @((Get-CimInstance Win32_SystemEnclosure -ErrorAction SilentlyContinue).ChassisTypes | Where-Object { $_ } | ForEach-Object { [int]$_ })
$active = @()
$q = @(& "$env:WINDIR\System32\quser.exe" 2>$null)
if ($q.Count -gt 1) {
    # usernames may contain spaces: cut the fixed-width USERNAME column
    $end = $q[0].IndexOf('SESSIONNAME')
    foreach ($l in $q | Select-Object -Skip 1) {
        if ($l -match '\sActive\s' -and $end -gt 1 -and $l.Length -gt $end) {
            $active += $l.Substring(1, $end - 1).Trim()
        }
    }
}
[PSCustomObject]@{ console = $console; active = @($active); maker = $cs.Manufacturer; model = $cs.Model; chassis = $chassis } | ConvertTo-Json -Compress
"""


def _is_user_pc_ip(ip) -> bool:
    try:
        return _USER_PC_IP_MIN <= _ipaddress.ip_address(ip) <= _USER_PC_IP_MAX
    except (ValueError, TypeError):
        return False


def _critical_pc_reason(hostname: str):
    """Why remote actions are refused on this machine, or None if it is a user
    PC. Anything whose address is not certainly in the user-PC range is refused."""
    ip = _resolve_ip(hostname)
    if _is_user_pc_ip(ip):
        return None
    where = f"is {ip}" if ip else "has no DNS address"
    return (f"Blocked: {_short_hostname(hostname)} {where}. This action is allowed only on "
            f"user PCs ({_USER_PC_IP_MIN} – {_USER_PC_IP_MAX}), not on servers or critical PCs.")


def _tcp_open(ip: str, port: int, timeout: float = 2.0) -> bool:
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except OSError:
        return False


def _ping(ip: str, timeout_ms: int = 1000) -> bool:
    """One ICMP echo via the system ping.exe (no raw-socket privileges needed)."""
    try:
        r = subprocess.run(
            [os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "System32", "ping.exe"),
             "-n", "1", "-w", str(timeout_ms), ip],
            capture_output=True, text=True, timeout=timeout_ms / 1000 + 3,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        # "TTL=" only appears in a genuine echo reply (not "Destination host unreachable")
        return r.returncode == 0 and "TTL=" in r.stdout.upper()
    except Exception:
        return False


def _probe_computer_status(sam: str, dns_hostname: str) -> dict:
    """Online + logged-on user for one computer. Outside the user-PC range the
    only contact is an ICMP ping (PingOnly=True), so no reply means "off or
    blocks ping", not certainly off."""
    entry = {"Emp_id": sam, "IP": None, "Monitored": False, "PingOnly": False,
             "Online": None, "User": None, "Error": None, "Hardware": None}
    ip = _resolve_ip(dns_hostname)
    entry["IP"] = ip
    if not ip:
        entry["Error"] = "No DNS record"
        return entry
    if not _is_user_pc_ip(ip):
        # critical PC / server: ping only, twice so one lost packet is not "down"
        entry["Monitored"] = entry["PingOnly"] = True
        entry["Online"] = _ping(ip) or _ping(ip, 2000)
        return entry
    entry["Monitored"] = True
    winrm_up = _tcp_open(ip, _WINRM_PORT)
    entry["Online"] = winrm_up or _ping(ip) or _tcp_open(ip, 445)
    if not entry["Online"]:
        return entry
    if not winrm_up:
        entry["Error"] = "WinRM not enabled"
        return entry
    ok, out, err = _run_ps_remote(dns_hostname, _LOGGED_ON_SCRIPT, timeout=20)
    if not ok:
        # Kerberos rejects stale DNS records (IP now belongs to another PC)
        if "principal name is incorrect" in (err or ""):
            # the machine answering at this IP is a different PC
            entry["Online"] = None
            entry["Error"] = "Stale DNS record (IP belongs to another PC)"
        else:
            entry["Error"] = "Could not query user"
        return entry
    try:
        data = _json.loads(out[out.index("{"):])
    except (ValueError, _json.JSONDecodeError):
        entry["Error"] = "Could not query user"
        return entry
    chassis = data.get("chassis") or []
    entry["Hardware"] = {
        "Manufacturer": (data.get("maker") or "").strip(),
        "Model": (data.get("model") or "").strip(),
        "Chassis": chassis if isinstance(chassis, list) else [chassis],
    }
    active = data.get("active") or []
    if isinstance(active, str):
        active = [active]
    console = (data.get("console") or "").split("\\")[-1]
    users = [u for u in ([console] if console else []) + active if u]
    entry["User"] = ", ".join(dict.fromkeys(u.lower() for u in users)) or None
    return entry


@app.route("/admin/computers/status", methods=["GET"])
@_require_it_admin
def admin_computers_status():
    """Online state and currently logged-on user of every user PC.

    Without ?refresh=1 the last saved result is returned and no PC is
    contacted (empty list if no check has been run yet). With ?refresh=1 a
    new check runs and is saved. Only computers whose IP is in the user-PC
    range are logged on to; all others (critical PCs, servers) are only pinged.
    """
    force = request.args.get("refresh") in ("1", "true")
    if not force:
        saved = _load_saved_status()
        return jsonify(saved or {"computers": [], "checked_at": None})

    with _status_lock:

        conn = None
        try:
            conn = admin_ldap_connection()
            result = conn.search_s(settings.ldap_base_dn, ldap.SCOPE_SUBTREE,
                                   "(objectClass=computer)", ["sAMAccountName", "dNSHostName"])
        except Exception as exc:
            logger.error("admin_computers_status: LDAP query failed: %s", exc)
            return json_error("Failed to query computer accounts from Active Directory", 500)
        finally:
            if conn:
                try:
                    conn.unbind_s()
                except Exception:
                    pass

        targets = []
        for dn, attrs in (result or []):
            sam = first_attr(attrs, "sAMAccountName", "") if dn else ""
            if sam:
                targets.append((sam, first_attr(attrs, "dNSHostName", "")))

        with ThreadPoolExecutor(max_workers=32) as pool:
            computers = list(pool.map(lambda t: _probe_computer_status(*t), targets))

        # A ping cannot tell which of several accounts sharing an IP answered
        # (stale DNS records), unlike the logon used for user PCs
        by_ip = {}
        for c in computers:
            by_ip.setdefault(c["IP"], []).append(c["Emp_id"].rstrip("$"))
        for c in computers:
            if c["PingOnly"] and c["Online"] and len(by_ip[c["IP"]]) > 1:
                others = [n for n in by_ip[c["IP"]] if n != c["Emp_id"].rstrip("$")]
                c["Online"] = None
                c["Error"] = f"{c['IP']} answers, but DNS also lists it for {', '.join(others)}"

        # Hardware does not change: keep the last known details of PCs that are
        # switched off or did not answer this time
        known = {c["Emp_id"]: c.get("Hardware") for c in (_load_saved_status() or {}).get("computers", [])}
        for c in computers:
            c["Hardware"] = c["Hardware"] or known.get(c["Emp_id"])

        data = {"computers": computers, "checked_at": now_utc().isoformat()}
        _save_status(data)
        logger.info("Computer status refreshed by %s: %d online",
                    request.sso_user.get("User", "?"), sum(1 for c in computers if c["Online"]))
        return jsonify(data)


@app.route("/admin/computers/<computer_id>/shutdown", methods=["POST"])
@_require_it_admin
def admin_computer_shutdown(computer_id):
    """Remote shutdown or restart a single computer.

    Body (JSON):
        type    : "shutdown" | "restart"   (default "shutdown")
        delay   : int seconds               (default 30)
        message : str broadcast message     (optional)
        force   : bool (/f flag)            (default True)
    """
    body = request.get_json(silent=True) or {}
    action_type = body.get("type", "shutdown")
    if action_type not in ("shutdown", "restart"):
        return json_error("type must be 'shutdown' or 'restart'", 400)
    delay = int(body.get("delay", 30))
    message = str(body.get("message", "")).strip()
    force = bool(body.get("force", True))

    # Resolve DNS hostname from LDAP (DNSHostName attribute)
    hostname = _resolve_dns_for_computer(computer_id)
    if not hostname:
        return json_error(f"Could not resolve DNS hostname for computer '{computer_id}'. "
                          f"Ensure the computer account has a dNSHostName attribute.", 400)

    blocked = _critical_pc_reason(hostname)
    if blocked:
        logger.warning("%s by %s", blocked, request.sso_user.get("User", "?"))
        return json_error(blocked, 403)

    success, err = _run_remote_shutdown(hostname, action_type, delay, message, force)
    if not success:
        logger.error("Remote %s failed for %s (%s): %s",
                     action_type, computer_id, hostname, err)
        return json_error(err, 500)

    action_label = "restart" if action_type == "restart" else "shutdown"
    logger.info("Remote %s queued: computer=%s hostname=%s delay=%ds by=%s",
                action_type, computer_id, hostname, delay,
                request.sso_user.get("User", "?"))
    return jsonify({
        "message": f"{hostname} will {action_label} in {delay} second(s).",
        "hostname": hostname,
        "queued_at": now_utc().isoformat(),
    })


@app.route("/admin/computers/bulk-shutdown", methods=["POST"])
@_require_it_admin
def admin_computers_bulk_shutdown():
    """Remote shutdown or restart a list of computers.

    Body (JSON):
        computer_ids : list[str]  — sAMAccountName values
        type         : "shutdown" | "restart"
        delay        : int seconds   (default 30)
        message      : str           (optional)
        force        : bool          (default True)
    """
    body = request.get_json(silent=True) or {}
    computer_ids = body.get("computer_ids", [])
    if not computer_ids or not isinstance(computer_ids, list):
        return json_error("computer_ids must be a non-empty list", 400)

    action_type = body.get("type", "shutdown")
    if action_type not in ("shutdown", "restart"):
        return json_error("type must be 'shutdown' or 'restart'", 400)

    delay = int(body.get("delay", 30))
    message = str(body.get("message", "")).strip()
    force = bool(body.get("force", True))

    success_ids = []
    failed_list = []

    for cid in computer_ids:
        hostname = _resolve_dns_for_computer(cid)
        if not hostname:
            failed_list.append({"id": cid, "error": "Could not resolve DNS hostname from AD"})
            continue

        blocked = _critical_pc_reason(hostname)
        if blocked:
            failed_list.append({"id": cid, "error": blocked})
            logger.warning("%s by %s", blocked, request.sso_user.get("User", "?"))
            continue

        ok, err = _run_remote_shutdown(hostname, action_type, delay, message, force)
        if ok:
            success_ids.append(cid)
            logger.info("Bulk %s queued: %s (%s)", action_type, cid, hostname)
        else:
            failed_list.append({"id": cid, "error": err})
            logger.warning("Bulk %s FAILED: %s (%s): %s", action_type, cid, hostname, err)

    return jsonify({
        "success": success_ids,
        "failed": failed_list,
    })


# ---------------------------------------------------------------------------
#  Remote Operations — Software Repository & Patch Management
# ---------------------------------------------------------------------------
import json as _json
import shutil
import glob as _glob

# Software repository path on the server
SOFTWARE_REPO_DIR = os.getenv("SSO_SOFTWARE_REPO", r"E:\SoftwareRepo")
# Allowed installer extensions
_ALLOWED_EXTENSIONS = {".msi", ".exe", ".msp", ".msu"}
# Max upload size: 500 MB
_MAX_UPLOAD_BYTES = 500 * 1024 * 1024

# Path to PowerShell helper scripts
_PS_SCRIPTS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ps_scripts")


# Prepended to every remote script. Some PCs have a machine PATH that no
# longer contains System32 (third-party installers overwrite it), which
# makes hostname/shutdown/msiexec/powershell unresolvable by name.
_PS_PATH_FIX = (
    '$env:Path = "$env:WINDIR\\System32;$env:WINDIR;$env:WINDIR\\System32\\Wbem;'
    '$env:WINDIR\\System32\\WindowsPowerShell\\v1.0;" + $env:Path\n'
)


def _run_ps_remote(hostname: str, script: str, timeout: int = 300):
    """Execute a PowerShell script on a remote host via pypsrp (PSRP/WinRM).

    Uses Kerberos/Negotiate authentication with the domain admin credentials.
    Returns (success: bool, stdout: str, stderr: str).
    """
    short = _short_hostname(hostname)
    if not short:
        return False, "", "No hostname provided"

    timed_out = False
    op_timeout = 10 if timeout <= 30 else 20
    try:
        from pypsrp.complex_objects import PSInvocationState
        from pypsrp.powershell import PowerShell, RunspacePool
        from pypsrp.wsman import WSMan

        # Extract username and password from settings
        # settings.ldap_admin_user is like "erldc\\ssoadmin"
        admin_user = settings.ldap_admin_user
        admin_pass = settings.ldap_admin_password

        # Connect by FQDN: the backend runs as a SYSTEM scheduled task whose
        # DNS suffix search list is not guaranteed, so short names may not
        # resolve; Kerberos SPNs also match the FQDN (HTTP/<fqdn>).
        with WSMan(
            hostname,
            username=admin_user,
            password=admin_pass,
            auth="negotiate",
            ssl=False,
            port=5985,
            connection_timeout=15,
            # A healthy PC answers at least every `operation_timeout` seconds
            # even while a script is still running. The read timeout must stay
            # longer than that: giving up early and asking again makes WinRM
            # fail with error 1359.
            operation_timeout=op_timeout,
            read_timeout=op_timeout + 10,
            cert_validation=False,
        ) as wsman:
            with RunspacePool(wsman) as pool:
                ps = PowerShell(pool)
                ps.add_script(_PS_PATH_FIX + script)
                deadline = time.monotonic() + timeout
                ps.begin_invoke()
                while ps.state == PSInvocationState.RUNNING:
                    if time.monotonic() > deadline:
                        timed_out = True
                        try:
                            ps.stop()
                        except Exception as exc:
                            logger.warning("Could not stop the script on %s: %s", short, exc)
                        return False, "", f"Timed out after {timeout}s on {short}"
                    remaining = int(deadline - time.monotonic()) + 1
                    ps.poll_invoke(timeout=max(1, min(op_timeout, remaining)))

                stdout = "\n".join([str(o) for o in ps.output]) if ps.output else ""
                stderr = "\n".join([str(e) for e in ps.streams.error]) if ps.streams.error else ""

                had_errors = ps.had_errors
                return (not had_errors), stdout.strip(), stderr.strip()

    except Exception as exc:
        if timed_out:  # closing a stopped session can itself raise
            return False, "", f"Timed out after {timeout}s on {short}"
        logger.error("PSRP execution failed on %s: %s", short, exc)
        return False, "", str(exc)


def _run_ps_remote_subprocess(hostname: str, script: str, timeout: int = 300):
    """Fallback: execute PowerShell remotely via subprocess + Invoke-Command.

    Used when pypsrp is unavailable. Runs under the current process identity.
    Returns (success: bool, stdout: str, stderr: str).
    """
    short = _short_hostname(hostname)
    if not short:
        return False, "", "No hostname provided"

    # Wrap the script in an Invoke-Command
    ps_cmd = (
        f'Invoke-Command -ComputerName "{short}" '
        f'-ScriptBlock {{ {script} }}'
    )

    try:
        result = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_cmd],
            capture_output=True, text=True, timeout=timeout, shell=False,
        )
        stdout = (result.stdout or "").strip()
        stderr = (result.stderr or "").strip()
        return (result.returncode == 0), stdout, stderr
    except subprocess.TimeoutExpired:
        return False, "", f"Command timed out ({timeout}s)"
    except Exception as exc:
        return False, "", str(exc)


_WINRM_PORT = 5985


def _winrm_preflight(hostname: str):
    """Fast reachability check for WinRM before opening a PSRP session.

    Returns None when the port answers, else a human-readable reason. This
    turns a 15-30 s opaque urllib3 timeout into a ~3 s, actionable message,
    which also keeps bulk operations from stalling on powered-off PCs.
    """
    short = _short_hostname(hostname)
    try:
        ip = socket.gethostbyname(hostname)
    except OSError:
        return (f"{short}: DNS name '{hostname}' does not resolve — the PC is offline "
                f"for a long time or the computer account is stale.")
    try:
        with socket.create_connection((ip, _WINRM_PORT), timeout=3):
            return None
    except socket.timeout:
        return (f"{short} ({ip}) is unreachable on WinRM port {_WINRM_PORT} — the PC is "
                f"powered off, or a firewall between the SSO server and the client network "
                f"(or Windows Firewall on the PC) blocks TCP {_WINRM_PORT}/445. Enable WinRM "
                f"with ps_scripts/enable_winrm_targets.ps1 (GPO) and allow the SSO server "
                f"through the network firewall.")
    except ConnectionRefusedError:
        return (f"{short} ({ip}) refused the connection on port {_WINRM_PORT} — the WinRM "
                f"service is not listening. Run ps_scripts/enable_winrm_targets.ps1 on it.")
    except OSError as exc:
        return f"{short} ({ip}) is unreachable on port {_WINRM_PORT}: {exc}"


def _execute_remote(hostname: str, script: str, timeout: int = 300):
    """Try pypsrp first, fall back to subprocess Invoke-Command."""
    if not hostname:
        return False, "", "No hostname provided"
    reason = _winrm_preflight(hostname)
    if reason:
        logger.warning("WinRM preflight failed: %s", reason)
        return False, "", reason
    try:
        import pypsrp  # noqa: F401
        return _run_ps_remote(hostname, script, timeout)
    except ImportError:
        logger.warning("pypsrp not installed, falling back to subprocess")
        return _run_ps_remote_subprocess(hostname, script, timeout)


# Stops the PC going to sleep for as long as the calling process runs.
_PS_KEEP_AWAKE = r"""
try {
    $k32 = Add-Type -Name Power -Namespace SSO -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
    [void]$k32::SetThreadExecutionState([uint32]2147483649)  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED
} catch {}
"""


def _execute_remote_as_system(hostname: str, script: str, timeout: int = 1800):
    """Run `script` on the target as NT AUTHORITY\\SYSTEM via a one-shot
    scheduled task, wait for it, and return its output.

    The Windows Update Agent refuses to download/install updates from a
    remote (network-logon) WinRM session with E_ACCESSDENIED (0x80070005),
    and searches against Microsoft Update can fail the same way. Running the
    work inside a locally-launched SYSTEM task (the Invoke-WUJob pattern)
    avoids that restriction.
    """
    if "\n'@" in script:
        raise ValueError("script must not contain a line starting with '@")
    wait_secs = max(60, int(timeout) - 30)
    wrapper = f"""
$ErrorActionPreference = 'Stop'
$inner = @'
{_PS_PATH_FIX}{_PS_KEEP_AWAKE}{script}
'@
$id   = 'SSO_Remote_' + [guid]::NewGuid().ToString('N')
$dir  = Join-Path $env:WINDIR 'Temp'
$ps1  = Join-Path $dir "$id.ps1"
$out  = Join-Path $dir "$id.out"
$err  = Join-Path $dir "$id.err"
Set-Content -Path $ps1 -Value $inner -Encoding UTF8
$arg = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command `"& '$ps1' 1> '$out' 2> '$err'; exit `$LASTEXITCODE`""
$psExe     = Join-Path $env:WINDIR 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'
$action    = New-ScheduledTaskAction -Execute $psExe -Argument $arg
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds {wait_secs + 60})
Register-ScheduledTask -TaskName $id -Action $action -Principal $principal -Settings $settings -Force | Out-Null
try {{
    Start-ScheduledTask -TaskName $id
    $deadline = (Get-Date).AddSeconds({wait_secs})
    do {{
        Start-Sleep -Seconds 3
        $state = (Get-ScheduledTask -TaskName $id).State
        $info  = Get-ScheduledTaskInfo -TaskName $id
        $pending = ($state -eq 'Running') -or ($info.LastTaskResult -eq 267011) -or ($info.LastTaskResult -eq 267009)
    }} while ($pending -and (Get-Date) -lt $deadline)
    if ($pending) {{
        Stop-ScheduledTask -TaskName $id -ErrorAction SilentlyContinue
        throw "Timed out after {wait_secs}s waiting for the SYSTEM task to finish"
    }}
    $code = $info.LastTaskResult
    $o = if (Test-Path $out) {{ (Get-Content $out -Raw) }} else {{ '' }}
    $e = if (Test-Path $err) {{ (Get-Content $err -Raw) }} else {{ '' }}
    if ($code -ne 0) {{ throw "exit code ${{code}}: $e $o".Trim() }}
    if ($o) {{ Write-Output $o.Trim() }}
}} finally {{
    Unregister-ScheduledTask -TaskName $id -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item $ps1, $out, $err -Force -ErrorAction SilentlyContinue
}}
"""
    return _execute_remote(hostname, wrapper, timeout=timeout)


def _copy_installer_to_target(src_path: str, hostname: str, safe_name: str, folder: str):
    """Copy an installer to \\\\<host>\\C$\\<folder> using the domain admin
    service account.

    The backend runs as SYSTEM, whose network identity (the server's
    machine account) has no rights on workstation admin shares, so a plain
    shutil.copy fails with "Access is denied". Authenticate the UNC session
    explicitly first. Returns (ok, error_message).
    """
    share = f"\\\\{hostname}\\C$"
    connected = False
    try:
        import win32wnet
        import win32netcon
        nr = win32wnet.NETRESOURCE()
        nr.dwType = win32netcon.RESOURCETYPE_DISK
        nr.lpRemoteName = share
        try:
            win32wnet.WNetAddConnection2(nr, settings.ldap_admin_password,
                                         settings.ldap_admin_user, 0)
            connected = True
        except Exception as exc:
            # 1219 = a session to this server already exists with other
            # credentials; try the copy anyway — it may already be authorised.
            logger.warning("WNetAddConnection2 %s: %s", share, exc)
    except ImportError:
        logger.warning("pywin32 not available; copying installer without explicit credentials")

    try:
        dest_dir = os.path.join(share, folder)
        os.makedirs(dest_dir, exist_ok=True)
        shutil.copy2(src_path, os.path.join(dest_dir, safe_name))
        return True, None
    except Exception as exc:
        return False, (f"Failed to copy installer to {share}\\{folder}: {exc}. "
                       f"Ensure TCP 445 is reachable and the admin share is enabled.")
    finally:
        if connected:
            try:
                win32wnet.WNetCancelConnection2(share, 0, True)
            except Exception:
                pass


def _safe_filename(name: str) -> str:
    """Sanitise a filename — keep only safe chars."""
    import re
    name = os.path.basename(name)
    name = re.sub(r'[^\w\s\-\.\(\)]', '_', name)
    return name.strip()


# ── Remote Software Installation ──────────────────────────────────────────

_INSTALL_TIMEOUT = 1200  # seconds an installer may run before it is stopped
_INSTALL_OK_CODES = {0, 3010, 1641, 2359302}
_INSTALL_CODE_TEXT = {
    1601: "the Windows Installer service is not available",
    1602: "the installation was cancelled",
    1603: "fatal error inside the installer",
    1605: "the product is not installed for this account",
    1618: "another installation is already running on the PC; try again later",
    1619: "the installer package could not be opened",
    1620: "the installer package is invalid or damaged",
    1625: "installation is blocked by policy on the PC",
    1633: "the package does not support this type of PC (32/64-bit)",
    1638: "another version of this product is already installed",
}


def _default_silent_args(path: str) -> str:
    """Silent switches for an installer, from its type. EXE setup builders each
    use different switches; a wrong one opens an invisible window and hangs."""
    import mmap
    ext = os.path.splitext(path)[1].lower()
    if ext in (".msi", ".msp"):
        return "/qn /norestart"
    if ext == ".msu":
        return "/quiet /norestart"
    if os.path.getsize(path) == 0:
        return "/S"
    with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        if m.find(b".wixburn") >= 0:
            return "/quiet /norestart"
        if m.find(b"Inno Setup") >= 0:
            args = "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-"
            if m.find("Visual Studio Code".encode("utf-16le")) >= 0:
                args += " /MERGETASKS=!runcode"  # a silent setup opens VS Code otherwise
            return args
        if m.find(b"NullsoftInst") >= 0:
            return "/S"
        if m.find(b"InstallShield") >= 0:
            return '/s /v"/qn /norestart"'
    return "/S"


def _is_per_user_installer(path: str) -> bool:
    """True for a setup that installs only for the account running it (such as
    VSCodeUserSetup). Run as SYSTEM it would land in SYSTEM's own profile, where
    nobody can see it. Inno Setup and NSIS builders ask for no admin rights in
    the manifest of such a setup."""
    import mmap
    if os.path.splitext(path)[1].lower() != ".exe" or os.path.getsize(path) == 0:
        return False
    with open(path, "rb") as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as m:
        if m.find(b"Inno Setup") < 0 and m.find(b"NullsoftInst") < 0:
            return False
        at = m.find(b"requestedExecutionLevel")
        return at >= 0 and b"asInvoker" in m[at:at + 120]


# Runs $file with $argLine as the signed-in user, with their normal rights.
# Sets $code / $note like the SYSTEM branch of _install_on_pc.
_PS_INSTALL_AS_USER = r"""
    $user = (Get-CimInstance Win32_ComputerSystem).UserName
    if (-not $user) {  # signed in over Remote Desktop
        $shell = Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" | Select-Object -First 1
        if ($shell) {
            $o = Invoke-CimMethod -InputObject $shell -MethodName GetOwner
            if ($o.User) { $user = "$($o.Domain)\$($o.User)" }
        }
    }
    if (-not $user) { $note = 'nouser' }
    else {
        & "$env:WINDIR\System32\icacls.exe" $file /grant "${user}:(RX)" | Out-Null
        $tn = 'SSO_UserInstall_' + [guid]::NewGuid().ToString('N')
        $act = New-ScheduledTaskAction -Execute $file -Argument $argLine
        $pri = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
        $set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds ($limit + 60))
        Register-ScheduledTask -TaskName $tn -Action $act -Principal $pri -Settings $set -Force -ErrorAction Stop | Out-Null
        try {
            Start-ScheduledTask -TaskName $tn -ErrorAction Stop
            $start = Get-Date
            do {
                Start-Sleep -Seconds 2
                $state  = (Get-ScheduledTask -TaskName $tn).State
                $result = (Get-ScheduledTaskInfo -TaskName $tn).LastTaskResult
                $age    = ((Get-Date) - $start).TotalSeconds
                $busy   = $state -eq 'Running' -or $state -eq 'Queued' -or $result -eq 267009 -or $result -eq 267011
                if ($result -eq 267011 -and $state -ne 'Running' -and $age -gt 60) { break }
            } while ($busy -and $age -lt $limit)
            if (-not $busy) { $code = $result }
            elseif ($result -eq 267011 -and $state -ne 'Running') { $note = "Windows did not start it for $user" }
            else { Stop-ScheduledTask -TaskName $tn; $note = 'timeout' }
        } finally { Unregister-ScheduledTask -TaskName $tn -Confirm:$false -ErrorAction SilentlyContinue }
    }
"""

# Programs registered in SYSTEM's own profile, i.e. invisible to every user.
_PS_SYSTEM_PROFILE_APPS = r"""
function Get-SystemProfileApps {
    Get-ChildItem 'Registry::HKEY_USERS\S-1-5-18\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
        Get-ItemProperty -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName }
}
"""


def _install_on_pc(hostname: str, src_path: str, safe_name: str, sha256: str, silent_args: str = "",
                   limit: int = _INSTALL_TIMEOUT):
    """Copy an installer to one PC and run it silently, stopping it after
    `limit` seconds. Runs as SYSTEM, or as the signed-in user when the setup
    only installs per user. The PC runs the file only if its SHA-256 is the
    approved one. Returns (ok, message)."""
    if not re.fullmatch(r"[0-9a-f]{64}", sha256):
        return False, "The approved file has no valid fingerprint"
    short = _short_hostname(hostname)
    reason = _winrm_preflight(hostname)
    if reason:
        return False, reason
    args = " ".join(silent_args.split()) or _default_silent_args(src_path)
    per_user = _is_per_user_installer(src_path)
    # Below C:\Windows only administrators can write, so nobody on the PC can
    # swap the file, or put a DLL next to it, between the check and the start.
    folder = f"Windows\\SSO_Install\\{uuid.uuid4().hex}"
    ok, copy_err = _copy_installer_to_target(src_path, hostname, safe_name, folder)
    if not ok:
        return False, copy_err
    logger.info("Copied installer %s to %s, running as %s with: %s", safe_name, short,
                "the signed-in user" if per_user else "SYSTEM", args)

    remote = f"C:\\{folder}\\{safe_name}"
    ext = os.path.splitext(safe_name)[1].lower()
    runner = {
        ".msi": ("$env:WINDIR\\System32\\msiexec.exe", f'/i "{remote}" {args}'),
        ".msp": ("$env:WINDIR\\System32\\msiexec.exe", f'/p "{remote}" {args}'),
        ".msu": ("$env:WINDIR\\System32\\wusa.exe", f'"{remote}" {args}'),
    }.get(ext, (remote, args))
    arg_literal = runner[1].replace("'", "''")
    run_as_system = f"""
    $before = @(Get-SystemProfileApps | ForEach-Object {{ $_.PSChildName }})
    $product = ([string](Get-Item -LiteralPath $file).VersionInfo.ProductName).Trim()
    $p = Start-Process -FilePath "{runner[0]}" -ArgumentList $argLine -PassThru -ErrorAction Stop
    [void]$p.Handle   # without this ExitCode is empty
    if ($p.WaitForExit({int(limit)} * 1000)) {{ $code = $p.ExitCode }}
    else {{
        & "$env:WINDIR\\System32\\taskkill.exe" /PID $p.Id /T /F | Out-Null
        $note = 'timeout'
    }}
    # New there, or this same product installed over an earlier hidden copy
    $hidden = @(Get-SystemProfileApps | Where-Object {{ $before -notcontains $_.PSChildName -or
        ($product -and $_.DisplayName -like "*$product*") }} |
        ForEach-Object {{ $_.DisplayName }}) -join ', '
"""
    script = f"""{_PS_SYSTEM_PROFILE_APPS}
$file = '{remote}'
$argLine = '{arg_literal}'
$limit = {int(limit)}
$code = $null; $note = $null; $user = $null; $hidden = $null
try {{
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne '{sha256}') {{
        throw 'the copy on the PC is not the approved file'
    }}
    Unblock-File -LiteralPath $file -ErrorAction SilentlyContinue
{_PS_INSTALL_AS_USER if per_user else run_as_system}
}} catch {{ $note = "$_" }}
Start-Sleep -Seconds 1
Remove-Item -LiteralPath 'C:\\{folder}' -Recurse -Force -ErrorAction SilentlyContinue
[PSCustomObject]@{{ code = $code; note = $note; user = $user; hidden = $hidden }} | ConvertTo-Json -Compress
exit 0
"""
    ok, stdout, stderr = _execute_remote_as_system(hostname, script, timeout=limit + 180)
    if not ok:
        return False, f"Could not run the installer on {short}: {stderr or stdout}"
    try:
        info = _json.loads(stdout[stdout.index("{"):])
    except ValueError:
        return False, f"No result came back from the installer on {short}. Check the PC."
    if info.get("note") == "timeout":
        return False, (f"The installer was still running after {limit // 60} minutes and was stopped. It is "
                       f"probably waiting for input: enter the vendor's silent switches (used: {args}).")
    if info.get("note") == "nouser":
        return False, (f"'{safe_name}' installs only for the person using the PC, and nobody is signed in on "
                       f"{short}. Try again when they are signed in, or use the vendor's all-users (system) "
                       f"installer.")
    if info.get("note"):
        return False, f"The installer could not be started: {info['note']}"
    code = info.get("code")
    if code in _INSTALL_OK_CODES and info.get("hidden"):
        return False, (f"The installer ran on {short}, but it is a per-user setup and put {info['hidden']} in the "
                       f"Windows SYSTEM account, where users cannot see it. Use the vendor's all-users (system) "
                       f"installer.")
    if code in _INSTALL_OK_CODES:
        if code == 2359302:
            return True, f"'{safe_name}' was already installed on {short}"
        return True, (f"'{safe_name}' installed successfully on {short}"
                      + (f" for {info['user']} only" if info.get("user") else "")
                      + (" (a restart is needed to finish)" if code in (3010, 1641) else ""))
    text = _INSTALL_CODE_TEXT.get(code)
    return False, f"The installer failed with exit code {code}{f' ({text})' if text else ''}. Switches used: {args}"


# ── Software repository and two-person approval ───────────────────────────
# The records, the codes and the file checks are in install_approval.py. There
# is deliberately no route that installs directly: an install starts only in
# _do_approve_install, after the second person's password and emailed code.

approval_store = install_approval.ApprovalStore(os.path.join(DATA_DIR, "install_approvals.db"))
step_up = install_approval.StepUp()
_install_approvers = install_approval.parse_approvers(settings.install_approvers)
_checking_files = set()
_repo_lock = threading.Lock()
_IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def _ist(timestamp=None):
    return dt.datetime.fromtimestamp(timestamp or time.time(), _IST).strftime("%d %b %Y, %I:%M:%S %p IST")


def _client_address():
    forwarded = clean_text(request.headers.get("X-Forwarded-For"), 100)
    return f"{request.remote_addr} (forwarded for {forwarded})" if forwarded else str(request.remote_addr)


def _acting_person():
    """Who is doing this, as Active Directory has them now. Logins can be typed
    in different ways; the account name from AD tells two people apart."""
    conn = admin_ldap_connection()
    try:
        result = conn.search_s(settings.ldap_base_dn, ldap.SCOPE_SUBTREE, user_filter(request.sso_user["User"]),
                               ["sAMAccountName", "cn", "mail"])
    finally:
        conn.unbind_s()
    dn, attrs = next((item for item in result if item and item[0]), (None, None))
    if not dn:
        raise Refused("Your account was not found in Active Directory", 403)
    user = first_attr(attrs, "sAMAccountName")
    return {"id": user, "name": first_attr(attrs, "cn") or user, "dept": department_name_from_dn(dn),
            "email": _install_approvers.get(user.lower()) or first_attr(attrs, "mail"),
            "approver": user.lower() in _install_approvers, "address": _client_address()}


def _person_text(person):
    return f"{person['name']} ({person['id']}), {person['dept']}, from {person['address']}"


def _software_mail(title, rows, pcs=None, to=None, code=None, intro=""):
    """HTML mail about a software action. Every value is escaped."""
    from html import escape
    cell = 'style="padding:7px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;text-align:left;vertical-align:top"'

    def table(lines, header=None):
        head = "<tr>" + "".join(f"<th {cell}>{escape(h)}</th>" for h in header) + "</tr>" if header else ""
        body = "".join("<tr>" + "".join(f"<td {cell}>{escape(str(v if v not in (None, '') else '-'))}</td>"
                                        for v in line) + "</tr>" for line in lines)
        return f'<table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0">{head}{body}</table>'

    html = ('<div style="font-family:Segoe UI,Arial,sans-serif;max-width:720px;margin:0 auto;color:#172033">'
            f'<h2 style="font-size:19px;margin:0 0 12px">{escape(title)}</h2>')
    if intro:
        html += f'<p style="font-size:14px">{escape(intro)}</p>'
    if code:
        html += ('<p style="font-size:30px;font-weight:800;letter-spacing:8px;background:#e0f2f1;color:#0f766e;'
                 f'padding:14px 24px;border-radius:8px;text-align:center">{escape(code)}</p>')
    html += table(rows)
    if pcs:
        html += '<h3 style="font-size:15px;margin:18px 0 8px">PCs</h3>'
        header = ["Computer", "IP address", "Signed-in user"] + (["Result"] if "result" in pcs[0] else [])
        html += table([[p["name"], p["ip"], p.get("user")] + ([p["result"]] if "result" in p else []) for p in pcs],
                      header)
    html += '<p style="font-size:12px;color:#64748b">Sent automatically by the ERLDC SSO admin console.</p></div>'
    send_mail(to=to or [AUDIT_EMAIL], subject=f"[ERLDC SSO] {title}", body=html, html=True)


def _mail_in_background(title, rows, pcs=None, to=None, intro=""):
    rows = [("Date and time", _ist())] + rows

    def run():
        for wait in (0, 20, 120):
            time.sleep(wait)
            try:
                return _software_mail(title, rows, pcs, to, intro=intro)
            except Exception as exc:
                logger.warning("Software mail %r not sent: %s", title, exc)
        logger.error("Software mail LOST after 3 tries: %s | %s | %s", title, rows, pcs)

    logger.info("Software audit: %s | %s", title, rows)
    threading.Thread(target=run, daemon=True).start()


def _uploader_text(f):
    return f"{f['uploaded_name']} ({f['uploaded_by']})" if f["uploaded_by"] else "Found in the folder on the server"


def _file_rows(f):
    sig, virus = f["checks"].get("signature", {}), f["checks"].get("virus", {})
    return [("File", f["name"]), ("Software", " ".join(filter(None, [sig.get("product"), sig.get("version")]))),
            ("Publisher signature", sig.get("text", "Not checked")), ("Certificate issued by", sig.get("issuer")),
            ("Virus scan", virus.get("text", "Not checked")),
            ("Size", f"{f['size'] / (1024 * 1024):.2f} MB"), ("SHA-256", f["sha256"])]


def _request_rows(r):
    f = approval_store.file(r["file_name"])
    rows = _file_rows(f) if f and f["sha256"] == r["sha256"] else [("File", r["file_name"]), ("SHA-256", r["sha256"])]
    return rows + [("Silent switches", r["silent_args"] or "Chosen automatically from the installer type"),
                   ("Reason", r["reason"]), ("Request number", r["id"])]


def _repo_path(name):
    return os.path.join(SOFTWARE_REPO_DIR, name)


def _start_file_check(name):
    """Check a file in the background; a scan can outlast a web request."""
    with _repo_lock:
        if name.lower() in _checking_files:
            return
        _checking_files.add(name.lower())

    def run():
        try:
            sha256, ok, checks = install_approval.check_file(_repo_path(name), settings.allow_unsigned_installers)
            approval_store.file_checked(name, sha256, ok, checks)
            if checks["virus"].get("infected") and os.path.exists(_repo_path(name)):
                os.remove(_repo_path(name))
            f = approval_store.file(name)
            if f:
                _mail_in_background(
                    f"Installer {'waiting for approval' if ok else 'REFUSED'}: {name}",
                    [("Uploaded by", _uploader_text(f))] + _file_rows(f),
                    to=[AUDIT_EMAIL] + (list(_install_approvers.values()) if ok else []),
                    intro=("This file stays locked until an approver other than the uploader approves it in the "
                           "admin console." if ok else "This file did not pass the checks and cannot be approved."))
        except Exception:
            logger.exception("Check of installer %s failed", name)
        finally:
            with _repo_lock:
                _checking_files.discard(name.lower())

    threading.Thread(target=run, daemon=True).start()


def _repo_files():
    """Installers on disk with their approval state. A file that appeared or
    changed without an upload starts locked, like a new one."""
    os.makedirs(SOFTWARE_REPO_DIR, exist_ok=True)
    known, out = approval_store.files(), []
    for entry in os.scandir(SOFTWARE_REPO_DIR):
        ext = os.path.splitext(entry.name)[1].lower()
        if not entry.is_file() or ext not in _ALLOWED_EXTENSIONS or entry.name != _safe_filename(entry.name):
            continue
        stat, f = entry.stat(), known.pop(entry.name.lower(), None)
        if not f or f["size"] != stat.st_size or abs(f["mtime"] - stat.st_mtime) > 1:
            approval_store.add_file(entry.name, stat.st_size, stat.st_mtime)
            f = approval_store.file(entry.name)
        if f["status"] == "checking":
            _start_file_check(entry.name)
        out.append(f)
    # A file the antivirus removed stays in the list so the reason can be read
    out += [f for f in known.values() if f["status"] == "refused"]
    return sorted(out, key=lambda f: f["uploaded_at"], reverse=True)


def _refusals(view):
    """Turn Refused and an unreachable Active Directory into clear answers."""
    @wraps(view)
    def wrapper(*args, **kwargs):
        try:
            return view(*args, **kwargs)
        except Refused as exc:
            return json_error(str(exc), exc.status)
        except ldap.LDAPError:
            logger.exception("Active Directory did not answer")
            return json_error("Active Directory did not answer. Try again.", 503)
    return wrapper


@app.route("/admin/software/repo", methods=["GET"])
@_require_it_admin
def admin_software_repo_list():
    """Installer files and whether they may be used."""
    return jsonify([{**f, "sizeMB": round(f["size"] / (1024 * 1024), 2),
                     "extension": os.path.splitext(f["name"])[1].lower()} for f in _repo_files()])


@app.route("/admin/software/upload", methods=["POST"])
@_require_it_admin
@_refusals
def admin_software_upload():
    """Upload an installer (multipart field 'file'). It is checked and stays
    locked until an approver releases it."""
    f = request.files.get("file")
    if not f or not f.filename:
        return json_error("No file provided", 400)
    name = _safe_filename(f.filename)
    ext = os.path.splitext(name)[1].lower()
    if ext not in _ALLOWED_EXTENSIONS:
        return json_error(f"Invalid file type '{ext}'. Allowed: {', '.join(sorted(_ALLOWED_EXTENSIONS))}", 400)
    person = _acting_person()

    os.makedirs(SOFTWARE_REPO_DIR, exist_ok=True)
    part = _repo_path(f".{uuid.uuid4().hex}.part")
    try:
        f.save(part)
        size = os.path.getsize(part)
        if size > _MAX_UPLOAD_BYTES:
            return json_error(f"File too large. The limit is {_MAX_UPLOAD_BYTES // (1024 * 1024)} MB", 400)
        with _repo_lock:
            # Never replace a file: the name may belong to an approved one
            if os.path.exists(_repo_path(name)) or name.lower() in _checking_files:
                return json_error(f"'{name}' is already in the repository. Delete it first, or rename the new file.",
                                  409)
            approval_store.add_file(name, size, os.path.getmtime(part), person["id"], person["name"])
            os.rename(part, _repo_path(name))
    except OSError as exc:
        logger.error("Upload of %s failed: %s", name, exc)
        _mail_in_background(f"Installer upload failed: {name}",
                            [("Uploaded by", _person_text(person)), ("Error", exc)])
        return json_error("The file could not be saved. The server's antivirus may have blocked it.", 422)
    finally:
        if os.path.exists(part):
            os.remove(part)
    _mail_in_background(f"Installer uploaded: {name}",
                        [("Uploaded by", _person_text(person)), ("File", name),
                         ("Size", f"{size / (1024 * 1024):.2f} MB"), ("State", "Locked, being checked")])
    _start_file_check(name)
    return jsonify({"message": f"'{name}' was uploaded and is being checked. It stays locked until it is approved."})


@app.route("/admin/software/repo/<filename>", methods=["DELETE"])
@_require_it_admin
@_refusals
def admin_software_delete(filename):
    """Delete an installer from the software repository."""
    name = _safe_filename(filename)
    f, on_disk = approval_store.file(name), os.path.isfile(_repo_path(name))
    if os.path.splitext(name)[1].lower() not in _ALLOWED_EXTENSIONS or not (f or on_disk):
        return json_error(f"File '{name}' not found in repository", 404)
    if approval_store.open_requests_for(name):
        return json_error("An open install request uses this file. Cancel or reject the request first.", 409)
    person = _acting_person()
    try:
        if on_disk:
            os.remove(_repo_path(name))
    except OSError as exc:
        return json_error(f"Delete failed: {exc}", 500)
    approval_store.remove_file(name)
    _mail_in_background(f"Installer deleted: {name}",
                        [("Deleted by", _person_text(person))] + (_file_rows(f) if f else [("File", name)]))
    return jsonify({"message": f"'{name}' deleted"})


# ── Steps that need a password and an emailed code ────────────────────────
# Each _prepare_* checks the request and returns (action, title, rows, pcs);
# the matching _do_* runs after the code was confirmed and checks again.

def _prepare_install(body, person):
    name = _safe_filename(str(body.get("filename") or ""))
    args = " ".join(clean_text(body.get("silent_args"), 500).split())
    reason = clean_text(body.get("reason"), 300)
    ids = body.get("computer_ids")
    if not reason:
        raise Refused("Enter the reason for this installation")
    if not isinstance(ids, list) or not ids or len(ids) > 200 or not all(isinstance(i, str) for i in ids):
        raise Refused("Choose the PCs first")
    f = next((f for f in _repo_files() if f["name"].lower() == name.lower()), None)
    if not f or f["status"] != "approved":
        raise Refused("This installer has not been approved yet", 403)

    saved = {c.get("Emp_id"): c for c in (_load_saved_status() or {}).get("computers", [])}
    pcs, seen = [], set()
    for cid in ids:
        hostname = _resolve_dns_for_computer(cid)
        if not hostname:
            raise Refused(f"No DNS name is known for '{clean_text(cid, 60)}'")
        blocked = _critical_pc_reason(hostname)
        if blocked:
            logger.warning("%s by %s", blocked, person["id"])
            raise Refused(blocked, 403)
        if hostname.lower() in seen:
            continue
        seen.add(hostname.lower())
        pcs.append({"id": cid, "name": cid.rstrip("$"), "hostname": hostname, "ip": _resolve_ip(hostname),
                    "user": (saved.get(cid) or {}).get("User")})
    rows = _file_rows(f) + [("Silent switches", args or "Chosen automatically from the installer type"),
                            ("Reason", reason)]
    return ({"do": "install", "name": f["name"], "sha256": f["sha256"], "args": args, "reason": reason, "pcs": pcs},
            f"Ask to install {f['name']} on {len(pcs)} PC{'s' if len(pcs) != 1 else ''}", rows, pcs)


def _do_install(action, person):
    f = approval_store.file(action["name"])
    if not f or f["status"] != "approved" or f["sha256"] != action["sha256"]:
        raise Refused("This installer is no longer approved", 409)
    r = approval_store.add_request(action["name"], action["sha256"], action["args"], action["reason"],
                                   action["pcs"], person["id"], person["name"])
    others = [mail for user, mail in _install_approvers.items() if user != person["id"].lower()]
    _mail_in_background(f"Install request waiting for approval: {r['file_name']}",
                        [("Requested by", _person_text(person))] + _request_rows(r), r["pcs"],
                        to=[AUDIT_EMAIL] + others,
                        intro="Nothing is installed until an approver approves this request in the admin console. "
                              "It expires after 24 hours.")
    return "The request was sent. The installation starts when an approver approves it."


def _need_approver(person, owner):
    if not person["approver"]:
        raise Refused("Only an approver can do this", 403)
    if owner and owner.lower() == person["id"].lower():
        raise Refused("You cannot approve your own upload or request. The other approver has to do it.", 403)


def _prepare_approve_file(body, person):
    f = approval_store.file(_safe_filename(str(body.get("filename") or "")))
    if not f or f["status"] != "pending" or f["sha256"] != body.get("sha256"):
        raise Refused("This file is not waiting for approval. Refresh the list.", 409)
    _need_approver(person, f["uploaded_by"])
    return ({"do": "approve-file", "name": f["name"], "sha256": f["sha256"]},
            f"Approve the installer {f['name']}", [("Uploaded by", _uploader_text(f))] + _file_rows(f), None)


def _do_approve_file(action, person):
    approval_store.decide_file(action["name"], action["sha256"], True, person["id"], person["name"])
    f = approval_store.file(action["name"])
    _mail_in_background(f"Installer approved: {f['name']}",
                        [("Approved by", _person_text(person)), ("Uploaded by", _uploader_text(f))] + _file_rows(f))
    return f"'{f['name']}' can now be used for installations."


def _requester_text(r):
    return f"{r['requested_name']} ({r['requested_by']}) at {_ist(r['requested_at'])}"


def _prepare_approve_install(body, person):
    r = approval_store.request(str(body.get("request_id") or ""))
    if not r or r["status"] != "pending" or time.time() - r["requested_at"] > install_approval.REQUEST_SECONDS:
        raise Refused("This request is not waiting for approval. Refresh the list.", 409)
    _need_approver(person, r["requested_by"])
    count = len(r["pcs"])
    return ({"do": "approve-install", "id": r["id"]},
            f"Approve installing {r['file_name']} on {count} PC{'s' if count != 1 else ''}",
            [("Requested by", _requester_text(r))] + _request_rows(r), r["pcs"])


def _do_approve_install(action, person):
    r = approval_store.request(action["id"])
    f = approval_store.file(r["file_name"])
    if not f or f["status"] != "approved" or f["sha256"] != r["sha256"]:
        raise Refused("The installer was removed or changed since this request was made", 409)
    r = approval_store.decide_request(r["id"], "running", person["id"], person["name"])
    _mail_in_background(f"Installation approved and started: {r['file_name']}",
                        [("Approved by", _person_text(person)), ("Requested by", _requester_text(r))]
                        + _request_rows(r), r["pcs"])
    threading.Thread(target=_run_approved_install, args=(r,), daemon=True).start()
    return "Approved. The installation has started."


def _run_approved_install(r):
    results = []
    for pc in r["pcs"]:
        ok, message = False, ""
        try:
            # Its address may have changed since the request
            message = _critical_pc_reason(pc["hostname"])
            if not message:
                ok, message = _install_on_pc(pc["hostname"], _repo_path(r["file_name"]), r["file_name"],
                                             r["sha256"], r["silent_args"])
        except Exception as exc:
            logger.exception("Install of %s on %s failed", r["file_name"], pc["name"])
            message = f"Unexpected error: {exc}"
        logger.log(logging.INFO if ok else logging.ERROR, "Software install %s: %s on %s (%s), request %s: %s",
                   "SUCCESS" if ok else "FAILED", r["file_name"], pc["name"], pc["ip"], r["id"], message)
        results.append({"id": pc["id"], "ok": ok, "message": message})
        approval_store.set_results(r["id"], results)
    approval_store.set_results(r["id"], results, finished=True)
    good = sum(x["ok"] for x in results)
    _mail_in_background(f"Installation finished: {r['file_name']}, {good} of {len(results)} succeeded",
                        [("Requested by", _requester_text(r)),
                         ("Approved by", f"{r['decided_name']} ({r['decided_by']}) at {_ist(r['decided_at'])}")]
                        + _request_rows(r),
                        [{**pc, "result": ("Installed. " if x["ok"] else "FAILED. ") + x["message"]}
                         for pc, x in zip(r["pcs"], results)])


_STEPS = {"install": (_prepare_install, _do_install),
          "approve-file": (_prepare_approve_file, _do_approve_file),
          "approve-install": (_prepare_approve_install, _do_approve_install)}


def _note_failure(person, what):
    if step_up.failed(person["id"].lower()):
        _mail_in_background("Software approval locked after wrong attempts",
                            [("Account", _person_text(person)), ("Last attempt", what),
                             ("Locked for", f"{install_approval.LOCK_SECONDS // 60} minutes")])


def _password_is_right(user, password):
    """False for a wrong password. AD accepts an empty one as an anonymous
    sign-in, so that is refused before asking."""
    if not password:
        return False
    try:
        bind_as_user(user, password).unbind_s()
        return True
    except ldap.INVALID_CREDENTIALS:
        return False


@app.route("/admin/software/stepup", methods=["POST"])
@_require_it_admin
@_refusals
def admin_software_stepup():
    """First half of a protected step: check it, check the password, email a
    code. Body (JSON): action, password, and
        install         : filename, computer_ids, silent_args, reason
        approve-file    : filename, sha256
        approve-install : request_id
    """
    body = request.get_json(silent=True) or {}
    step = _STEPS.get(str(body.get("action")))
    if not step:
        return json_error("Unknown action", 400)
    person = _acting_person()
    if person["dept"] != "Information Technology (IT)":
        return json_error("IT Department access only", 403)
    user = person["id"].lower()
    step_up.check_locked(user)
    action, title, rows, pcs = step[0](body, person)
    if not person["email"]:
        return json_error("Your account has no email address in Active Directory, so no code can be sent", 400)
    if not _password_is_right(person["id"], str(body.get("password") or "")):
        _note_failure(person, "wrong password")
        return json_error("Wrong password", 400)

    challenge, code = step_up.start(user, request.sso_user["sid"], action)
    try:
        _software_mail(f"Your code: {title}",
                       [("Date and time", _ist()), ("Asked for by", _person_text(person))] + rows,
                       pcs, to=[person["email"]], code=code,
                       intro=f"Enter this code in the admin console only if you are doing exactly this now. It works "
                             f"once, for {install_approval.CODE_SECONDS // 60} minutes. If this was not you, tell IT "
                             f"at once: somebody knows your password.")
    except Exception as exc:
        step_up.cancel(challenge)
        logger.exception("Could not send a step-up code: %s", exc)
        return json_error("The code could not be emailed. Try again later.", 503)
    return jsonify({"challenge_id": challenge, "masked_email": _mask_email(person["email"]),
                    "expires_in": install_approval.CODE_SECONDS})


@app.route("/admin/software/stepup/confirm", methods=["POST"])
@_require_it_admin
@_refusals
def admin_software_stepup_confirm():
    """Second half: the emailed code. Body (JSON): challenge_id, code."""
    body = request.get_json(silent=True) or {}
    person = _acting_person()
    if person["dept"] != "Information Technology (IT)":
        return json_error("IT Department access only", 403)
    user = person["id"].lower()
    step_up.check_locked(user)
    try:
        action = step_up.confirm(str(body.get("challenge_id") or ""), user, request.sso_user["sid"],
                                 str(body.get("code") or "").strip())
    except Refused as exc:
        if exc.status != 401:
            raise
        _note_failure(person, "wrong code")
        return json_error(str(exc), 400)  # the page takes 401 for signed out
    return jsonify({"message": _STEPS[action["do"]][1](action, person)})


@app.route("/admin/software/requests", methods=["GET"])
@_require_it_admin
@_refusals
def admin_software_requests():
    """Install requests, newest first, and whether the caller may approve."""
    person = _acting_person()
    return jsonify({"me": {"id": person["id"], "approver": person["approver"]},
                    "requests": approval_store.requests()})


@app.route("/admin/software/requests/<request_id>/<decision>", methods=["POST"])
@_require_it_admin
@_refusals
def admin_software_request_stop(request_id, decision):
    """Cancel one's own request, or reject another's (approvers). Neither can
    start anything, so no code is asked."""
    if decision not in ("cancel", "reject"):
        return json_error("Unknown action", 404)
    person, r = _acting_person(), approval_store.request(request_id)
    if not r:
        return json_error("Request not found", 404)
    if decision == "reject":
        _need_approver(person, r["requested_by"])
    note = clean_text((request.get_json(silent=True) or {}).get("note"), 300)
    status = "cancelled" if decision == "cancel" else "rejected"
    r = approval_store.decide_request(request_id, status, person["id"], person["name"], note)
    _mail_in_background(f"Install request {status}: {r['file_name']}",
                        [(f"{status.capitalize()} by", _person_text(person)), ("Requested by", _requester_text(r)),
                         ("Note", note)] + _request_rows(r), r["pcs"])
    return jsonify({"message": f"The request was {status}."})


@app.route("/admin/software/repo/<filename>/reject", methods=["POST"])
@_require_it_admin
@_refusals
def admin_software_file_reject(filename):
    """An approver turns down an uploaded installer; it stays locked."""
    person, f = _acting_person(), approval_store.file(_safe_filename(filename))
    if not f:
        return json_error("File not found", 404)
    _need_approver(person, f["uploaded_by"])
    approval_store.decide_file(f["name"], f["sha256"], False, person["id"], person["name"])
    _mail_in_background(f"Installer rejected: {f['name']}",
                        [("Rejected by", _person_text(person)), ("Uploaded by", _uploader_text(f))] + _file_rows(f))
    return jsonify({"message": f"'{f['name']}' was rejected and stays locked."})


# ── Query Installed Software on Remote PC ─────────────────────────────────

@app.route("/admin/computers/<computer_id>/installed-software", methods=["GET"])
@_require_it_admin
def admin_computer_installed_software(computer_id):
    """List installed programs on a remote computer, with install date,
    scope / privileges, account, services and autostart entries.

    Sources: machine-wide uninstall keys (64- and 32-bit), the uninstall keys
    of every user hive currently loaded (signed-in users), Store apps for all
    users, and the Windows Installer event log for who installed MSI products.
    Read-only: nothing on the PC is changed.
    """
    hostname = _resolve_dns_for_computer(computer_id)
    if not hostname:
        return json_error(f"Could not resolve DNS hostname for '{computer_id}'", 400)

    success, stdout, stderr = _execute_remote(hostname, _INSTALLED_SOFTWARE_SCRIPT, timeout=180)
    if not success:
        return json_error(f"Failed to query installed software: {stderr}", 500)

    try:
        text = (stdout or "").strip()
        data = _json.loads(text) if text[:1] in ("[", "{") else []
    except _json.JSONDecodeError:
        return json_error("Could not parse the installed software list returned by the PC.", 500)
    if isinstance(data, dict):
        data = [data]

    def _as_list(value):
        if not value:
            return []
        return value if isinstance(value, list) else [value]

    cleaned = []
    for item in data:
        if not isinstance(item, dict) or not item.get("name"):
            continue
        # PowerShell serialises an empty $(if ...) as {}: make those null
        item = {k: (None if v == {} else v) for k, v in item.items()}
        item["services"] = _as_list(item.get("services"))
        item["autoruns"] = _as_list(item.get("autoruns"))
        cleaned.append(item)
    return jsonify(cleaned)


_INSTALLED_SOFTWARE_SCRIPT = r"""
$ErrorActionPreference = 'SilentlyContinue'
$sidCache = @{}
function Get-AccountName([string]$sid) {
    if (-not $sid) { return $null }
    if (-not $sidCache.ContainsKey($sid)) {
        try { $sidCache[$sid] = (New-Object System.Security.Principal.SecurityIdentifier($sid)).Translate([System.Security.Principal.NTAccount]).Value }
        catch { $sidCache[$sid] = $sid }
    }
    $sidCache[$sid]
}
function Format-Date($d) {
    if (-not $d) { return $null }
    if ($d.TimeOfDay.Ticks -eq 0) { $d.ToString('yyyy-MM-dd') } else { $d.ToString('yyyy-MM-dd HH:mm') }
}
function Test-Inside([string]$text, [string]$loc) {
    $text -and $loc -and $text.IndexOf($loc, [StringComparison]::OrdinalIgnoreCase) -ge 0
}

# Who installed each MSI product, and when (newest event wins)
$msiEvents = @{}
Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'MsiInstaller'; Id = 1033, 11707 } -MaxEvents 4000 |
    ForEach-Object {
        $ev = $_
        $n = $null
        if ($ev.Id -eq 1033) {
            if ($ev.Properties.Count -gt 3 -and [string]$ev.Properties[3].Value -ne '0') { return }
            $n = [string]$ev.Properties[0].Value
        } elseif ([string]$ev.Properties[0].Value -match '^Product: (.+?) -- ') { $n = $Matches[1] }
        if ($n -and -not $msiEvents.ContainsKey($n)) {
            $msiEvents[$n] = @{ by = Get-AccountName ([string]$ev.UserId); at = $ev.TimeCreated }
        }
    }

$services = @(Get-CimInstance Win32_Service | Select-Object Name, DisplayName, StartName, State, StartMode, PathName)

$is64 = [Environment]::Is64BitOperatingSystem
$sources = @(
    @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall';             Scope = 'Machine'; Sid = $null; Arch = $(if ($is64) { '64-bit' } else { '32-bit' }) }
    @{ Path = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'; Scope = 'Machine'; Sid = $null; Arch = '32-bit' }
)
$runKeys = @(
    @{ Path = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run';             Account = 'All users' }
    @{ Path = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; Account = 'All users' }
)
# Loaded user hives only (signed-in users); offline profiles are never loaded
foreach ($hive in Get-ChildItem Registry::HKEY_USERS) {
    if ($hive.PSChildName -notmatch '^S-1-5-21-[\d-]+$') { continue }
    $sid = $hive.PSChildName
    $sources += @{ Path = "Registry::HKEY_USERS\$sid\Software\Microsoft\Windows\CurrentVersion\Uninstall";             Scope = 'User'; Sid = $sid; Arch = '' }
    $sources += @{ Path = "Registry::HKEY_USERS\$sid\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"; Scope = 'User'; Sid = $sid; Arch = '32-bit' }
    $runKeys += @{ Path = "Registry::HKEY_USERS\$sid\Software\Microsoft\Windows\CurrentVersion\Run"; Account = (Get-AccountName $sid) }
}
$autoruns = foreach ($rk in $runKeys) {
    $props = Get-ItemProperty $rk.Path
    if (-not $props) { continue }
    foreach ($prop in $props.PSObject.Properties) {
        if ($prop.Name -like 'PS*') { continue }
        [pscustomobject]@{ name = $prop.Name; command = [string]$prop.Value; account = $rk.Account }
    }
}

$results = New-Object System.Collections.Generic.List[object]
$seen = @{}
foreach ($src in $sources) {
    foreach ($k in Get-ChildItem $src.Path) {
        $p = Get-ItemProperty $k.PSPath
        if (-not $p.DisplayName) { continue }
        $name = [string]$p.DisplayName
        $account = if ($src.Scope -eq 'User') { Get-AccountName $src.Sid } else { 'All users' }
        $key = "$name|$($p.DisplayVersion)|$($src.Arch)|$account"
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true

        $loc = ([string]$p.InstallLocation).Trim().Trim('"').TrimEnd('\')
        # A drive root or shared folder would match every service, so ignore it
        $locUsable = $loc.Length -gt 3 -and $loc -notmatch '^[A-Za-z]:\\(Program Files( \(x86\))?|ProgramData|Windows|Users)$'

        $ev = $msiEvents[$name]
        $date = $null; $dateSource = $null
        if ([string]$p.InstallDate -match '^\d{8}$') {
            try { $date = [datetime]::ParseExact([string]$p.InstallDate, 'yyyyMMdd', $null); $dateSource = 'Registry' } catch {}
        }
        if ($ev -and (-not $date -or $ev.at.Date -eq $date)) { $date = $ev.at; $dateSource = 'Installer log' }
        if (-not $date -and $locUsable -and (Test-Path -LiteralPath $loc)) {
            $date = (Get-Item -LiteralPath $loc).CreationTime; $dateSource = 'Folder created'
        }

        $svc = @()
        $auto = @()
        if ($locUsable) {
            $svc = @($services | Where-Object { Test-Inside $_.PathName $loc } | ForEach-Object {
                [ordered]@{ name = $_.Name; displayName = $_.DisplayName; runAs = $_.StartName; state = [string]$_.State; startMode = [string]$_.StartMode }
            })
            $auto = @($autoruns | Where-Object { Test-Inside $_.command $loc })
        }

        $type = if ($p.ParentKeyName -or $p.ReleaseType -match 'Update|Hotfix') { 'Update' }
                elseif ($p.WindowsInstaller -eq 1) { 'MSI' } else { 'EXE' }

        $results.Add([ordered]@{
            name            = $name
            version         = [string]$p.DisplayVersion
            publisher       = [string]$p.Publisher
            installDate     = Format-Date $date
            dateSource      = $dateSource
            scope           = $src.Scope
            privilege       = $(if ($src.Scope -eq 'Machine') { 'Administrator' } else { 'Standard user' })
            account         = $account
            installedBy     = $(if ($src.Scope -eq 'User') { $account } elseif ($ev) { $ev.by })
            arch            = $src.Arch
            type            = $type
            sizeMB          = $(if ($p.EstimatedSize) { [math]::Round([double]$p.EstimatedSize / 1024, 1) })
            installLocation = $loc
            installSource   = ([string]$p.InstallSource).TrimEnd('\')
            uninstallString = [string]$p.UninstallString
            quietUninstall  = [string]$p.QuietUninstallString
            productCode     = $(if ($k.PSChildName -match '^\{[0-9A-Fa-f-]{36}\}$') { $k.PSChildName })
            registryKey     = $k.Name
            helpLink        = [string]$(if ($p.HelpLink) { $p.HelpLink } else { $p.URLInfoAbout })
            comments        = [string]$p.Comments
            systemComponent = ($p.SystemComponent -eq 1)
            canModify       = -not ($p.NoModify -eq 1)
            canRemove       = -not ($p.NoRemove -eq 1)
            services        = $svc
            autoruns        = $auto
        })
    }
}

# Store / MSIX apps for every user profile
try {
    Get-AppxPackage -AllUsers -ErrorAction Stop |
        Where-Object { -not $_.IsFramework -and -not $_.IsResourcePackage -and [string]$_.SignatureKind -ne 'System' } |
        ForEach-Object {
            $pkg = $_
            $users = @($pkg.PackageUserInformation | Where-Object { [string]$_.InstallState -eq 'Installed' } |
                ForEach-Object { if ($_.UserSecurityId.Username) { $_.UserSecurityId.Username } else { Get-AccountName $_.UserSecurityId.Sid } })
            $created = $null
            if ($pkg.InstallLocation -and (Test-Path -LiteralPath $pkg.InstallLocation)) { $created = (Get-Item -LiteralPath $pkg.InstallLocation).CreationTime }
            $results.Add([ordered]@{
                name            = $pkg.Name
                version         = [string]$pkg.Version
                publisher       = $(if ($pkg.Publisher -match 'CN=([^,]+)') { $Matches[1] } else { [string]$pkg.Publisher })
                installDate     = Format-Date $created
                dateSource      = $(if ($created) { 'Folder created' })
                scope           = 'Store'
                privilege       = 'Standard user'
                account         = $(if ($users.Count) { $users -join ', ' } else { 'Provisioned (no user)' })
                installedBy     = $null
                arch            = [string]$pkg.Architecture
                type            = "Store app ($($pkg.SignatureKind))"
                sizeMB          = $null
                installLocation = $pkg.InstallLocation
                installSource   = $null
                uninstallString = $null
                quietUninstall  = $null
                productCode     = $pkg.PackageFullName
                registryKey     = $null
                helpLink        = $null
                comments        = $null
                systemComponent = $false
                canModify       = $true
                canRemove       = -not $pkg.NonRemovable
                services        = @()
                autoruns        = @()
            })
        }
} catch {}

@($results | Sort-Object { $_.name }) | ConvertTo-Json -Depth 5 -Compress
"""


# ── Uninstall software from a user PC ─────────────────────────────────────

# Decides how to remove one uninstall entry silently. Returns exe + args, or
# an error when no silent method is known: running an unknown uninstaller
# would open a window nobody can see and hang.
_UNINSTALL_PLAN_PS = r"""
function Get-UninstallPlan($p, [string]$keyName, [bool]$isUser, [string]$extra) {
    $msiexec = "$env:WINDIR\System32\msiexec.exe"
    $cmd = ([string]$p.UninstallString).Trim()
    $quiet = ([string]$p.QuietUninstallString).Trim()
    $guid = '\{[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}\}'
    $msiArgs = if ($extra) { $extra } else { '/qn /norestart' }
    if ($cmd -match 'msiexec(\.exe)?"?\s+(.*)$') {
        $rest = $Matches[2]
        if ($rest -match '/package' -and $rest -match '/uninstall') { return @{ exe = $msiexec; args = "$rest $msiArgs"; kind = 'MSI patch' } }
        if ($rest -match $guid) { return @{ exe = $msiexec; args = "/x $($Matches[0]) $msiArgs"; kind = 'MSI' } }
    }
    if ($p.WindowsInstaller -eq 1 -and $keyName -match "^$guid$") { return @{ exe = $msiexec; args = "/x $keyName $msiArgs"; kind = 'MSI' } }

    $split = {
        param($line)
        if ($line -match '^"([^"]+)"\s*(.*)$') { return @($Matches[1], $Matches[2]) }
        if ($line -match '^(.+?\.exe)(?:\s+(.*))?$') { return @($Matches[1], [string]$Matches[2]) }
    }
    $parts = & $split $cmd
    if (-not $parts) { $parts = & $split $quiet }
    if (-not $parts) { return @{ error = 'This program has no uninstall command that can be run remotely.' } }
    $exe = $parts[0]; $args0 = $parts[1]
    if ($exe -notmatch '[\\/]') {
        $full = Join-Path "$env:WINDIR\System32" $exe
        if (Test-Path -LiteralPath $full) { $exe = $full }
    }
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { return @{ error = "Its uninstaller is missing from the PC: $exe" } }
    if ($extra) { return @{ exe = $exe; args = "$args0 $extra".Trim(); kind = 'Custom switches' } }

    $leaf = Split-Path $exe -Leaf
    if ($leaf -match '^unins\d+\.exe$') { return @{ exe = $exe; args = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART'; kind = 'Inno Setup' } }
    if ($leaf -eq 'OfficeClickToRun.exe') { return @{ exe = $exe; args = "$args0 DisplayLevel=False"; kind = 'Office' } }
    if ($leaf -eq 'OneDriveSetup.exe') { return @{ exe = $exe; args = $args0; kind = 'OneDrive' } }  # already silent
    if ($exe -like '*\AdODIS\V1\Installer.exe' -and $args0 -match '^-i uninstall ') { return @{ exe = $exe; args = ($args0 -replace '^-i uninstall ', '-i uninstall -q '); kind = 'Autodesk' } }
    if ($exe -like '*\Microsoft Visual Studio\Installer\setup.exe' -and $args0 -match '^uninstall ') { return @{ exe = $exe; args = "$args0 --quiet --norestart"; kind = 'Visual Studio' } }
    if ($args0 -match '--uninstall' -and $leaf -like '*setup.exe') { return @{ exe = $exe; args = "$args0 --force-uninstall"; kind = 'Chromium' } }

    $text = ''
    try {
        $fs = [IO.File]::Open($exe, 'Open', 'Read', 'ReadWrite')
        try {
            $buf = New-Object byte[] ([math]::Min($fs.Length, 4MB))
            $n = $fs.Read($buf, 0, $buf.Length)
            $text = [Text.Encoding]::GetEncoding(28591).GetString($buf, 0, $n)
        } finally { $fs.Dispose() }
    } catch {}
    if ($text.IndexOf('.wixburn', [StringComparison]::Ordinal) -ge 0) { return @{ exe = $exe; args = '/uninstall /quiet /norestart'; kind = 'WiX bundle' } }
    if ($text.IndexOf('NullsoftInst', [StringComparison]::Ordinal) -ge 0 -or $text.IndexOf('Nullsoft.NSIS', [StringComparison]::Ordinal) -ge 0) {
        return @{ exe = $exe; args = "$args0 /S".Trim(); kind = 'NSIS' }
    }
    if ($quiet) {
        $q = & $split $quiet
        if ($q) { return @{ exe = $q[0]; args = $q[1]; kind = 'Vendor silent command' } }
    }
    return @{ error = 'NEED_SWITCHES'; cmd = $cmd }
}
"""

# Runs as SYSTEM on the PC. __SPEC__ is base64 JSON, so nothing sent by the
# browser is ever parsed as PowerShell.
_UNINSTALL_SCRIPT = _UNINSTALL_PLAN_PS + r"""
$spec = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__SPEC__')) | ConvertFrom-Json
$limit = [int]$spec.limit
$r = [ordered]@{ state = 'error'; code = $null; note = $null; used = $null }
function Send-Result { [PSCustomObject]$r | ConvertTo-Json -Compress; exit 0 }
try {
    if ($spec.package) {
        $pkg = Get-AppxPackage -AllUsers | Where-Object { $_.PackageFullName -eq $spec.package } | Select-Object -First 1
        if (-not $pkg) { $r.state = 'absent'; Send-Result }
        if ($pkg.NonRemovable) { $r.note = 'Windows does not allow this app to be removed.'; Send-Result }
        # otherwise new users of the PC would get the app again
        Get-AppxProvisionedPackage -Online | Where-Object { $_.DisplayName -eq $pkg.Name } |
            ForEach-Object { Remove-AppxProvisionedPackage -Online -PackageName $_.PackageName -ErrorAction SilentlyContinue | Out-Null }
        if (Get-AppxPackage -AllUsers | Where-Object { $_.PackageFullName -eq $spec.package }) {
            Remove-AppxPackage -Package $spec.package -AllUsers -ErrorAction Stop
        }
        $left = Get-AppxPackage -AllUsers | Where-Object { $_.PackageFullName -eq $spec.package -and
            @($_.PackageUserInformation | Where-Object { [string]$_.InstallState -eq 'Installed' }).Count }
        if ($left) { $r.state = 'still' } else { $r.state = 'removed' }
        Send-Result
    }

    $path = "Registry::$($spec.key)"
    if (-not (Test-Path -LiteralPath $path)) { $r.state = 'absent'; Send-Result }
    $p = Get-ItemProperty -LiteralPath $path
    if ([string]$p.DisplayName -ne $spec.name) { $r.note = 'The software list is out of date. Reload it and try again.'; Send-Result }
    if ($p.NoRemove -eq 1) { $r.note = 'The vendor has marked this program as not removable.'; Send-Result }
    $isUser = $spec.key -match '^HKEY_USERS\\(S-1-5-21-[\d-]+)\\'
    $sid = if ($isUser) { $Matches[1] }
    $plan = Get-UninstallPlan $p (Split-Path $spec.key -Leaf) $isUser ([string]$spec.extra)
    if ($plan.error) {
        if ($plan.error -eq 'NEED_SWITCHES') { $r.state = 'need_switches'; $r.used = $plan.cmd } else { $r.note = $plan.error }
        Send-Result
    }
    $r.used = "$($plan.kind): $($plan.args)"
    $deadline = (Get-Date).AddSeconds($limit)

    if ($isUser) {
        # A user can edit these entries, so never run them with more rights
        # than that user has.
        $account = (New-Object Security.Principal.SecurityIdentifier($sid)).Translate([Security.Principal.NTAccount]).Value
        $id = 'SSO_Uninstall_' + [guid]::NewGuid().ToString('N')
        $a = @{ Execute = $plan.exe }
        if ($plan.args) { $a.Argument = $plan.args }
        $action = New-ScheduledTaskAction @a
        $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
        $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Seconds ($limit + 60))
        Register-ScheduledTask -TaskName $id -Action $action -Principal $principal -Settings $settings -Force -ErrorAction Stop | Out-Null
        try {
            Start-ScheduledTask -TaskName $id -ErrorAction Stop
            $started = Get-Date
            do {
                Start-Sleep -Seconds 2
                $res = (Get-ScheduledTaskInfo -TaskName $id).LastTaskResult
                $waiting = $res -eq 267009 -or $res -eq 267011 -or (Get-ScheduledTask -TaskName $id).State -eq 'Running'
                if ($res -eq 267011 -and ((Get-Date) - $started).TotalSeconds -gt 60) { $r.note = "$account must be signed in to the PC to remove this program."; break }
            } while ($waiting -and (Get-Date) -lt $deadline)
            if ($r.note) { Send-Result }
            if ($waiting) { Stop-ScheduledTask -TaskName $id -ErrorAction SilentlyContinue; $r.state = 'timeout'; Send-Result }
            $r.code = [int64]$res
        } finally { Unregister-ScheduledTask -TaskName $id -Confirm:$false -ErrorAction SilentlyContinue }
    } else {
        $a = @{ FilePath = $plan.exe; PassThru = $true; ErrorAction = 'Stop' }
        if ($plan.args) { $a.ArgumentList = $plan.args }
        $proc = Start-Process @a
        [void]$proc.Handle   # without this ExitCode is empty
        if (-not $proc.WaitForExit($limit * 1000)) {
            & "$env:WINDIR\System32\taskkill.exe" /PID $proc.Id /T /F | Out-Null
            $r.state = 'timeout'; Send-Result
        }
        $r.code = $proc.ExitCode
    }
    # Many uninstallers hand over to a copy of themselves and exit at once, so
    # only the entry disappearing proves the program is gone.
    $grace = if ($plan.kind -like 'MSI*') { 5 } else { 120 }
    $until = (Get-Date).AddSeconds($grace)
    while ((Test-Path -LiteralPath $path) -and (Get-Date) -lt $until) { Start-Sleep -Seconds 2 }
    $r.state = if (Test-Path -LiteralPath $path) { 'still' } else { 'removed' }
} catch { $r.state = 'error'; $r.note = "$_" }
Send-Result
"""

_UNINSTALL_KEY_RE = re.compile(
    r"(HKEY_LOCAL_MACHINE|HKEY_USERS\\S-1-5-21-[\d-]+)\\SOFTWARE\\(WOW6432Node\\)?"
    r"Microsoft\\Windows\\CurrentVersion\\Uninstall\\[^\\\r\n]{1,255}", re.IGNORECASE)
_APPX_NAME_RE = re.compile(r"[A-Za-z0-9.\-_~]{3,255}")


def _uninstall_on_pc(hostname: str, name: str, key: str = "", package: str = "",
                     extra: str = "", limit: int = _INSTALL_TIMEOUT):
    """Remove one program from a PC. Returns (ok, message, needs_switches)."""
    import base64
    short = _short_hostname(hostname)
    spec = {"name": name, "key": key, "package": package, "extra": extra, "limit": int(limit)}
    blob = base64.b64encode(_json.dumps(spec).encode("utf-8")).decode("ascii")
    ok, stdout, stderr = _execute_remote_as_system(
        hostname, _UNINSTALL_SCRIPT.replace("__SPEC__", blob), timeout=limit + 300)
    if not ok:
        return False, f"Could not run the uninstaller on {short}: {stderr or stdout}", False
    try:
        info = _json.loads(stdout[stdout.index("{"):])
    except ValueError:
        return False, f"No result came back from {short}. Reload the software list to see whether it was removed.", False

    state, code, used = info.get("state"), info.get("code"), info.get("used") or ""
    if state == "removed":
        return True, (f"'{name}' was removed from {short}"
                      + (" (a restart is needed to finish)" if code in (3010, 1641) else "")), False
    if state == "absent":
        return True, f"'{name}' is no longer installed on {short}", False
    if state == "need_switches":
        return False, (f"No silent way to remove '{name}' is known, so nothing was run. Enter the vendor's silent "
                       f"uninstall switches and try again. Its uninstall command is: {used}"), True
    if state == "timeout":
        return False, (f"The uninstaller was still running after {limit // 60} minutes and was stopped. It is "
                       f"probably waiting for input. Used {used}"), True
    if state == "still":
        if code in (3010, 1641):
            return True, f"'{name}' will be removed from {short} when it is restarted", False
        text = _INSTALL_CODE_TEXT.get(code)
        detail = f"exit code {code}{f' ({text})' if text else ''}. Used {used}" if code is not None else "no error was reported"
        return False, (f"'{name}' is still installed on {short}: {detail}. The program may be open, "
                       f"or protected by its own password."), True
    return False, f"'{name}' was not removed: {info.get('note') or 'unknown error'}", False


@app.route("/admin/computers/<computer_id>/uninstall-software", methods=["POST"])
@_require_it_admin
@_background_job
def admin_computer_uninstall_software(computer_id):
    """Silently uninstall one program from a user PC.

    Body (JSON), taken from the installed-software list:
        name        : str — program name
        registryKey : str — its uninstall registry key, or
        package     : str — full package name of a Store app
        silent_args : str — vendor's silent switches (optional)

    Refused for any machine outside the user-PC IP range.
    """
    body = request.get_json(silent=True) or {}
    name = str(body.get("name") or "").strip()
    key = str(body.get("registryKey") or "")
    package = str(body.get("package") or "").strip()
    extra = " ".join(str(body.get("silent_args") or "").split())
    if not name or bool(key) == bool(package):
        return json_error("name and either registryKey or package are required", 400)
    if key and not _UNINSTALL_KEY_RE.fullmatch(key):
        return json_error("That is not a valid uninstall entry", 400)
    if package and not _APPX_NAME_RE.fullmatch(package):
        return json_error("That is not a valid Store app", 400)

    hostname = _resolve_dns_for_computer(computer_id)
    if not hostname:
        return json_error(f"Could not resolve DNS hostname for '{computer_id}'", 400)
    blocked = _critical_pc_reason(hostname)
    if blocked:
        logger.warning("%s by %s", blocked, request.sso_user.get("User", "?"))
        return json_error(blocked, 403)

    ip = _resolve_ip(hostname)
    admin_user = request.sso_user.get("User", "?")
    logger.info("Software uninstall START: %r on %s (%s) by %s", name, computer_id, ip, admin_user)
    ok, message, needs_switches = _uninstall_on_pc(hostname, name, key, package, extra)
    logger.log(logging.INFO if ok else logging.ERROR, "Software uninstall %s: %r on %s (%s) by %s: %s",
               "SUCCESS" if ok else "FAILED", name, computer_id, ip, admin_user, message)
    if not ok:
        return jsonify({"error": message, "needs_switches": needs_switches}), 500
    return jsonify({"message": message, "hostname": hostname})


# ── Windows Update Scan & Install ─────────────────────────────────────────

_WU_RESULT_CODES = "@{0='NotStarted';1='InProgress';2='Succeeded';3='SucceededWithErrors';4='Failed';5='Aborted'}"

_WU_SCAN_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
try {
    $session  = New-Object -ComObject Microsoft.Update.Session
    $session.ClientApplicationID = 'SSO Admin Console'
    $searcher = $session.CreateUpdateSearcher()
    $found    = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
    $result = foreach ($u in $found.Updates) {
        $kb = @($u.KBArticleIDs | ForEach-Object { "KB$_" }) -join ','
        [PSCustomObject]@{
            KB           = if ($kb) { $kb } else { $u.Identity.UpdateID }
            Title        = $u.Title
            SizeMB       = [math]::Round([double]$u.MaxDownloadSize / 1MB, 1)
            Severity     = if ($u.MsrcSeverity) { $u.MsrcSeverity } else { 'Unspecified' }
            IsDownloaded = [bool]$u.IsDownloaded
            IsMandatory  = [bool]$u.IsMandatory
        }
    }
    ConvertTo-Json -InputObject @($result) -Depth 3 -Compress
} catch {
    Write-Output "Scan failed: $_"
    exit 1
}
"""


def _sanitize_update_ids(kb_ids):
    """Keep only well-formed KB numbers / update GUIDs (they are embedded in
    a PowerShell script). Accepts 'KB123', '123', 'KB1,KB2' and GUIDs."""
    import re
    out = []
    for raw in kb_ids if isinstance(kb_ids, list) else []:
        for part in str(raw).split(","):
            part = part.strip()
            if re.fullmatch(r"(?i)(KB)?\d{4,8}", part):
                out.append("KB" + re.sub(r"(?i)^KB", "", part))
            elif re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", part):
                out.append(part.lower())
    return sorted(set(out))


def _wu_install_script(kb_ids, auto_reboot: bool) -> str:
    """PowerShell (run as SYSTEM on the target) that downloads and installs
    pending updates via the WUA COM API. Empty kb_ids = all pending updates.
    Prints JSON {results: [...], reboot_required: bool}; exit 1 if every
    selected update failed."""
    ids = _sanitize_update_ids(kb_ids)
    id_list = ",".join(f"'{i}'" for i in ids)
    reboot = "$true" if auto_reboot else "$false"
    return f"""
$ErrorActionPreference = 'Stop'
try {{
    $wanted   = @({id_list})
    $codes    = {_WU_RESULT_CODES}
    $session  = New-Object -ComObject Microsoft.Update.Session
    $session.ClientApplicationID = 'SSO Admin Console'
    $searcher = $session.CreateUpdateSearcher()
    $found    = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
    $coll     = New-Object -ComObject Microsoft.Update.UpdateColl
    foreach ($u in $found.Updates) {{
        $ids = @($u.KBArticleIDs | ForEach-Object {{ "KB$_" }}) + @($u.Identity.UpdateID.ToLower())
        if ($wanted.Count -eq 0 -or @($ids | Where-Object {{ $wanted -contains $_ }}).Count -gt 0) {{
            if (-not $u.EulaAccepted) {{ $u.AcceptEula() }}
            [void]$coll.Add($u)
        }}
    }}
    if ($coll.Count -eq 0) {{
        Write-Output '{{"results":[],"reboot_required":false}}'
        exit 0
    }}
    $dl = $session.CreateUpdateDownloader()
    $dl.Updates = $coll
    [void]$dl.Download()
    $inst = $session.CreateUpdateInstaller()
    $inst.Updates = $coll
    $res = $inst.Install()
    $out = for ($i = 0; $i -lt $coll.Count; $i++) {{
        $u = $coll.Item($i)
        $r = $res.GetUpdateResult($i)
        [PSCustomObject]@{{
            KB      = (@($u.KBArticleIDs | ForEach-Object {{ "KB$_" }}) -join ',')
            Title   = $u.Title
            Result  = $codes[[int]$r.ResultCode]
            HResult = ('0x{{0:X8}}' -f $r.HResult)
        }}
    }}
    $out = @($out)
    $reboot = [bool]$res.RebootRequired
    if ($reboot -and {reboot}) {{
        & "$env:WINDIR\\System32\\shutdown.exe" /r /t 120 /c 'Windows Updates were installed by IT. This PC will restart in 2 minutes.'
    }}
    $json = [PSCustomObject]@{{ results = $out; reboot_required = $reboot }} | ConvertTo-Json -Depth 4 -Compress
    Write-Output $json
    $failed = @($out | Where-Object {{ $_.Result -in @('Failed', 'Aborted', 'NotStarted') }})
    if ($failed.Count -eq $out.Count) {{ exit 1 }}
}} catch {{
    Write-Output "Install failed: $_"
    exit 1
}}
"""


def _parse_wu_install_output(stdout: str) -> dict:
    text = (stdout or "").strip()
    i = text.find("{")
    if i < 0:
        return {"results": [], "reboot_required": False}
    try:
        data = _json.loads(text[i:])
    except _json.JSONDecodeError:
        return {"results": [], "reboot_required": False, "raw_output": text}
    results = data.get("results") or []
    if isinstance(results, dict):
        results = [results]
    return {"results": results, "reboot_required": bool(data.get("reboot_required"))}


@app.route("/admin/computers/<computer_id>/scan-updates", methods=["POST"])
@_require_it_admin
@_background_job
def admin_computer_scan_updates(computer_id):
    """Scan a remote computer for available Windows Updates.

    Uses the built-in Windows Update Agent COM API inside a SYSTEM scheduled
    task (Invoke-WUJob pattern) to avoid WUA access-denied issues over remote
    sessions; no PSWindowsUpdate module is required on the target.
    Returns list of available updates.
    """
    hostname = _resolve_dns_for_computer(computer_id)
    if not hostname:
        return json_error(f"Could not resolve DNS hostname for '{computer_id}'", 400)

    # Runs inside a SYSTEM scheduled task on the target (see
    # _execute_remote_as_system): WUA rejects remote-session callers.
    ps_script = _WU_SCAN_SCRIPT
    success, stdout, stderr = _execute_remote_as_system(hostname, ps_script, timeout=600)

    if not success:
        return json_error(f"Update scan failed on {_short_hostname(hostname)}: {stderr}", 500)

    try:
        data = _json.loads(stdout) if stdout.strip().startswith("[") or stdout.strip().startswith("{") else []
        if isinstance(data, dict):
            data = [data]
        return jsonify(data)
    except _json.JSONDecodeError:
        return jsonify([])


@app.route("/admin/computers/<computer_id>/install-updates", methods=["POST"])
@_require_it_admin
@_background_job
def admin_computer_install_updates(computer_id):
    """Install Windows Updates on a single remote computer.

    Body (JSON):
        kb_ids      : list[str] — specific KB IDs to install (empty = install all)
        auto_reboot : bool      — allow automatic reboot (default: false)
    """
    body = request.get_json(silent=True) or {}
    kb_ids = body.get("kb_ids", [])
    auto_reboot = bool(body.get("auto_reboot", False))

    hostname = _resolve_dns_for_computer(computer_id)
    if not hostname:
        return json_error(f"Could not resolve DNS hostname for '{computer_id}'", 400)

    blocked = _critical_pc_reason(hostname)
    if blocked:
        logger.warning("%s by %s", blocked, request.sso_user.get("User", "?"))
        return json_error(blocked, 403)

    ps_script = _wu_install_script(kb_ids, auto_reboot)
    # Updates can take a long time — allow up to an hour. Must run as a
    # local SYSTEM task: WUA refuses download/install from a WinRM session.
    success, stdout, stderr = _execute_remote_as_system(hostname, ps_script, timeout=3600)
    admin_user = request.sso_user.get("User", "?")

    if not success:
        logger.error("Update install FAILED on %s (%s): %s", computer_id, hostname, stderr)
        return json_error(f"Update installation failed on {_short_hostname(hostname)}: {stderr}", 500)

    logger.info("Update install OK on %s (%s) by %s", computer_id, hostname, admin_user)
    info = _parse_wu_install_output(stdout)
    results = info.get("results", [])
    short = _short_hostname(hostname)
    if not results:
        message = f"No matching updates to install on {short}"
    else:
        ok_n = sum(1 for r in results if str(r.get("Result", "")).startswith("Succeeded"))
        message = f"{ok_n} of {len(results)} update(s) installed on {short}"
        if info.get("reboot_required"):
            message += " — restart scheduled" if auto_reboot else " — a restart is required"
    return jsonify({
        "message": message,
        "hostname": hostname,
        "results": results,
        "reboot_required": bool(info.get("reboot_required")),
    })


@app.route("/admin/computers/bulk-install-updates", methods=["POST"])
@_require_it_admin
@_background_job
def admin_computers_bulk_install_updates():
    """Install Windows Updates on multiple computers.

    Body (JSON):
        computer_ids : list[str]
        kb_ids       : list[str] (optional — empty = install all)
        auto_reboot  : bool      (default: false)
    """
    body = request.get_json(silent=True) or {}
    computer_ids = body.get("computer_ids", [])
    kb_ids = body.get("kb_ids", [])
    auto_reboot = bool(body.get("auto_reboot", False))

    if not computer_ids or not isinstance(computer_ids, list):
        return json_error("computer_ids must be a non-empty list", 400)

    ps_script = _wu_install_script(kb_ids, auto_reboot)

    admin_user = request.sso_user.get("User", "?")
    success_ids = []
    failed_list = []

    for cid in computer_ids:
        hostname = _resolve_dns_for_computer(cid)
        if not hostname:
            failed_list.append({"id": cid, "error": "Could not resolve DNS hostname"})
            continue

        blocked = _critical_pc_reason(hostname)
        if blocked:
            failed_list.append({"id": cid, "error": blocked})
            logger.warning("%s by %s", blocked, request.sso_user.get("User", "?"))
            continue

        ok, stdout, stderr = _execute_remote_as_system(hostname, ps_script, timeout=3600)
        if ok:
            success_ids.append(cid)
            logger.info("Bulk update OK: %s (%s)", cid, _short_hostname(hostname))
        else:
            failed_list.append({"id": cid, "error": stderr or stdout or "Unknown error"})
            logger.warning("Bulk update FAIL: %s (%s): %s", cid, _short_hostname(hostname), stderr)

    logger.info("Bulk update complete: success=%d failed=%d by=%s",
                len(success_ids), len(failed_list), admin_user)
    return jsonify({"success": success_ids, "failed": failed_list})


@app.route("/admin/computers/<computer_id>/update-history", methods=["GET"])
@_require_it_admin
def admin_computer_update_history(computer_id):
    """Get recent Windows Update history from a remote computer."""
    hostname = _resolve_dns_for_computer(computer_id)
    if not hostname:
        return json_error(f"Could not resolve DNS hostname for '{computer_id}'", 400)

    ps_script = r"""
$ErrorActionPreference = 'Stop'
try {
    Import-Module PSWindowsUpdate -ErrorAction Stop
    $history = Get-WUHistory -MaxDate (Get-Date).AddDays(-90) -ErrorAction Stop |
        Select-Object -First 50 |
        ForEach-Object {
            [PSCustomObject]@{
                KB         = $_.KB
                Title      = $_.Title
                Date       = $_.Date.ToString('yyyy-MM-dd HH:mm')
                Result     = "$($_.Result)"
                Status     = "$($_.Status)"
            }
        }
    if ($history) {
        $history | ConvertTo-Json -Depth 3 -Compress
    } else {
        Write-Output '[]'
    }
} catch {
    # Fallback: use WMI for update history
    try {
        $session = New-Object -ComObject Microsoft.Update.Session
        $searcher = $session.CreateUpdateSearcher()
        $count = $searcher.GetTotalHistoryCount()
        $max = [Math]::Min($count, 50)
        $history = $searcher.QueryHistory(0, $max) | ForEach-Object {
            [PSCustomObject]@{
                KB     = if ($_.Title -match 'KB\d{4,8}') { $Matches[0] } else { '' }
                Title  = $_.Title
                Date   = [datetime]::SpecifyKind($_.Date, 'Utc').ToLocalTime().ToString('yyyy-MM-dd HH:mm')
                Result = switch ($_.ResultCode) {
                    0 { 'NotStarted' }
                    1 { 'InProgress' }
                    2 { 'Succeeded' }
                    3 { 'SucceededWithErrors' }
                    4 { 'Failed' }
                    5 { 'Aborted' }
                    default { 'Unknown' }
                }
            }
        }
        if ($history) {
            $history | ConvertTo-Json -Depth 3 -Compress
        } else {
            Write-Output '[]'
        }
    } catch {
        Write-Error "History query failed: $_"
        exit 1
    }
}
"""
    success, stdout, stderr = _execute_remote(hostname, ps_script, timeout=60)
    if not success:
        return json_error(f"Failed to get update history: {stderr}", 500)

    try:
        data = _json.loads(stdout) if stdout.strip().startswith("[") or stdout.strip().startswith("{") else []
        if isinstance(data, dict):
            data = [data]
        return jsonify(data)
    except _json.JSONDecodeError:
        return jsonify([])


# ---------------------------------------------------------------------------
#  Conference Room Booking module (self-contained blueprint + SQLite store)
# ---------------------------------------------------------------------------
from conference_booking import register_conference_routes

register_conference_routes(
    app=app,
    require_login_token=require_login_token,
    get_employee_directory=get_employee_directory,
    admin_department=DEPARTMENT_MAP.get("IT"),
)


# ---------------------------------------------------------------------------
#  IT Department Leave Management module (self-contained blueprint + SQLite store)
# ---------------------------------------------------------------------------
from leave_management import register_leave_routes

register_leave_routes(
    app=app,
    require_login_token=require_login_token,
    get_employee_directory=get_employee_directory,
    admin_department=DEPARTMENT_MAP.get("IT"),
)


if __name__ == "__main__":
    approval_store.recover()
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=settings.debug)


