# Security hardening — operator notes

Full audit report: see the "NHIT BMS — Security Audit" document. This file is the short version
for whoever deploys the API.

## What changed in the code (no framework or schema change)

- **Sessions**: short-lived access JWT (15 min, HS256 only, `iss`/`aud`/`sub`/`typ` checked) +
  rotating refresh token in an HttpOnly `__Host-bms_rt` cookie. Re-use of an old refresh token
  revokes the session. Logout, password change, admin password reset, role/status change and
  deactivation end sessions immediately. Role and status are read from MySQL on every request.
  Storage re-uses `users.session_id` / `users.session_expires_at` (no migration).
- **Access control**: user administration is Super Admin only (`USER_ADMIN_ROLES`); approve /
  reject / archive require BMC or Super Admin; approval columns cannot be set through generic save
  endpoints; approved bridges can only be deleted by a Super Admin; point-cloud write/delete APIs
  require sign-in (delete: BMC / Super Admin).
- **Input / files**: URL ids validated centrally (blocks `..%2F` traversal), uploads verified by
  magic bytes, SVG rejected, signatures and report downloads not public, zip-bomb limits, presign
  limited to application prefixes, 5 MB default JSON limit (64 MB only for point-cloud saves).
- **HTTP**: CSP with `frame-ancestors`, HSTS (HTTPS only), Permissions-Policy, no `X-Powered-By`,
  method allow-list, production 5xx bodies scrubbed, timeouts, graceful SIGTERM shutdown, rate limits.
- **Logging**: JSON security audit events (`kind":"security_audit"`) on stdout → CloudWatch.

## Environment variables to set in AWS Secrets Manager / task definition

| Variable | Value |
| --- | --- |
| `JWT_SECRET` | 64+ random hex chars (rotate — see report) |
| `CORS_ORIGIN` | exact production frontend origin(s), comma separated |
| `REFRESH_COOKIE_SAMESITE` | `Lax` if the frontend is on *.nhitbms.com, otherwise leave unset (`None`) |
| `MYSQL_USER` / `MYSQL_PASSWORD` | dedicated `bms_app` account (db/least-privilege-app-user.sql) |
| `MYSQL_SSL_REJECT_UNAUTHORIZED` | `true`, with `MYSQL_SSL_CA` = RDS CA bundle path |
| `TRUST_PROXY_HOPS` | `1` behind one ALB; `2` if CloudFront sits in front of the ALB |

All other settings have safe defaults — see `.env.example`.

## Tests

    npm run test:security      # needs a LOCAL MySQL test database, see test/security/harness.mjs

Never point the test harness at a production database (it resets test rows).
