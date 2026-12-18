alter table public.members add column covers_unresolved boolean not null default false;
-- Preserve the existing collector on upgrade.
update public.members set covers_unresolved = is_me;
create unique index members_one_unresolved on public.members(owner_id) where covers_unresolved;

create function public.set_unresolved_member(target_member uuid default null)
returns void language plpgsql security invoker set search_path='' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or not coalesce(private.club_admin(),false) then
    raise exception 'Administrator access required.' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  if target_member is not null and not exists (
    select 1 from public.members where owner_id=actor and id=target_member
  ) then raise exception 'Player not found.'; end if;
  update public.members set covers_unresolved=false where owner_id=actor and covers_unresolved;
  if target_member is not null then
    update public.members set covers_unresolved=true where owner_id=actor and id=target_member;
  end if;
end $$;
revoke all on function public.set_unresolved_member(uuid) from public,anon;
grant execute on function public.set_unresolved_member(uuid) to authenticated;

-- Keep prior records when an administrator corrects fees or payments.
create table public.ledger_correction_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  record_type text not null check (record_type in ('dues', 'transactions')),
  record_id uuid not null,
  previous_record jsonb not null,
  corrected_record jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.ledger_correction_events enable row level security;
create policy ledger_corrections_read on public.ledger_correction_events
  for select to authenticated using (owner_id=(select private.club_owner()));
create policy ledger_corrections_insert on public.ledger_correction_events
  for insert to authenticated with check (owner_id=(select auth.uid()) and (select private.club_admin()));
revoke all on public.ledger_correction_events from anon,authenticated;
grant select,insert on public.ledger_correction_events to authenticated;
create index ledger_corrections_record on public.ledger_correction_events(owner_id,record_type,record_id,created_at);

create function public.audit_ledger_correction() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if (to_jsonb(old)-array['updated_at','voided_at','void_reason'])
     is distinct from (to_jsonb(new)-array['updated_at','voided_at','void_reason']) then
    insert into public.ledger_correction_events(owner_id,record_type,record_id,previous_record,corrected_record)
      values(new.owner_id,tg_table_name,new.id,to_jsonb(old),to_jsonb(new));
  end if;
  return new;
end $$;
create trigger audit_due_correction after update on public.dues
  for each row execute function public.audit_ledger_correction();
create trigger audit_payment_correction after update on public.transactions
  for each row execute function public.audit_ledger_correction();
revoke all on function public.audit_ledger_correction() from public,anon,authenticated;
