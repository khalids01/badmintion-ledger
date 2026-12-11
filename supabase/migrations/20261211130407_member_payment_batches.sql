-- One RPC request is one transaction: drafts either all apply or none apply.
create function public.save_member_payments(target_member uuid, changes jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare
 actor uuid := auth.uid();
 change jsonb; row_id uuid; previous public.transactions; desired public.transactions;
 mode text; allocated numeric; linked boolean; count_saved integer := 0;
begin
 if actor is null or not coalesce(private.club_admin(),false) then
  raise exception 'Administrator access required.' using errcode='42501';
 end if;
 if jsonb_typeof(changes) is distinct from 'array' or jsonb_array_length(changes) not between 1 and 100 then
  raise exception 'Provide between 1 and 100 payment changes.';
 end if;
 if (select count(distinct item->>'id') from jsonb_array_elements(changes) item) <> jsonb_array_length(changes) then
  raise exception 'Each payment may appear only once per batch.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 if not exists(select 1 from public.members where id=target_member and owner_id=actor) then
  raise exception 'Member not found.';
 end if;
 for change in select value from jsonb_array_elements(changes) loop
  row_id := (change->>'id')::uuid;
  mode := change->>'action';
  if row_id is null or mode is null or mode not in ('create','update','delete') then raise exception 'Invalid payment change.'; end if;
  select * into previous from public.transactions where id=row_id and owner_id=actor for update;
  desired := jsonb_populate_record(null::public.transactions,change->'values');
  if mode <> 'delete' and (
   desired.type is null or desired.type not in ('contribution','loan_received') or
   desired.amount is null or desired.amount <= 0 or desired.transaction_date is null or
   length(coalesce(desired.description,''))>250 or length(coalesce(desired.notes,''))>4000
  ) then raise exception 'Invalid payment values.'; end if;
  if previous.id is not null then
   if previous.member_id is distinct from target_member or previous.type not in ('contribution','loan_received') then raise exception 'This payment cannot be edited here.'; end if;
   -- A lost response can be retried with the same IDs without duplicating records.
   if mode='delete' and previous.voided_at is not null and previous.void_reason='Deleted after payment batch review' then continue; end if;
   if mode<>'delete' and previous.voided_at is null and
    previous.type=desired.type and previous.amount=desired.amount and previous.transaction_date=desired.transaction_date and
    previous.description is not distinct from desired.description and previous.notes is not distinct from desired.notes then continue; end if;
   if mode='create' or previous.voided_at is not null or
    (change->>'expected_updated_at')::timestamptz is distinct from previous.updated_at then
    raise exception 'A payment changed on another device. Reload and review your drafts before saving.' using errcode='40001';
   end if;
  elsif mode<>'create' then
   raise exception 'A payment changed on another device. Reload and review your drafts before saving.' using errcode='40001';
  end if;
  if mode='create' then
   insert into public.transactions(id,owner_id,member_id,type,amount,transaction_date,payment_method,description,notes)
   values(row_id,actor,target_member,desired.type,desired.amount,desired.transaction_date,'cash',desired.description,desired.notes);
  elsif mode='delete' then
   update public.transactions set voided_at=now(),void_reason='Deleted after payment batch review' where id=row_id and owner_id=actor;
  else
   update public.transactions set type=desired.type,amount=desired.amount,transaction_date=desired.transaction_date,
    description=desired.description,notes=desired.notes where id=row_id and owner_id=actor;
  end if;
  count_saved := count_saved+1;
 end loop;
 -- Recheck links against the final batch, not just the client snapshot.
 for change in select value from jsonb_array_elements(changes) loop
  row_id := (change->>'id')::uuid;
  select * into previous from public.transactions where id=row_id and owner_id=actor;
  select coalesce(sum(amount),0) into allocated from public.transactions
   where owner_id=actor and type='loan_repayment' and voided_at is null
   and position('[Linked transaction: '||row_id::text||']' in coalesce(notes,''))>0;
  select exists(select 1 from public.transactions t where t.owner_id=actor and t.type='loan_repayment' and t.voided_at is null
   and position('[Linked transaction: '||t.id::text||']' in coalesce(previous.notes,''))>0) into linked;
  if (allocated>0 or linked) and (previous.voided_at is not null or previous.type<>'contribution' or previous.amount<allocated) then
   raise exception 'Undo the linked repayment before reducing, changing or deleting this payment.';
  end if;
 end loop;
 -- Existing deferred constraints also validate the final member loan balances.
 return count_saved;
end $$;
revoke all on function public.save_member_payments(uuid,jsonb) from public,anon;
grant execute on function public.save_member_payments(uuid,jsonb) to authenticated;
