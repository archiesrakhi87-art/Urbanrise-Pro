# UrbanrisePro

A hyperlocal services marketplace connecting residents with verified local service providers (electricians, plumbers, cleaners, etc.) in Tier 2/3 Tamil Nadu towns.

## Vercel Deployment

The project is configured for Vercel. Connect your GitHub repo to Vercel and set these environment variables in the Vercel dashboard (Settings → Environment Variables):

| Variable | Value |
|----------|-------|
| `DATABASE_URL` | Your Neon connection string |
| `SESSION_SECRET` | Same secret used in Replit |
| `OTP_HASH_SECRET` | Independent high-entropy secret for OTP hashing |
| `MSG91_AUTH_KEY` | MSG91 server API key |
| `MSG91_TEMPLATE_ID` | Approved MSG91 OTP Flow template |
| `SUPABASE_URL` | Production Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase service-role key |
| `SUPABASE_KYC_BUCKET` | `kyc-production` |
| `KYC_UPLOADS_ENABLED` | `true` in production only |
| `NODE_ENV` | `production` |
| `ALLOWED_ORIGINS` | Exact production/custom origins, comma-separated |

Vercel build settings are in `vercel.json`. The build command builds both the API server (esbuild → `artifacts/api-server/dist/`) and the frontend (Vite → `artifacts/localpro/dist/public/`). The Express API is served as a serverless function from `api/index.js`.

Database: schema is managed by tracked Drizzle migrations. Run `pnpm --filter @workspace/db run migrate` explicitly against Neon before deploying code that depends on a new schema.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/db run migrate` — apply tracked schema migrations
- `pnpm --filter @workspace/api-server run admin:bootstrap` — one-time admin phone bootstrap (requires confirmation env vars)
- Required env: `DATABASE_URL` — Postgres connection string
- Required env: `SESSION_SECRET` — express-session secret
- Production auth: `OTP_HASH_SECRET`, `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`
- Production KYC: server-only Supabase variables listed above

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- Frontend: React + Vite (artifacts/localpro), mobile-first, Wouter routing
- API: Express 5 (artifacts/api-server, port 8080)
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec at lib/api-spec/openapi.yaml)
- Build: esbuild (CJS bundle)
- Session store: connect-pg-simple (sessions table in Postgres)

## Where things live

- `artifacts/localpro/src/pages/` — all frontend pages (resident/, provider/, admin/, public/)
- `artifacts/localpro/src/components/` — shell, auth-provider, bottom-nav, language toggle
- `artifacts/api-server/src/routes/` — Express route handlers
- `artifacts/api-server/src/db/` — Drizzle schema + seed data
- `lib/api-spec/openapi.yaml` — source-of-truth API contract
- `lib/api-client-react/` — generated React Query hooks
- `lib/api-zod/` — generated Zod validation schemas

## Architecture decisions

- No RLS — access control lives entirely in Express middleware, not the DB layer.
- OTP challenges are HMAC-hashed in PostgreSQL, expire after five minutes, and are delivered by MSG91 in production.
- Admins are individual database accounts authenticated by OTP; public OTP signup cannot create admins.
- KYC files are private Supabase Storage objects; authorized access uses five-minute signed URLs.
- Sessions in Postgres via connect-pg-simple (must be in esbuild externals list).
- Production CORS and mutation origins are restricted to exact configured/deployment origins.
- Wouter base path driven by `BASE_PATH` env var (set to `/` by artifact.toml).

## Product

Three user roles:
- **Resident** — browse providers by category, book a service, track booking status, leave reviews, raise disputes.
- **Provider** — onboard with KYC docs, accept/decline jobs, view upskilling modules, earn Hall of Fame badges.
- **Admin** — verify provider KYC, resolve disputes, manage local partners, view metrics dashboard.

## User preferences

- Internal package/directory names kept as `localpro` (renaming would break the artifact system).
- Brand name in all user-facing strings: **UrbanrisePro**.

## Gotchas

- After any change to `artifacts/api-server/src/`, run `node build.mjs` inside `artifacts/api-server/` before restarting.
- `connect-pg-simple` must remain in esbuild's `external` list or sessions break silently.
- Preview deployments intentionally keep KYC uploads disabled unless explicitly configured.
- Booking status from API is `"requested"` (not `"pending"`) — the frontend active-bookings filter must include it.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
