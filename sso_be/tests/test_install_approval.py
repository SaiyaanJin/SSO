"""Two-person approval of installs. Active Directory, mail and the remote PCs
are stand-ins; records and installers live in a temporary folder."""

import io
import os
import re
import sys
import tempfile
import threading
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

for _name in ("SSO_LDAP_ADMIN_PASSWORD", "SSO_EMPLOYEE_API_KEY", "SSO_FRONTEND_SECRET",
              "SSO_LOGIN_TOKEN_SECRET", "SSO_FINAL_TOKEN_SECRET"):
    os.environ[_name] = "test-" + _name.lower()

os.environ["SSO_LDAP_URI"] = "ldap://127.0.0.1:1"  # never the real directory

import leave_management  # noqa: E402
# Importing ldapcode opens and seeds the leave database: never the live one
leave_management.DB_PATH = os.path.join(tempfile.mkdtemp(prefix="leave_test_"), "leave_management.db")

import ldap  # noqa: E402
import app_control  # noqa: E402
import install_approval  # noqa: E402
import ldapcode as app_module  # noqa: E402
import sessions  # noqa: E402

IT = "Information Technology (IT)"
# 1 and 2 are the approvers, 3 and 4 other IT admins, 5 is not in IT
PEOPLE = {str(n): ("OU=IT" if n < 5 else "OU=HR") for n in range(1, 6)}
PASSWORD = "right"


class _Now(threading.Thread):
    """Runs the background work at once, so a test sees its result."""

    def start(self):
        self.run()


class InstallApprovalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = os.path.join(tmp.name, "repo")
        self.store = install_approval.ApprovalStore(os.path.join(tmp.name, "a.db"))
        self.mails = []
        self.installed = []
        self.ips = {"pc-1.erldc.net": "10.3.101.60", "pc-2.erldc.net": "10.3.101.61", "srv.erldc.net": "10.3.100.5"}
        self.checks = {"virus": {"ok": True, "text": "No virus found"},
                       "signature": {"ok": True, "text": "Signed by Test", "product": "App", "version": "1"}}

        def search(_base, _scope, text, _attrs):
            user = re.search(r"=([^@]+)@", text).group(1).lower()
            return [(f"CN=Person {user},{PEOPLE[user]},DC=x",
                     {"sAMAccountName": [user.encode()], "cn": [f"Person {user}".encode()],
                      "mail": [f"ad-{user}@example.com".encode()]})] if user in PEOPLE else []

        def bind(_user, password):
            if password != PASSWORD:
                raise ldap.INVALID_CREDENTIALS()
            return mock.Mock()

        def install(host, _src, name, sha256, args):
            self.installed.append((host, name, sha256, args))
            return True, "done"

        fake_threading = mock.Mock(wraps=app_module.threading)
        fake_threading.Thread = _Now
        for name, value in (
                ("threading", fake_threading), ("SOFTWARE_REPO_DIR", self.repo), ("approval_store", self.store),
                ("step_up", install_approval.StepUp()), ("_checking_files", set()),
                ("_install_approvers", {"1": "one@pinned", "2": "two@pinned"}),
                ("session_store", sessions.SessionStore(os.path.join(tmp.name, "s.db"), 3600)),
                ("admin_ldap_connection", lambda: mock.Mock(search_s=search)), ("bind_as_user", bind),
                ("send_mail", lambda **mail: self.mails.append(mail)), ("_install_on_pc", install),
                ("_resolve_dns_for_computer", lambda cid: cid.rstrip("$").lower() + ".erldc.net"
                 if cid.rstrip("$").lower() + ".erldc.net" in self.ips else ""),
                ("_resolve_ip", lambda host: self.ips.get(host)), ("_load_saved_status", lambda: None)):
            patcher = mock.patch.object(app_module, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch.object(install_approval, "check_file", self.check)
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch.object(install_approval, "CODE_COOLDOWN_SECONDS", 0)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = app_module.app.test_client()
        self.tokens = {}

    def check(self, path, _allow_unsigned):
        ok = all(c["ok"] for c in self.checks.values())
        return install_approval._read_hash(path), ok, self.checks

    # helpers
    def call(self, user, method, path, body=None, **kwargs):
        if user not in self.tokens:
            dept = IT if user != "5" else "HR"
            session, _ = app_module.session_store.create(
                user, {"Department": dept, "Person_Name": f"Person {user}", "Email": ""})
            self.tokens[user] = app_module.make_session_token(session)
        if body is not None:
            kwargs["json"] = body
        return self.client.open(path, method=method, headers={"Token": self.tokens[user]}, **kwargs)

    def upload(self, user="3", name="app.exe", data=b"installer"):
        return self.call(user, "POST", "/admin/software/upload", data={"file": (io.BytesIO(data), name)},
                         content_type="multipart/form-data")

    def code(self):
        mail = next(m for m in reversed(self.mails) if "Your code" in m["subject"])
        return re.search(r">(\d{6})</p>", mail["body"]).group(1), mail["to"]

    def ask(self, user, body, password=PASSWORD):
        return self.call(user, "POST", "/admin/software/stepup", {**body, "password": password})

    def step(self, user, body):
        started = self.ask(user, body)
        if started.status_code != 200:
            return started
        return self.call(user, "POST", "/admin/software/stepup/confirm",
                         {"challenge_id": started.json["challenge_id"], "code": self.code()[0]})

    def approve_file(self, user="1", name="app.exe"):
        return self.step(user, {"action": "approve-file", "filename": name, "sha256": self.store.file(name)["sha256"]})

    def ask_install(self, user="3", pcs=("PC-1$", "PC-2$"), name="app.exe"):
        return {"action": "install", "filename": name, "computer_ids": list(pcs), "reason": "needed",
                "silent_args": "/S"}

    def ready(self):
        """An approved installer and one open request of user 3."""
        self.assertEqual(self.upload().status_code, 200)
        self.assertEqual(self.approve_file().status_code, 200)
        self.assertEqual(self.step("3", self.ask_install()).status_code, 200)
        return self.store.requests()[0]

    # tests
    def test_whole_way(self):
        r = self.ready()
        self.assertEqual(self.installed, [])  # nothing before the second person
        done = self.step("2", {"action": "approve-install", "request_id": r["id"]})
        self.assertEqual(done.status_code, 200, done.json)
        self.assertEqual([(i[0], i[1], i[3]) for i in self.installed],
                         [("pc-1.erldc.net", "app.exe", "/S"), ("pc-2.erldc.net", "app.exe", "/S")])
        self.assertEqual(self.installed[0][2], self.store.file("app.exe")["sha256"])
        self.assertEqual(self.store.request(r["id"])["status"], "done")
        final = self.mails[-1]
        self.assertIn("Installation finished", final["subject"])
        self.assertEqual(final["to"], [app_module.AUDIT_EMAIL])
        for text in ("Person 3", "Person 2", "PC-1", "10.3.101.60", "Signed by Test", "IST", "needed"):
            self.assertIn(text, final["body"])

    def test_old_install_addresses_are_gone(self):
        for path in ("/admin/computers/PC-1$/install-software", "/admin/computers/bulk-install"):
            self.assertIn(self.call("1", "POST", path, {"filename": "app.exe", "computer_ids": ["PC-1$"]}).status_code,
                          (404, 405))

    def test_locked_until_approved(self):
        self.upload()
        self.assertEqual(self.ask("3", self.ask_install()).status_code, 403)
        self.assertEqual(self.approve_file("4").status_code, 403)  # in IT, but not an approver
        self.assertEqual(self.ask("3", self.ask_install()).status_code, 403)

    def test_nobody_approves_their_own(self):
        self.upload("1")
        self.assertEqual(self.approve_file("1").status_code, 403)
        self.assertEqual(self.approve_file("2").status_code, 200)
        self.assertEqual(self.step("1", self.ask_install()).status_code, 200)
        r = self.store.requests()[0]
        self.assertEqual(self.step("1", {"action": "approve-install", "request_id": r["id"]}).status_code, 403)
        with self.assertRaises(install_approval.Refused):  # also when the check above is passed by
            self.store.decide_request(r["id"], "running", "1", "Person 1")
        self.assertEqual(self.installed, [])

    def test_password_and_code(self):
        self.upload()
        body = {"action": "approve-file", "filename": "app.exe", "sha256": self.store.file("app.exe")["sha256"]}
        before = len(self.mails)
        for wrong in ("wrong", ""):
            self.assertEqual(self.ask("1", body, wrong).status_code, 400)
        self.assertEqual(len(self.mails), before)  # no code without the password
        started = self.ask("1", body).json
        code, to = self.code()
        self.assertEqual(to, ["one@pinned"])  # not the address in Active Directory
        confirm = "/admin/software/stepup/confirm"
        answer = {"challenge_id": started["challenge_id"], "code": code}
        self.assertEqual(self.call("2", "POST", confirm, answer).status_code, 410)  # another person
        wrong = "000000" if code != "000000" else "111111"
        self.assertEqual(self.call("1", "POST", confirm, {**answer, "code": wrong}).status_code, 400)
        self.assertEqual(self.call("1", "POST", confirm, answer).status_code, 200)
        self.assertEqual(self.call("1", "POST", confirm, answer).status_code, 410)  # works once

    def test_code_of_another_login_is_refused(self):
        self.upload()
        started = self.ask("1", {"action": "approve-file", "filename": "app.exe",
                                 "sha256": self.store.file("app.exe")["sha256"]}).json
        del self.tokens["1"]  # signs in again: a new session
        self.assertEqual(self.call("1", "POST", "/admin/software/stepup/confirm",
                                   {"challenge_id": started["challenge_id"], "code": self.code()[0]}).status_code, 410)

    def test_locks_after_wrong_tries(self):
        self.upload()
        body = {"action": "approve-file", "filename": "app.exe", "sha256": self.store.file("app.exe")["sha256"]}
        for _ in range(5):
            self.assertEqual(self.ask("1", body, "wrong").status_code, 400)
        self.assertEqual(self.ask("1", body).status_code, 429)
        self.assertEqual(len([m for m in self.mails if "locked" in m["subject"]]), 1)

    def test_servers_are_refused(self):
        self.upload()
        self.approve_file()
        self.assertEqual(self.ask("3", self.ask_install(pcs=["PC-1$", "SRV$"])).status_code, 403)

    def test_pc_that_moved_out_of_range_is_skipped(self):
        r = self.ready()
        self.ips["pc-1.erldc.net"] = "10.3.100.9"
        self.step("1", {"action": "approve-install", "request_id": r["id"]})
        self.assertEqual([i[0] for i in self.installed], ["pc-2.erldc.net"])
        self.assertEqual([x["ok"] for x in self.store.request(r["id"])["results"]], [False, True])

    def test_changed_file_locks_again(self):
        r = self.ready()
        with open(os.path.join(self.repo, "app.exe"), "wb") as f:
            f.write(b"something else entirely")
        self.call("3", "GET", "/admin/software/repo")
        self.assertEqual(self.store.file("app.exe")["status"], "pending")
        self.assertEqual(self.step("1", {"action": "approve-install", "request_id": r["id"]}).status_code, 409)
        self.assertEqual(self.installed, [])

    def test_upload_never_replaces(self):
        self.upload()
        self.assertEqual(self.upload(data=b"other").status_code, 409)
        self.assertEqual(self.upload(name="APP.EXE", data=b"other").status_code, 409)
        self.assertEqual(os.listdir(self.repo), ["app.exe"])

    def test_approval_runs_once_and_expires(self):
        r = self.ready()
        self.step("1", {"action": "approve-install", "request_id": r["id"]})
        self.assertEqual(self.step("2", {"action": "approve-install", "request_id": r["id"]}).status_code, 409)
        self.assertEqual(len(self.installed), 2)
        self.step("3", self.ask_install())
        new = self.store.requests()[0]
        with mock.patch.object(install_approval, "REQUEST_SECONDS", -1):
            self.assertEqual(self.step("1", {"action": "approve-install", "request_id": new["id"]}).status_code, 409)

    def test_refused_file_cannot_be_approved(self):
        self.checks["signature"] = {"ok": False, "text": "Not signed by any publisher"}
        self.upload()
        self.assertEqual(self.store.file("app.exe")["status"], "refused")
        self.assertEqual(self.approve_file().status_code, 409)
        self.assertTrue(any("REFUSED" in m["subject"] for m in self.mails))

    def test_cancel_and_reject(self):
        r = self.ready()
        path = f"/admin/software/requests/{r['id']}/"
        self.assertEqual(self.call("4", "POST", path + "cancel", {}).status_code, 409)
        self.assertEqual(self.call("4", "POST", path + "reject", {}).status_code, 403)
        self.assertEqual(self.call("2", "POST", path + "reject", {"note": "no"}).status_code, 200)
        self.assertEqual(self.step("1", {"action": "approve-install", "request_id": r["id"]}).status_code, 409)

    def test_delete_is_refused_while_requested(self):
        r = self.ready()
        self.assertEqual(self.call("3", "DELETE", "/admin/software/repo/app.exe").status_code, 409)
        self.call("3", "POST", f"/admin/software/requests/{r['id']}/cancel", {})
        self.assertEqual(self.call("3", "DELETE", "/admin/software/repo/app.exe").status_code, 200)
        self.assertEqual(os.listdir(self.repo), [])

    def test_other_departments_stay_out(self):
        self.assertEqual(self.upload("5").status_code, 403)
        self.assertEqual(self.ask("5", self.ask_install()).status_code, 403)
        self.assertEqual(self.call("5", "GET", "/admin/software/requests").status_code, 403)

    def test_mail_escapes_text(self):
        self.upload()
        self.approve_file()
        self.step("3", {**self.ask_install(), "reason": "<img src=x>"})
        self.assertNotIn("<img", self.mails[-1]["body"])
        self.assertIn("&lt;img", self.mails[-1]["body"])

    def test_no_approvers_means_no_approval(self):
        self.upload()
        with mock.patch.object(app_module, "_install_approvers", {}):
            self.assertEqual(self.approve_file("1").status_code, 403)

    def test_parse_approvers(self):
        self.assertEqual(install_approval.parse_approvers(" 12=a@b , 13=,x"), {"12": "a@b"})

    def test_restart_marks_running_as_interrupted(self):
        r = self.ready()
        self.store.decide_request(r["id"], "running", "1", "Person 1")
        self.store.recover()
        self.assertEqual(self.store.request(r["id"])["status"], "interrupted")

    def test_remote_script_checks_the_fingerprint(self):
        self.assertFalse(INSTALL_ON_PC("pc", "x", "x.exe", "'; evil")[0])
        sent = {}

        def run(_host, script, timeout):
            sent["script"] = script
            return True, '{"code":0}', ""

        with tempfile.TemporaryDirectory() as tmp:
            src = os.path.join(tmp, "a.msi")
            open(src, "wb").close()
            with mock.patch.object(app_module, "_winrm_preflight", lambda h: None), \
                    mock.patch.object(app_module, "_copy_installer_to_target") as copy, \
                    mock.patch.object(app_module, "_execute_remote_as_system", run):
                copy.return_value = (True, None)
                self.assertTrue(INSTALL_ON_PC("pc-1.erldc.net", src, "a.msi", "ab" * 32)[0])
        folder = copy.call_args[0][3]
        self.assertTrue(folder.startswith("Windows\\SSO_Install\\"))
        self.assertLess(sent["script"].index("ab" * 32), sent["script"].index("Start-Process"))
        self.assertIn(f"$file = 'C:\\{folder}\\a.msi'", sent["script"])


INSTALL_ON_PC = app_module._install_on_pc


class AppControlTests(unittest.TestCase):
    """app_control.py: never a server, never a policy that blocks."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.remote = mock.Mock(return_value=(True, "active now", ""))
        ips = {"pc-1.erldc.net": "10.3.101.60", "srv.erldc.net": "10.3.100.5"}
        self.xml = os.path.join(tmp.name, "p.xml")
        binary = os.path.join(tmp.name, "p.cip")
        with open(binary, "wb") as f:
            f.write(b"policy")
        for target, name, value in (
                (app_control, "XML", self.xml), (app_control, "BINARY", binary), (app_control, "OUT", tmp.name),
                (app_module, "_execute_remote", self.remote), (app_module, "_resolve_ip", ips.get),
                (app_module, "_resolve_dns_for_computer", lambda n: n.lower() + ".erldc.net")):
            patcher = mock.patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def policy(self, option):
        with open(self.xml, "w", encoding="utf-8") as f:
            f.write(f"<Option>{option}</Option>")

    def test_servers_are_refused(self):
        self.policy("Enabled:Audit Mode")
        for command in ("audit", "status", "report", "remove"):
            self.assertEqual(app_control.run(command, ["SRV"]), 1)
        self.remote.assert_not_called()
        self.assertEqual(app_control.run("audit", ["PC-1"]), 0)
        self.assertEqual(self.remote.call_args[0][0], "pc-1.erldc.net")

    def test_blocking_policy_is_refused(self):
        self.policy("Enabled:UMCI")
        with self.assertRaises(SystemExit):
            app_control.run("audit", ["PC-1"])
        self.remote.assert_not_called()


if __name__ == "__main__":
    unittest.main()
