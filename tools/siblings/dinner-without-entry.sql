-- Read-only. Guests (VSKP and HYD) with more people counted at dinner than at Event check-in.
select 'vskp' as campus, p.lead_name, p.pass_code,
       s.entry_alumnus + s.entry_spouse + s.entry_kids + s.entry_parents + s.entry_siblings as entry_heads,
       s.dinner_alumnus + s.dinner_spouse + s.dinner_kids + s.dinner_parents + s.dinner_siblings as dinner_heads
from vskp.party_state s join vskp.parties p on p.id = s.party_id
where s.dinner_alumnus > s.entry_alumnus or s.dinner_spouse > s.entry_spouse or s.dinner_kids > s.entry_kids
   or s.dinner_parents > s.entry_parents or s.dinner_siblings > s.entry_siblings
union all
select 'hyd', p.lead_name, p.pass_code,
       s.entry_alumnus + s.entry_spouse + s.entry_kids + s.entry_parents + s.entry_siblings,
       s.dinner_alumnus + s.dinner_spouse + s.dinner_kids + s.dinner_parents + s.dinner_siblings
from hyd.party_state s join hyd.parties p on p.id = s.party_id
where s.dinner_alumnus > s.entry_alumnus or s.dinner_spouse > s.entry_spouse or s.dinner_kids > s.entry_kids
   or s.dinner_parents > s.entry_parents or s.dinner_siblings > s.entry_siblings;
