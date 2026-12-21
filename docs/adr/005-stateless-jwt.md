# ADR-005: Short-lived stateless JWT access tokens

**Status:** accepted for v1

## Decision
- `POST /auth/login` returns a JWT (HS256, default lifetime 1 h) with only the user id.
- The guard checks `users.is_active` on every request, so deactivation is immediate.
- Roles are never in the token (ADR-002).
- Passwords: bcrypt cost 12; login compares against a dummy hash for unknown emails so both
  paths take the same time (no user enumeration by timing). Auth routes are rate limited.
- The server refuses to start with a `JWT_SECRET` shorter than 32 characters.

## Trade-offs
- The SPA keeps the token in `localStorage`, which is readable by injected scripts. An
  httpOnly cookie with refresh-token rotation is safer and is the planned next step; it needs
  CSRF protection and a token table, which v1 avoids.
- No logout on the server side: a stolen token is valid until it expires. Mitigated by the
  short lifetime and the `is_active` check.
- Enterprise SSO (OIDC/SAML) is out of scope; the guard is the single place to plug it in.
