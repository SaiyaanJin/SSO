# Graph Report - SSO  (2026-12-09)

## Corpus Check
- 82 files · ~100,528 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 19 file(s) not represented in the graph (top: .css 13, (none) 2, .bat 2)

## Summary
- 797 nodes · 2185 edges · 34 communities (25 shown, 9 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 31 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `f7482273`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- react
- register_leave_routes
- ConferenceBookingPage.js
- AdminConsole
- json_error
- ldap_connection
- conference_booking.py
- admin_computers_status
- LeaveManagementTestCase
- os
- first_attr
- forgot_password_reset
- route
- Dashboard.js
- ldapcode.py
- index.js
- App.js
- manifest.json
- web-vitals
- package.json
- Modern UI Design Skill
- CLAUDE.md
- .claude/CLAUDE.md
- README.md
- scripts
- extends
- AdminConsole.js
- _get_adsi_container

## God Nodes (most connected - your core abstractions)
1. `register_leave_routes()` - 65 edges
2. `json_error()` - 54 edges
3. `react` - 39 edges
4. `_connect()` - 38 edges
5. `ldap_connection()` - 28 edges
6. `require_it_admin()` - 28 edges
7. `LeaveManagementTestCase` - 26 edges
8. `ConferenceBookingPage()` - 25 edges
9. `lucide-react` - 23 edges
10. `_send_audit_email()` - 22 edges

## Surprising Connections (you probably didn't know these)
- `_load_employees()` --calls--> `get_employee_directory()`  [INFERRED]
  sso_be/leave_management.py → sso_be/ldapcode.py
- `_send_booking_email()` --calls--> `send_mail()`  [EXTRACTED]
  sso_be/conference_booking.py → sso_be/mail_config.py
- `_load_employees()` --calls--> `get_employee_directory()`  [INFERRED]
  sso_be/conference_booking.py → sso_be/ldapcode.py
- `create_booking()` --indirect_call--> `get_employee_directory()`  [INFERRED]
  sso_be/conference_booking.py → sso_be/ldapcode.py
- `update_booking()` --indirect_call--> `get_employee_directory()`  [INFERRED]
  sso_be/conference_booking.py → sso_be/ldapcode.py

## Import Cycles
- 3-file cycle: `sso_fe/src/App.js -> sso_fe/src/Dashboard.js -> sso_fe/src/AppCard.js -> sso_fe/src/App.js`

## Communities (34 total, 9 thin omitted)

### Community 0 - "react"
Cohesion: 0.07
Nodes (67): lucide-react, react, @testing-library/react, leaveApi, SSO_API, ApprovalQueue(), ACTION_META, ApprovalTimeline() (+59 more)

### Community 1 - "register_leave_routes"
Cohesion: 0.07
Nodes (75): calculate_leave_days(), _connect(), _find_employee_by_fragment(), _fmt_date_short(), get_config(), get_holidays_set(), get_roster_employee(), init_db() (+67 more)

### Community 2 - "ConferenceBookingPage.js"
Cohesion: 0.09
Nodes (55): conferenceApi, SSO_API, AvatarStack(), BookingCard(), BookingDetailsDrawer(), DrawerSkeleton(), formatAuditTime(), InfoRow() (+47 more)

### Community 3 - "AdminConsole"
Cohesion: 0.17
Nodes (12): docx, file-saver, jspdf, jspdf-autotable, xlsx, docx@^9.7.1, file-saver@^2.0.5, jspdf@^4.2.1 (+4 more)

### Community 4 - "json_error"
Cohesion: 0.06
Nodes (28): admin_computer_install_software(), admin_computer_install_updates(), admin_computer_installed_software(), admin_computer_scan_updates(), admin_computer_shutdown(), admin_computer_update_history(), admin_computers_bulk_install(), admin_computers_bulk_install_updates() (+20 more)

### Community 5 - "ldap_connection"
Cohesion: 0.12
Nodes (29): admin_add_user_to_group(), admin_bulk_action(), admin_create_user(), admin_delete_user(), admin_force_password_change(), admin_get_expiry_info(), admin_kick_session(), admin_list_groups() (+21 more)

### Community 6 - "conference_booking.py"
Cohesion: 0.11
Nodes (41): _build_email_html(), compute_status(), _connect(), find_conflicts(), _fmt_date_human(), _fmt_hhmm(), _fmt_time_human(), get_room() (+33 more)

### Community 7 - "admin_computers_status"
Cohesion: 0.12
Nodes (9): admin_computers_ip_addresses(), admin_computers_status(), admin_ldap_connection(), _is_user_pc_ip(), _load_saved_status(), _ping(), _probe_computer_status(), _resolve_ip() (+1 more)

### Community 8 - "LeaveManagementTestCase"
Cohesion: 0.12
Nodes (4): fake_get_employee_directory(), fake_require_login_token(), LeaveManagementTestCase, _today_plus()

### Community 9 - "os"
Cohesion: 0.11
Nodes (10): crawl_page(), discover_links_from_html(), get_circulars_list(), get_circulars_provisions(), get_useful_info_list(), _save_status(), _send(), _send() (+2 more)

### Community 10 - "first_attr"
Cohesion: 0.11
Nodes (15): _ad_datetime_to_iso(), admin_export_csv(), admin_get_users(), admin_stats(), admin_user_detail(), decode_bytes(), department_name_from_dn(), _filetime_to_iso() (+7 more)

### Community 11 - "forgot_password_reset"
Cohesion: 0.29
Nodes (3): forgot_password_reset(), _reset_password_adsi(), _validate_password_strength()

### Community 12 - "route"
Cohesion: 0.08
Nodes (21): active_users(), default(), download_circular_file(), download_useful_info_file(), emp_data(), get_attendance_punch(), _get_visit_count(), get_workspace_data() (+13 more)

### Community 13 - "Dashboard.js"
Cohesion: 0.16
Nodes (13): AppCard(), MenuButton(), mulberry32(), NightSky(), applications, ceilToMinute(), Dashboard(), { Document, Packer, Paragraph, Table, TableRow, TableCell, TextRun, WidthType, AlignmentType, HeadingLevel, BorderStyle } (+5 more)

### Community 14 - "ldapcode.py"
Cohesion: 0.07
Nodes (29): add_security_headers(), admin_active_sessions(), admin_send_reset_otp(), bind_as_user(), _cleanup_expired_otps(), decode_login_token(), encode_token(), forgot_password_send_otp() (+21 more)

### Community 15 - "index.js"
Cohesion: 0.15
Nodes (11): bootstrap, @fontsource-variable/inter, @fontsource-variable/jetbrains-mono, @fontsource-variable/plus-jakarta-sans, primeicons, bootstrap@^5.3.3, @fontsource-variable/inter@^5.3.0, @fontsource-variable/jetbrains-mono@^5.3.0 (+3 more)

### Community 16 - "App.js"
Cohesion: 0.23
Nodes (12): axios, react-router-dom, axios@^1.8.4, App(), PAGES_WITH_OWN_TOGGLE, CircularsPage(), ThemeContext, ThemeToggle() (+4 more)

### Community 17 - "manifest.json"
Cohesion: 0.25
Nodes (7): background_color, display, icons, name, short_name, start_url, theme_color

### Community 18 - "web-vitals"
Cohesion: 0.40
Nodes (3): web-vitals, web-vitals@^4.2.4, reportWebVitals()

### Community 19 - "package.json"
Cohesion: 0.05
Nodes (52): @emotion/react, @emotion/styled, jwt-encode, @material-ui/core, @material-ui/icons, mdbreact, @mui/icons-material, @mui/material (+44 more)

### Community 20 - "Modern UI Design Skill"
Cohesion: 0.50
Nodes (3): Core Design Rules, Modern UI Design Skill, Pre-Code Design Plan

### Community 29 - "scripts"
Cohesion: 0.40
Nodes (5): scripts, build, eject, start, test

### Community 30 - "extends"
Cohesion: 0.50
Nodes (4): react-app, react-app/jest, eslintConfig, extends

### Community 32 - "AdminConsole.js"
Cohesion: 0.15
Nodes (8): jwt-decode, primereact, react-dom, jwt-decode@^4.0.0, primereact@^10.9.3, react-dom@^19.0.0, DEPARTMENTS, EMPTY_FORM

### Community 33 - "_get_adsi_container"
Cohesion: 0.25
Nodes (6): _create_user_adsi(), _delete_user_adsi(), _get_adsi_container(), _modify_user_adsi(), _toggle_user_status_adsi(), _unlock_user_adsi()

## Knowledge Gaps
- **2 isolated node(s):** `react-app`, `react-app/jest`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 202 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `register_leave_routes()` connect `register_leave_routes` to `LeaveManagementTestCase`, `os`, `ldapcode.py`, `conference_booking.py`?**
  _High betweenness centrality (0.079) - this node is a cross-community bridge._
- **What connects `react-app`, `react-app/jest` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `react` be split into smaller, more focused modules?**
  _Cohesion score 0.07109106529209622 - nodes in this community are weakly interconnected._
- **Why does `react` connect `react` to `AdminConsole.js`, `ConferenceBookingPage.js`, `Dashboard.js`, `index.js`, `App.js`, `package.json`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._
- **Should `register_leave_routes` be split into smaller, more focused modules?**
  _Cohesion score 0.06925624811803674 - nodes in this community are weakly interconnected._
- **Should `ConferenceBookingPage.js` be split into smaller, more focused modules?**
  _Cohesion score 0.0937766410912191 - nodes in this community are weakly interconnected._
- **Should `json_error` be split into smaller, more focused modules?**
  _Cohesion score 0.05656565656565657 - nodes in this community are weakly interconnected._