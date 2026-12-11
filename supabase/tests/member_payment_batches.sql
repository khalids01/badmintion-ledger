-- Run as a database owner (for example in SQL Editor). Every fixture is rolled back.
begin;
do $$begin
 perform set_config('request.jwt.claim.sub',(select user_id::text from private.ledger_administrator limit 1),true);
end$$;
set local role authenticated;
do $$
declare
 m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 lender uuid:=gen_random_uuid(); repayment uuid:=gen_random_uuid();
 stamp timestamptz; payload jsonb; failed boolean:=false;
begin
 insert into public.members(id,owner_id,name) values(m,auth.uid(),'Disposable payment batch verification');
 payload:=jsonb_build_array(
  jsonb_build_object('id',a,'action','create','values',jsonb_build_object('type','contribution','amount','11','transaction_date','2026-12-11T12:00:00+06:00','description','Test A')),
  jsonb_build_object('id',b,'action','create','values',jsonb_build_object('type','contribution','amount','12','transaction_date','2026-12-11T12:00:00+06:00','description','Test B'))
 );
 if public.save_member_payments(m,payload)<>2 then raise exception 'Batch did not save both payments'; end if;
 if public.save_member_payments(m,payload)<>0 then raise exception 'Retry duplicated payments'; end if;
 select updated_at into stamp from public.transactions where id=a;
 begin
  perform public.save_member_payments(m,jsonb_build_array(
   jsonb_build_object('id',a,'action','update','expected_updated_at',stamp,'values',jsonb_build_object('type','contribution','amount','99','transaction_date','2026-12-11T12:00:00+06:00')),
   jsonb_build_object('id',b,'action','delete','expected_updated_at',stamp-interval '1 day')
  ));
 exception when serialization_failure then failed:=true;
 end;
 if not failed or (select amount from public.transactions where id=a)<>11 then raise exception 'Stale batch was not atomic'; end if;
 insert into public.transactions(id,owner_id,member_id,type,amount,payment_method) values(lender,auth.uid(),m,'loan_received',20,'cash');
 insert into public.transactions(id,owner_id,member_id,type,amount,payment_method,notes)
 values(repayment,auth.uid(),m,'loan_repayment',5,'cash','[Linked transaction: '||a::text||']');
 failed:=false;
 begin
  perform public.save_member_payments(m,jsonb_build_array(
   jsonb_build_object('id',c,'action','create','values',jsonb_build_object('type','contribution','amount','13','transaction_date','2026-12-11T12:00:00+06:00')),
   jsonb_build_object('id',a,'action','update','expected_updated_at',stamp,'values',jsonb_build_object('type','contribution','amount','4','transaction_date','2026-12-11T12:00:00+06:00'))
  ));
 exception when raise_exception then failed:=true;
 end;
 if not failed or exists(select 1 from public.transactions where id=c) or (select amount from public.transactions where id=a)<>11 then
  raise exception 'Linked repayment check failed to roll back the whole batch';
 end if;
 perform public.save_member_payments(m,jsonb_build_array(jsonb_build_object('id',b,'action','delete','expected_updated_at',stamp)));
 if not exists(select 1 from public.transactions where id=b and voided_at is not null) then raise exception 'Deleted payment history was lost'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 failed:=false;
 begin perform public.save_member_payments(m,payload); exception when insufficient_privilege then failed:=true; end;
 if not failed then raise exception 'Non-administrator was permitted'; end if;
end$$;
rollback;
select not has_function_privilege('anon','public.save_member_payments(uuid,jsonb)','execute') as anonymous_blocked,
 not prosecdef as respects_rls from pg_proc where oid='public.save_member_payments(uuid,jsonb)'::regprocedure;
