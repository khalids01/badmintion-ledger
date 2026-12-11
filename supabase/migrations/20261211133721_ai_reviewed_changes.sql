-- Only explicit human approval invokes this endpoint. Inference has no write tools.
create function public.apply_ai_changes(operations jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare
 actor uuid:=auth.uid(); op jsonb; payload jsonb; row_id uuid; mode text; target text;
 old_tx public.transactions; next_tx public.transactions; old_member public.members; next_member public.members;
 changed integer:=0; link record;
begin
 if actor is null or not coalesce(private.club_admin(),false) then raise exception 'Administrator access required.' using errcode='42501'; end if;
 if jsonb_typeof(operations) is distinct from 'array' or jsonb_array_length(operations) not between 1 and 10 then raise exception 'Review 1 to 10 changes at a time.'; end if;
 if (select count(distinct (item->>'table')||':'||(item->>'id')) from jsonb_array_elements(operations) item)<>jsonb_array_length(operations) then raise exception 'Duplicate records in draft.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 for op in select value from jsonb_array_elements(operations) order by case when value->>'table'='members' and value->>'action'='create' then 0 else 1 end loop
  row_id:=(op->>'id')::uuid; mode:=op->>'action'; target:=op->>'table'; payload:=op->'after';
  if row_id is null or mode is null or mode not in ('create','update','delete') or target is null or target not in ('members','transactions') or jsonb_typeof(payload) is distinct from 'object' then raise exception 'Invalid draft operation.'; end if;
  if target='members' then
   if payload-array['name','is_active','notes']<>'{}'::jsonb then raise exception 'Unsupported member fields.'; end if;
   next_member:=jsonb_populate_record(null::public.members,payload);
   if next_member.name is null or length(trim(next_member.name)) not between 1 and 100 or next_member.is_active is null or length(coalesce(next_member.notes,''))>4000 then raise exception 'Invalid member values.'; end if;
   select * into old_member from public.members where id=row_id and owner_id=actor for update;
   if old_member.id is not null then
    if mode='delete' and not old_member.is_active then continue; end if;
    if mode<>'delete' and row(old_member.name,old_member.is_active,old_member.notes) is not distinct from row(next_member.name,next_member.is_active,next_member.notes) then continue; end if;
    if mode='create' or (op->>'expectedUpdatedAt')::timestamptz is distinct from old_member.updated_at then raise exception 'A record changed on another device. Reload and revise the draft.' using errcode='40001'; end if;
   elsif mode<>'create' then raise exception 'Member no longer exists.' using errcode='40001'; end if;
   if mode='create' then
    if exists(select 1 from public.members where owner_id=actor and lower(trim(name))=lower(trim(next_member.name))) then raise exception 'A member with that name already exists. Revise the draft to use them.'; end if;
    insert into public.members(id,owner_id,name,is_active,notes) values(row_id,actor,next_member.name,next_member.is_active,next_member.notes);
   elsif mode='delete' then update public.members set is_active=false where id=row_id and owner_id=actor;
   else update public.members set name=next_member.name,is_active=next_member.is_active,notes=next_member.notes where id=row_id and owner_id=actor;
   end if;
  else
   if payload-array['type','amount','transaction_date','member_id','paid_by_member_id','category_id','funding_source','personal_settlement','payment_method','description','notes']<>'{}'::jsonb then raise exception 'Unsupported transaction fields.'; end if;
   next_tx:=jsonb_populate_record(null::public.transactions,payload);
   if next_tx.type is null or next_tx.amount is null or next_tx.amount<=0 or next_tx.transaction_date is null or length(coalesce(next_tx.description,''))>250 or length(coalesce(next_tx.notes,''))>4000 then raise exception 'Invalid payment or expense.'; end if;
   select * into old_tx from public.transactions where id=row_id and owner_id=actor for update;
   if old_tx.id is not null then
    if mode='delete' and old_tx.voided_at is not null and old_tx.void_reason='Voided after AI draft review' then continue; end if;
    if mode<>'delete' and old_tx.voided_at is null and
     row(old_tx.type,old_tx.amount,old_tx.transaction_date,old_tx.member_id,old_tx.paid_by_member_id,old_tx.category_id,old_tx.funding_source,old_tx.personal_settlement,old_tx.payment_method,old_tx.description,old_tx.notes)
     is not distinct from row(next_tx.type,next_tx.amount,next_tx.transaction_date,next_tx.member_id,next_tx.paid_by_member_id,next_tx.category_id,next_tx.funding_source,next_tx.personal_settlement,next_tx.payment_method,next_tx.description,next_tx.notes) then continue; end if;
    if mode='create' or old_tx.voided_at is not null or (op->>'expectedUpdatedAt')::timestamptz is distinct from old_tx.updated_at then raise exception 'A record changed on another device. Reload and revise the draft.' using errcode='40001'; end if;
   elsif mode<>'create' then raise exception 'Transaction no longer exists.' using errcode='40001'; end if;
   if mode='create' then
    insert into public.transactions(id,owner_id,type,amount,transaction_date,member_id,paid_by_member_id,category_id,funding_source,personal_settlement,payment_method,description,notes)
    values(row_id,actor,next_tx.type,next_tx.amount,next_tx.transaction_date,next_tx.member_id,next_tx.paid_by_member_id,next_tx.category_id,next_tx.funding_source,next_tx.personal_settlement,next_tx.payment_method,next_tx.description,next_tx.notes);
   elsif mode='delete' then update public.transactions set voided_at=now(),void_reason='Voided after AI draft review' where id=row_id and owner_id=actor;
   else update public.transactions set type=next_tx.type,amount=next_tx.amount,transaction_date=next_tx.transaction_date,member_id=next_tx.member_id,paid_by_member_id=next_tx.paid_by_member_id,category_id=next_tx.category_id,funding_source=next_tx.funding_source,personal_settlement=next_tx.personal_settlement,payment_method=next_tx.payment_method,description=next_tx.description,notes=next_tx.notes where id=row_id and owner_id=actor;
   end if;
  end if;
  changed:=changed+1;
 end loop;
 for link in
  select source.id,source.type,source.amount,source.voided_at,sum(repayment.amount) allocated
  from public.transactions source join public.transactions repayment on repayment.owner_id=source.owner_id and repayment.type='loan_repayment' and repayment.voided_at is null and
   (position(lower('[Linked transaction: '||source.id::text||']') in lower(coalesce(repayment.notes,'')))>0 or position(lower('[Linked transaction: '||repayment.id::text||']') in lower(coalesce(source.notes,'')))>0)
  where source.owner_id=actor and exists(select 1 from jsonb_array_elements(operations) item where item->>'table'='transactions' and (item->>'id'=source.id::text or item->>'id'=repayment.id::text)) group by source.id
 loop
  if link.voided_at is not null or link.type<>'contribution' or link.amount<link.allocated then raise exception 'Undo the linked repayment before changing or deleting this payment.'; end if;
 end loop;
 return changed;
end $$;
revoke all on function public.apply_ai_changes(jsonb) from public,anon;
grant execute on function public.apply_ai_changes(jsonb) to authenticated;
