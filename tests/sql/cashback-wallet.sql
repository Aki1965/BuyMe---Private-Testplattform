-- Integration test for an isolated database with the BuyMe Test migrations applied.
begin;

insert into auth.users(id,email_confirmed_at) values
  ('b1000000-0000-0000-0000-000000000001',now()),
  ('b1000000-0000-0000-0000-000000000002',now()),
  ('b1000000-0000-0000-0000-000000000003',now()),
  ('b1000000-0000-0000-0000-000000000004',now());

insert into buyme_private.accounts(id,auth_user_id)
select id,id from auth.users where id::text like 'b1000000-0000-0000-0000-00000000000_';
insert into buyme_private.org_members(org_id,account_id,role)
values ('b0726bc1-b4e9-4bf3-8c4d-d95003782eb2','b1000000-0000-0000-0000-000000000003','owner');
insert into buyme_private.staff_permissions(account_id,permission)
values ('b1000000-0000-0000-0000-000000000004','moderation');

do $$
begin
  if (select cashback_cents from public.bm_catalog_offers
      where offer_id='fc900506-663e-423e-ad6f-ccd54a095cb0') is distinct from 500 then
    raise exception 'Missing default cashback on the tablet fixture';
  end if;
  if not exists(select 1 from buyme_private.preview_cashback_fees(10000) where net_cents=1500 and vat_cents=285)
    or not exists(select 1 from buyme_private.preview_cashback_fees(500) where net_cents=75 and vat_cents=14)
    or not exists(select 1 from buyme_private.preview_cashback_fees(10) where net_cents=2 and vat_cents=0) then
    raise exception 'Wrong fee rounding';
  end if;
end $$;

set local role authenticated;
do $$
declare
  tablet uuid := 'fc900506-663e-423e-ad6f-ccd54a095cb0';
  draft jsonb := '{"org_id":"b0726bc1-b4e9-4bf3-8c4d-d95003782eb2","title":"Test-Fernseher","description":"Testbeschreibung","price_cents":20000,"shipping_de_cents":0,"delivery":"3 Tage"}';
  offer jsonb;
  quote jsonb;
  checkout jsonb;
  receipt jsonb;
  wallet jsonb;
  state jsonb;
begin
  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000003',true);
  perform set_config('request.jwt.claims','{"sub":"b1000000-0000-0000-0000-000000000003","aal":"aal1"}',true);
  begin
    perform public.bm_preview_offer_workflow('save_offer',draft);
    raise exception 'Missing cashback was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.bm_preview_offer_workflow('save_offer',draft||'{"cashback_cents":0}');
    raise exception 'Zero cashback was accepted';
  exception when invalid_parameter_value then null;
  end;
  offer:=public.bm_preview_offer_workflow('save_offer',draft||'{"cashback_cents":10000}');

  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000004',true);
  perform set_config('request.jwt.claims','{"sub":"b1000000-0000-0000-0000-000000000004","aal":"aal1"}',true);
  begin
    perform public.bm_preview_offer_workflow('approve_offer',offer);
    raise exception 'AAL1 moderator approved an offer';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims','{"sub":"b1000000-0000-0000-0000-000000000004","aal":"aal2"}',true);
  perform public.bm_preview_offer_workflow('approve_offer',offer);

  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"b1000000-0000-0000-0000-000000000001","aal":"aal1"}',true);
  perform public.bm_preview_buyer_checkout('quantity',jsonb_build_object('offer_id',tablet,'quantity',2));
  quote:=public.bm_preview_buyer_checkout('add',jsonb_build_object('offer_id',offer->>'id'));
  checkout:=jsonb_build_object('request_id',gen_random_uuid(),'quote',quote->>'quote');
  if (quote->>'cashback_cents')::integer is distinct from 11000
      or (quote->>'total_cents')::integer is distinct from 29980 then
    raise exception 'Wrong quantity-dependent quote or charge amount';
  end if;
  receipt:=public.bm_preview_buyer_checkout('checkout',checkout);
  if receipt is distinct from public.bm_preview_buyer_checkout('checkout',checkout)
      or receipt is distinct from public.bm_preview_buyer_checkout('receipt',jsonb_build_object('id',receipt->>'id')) then
    raise exception 'Checkout retry or receipt reread changed the order';
  end if;
  wallet:=public.bm_preview_buyer_checkout('wallet');
  if (wallet->>'available_cents')::integer is distinct from 11000
      or (wallet->>'pending_cents')::integer is distinct from 0
      or jsonb_array_length(wallet->'entries') is distinct from 2
      or wallet->'entries'->0 ? 'fee_net_cents' then
    raise exception 'Missing, duplicate or unsafe wallet credit';
  end if;

  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000002',true);
  perform set_config('request.jwt.claims','{"sub":"b1000000-0000-0000-0000-000000000002","aal":"aal1"}',true);
  wallet:=public.bm_preview_buyer_checkout('wallet',jsonb_build_object('buyer_id','b1000000-0000-0000-0000-000000000001'));
  state:=public.bm_preview_offer_workflow('state');
  if (wallet->>'available_cents')::integer is distinct from 0
      or wallet->'entries' is distinct from '[]'::jsonb
      or state->'billing' is distinct from '[]'::jsonb
      or state->'deals' is distinct from '[]'::jsonb then
    raise exception 'Cross-account wallet or billing access';
  end if;
  begin
    perform public.bm_preview_buyer_checkout('receipt',jsonb_build_object('id',receipt->>'id'));
    raise exception 'Another buyer could read the receipt';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from buyme_private.preview_wallet_entries;
    raise exception 'Direct wallet table read was allowed';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub','b1000000-0000-0000-0000-000000000003',true);
  perform set_config('request.jwt.claims','{"sub":"b1000000-0000-0000-0000-000000000003","aal":"aal1"}',true);
  state:=public.bm_preview_offer_workflow('state');
  if jsonb_array_length(state->'deals') is distinct from 2
      or jsonb_array_length(state->'billing') is distinct from 2
      or not exists(select 1 from jsonb_array_elements(state->'billing') x
        where (x->>'cashback_cents')::int=10000 and (x->>'fee_net_cents')::int=1500 and (x->>'fee_vat_cents')::int=285) then
    raise exception 'Supplier did not receive the stored fee breakdown';
  end if;
end $$;
rollback;
