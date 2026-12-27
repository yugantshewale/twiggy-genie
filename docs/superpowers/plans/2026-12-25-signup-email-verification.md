# Signup Email Verification Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Verify ownership of an email before signup creates an account.

**Architecture:** Send via authenticated SMTP and store a keyed digest in a single PostgreSQL row per address. The existing signup endpoint creates the user and consumes the challenge atomically. The existing sign-in screen handles the two steps.

**Tech Stack:** FastAPI, SQLAlchemy, Alembic, PostgreSQL, Python SMTP, Next.js.

**Spec:** `docs/superpowers/specs/2026-12-25-signup-email-verification-design.md`

## Global Constraints

Six digits; one-minute resend cooldown; ten-minute expiry; five attempts; no new dependency; existing login and evaluator token behavior preserved.

## Review Focus

Check concurrent sends and verification, expiry, SMTP failure, code replay, and case-normalized addresses.

### Task 1: Backend challenge and signup

**Files:** `backend/src/app/{api/auth.py,schemas.py,core/config.py,models/user.py,services/auth_service.py,services/signup_verification.py}`, Alembic revision `0003`, and `backend/tests/test_rest.py`.

- [x] Add HTTP tests asserting that `/api/auth/signup/code` returns a challenge ID and normalized email, `/api/auth/signup` requires that challenge and its code, and resend, expiry, competing requests, replay and failed delivery behave as specified.
- [x] Run the focused integration tests against PostgreSQL and observe red.
- [x] Implement challenge storage and throttling, SMTP, and atomic signup with the existing account creation logic.
- [x] Run the focused integration tests and full backend suite.

### Task 2: Signup form and configuration

**Files:** `frontend/lib/api.ts`, `frontend/components/auth-screen.tsx`, `backend/.env.example`, and `backend/README.md`.

- [x] Wire signup to request a code and then submit the account details with `challenge_id` and `code`; provide resend and email correction.
- [x] Document SMTP configuration and operational limits.
- [x] Run the frontend tests and type check; exercise the signup screen in Chrome with mocked responses.
