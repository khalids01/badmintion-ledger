-- Previously recorded cash returns remain cash outflows. No new loan funding
-- or loan settlement may be recorded while lending is disabled.
create or replace function public.validate_loan_balances() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.voided_at is null and
     (new.type='loan_received' or new.personal_settlement='loan') then
    raise exception 'Loan accounting is disabled. Record documented contributions or expenses.';
  end if;
  return new;
end $$;

-- Archive the opening reconciliation adjustment, never a documented receipt.
-- Independently documented cash returns remain active.
update public.transactions
set voided_at=now(), void_reason='Archived: opening reconciliation was inferred spending, not a documented loan'
where type='loan_received' and voided_at is null
  and notes like '%reconciliation adjustment using the owner-provided formula%';
