# Graph Report - SSO  (2026-12-08)

## Corpus Check
- 92 files · ~128,541 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 23 file(s) not represented in the graph (top: .css 13, .db 3, (none) 2)

## Summary
- 790 nodes · 2164 edges · 28 communities (20 shown, 8 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 31 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `d7fd503d`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- react
- register_leave_routes
- ConferenceBookingPage.js
- Dashboard.js
- json_error
- ldap_connection
- conference_booking.py
- ldapcode.py
- LeaveManagementTestCase
- os
- first_attr
- token
- route
- App.js
- admin_send_reset_otp
- index.js
- manifest.json
- web-vitals
- package.json
- Modern UI Design Skill
- CLAUDE.md
- .claude/CLAUDE.md
- README.md

## God Nodes (most connected - your core abstractions)
1. `register_leave_routes()` - 65 edges
2. `json_error()` - 54 edges
3. `react` - 39 edges
4. `_connect()` - 38 edges
5. `ldap_connection()` - 28 edges
6. `require_it_admin()` - 28 edges
7. `LeaveManagementTestCase` - 26 edges
8. `ConferenceBookingPage()` - 24 edges
9. `lucide-react` - 23 edges
10. `_send_audit_email()` - 22 edges

## Surprising Connections (you probably didn't know these)
- `_load_employees()` --calls--> `get_employee_directory()`  [INFERRED]
  sso_be/leave_management.py → sso_be/ldapcode.py
- `_send_booking_email()` --calls--> `send_mail()`  [EXTRACTED]
  sso_be/conference_booking.py → sso_be/mail_config.py
- `_send_audit_email()` --calls--> `send_mail()`  [EXTRACTED]
  sso_be/ldapcode.py → sso_be/mail_config.py
- `_send()` --calls--> `send_mail()`  [EXTRACTED]
  sso_be/ldapcode.py → sso_be/mail_config.py
- `_send_otp_email()` --calls--> `send_mail()`  [EXTRACTED]
  sso_be/ldapcode.py → sso_be/mail_config.py

## Import Cycles
- 3-file cycle: `sso_fe/src/App.js -> sso_fe/src/Dashboard.js -> sso_fe/src/AppCard.js -> sso_fe/src/App.js`

## Communities (28 total, 8 thin omitted)

### Community 0 - "react"
Cohesion: 0.07
Nodes (64): leaveApi, SSO_API, ApprovalQueue(), ACTION_META, ApprovalTimeline(), fmtTime(), CalendarFilters(), SCOPE_OPTIONS (+56 more)

### Community 1 - "register_leave_routes"
Cohesion: 0.07
Nodes (75): calculate_leave_days(), _connect(), _find_employee_by_fragment(), _fmt_date_short(), get_config(), get_holidays_set(), get_roster_employee(), init_db() (+67 more)

### Community 2 - "ConferenceBookingPage.js"
Cohesion: 0.09
Nodes (56): lucide-react, conferenceApi, SSO_API, AvatarStack(), BookingCard(), BookingDetailsDrawer(), DrawerSkeleton(), formatAuditTime() (+48 more)

### Community 3 - "Dashboard.js"
Cohesion: 0.11
Nodes (17): docx, file-saver, xlsx, docx@^9.7.1, file-saver@^2.0.5, xlsx@^0.18.5, AppCard(), MenuButton() (+9 more)

### Community 4 - "json_error"
Cohesion: 0.07
Nodes (30): admin_computer_install_software(), admin_computer_install_updates(), admin_computer_installed_software(), admin_computer_scan_updates(), admin_computer_shutdown(), admin_computer_update_history(), admin_computers_bulk_install(), admin_computers_bulk_install_updates() (+22 more)

### Community 5 - "ldap_connection"
Cohesion: 0.08
Nodes (37): admin_add_user_to_group(), admin_bulk_action(), admin_create_user(), admin_delete_user(), admin_force_password_change(), admin_kick_session(), admin_modify_computer(), admin_modify_user() (+29 more)

### Community 6 - "conference_booking.py"
Cohesion: 0.11
Nodes (41): _build_email_html(), compute_status(), _connect(), find_conflicts(), _fmt_date_human(), _fmt_hhmm(), _fmt_time_human(), get_room() (+33 more)

### Community 7 - "ldapcode.py"
Cohesion: 0.07
Nodes (22): active_users(), add_security_headers(), admin_computers_ip_addresses(), _copy_installer_to_target(), get_active_users(), get_attendance_punch(), get_workspace_data(), _is_user_pc_ip() (+14 more)

### Community 8 - "LeaveManagementTestCase"
Cohesion: 0.12
Nodes (4): fake_get_employee_directory(), fake_require_login_token(), LeaveManagementTestCase, _today_plus()

### Community 9 - "os"
Cohesion: 0.10
Nodes (9): crawl_page(), discover_links_from_html(), get_useful_info_list(), _save_status(), _send(), _send(), get_access_token(), send_mail() (+1 more)

### Community 10 - "first_attr"
Cohesion: 0.09
Nodes (17): _ad_datetime_to_iso(), admin_export_csv(), admin_get_expiry_info(), admin_get_users(), admin_stats(), admin_user_detail(), decode_bytes(), department_name_from_dn() (+9 more)

### Community 11 - "token"
Cohesion: 0.13
Nodes (14): admin_computers_status(), admin_ldap_connection(), bind_as_user(), encode_token(), forgot_password_reset(), forgot_password_verify_otp(), invalid_login_token(), _load_saved_status() (+6 more)

### Community 12 - "route"
Cohesion: 0.08
Nodes (14): admin_list_groups(), default(), download_circular_file(), download_useful_info_file(), emp_data(), get_circulars_list(), get_circulars_provisions(), _get_visit_count() (+6 more)

### Community 13 - "App.js"
Cohesion: 0.14
Nodes (22): axios, jwt-decode, react, react-router-dom, axios@^1.8.4, jwt-decode@^4.0.0, react-router-dom@^7.4.0, AdminConsole() (+14 more)

### Community 14 - "admin_send_reset_otp"
Cohesion: 0.16
Nodes (8): admin_active_sessions(), admin_send_reset_otp(), _cleanup_expired_otps(), forgot_password_send_otp(), _generate_otp(), _lookup_user_email(), _mask_email(), _send_otp_email()

### Community 15 - "index.js"
Cohesion: 0.12
Nodes (15): bootstrap, @fontsource-variable/inter, @fontsource-variable/jetbrains-mono, @fontsource-variable/plus-jakarta-sans, primeicons, primereact, react-dom, bootstrap@^5.3.3 (+7 more)

### Community 17 - "manifest.json"
Cohesion: 0.25
Nodes (7): background_color, display, icons, name, short_name, start_url, theme_color

### Community 18 - "web-vitals"
Cohesion: 0.40
Nodes (3): web-vitals, web-vitals@^4.2.4, reportWebVitals()

### Community 19 - "package.json"
Cohesion: 0.04
Nodes (61): @emotion/react, @emotion/styled, jwt-encode, @material-ui/core, @material-ui/icons, mdbreact, @mui/icons-material, @mui/material (+53 more)

### Community 20 - "Modern UI Design Skill"
Cohesion: 0.50
Nodes (3): Core Design Rules, Modern UI Design Skill, Pre-Code Design Plan

## Knowledge Gaps
- **2 isolated node(s):** `react-app`, `react-app/jest`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 197 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `register_leave_routes()` connect `register_leave_routes` to `LeaveManagementTestCase`, `os`, `conference_booking.py`, `ldapcode.py`?**
  _High betweenness centrality (0.082) - this node is a cross-community bridge._
- **What connects `react-app`, `react-app/jest` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `react` be split into smaller, more focused modules?**
  _Cohesion score 0.06771905742393045 - nodes in this community are weakly interconnected._
- **Why does `react` connect `App.js` to `react`, `ConferenceBookingPage.js`, `Dashboard.js`, `index.js`, `package.json`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._
- **Should `register_leave_routes` be split into smaller, more focused modules?**
  _Cohesion score 0.06925624811803674 - nodes in this community are weakly interconnected._
- **Should `ConferenceBookingPage.js` be split into smaller, more focused modules?**
  _Cohesion score 0.09399585921325052 - nodes in this community are weakly interconnected._
- **Should `Dashboard.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11428571428571428 - nodes in this community are weakly interconnected._