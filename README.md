# Global Compliance Spin Draw

Self-hosted employee lucky draw application using Node.js 26, Express, PostgreSQL 16, and a local HTML/CSS/JavaScript frontend. Runtime assets are served locally; no CDN or remote font service is required.

## Features

- Database-backed employee management and bulk import
- Cryptographically random winner selection in a PostgreSQL transaction
- Winner lifecycle: `PENDING`, `CLAIMED`, and `FORFEITED`
- Separate drawing sessions and a persistent database audit trail
- Production admin Basic authentication and a request-header CSRF check for mutations
- Public drawing display receives names and badge IDs only, never phone numbers
- Local audio and confetti assets
- Automatic, tracked SQL migrations during application startup
- Podman/Docker Compose deployment with persistent PostgreSQL storage

## Requirements

- Node.js 26 recommended for local operation (the package declares a minimum of Node.js 20)
- PostgreSQL 16 for local operation, or Podman/Docker Compose

Use the committed `package-lock.json` with `npm ci` for a reproducible dependency installation.

## Local setup (PowerShell)

1. Copy `.env.example` to `.env`.
2. Set `DB_HOST`, `DB_PORT`, `DB_NAME`, and `DB_USER` to the local PostgreSQL connection. Set `DB_PASSWORD` to that PostgreSQL user's password.
3. Install dependencies and initialize the database:

```powershell
npm ci
npm run migrate
npm start
```

Migrations run automatically at application startup. Locally, the app binds to IPv4 and IPv6 loopback (`127.0.0.1` and `::1`); admin credentials are optional. If `data/employees.json` exists and the participants table is empty, the app imports it once at startup. Otherwise, add employees through Bulk Import. `npm run seed` reads that private JSON file and inserts or updates rows by badge ID; it does not delete employees missing from the file. The file is excluded from Git and container images, so a repository clone does not include employee data.

Open `http://localhost:3000/` for the dashboard, `http://localhost:3000/draw.html` for duration, audio, claim/forfeit, and reset controls, or `http://localhost:3000/draw.html?display=1` for the display screen. Start draws from the display; the default spin is 10 seconds. Display audio settings are controlled from Draw Controls. The selected winner's identity stays hidden from the API and control pages until the server confirms the spin duration has elapsed. Local development needs no admin login when credentials are unset. Production shows the admin login on the first protected data request; the display endpoints stay public for the event screen and should be kept behind the deployment network controls.

## Podman deployment

1. Copy `.env.example` to `.env`; configure `POSTGRES_PASSWORD`, `DB_PASSWORD`, `ADMIN_USER`, and `ADMIN_PASSWORD`. The database passwords must match for the bundled database.
2. Start the stack:

```powershell
podman compose up --build -d
```

Sign in to the dashboard and import employee data using Bulk Import. The database volume persists across restarts. Do not remove it to apply application updates or migrations.

## Environment variables

| Variable | Purpose |
|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Bundled PostgreSQL container |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Application's PostgreSQL connection |
| `ADMIN_USER`, `ADMIN_PASSWORD` | HTTP Basic credentials for admin API actions |
| `DB_SSL` | Set to `true` for TLS connections to PostgreSQL (default `false`) |
| `DB_SSL_CA` | Optional path to a trusted PostgreSQL CA certificate |
| `PORT` | Application HTTP port (default `3000`) |

Keep `.env` out of source control and supply production secrets through the deployment platform's secret manager.

Employee seed data is intentionally not committed to this repository. The local `data/employees.json` file contains personal information and is excluded from Git and container build contexts. Production requires `ADMIN_USER` and `ADMIN_PASSWORD` (minimum 6 characters), HTTPS, and employee data supplied through Bulk Import or a secure deployment-time file mount.

```json
[
  {
    "badge_id": "DEMO-001",
    "name": "Example Employee",
    "department": "Example Department",
    "total_points": 30,
    "whatsapp_number": ""
  }
]
```

## Security and operations

Use HTTPS through a trusted reverse proxy/load balancer for shared or internet-facing deployments. Basic authentication is not encrypted over plain HTTP. Restrict network access to the application, do not expose PostgreSQL publicly, and configure proxy-level rate limiting and access logging.

`GET /healthz` is a liveness check; `GET /readyz` checks database readiness. The public draw status and candidate endpoints intentionally contain only event display information. Production employee-management endpoints require admin credentials; local development without admin credentials binds only to loopback.

`Reset Drawing` starts a fresh session and clears the current session's winners from the UI; it preserves database audit rows. Deleting an employee also retains audit rows and removes the employee reference from them. Database deletion or volume removal is destructive.

The application does not create database backups. Configure managed PostgreSQL backups or a scheduled `pg_dump`, and verify restores in a separate database before relying on them.

## Tests

`npm test` includes PostgreSQL integration and seed-validation tests. The integration test creates a uniquely named temporary database, runs the app against it, then drops only that temporary database. The configured database account therefore needs permission to create databases. Test fixtures never use `DB_NAME`.
