-- Disposable fixtures; run as a database owner. No production ledger records persist.
begin;
do $$begin perform set_config('request.jwt.claim.sub',(select user_id::text from private.ledger_administrator limit 1),true);end$$;
set local role authenticated;
do $$
declare m uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); category uuid; payload jsonb; tx_values jsonb; expense_values jsonb; stamp timestamptz; failed boolean; op jsonb;
begin
 select id into category from public.expense_categories where owner_id=auth.uid() and is_active limit 1;
 tx_values:=jsonb_build_object('type','contribution','amount','50','transaction_date','2026-12-11T12:00:00+06:00','member_id',m,'paid_by_member_id',null,'category_id',null,'funding_source',null,'personal_settlement',null,'payment_method','cash','description','AI rollback verification','notes',null);
 expense_values:=tx_values||jsonb_build_object('type','expense','amount','20','member_id',null,'category_id',category,'funding_source','group_funds');
 payload:=jsonb_build_array(
  jsonb_build_object('table','members','action','create','id',m,'after',jsonb_build_object('name','Disposable AI draft test','is_active',true,'notes',null)),
  jsonb_build_object('table','transactions','action','create','id',p,'after',tx_values),
  jsonb_build_object('table','transactions','action','create','id',e,'after',expense_values)
 );
 if public.apply_ai_changes(payload)<>3 then raise exception 'Mixed-table batch did not save'; end if;
 if public.apply_ai_changes(payload)<>0 then raise exception 'Retry duplicated changes'; end if;
 select updated_at into stamp from public.members where id=m;
 failed:=false;
 begin
  perform public.apply_ai_changes(jsonb_build_array(
   jsonb_build_object('table','members','action','update','id',m,'expectedUpdatedAt',stamp,'after',jsonb_build_object('name','Should roll back','is_active',true,'notes',null)),
   jsonb_build_object('table','transactions','action','update','id',p,'expectedUpdatedAt',stamp-interval '1 day','after',tx_values||jsonb_build_object('amount','99'))
  ));
 exception when serialization_failure then failed:=true; end;
 if not failed or (select name from public.members where id=m)<>'Disposable AI draft test' then raise exception 'Conflict did not roll back the whole mixed batch'; end if;
 insert into public.transactions(id,owner_id,member_id,type,amount,payment_method) values(l,auth.uid(),m,'loan_received',100,'cash');
 insert into public.transactions(id,owner_id,member_id,type,amount,payment_method,notes) values(r,auth.uid(),m,'loan_repayment',10,'cash','[Linked transaction: '||p::text||']');
 failed:=false;
 begin
  perform public.apply_ai_changes(jsonb_build_array(jsonb_build_object('table','transactions','action','update','id',r,'expectedUpdatedAt',stamp,'after',tx_values||jsonb_build_object('type','loan_repayment','amount','60','notes','[Linked transaction: '||p::text||']'))));
 exception when raise_exception then failed:=true; end;
 if not failed or (select amount from public.transactions where id=r)<>10 then raise exception 'Linked allocation was not protected'; end if;
 failed:=false;
 begin
  perform public.apply_ai_changes(jsonb_build_array(jsonb_build_object('table','members','action','update','id',m,'expectedUpdatedAt',stamp,'after',jsonb_build_object('name','Attempt','is_active',true,'notes',null,'is_me',true))));
 exception when raise_exception then failed:=true; end;
 if not failed then raise exception 'Protected member field was allowed'; end if;
 failed:=false;
 begin
  perform public.apply_ai_changes(jsonb_build_array(jsonb_build_object('table','transactions','action','create','id',gen_random_uuid(),'after',tx_values||jsonb_build_object('type','loan_repayment','amount','91'))));
  set constraints all immediate;
 exception when raise_exception then failed:=true; end;
 if not failed then raise exception 'Negative loan balance was allowed'; end if;
 perform public.apply_ai_changes(jsonb_build_array(jsonb_build_object('table','transactions','action','delete','id',e,'expectedUpdatedAt',stamp,'after',expense_values)));
 if not exists(select 1 from public.transactions where id=e and voided_at is not null) then raise exception 'Deleted expense lost its history'; end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);failed:=false;
 begin perform public.apply_ai_changes(payload);exception when insufficient_privilege then failed:=true;end;
 if not failed then raise exception 'Non-admin was allowed to write'; end if;
end$$;
rollback;
select not has_function_privilege('anon','public.apply_ai_changes(jsonb)','execute') as anonymous_blocked, not prosecdef as respects_rls from pg_proc where oid='public.apply_ai_changes(jsonb)'::regprocedure;
