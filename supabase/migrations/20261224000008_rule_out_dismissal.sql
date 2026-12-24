-- Gully cricket "Rule out": a separate dismissal type (local rules, one tap).
-- The scoring engine and scorecard know it; the database needs the enum value.
alter type public.wicket_type add value if not exists 'rule_out';

-- Rules page: list Rule Out under the ways a batter can be out.
update public.league_rules
set body = replace(
      body,
      $old$Out hone ke tareeke: Bowled, Caught, Run Out, Stumped, LBW aur Hit Wicket. Batsman out hone ke baad agla batsman batting par aayega.$old$,
      $new$Out hone ke tareeke: Bowled, Caught, Run Out, Rule Out, Stumped, LBW aur Hit Wicket. Rule Out gully cricket ke local niyam se out hota hai — scoring pad par ek tap mein Rule Out dabao. Batsman out hone ke baad agla batsman batting par aayega.$new$
    ),
    updated_at = now()
where id = 1;
