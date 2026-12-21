"""Login sessions, refresh tokens and /verify. Active Directory is replaced by
stand-ins and the sessions live in a temporary database."""

import os
import sys
import tempfile
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

for _name in ("SSO_LDAP_ADMIN_PASSWORD", "SSO_EMPLOYEE_API_KEY", "SSO_FRONTEND_SECRET",
              "SSO_LOGIN_TOKEN_SECRET", "SSO_FINAL_TOKEN_SECRET"):
    os.environ[_name] = "test-" + _name.lower()
os.environ["SSO_SESSION_HOURS"] = "1"
os.environ["SSO_APP_ORIGINS"] = "https://sso.erldc.in"

import jwt  # noqa: E402
os.environ["SSO_LDAP_URI"] = "ldap://127.0.0.1:1"  # never the real directory

import leave_management  # noqa: E402
# Importing ldapcode opens and seeds the leave database: never the live one
leave_management.DB_PATH = os.path.join(tempfile.mkdtemp(prefix="leave_test_"), "leave_management.db")

import ldap  # noqa: E402
import ldapcode as app_module  # noqa: E402
import sessions  # noqa: E402

SITE = {"Origin": "https://sso.erldc.in"}
IT_DN = "CN=Test User,OU=IT,DC=erldc,DC=net"
CLAIMS = {"Department": "Information Technology (IT)", "Person_Name": "Test User", "Email": "t@example.com"}


class SessionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.now = time.time()
        # Only the session store and the refresh route see the moved clock
        self.clock = mock.Mock(wraps=time)
        self.clock.time.side_effect = lambda: self.now
        store = sessions.SessionStore(os.path.join(self.tmp.name, "s.db"), 3600)
        self.account = mock.Mock(return_value=dict(CLAIMS))
        for target, name, value in (
                (sessions, "time", self.clock), (app_module, "time", self.clock),
                (app_module, "session_store", store),
                (app_module, "bind_as_user", mock.Mock()),
                (app_module, "search_user", lambda conn, user: (IT_DN, {"cn": [b"Test User"], "mail": [b"t@example.com"]})),
                (app_module, "_current_account_claims", self.account)):
            patcher = mock.patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.store = store
        self.client = app_module.app.test_client()

    def login(self, client=None, user="111"):
        signed = jwt.encode({"username": user, "password": "x"}, app_module.settings.frontend_secret, "HS256")
        res = (client or self.client).post("/token", json={"headers": {"token": signed}}, headers=SITE,
                                           base_url="https://sso.erldc.in:5000")
        return res.get_json()["Token"], res

    def refresh(self, active=True, client=None, headers=SITE):
        return (client or self.client).post("/token/refresh", json={"active": active}, headers=headers,
                                            base_url="https://sso.erldc.in:5000")

    def cookie(self):
        return self.client.get_cookie("sso_refresh", domain="sso.erldc.in", path="/token")

    def status(self, token, path="/me"):
        return self.client.get(path, headers={"Token": token}).status_code

    def exp(self, token):
        return jwt.decode(token, options={"verify_signature": False})["exp"]

    def test_login_lasts_one_hour_and_cookie_is_protected(self):
        token, res = self.login()
        self.assertAlmostEqual(self.exp(token), self.now + 3600, delta=2)
        self.assertEqual(self.status(token), 200)
        cookie = res.headers["Set-Cookie"]
        for part in ("HttpOnly", "Secure", "SameSite=Strict", "Path=/token"):
            self.assertIn(part, cookie)
        self.assertNotIn(self.cookie().value, res.get_data(as_text=True))
        with open(self.store.path, "rb") as f:
            self.assertNotIn(self.cookie().value.encode(), f.read())

    def test_idle_session_ends(self):
        token, _ = self.login()
        self.now += 3601
        self.assertEqual(self.status(token), 401)
        self.assertEqual(self.refresh().status_code, 401)

    def test_active_user_is_never_signed_out(self):
        self.login()
        for _ in range(60):  # 30 hours
            self.now += 1800
            res = self.refresh()
            self.assertEqual(res.status_code, 200)
            self.assertEqual(self.store.get(jwt.decode(
                res.get_json()["Token"], options={"verify_signature": False})["sid"])["username"], "111")

    def test_refresh_without_activity_does_not_extend(self):
        token, _ = self.login()
        self.now += 3000
        res = self.refresh(active=False)
        self.assertEqual(self.exp(res.get_json()["Token"]), self.exp(token))
        self.now += 700
        self.assertEqual(self.refresh(active=False).status_code, 401)

    def test_refresh_token_changes_and_reuse_ends_session(self):
        token, _ = self.login()
        first = self.cookie().value
        self.refresh()
        self.assertNotEqual(first, self.cookie().value)
        thief = app_module.app.test_client()
        thief.set_cookie("sso_refresh", first, domain="sso.erldc.in", path="/token")
        self.now += sessions.REUSE_GRACE_SECONDS + 5
        self.assertEqual(self.refresh(client=thief).status_code, 401)
        self.assertEqual(self.refresh().status_code, 401)  # the whole session is gone
        self.assertEqual(self.status(token), 401)

    def test_two_tabs_refreshing_together_both_work(self):
        self.login()
        other_tab = app_module.app.test_client()
        other_tab.set_cookie("sso_refresh", self.cookie().value, domain="sso.erldc.in", path="/token")
        self.assertEqual(self.refresh().status_code, 200)
        self.assertEqual(self.refresh(client=other_tab).status_code, 200)
        self.now += 600
        self.assertEqual(self.refresh().status_code, 200)
        self.assertEqual(self.refresh(client=other_tab).status_code, 200)

    def test_refresh_only_from_own_site(self):
        self.login()
        self.assertEqual(self.refresh(headers={"Origin": "https://other.erldc.in"}).status_code, 403)
        ok = self.client.options("/token/refresh", headers={**SITE, "Access-Control-Request-Method": "POST"})
        self.assertEqual(ok.headers.get("Access-Control-Allow-Credentials"), "true")
        self.assertEqual(ok.headers.get("Access-Control-Allow-Origin"), "https://sso.erldc.in")
        bad = self.client.options("/token/refresh", headers={"Origin": "https://evil.example",
                                                             "Access-Control-Request-Method": "POST"})
        self.assertNotIn("Access-Control-Allow-Credentials", bad.headers)

    def test_other_apps_keep_working_with_their_first_token(self):
        token, _ = self.login()
        for _ in range(6):  # three hours in another app; its token is an hour old at most
            self.now += 1800
            res = self.client.get("/verify", headers={"Token": token})
            self.assertEqual(res.status_code, 200)
            final = jwt.decode(res.get_json()["Final_Token"], app_module.settings.final_token_secret,
                               algorithms=["HS256"], options={"verify_iat": False})
            self.assertEqual((final["Login"], final["User"]), (True, "111"))
        self.assertEqual(self.refresh(active=False).status_code, 200)
        self.now += 3601
        self.assertEqual(self.client.get("/verify", headers={"Token": token}).status_code, 401)

    def test_logout_ends_every_session_at_once(self):
        token, _ = self.login()
        pc2 = app_module.app.test_client()
        token2, _ = self.login(pc2)
        other, _ = self.login(app_module.app.test_client(), user="222")
        self.client.post("/logout", json={"headers": {"token": token}}, headers=SITE)
        for path in ("/me", "/verify", "/admin/jobs/x", "/admin/active-sessions"):
            self.assertEqual(self.status(token, path), 401, path)
            self.assertEqual(self.status(token2, path), 401, path)
        self.assertEqual(self.refresh().status_code, 401)
        self.assertEqual(self.status(other), 200)
        new, _ = self.login()  # signing in again must not revive the old token
        self.assertEqual((self.status(new), self.status(token)), (200, 401))

    def test_forged_tokens_are_refused(self):
        token, _ = self.login(user="222")
        sid = jwt.decode(token, options={"verify_signature": False})["sid"]
        for extra in ({}, {"sid": "made-up"}, {"sid": sid}):
            forged = jwt.encode({"Login": True, "User": "111", "Department": CLAIMS["Department"],
                                 "exp": int(time.time()) + 3000, **extra},
                                app_module.settings.login_token_secret, "HS256")
            for path in ("/me", "/verify", "/admin/jobs/x", "/admin/active-sessions"):
                self.assertEqual(self.status(forged, path), 401, (extra, path))

    def test_account_is_checked_again(self):
        self.login()
        self.now += 100
        self.refresh()
        self.account.assert_not_called()
        self.now += 300
        self.account.return_value = {**CLAIMS, "Department": "Logistics"}
        token = self.refresh().get_json()["Token"]
        self.assertEqual(self.status(token, "/admin/active-sessions"), 403)  # no longer IT
        self.now += 301
        self.account.side_effect = ldap.SERVER_DOWN()
        self.assertEqual(self.refresh().status_code, 200)  # AD down: nobody is thrown out
        self.account.side_effect = None
        self.account.return_value = None  # disabled
        self.assertEqual(self.refresh().status_code, 401)
        self.assertEqual(self.status(token), 401)

    def test_active_users_and_kick(self):
        admin, _ = self.login()
        token, _ = self.login(app_module.app.test_client(), user="222")
        listed = self.client.get("/admin/active-sessions", headers={"Token": admin}).get_json()
        self.assertEqual({s["username"] for s in listed["sessions"]}, {"111", "222"})
        with mock.patch.object(app_module, "_send_audit_email"):
            self.client.post("/admin/active-sessions/222/kick", headers={"Token": admin}, json={})
        self.assertEqual((self.status(token), self.status(admin)), (401, 200))

    def test_sessions_survive_a_restart(self):
        token, _ = self.login()
        with mock.patch.object(app_module, "session_store", sessions.SessionStore(self.store.path, 3600)):
            self.assertEqual(self.status(token), 200)


class AccountCheckTests(unittest.TestCase):
    def check(self, created=None, **attrs):
        record = {"cn": [b"T"], "userAccountControl": [b"512"], "accountExpires": [b"9223372036854775807"],
                  "pwdLastSet": [b"133000000000000000"]}
        record.update({k: [str(v).encode()] for k, v in attrs.items()})
        conn = mock.Mock()
        conn.search_s.return_value = [(IT_DN, record)]
        with mock.patch.object(app_module, "admin_ldap_connection", return_value=conn):
            return app_module._current_account_claims("111", created or time.time())

    def test_account_states(self):
        filetime = lambda t: int((t + 11_644_473_600) * 10_000_000)  # noqa: E731
        now = time.time()
        self.assertEqual(self.check()["Department"], CLAIMS["Department"])
        self.assertIsNone(self.check(userAccountControl=514))
        self.assertIsNone(self.check(accountExpires=filetime(now - 10)))
        self.assertIsNotNone(self.check(accountExpires=filetime(now + 9999)))
        self.assertIsNotNone(self.check(accountExpires=0))
        self.assertIsNone(self.check(created=now - 1000, pwdLastSet=filetime(now)))


if __name__ == "__main__":
    unittest.main()
