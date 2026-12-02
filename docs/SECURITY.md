# Security Policy

This document outlines the security policies, vulnerability reporting guidelines, and best practices for the project utilizing the following technology stack:

- **Frontend:** Next.js 15 (App Router)
- **Backend:** NestJS 11
- **ORM & Database:** Prisma ORM & PostgreSQL
- **Services:** Mailer Integration (SMTP)

---

## 1. Supported Versions

We prioritize security updates for the currently active major versions. If a vulnerability is found in an older version, we strongly recommend upgrading to the latest versions as shown below:

| Technology       | Support Status |
| ---------------- | -------------- |
| Next.js 16 .x    | Supported ✅   |
| NestJS 11.x      | Supported ✅   |
| Prisma 5.x / 6.x | Supported ✅   |
| PostgreSQL 15+   | Supported ✅   |

---

## 2. Reporting a Vulnerability

If you discover a security vulnerability within this project, **please do not disclose it publicly (e.g., by opening a GitHub Issue)**. Instead, follow these steps:

1. Send a vulnerability report to: `phoorich.oscar@gmail.com` (Please update this email address).
2. Include the following information in your report:
   - A detailed description of the vulnerability.
   - Steps to reproduce the issue or a Proof of Concept (PoC).
   - The potential impact of the vulnerability.
3. The team will acknowledge the receipt of your report within **48 hours** and will keep you updated on the remediation progress.

---

## 3. Security Architecture & Best Practices

This project is designed with a Defense-in-Depth approach across all system layers:

### 🔒 Next.js 16 (Frontend & SSR)

- **Server Actions Security:** Always implement Authentication, Authorization, and Input Validation in every Server Action, as they function similarly to public API endpoints.
- **Environment Variables:** Sensitive information (e.g., Database URLs, Mailer Credentials) must remain on the server. Never prefix sensitive variables with `NEXT_PUBLIC_` to prevent them from leaking to the client-side.
- **Cross-Site Scripting (XSS):** Next.js automatically escapes data to prevent XSS. However, avoid using `dangerouslySetInnerHTML` unless the content is strictly sanitized using libraries like `dompurify`.

### 🛡️ NestJS 11 (Backend API)

- **Input Validation:** Enforce `ValidationPipe` globally alongside `class-validator` and `class-transformer` to whitelist incoming payloads (`whitelist: true`, `forbidNonWhitelisted: true`), preventing Mass Assignment vulnerabilities.
- **Rate Limiting:** Implement `@nestjs/throttler` to mitigate Brute Force and Denial of Service (DoS) attacks on critical API endpoints.
- **HTTP Security Headers:** Use `helmet` to set secure HTTP headers (such as Content Security Policy, X-Frame-Options) to protect against Clickjacking and Sniffing.
- **CORS (Cross-Origin Resource Sharing):** Restrict API access to trusted domains only. Never use `origin: '*'` in a production environment.

### 🗄️ Prisma & PostgreSQL (Database Layer)

- **SQL Injection Protection:** Prisma Client automatically uses parameterized queries, effectively preventing SQL Injection. If raw queries (`prisma.$queryRaw`) are necessary, ensure they are executed using tagged template literals. Never concatenate strings directly into raw queries.
- **Database Connections:** Enforce SSL-encrypted connections (`sslmode=require`) in production to prevent Man-in-the-Middle (MitM) attacks.
- **Least Privilege Principle:** The database user account utilized by the application should only have the minimum privileges required. Avoid using `superuser` or the default `postgres` roles for routine application operations.

### 📧 Mailer Security (Email Service)

- **Secure SMTP Transport:** Enforce TLS/SSL encryption (`secure: true` for port 465, or `starttls` for port 587) when connecting to the SMTP provider.
- **Email Rate Limiting:** Limit the number of emails sent (e.g., Password Reset, OTPs) per user or IP address to prevent spamming and avoid getting the system's email domain blacklisted.
- **Secure Tokens:** Tokens for password resets or email verification must be generated using cryptographically secure algorithms (e.g., `crypto.randomBytes` or UUIDv4), have a short expiration time (e.g., 15-30 minutes), and be one-way hashed before being stored in the database.

---

## 4. Secrets Management & Security Auditing

- **Never commit `.env` files to version control:** Use `.env.example` to share the required environment variable structure.
- **Dependency Auditing:** Regularly scan for vulnerable dependencies using package manager audit tools:

  ```bash
  npm audit # or yarn audit / pnpm audit
  ```

- **Automated Scanning:** Enable automated vulnerability scanning tools such as GitHub Dependabot or Snyk to continuously monitor dependencies

---

## 5. Uploaded Models (MODEL-IMPORT)

A user can upload a scikit-learn model (`.joblib` / `.pkl` / `.pickle`). **Loading
one executes the code inside it.** That is the whole threat: an uploaded file is
untrusted code the platform is asked to run. The rules below keep it away from
everything that matters.

### Where an uploaded file may be opened

| Process                                  | Opens the file? | Notes                                                                                        |
| ---------------------------------------- | --------------- | -------------------------------------------------------------------------------------------- |
| `apps/backend`, `apps/python`            | **Never**       | Bytes only: streamed to storage, size-capped, checksummed, never deserialised.               |
| Trainer container, `MODE=imported`       | Yes             | The Step 3 check. Same sandbox as a training run.                                            |
| Trainer container, `MODE=inspect`        | Yes             | Reads the input names right after upload. Its report is schema-bounded and only ever a hint. |
| Serving, `SERVING_MODE=imported`         | Yes             | The **only** serving process that may load an uploaded model.                                |
| Serving, `SERVING_MODE=shared` (default) | **Refuses**     | Refuses `imported` before downloading a byte. The isolated one refuses everything else.      |

The backend sends an uploaded model to `SERVING_IMPORTED_API_URL` and **refuses
(503) rather than falling back** to the shared instance when it is unset.

### The sandbox

Trainer containers run with all capabilities dropped, `no-new-privileges`, a
read-only root filesystem, a size-capped tmpfs, memory and process limits, no
host filesystem and no storage credentials (presigned URLs only). A container's
token opens only its own claim / log / complete routes for one row and expires
(10 minutes for `inspect`). Treat anything a container reports as untrusted: the
inspect report is rejected unless it matches a strict schema (strings only, at
most 2,000 names of 256 characters, a non-negative integer count), and a
container that exits without reporting fails its row instead of leaving it
waiting. The uploader's own output is logged, never shown to users.

### Approval gate

An uploaded file cannot be served, scheduled, batch-scored, evaluated live,
**promoted or rolled back to** until a platform administrator approves it.
Approval needs the file to have passed the sandbox check, is recorded with who
and when, and can be withdrawn. Every upload, approval and withdrawal is a
`WorkspaceLog` row written in the same transaction as the change. The gate sits
where a model file's URL is minted (`ModelServingAuthorizedService
.buildDescriptor`), so serving, live windows, batch and evaluation share one
check, and again in `promote()` so a version that could not serve never becomes
PRODUCTION. It fails closed: a version with no upload to point at is refused.
Saving a model does not need approval; running it does.

### Azure

`app-softsensor-serving-imported` has its own managed identity with a role on the
`serving-api-token` secret **only**. The shared Container Apps module otherwise
grants the vault-wide Key Vault Secrets User role, which would let uploaded code
read every secret; `scopeSecretAccessToListed` exists to avoid that and must be
used by any app that runs user-supplied code. It holds no database or storage
credentials.

### Known limits

- Container Apps gives this template no per-app egress policy and no read-only
  root filesystem, so the isolated serving app is bounded by what the network
  allows and by the approval gate, not by a hardened runtime. Approve a file
  only after the reviewer is satisfied with who uploaded it and why.
- A model fitted on a plain array cannot have its input order checked.
- The trainer and serving images are built with the same scikit-learn version;
  a file saved with another version is refused rather than loaded on a guess.
- `docker-compose` has no serving service; local development runs the isolated
  instance with `pnpm --filter serving dev:imported` and sets
  `SERVING_IMPORTED_API_URL`.
