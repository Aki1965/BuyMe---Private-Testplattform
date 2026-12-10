-- BuyMe Test only. These credits and provider fees have no monetary settlement.
begin;

alter table buyme_private.preview_offer_versions add column cashback_cents integer;
alter table public.bm_catalog_offers add column cashback_cents integer;

update buyme_private.preview_offer_versions v
set cashback_cents=case when o.title ilike '%tablet%' then 500 else 1000 end
from public.bm_offers o where o.id=v.offer_id;

update public.bm_catalog_offers c set cashback_cents=coalesce((
  select v.cashback_cents from public.bm_offers o
  join buyme_private.preview_offer_versions v on v.offer_id=o.id and v.revision=o.revision
  where o.id=c.offer_id
),case when c.title ilike '%tablet%' then 500 else 1000 end);

alter table buyme_private.preview_offer_versions alter column cashback_cents set not null,
  add constraint preview_offer_cashback_range check (cashback_cents between 1 and 10000000);
alter table public.bm_catalog_offers alter column cashback_cents set not null,
  add constraint preview_catalog_cashback_range check (cashback_cents between 1 and 10000000);

create function buyme_private.preview_cashback_fees(cashback bigint)
returns table(net_cents bigint,vat_cents bigint)
language sql immutable strict set search_path=pg_catalog
as $$
  select net,round(net::numeric*19/100)::bigint
  from (select round(cashback::numeric*15/100)::bigint as net) rounded
$$;
revoke all on function buyme_private.preview_cashback_fees(bigint) from public,anon,authenticated,service_role;

create table buyme_private.preview_wallet_entries (
  deal_id uuid primary key references public.bm_deals(id),
  order_id uuid not null references buyme_private.preview_orders(id),
  buyer_id uuid not null references buyme_private.accounts(id),
  seller_org_id uuid not null references buyme_private.organizations(id),
  offer_title text not null,
  quantity integer not null check (quantity between 1 and 20),
  unit_price_cents integer not null check (unit_price_cents between 1 and 10000000),
  cashback_cents bigint not null check (cashback_cents between 1 and 200000000),
  fee_net_cents bigint not null check (fee_net_cents >= 0),
  fee_vat_cents bigint not null check (fee_vat_cents >= 0),
  status text not null check (status in ('pending','available')),
  created_at timestamptz not null default now()
);
create index preview_wallet_buyer_idx on buyme_private.preview_wallet_entries(buyer_id,created_at desc,deal_id);
create index preview_wallet_seller_idx on buyme_private.preview_wallet_entries(seller_org_id,created_at desc,deal_id);
create index preview_wallet_order_idx on buyme_private.preview_wallet_entries(order_id);
alter table buyme_private.preview_wallet_entries enable row level security;
revoke all on buyme_private.preview_wallet_entries from public,anon,authenticated,service_role;

create or replace function buyme_private.preview_offer_workflow(action text, payload jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  actor uuid := buyme_private.current_account();
  is_moderator boolean;
  has_mfa boolean := coalesce(auth.jwt()->>'aal' = 'aal2',false);
  org buyme_private.organizations%rowtype;
  offer public.bm_offers%rowtype;
  version buyme_private.preview_offer_versions%rowtype;
  title_value text;
  terms_value text;
  delivery_value text;
  reason_value text := btrim(coalesce(payload->>'reason',''));
  price integer;
  cashback integer;
  de integer;
  at integer;
  target uuid;
begin
  if actor is null then raise insufficient_privilege using message = 'Account unavailable'; end if;
  if payload is null or jsonb_typeof(payload) <> 'object' or octet_length(payload::text)>8192 then
    raise invalid_parameter_value using message = 'Ungültige Eingaben';
  end if;
  select exists (select 1 from buyme_private.staff_permissions p
    where p.account_id=actor and p.permission='moderation') into is_moderator;

  if action='state' then
    return jsonb_build_object(
      'provider_request',(select jsonb_build_object('display_name',o.display_name,'status',o.status,'reason',
        (select e.reason from buyme_private.preview_moderation_events e where e.org_id=o.id and e.decision='provider_rejected'
         order by e.created_at desc limit 1)) from buyme_private.preview_provider_requests r
        join buyme_private.organizations o on o.id=r.org_id where r.account_id=actor),
      'organizations',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.display_name) order by o.display_name),'[]')
        from buyme_private.org_members m join buyme_private.organizations o on o.id=m.org_id
        where m.account_id=actor and m.active and o.status='active' and m.role in ('owner','operator')),
      'offers',(select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
        select o.id,o.seller_org_id,o.title,o.terms,o.status,o.revision,v.price_cents,v.shipping_de_cents,v.shipping_at_cents,v.delivery,v.cashback_cents,
          (select e.reason from buyme_private.preview_moderation_events e
           where e.offer_id=o.id and e.revision=o.revision and e.decision='offer_rejected'
           order by e.created_at desc limit 1) as rejection_reason
        from public.bm_offers o join buyme_private.org_members m on m.org_id=o.seller_org_id and m.account_id=actor
          join buyme_private.organizations g on g.id=m.org_id and g.status='active'
          join buyme_private.preview_offer_versions v on v.offer_id=o.id and v.revision=o.revision
        where m.active and m.role in ('owner','operator') order by o.created_at desc limit 100) t),
      'billing_enabled',exists(select 1 from buyme_private.org_members m
        join buyme_private.organizations g on g.id=m.org_id and g.status='active'
        where m.account_id=actor and m.active and m.role in ('owner','billing')),
      'deals',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc,t.deal_id),'[]') from (
        select w.deal_id,w.order_id,w.created_at,w.offer_title,w.quantity,w.unit_price_cents,
          w.cashback_cents,w.fee_net_cents,w.fee_vat_cents,w.status
        from buyme_private.preview_wallet_entries w
        join buyme_private.org_members m on m.org_id=w.seller_org_id and m.account_id=actor
        join buyme_private.organizations g on g.id=m.org_id and g.status='active'
        where m.active and m.role in ('owner','operator')
        order by w.created_at desc,w.deal_id limit 100) t),
      'billing',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc,t.deal_id),'[]') from (
        select w.deal_id,w.order_id,w.created_at,w.offer_title,w.quantity,w.unit_price_cents,
          w.cashback_cents,w.fee_net_cents,w.fee_vat_cents,w.status
        from buyme_private.preview_wallet_entries w
        join buyme_private.org_members m on m.org_id=w.seller_org_id and m.account_id=actor
        join buyme_private.organizations g on g.id=m.org_id and g.status='active'
        where m.active and m.role in ('owner','billing')
        order by w.created_at desc,w.deal_id limit 100) t),
      'moderator',is_moderator,'moderation_ready',is_moderator and has_mfa,
      'provider_queue',case when is_moderator and has_mfa then
        (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
           select o.id,o.display_name from buyme_private.organizations o
           join buyme_private.preview_provider_requests r on r.org_id=o.id
           where o.status='pending' and r.account_id<>actor order by r.created_at limit 100) t) else '[]'::jsonb end,
      'offer_queue',case when is_moderator and has_mfa then
        (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
           select o.id,o.title,o.terms,o.revision,g.display_name,v.price_cents,v.shipping_de_cents,v.shipping_at_cents,v.delivery,v.cashback_cents
           from public.bm_offers o join buyme_private.organizations g on g.id=o.seller_org_id
             join buyme_private.preview_offer_versions v on v.offer_id=o.id and v.revision=o.revision
           where o.status='pending' and g.status='active' and not exists(
             select 1 from buyme_private.org_members m where m.org_id=g.id and m.account_id=actor)
           order by o.created_at limit 100) t) else '[]'::jsonb end);
  end if;

  if action='request_provider' then
    title_value := btrim(coalesce(payload->>'name',''));
    if char_length(title_value) not between 2 and 100 then
      raise invalid_parameter_value using message='Bitte einen Anbieternamen mit 2 bis 100 Zeichen eingeben';
    end if;
    perform 1 from buyme_private.accounts where id=actor for update;
    if exists(select 1 from buyme_private.preview_provider_requests where account_id=actor) then
      raise invalid_parameter_value using message='Für dieses Konto gibt es bereits einen Anbieterantrag';
    end if;
    insert into buyme_private.organizations(display_name) values(title_value) returning id into target;
    insert into buyme_private.preview_provider_requests(account_id,org_id) values(actor,target);
    return jsonb_build_object('status','pending');
  end if;

  if action in ('approve_provider','reject_provider','approve_offer','reject_offer')
      and not (is_moderator and has_mfa) then
    raise insufficient_privilege using message='Moderatorzugang mit MFA erforderlich';
  end if;
  if action in ('reject_provider','reject_offer') and char_length(reason_value) not between 3 and 500 then
    raise invalid_parameter_value using message='Bitte eine Begründung mit 3 bis 500 Zeichen eingeben';
  end if;

  if action in ('approve_provider','reject_provider') then
    select o.* into org from buyme_private.organizations o
      join buyme_private.preview_provider_requests r on r.org_id=o.id
      where o.id=(payload->>'org_id')::uuid and r.account_id<>actor for update of o;
    if org.id is null or org.status<>'pending' then
      raise insufficient_privilege using message='Kein offener Anbieterantrag für diese Prüfung';
    end if;
    if action='approve_provider' then
      update buyme_private.organizations set status='active' where id=org.id;
      insert into buyme_private.org_members(org_id,account_id,role)
        select org.id,account_id,'owner' from buyme_private.preview_provider_requests where org_id=org.id;
    else
      update buyme_private.organizations set status='blocked' where id=org.id;
    end if;
    insert into buyme_private.preview_moderation_events(actor_id,org_id,decision,reason)
      values(actor,org.id,case when action='approve_provider' then 'provider_approved' else 'provider_rejected' end,left(reason_value,500));
    return jsonb_build_object('status',case when action='approve_provider' then 'active' else 'blocked' end);
  end if;

  if action is null or action not in ('save_offer','pause_offer','approve_offer','reject_offer') then
    raise invalid_parameter_value using message='Aktion unbekannt';
  end if;
  target := (payload->>'id')::uuid;
  if target is not null then
    select * into offer from public.bm_offers where id=target for update;
    if offer.id is null or (action in ('save_offer','pause_offer') and not buyme_private.can_operate_org(offer.seller_org_id))
      or (action in ('approve_offer','reject_offer') and exists(
        select 1 from buyme_private.org_members m where m.org_id=offer.seller_org_id and m.account_id=actor))
      or not exists(select 1 from buyme_private.preview_offer_versions v
        where v.offer_id=offer.id and v.revision=offer.revision) then
      raise insufficient_privilege using message='Testangebot nicht verfügbar';
    end if;
    if (payload->>'revision')::integer is distinct from offer.revision then
      raise serialization_failure using message='Das Angebot wurde geändert. Bitte neu laden.';
    end if;
  elsif action<>'save_offer' then
    raise invalid_parameter_value using message='Angebots-ID fehlt';
  end if;

  if action in ('approve_offer','reject_offer') then
    select * into org from buyme_private.organizations where id=offer.seller_org_id and status='active' for share;
    if org.id is null or offer.status<>'pending' or exists(select 1 from buyme_private.org_members m
      where m.org_id=offer.seller_org_id and m.account_id=actor) then
      raise insufficient_privilege using message='Angebot kann nicht freigegeben oder abgelehnt werden';
    end if;
    if action='approve_offer' then
      select * into strict version from buyme_private.preview_offer_versions v
        where v.offer_id=offer.id and v.revision=offer.revision;
      update public.bm_offers set status='active',expires_at=now()+interval '90 days' where id=offer.id
        returning * into offer;
      insert into public.bm_catalog_offers(offer_id,title,seller_name,display_price,expires_at,
        description,shipping_de_cents,shipping_at_cents,delivery,cashback_cents)
        values(offer.id,offer.title,org.display_name,
          replace(to_char(version.price_cents::numeric/100,'FM999999990.00'),'.',',')||' €',offer.expires_at,
          offer.terms,version.shipping_de_cents,version.shipping_at_cents,version.delivery,version.cashback_cents)
        on conflict(offer_id) do update set title=excluded.title,seller_name=excluded.seller_name,
          display_price=excluded.display_price,expires_at=excluded.expires_at,description=excluded.description,
          shipping_de_cents=excluded.shipping_de_cents,shipping_at_cents=excluded.shipping_at_cents,delivery=excluded.delivery,
          cashback_cents=excluded.cashback_cents;
    else
      update public.bm_offers set status='rejected' where id=offer.id returning * into offer;
    end if;
    insert into buyme_private.preview_moderation_events(actor_id,org_id,offer_id,revision,decision,reason)
      values(actor,org.id,offer.id,offer.revision,
        case when action='approve_offer' then 'offer_approved' else 'offer_rejected' end,left(reason_value,500));
    return jsonb_build_object('status',offer.status);
  end if;

  if not buyme_private.can_operate_org(coalesce(offer.seller_org_id,(payload->>'org_id')::uuid)) then
    raise insufficient_privilege using message='Anbieterzugang für dieses Angebot erforderlich';
  end if;
  if action='pause_offer' then
    if offer.status<>'active' then raise invalid_parameter_value using message='Das Angebot ist nicht aktiv'; end if;
    update public.bm_offers set status='paused' where id=offer.id;
    delete from public.bm_catalog_offers where offer_id=offer.id;
    return jsonb_build_object('status','paused');
  end if;

  title_value := btrim(coalesce(payload->>'title',''));
  terms_value := btrim(coalesce(payload->>'description',''));
  delivery_value := btrim(coalesce(payload->>'delivery',''));
  if char_length(title_value) not between 5 and 100 or char_length(terms_value) not between 10 and 1500
      or char_length(delivery_value) not between 3 and 120 then
    raise invalid_parameter_value using message='Bitte Titel, Beschreibung und Lieferzeit vollständig ausfüllen';
  end if;
  if coalesce(payload->>'price_cents','') !~ '^[0-9]{1,8}$'
     or coalesce(payload->>'shipping_de_cents','0') !~ '^[0-9]{1,7}$'
     or coalesce(payload->>'shipping_at_cents','0') !~ '^[0-9]{1,7}$' then
    raise invalid_parameter_value using message='Bitte gültige Preise mit maximal zwei Nachkommastellen eingeben';
  end if;
  if coalesce(payload->>'cashback_cents','') !~ '^[0-9]{1,8}$' then
    raise invalid_parameter_value using message='Bitte einen gültigen Cashback-Betrag eingeben';
  end if;
  cashback := (payload->>'cashback_cents')::integer;
  if cashback not between 1 and 10000000 then
    raise invalid_parameter_value using message='Cashback muss zwischen 0,01 € und 100.000,00 € liegen';
  end if;
  price := (payload->>'price_cents')::integer;
  de := (payload->>'shipping_de_cents')::integer;
  at := (payload->>'shipping_at_cents')::integer;
  if price not between 1 and 10000000 or de>1000000 or at>1000000 or num_nonnulls(de,at)=0 then
    raise invalid_parameter_value using message='Bitte gültigen Preis und mindestens ein Lieferland angeben';
  end if;
  if offer.id is null then
    insert into public.bm_offers(seller_org_id,title,terms,status,expires_at)
      values((payload->>'org_id')::uuid,title_value,terms_value,'pending',now()+interval '90 days') returning * into offer;
  else
    update public.bm_offers set title=title_value,terms=terms_value,status='pending',revision=revision+1
      where id=offer.id returning * into offer;
    delete from public.bm_catalog_offers where offer_id=offer.id;
  end if;
  insert into buyme_private.preview_offer_versions(offer_id,revision,price_cents,shipping_de_cents,shipping_at_cents,delivery,cashback_cents)
    values(offer.id,offer.revision,price,de,at,delivery_value,cashback);
  return jsonb_build_object('id',offer.id,'revision',offer.revision,'status','pending');
end;
$$;

create or replace function buyme_private.preview_cart_quote(buyer uuid,country text)
returns jsonb language sql stable set search_path=pg_catalog
as $$
  with items as (
    select i.offer_id,i.quantity,c.title,c.description,c.seller_name,c.delivery,
      c.shipping_de_cents,c.shipping_at_cents,o.seller_org_id,o.revision,v.price_cents,v.cashback_cents,
      v.cashback_cents::bigint*i.quantity as cashback_total_cents,
      case country when 'DE' then v.shipping_de_cents else v.shipping_at_cents end as shipping_cents
    from buyme_private.preview_cart_items i
    join public.bm_offers o on o.id=i.offer_id
    left join buyme_private.organizations g on g.id=o.seller_org_id and g.status='active'
    left join public.bm_catalog_offers c on c.offer_id=i.offer_id and c.expires_at>now() and o.status='active' and g.id is not null
    left join buyme_private.preview_offer_versions v on v.offer_id=c.offer_id and v.revision=o.revision
    where i.buyer_id=buyer
  ), totals as (
    select coalesce(jsonb_agg(to_jsonb(items) order by offer_id),'[]') as items,
      coalesce(sum(price_cents*quantity),0) as goods,
      coalesce(sum(cashback_total_cents),0) as cashback,
      count(*)>0 and coalesce(bool_and(price_cents is not null and shipping_cents is not null and cashback_cents is not null),false) as valid
    from items
  ), deliveries as (
    select coalesce(sum(shipping_cents),0) as shipping
    from (select distinct seller_org_id,shipping_cents from items where shipping_cents is not null) d
  )
  select jsonb_build_object('items',items,'goods_cents',goods,'shipping_cents',shipping,
    'total_cents',goods+shipping,'cashback_cents',cashback,'valid',valid,'country',country)
  from totals cross join deliveries
$$;
revoke all on function buyme_private.preview_cart_quote(uuid,text) from public,anon,authenticated,service_role;

create or replace function buyme_private.preview_buyer_checkout(action text,payload jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog
as $$
declare
  buyer uuid := buyme_private.current_account();
  country text := coalesce(payload->>'country','DE');
  target uuid;
  qty integer;
  result jsonb;
  request_key uuid;
  receipt buyme_private.preview_orders%rowtype;
  line jsonb;
  deal uuid;
  deals uuid[] := '{}';
begin
  if buyer is null then raise insufficient_privilege using message='Bitte mit einem aktiven Testkonto anmelden'; end if;
  if payload is null or jsonb_typeof(payload)<>'object' or octet_length(payload::text)>4096 or country not in ('DE','AT') then
    raise invalid_parameter_value using message='Ungültige Testbestellung oder Lieferland';
  end if;
  if action='wallet' then
    return jsonb_build_object(
      'available_cents',coalesce((select sum(w.cashback_cents) from buyme_private.preview_wallet_entries w
        where w.buyer_id=buyer and w.status='available'),0),
      'pending_cents',coalesce((select sum(w.cashback_cents) from buyme_private.preview_wallet_entries w
        where w.buyer_id=buyer and w.status='pending'),0),
      'entries',(select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc,t.deal_id),'[]') from (
        select w.deal_id,w.order_id,w.created_at,w.offer_title,w.cashback_cents,w.status
        from buyme_private.preview_wallet_entries w where w.buyer_id=buyer
        order by w.created_at desc,w.deal_id limit 100) t));
  end if;
  if action='receipt' then
    select * into receipt from buyme_private.preview_orders where buyer_id=buyer and id=(payload->>'id')::uuid;
    if receipt.id is null then raise insufficient_privilege using message='Testbestellung nicht verfügbar'; end if;
    return receipt.order_snapshot||jsonb_build_object('id',receipt.id,'deal_ids',receipt.deal_ids);
  end if;
  if action='cart' then
    result:=buyme_private.preview_cart_quote(buyer,country);
    return result||jsonb_build_object('quote',md5(result::text));
  end if;
  if action is null or action not in ('add','quantity','checkout') then raise invalid_parameter_value; end if;
  perform 1 from buyme_private.accounts where id=buyer and status='active' for update;
  if not found then raise insufficient_privilege; end if;

  if action in ('add','quantity') then
    target:=(payload->>'offer_id')::uuid;
    qty:=case when action='add' then 1 else (payload->>'quantity')::integer end;
    if target is null or qty is null or qty not between 0 and 20 then
      raise invalid_parameter_value using message='Bitte eine Menge zwischen 0 und 20 wählen';
    end if;
    if qty=0 then
      delete from buyme_private.preview_cart_items where buyer_id=buyer and offer_id=target;
    else
      if not exists (select 1 from public.bm_catalog_offers c
        join public.bm_offers o on o.id=c.offer_id and o.status='active'
        join buyme_private.organizations g on g.id=o.seller_org_id and g.status='active'
        join buyme_private.preview_offer_versions v on v.offer_id=o.id and v.revision=o.revision
        where c.offer_id=target and c.expires_at>now()) then
        raise invalid_parameter_value using message='Dieses Angebot ist derzeit nicht verfügbar';
      end if;
      if not exists(select 1 from buyme_private.preview_cart_items where buyer_id=buyer and offer_id=target)
         and (select count(*) from buyme_private.preview_cart_items where buyer_id=buyer)>=30 then
        raise invalid_parameter_value using message='Der Testwarenkorb ist auf 30 Angebote begrenzt';
      end if;
      if action='add' then
        qty=qty+coalesce((select quantity from buyme_private.preview_cart_items where buyer_id=buyer and offer_id=target),0);
        if qty>20 then raise invalid_parameter_value using message='Höchstens 20 Stück je Testangebot'; end if;
      end if;
      insert into buyme_private.preview_cart_items(buyer_id,offer_id,quantity) values(buyer,target,qty)
        on conflict (buyer_id,offer_id) do update set quantity=excluded.quantity;
    end if;
    result:=buyme_private.preview_cart_quote(buyer,country);
    return result||jsonb_build_object('quote',md5(result::text));
  end if;

  request_key:=(payload->>'request_id')::uuid;
  if request_key is null then raise invalid_parameter_value using message='Bestellreferenz fehlt'; end if;
  select * into receipt from buyme_private.preview_orders where buyer_id=buyer and request_id=request_key;
  if receipt.id is not null then
    return receipt.order_snapshot||jsonb_build_object('id',receipt.id,'deal_ids',receipt.deal_ids);
  end if;
  -- The existing moderation workflow always takes an exclusive lock on its offer.
  perform 1 from public.bm_offers o join buyme_private.preview_cart_items i on i.offer_id=o.id
    where i.buyer_id=buyer order by o.id for share of o;
  result:=buyme_private.preview_cart_quote(buyer,country);
  if not (result->>'valid')::boolean then
    raise invalid_parameter_value using message='Warenkorb leer, Angebot nicht verfügbar oder kein Versand in dieses Land';
  end if;
  if payload->>'quote' is distinct from md5(result::text) then
    raise serialization_failure using message='Der Warenkorb hat sich geändert. Bitte die Beträge erneut prüfen.';
  end if;
  for line in select * from jsonb_array_elements(result->'items') loop
    insert into public.bm_deals(offer_id,buyer_account_id,seller_org_id,status,public_terms_snapshot)
      values ((line->>'offer_id')::uuid,buyer,(line->>'seller_org_id')::uuid,'requested',
        line||jsonb_build_object('kind','preview_checkout','country',country,'payment','simulated','currency','EUR'))
      returning id into deal;
    deals:=array_append(deals,deal);
  end loop;
  result:=result||jsonb_build_object('payment','simulated','currency','EUR');
  insert into buyme_private.preview_orders(buyer_id,request_id,order_snapshot,deal_ids)
    values(buyer,request_key,result,deals) returning * into receipt;
  -- Each committed order has exactly one credit per generated deal.
  insert into buyme_private.preview_wallet_entries
    (deal_id,order_id,buyer_id,seller_org_id,offer_title,quantity,unit_price_cents,
      cashback_cents,fee_net_cents,fee_vat_cents,status)
    select receipt.deal_ids[items.position::integer],receipt.id,buyer,(items.line->>'seller_org_id')::uuid,
      items.line->>'title',(items.line->>'quantity')::integer,(items.line->>'price_cents')::integer,
      (items.line->>'cashback_total_cents')::bigint,f.net_cents,f.vat_cents,'available'
    from jsonb_array_elements(result->'items') with ordinality as items(line,position)
    cross join lateral buyme_private.preview_cashback_fees((items.line->>'cashback_total_cents')::bigint) f;
  delete from buyme_private.preview_cart_items where buyer_id=buyer;
  return receipt.order_snapshot||jsonb_build_object('id',receipt.id,'deal_ids',receipt.deal_ids);
end;
$$;

commit;
