"""Tests for the IT Department Leave Management module.

Uses stdlib ``unittest`` + Flask's built-in test client (no new dependency).
The blueprint is registered with fake ``require_login_token`` /
``get_employee_directory`` implementations, mirroring exactly how
``ldapcode.py`` wires in the real ones — no real LDAP/AD/network access is
needed to exercise the workflow, authorization, validation and calendar
logic.
"""

import datetime as dt
import json
import os
import shutil
import sys
import tempfile
import unittest
from functools import wraps

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from flask import Flask, jsonify, request  # noqa: E402

import leave_management  # noqa: E402


EMPLOYEES = [
    {"Name": "Tapobrata Paul", "Emp_id": "60059", "Mail": "paul.tapobrata@example.com",
     "Department": "Information Technology (IT)", "Designation": "Ch Mgr"},
    {"Name": "A B Sengupta", "Emp_id": "50033", "Mail": "sengupta.ab@example.com",
     "Department": "Logistics", "Designation": "DGM"},
    {"Name": "Alice Employee", "Emp_id": "111", "Mail": "alice@example.com",
     "Department": "Information Technology (IT)", "Designation": "Dy Mgr"},
    {"Name": "Bob Employee", "Emp_id": "222", "Mail": "bob@example.com",
     "Department": "Information Technology (IT)", "Designation": "Dy Mgr"},
    {"Name": "Carol Other", "Emp_id": "333", "Mail": "carol@example.com",
     "Department": "Human Resource (HR)", "Designation": "Mgr"},
]


def fake_get_employee_directory():
    return EMPLOYEES


def fake_require_login_token(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        raw = request.headers.get("X-Test-User")
        if not raw:
            resp = jsonify({"error": "Missing token"})
            resp.status_code = 401
            return resp
        request.sso_user = json.loads(raw)
        return view(*args, **kwargs)
    return wrapper


def _today_plus(days):
    return (dt.date.today() + dt.timedelta(days=days)).isoformat()


class LeaveManagementTestCase(unittest.TestCase):
    def setUp(self):
        self._tmpdir = tempfile.mkdtemp(prefix="leave_test_")
        leave_management.DATA_DIR = self._tmpdir
        leave_management.DB_PATH = os.path.join(self._tmpdir, "leave_management.db")
        leave_management.ATTACH_DIR = os.path.join(self._tmpdir, "leave_attachments")
        os.makedirs(leave_management.ATTACH_DIR, exist_ok=True)

        # Never hit the network in tests: email dispatch is fire-and-forget
        # from a background thread in production, so a no-op here just keeps
        # test runs quiet and fast.
        self._orig_send_mail = leave_management.send_mail
        leave_management.send_mail = lambda **kwargs: True

        self.app = Flask(__name__)
        self.app.testing = True
        leave_management.register_leave_routes(
            app=self.app,
            require_login_token=fake_require_login_token,
            get_employee_directory=fake_get_employee_directory,
            admin_department="Information Technology (IT)",
        )
        self.client = self.app.test_client()

        types = self._get("/leave/leave-types", "111").get_json()
        self.type_by_code = {t["code"]: t["id"] for t in types}

    def tearDown(self):
        leave_management.send_mail = self._orig_send_mail
        shutil.rmtree(self._tmpdir, ignore_errors=True)

    # -- helpers ----------------------------------------------------

    def _headers(self, emp_id):
        emp = next((e for e in EMPLOYEES if e["Emp_id"] == emp_id), None)
        payload = {
            "Login": True,
            "User": emp_id,
            "Department": emp["Department"] if emp else "",
            "Person_Name": emp["Name"] if emp else "",
            "Email": emp["Mail"] if emp else "",
        }
        return {"X-Test-User": json.dumps(payload)}

    def _get(self, path, emp_id):
        return self.client.get(path, headers=self._headers(emp_id))

    def _post(self, path, emp_id, body=None):
        return self.client.post(path, headers=self._headers(emp_id), json=body or {})

    def _apply(self, emp_id, from_offset=10, to_offset=12, leave_code="CL", day_type="FULL"):
        return self._post("/leave/applications", emp_id, {
            "leave_type_id": self.type_by_code[leave_code],
            "from_date": _today_plus(from_offset),
            "to_date": _today_plus(to_offset),
            "day_type": day_type,
            "reason": "Personal work",
            "contact_number": "9999999999",
        })

    # -- roster gate --------------------------------------------------

    def test_non_roster_user_denied(self):
        resp = self._get("/leave/me", "333")  # Carol, HR dept
        self.assertEqual(resp.status_code, 403)

    def test_non_roster_user_denied_on_applications_list_too(self):
        resp = self._get("/leave/applications", "333")
        self.assertEqual(resp.status_code, 403)

    def test_non_roster_user_sees_holidays_but_no_leave(self):
        self.assertEqual(self._get("/leave/holidays", "333").status_code, 200)
        self.assertEqual(self._get("/leave/calendar?from=2027-01-01&to=2027-12-31", "333").status_code, 403)
        self.assertEqual(self._post("/leave/holidays", "333", {"holiday_date": "2027-01-01", "name": "X"}).status_code, 403)
        self.assertEqual(self.client.get("/leave/holidays").status_code, 401)

    def test_it_employee_allowed_and_hierarchy_correct(self):
        resp = self._get("/leave/me", "111")  # Alice
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["role"], "EMPLOYEE")
        self.assertEqual(data["reporting_officer"]["employee_id"], "60059")
        self.assertEqual(data["reviewing_officer"]["employee_id"], "50033")

    def test_hod_matched_despite_ad_department_mismatch(self):
        # A B Sengupta's AD department is "Logistics", not IT — the roster
        # must still recognize him as HOD via name-fragment seeding.
        resp = self._get("/leave/me", "50033")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["role"], "HOD")

    def test_failed_directory_lookup_keeps_roster(self):
        def unavailable():
            raise RuntimeError("LDAP down")

        def roster():
            conn = leave_management._connect()
            try:
                return leave_management.list_roster(conn, active_only=False)
            finally:
                conn.close()

        before = roster()
        for directory in (unavailable, lambda: [], lambda: [EMPLOYEES[-1]]):
            leave_management._seed_roster(directory, "Information Technology (IT)")
            self.assertEqual(roster(), before)
        self.assertEqual(self._get("/leave/me", "111").status_code, 200)

    def test_employee_who_left_it_is_deactivated(self):
        remaining = [e for e in EMPLOYEES if e["Emp_id"] != "222"]
        leave_management._seed_roster(lambda: remaining, "Information Technology (IT)")
        self.assertEqual(self._get("/leave/me", "222").status_code, 403)
        self.assertEqual(self._get("/leave/me", "111").status_code, 200)

    # -- workflow -------------------------------------------------------

    def test_normal_employee_three_stage_workflow(self):
        resp = self._apply("111")
        self.assertEqual(resp.status_code, 201, resp.get_json())
        app_data = resp.get_json()
        self.assertEqual(app_data["status"], "PENDING_REPORTING_OFFICER")
        app_id = app_data["id"]

        # Someone who is neither the owner nor the current approver cannot act.
        resp = self._post(f"/leave/applications/{app_id}/approve", "222")
        self.assertEqual(resp.status_code, 403)

        resp = self._post(f"/leave/applications/{app_id}/approve", "60059")  # Tapobrata
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "PENDING_HOD_APPROVAL")

        resp = self._post(f"/leave/applications/{app_id}/approve", "50033")  # Sengupta
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "APPROVED")

    def test_reporting_officer_two_stage_workflow(self):
        resp = self._apply("60059")  # Tapobrata applies for himself
        self.assertEqual(resp.status_code, 201, resp.get_json())
        app_data = resp.get_json()
        self.assertEqual(app_data["status"], "PENDING_HOD_APPROVAL")
        self.assertEqual(app_data["current_approver_id"], "50033")

        resp = self._post(f"/leave/applications/{app_data['id']}/approve", "50033")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "APPROVED")

    def test_hod_self_certifies_immediately(self):
        resp = self._apply("50033")  # Sengupta applies for himself
        self.assertEqual(resp.status_code, 201, resp.get_json())
        self.assertEqual(resp.get_json()["status"], "APPROVED")

    def test_reject_requires_remarks(self):
        resp = self._apply("111")
        app_id = resp.get_json()["id"]
        resp = self._post(f"/leave/applications/{app_id}/reject", "60059", {})
        self.assertEqual(resp.status_code, 400)
        resp = self._post(f"/leave/applications/{app_id}/reject", "60059", {"remarks": "Insufficient balance"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "REJECTED_BY_REPORTING_OFFICER")

    def test_reject_by_hod(self):
        resp = self._apply("111")
        app_id = resp.get_json()["id"]
        self._post(f"/leave/applications/{app_id}/approve", "60059")
        resp = self._post(f"/leave/applications/{app_id}/reject", "50033", {"remarks": "Critical project week"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "REJECTED_BY_HOD")

    def test_return_for_correction_and_resubmit(self):
        resp = self._apply("111")
        app_id = resp.get_json()["id"]
        resp = self._post(f"/leave/applications/{app_id}/return", "60059", {"remarks": "Please add contact number"})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "RETURNED")

        resp = self.client.put(f"/leave/applications/{app_id}", headers=self._headers("111"), json={
            "leave_type_id": self.type_by_code["CL"],
            "from_date": _today_plus(10), "to_date": _today_plus(12), "day_type": "FULL",
            "reason": "Personal work", "contact_number": "9876543210",
        })
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "PENDING_REPORTING_OFFICER")

    # -- validation -------------------------------------------------

    def test_half_day_requires_single_date(self):
        resp = self._post("/leave/applications", "111", {
            "leave_type_id": self.type_by_code["CL"],
            "from_date": _today_plus(5), "to_date": _today_plus(6), "day_type": "FIRST_HALF",
            "reason": "Personal errand",
        })
        self.assertEqual(resp.status_code, 400)

    def test_overlap_detection_with_human_readable_message(self):
        resp = self._apply("111", from_offset=20, to_offset=22)
        self.assertEqual(resp.status_code, 201)
        resp = self._apply("111", from_offset=21, to_offset=23)
        self.assertEqual(resp.status_code, 409)
        self.assertIn("already have", resp.get_json()["error"])
        self.assertIn("conflicts", resp.get_json())

    def test_from_date_after_to_date_rejected(self):
        resp = self._post("/leave/applications", "111", {
            "leave_type_id": self.type_by_code["CL"],
            "from_date": _today_plus(10), "to_date": _today_plus(5), "day_type": "FULL",
            "reason": "Bad dates",
        })
        self.assertEqual(resp.status_code, 400)

    # -- withdraw / cancel -------------------------------------------------

    def test_withdraw_while_pending(self):
        resp = self._apply("111")
        app_id = resp.get_json()["id"]
        resp = self._post(f"/leave/applications/{app_id}/withdraw", "111")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "WITHDRAWN")

    def test_cancel_after_approval_for_future_leave(self):
        resp = self._apply("111", from_offset=15, to_offset=16)
        app_id = resp.get_json()["id"]
        self._post(f"/leave/applications/{app_id}/approve", "60059")
        self._post(f"/leave/applications/{app_id}/approve", "50033")
        resp = self._post(f"/leave/applications/{app_id}/withdraw", "111")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get_json()["status"], "CANCELLED")

    # -- authorization / security -------------------------------------------------

    def test_owner_cannot_approve_own_application(self):
        resp = self._apply("111")
        app_id = resp.get_json()["id"]
        resp = self._post(f"/leave/applications/{app_id}/approve", "111")
        self.assertEqual(resp.status_code, 403)

    def test_forged_approver_cannot_act(self):
        resp = self._apply("111")
        app_id = resp.get_json()["id"]
        # Bob is on the roster but is not Alice's reporting officer.
        resp = self._post(f"/leave/applications/{app_id}/approve", "222")
        self.assertEqual(resp.status_code, 403)

    def test_employee_scope_is_forced_regardless_of_requested_scope(self):
        self._apply("111")
        self._apply("222", from_offset=30, to_offset=31)
        resp = self._get("/leave/applications?scope=department", "111")
        self.assertEqual(resp.status_code, 200)
        rows = resp.get_json()
        # Even though "department" scope was requested, a plain employee only
        # ever sees their own applications.
        self.assertTrue(all(r["employee"]["employee_id"] == "111" for r in rows))

    # -- calendar -------------------------------------------------

    def test_calendar_shows_multiple_employees_with_distinct_colors(self):
        r1 = self._apply("111", from_offset=40, to_offset=41)
        r2 = self._apply("222", from_offset=40, to_offset=41)
        for app_id, ro in ((r1.get_json()["id"], "60059"), (r2.get_json()["id"], "60059")):
            self._post(f"/leave/applications/{app_id}/approve", ro)
        for app_id in (r1.get_json()["id"], r2.get_json()["id"]):
            self._post(f"/leave/applications/{app_id}/approve", "50033")

        resp = self._get(f"/leave/calendar?from={_today_plus(39)}&to={_today_plus(42)}", "111")
        self.assertEqual(resp.status_code, 200)
        events = resp.get_json()["events"]
        colors = {e["employee_id"]: e["employee_color"] for e in events}
        self.assertEqual(len(colors), 2)
        self.assertNotEqual(colors["111"], colors["222"])


if __name__ == "__main__":
    unittest.main()
