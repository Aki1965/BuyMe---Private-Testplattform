-- BuyMe Test only. Apply after the existing BuyMe core schema.
begin;

create function buyme_private.ensure_my_profile()
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  subject uuid := auth.uid();
  account_uuid uuid;
  account_status text;
  initial_name text;
begin
  if subject is null or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
     or not exists (
       select 1 from auth.users u where u.id = subject and u.email_confirmed_at is not null
     ) then
    raise exception using errcode = '42501', message = 'Confirmed account required';
  end if;

  insert into buyme_private.accounts(auth_user_id)
  values (subject)
  on conflict (auth_user_id) do nothing;

  select a.id, a.status into account_uuid, account_status
  from buyme_private.accounts a where a.auth_user_id = subject for update;
  if account_uuid is null or account_status is distinct from 'active' then
    raise exception using errcode = '42501', message = 'Account unavailable';
  end if;

  select btrim(p.display_name) into initial_name
  from public.buyme_test_profiles p where p.id = subject;
  if initial_name is null or char_length(initial_name) not between 2 and 100 then
    initial_name := 'BuyMe-Mitglied';
  end if;
  insert into public.bm_profiles(account_id, display_name)
  values (account_uuid, initial_name)
  on conflict (account_id) do nothing;
end;
$$;

-- Only self-service for the user identified by Supabase Auth. No role, IDs or status from input.
create function public.bm_ensure_my_profile()
returns void
language sql
security invoker
set search_path = pg_catalog
as $$ select buyme_private.ensure_my_profile(); $$;
revoke all on function buyme_private.ensure_my_profile() from public, anon, authenticated, service_role;
revoke all on function public.bm_ensure_my_profile() from public, anon, authenticated, service_role;
grant execute on function buyme_private.ensure_my_profile() to authenticated;
grant execute on function public.bm_ensure_my_profile() to authenticated;

-- Fictional catalogue entry, available for 90 days from first setup.
insert into buyme_private.organizations(id, display_name, status)
values ('b0726bc1-b4e9-4bf3-8c4d-d95003782eb2', 'BuyMe Demo-Anbieter', 'active')
on conflict (id) do nothing;

insert into public.bm_offers(id, seller_org_id, title, terms, status, expires_at)
values ('fc900506-663e-423e-ad6f-ccd54a095cb0', 'b0726bc1-b4e9-4bf3-8c4d-d95003782eb2',
  'BuyMe Testangebot · Tablet', 'Fiktives Angebot zur Prüfung der Datenbank-Anbindung.',
  'active', now() + interval '90 days')
on conflict (id) do nothing;

insert into public.bm_catalog_offers(offer_id, title, seller_name, display_price, expires_at)
select o.id, o.title, 'BuyMe Demo-Anbieter', '49,90 €', o.expires_at
from public.bm_offers o
where o.id = 'fc900506-663e-423e-ad6f-ccd54a095cb0'
  and o.seller_org_id = 'b0726bc1-b4e9-4bf3-8c4d-d95003782eb2' and o.status = 'active'
on conflict (offer_id) do nothing;

commit;
