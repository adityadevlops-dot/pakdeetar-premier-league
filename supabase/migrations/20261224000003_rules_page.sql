-- ============================================================
-- League rules page (Step 2 follow-up)
-- A single row the super admin writes in Hinglish; everyone can read it.
-- ============================================================

create table if not exists public.league_rules (
  id         int primary key default 1 check (id = 1),
  body       text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.league_rules enable row level security;

-- Table privileges: everyone may read, only signed-in users may attempt a
-- write (the RLS policy below lets only the super admin through).
revoke all on public.league_rules from anon, authenticated;
grant select on public.league_rules to anon, authenticated;
grant insert, update on public.league_rules to authenticated;
grant all on public.league_rules to service_role;

drop policy if exists league_rules_read on public.league_rules;
create policy league_rules_read on public.league_rules
  for select to anon, authenticated using (true);

drop policy if exists league_rules_admin_insert on public.league_rules;
create policy league_rules_admin_insert on public.league_rules
  for insert to authenticated
  with check (public.is_super_admin());

drop policy if exists league_rules_admin_update on public.league_rules;
create policy league_rules_admin_update on public.league_rules
  for update to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());

-- No delete policy: there is always exactly one rules row.

drop trigger if exists trg_league_rules_touch on public.league_rules;
create trigger trg_league_rules_touch before update on public.league_rules
  for each row execute function public.touch_updated_at();

-- Keep updated_by honest: always the signed-in admin making the change.
create or replace function public.set_rules_updated_by()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  new.updated_by := auth.uid();
  return new;
end $$;

drop trigger if exists trg_league_rules_updated_by on public.league_rules;
create trigger trg_league_rules_updated_by before insert or update on public.league_rules
  for each row execute function public.set_rules_updated_by();

-- Starter rules in simple Hinglish. The admin can edit these any time.
insert into public.league_rules (id, body) values (1,
$rules$Pakdeetar Premier League - Match ke Niyam

1. Toss
Dono team ke captain toss karenge. Jo toss jeetega, woh decide karega ki pehle batting karegi ya bowling.

2. Overs
Har team ke liye match se pehle overs tay honge. Har over mein 6 legal balls hoti hain. Saare overs khelne zaroori hain, jab tak team all out na ho jaye ya target poora na ho jaye.

3. Wide aur No-ball
Wide ya no-ball par 1 extra run milega aur woh ball over mein count nahi hogi. Extra runs alag se jod sakte hain.

4. Bye aur Leg Bye
Ball bat ya body (leg) se lag kar nikle aur batsman run le, to woh runs bhi score mein judenge.

5. Wicket
Out hone ke tareeke: Bowled, Caught, Run Out, Stumped, LBW aur Hit Wicket. Batsman out hone ke baad agla batsman batting par aayega.

6. Strike
Odd runs (1, 3, 5) par strike badalta hai. Har over ke baad bhi strike badalta hai.

7. Bowler
Ek bowler lagataar do over nahi daal sakta. Match se pehle bowler ke maximum overs ki limit bhi tay ki ja sakti hai.

8. Free Hit
No-ball ke baad ki agli legal ball free hit hoti hai. Free hit par batsman sirf run out se out ho sakta hai.

9. Last Man
Agar aakhri batsman hi bacha ho, to woh akele batting karta hai.

10. Fair Play
Koi bhi jhagda ya galat behaviour allowed nahi hai. Umpire ka decision final hoga. Har team ka captain apni team ki zimmedari lega.

11. Match ke Niyam
Match se pehle rules tay hote hain aur toss ke baad nahi badalte. Kisi bhi doubt ke liye captain ya scorer se poochho.$rules$)
on conflict (id) do nothing;
