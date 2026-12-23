-- Pakdeetar Premier League - Step 4: open scoring, live viewer, offline sync
-- Safe to re-run. Applied after 20261224000004_step3_scoring.sql.
--
-- 1) Village rule: ANY phone may continue any match. If the phone that
--    started the match is busy, low on battery or out of signal, someone else
--    opens the site, taps "Score from this phone" and carries on. The app
--    silently starts a scoring session (anonymous sign-in) on that phone, so
--    auth.uid() is never null for a scorer, and can_control_match now allows
--    any signed-in phone for an existing match. scorer_id still records who
--    started the match, but it is no longer a lock.
--    Deliveries still cannot be written straight to the balls table through
--    the API (removed in Step 3): every ball goes through the scoring
--    functions, so the rules stay enforced and a viewer with no scoring
--    session still cannot change anything.
-- 2) A recovery-PIN draft from earlier Step 4 work is removed (its functions
--    and private table are dropped if they exist).
-- 3) The rules text no longer lists Bye / Leg Bye.

-- ── 1. Any signed-in phone can control an existing match ────────────────────
create or replace function public.can_control_match(p_match_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_super_admin()
      or (
        auth.uid() is not null
        and exists (select 1 from public.matches m where m.id = p_match_id)
      );
$$;
grant execute on function public.can_control_match(uuid) to anon, authenticated, service_role;

-- ── 2. Remove the recovery-PIN draft ────────────────────────────────────────
drop function if exists public.recover_match_scoring(uuid, text);
drop function if exists public.create_match_recovery_pin(uuid);
drop function if exists public.new_recovery_pin();
drop function if exists public.make_pin_hash(text);
drop function if exists public.pin_matches(text, text);
drop table if exists public.match_secrets;

-- ── 3. Rules text: no Bye / Leg Bye ─────────────────────────────────────────
update public.league_rules
   set body = replace(
     body,
     $old$4. Bye aur Leg Bye
Ball bat ya body (leg) se lag kar nikle aur batsman run le, to woh runs bhi score mein judenge.$old$,
     $new$4. Extra runs
Wide aur No-ball par extra runs milte hain. Bye aur Leg Bye is league mein nahi hote.$new$
   )
 where id = 1
   and body like '%4. Bye aur Leg Bye%';
