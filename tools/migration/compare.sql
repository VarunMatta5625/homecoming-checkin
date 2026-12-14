-- Compares what was read from the live project with what was read from the restored copy.
-- Two spellings that mean the same are evened out first: the trigger list has no fixed order, and a restored check
-- constraint is written back with fewer brackets.
with raw(side, j) as (values ('a', (:'live_inv')::jsonb || (:'live_fp')::jsonb), ('b', (:'copy_inv')::jsonb || (:'copy_fp')::jsonb)),
norm as (
  select side, j || jsonb_build_object(
      'triggers', (select jsonb_agg(t order by t) from jsonb_array_elements_text(j->'triggers') t),
      'constraints', (select jsonb_object_agg(key, regexp_replace(value, '[()]', '', 'g')) from jsonb_each_text(j->'constraints'))) j
  from raw),
a as (select j from norm where side = 'a'), b as (select j from norm where side = 'b'),
keys(k) as (values ('data'),('tables'),('functions'),('views'),('policies'),('grants'),('indexes'),('enums'),('sequences'),('triggers'),
  ('content'),('constraints'),('column_grants'),('schema_usage'))
select k as part, case when a.j->k is not distinct from b.j->k and a.j ? k then 'same' else 'DIFFERENT' end as result
from keys, a, b order by 2, 1;
