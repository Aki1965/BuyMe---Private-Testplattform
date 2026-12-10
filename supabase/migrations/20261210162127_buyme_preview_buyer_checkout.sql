-- BuyMe Test only: persistent carts and simulated orders. No payment integrations.
begin;

create table buyme_private.preview_cart_items (
  buyer_id uuid references buyme_private.accounts(id),
  offer_id uuid references public.bm_offers(id),
  quantity integer not null check (quantity between 1 and 20),
  primary key(buyer_id,offer_id)
);
create table buyme_private.preview_orders (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references buyme_private.accounts(id),
  request_id uuid not null,
  order_snapshot jsonb not null,
  deal_ids uuid[] not null,
  created_at timestamptz not null default now(),
  unique(buyer_id,request_id)
);
alter table buyme_private.preview_cart_items enable row level security;
alter table buyme_private.preview_orders enable row level security;
revoke all on buyme_private.preview_cart_items,buyme_private.preview_orders from public,anon,authenticated,service_role;

-- The original fixture predates shipping tariffs. Give it explicit test terms.
insert into buyme_private.preview_offer_versions
  (offer_id,revision,price_cents,shipping_de_cents,shipping_at_cents,delivery)
select id,revision,4990,0,690,'3–5 Werktage (Test)'
from public.bm_offers where id='fc900506-663e-423e-ad6f-ccd54a095cb0'
on conflict (offer_id,revision) do nothing;
update public.bm_catalog_offers c set description=o.terms,
  shipping_de_cents=v.shipping_de_cents,shipping_at_cents=v.shipping_at_cents,delivery=v.delivery
from public.bm_offers o join buyme_private.preview_offer_versions v on v.offer_id=o.id and v.revision=o.revision
where c.offer_id=o.id and o.id='fc900506-663e-423e-ad6f-ccd54a095cb0';

create function buyme_private.preview_cart_quote(buyer uuid,country text)
returns jsonb language sql stable set search_path=pg_catalog
as $$
  with items as (
    select i.offer_id,i.quantity,c.title,c.description,c.seller_name,c.delivery,
      c.shipping_de_cents,c.shipping_at_cents,o.seller_org_id,o.revision,v.price_cents,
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
      count(*)>0 and coalesce(bool_and(price_cents is not null and shipping_cents is not null),false) as valid
    from items
  ), deliveries as (
    select coalesce(sum(shipping_cents),0) as shipping
    from (select distinct seller_org_id,shipping_cents from items where shipping_cents is not null) d
  )
  select jsonb_build_object('items',items,'goods_cents',goods,'shipping_cents',shipping,
    'total_cents',goods+shipping,'valid',valid,'country',country)
  from totals cross join deliveries
$$;
revoke all on function buyme_private.preview_cart_quote(uuid,text) from public,anon,authenticated,service_role;

create function buyme_private.preview_buyer_checkout(action text,payload jsonb)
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
  delete from buyme_private.preview_cart_items where buyer_id=buyer;
  return receipt.order_snapshot||jsonb_build_object('id',receipt.id,'deal_ids',receipt.deal_ids);
end;
$$;

create function public.bm_preview_buyer_checkout(action text,payload jsonb default '{}')
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select buyme_private.preview_buyer_checkout(action,payload); $$;
revoke all on function buyme_private.preview_buyer_checkout(text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.bm_preview_buyer_checkout(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function buyme_private.preview_buyer_checkout(text,jsonb) to authenticated;
grant execute on function public.bm_preview_buyer_checkout(text,jsonb) to authenticated;
commit;
