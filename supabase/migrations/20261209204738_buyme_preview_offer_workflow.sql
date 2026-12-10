-- BuyMe Test only. Apply after the core schema and preview profile migration.
begin;

create table buyme_private.preview_provider_requests (
  account_id uuid primary key references buyme_private.accounts(id),
  org_id uuid not null unique references buyme_private.organizations(id),
  created_at timestamptz not null default now()
);

create table buyme_private.preview_offer_versions (
  offer_id uuid references public.bm_offers(id),
  revision integer not null check (revision > 0),
  price_cents integer not null check (price_cents between 1 and 10000000),
  shipping_de_cents integer check (shipping_de_cents between 0 and 1000000),
  shipping_at_cents integer check (shipping_at_cents between 0 and 1000000),
  delivery text not null check (char_length(btrim(delivery)) between 3 and 120),
  primary key (offer_id,revision),
  check (num_nonnulls(shipping_de_cents,shipping_at_cents)>0)
);

create table buyme_private.preview_moderation_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references buyme_private.accounts(id),
  org_id uuid not null references buyme_private.organizations(id),
  offer_id uuid references public.bm_offers(id),
  revision integer,
  decision text not null check (decision in ('provider_approved','provider_rejected','offer_approved','offer_rejected')),
  reason text not null,
  created_at timestamptz not null default now()
);
create index bm_preview_moderation_offer_idx on buyme_private.preview_moderation_events(offer_id,created_at desc);
alter table buyme_private.preview_provider_requests enable row level security;
alter table buyme_private.preview_offer_versions enable row level security;
alter table buyme_private.preview_moderation_events enable row level security;
revoke all on buyme_private.preview_provider_requests, buyme_private.preview_offer_versions,
  buyme_private.preview_moderation_events from public, anon, authenticated, service_role;

alter table public.bm_catalog_offers
  add column description text,
  add column shipping_de_cents integer check (shipping_de_cents between 0 and 1000000),
  add column shipping_at_cents integer check (shipping_at_cents between 0 and 1000000),
  add column delivery text;

create function buyme_private.preview_offer_workflow(action text, payload jsonb)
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
        select o.id,o.seller_org_id,o.title,o.terms,o.status,o.revision,v.price_cents,v.shipping_de_cents,v.shipping_at_cents,v.delivery,
          (select e.reason from buyme_private.preview_moderation_events e
           where e.offer_id=o.id and e.revision=o.revision and e.decision='offer_rejected'
           order by e.created_at desc limit 1) as rejection_reason
        from public.bm_offers o join buyme_private.org_members m on m.org_id=o.seller_org_id and m.account_id=actor
          join buyme_private.organizations g on g.id=m.org_id and g.status='active'
          join buyme_private.preview_offer_versions v on v.offer_id=o.id and v.revision=o.revision
        where m.active and m.role in ('owner','operator') order by o.created_at desc limit 100) t),
      'moderator',is_moderator,'moderation_ready',is_moderator and has_mfa,
      'provider_queue',case when is_moderator and has_mfa then
        (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
           select o.id,o.display_name from buyme_private.organizations o
           join buyme_private.preview_provider_requests r on r.org_id=o.id
           where o.status='pending' and r.account_id<>actor order by r.created_at limit 100) t) else '[]'::jsonb end,
      'offer_queue',case when is_moderator and has_mfa then
        (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from (
           select o.id,o.title,o.terms,o.revision,g.display_name,v.price_cents,v.shipping_de_cents,v.shipping_at_cents,v.delivery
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
        description,shipping_de_cents,shipping_at_cents,delivery)
        values(offer.id,offer.title,org.display_name,
          replace(to_char(version.price_cents::numeric/100,'FM999999990.00'),'.',',')||' €',offer.expires_at,
          offer.terms,version.shipping_de_cents,version.shipping_at_cents,version.delivery)
        on conflict(offer_id) do update set title=excluded.title,seller_name=excluded.seller_name,
          display_price=excluded.display_price,expires_at=excluded.expires_at,description=excluded.description,
          shipping_de_cents=excluded.shipping_de_cents,shipping_at_cents=excluded.shipping_at_cents,delivery=excluded.delivery;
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
  insert into buyme_private.preview_offer_versions(offer_id,revision,price_cents,shipping_de_cents,shipping_at_cents,delivery)
    values(offer.id,offer.revision,price,de,at,delivery_value);
  return jsonb_build_object('id',offer.id,'revision',offer.revision,'status','pending');
end;
$$;

create function public.bm_preview_offer_workflow(action text, payload jsonb default '{}')
returns jsonb language sql security invoker set search_path=pg_catalog
as $$ select buyme_private.preview_offer_workflow(action,payload); $$;
revoke all on function buyme_private.preview_offer_workflow(text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.bm_preview_offer_workflow(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function buyme_private.preview_offer_workflow(text,jsonb) to authenticated;
grant execute on function public.bm_preview_offer_workflow(text,jsonb) to authenticated;

commit;
