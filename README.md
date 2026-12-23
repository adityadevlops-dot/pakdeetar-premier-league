# Pakdeetar Premier League — Scoring Website

Mobile-first website to run and score village cricket matches.
One phone scores, everyone else can watch. Built from `PRD.md` §10.

**Status: Step 1 of 5** — database, security rules, admin login, player management.

- `supabase/migrations/20261224000001_step1_database_security.sql` — all tables
  (`players`, `admins`, `matches`, `match_players`, `balls`), RLS policies,
  realtime, and the `player-photos` storage bucket.
- `/admin/login` — super-admin email/password login (allowlist-gated).
- `/admin` — add / edit / hide / delete players, photo upload, search.
- `/players` — public, no-login player list with initials fallback.

See **SETUP.md** for the one-time Supabase + Vercel steps, then test Step 1
before Step 2 is built.

## Stack
Next.js (App Router) · TypeScript · Tailwind CSS · Supabase (Postgres, Auth,
Storage, Realtime) · Vercel

## Local dev
```powershell
Copy-Item .env.example .env.local   # fill in your Supabase URL + anon key
npm install
npm run dev
```

## Build order (PRD §10)
1. ✅ Database, security rules, admin login, player management ← **you are here**
2. Match setup, player selection, guests, toss
3. Scoring engine + unit tests
4. Live viewer page, offline sync, PIN recovery
5. History, stats, WhatsApp share, logo & visual polish
