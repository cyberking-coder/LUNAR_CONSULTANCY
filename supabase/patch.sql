-- LUNAR ERP : updates for photo proof, unregistered trucks, crusher areas, the vehicle document vault, outgoing challans and payments
-- Paste all of it into Supabase > SQL Editor > Run, once. Your data is kept, and running it again does no harm.
-- Older or new database: run supabase/schema.sql instead. It contains all of this and every earlier update.

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'material_loads' and column_name = 'company_id') then
    raise exception 'This database is missing an earlier update. Nothing was changed. Run the whole supabase/schema.sql file instead: it includes this update and keeps your data.';
  end if;
end $$;

-- ---------------------------- photo proof, unregistered trucks, crushers ----
-- Two stamped photos per load: the number plate on entry, and the material once it is dumped
alter table public.material_loads add column if not exists entry_snapshot_url text;
alter table public.material_loads add column if not exists dump_snapshot_url text;
alter table public.material_loads add column if not exists dump_at timestamptz;
update public.material_loads set entry_snapshot_url = snapshot_path where entry_snapshot_url is null and snapshot_path is not null;

-- Plates read at a gate that are not in Vehicle Details. The office adds or ignores each one.
create table if not exists public.unregistered_scans (
  id                 uuid primary key default gen_random_uuid(),
  company_id         integer not null references public.company_settings(id) on delete cascade,
  site_id            uuid not null references public.sites(id) on delete cascade,
  plate              text not null,
  plate_key          text generated always as (regexp_replace(upper(plate), '[^A-Z0-9]', '', 'g')) stored,
  scanned_at         timestamptz not null default now(),
  camera_id          text,
  confidence         numeric(5,4),
  source             text not null default 'anpr',
  material           text,  -- only if the camera recognised it or the scan named it
  entry_snapshot_url text,
  dump_snapshot_url  text,
  dump_at            timestamptz,
  status             text not null default 'pending' check (status in ('pending', 'added', 'ignored')),
  load_id            uuid references public.material_loads(id) on delete set null,
  resolved_at        timestamptz
);
create index if not exists unregistered_scans_idx on public.unregistered_scans(company_id, status, scanned_at desc);
create index if not exists unregistered_scans_site_idx on public.unregistered_scans(site_id);
create index if not exists unregistered_scans_load_idx on public.unregistered_scans(load_id);

-- Crusher Areas, shared by all sites of a company. Optional: tracking works without any.
do $$
begin
  if to_regclass('public.crushers') is not null then return; end if;
  create table public.crushers (
    id         uuid primary key default gen_random_uuid(),
    company_id integer not null references public.company_settings(id) on delete cascade,
    name       text not null check (trim(name) <> ''),
    area_label text not null default '',
    lat        double precision not null check (lat between -90 and 90),
    lng        double precision not null check (lng between -180 and 180),
    radius_km  numeric(5,2) not null default 1.5 check (radius_km between 0.1 and 20),
    created_at timestamptz not null default now()
  );
  create index crushers_company_idx on public.crushers(company_id);
  -- Crushers already typed on a site become shared areas. Happens once, so deleted areas stay deleted.
  insert into public.crushers (company_id, name, lat, lng)
  select distinct on (company_id, round(crusher_lat::numeric, 3), round(crusher_lng::numeric, 3)) company_id, coalesce(nullif(trim(crusher_name), ''), 'Crusher'), crusher_lat, crusher_lng
  from public.sites where crusher_lat is not null and crusher_lng is not null;
end $$;

-- The crusher a truck is at, or last left
alter table public.vehicle_status add column if not exists crusher_name text;
alter table public.vehicle_status add column if not exists crusher_lat double precision;
alter table public.vehicle_status add column if not exists crusher_lng double precision;
alter table public.vehicle_status add column if not exists crusher_radius_km numeric(5,2);

do $$
declare t text;
begin
  foreach t in array array['unregistered_scans', 'crushers'] loop
    execute format('drop trigger if exists aa_company on public.%I', t);
    execute format('create trigger aa_company before insert or update on public.%I for each row execute function public.set_company()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists own_company on public.%I', t);
    execute format('create policy own_company on public.%I for all to authenticated using (company_id = (select public.app_company())) with check (company_id = (select public.app_company()))', t);
  end loop;
end $$;
grant insert, update, delete on public.crushers to authenticated;

drop function if exists public.record_gate_scan(text, text, uuid, text, numeric, text, boolean, numeric, uuid);
drop function if exists public.record_gate_scan(text, text, uuid, text, numeric, text, boolean, numeric, uuid, boolean);
drop function if exists public.record_gate_scan(integer, text, text, uuid, text, numeric, text, boolean, numeric, uuid, boolean);
-- One gate scan, atomically: resolve site + vehicle, enforce cooldown, log, create load.
create or replace function public.record_gate_scan(
  p_company integer, p_plate text, p_material text default null, p_site uuid default null, p_camera text default null,
  p_confidence numeric default null, p_source text default 'anpr', p_bypass boolean default false,
  p_brass numeric default null, p_user uuid default null, p_by_camera boolean default false,
  p_at timestamptz default now() -- when the plate was read
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_key  text := regexp_replace(upper(p_plate), '[^A-Z0-9]', '', 'g');
  v_site uuid := p_site;
  v_cam_site uuid;
  v_veh  public.vehicles;
  v_last timestamptz;
  v_load public.material_loads;
  v_new  public.unregistered_scans;
begin
  if p_camera is not null then
    select id into v_cam_site from public.sites where company_id = p_company and upper(camera_id) = upper(p_camera);
    if v_site is null and v_cam_site is null then return jsonb_build_object('status', 'unknown_camera'); end if;
    -- never book a truck to one site when its camera belongs to another
    if v_site is not null and v_cam_site <> v_site then return jsonb_build_object('status', 'camera_mismatch'); end if;
    v_site := coalesce(v_site, v_cam_site);
  end if;
  if v_site is null then
    select id into v_site from public.sites where company_id = p_company and status = 'Active' and site_type <> 'Excavation Only' order by created_at, code limit 1;
  end if;
  if not exists (select 1 from public.sites where id = v_site and company_id = p_company and status = 'Active') then
    return jsonb_build_object('status', 'no_active_site');
  end if;
  if exists (select 1 from public.sites where id = v_site and site_type = 'Excavation Only') then
    return jsonb_build_object('status', 'excavation_site');
  end if;

  -- Serialise scans of the same plate so two cameras can't both pass the cooldown
  perform pg_advisory_xact_lock(hashtextextended(v_key, p_company));
  select * into v_veh from public.vehicles where company_id = p_company and plate_key = v_key;

  if not p_bypass then
    select max(entry_at) into v_last from public.material_loads
      where company_id = p_company and regexp_replace(upper(plate), '[^A-Z0-9]', '', 'g') = v_key and entry_at > p_at - interval '60 seconds' and entry_at < p_at + interval '60 seconds';
    if v_last is not null then
      insert into public.anpr_scans (plate, site_id, camera_id, confidence, result)
        values (p_plate, v_site, p_camera, p_confidence, 'duplicate');
      return jsonb_build_object('status', 'duplicate',
        'retry_after', least(60, greatest(1, ceil(60 - extract(epoch from clock_timestamp() - v_last))))::int);
    end if;
  end if;

  -- A plate we don't know has no capacity. Don't invent a billable load from a
  -- possible OCR misread; a signed-in user can supply the quantity explicitly.
  if v_veh.id is null and p_brass is null then
    insert into public.anpr_scans (plate, site_id, camera_id, confidence, result)
      values (p_plate, v_site, p_camera, p_confidence, 'unknown_vehicle');
    -- Ask the office once, not on every reading. An ignored plate stays quiet for 10 minutes.
    select * into v_new from public.unregistered_scans where company_id = p_company and site_id = v_site and plate_key = v_key
      and ((status = 'pending' and scanned_at > p_at - interval '30 minutes') or (status = 'ignored' and resolved_at > now() - interval '10 minutes'))
      order by scanned_at desc limit 1;
    if v_new.id is not null then return jsonb_build_object('status', 'unknown_vehicle', 'scan_id', v_new.id, 'repeat', true); end if;
    insert into public.unregistered_scans (company_id, site_id, plate, scanned_at, camera_id, confidence, source, material)
      values (p_company, v_site, p_plate, p_at, p_camera, p_confidence, p_source, p_material) returning * into v_new;
    return jsonb_build_object('status', 'unknown_vehicle', 'scan_id', v_new.id, 'repeat', false);
  end if;

  insert into public.anpr_scans (plate, site_id, camera_id, confidence, result)
    values (coalesce(v_veh.plate, p_plate), v_site, p_camera, p_confidence, 'accepted');
  insert into public.material_loads (site_id, vehicle_id, plate, material, brass, entry_at, source, camera_id, confidence, is_override, material_source, created_by)
  values (
    v_site, v_veh.id, coalesce(v_veh.plate, p_plate),
    coalesce(p_material, v_veh.default_material,
      (select material from public.material_rates where company_id = p_company and kind = 'supply' and active order by material limit 1)),
    coalesce(p_brass, v_veh.capacity_brass),
    p_at, p_source, p_camera, p_confidence,
    (p_material is not null and not p_by_camera and p_material is distinct from v_veh.default_material) or p_brass is not null,
    case when p_material is null then 'default' when p_by_camera then 'camera' else 'manual' end,
    p_user
  ) returning * into v_load;
  return jsonb_build_object('status', 'accepted', 'load', to_jsonb(v_load));
end $$;

-- "Add Vehicle" on an unregistered plate: saves the truck (or uses the one that already has this plate,
-- when the camera misread it) and books the delivery at the time it was seen. All or nothing.
create or replace function public.add_unregistered(
  p_company integer, p_id uuid, p_plate text, p_capacity numeric, p_material text,
  p_puc date default null, p_insurance date default null, p_passing date default null, p_user uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.unregistered_scans; r jsonb; v_load uuid; v_known boolean;
  v_key text := regexp_replace(upper(p_plate), '[^A-Z0-9]', '', 'g');
begin
  select * into u from public.unregistered_scans where id = p_id and company_id = p_company for update;
  if u.id is null then return jsonb_build_object('status', 'not_found'); end if;
  if u.status <> 'pending' then return jsonb_build_object('status', 'done'); end if;
  v_known := exists (select 1 from public.vehicles where company_id = p_company and plate_key = v_key);
  if not v_known then
    insert into public.vehicles (company_id, plate, capacity_brass, default_material, puc_expiry, insurance_expiry, passing_expiry)
      values (p_company, p_plate, p_capacity, p_material, p_puc, p_insurance, p_passing);
  end if;
  r := public.record_gate_scan(p_company, p_plate, u.material, u.site_id, null, u.confidence, u.source, false, null, p_user, u.material is not null, u.scanned_at);
  if r ->> 'status' = 'accepted' then
    v_load := (r -> 'load' ->> 'id')::uuid;
    update public.material_loads set camera_id = u.camera_id where id = v_load;
  elsif r ->> 'status' = 'duplicate' then -- someone booked it by hand meanwhile
    select id into v_load from public.material_loads where company_id = p_company and regexp_replace(upper(plate), '[^A-Z0-9]', '', 'g') = v_key
      order by abs(extract(epoch from entry_at - u.scanned_at)) limit 1;
  else
    raise exception 'This site does not receive material right now. Set it to Active under Ongoing Sites, then try again.';
  end if;
  update public.unregistered_scans set status = 'added', load_id = v_load, resolved_at = now() where id = p_id;
  return jsonb_build_object('status', 'added', 'load_id', v_load, 'known', v_known, 'booked', r ->> 'status' = 'accepted');
end $$;

-- Store a GPS ping and maintain halt / crusher-queue timers
drop function if exists public.record_ping(uuid, double precision, double precision, numeric, numeric);
create or replace function public.record_ping(
  p_company integer, p_vehicle uuid, p_lat double precision, p_lng double precision, p_speed numeric, p_accuracy numeric default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.crushers; s public.vehicle_status; v_in boolean;
begin
  if not exists (select 1 from public.vehicles where id = p_vehicle and company_id = p_company) then
    raise exception 'Vehicle not found.' using errcode = '23503';
  end if;
  insert into public.gps_pings (vehicle_id, lat, lng, speed_kmh, accuracy_m)
    values (p_vehicle, p_lat, p_lng, p_speed, p_accuracy);
  select * into s from public.vehicle_status where vehicle_id = p_vehicle for update;
  -- The nearest Crusher Area the truck is inside. Leaving takes 100 m more than entering, so GPS drift at the edge doesn't count.
  select x.* into c from public.crushers x
    cross join lateral (select 111.32 * sqrt(power(x.lat - p_lat, 2) + power((x.lng - p_lng) * cos(radians(p_lat)), 2)) km) d
    where x.company_id = p_company
      and d.km <= x.radius_km + case when s.queue_started_at is not null and s.crusher_lat = x.lat and s.crusher_lng = x.lng then 0.1 else 0 end
    order by d.km limit 1;
  v_in := c.id is not null;

  insert into public.vehicle_status as vs (vehicle_id, lat, lng, speed_kmh, halted_since, queue_started_at, crusher_name, crusher_lat, crusher_lng, crusher_radius_km, updated_at)
  values (p_vehicle, p_lat, p_lng, p_speed,
          case when p_speed < 2 then now() end, case when v_in then now() end, c.name, c.lat, c.lng, c.radius_km, now())
  on conflict (vehicle_id) do update set
    lat = p_lat, lng = p_lng, speed_kmh = p_speed, updated_at = now(),
    -- a gap of 5+ minutes means the phone was offline: restart the halt clock
    halted_since = case when p_speed >= 2 then null
                        when vs.updated_at < now() - interval '5 minutes' then now()
                        else coalesce(vs.halted_since, now()) end,
    queue_started_at = case when not v_in then null
                            when vs.crusher_lat = c.lat and vs.crusher_lng = c.lng then coalesce(vs.queue_started_at, now())
                            else now() end,
    queue_seconds = case when not v_in and vs.queue_started_at is not null
                         then extract(epoch from now() - vs.queue_started_at)::int else vs.queue_seconds end,
    crusher_out_at = case when not v_in and vs.queue_started_at is not null then now() else vs.crusher_out_at end,
    -- kept after leaving: it is where this trip started
    crusher_name = coalesce(c.name, vs.crusher_name), crusher_lat = coalesce(c.lat, vs.crusher_lat),
    crusher_lng = coalesce(c.lng, vs.crusher_lng), crusher_radius_km = coalesce(c.radius_km, vs.crusher_radius_km);
end $$;

-- Raw log size before a cutoff (row counts + bytes)
drop function if exists public.raw_log_stats(timestamptz);
drop function if exists public.export_raw_logs(text, timestamptz, bigint, int);
drop function if exists public.purge_raw_logs(timestamptz);


-- Removes one demo company with everything in it. Refuses real companies.
create or replace function public.drop_demo(p_company integer) returns void
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if not exists (select 1 from public.company_settings where id = p_company and is_demo) then raise exception 'Not a demo company.'; end if;
  foreach t in array array['payments','gps_pings','vehicle_status','anpr_scans','material_samples','documents','unregistered_scans','crushers','excavator_challans','excavation_loads','material_loads',
    'bills','machine_sessions','machines','camera_slots','vehicles','sites','clients','material_rates'] loop
    execute format('delete from public.%I where company_id = $1', t) using p_company;
  end loop;
  delete from public.company_settings where id = p_company;
end $$;

-- Functions: nothing is open to visitors. Most can be called only by the server.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
    'record_gate_scan','add_unregistered','create_bill','save_invoice','next_invoice_no','record_ping','raw_log_stats','export_raw_logs','purge_raw_logs',
    'handle_new_user','provision_site','site_defaults','set_company','set_number','new_company','seed_demo','drop_demo',
    'app_role','app_company','set_machine_state','monthly_report','sync_excavator_days') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname in ('app_role','app_company','set_machine_state','monthly_report','sync_excavator_days') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- ------------------------------------------------ vehicle document vault ----
-- PUC, insurance and passing certificates. One active file per truck and type; older ones are the history.
create table if not exists public.vehicle_documents (
  id          uuid primary key default gen_random_uuid(),
  company_id  integer not null references public.company_settings(id) on delete cascade,
  vehicle_id  uuid not null references public.vehicles(id) on delete cascade,
  doc_type    text not null check (doc_type in ('puc', 'insurance', 'passing')),
  expiry_date date not null,
  file_path   text not null unique,
  is_active   boolean not null default true,
  uploaded_at timestamptz not null default now()
);
create unique index if not exists vehicle_documents_active_idx on public.vehicle_documents(vehicle_id, doc_type) where is_active;
create index if not exists vehicle_documents_vehicle_idx on public.vehicle_documents(vehicle_id, doc_type, uploaded_at desc);
create index if not exists vehicle_documents_company_idx on public.vehicle_documents(company_id);

drop trigger if exists aa_company on public.vehicle_documents;
create trigger aa_company before insert or update on public.vehicle_documents for each row execute function public.set_company();

-- A login sees only its own company's certificates. Only the server writes them.
alter table public.vehicle_documents enable row level security;
revoke all on public.vehicle_documents from anon, authenticated;
grant select on public.vehicle_documents to authenticated;
grant all on public.vehicle_documents to service_role;
drop policy if exists own_company on public.vehicle_documents;
create policy own_company on public.vehicle_documents for all to authenticated
  using (company_id = (select public.app_company())) with check (company_id = (select public.app_company()));

-- Files a new certificate, archives the one before it and sets the truck's expiry date. All or nothing.
-- Without p_expiry the truck keeps its date.
create or replace function public.save_vehicle_document(p_company integer, p_vehicle uuid, p_type text, p_expiry date, p_path text) returns date
language plpgsql security definer set search_path = '' as $$
declare v public.vehicles; d date;
begin
  select * into v from public.vehicles where id = p_vehicle and company_id = p_company for update;
  if not found then raise exception 'This vehicle no longer exists.'; end if;
  d := coalesce(p_expiry, case p_type when 'puc' then v.puc_expiry when 'insurance' then v.insurance_expiry when 'passing' then v.passing_expiry end);
  if d is null then raise exception 'Enter the expiry date.'; end if;
  update public.vehicle_documents set is_active = false where vehicle_id = p_vehicle and doc_type = p_type and is_active;
  insert into public.vehicle_documents (company_id, vehicle_id, doc_type, expiry_date, file_path) values (p_company, p_vehicle, p_type, d, p_path);
  update public.vehicles set
    puc_expiry       = case when p_type = 'puc' then d else puc_expiry end,
    insurance_expiry = case when p_type = 'insurance' then d else insurance_expiry end,
    passing_expiry   = case when p_type = 'passing' then d else passing_expiry end
  where id = p_vehicle;
  return d;
end $$;
revoke execute on function public.save_vehicle_document(integer, uuid, text, date, text) from public, anon, authenticated;
grant execute on function public.save_vehicle_document(integer, uuid, text, date, text) to service_role;

-- ------------------------------------- outgoing challans and payments ----
-- Every truck of murrum that leaves gets a challan (CH-EX-00001) with two stamped photos
alter table public.company_settings add column if not exists exc_seq integer not null default 0;
alter table public.excavation_loads add column if not exists challan_no text;
alter table public.excavation_loads add column if not exists loading_snapshot_url text;
alter table public.excavation_loads add column if not exists exit_snapshot_url text;
alter table public.excavation_loads add column if not exists challan_path text;
create or replace function public.set_number() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if new.challan_no is not null then return new; end if;
  if tg_table_name = 'material_loads' then
    update public.company_settings set challan_seq = challan_seq + 1 where id = new.company_id returning challan_seq into n;
    new.challan_no := 'CH-' || lpad(n::text, greatest(5, length(n::text)), '0');
  elsif tg_table_name = 'excavation_loads' then
    update public.company_settings set exc_seq = exc_seq + 1 where id = new.company_id returning exc_seq into n;
    new.challan_no := 'CH-EX-' || lpad(n::text, greatest(5, length(n::text)), '0');
  else
    update public.company_settings set day_seq = day_seq + 1 where id = new.company_id returning day_seq into n;
    new.challan_no := 'EX-' || lpad(n::text, greatest(5, length(n::text)), '0');
  end if;
  return new;
end $$;
drop trigger if exists bb_number on public.material_loads;
create trigger bb_number before insert on public.material_loads for each row execute function public.set_number();
drop trigger if exists bb_number on public.excavator_challans;
create trigger bb_number before insert on public.excavator_challans for each row execute function public.set_number();
drop trigger if exists bb_number on public.excavation_loads;
create trigger bb_number before insert on public.excavation_loads for each row execute function public.set_number();
-- Trips counted before this update get their numbers in the order they left
update public.excavation_loads e set challan_no = 'CH-EX-' || lpad(x.n::text, greatest(5, length(x.n::text)), '0')
from (select l.id, c.exc_seq + row_number() over (partition by l.company_id order by l.exit_at, l.id) n
      from public.excavation_loads l join public.company_settings c on c.id = l.company_id where l.challan_no is null) x
where x.id = e.id;
update public.company_settings c set exc_seq = greatest(exc_seq, coalesce((select max(substring(challan_no from 7)::int) from public.excavation_loads where company_id = c.id and challan_no ~ '^CH-EX-[0-9]{1,8}$'), 0));
alter table public.excavation_loads alter column challan_no set not null;
create unique index if not exists excavation_loads_company_no_idx on public.excavation_loads(company_id, challan_no);
-- Written only by the server, like gate loads
revoke insert, update, delete on public.excavation_loads from authenticated;

-- A new excavator starts at 2,200 per hour. Machines that never had a rate get it once.
do $$
begin
  if (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'machines' and column_name = 'hourly_rate') = '0' then
    alter table public.machines alter column hourly_rate set default 2200;
    update public.machines set hourly_rate = 2200 where hourly_rate = 0;
  end if;
end $$;

-- Money received. Without an invoice_id it goes to the client's oldest unpaid bills.
create table if not exists public.payments (
  id               uuid primary key default gen_random_uuid(),
  company_id       integer not null references public.company_settings(id) on delete cascade,
  client_id        uuid not null references public.clients(id) on delete restrict,
  invoice_id       uuid references public.bills(id) on delete restrict,
  amount           numeric(14,2) not null check (amount > 0),
  payment_date     date not null default (now() at time zone 'Asia/Kolkata')::date,
  mode             text not null check (mode in ('Cash', 'RTGS', 'Cheque', 'Earlier')), -- Earlier: received before this table existed
  reference_number text not null default '',   -- UTR number or cheque number
  bank_name        text not null default '',
  notes            text not null default '',
  created_at       timestamptz not null default now(),
  constraint payments_reference_check check (mode in ('Cash', 'Earlier') or trim(reference_number) <> '')
);
create index if not exists payments_client_idx on public.payments(client_id, payment_date desc);
create index if not exists payments_invoice_idx on public.payments(invoice_id);
create index if not exists payments_company_idx on public.payments(company_id);
alter table public.payments enable row level security;
revoke all on public.payments from anon, authenticated;
grant select on public.payments to authenticated;
grant all on public.payments to service_role;
drop policy if exists own_company on public.payments;
create policy own_company on public.payments for all to authenticated
  using (company_id = (select public.app_company())) with check (company_id = (select public.app_company()));

-- Works out paid_amount (and with it Pending / Partial / Paid) of every bill of one client from the payments
create or replace function public.settle_client(p_client uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record; pool numeric; share numeric;
begin
  perform 1 from public.clients where id = p_client for update;
  select coalesce(sum(amount), 0) into pool from public.payments where client_id = p_client and invoice_id is null;
  for r in select b.id, b.total, b.paid_amount, coalesce((select sum(p.amount) from public.payments p where p.invoice_id = b.id), 0) direct
           from public.bills b where b.client_id = p_client order by b.bill_date, b.created_at, b.id loop
    if r.direct > r.total then raise exception 'More money than the bill total.' using errcode = '23514'; end if;
    share := least(pool, r.total - r.direct);
    pool := pool - share;
    if r.paid_amount <> r.direct + share then update public.bills set paid_amount = r.direct + share where id = r.id; end if;
  end loop;
  if pool > 0 then raise exception 'More money than the pending balance.' using errcode = '23514'; end if;
end $$;
create or replace function public.payment_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then
    if new.invoice_id is not null and not exists (select 1 from public.bills where id = new.invoice_id and client_id = new.client_id) then
      raise exception 'This bill belongs to another client.';
    end if;
    return new;
  end if;
  if tg_op <> 'INSERT' then perform public.settle_client(old.client_id); end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.client_id <> old.client_id) then perform public.settle_client(new.client_id); end if;
  return null;
end $$;
-- An invoice was edited: a smaller total or another date can move money that was not paid for one bill
create or replace function public.bill_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_when = 'BEFORE' then new.paid_amount := least(new.paid_amount, new.total); return new; end if;
  perform public.settle_client(new.client_id);
  return null;
end $$;
-- Money received before this update becomes one payment per bill, so nothing is lost
insert into public.payments (company_id, client_id, invoice_id, amount, payment_date, mode, notes)
select b.company_id, b.client_id, b.id, b.paid_amount, b.bill_date, 'Earlier', 'Received before payments were recorded one by one'
from public.bills b where b.paid_amount > 0 and not exists (select 1 from public.payments p where p.client_id = b.client_id);
drop trigger if exists aa_company on public.payments;
create trigger aa_company before insert or update on public.payments for each row execute function public.set_company();
drop trigger if exists bb_check on public.payments;
create trigger bb_check before insert or update on public.payments for each row execute function public.payment_changed();
drop trigger if exists settle on public.payments;
create trigger settle after insert or update or delete on public.payments for each row execute function public.payment_changed();
drop trigger if exists bb_paid on public.bills;
create trigger bb_paid before update of total on public.bills for each row execute function public.bill_changed();
drop trigger if exists settle on public.bills;
create trigger settle after update of total, bill_date on public.bills for each row execute function public.bill_changed();
revoke execute on function public.settle_client(uuid), public.payment_changed(), public.bill_changed() from public, anon, authenticated;
grant execute on function public.settle_client(uuid), public.payment_changed(), public.bill_changed() to service_role;
create or replace function public.raw_log_stats(p_company integer, p_cutoff timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  with f as (
    select unnest(array[entry_snapshot_url, dump_snapshot_url]) path from public.material_loads where company_id = p_company and entry_at < p_cutoff
    union all
    select unnest(array[loading_snapshot_url, exit_snapshot_url]) from public.excavation_loads where company_id = p_company and exit_at < p_cutoff
  )
  select jsonb_build_object(
    'gps_rows',  (select count(*) from public.gps_pings  where company_id = p_company and recorded_at < p_cutoff),
    'scan_rows', (select count(*) from public.anpr_scans where company_id = p_company and scanned_at  < p_cutoff),
    'bytes', coalesce((select sum(pg_column_size(g.*)) from public.gps_pings  g where company_id = p_company and recorded_at < p_cutoff), 0)
           + coalesce((select sum(pg_column_size(a.*)) from public.anpr_scans a where company_id = p_company and scanned_at  < p_cutoff), 0),
    'snapshot_files', (select count(path) from f),
    'snapshot_bytes', coalesce((select sum((o.metadata ->> 'size')::bigint) from storage.objects o join f on f.path = o.name where o.bucket_id = 'erp-files'), 0)
  )
$$;

create or replace view public.client_summary with (security_invoker = true) as
select c.id client_id,
  (select count(*) from public.sites s where s.client_id = c.id) site_count,
  coalesce(b.billed, 0) total_billed, coalesce(b.billed - b.paid, 0) balance,
  case when b.billed is null then 'No bills' when b.paid >= b.billed then 'Paid'
       when b.paid > 0 then 'Partial' else 'Pending' end payment_status,
  coalesce(b.pending, 0) pending_bills
from public.clients c
left join (select client_id, sum(total) billed, sum(paid_amount) paid, count(*) filter (where status <> 'Paid') pending from public.bills group by client_id) b on b.client_id = c.id;

-- ------------------------------------------- sample records for the live demo ----
-- Sample records for 1 November to 31 December 2026: Sites A, B and C with gate challans, outgoing murrum challans,
-- daily excavator hours, monthly invoices and payments. Uses Sites A, B, C and trucks that already exist, and adds what is missing.
-- Everything is saved like normal entries, so it can be edited or deleted in the ERP. A second run changes nothing.
create or replace function public.seed_nov_dec_2026(p_company integer) returns text
language plpgsql security definer set search_path = '' as $$
declare
  ids uuid[] := '{}'; who uuid[] := '{}'; trips uuid[] := '{}'; shifts uuid[] := '{}'; made uuid[]; k integer; s uuid; c uuid; m uuid; b uuid; pit text; mon date; fin date; t numeric;
  client_names text[] := array['Sahyadri Infra Projects Pvt Ltd', 'Deccan Habitat Developers LLP', 'Mula River Constructions'];
  persons text[] := array['Rohan Deshmukh', 'Anjali Kulkarni', 'Imran Shaikh'];
  addresses text[] := array['Baner Road, Baner, Pune 411045', 'Wakad, Pimpri-Chinchwad 411057', 'Kharadi, Pune 411014'];
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if exists (select 1 from public.material_loads where company_id = p_company and camera_id = 'NOV-DEC-2026') then
    return 'The November and December 2026 records are already there. Nothing was changed.';
  end if;

  insert into public.material_rates (company_id, material, rate_per_brass, kind, color) values
    (p_company, 'Plaster Sand', 6500, 'supply', 4), (p_company, 'Crush Sand', 4800, 'supply', 1), (p_company, 'Metal 60mm', 3600, 'supply', 3)
    on conflict (company_id, material) do nothing;
  select material into pit from public.material_rates where company_id = p_company and kind = 'excavation' order by material limit 1;
  if pit is null then
    pit := 'Murrum / Mud';
    insert into public.material_rates (company_id, material, rate_per_brass, kind, color) values (p_company, pit, 1200, 'excavation', 2);
  end if;
  insert into public.vehicles (company_id, plate, default_material, capacity_brass, mileage_kmpl, tank_litres, fuel_level_pct, puc_expiry, insurance_expiry, passing_expiry, created_at) values
    (p_company, 'MH 12 CT 0705', 'Crush Sand',   3,   4.2, 160, 72, today + 5,   today + 210, today + 400, now() - interval '4 minutes'),
    (p_company, 'MH 12 DE 4412', 'Metal 60mm',   4,   3.1, 300, 58, today + 95,  today + 6,   today + 320, now() - interval '3 minutes'),
    (p_company, 'MH 14 XY 9081', 'Plaster Sand', 2.5, 4.8, 160, 41, today + 120, today + 180, today + 105, now() - interval '2 minutes'),
    (p_company, 'MH 12 AB 3319', 'Crush Sand',   3,   4.4, 160, 86, today + 150, today + 240, today + 500, now() - interval '1 minute')
    on conflict (company_id, plate_key) do nothing;

  for k in 1..3 loop
    select id, client_id into s, c from public.sites where company_id = p_company and (code = 'SITE-' || chr(64 + k) or name ~* ('\mSite ' || chr(64 + k) || '\M')) order by created_at limit 1;
    if c is null then
      select id into c from public.clients where company_id = p_company and name = client_names[k] limit 1;
      if c is null then
        insert into public.clients (company_id, name, contact_person, phone, email, address)
          values (p_company, client_names[k], persons[k], '+91 90000 0000' || k, 'accounts' || k || '@example.com', addresses[k]) returning id into c;
      end if;
    end if;
    if s is null then
      insert into public.sites (company_id, client_id, code, site_type, name, location, area_sqft, layer_thickness_in, target_brass,
          exc_length_m, exc_breadth_m, exc_depth_m, exc_target_date, lat, lng, distance_km, created_at)
        select p_company, c, 'SITE-' || chr(64 + k), v.kind, v.title, v.place, v.area, v.thick, v.target, v.l, v.w, v.h, v.due, v.la, v.ln, v.km, v.made from (values
          (1, 'Both', 'Pune Ring Road - Site A', 'Ring Road package, near Alandi, Pune', 60000, 6, 300, 40, 25, 3, date '2027-01-20', 18.6655, 73.9070, 14.5, timestamptz '2026-10-25 10:00+05:30'),
          (2, 'Both', 'Hinjewadi Tower - Site B', 'Hinjewadi Phase 3, Pune', 24000, 6, 120, 30, 20, 4, date '2027-01-31', 18.5840, 73.6930, 23.0, timestamptz '2026-10-26 10:00+05:30'),
          (3, 'Material Supply Only', 'Kharadi Warehouse - Site C', 'Kharadi, Pune', 15000, 6, 75, 0, 0, 0, null, 18.5510, 73.9410, 6.5, timestamptz '2026-10-27 10:00+05:30')
        ) v(n, kind, title, place, area, thick, target, l, w, h, due, la, ln, km, made) where v.n = k
        returning id into s;
    else
      update public.sites set client_id = c where id = s and client_id is null;
    end if;
    ids := ids || s; who := who || c; s := null; c := null;
  end loop;

  -- Gate challans from the 1st to the last day of both months: Site A 1 or 2 trucks a day, Site B every 2nd day, Site C every 3rd
  insert into public.material_loads (site_id, vehicle_id, plate, material, brass, entry_at, source, camera_id)
  select ids[x.site], v.id, v.plate, x.material, v.capacity_brass, (x.d + x.at) at time zone 'Asia/Kolkata', 'seed', 'NOV-DEC-2026'
  from (
    select 1 site, d::date d, time '08:10' + (extract(day from d)::int % 6) * interval '7 minutes' as at, extract(doy from d)::int i from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d
    union all
    select 1, d::date, time '14:25' + (extract(day from d)::int % 5) * interval '9 minutes', extract(doy from d)::int + 1 from generate_series(date '2026-11-02', date '2026-12-30', interval '2 days') d
    union all
    select 2, d::date, time '10:40' + (extract(day from d)::int % 7) * interval '6 minutes', extract(doy from d)::int / 2 from generate_series(date '2026-11-01', date '2026-12-31', interval '2 days') d
    union all
    select 3, d::date, time '16:05' + (extract(day from d)::int % 4) * interval '8 minutes', extract(doy from d)::int / 3 from generate_series(date '2026-11-01', date '2026-12-31', interval '3 days') d
  ) y(site, d, at, i)
  cross join lateral (select y.*, (array['Crush Sand', 'Metal 60mm', 'Plaster Sand', 'Crush Sand'])[1 + y.i % 4] material, (array['MH 12 CT 0705', 'MH 12 DE 4412', 'MH 14 XY 9081', 'MH 12 AB 3319'])[1 + y.i % 4] plate) x
  join public.vehicles v on v.company_id = p_company and v.plate_key = replace(x.plate, ' ', '')
  order by 6;

  -- Excavators: Site A with a 210 bucket at 2,200 per hour, Site B with a 210 breaker at 2,600 per hour
  for k in 1..2 loop
    select id into m from public.machines where site_id = ids[k] order by name limit 1;
    if m is null then insert into public.machines (site_id, name) values (ids[k], 'Excavator 1') returning id into m; end if;
    update public.machines set name = case k when 1 then 'Tata Hitachi EX 210' else 'JCB 215 LC' end, operator = case k when 1 then 'Ganesh Pawar' else 'Santosh Jadhav' end,
      attachment = case k when 1 then 'Bucket' else 'Breaker' end, poclain_size = '210', hourly_rate = case k when 1 then 2200 else 2600 end
    where id = m and name = 'Excavator 1' and operator = '';
    insert into public.machine_sessions (machine_id, state, started_at, ended_at)
    select m, z.state, (d::date + z.a) at time zone 'Asia/Kolkata', (d::date + z.b) at time zone 'Asia/Kolkata'
    from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d
    cross join lateral (select (extract(day from d)::int % 5) * interval '30 minutes' more) h
    cross join lateral (values ('Working', time '08:30', time '12:30' - (k - 1) * interval '1 hour'), ('Idle', time '12:30', time '13:10'), ('Working', time '14:00', time '16:00' + h.more)) z(state, a, b)
    where not exists (select 1 from public.machine_sessions o where o.machine_id = m and (o.started_at at time zone 'Asia/Kolkata')::date = d::date);
    with x as (insert into public.excavator_challans (site_id, machine_id, work_date, machine_name, operator, poclain_size, attachment, hourly_rate, hours_worked)
    select ids[k], m, d::date, q.name, q.operator, q.poclain_size, q.attachment, q.hourly_rate, 7 - k + (extract(day from d)::int % 5) * 0.5
    from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d, public.machines q where q.id = m
    order by d on conflict (machine_id, work_date) do nothing returning id) select array_agg(id) into made from x;
    shifts := shifts || made;
    -- Murrum going out: 3 trucks a day at Site A, 2 at Site B
    with x as (insert into public.excavation_loads (site_id, machine_id, plate, brass, exit_at)
    select ids[k], m, v.plate, v.capacity_brass, (d::date + time '09:20' + n * interval '2 hours 35 minutes' + (extract(day from d)::int % 6) * interval '5 minutes') at time zone 'Asia/Kolkata'
    from generate_series(date '2026-11-01', date '2026-12-31', interval '1 day') d cross join generate_series(0, 3 - k) n
    join public.vehicles v on v.company_id = p_company and v.plate_key = (array['MH12CT0705', 'MH12DE4412', 'MH14XY9081', 'MH12AB3319'])[1 + (extract(doy from d)::int + n) % 4]
    order by 5 returning id) select array_agg(id) into made from x;
    trips := trips || made;
    update public.machines set
      working_seconds = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = m and z.state = 'Working' and ended_at is not null), 0),
      idle_seconds    = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = m and z.state = 'Idle' and ended_at is not null), 0)
    where id = m;
  end loop;

  -- One invoice per site and month, dated on its last day, then the money received
  foreach mon in array array[date '2026-11-01', date '2026-12-01'] loop
    fin := (mon + interval '1 month' - interval '1 day')::date;
    for k in 1..3 loop
      select public.save_invoice(p_company, null, ids[k], null, fin, mon, jsonb_agg(to_jsonb(r) - 'pos' - 'at' order by r.pos, r.description, r.at, r.challan_no), cs.cgst_percent, cs.sgst_percent) into b
      from public.company_settings cs, (
        select 1 pos, l.id load_id, null::uuid exc_id, null::uuid hour_id, 'BRASS' unit, l.material description, (l.entry_at at time zone 'Asia/Kolkata')::date "date", l.challan_no, l.brass quantity, r.rate_per_brass rate, l.entry_at as at
        from public.material_loads l join public.material_rates r on r.company_id = p_company and r.material = l.material where l.site_id = ids[k] and l.camera_id = 'NOV-DEC-2026' and l.bill_id is null
        union all
        select 2, null, e.id, null, 'BRASS', pit, (e.exit_at at time zone 'Asia/Kolkata')::date, e.challan_no, e.brass, r.rate_per_brass, e.exit_at
        from public.excavation_loads e join public.material_rates r on r.company_id = p_company and r.material = pit where e.site_id = ids[k] and e.id = any(trips)
        union all
        select 3, null, null, h.id, 'HRS', 'Poclain ' || h.poclain_size || ' (' || h.attachment || ')', h.work_date, h.challan_no, h.hours_worked, h.hourly_rate, h.work_date::timestamp at time zone 'Asia/Kolkata'
        from public.excavator_challans h where h.site_id = ids[k] and h.id = any(shifts)
      ) r where r.at >= mon::timestamp at time zone 'Asia/Kolkata' and r.at < (fin + 1)::timestamp at time zone 'Asia/Kolkata' and cs.id = p_company group by cs.cgst_percent, cs.sgst_percent;
      if b is null then continue; end if;
      select total into t from public.bills where id = b;
      insert into public.payments (client_id, invoice_id, amount, payment_date, mode, reference_number, bank_name, notes)
      select who[k], b, v.amount, v.paid_on, v.mode, v.ref, v.bank, v.notes from (values
        (1, date '2026-11-01', round(t * 0.4, -3), date '2026-12-05', 'RTGS',   'SBINR52026120500184', 'State Bank of India', 'First part for November'),
        (1, date '2026-11-01', round(t * 0.2, -3), date '2026-12-18', 'Cheque', '004512',              'HDFC Bank',           ''),
        (3, date '2026-11-01', 50000,              date '2026-12-03', 'Cash',   '',                    '',                    'Received at the office'),
        (3, date '2026-11-01', t - 50000,          date '2026-12-10', 'RTGS',   'HDFCR52026121000731', 'HDFC Bank',           'Full and final for November'),
        (2, date '2026-12-01', round(t * 0.5, -3), date '2026-12-31', 'Cheque', '118207',              'Bank of Maharashtra', '')
      ) v(site, month, amount, paid_on, mode, ref, bank, notes) where v.site = k and v.month = mon and v.amount > 0;
    end loop;
  end loop;
  return 'November and December 2026 records added for Sites A, B and C.';
end $$;
revoke execute on function public.seed_nov_dec_2026(integer) from public, anon, authenticated;
grant execute on function public.seed_nov_dec_2026(integer) to service_role;

-- Fills a demo company with the sample records above
create or replace function public.seed_demo(p_company integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.company_settings where id = p_company and is_demo) then raise exception 'Not a demo company.'; end if;
  if exists (select 1 from public.sites where company_id = p_company) then return; end if;
  update public.company_settings set tagline = 'Building Material Suppliers & Excavation Contractors', address = 'Plot 14, Sample Industrial Estate, Pune 411001',
    phone = '+91 90000 00000', email = 'office@orbit-build.example', gstin = '27AAAAA0000A1Z5',
    bank_details = '{"bank_name": "Sample Bank", "account_no": "000000000000", "ifsc": "SMPL0000000", "branch": "Pune"}' where id = p_company;
  insert into public.crushers (company_id, name, area_label, lat, lng, radius_km) values
    (p_company, 'Wagholi', 'Wagholi, Pune', 18.5808, 73.9787, 1.5), (p_company, 'Moshi', 'Moshi, Pimpri-Chinchwad', 18.6760, 73.8480, 1.5);
  perform public.seed_nov_dec_2026(p_company);

  -- Raw telemetry so the monthly archive & purge has something to work on
  insert into public.anpr_scans (plate, site_id, confidence, result, scanned_at)
  select plate, site_id, 0.94, 'accepted', entry_at from public.material_loads where company_id = p_company;
  insert into public.gps_pings (vehicle_id, lat, lng, speed_kmh, accuracy_m, recorded_at)
  select v.id, 18.5808 + (18.6655 - 18.5808) * (k % 100) / 99.0, 73.9787 + (73.9070 - 73.9787) * (k % 100) / 99.0,
         28 + (k * 7) % 19, 6 + k % 9, now() - interval '1 day' - k * interval '3 hours'
  from public.vehicles v, generate_series(0, 199) k where v.company_id = p_company;
end $$;
revoke execute on function public.seed_demo(integer) from public, anon, authenticated;
grant execute on function public.seed_demo(integer) to service_role;

-- Make the new tables and functions visible to the API immediately
notify pgrst, 'reload schema';
