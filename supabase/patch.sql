-- LUNAR ERP : updates for photo proof, unregistered trucks, crusher areas and the vehicle document vault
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
create or replace function public.raw_log_stats(p_company integer, p_cutoff timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'gps_rows',  (select count(*) from public.gps_pings  where company_id = p_company and recorded_at < p_cutoff),
    'scan_rows', (select count(*) from public.anpr_scans where company_id = p_company and scanned_at  < p_cutoff),
    'bytes', coalesce((select sum(pg_column_size(g.*)) from public.gps_pings  g where company_id = p_company and recorded_at < p_cutoff), 0)
           + coalesce((select sum(pg_column_size(a.*)) from public.anpr_scans a where company_id = p_company and scanned_at  < p_cutoff), 0),
    'snapshot_files', (select count(entry_snapshot_url) + count(dump_snapshot_url) from public.material_loads where company_id = p_company and entry_at < p_cutoff),
    'snapshot_bytes', coalesce((select sum((o.metadata ->> 'size')::bigint) from storage.objects o
        join (select unnest(array[entry_snapshot_url, dump_snapshot_url]) path from public.material_loads where company_id = p_company and entry_at < p_cutoff) f on f.path = o.name
        where o.bucket_id = 'erp-files'), 0)
  )
$$;

-- Fills a demo company with sample sites, trucks, trips and bills dated around today.
create or replace function public.seed_demo(p_company integer) returns void
language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); c3 uuid := gen_random_uuid();
  sa uuid := gen_random_uuid(); sb uuid := gen_random_uuid(); sc uuid := gen_random_uuid();
  b uuid; m uuid;
begin
  if not exists (select 1 from public.company_settings where id = p_company and is_demo) then raise exception 'Not a demo company.'; end if;
  if exists (select 1 from public.sites where company_id = p_company) then return; end if;
  update public.company_settings set tagline = 'Building Material Suppliers & Excavation Contractors', address = 'Plot 14, Sample Industrial Estate, Pune 411001',
    phone = '+91 90000 00000', email = 'office@orbit-build.example', gstin = '27AAAAA0000A1Z5',
    bank_details = '{"bank_name": "Sample Bank", "account_no": "000000000000", "ifsc": "SMPL0000000", "branch": "Pune"}' where id = p_company;

  insert into public.clients (company_id, id, name, contact_person, phone, email, address) values
    (p_company, c1, 'Sahyadri Infra Projects Pvt Ltd', 'Rohan Deshmukh', '+91 90000 00001', 'accounts@sahyadri-infra.example', 'Baner Road, Baner, Pune 411045'),
    (p_company, c2, 'Deccan Habitat Developers LLP',   'Anjali Kulkarni', '+91 90000 00002', 'billing@deccan-habitat.example',  'Wakad, Pimpri-Chinchwad 411057'),
    (p_company, c3, 'Mula River Constructions',        'Imran Shaikh',    '+91 90000 00003', 'office@mula-river.example',       'Kharadi, Pune 411014');

  insert into public.sites (company_id, id, client_id, code, site_type, camera_id, name, location, status, area_sqft, layer_thickness_in, target_brass,
      exc_length_m, exc_breadth_m, exc_depth_m, exc_target_date, lat, lng, crusher_name, crusher_lat, crusher_lng, route, distance_km, created_at) values
    (p_company, sa, c1, 'SITE-A', 'Both', 'GATE-A', 'Pune Ring Road - Site A', 'Ring Road package, near Alandi, Pune', 'Active', 60000, 6, 300,
      40, 25, 3, today + 14, 18.6655, 73.9070, 'Wagholi Stone Crusher', 18.5808, 73.9787,
      '[[18.5808,73.9787],[18.5873,73.9702],[18.5962,73.9588],[18.6051,73.9465],[18.6112,73.9338],[18.6215,73.9262],[18.6338,73.9189],[18.6446,73.9121],[18.6558,73.9088],[18.6655,73.9070]]', 14.5, now() - interval '60 days'),
    (p_company, sb, c2, 'SITE-B', 'Both', 'GATE-B', 'Hinjewadi Tower - Site B', 'Hinjewadi Phase 3, Pune', 'Active', 24000, 6, 120,
      30, 20, 4, today + 20, 18.5840, 73.6930, 'Moshi Stone Crusher', 18.6760, 73.8480,
      '[[18.6760,73.8480],[18.6630,73.8260],[18.6500,73.8010],[18.6330,73.7740],[18.6150,73.7530],[18.5990,73.7270],[18.5840,73.6930]]', 23.0, now() - interval '50 days'),
    (p_company, sc, c3, 'SITE-C', 'Material Supply Only', 'GATE-C', 'Kharadi Warehouse', 'Kharadi, Pune', 'Active', 15000, 6, 75,
      0, 0, 0, null, 18.5510, 73.9410, 'Wagholi Stone Crusher', 18.5808, 73.9787, null, 6.5, now() - interval '40 days');

  insert into public.crushers (company_id, name, area_label, lat, lng, radius_km) values
    (p_company, 'Wagholi', 'Wagholi, Pune', 18.5808, 73.9787, 1.5), (p_company, 'Moshi', 'Moshi, Pimpri-Chinchwad', 18.6760, 73.8480, 1.5);

  insert into public.vehicles (company_id, plate, default_material, capacity_brass, mileage_kmpl, tank_litres, fuel_level_pct, puc_expiry, insurance_expiry, passing_expiry, created_at) values
    (p_company, 'MH 12 CT 0705', 'Crush Sand',   3,   4.2, 160, 72, today + 5,   today + 210, today + 400, now() - interval '4 minutes'),
    (p_company, 'MH 12 DE 4412', 'Metal 60mm',   4,   3.1, 300, 58, today + 95,  today + 6,   today + 320, now() - interval '3 minutes'),
    (p_company, 'MH 14 XY 9081', 'Plaster Sand', 2.5, 4.8, 160, 41, today + 120, today + 180, today + 105, now() - interval '2 minutes'),
    (p_company, 'MH 12 AB 3319', 'Crush Sand',   3,   4.4, 160, 86, today + 150, today + 240, today + 500, now() - interval '1 minute');

  -- 42 loads to Site A (132 brass), 10 to Site B, 12 to Site C
  insert into public.material_loads (site_id, vehicle_id, plate, material, brass, entry_at, source, camera_id, confidence)
  select x.site, v.id, v.plate, v.default_material, v.capacity_brass,
         ((today - x.d) + x.t) at time zone 'Asia/Kolkata', 'seed', x.cam, 0.90 + (x.i % 9) * 0.01
  from (
    select sa site, i, 1 + (42 - i) / 2 d, case when i % 2 = 1 then time '09:20' else time '14:35' end + (i % 7) * interval '4 minutes' t, 'GATE-A' cam from generate_series(1, 42) i
    union all
    select sb, i, 1 + (10 - i), time '17:10' + (i % 5) * interval '6 minutes', 'GATE-B' from generate_series(1, 10) i
    union all
    select sc, i, 52 - i / 2, case when i % 2 = 1 then time '10:05' else time '15:25' end, 'GATE-C' from generate_series(1, 12) i
  ) x
  join (select *, row_number() over (order by created_at) rn from public.vehicles where company_id = p_company) v on v.rn = 1 + (x.i - 1) % 4
  order by 6;

  -- Excavators: 6 past working days of shifts, 18 trucks a day at Site A and 8 at Site B
  update public.machines set name = 'Tata Hitachi EX 200', operator = 'Ganesh Pawar', attachment = 'Bucket', poclain_size = '210', hourly_rate = 1400 where site_id = sa returning id into m;
  insert into public.machine_sessions (machine_id, state, started_at, ended_at)
  select m, s.st, ((today - d) + s.a) at time zone 'Asia/Kolkata', ((today - d) + s.b) at time zone 'Asia/Kolkata'
  from generate_series(1, 6) d, (values ('Working', time '08:30', time '11:00'), ('Idle', time '11:00', time '11:40'),
       ('Working', time '11:40', time '13:00'), ('Idle', time '14:00', time '14:25'), ('Working', time '14:25', time '16:55')) s(st, a, b);
  insert into public.excavation_loads (site_id, machine_id, plate, brass, exit_at)
  select sa, m, v.plate, v.capacity_brass, ((today - d) + time '08:45' + k * interval '26 minutes') at time zone 'Asia/Kolkata'
  from generate_series(1, 6) d, generate_series(0, 17) k
  join (select *, row_number() over (order by created_at) rn from public.vehicles where company_id = p_company) v on v.rn = 1 + k % 4;

  update public.machines set name = 'JCB 205 NXT', operator = 'Santosh Jadhav', attachment = 'Breaker', poclain_size = '210', hourly_rate = 1800 where site_id = sb returning id into m;
  insert into public.machine_sessions (machine_id, state, started_at, ended_at)
  select m, s.st, ((today - d) + s.a) at time zone 'Asia/Kolkata', ((today - d) + s.b) at time zone 'Asia/Kolkata'
  from generate_series(1, 4) d, (values ('Working', time '09:00', time '12:30'), ('Idle', time '12:30', time '13:45')) s(st, a, b);
  insert into public.excavation_loads (site_id, machine_id, plate, brass, exit_at)
  select sb, m, v.plate, v.capacity_brass, ((today - d) + time '09:15' + k * interval '24 minutes') at time zone 'Asia/Kolkata'
  from generate_series(1, 4) d, generate_series(0, 7) k
  join (select *, row_number() over (order by created_at) rn from public.vehicles where company_id = p_company) v on v.rn = 1 + k % 4;

  update public.machines mc set
    working_seconds = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = mc.id and z.state = 'Working'), 0),
    idle_seconds    = coalesce((select sum(extract(epoch from ended_at - started_at)) from public.machine_sessions z where z.machine_id = mc.id and z.state = 'Idle'), 0)
  where company_id = p_company;
  perform public.sync_excavator_days(sa);
  perform public.sync_excavator_days(sb);

  -- Bills: one paid, one part-paid, one pending
  b := public.create_bill(sc, array(select id from public.material_loads where site_id = sc));
  update public.bills set paid_amount = total, bill_date = today - 44 where id = b;
  b := public.create_bill(sa, array(select id from public.material_loads where site_id = sa order by entry_at limit 24));
  update public.bills set paid_amount = 200000, bill_date = today - 9 where id = b;
  b := public.create_bill(sb, array(select id from public.material_loads where site_id = sb order by entry_at limit 6));
  update public.bills set bill_date = today - 4 where id = b;

  -- Raw telemetry so the monthly archive & purge has something to work on
  insert into public.anpr_scans (plate, site_id, camera_id, confidence, result, scanned_at)
  select plate, site_id, camera_id, confidence, 'accepted', entry_at from public.material_loads where company_id = p_company
  union all
  select plate, site_id, camera_id, confidence, 'duplicate', entry_at + interval '12 seconds' from public.material_loads where company_id = p_company and confidence > 0.94;
  insert into public.gps_pings (vehicle_id, lat, lng, speed_kmh, accuracy_m, recorded_at)
  select v.id, 18.5808 + (18.6655 - 18.5808) * (k % 100) / 99.0, 73.9787 + (73.9070 - 73.9787) * (k % 100) / 99.0,
         28 + (k * 7) % 19, 6 + k % 9, now() - interval '1 day' - k * interval '3 hours'
  from public.vehicles v, generate_series(0, 199) k where v.company_id = p_company;
end $$;

-- Removes one demo company with everything in it. Refuses real companies.
create or replace function public.drop_demo(p_company integer) returns void
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if not exists (select 1 from public.company_settings where id = p_company and is_demo) then raise exception 'Not a demo company.'; end if;
  foreach t in array array['gps_pings','vehicle_status','anpr_scans','material_samples','documents','unregistered_scans','crushers','excavator_challans','excavation_loads','material_loads',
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

-- Make the new tables and functions visible to the API immediately
notify pgrst, 'reload schema';
