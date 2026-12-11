-- Disposable fixtures, including all history events, roll back at the end.
begin;
do $$begin perform set_config('request.jwt.claim.sub',(select user_id::text from private.ledger_administrator limit 1),true);end$$;
set local role authenticated;
do $$
declare m uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); linked uuid:=gen_random_uuid(); stamp timestamptz; failed boolean;
begin
 insert into public.members(id,owner_id,name) values(m,auth.uid(),'Disposable archive verification');
 insert into public.transactions(id,owner_id,member_id,type,amount,payment_method,transaction_date,description,notes)
 values(p,auth.uid(),m,'contribution',10,'cash','2026-11-01T12:00:00+06:00','Keep original payment','Original note');
 select updated_at into stamp from public.transactions where id=p;
 perform public.set_transaction_archive(p,true,stamp,'Keep for recovery');
 if exists(select 1 from public.transactions where id=p and voided_at is null) then raise exception 'Archive stayed active';end if;
 failed:=false;
 begin update public.transactions set amount=11,voided_at=null,void_reason=null where id=p;exception when raise_exception then failed:=true;end;
 if not failed then raise exception 'Restore modified financial values';end if;
 perform public.set_transaction_archive(p,false,stamp);
 if not exists(select 1 from public.transactions where id=p and voided_at is null and amount=10 and notes='Original note' and transaction_date='2026-11-01T12:00:00+06:00'::timestamptz) then raise exception 'Restore changed original data';end if;
 if (select count(*) from public.transaction_archive_events where transaction_id=p)<>2 then raise exception 'Archive history was not recorded';end if;
 failed:=false;
 begin perform public.set_transaction_archive(p,true,stamp-interval '1 day');exception when serialization_failure then failed:=true;end;
 if not failed then raise exception 'Stale archive was allowed';end if;
 insert into public.transactions(id,owner_id,member_id,type,amount,payment_method) values(l,auth.uid(),m,'loan_received',10,'cash'),(r,auth.uid(),m,'loan_repayment',5,'cash');
 perform public.set_transaction_archive(r,true,stamp);perform public.set_transaction_archive(l,true,stamp);
 set constraints all immediate;
 failed:=false;
 begin perform public.set_transaction_archive(r,false,stamp);exception when raise_exception then failed:=true;end;
 if not failed or exists(select 1 from public.transactions where id=r and voided_at is null) then raise exception 'Invalid loan repayment restored';end if;
 perform public.set_transaction_archive(l,false,stamp);perform public.set_transaction_archive(r,false,stamp);
 insert into public.transactions(id,owner_id,member_id,type,amount,payment_method,notes) values(linked,auth.uid(),m,'loan_repayment',2,'cash','[Linked transaction: '||p::text||']');
 failed:=false;
 begin perform public.set_transaction_archive(p,true,stamp);exception when raise_exception then failed:=true;end;
 if not failed then raise exception 'Linked payment was archived before its repayment';end if;
 perform public.set_transaction_archive(linked,true,stamp);perform public.set_transaction_archive(p,true,stamp);
 failed:=false;
 begin perform public.set_transaction_archive(linked,false,stamp);exception when raise_exception then failed:=true;end;
 if not failed then raise exception 'Linked repayment restored before its source';end if;
 perform public.set_transaction_archive(p,false,stamp);perform public.set_transaction_archive(linked,false,stamp);
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);failed:=false;
 begin perform public.set_transaction_archive(p,true,stamp);exception when insufficient_privilege then failed:=true;end;
 if not failed then raise exception 'Non-admin was allowed';end if;
end$$;
rollback;
select not has_function_privilege('anon','public.set_transaction_archive(uuid,boolean,timestamptz,text)','execute') as anonymous_blocked;
