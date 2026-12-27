# Signup email verification

Twiggy verifies email ownership before creating a new account or issuing a bearer token. Existing accounts, demo profiles, and `/api/eval/token` retain their current behavior.

## Approaches

- Use PostgreSQL for short-lived challenges and authenticated SMTP for delivery. This keeps the existing auth flow and adds no runtime dependency.
- Use a managed auth provider. It would own delivery and verification, but would replace more of Twiggy's existing authentication.

## Design

The signup form collects the usual account details, then requests a six-digit code. It keeps the details in the form until the user submits the code. No account or password is stored until verification succeeds.

PostgreSQL allows one challenge per normalized email, a 60-second resend cooldown, five attempts per code, and a 10-minute expiry. A resend replaces the challenge. The server stores a keyed digest and consumes the challenge in the same transaction as account creation. Without SMTP configuration, new signup is unavailable; no development bypass issues tokens.
