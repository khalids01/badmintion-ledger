-- Existing excluded financial records become recoverable archives; calculations
-- continue to exclude voided_at records, including in older app versions.
create or replace function public.lock_ledger() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='UPDATE' then
  if new.owner_id<>old.owner_id then raise exception 'Ownership cannot change';end if;
  if old.voided_at is not null and not (
   new.voided_at is null and new.void_reason is null and coalesce(private.club_admin(),false) and
   (to_jsonb(new)-array['voided_at','void_reason','updated_at']) is not distinct from (to_jsonb(old)-array['voided_at','void_reason','updated_at'])
  ) then raise exception 'Archived records cannot be edited. Restore the entry first.';end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text,0));return new;
end$$;

create unique index transactions_owner_record on public.transactions(owner_id,id);
create table public.transaction_archive_events (
 id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id),
 transaction_id uuid not null,action text not null check(action in ('archive','restore')),
 reason text,archived_at timestamptz not null,created_at timestamptz not null default now(),
 foreign key(owner_id,transaction_id) references public.transactions(owner_id,id)
);
alter table public.transaction_archive_events enable row level security;
create policy archive_history_read on public.transaction_archive_events for select to authenticated using(owner_id=(select private.club_owner()));
create policy archive_history_insert on public.transaction_archive_events for insert to authenticated with check(owner_id=(select auth.uid()) and (select private.club_admin()));
revoke all on public.transaction_archive_events from anon,authenticated;
grant select,insert on public.transaction_archive_events to authenticated;
create index transaction_archive_events_record on public.transaction_archive_events(owner_id,transaction_id,created_at);
create function public.audit_transaction_archive() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.voided_at is null and new.voided_at is not null then
  insert into public.transaction_archive_events(owner_id,transaction_id,action,reason,archived_at) values(new.owner_id,new.id,'archive',new.void_reason,new.voided_at);
 elsif old.voided_at is not null and new.voided_at is null then
  insert into public.transaction_archive_events(owner_id,transaction_id,action,reason,archived_at) values(new.owner_id,new.id,'restore',old.void_reason,old.voided_at);
 end if;
 return new;
end$$;
create trigger audit_transaction_archive after update on public.transactions for each row execute function public.audit_transaction_archive();
revoke all on function public.audit_transaction_archive() from public,anon,authenticated;

create function public.set_transaction_archive(target_id uuid,archived boolean,expected_updated_at timestamptz,reason text default null)
returns void language plpgsql security invoker set search_path='' as $$
declare actor uuid:=auth.uid(); current_tx public.transactions; related record;
begin
 if actor is null or not coalesce(private.club_admin(),false) then raise exception 'Administrator access required.' using errcode='42501';end if;
 if length(reason)>1000 then raise exception 'Keep the archive reason under 1000 characters.';end if;
 if archived is null then raise exception 'Choose archive or restore.';end if;
 perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
 select * into current_tx from public.transactions where id=target_id and owner_id=actor for update;
 if current_tx.id is null then raise exception 'Transaction not found.';end if;
 if archived=(current_tx.voided_at is not null) then return;end if;
 if expected_updated_at is distinct from current_tx.updated_at then raise exception 'This entry changed on another device. Refresh and try again.' using errcode='40001';end if;
 if archived then update public.transactions set voided_at=now(),void_reason='Archived: '||coalesce(nullif(trim(reason),''),'Kept for later recovery') where id=target_id and owner_id=actor;
 else update public.transactions set voided_at=null,void_reason=null where id=target_id and owner_id=actor;
 end if;
 for related in
  select source.id,source.type,source.amount,source.voided_at,sum(repayment.amount) allocated from public.transactions source
  join public.transactions repayment on repayment.owner_id=source.owner_id and repayment.type='loan_repayment' and repayment.voided_at is null and
  (position(lower('[Linked transaction: '||source.id::text||']') in lower(coalesce(repayment.notes,'')))>0 or position(lower('[Linked transaction: '||repayment.id::text||']') in lower(coalesce(source.notes,'')))>0)
  where source.owner_id=actor and (source.id=target_id or repayment.id=target_id) group by source.id
 loop
  if related.voided_at is not null or related.type<>'contribution' or related.amount<related.allocated then raise exception 'Archive linked repayments first, or restore the source payment before restoring its repayment.';end if;
 end loop;
end$$;
revoke all on function public.set_transaction_archive(uuid,boolean,timestamptz,text) from public,anon;
grant execute on function public.set_transaction_archive(uuid,boolean,timestamptz,text) to authenticated;
