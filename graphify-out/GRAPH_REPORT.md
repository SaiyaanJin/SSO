# Graph Report - SSO  (2026-12-08)

## Corpus Check
- 92 files · ~128,517 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 23 file(s) not represented in the graph (top: .css 13, .db 3, (none) 2)

## Summary
- 789 nodes · 2163 edges · 32 communities (22 shown, 10 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 31 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `cb263cd3`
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
- admin_reset_password
- route
- App.js
- admin_send_reset_otp
- admin_stats
- manifest.json
- web-vitals
- package.json
- Modern UI Design Skill
- CLAUDE.md
- .claude/CLAUDE.md
- README.md
- browserslist
- add_security_headers
- extends
- xlsx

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
- `cancel_booking()` --indirect_call--> `get_employee_directory()`  [INFERRED]
  sso_be/conference_booking.py → sso_be/ldapcode.py
- `create_booking()` --indirect_call--> `get_employee_directory()`  [INFERRED]
  sso_be/conference_booking.py → sso_be/ldapcode.py
- `_load_employees()` --calls--> `get_employee_directory()`  [INFERRED]
  sso_be/conference_booking.py → sso_be/ldapcode.py
- `resend_notification()` --indirect_call--> `get_employee_directory()`  [INFERRED]
  sso_be/conference_booking.py → sso_be/ldapcode.py

## Import Cycles
- 3-file cycle: `sso_fe/src/App.js -> sso_fe/src/Dashboard.js -> sso_fe/src/AppCard.js -> sso_fe/src/App.js`

## Communities (32 total, 10 thin omitted)

### Community 0 - "react"
Cohesion: 0.07
Nodes (68): lucide-react, primereact, react, @testing-library/react, leaveApi, SSO_API, ApprovalQueue(), ACTION_META (+60 more)

### Community 1 - "register_leave_routes"
Cohesion: 0.07
Nodes (75): calculate_leave_days(), _connect(), _find_employee_by_fragment(), _fmt_date_short(), get_config(), get_holidays_set(), get_roster_employee(), init_db() (+67 more)

### Community 2 - "ConferenceBookingPage.js"
Cohesion: 0.09
Nodes (55): conferenceApi, SSO_API, AvatarStack(), BookingCard(), BookingDetailsDrawer(), DrawerSkeleton(), formatAuditTime(), InfoRow() (+47 more)

### Community 3 - "Dashboard.js"
Cohesion: 0.12
Nodes (19): jwt-decode, jwt-decode@^4.0.0, AppCard(), MenuButton(), mulberry32(), NightSky(), ThemeContext, ThemeToggle() (+11 more)

### Community 4 - "json_error"
Cohesion: 0.07
Nodes (32): admin_computer_install_software(), admin_computer_install_updates(), admin_computer_installed_software(), admin_computer_scan_updates(), admin_computer_shutdown(), admin_computer_update_history(), admin_computers_bulk_install(), admin_computers_bulk_install_updates() (+24 more)

### Community 5 - "ldap_connection"
Cohesion: 0.08
Nodes (36): admin_add_user_to_group(), admin_bulk_action(), admin_create_user(), admin_delete_user(), admin_force_password_change(), admin_kick_session(), admin_modify_computer(), admin_modify_user() (+28 more)

### Community 6 - "conference_booking.py"
Cohesion: 0.11
Nodes (41): _build_email_html(), compute_status(), _connect(), find_conflicts(), _fmt_date_human(), _fmt_hhmm(), _fmt_time_human(), get_room() (+33 more)

### Community 7 - "ldapcode.py"
Cohesion: 0.08
Nodes (15): admin_computers_status(), _get_visit_count(), _is_user_pc_ip(), _load_saved_status(), _parse_first_punch(), _ping(), _probe_computer_status(), _ps_single_quote() (+7 more)

### Community 8 - "LeaveManagementTestCase"
Cohesion: 0.12
Nodes (4): fake_get_employee_directory(), fake_require_login_token(), LeaveManagementTestCase, _today_plus()

### Community 9 - "os"
Cohesion: 0.10
Nodes (9): crawl_page(), discover_links_from_html(), get_useful_info_list(), _save_status(), _send(), _send(), get_access_token(), send_mail() (+1 more)

### Community 10 - "first_attr"
Cohesion: 0.12
Nodes (20): _ad_datetime_to_iso(), admin_computers_ip_addresses(), admin_export_csv(), admin_get_expiry_info(), admin_user_detail(), decode_bytes(), department_name_from_dn(), encode_token() (+12 more)

### Community 11 - "admin_reset_password"
Cohesion: 0.22
Nodes (5): admin_ldap_connection(), bind_as_user(), forgot_password_reset(), reset_password(), _validate_password_strength()

### Community 12 - "route"
Cohesion: 0.08
Nodes (19): active_users(), admin_list_groups(), default(), download_circular_file(), download_useful_info_file(), emp_data(), get_active_users(), get_attendance_punch() (+11 more)

### Community 13 - "App.js"
Cohesion: 0.13
Nodes (17): axios, @fontsource-variable/plus-jakarta-sans, react-dom, react-router-dom, axios@^1.8.4, @fontsource-variable/plus-jakarta-sans@^5.3.0, react-dom@^19.0.0, AdminConsole() (+9 more)

### Community 14 - "admin_send_reset_otp"
Cohesion: 0.13
Nodes (10): admin_active_sessions(), admin_send_reset_otp(), _cleanup_expired_otps(), forgot_password_send_otp(), forgot_password_verify_otp(), _generate_otp(), _lookup_user_email(), _mask_email() (+2 more)

### Community 15 - "admin_stats"
Cohesion: 0.21
Nodes (4): admin_get_users(), admin_stats(), password_expiry(), _TTLCache

### Community 17 - "manifest.json"
Cohesion: 0.25
Nodes (7): background_color, display, icons, name, short_name, start_url, theme_color

### Community 18 - "web-vitals"
Cohesion: 0.40
Nodes (3): web-vitals, web-vitals@^4.2.4, reportWebVitals()

### Community 19 - "package.json"
Cohesion: 0.04
Nodes (67): bootstrap, docx, @emotion/react, @emotion/styled, file-saver, @fontsource-variable/inter, @fontsource-variable/jetbrains-mono, jwt-encode (+59 more)

### Community 20 - "Modern UI Design Skill"
Cohesion: 0.50
Nodes (3): Core Design Rules, Modern UI Design Skill, Pre-Code Design Plan

### Community 30 - "browserslist"
Cohesion: 0.67
Nodes (3): browserslist, development, production

### Community 33 - "extends"
Cohesion: 0.50
Nodes (4): react-app, react-app/jest, eslintConfig, extends

## Knowledge Gaps
- **2 isolated node(s):** `react-app`, `react-app/jest`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 196 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `register_leave_routes()` connect `register_leave_routes` to `LeaveManagementTestCase`, `os`, `conference_booking.py`, `ldapcode.py`?**
  _High betweenness centrality (0.082) - this node is a cross-community bridge._
- **What connects `react-app`, `react-app/jest` to the rest of the system?**
  _2 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `react` be split into smaller, more focused modules?**
  _Cohesion score 0.070271407532085 - nodes in this community are weakly interconnected._
- **Why does `react` connect `react` to `Dashboard.js`, `ConferenceBookingPage.js`, `package.json`, `App.js`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._
- **Should `register_leave_routes` be split into smaller, more focused modules?**
  _Cohesion score 0.06925624811803674 - nodes in this community are weakly interconnected._
- **Should `ConferenceBookingPage.js` be split into smaller, more focused modules?**
  _Cohesion score 0.0937766410912191 - nodes in this community are weakly interconnected._
- **Should `Dashboard.js` be split into smaller, more focused modules?**
  _Cohesion score 0.11965811965811966 - nodes in this community are weakly interconnected._