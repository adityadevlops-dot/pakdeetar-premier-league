# Step 1 setup — Supabase + Vercel (do these yourself, ~10 minutes)

Step 1 is built: database tables + security rules, admin login, player
management (add / edit / hide / show / delete, photo upload, search).
Nothing below needs code changes — only dashboard clicks and two keys.

Repo: `adityadevlops-dot/pakdeetar-premier-league` (pushed by Freecode).

---

## S. Supabase (supabase.com)

**S1. Create / open the project**
- supabase.com → your project (or *New project*). Keep the DB password safe.

**S2. Run the database + security SQL**
- Left menu → **SQL Editor** → *New query*.
- Open `supabase/migrations/20261224000001_step1_database_security.sql`,
  copy the whole file, paste it in, click **Run**.
- Expect: success, no errors. This creates `players`, `admins`, `matches`,
  `match_players`, `balls`, enables Row Level Security on all of them,
  adds the policies, realtime, and the `player-photos` storage bucket.

**S3. Turn ON anonymous sign-in (scorers need it from Step 2)**
- **Authentication → Sign In / Providers → Anonymous** → enable.
- (Email provider stays ON — that is how the super admin logs in.)

**S4. Create your super-admin user**
- **Authentication → Users → Add user** → your email + a strong password.
- Tick “Auto Confirm User”.

**S5. Allowlist yourself as super admin** (this is what lets you log in)
- **SQL Editor** → run:
  ```sql
  insert into public.admins (user_id)
  select id from auth.users where email = 'YOUR_EMAIL@example.com';
  ```
- You should see 1 row inserted. No one else can do this for themselves —
  the `admins` table has no insert policy on purpose.

**S6. Copy the two public keys**
- **Project Settings → API** → copy *Project URL* and *anon public* key.

---

## V. Vercel (vercel.com)

**V1. Import the GitHub repo**
- vercel.com → *Add New → Project* → import
  `adityadevlops-dot/pakdeetar-premier-league`.
- Framework preset: **Next.js** (auto-detected). Leave defaults, deploy.

**V2. Add environment variables** (Settings → Environment Variables)
| Name | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | from S6 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from S6 |
- Apply to Production (and Preview if you want previews to work).
- **Redeploy** after adding them (Deployments → ⋯ → Redeploy).

**V3. Allow your Vercel URL in Supabase auth**
- Supabase → **Authentication → URL Configuration**:
  - *Site URL*: your Vercel URL, e.g. `https://pakdeetar-premier-league.vercel.app`
  - *Redirect URLs*: add that URL and `http://localhost:3000`

---

## L. Local test (optional, needs Node.js)

```powershell
Copy-Item .env.example .env.local   # then fill in the two keys from S6
npm install
npm run dev
```
Open http://localhost:3000

---

## Test Step 1 (checklist)

1. Open `/` — crest + themed home loads, Start Match shows “(Step 2)”.
2. Open `/players` — “No players yet” (or your players) with no login.
3. Open `/admin` while logged out → bounced to `/admin/login`.
4. Log in with the S4 user → lands on Player Management.
5. **Add player** (name, role, batting hand, bowling style, optional photo) → appears.
6. **Edit** it, then **Hide** it → disappears from `/players`, still shows in
   admin with “Hidden” badge. **Show** brings it back. **Delete** removes it.
7. Try a wrong password / a non-admin account → blocked with a clear message.
8. Security spot-check (SQL Editor):
   ```sql
   select * from pg_policies
   where tablename in ('players','matches','balls','match_players','admins');
   ```
   Every table should list policies, and RLS should be enabled on all five.

When all pass, tell Freecode “Step 1 tested” and Step 2 (match setup,
player selection, guests, toss) will be built.

> Note: Supabase CLI is not installed on this machine and Vercel CLI is not
> logged in, so the SQL migration is a paste-in file by design. If you
> install the Supabase CLI later, `supabase db push` runs the same file.
