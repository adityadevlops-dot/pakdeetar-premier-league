-- Keep the league rules text in step with the simpler scoring pad:
-- wide = 1 run only; no-ball = 1 run + runs scored off the bat (0 to 4).
update public.league_rules
set body = replace(
      replace(
        body,
        $old3$Wide ya no-ball par 1 extra run milega aur woh ball over mein count nahi hogi. Extra runs alag se jod sakte hain.$old3$,
        $new3$Wide par sirf 1 run milta hai (koi alag extra runs nahi) aur woh ball over mein count nahi hoti. No-ball par 1 run milta hai, aur batter ne bat se jo runs banaye (0, 1, 2, 3 ya 4) woh alag se jodte hain — jaise no-ball par 4 runs = total 5 runs. No-ball bhi over mein count nahi hoti.$new3$
      ),
      $old4$Wide aur No-ball par extra runs milte hain. Bye aur Leg Bye is league mein nahi hote.$old4$,
      $new4$Bye aur Leg Bye is league mein nahi hote. Wide sirf 1 run ka hota hai; no-ball par 1 run ke saath bat se banaye runs jude hain.$new4$
    ),
    updated_at = now()
where id = 1;
