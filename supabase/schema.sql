-- ============================================================================
-- LUNAR ERP : schema, security policies, and functions
-- Paste this whole file into Supabase > SQL Editor > Run. It is safe to re-run:
-- objects are created only if missing, and your own data is kept.
--
-- Every company is a separate workspace: each row carries a company_id and a login
-- only ever sees its own company. Company 1 is the first one (the ERP's owner).
-- "Create Account" adds a company; "Live Demo" makes a throw-away one.
--
-- 1 brass = 100 cubic feet = 2.8316846592 cubic metres
-- ============================================================================

-- ---------------------------------------------------------------- tables ----

-- Every login has full access. A profile with no role has NO access: that is
-- what a stranger gets if public sign-ups are left on.
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  login_id   text not null unique,
  full_name  text not null default '',
  role       text check (role = 'Admin'),
  created_at timestamptz not null default now()
);

create table if not exists public.clients (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) > 0),
  contact_person text not null default '',
  phone          text not null default '',
  email          text not null default '',
  address        text not null default '',
  gstin          text not null default '',
  created_at     timestamptz not null default now()
);

create table if not exists public.sites (
  id                 uuid primary key default gen_random_uuid(),
  client_id          uuid references public.clients(id) on delete restrict,
  code               text not null,
  name               text not null check (length(trim(name)) > 0),
  location           text not null default '',
  status             text not null default 'Active' check (status in ('Active', 'On Hold', 'Completed')),
  -- material requirement: area (sq ft) x layer thickness (in) / 12 / 100 = brass
  area_sqft          numeric(12,2) not null default 0 check (area_sqft >= 0),
  layer_thickness_in numeric(6,2)  not null default 6 check (layer_thickness_in >= 0),
  target_brass       numeric(12,2) not null default 0 check (target_brass >= 0),
  target_is_manual   boolean not null default false,
  -- excavation pit, metres
  exc_length_m       numeric(10,2) not null default 0 check (exc_length_m >= 0),
  exc_breadth_m      numeric(10,2) not null default 0 check (exc_breadth_m >= 0),
  exc_depth_m        numeric(10,2) not null default 0 check (exc_depth_m >= 0),
  exc_target_date    date,
  -- haul route
  lat                double precision,
  lng                double precision,
  crusher_name       text not null default 'Crusher',
  crusher_lat        double precision,
  crusher_lng        double precision,
  route              jsonb,                       -- [[lat,lng], ...] crusher -> site
  distance_km        numeric(8,2) not null default 0 check (distance_km >= 0),
  -- gate camera: any truck it reads is booked to this site
  camera_id          text,
  camera_stream_url  text not null default '',
  created_at         timestamptz not null default now()
);
create index if not exists sites_client_idx on public.sites(client_id);

create table if not exists public.camera_slots (
  id         uuid primary key default gen_random_uuid(),
  site_id    uuid not null references public.sites(id) on delete cascade,
  camera_id  text not null,
  kind       text not null check (kind in ('gate', 'excavator')),
  label      text not null,
  stream_url text not null default ''
);
create index if not exists camera_slots_site_idx on public.camera_slots(site_id);

-- The businesses using this ERP, one row each. Printed on every challan, invoice and report.
create table if not exists public.company_settings (
  id             integer primary key,
  company_name   text not null default '',
  tagline        text not null default '',
  address        text not null default '',
  phone          text not null default '',
  email          text not null default '',
  gstin          text not null default '',
  bank_details   jsonb not null default '{"bank_name": "", "account_no": "", "ifsc": "", "branch": ""}',
  logo_url       text not null default '',   -- file in the erp-files bucket: branding/...
  cgst_percent   numeric(5,2) not null default 2.5 check (cgst_percent between 0 and 50),
  sgst_percent   numeric(5,2) not null default 2.5 check (sgst_percent between 0 and 50),
  invoice_prefix text not null default 'INV-' check (length(invoice_prefix) <= 20),
  updated_at     timestamptz not null default now()
);
insert into public.company_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.material_rates (
  material       text primary key check (length(trim(material)) between 1 and 60),
  rate_per_brass numeric(12,2) not null check (rate_per_brass >= 0),
  gst_percent    numeric(5,2)  not null default 5 check (gst_percent between 0 and 100) -- no longer used: tax comes from company_settings
);

create table if not exists public.vehicles (
  id                uuid primary key default gen_random_uuid(),
  plate             text not null,
  plate_key         text generated always as (regexp_replace(upper(plate), '[^A-Z0-9]', '', 'g')) stored,
  type              text not null default 'Tipper',
  default_material  text not null,
  capacity_brass    numeric(6,2) not null default 3 check (capacity_brass > 0),
  mileage_kmpl      numeric(6,2) not null default 4 check (mileage_kmpl > 0),
  tank_litres       numeric(8,2) not null default 200 check (tank_litres > 0),
  fuel_level_pct    numeric(5,2) not null default 70 check (fuel_level_pct between 0 and 100),
  puc_expiry        date,
  insurance_expiry  date,
  passing_expiry    date,
  created_at        timestamptz not null default now()
);

create table if not exists public.bills (
  id          uuid primary key default gen_random_uuid(),
  bill_no     text not null,
  client_id   uuid not null references public.clients(id) on delete restrict,
  site_id     uuid not null references public.sites(id) on delete restrict,
  bill_date   date not null default (now() at time zone 'Asia/Kolkata')::date,
  lines       jsonb not null,  -- rates are frozen here at billing time
  subtotal    numeric(14,2) not null,
  gst         numeric(14,2) not null,
  total       numeric(14,2) not null,
  paid_amount numeric(14,2) not null default 0,
  status      text generated always as (
                case when paid_amount >= total then 'Paid' when paid_amount > 0 then 'Partial' else 'Pending' end
              ) stored,
  pdf_path    text,
  created_at  timestamptz not null default now(),
  check (paid_amount >= 0 and paid_amount <= total)
);
create index if not exists bills_client_idx on public.bills(client_id);
create index if not exists bills_site_idx   on public.bills(site_id);

create table if not exists public.material_loads (
  id            uuid primary key default gen_random_uuid(),
  challan_no    text not null,
  site_id       uuid not null references public.sites(id) on delete restrict,
  vehicle_id    uuid references public.vehicles(id) on delete set null,
  plate         text not null,
  material      text not null,
  brass         numeric(6,2) not null check (brass > 0),
  entry_at      timestamptz not null default now(),
  source        text not null default 'anpr',
  camera_id     text,
  confidence    numeric(5,4),
  is_override   boolean not null default false,
  snapshot_path text,
  challan_path  text,
  bill_id       uuid references public.bills(id) on delete set null,
  created_by    uuid references public.profiles(id) on delete set null
);
create index if not exists material_loads_site_idx  on public.material_loads(site_id, entry_at desc);
create index if not exists material_loads_plate_idx on public.material_loads(plate, entry_at desc);
create index if not exists material_loads_entry_idx on public.material_loads(entry_at desc);
create index if not exists material_loads_bill_idx  on public.material_loads(bill_id);

create table if not exists public.machines (
  id              uuid primary key default gen_random_uuid(),
  site_id         uuid not null references public.sites(id) on delete cascade,
  name            text not null,
  operator        text not null default '',
  attachment      text not null default 'Bucket' check (attachment in ('Bucket', 'Breaker')),
  state           text not null default 'Off' check (state in ('Working', 'Idle', 'Off')),
  state_since     timestamptz not null default now(),
  working_seconds bigint not null default 0,   -- closed sessions only
  idle_seconds    bigint not null default 0,
  task_title      text not null default 'Pit excavation',
  task_seconds    bigint not null default 0,
  task_started_at timestamptz
);
create index if not exists machines_site_idx on public.machines(site_id);

create table if not exists public.machine_sessions (
  id         bigint generated always as identity primary key,
  machine_id uuid not null references public.machines(id) on delete cascade,
  state      text not null check (state in ('Working', 'Idle')),
  started_at timestamptz not null default now(),
  ended_at   timestamptz
);
create index if not exists machine_sessions_idx on public.machine_sessions(machine_id, started_at desc);

create table if not exists public.excavation_loads (
  id         uuid primary key default gen_random_uuid(),
  site_id    uuid not null references public.sites(id) on delete restrict,
  machine_id uuid references public.machines(id) on delete set null,
  plate      text not null,
  brass      numeric(6,2) not null check (brass > 0),
  exit_at    timestamptz not null default now(),
  bill_id    uuid references public.bills(id) on delete set null
);
create index if not exists excavation_loads_site_idx on public.excavation_loads(site_id, exit_at desc);
create index if not exists excavation_loads_bill_idx on public.excavation_loads(bill_id);

-- Latest known position per truck (one row each)
create table if not exists public.vehicle_status (
  vehicle_id       uuid primary key references public.vehicles(id) on delete cascade,
  lat              double precision not null,
  lng              double precision not null,
  speed_kmh        numeric(6,2) not null default 0,
  halted_since     timestamptz,
  queue_started_at timestamptz,
  queue_seconds    integer,
  crusher_out_at   timestamptz,
  updated_at       timestamptz not null default now()
);

-- Raw, high-volume logs. These are the ONLY tables "Archive & Purge" deletes.
create table if not exists public.gps_pings (
  id          bigint generated always as identity primary key,
  vehicle_id  uuid not null references public.vehicles(id) on delete cascade,
  lat         double precision not null,
  lng         double precision not null,
  speed_kmh   numeric(6,2) not null default 0,
  accuracy_m  numeric(8,1),
  recorded_at timestamptz not null default now()
);
create index if not exists gps_pings_time_idx    on public.gps_pings(recorded_at);
create index if not exists gps_pings_vehicle_idx on public.gps_pings(vehicle_id);

create table if not exists public.anpr_scans (
  id         bigint generated always as identity primary key,
  plate      text not null,
  site_id    uuid references public.sites(id) on delete set null,
  camera_id  text,
  confidence numeric(5,4),
  result     text not null check (result in ('accepted', 'duplicate', 'unknown_vehicle')),
  scanned_at timestamptz not null default now()
);
create index if not exists anpr_scans_time_idx on public.anpr_scans(scanned_at);
create index if not exists anpr_scans_site_idx on public.anpr_scans(site_id);

-- Index of every file the ERP has written to Storage
create table if not exists public.documents (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('challan', 'bill', 'monthly-report', 'archive')),
  path       text not null unique,
  title      text not null,
  size_bytes bigint not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists documents_kind_idx on public.documents(kind, created_at desc);

-- Photo fingerprints that teach the gate camera what each material looks like.
-- material null = the empty gate, so the background isn't mistaken for a load.
create table if not exists public.material_samples (
  id         uuid primary key default gen_random_uuid(),
  material   text references public.material_rates(material) on update cascade on delete cascade,
  features   jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists material_samples_idx on public.material_samples(material);

-- ------------------------------------------- upgrades to older installs ----
-- Materials are a list the Admin manages. Renaming one updates trucks and loads;
-- a material that has been used can be hidden but not deleted.
alter table public.material_rates add column if not exists kind text not null default 'supply' check (kind in ('supply', 'excavation'));
alter table public.material_rates add column if not exists active boolean not null default true;
alter table public.material_rates add column if not exists color smallint not null default 1 check (color between 1 and 8);
alter table public.material_rates drop constraint if exists material_rates_material_check;
alter table public.material_rates add constraint material_rates_material_check check (length(trim(material)) between 1 and 60);

do $$
begin
  if not exists (select 1 from public.material_rates) then
    insert into public.material_rates (material, rate_per_brass, gst_percent) values
      ('Plaster Sand', 6500, 5), ('Crush Sand', 4800, 5), ('Metal 60mm', 3600, 5), ('Murrum / Mud', 1200, 18);
  end if;
  if not exists (select 1 from public.material_rates where kind = 'excavation') then
    update public.material_rates set kind = 'excavation', color = 2 where material = 'Murrum / Mud';
    update public.material_rates set color = 4 where material = 'Plaster Sand';
    update public.material_rates set color = 3 where material = 'Metal 60mm';
  end if;
end $$;

alter table public.vehicles alter column default_material drop default;
alter table public.vehicles drop constraint if exists vehicles_default_material_check;
alter table public.material_loads drop constraint if exists material_loads_material_check;
create index if not exists material_loads_material_idx on public.material_loads(material);
alter table public.material_loads add column if not exists material_source text not null default 'default'
  check (material_source in ('default', 'camera', 'manual'));
alter table public.material_loads drop constraint if exists material_loads_source_check;
alter table public.material_loads add constraint material_loads_source_check
  check (source in ('anpr', 'simulator', 'gate-camera', 'auto-camera', 'seed'));

-- Roles were removed: every login that had one now has full access.
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'Admin' where role in ('Site Manager', 'Operator');
alter table public.profiles add constraint profiles_role_check check (role = 'Admin');

alter table public.material_rates alter column gst_percent set default 5;
alter table public.clients add column if not exists gstin text not null default '';
alter table public.sites add column if not exists camera_id text;
alter table public.sites add column if not exists camera_stream_url text not null default '';
-- Gate cameras used to live in camera_slots, which now holds excavator views only
update public.sites s set camera_id = c.camera_id, camera_stream_url = c.stream_url
  from public.camera_slots c where c.site_id = s.id and c.kind = 'gate' and s.camera_id is null;
delete from public.camera_slots where kind = 'gate';

-- Invoices keep one editable row per trip
alter table public.bills add column if not exists items jsonb;
alter table public.bills add column if not exists month date;
alter table public.bills add column if not exists cgst_percent numeric(5,2) not null default 2.5;
alter table public.bills add column if not exists sgst_percent numeric(5,2) not null default 2.5;
alter table public.bills add column if not exists cgst numeric(14,2) not null default 0;
alter table public.bills add column if not exists sgst numeric(14,2) not null default 0;
update public.bills b set
  cgst = round(gst / 2, 2), sgst = gst - round(gst / 2, 2),
  cgst_percent = case when subtotal > 0 then round(gst / subtotal * 50, 2) else 0 end,
  sgst_percent = case when subtotal > 0 then round(gst / subtotal * 50, 2) else 0 end,
  items = coalesce((
    select jsonb_agg(jsonb_build_object('load_id', t.load_id, 'exc_id', t.exc_id, 'description', t.material, 'date', t.d,
                     'challan_no', t.challan_no, 'quantity', t.brass, 'rate', t.rate) order by t.material, t.at, t.challan_no)
    from (
      select l.id load_id, null::uuid exc_id, l.material, (l.entry_at at time zone 'Asia/Kolkata')::date d, l.entry_at at, l.challan_no, l.brass,
             coalesce((select (x ->> 'rate')::numeric from jsonb_array_elements(b.lines) x where x ->> 'material' = l.material limit 1), 0) rate
      from public.material_loads l where l.bill_id = b.id
      union all
      select null::uuid, e.id, m.material, (e.exit_at at time zone 'Asia/Kolkata')::date, e.exit_at, '', e.brass,
             coalesce((select (x ->> 'rate')::numeric from jsonb_array_elements(b.lines) x where x ->> 'material' = m.material limit 1), 0)
      from public.excavation_loads e, lateral (select material from public.material_rates where kind = 'excavation' limit 1) m where e.bill_id = b.id
    ) t), '[]')
where items is null;

-- Kind of work at a site, and its one saved camera. The bridge updates camera_seen_at while it is watching.
alter table public.sites add column if not exists site_type text not null default 'Both';
alter table public.sites drop constraint if exists sites_site_type_check;
alter table public.sites add constraint sites_site_type_check check (site_type in ('Material Supply Only', 'Excavation Only', 'Both'));
alter table public.sites add column if not exists camera_label text not null default '';
alter table public.sites add column if not exists camera_seen_at timestamptz;
-- The phone or GPS device that belongs to this truck
alter table public.vehicles add column if not exists tracker_device_id text not null default '';
-- Poclain / excavator specs
alter table public.machines add column if not exists poclain_size text not null default '210';
alter table public.machines add column if not exists hourly_rate numeric(12,2) not null default 0 check (hourly_rate >= 0);
alter table public.machines add column if not exists state_source text not null default 'manual' check (state_source in ('manual', 'camera'));

-- One row per excavator per day: the daily challan. Hours come from the Working timer until set by hand.
create table if not exists public.excavator_challans (
  id             uuid primary key default gen_random_uuid(),
  challan_no     text not null,
  site_id        uuid not null references public.sites(id) on delete restrict,
  machine_id     uuid references public.machines(id) on delete set null,
  work_date      date not null,
  machine_name   text not null default '',
  operator       text not null default '',
  poclain_size   text not null default '',
  attachment     text not null default 'Bucket',
  hourly_rate    numeric(12,2) not null default 0,   -- never printed on the challan
  hours_worked   numeric(6,2) not null check (hours_worked >= 0 and hours_worked <= 24),
  hours_is_manual boolean not null default false,
  challan_path   text,
  bill_id        uuid references public.bills(id) on delete set null,
  created_at     timestamptz not null default now(),
  unique (machine_id, work_date)
);
create index if not exists excavator_challans_site_idx on public.excavator_challans(site_id, work_date desc);
create index if not exists excavator_challans_bill_idx on public.excavator_challans(bill_id);

-- ------------------------------------------------- separate companies ----
alter table public.company_settings drop constraint if exists company_settings_id_check;
alter table public.company_settings alter column id drop default;
do $$
begin
  if (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'company_settings' and column_name = 'id') <> 'integer' then
    alter table public.company_settings alter column id type integer;
  end if;
end $$;
create sequence if not exists public.company_seq start 2;
alter table public.company_settings add column if not exists is_demo boolean not null default false;
alter table public.company_settings add column if not exists created_at timestamptz not null default now();
alter table public.company_settings add column if not exists challan_seq integer not null default 0;
alter table public.company_settings add column if not exists day_seq integer not null default 0;
alter table public.company_settings add column if not exists site_seq integer not null default 100;
-- Lets this company's camera bridge and GPS devices send data. Shown under Logins & Materials.
alter table public.company_settings add column if not exists bridge_key text not null
  default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));
create unique index if not exists company_bridge_key_idx on public.company_settings(bridge_key);

-- Company of the signed-in user, or null. SECURITY DEFINER so policies on profiles don't recurse.
alter table public.profiles add column if not exists company_id integer references public.company_settings(id) on delete set null;
update public.profiles set company_id = 1 where company_id is null and role = 'Admin';
create index if not exists profiles_company_idx on public.profiles(company_id);
create or replace function public.app_company() returns integer
language sql stable security definer set search_path = '' as $$
  select company_id from public.profiles where id = (select auth.uid()) and role = 'Admin'
$$;

-- Stamps the company on every row. A row that hangs on a site, truck, client... always gets that
-- record's company, so rows of two companies can never be mixed, and no row can change company.
create or replace function public.set_company() returns trigger
language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); c integer; p integer; t text; k text;
begin
  if tg_op = 'UPDATE' and old.company_id is not null and new.company_id is distinct from old.company_id then
    raise exception 'A record can''t be moved to another company.';
  end if;
  foreach t in array array['sites', 'clients', 'vehicles', 'machines', 'bills'] loop
    k := rtrim(t, 's') || '_id';
    if j ->> k is null then continue; end if;
    execute format('select company_id from public.%I where id = $1', t) into p using (j ->> k)::uuid;
    if p is null then continue; end if; -- the foreign key reports a missing record
    if c is not null and c <> p then raise exception 'These records belong to different companies.'; end if;
    c := p;
  end loop;
  if c is not null and new.company_id is not null and new.company_id <> c then raise exception 'These records belong to different companies.'; end if;
  new.company_id := coalesce(c, new.company_id, public.app_company());
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['clients','sites','camera_slots','material_rates','vehicles','bills','material_loads','machines','machine_sessions',
    'excavation_loads','excavator_challans','vehicle_status','gps_pings','anpr_scans','documents','material_samples'] loop
    execute format('alter table public.%I add column if not exists company_id integer references public.company_settings(id)', t);
    execute format('update public.%I set company_id = 1 where company_id is null', t); -- everything saved so far
    execute format('alter table public.%I alter column company_id set not null', t);
    execute format('create index if not exists %I on public.%I(company_id)', t || '_company_idx', t);
    execute format('drop trigger if exists aa_company on public.%I', t);
    execute format('create trigger aa_company before insert or update on public.%I for each row execute function public.set_company()', t);
  end loop;
end $$;

-- Numbers, plates and names are unique within a company
alter table public.sites drop constraint if exists sites_code_key;
alter table public.sites alter column code drop default;
create unique index if not exists sites_company_code_idx on public.sites(company_id, code);
drop index if exists public.sites_camera_idx;
create unique index if not exists sites_company_camera_idx on public.sites(company_id, upper(camera_id));
alter table public.camera_slots drop constraint if exists camera_slots_camera_id_key;
create unique index if not exists camera_slots_company_idx2 on public.camera_slots(company_id, camera_id);
alter table public.vehicles drop constraint if exists vehicles_plate_key_key;
create unique index if not exists vehicles_company_plate_idx on public.vehicles(company_id, plate_key);
create unique index if not exists vehicles_company_device_idx on public.vehicles(company_id, tracker_device_id) where tracker_device_id <> '';
alter table public.bills drop constraint if exists bills_bill_no_key;
alter table public.bills alter column bill_no drop default;
create unique index if not exists bills_company_no_idx on public.bills(company_id, bill_no);
alter table public.material_loads drop constraint if exists material_loads_challan_no_key;
alter table public.material_loads alter column challan_no drop default;
create unique index if not exists material_loads_company_no_idx on public.material_loads(company_id, challan_no);
create unique index if not exists excavator_challans_company_no_idx on public.excavator_challans(company_id, challan_no);

alter table public.vehicles drop constraint if exists vehicles_default_material_fkey;
alter table public.material_loads drop constraint if exists material_loads_material_fkey;
alter table public.material_samples drop constraint if exists material_samples_material_fkey;
do $$
begin
  if (select count(*) from pg_index i where i.indrelid = 'public.material_rates'::regclass and i.indisprimary and i.indnatts = 1) > 0 then
    alter table public.material_rates drop constraint material_rates_pkey;
    alter table public.material_rates add constraint material_rates_pkey primary key (company_id, material);
  end if;
end $$;
alter table public.vehicles add constraint vehicles_default_material_fkey
  foreign key (company_id, default_material) references public.material_rates(company_id, material) on update cascade on delete restrict;
alter table public.material_loads add constraint material_loads_material_fkey
  foreign key (company_id, material) references public.material_rates(company_id, material) on update cascade on delete restrict;
alter table public.material_samples add constraint material_samples_material_fkey
  foreign key (company_id, material) references public.material_rates(company_id, material) on update cascade on delete cascade;

-- Running numbers, one series per company, carrying on from the highest number already used
update public.company_settings c set
  challan_seq = greatest(challan_seq, coalesce((select max(substring(challan_no from 4)::int) from public.material_loads where company_id = c.id and challan_no ~ '^CH-[0-9]{1,8}$'), 0)),
  site_seq = greatest(site_seq, coalesce((select max(substring(code from 6)::int) from public.sites where company_id = c.id and code ~ '^SITE-[0-9]{1,8}$'), 0));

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
-- -------------------------------------------------------------- functions

-- Role of the signed-in user. SECURITY DEFINER so policies on profiles don't recurse.
create or replace function public.app_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;

-- Every auth user gets a profile. Role and company are read from app_metadata, which
-- only the service key can set. user_metadata is editable by the user, so it is
-- never trusted for them.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r boolean := coalesce(new.raw_app_meta_data ->> 'role' in ('Admin', 'Site Manager', 'Operator'), false);
  c integer := (new.raw_app_meta_data ->> 'company_id')::integer;
begin
  insert into public.profiles (id, login_id, full_name, role, company_id)
  values (
    new.id,
    case when new.email like '%@lunar-erp.local' then upper(split_part(new.email, '@', 1))
         else coalesce(new.email, new.id::text) end,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when r then 'Admin' end,
    case when r then coalesce(c, 1) end
  )
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users created before this file was run
insert into public.profiles (id, login_id)
select id, case when email like '%@lunar-erp.local' then upper(split_part(email, '@', 1)) else coalesce(email, id::text) end
from auth.users on conflict do nothing;

-- Every new site gets a gate camera ID, three excavator views and a machine
create or replace function public.site_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if coalesce(trim(new.code), '') = '' then
    update public.company_settings set site_seq = site_seq + 1 where id = new.company_id returning site_seq into n;
    new.code := 'SITE-' || n;
  end if;
  new.camera_id := coalesce(nullif(trim(new.camera_id), ''), new.code || '-GATE');
  return new;
end $$;
drop trigger if exists on_site_defaults on public.sites;
create trigger on_site_defaults before insert on public.sites
  for each row execute function public.site_defaults();

create or replace function public.provision_site() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.camera_slots (site_id, camera_id, kind, label) values
    (new.id, new.code || '-EXC-1', 'excavator', 'Front view'),
    (new.id, new.code || '-EXC-2', 'excavator', 'Side view'),
    (new.id, new.code || '-EXC-3', 'excavator', 'Truck loading bay');
  insert into public.machines (site_id, name) values (new.id, 'Excavator 1');
  return new;
end $$;
drop trigger if exists on_site_created on public.sites;
create trigger on_site_created after insert on public.sites
  for each row execute function public.provision_site();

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

-- Next free number for the prefix set in Company Profile: INV-00004
drop function if exists public.next_invoice_no();
create or replace function public.next_invoice_no(p_company integer) returns text
language sql stable security definer set search_path = '' as $$
  with c as (select invoice_prefix p from public.company_settings where id = p_company),
  n as (select coalesce(max(substring(b.bill_no from length(c.p) + 1)::bigint), 0) + 1 v from c
        left join public.bills b on b.company_id = p_company and left(b.bill_no, length(c.p)) = c.p and substring(b.bill_no from length(c.p) + 1) ~ '^[0-9]{1,12}$')
  select c.p || lpad(n.v::text, greatest(5, length(n.v::text)), '0') from c, n
$$;

-- Create (p_bill null) or rewrite an invoice from its edited rows, atomically.
-- Totals are worked out here. Trips and excavator days taken off the invoice become unbilled again.
drop function if exists public.save_invoice(uuid, uuid, text, date, date, jsonb, numeric, numeric);
create or replace function public.save_invoice(
  p_company integer, p_bill uuid, p_site uuid, p_no text, p_date date, p_month date, p_items jsonb, p_cgst numeric, p_sgst numeric
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := p_bill; v_client uuid; v_items jsonb; v_lines jsonb; v_sub numeric; v_c numeric; v_s numeric;
  v_loads uuid[]; v_exc uuid[]; v_hours uuid[]; n int; m int; h int;
begin
  if p_bill is null then
    select client_id into v_client from public.sites where id = p_site and company_id = p_company;
    if v_client is null then raise exception 'This site has no client. Link a client to the site first.'; end if;
  else
    perform 1 from public.bills where id = p_bill and site_id = p_site and company_id = p_company for update;
    if not found then raise exception 'Invoice not found.'; end if;
  end if;
  select array_agg((i ->> 'load_id')::uuid) filter (where i ->> 'load_id' is not null),
         array_agg((i ->> 'exc_id')::uuid)  filter (where i ->> 'exc_id'  is not null),
         array_agg((i ->> 'hour_id')::uuid) filter (where i ->> 'hour_id' is not null)
    into v_loads, v_exc, v_hours from jsonb_array_elements(p_items) i;
  v_loads := coalesce(v_loads, '{}'); v_exc := coalesce(v_exc, '{}'); v_hours := coalesce(v_hours, '{}');

  perform 1 from public.material_loads   where id = any(v_loads) order by id for update;
  perform 1 from public.excavation_loads where id = any(v_exc)   order by id for update;
  perform 1 from public.excavator_challans where id = any(v_hours) order by id for update;
  select count(*) into n from public.material_loads   where id = any(v_loads) and site_id = p_site and (bill_id is null or bill_id = p_bill);
  select count(*) into m from public.excavation_loads where id = any(v_exc)   and site_id = p_site and (bill_id is null or bill_id = p_bill);
  select count(*) into h from public.excavator_challans where id = any(v_hours) and site_id = p_site and (bill_id is null or bill_id = p_bill);
  if n <> cardinality(v_loads) or m <> cardinality(v_exc) or h <> cardinality(v_hours) then
    raise exception 'Some of these trips or days were billed on another invoice or deleted meanwhile. Reload the page to get the current list.';
  end if;

  select jsonb_agg(jsonb_build_object('load_id', i -> 'load_id', 'exc_id', i -> 'exc_id', 'hour_id', i -> 'hour_id', 'unit', coalesce(i ->> 'unit', 'BRASS'), 'description', i ->> 'description', 'date', i ->> 'date',
           'challan_no', i ->> 'challan_no', 'quantity', (i ->> 'quantity')::numeric, 'rate', (i ->> 'rate')::numeric) order by o),
         sum(round((i ->> 'quantity')::numeric * (i ->> 'rate')::numeric, 2))
    into v_items, v_sub from jsonb_array_elements(p_items) with ordinality t(i, o);
  if v_items is null then raise exception 'Add at least one row.'; end if;
  v_c := round(v_sub * p_cgst / 100, 2);
  v_s := round(v_sub * p_sgst / 100, 2);
  select jsonb_agg(jsonb_build_object('material', d, 'trips', c, 'brass', qty, 'rate', rate, 'gst_percent', p_cgst + p_sgst, 'amount', amt) order by d)
    into v_lines from (
      select i ->> 'description' d, (i ->> 'rate')::numeric rate, count(*) c, sum((i ->> 'quantity')::numeric) qty,
             sum(round((i ->> 'quantity')::numeric * (i ->> 'rate')::numeric, 2)) amt
      from jsonb_array_elements(v_items) i group by 1, 2) g;

  if v_id is null then
    insert into public.bills (bill_no, client_id, site_id, bill_date, month, items, lines, subtotal, cgst_percent, sgst_percent, cgst, sgst, gst, total)
    values (coalesce(nullif(trim(p_no), ''), public.next_invoice_no(p_company)), v_client, p_site, p_date, p_month, v_items, v_lines, v_sub, p_cgst, p_sgst, v_c, v_s, v_c + v_s, v_sub + v_c + v_s)
    returning id into v_id;
  else
    update public.bills set bill_no = coalesce(nullif(trim(p_no), ''), bill_no), bill_date = p_date, month = p_month, items = v_items, lines = v_lines,
      subtotal = v_sub, cgst_percent = p_cgst, sgst_percent = p_sgst, cgst = v_c, sgst = v_s, gst = v_c + v_s, total = v_sub + v_c + v_s
    where id = v_id;
    update public.material_loads   set bill_id = null where bill_id = v_id and id <> all(v_loads);
    update public.excavation_loads set bill_id = null where bill_id = v_id and id <> all(v_exc);
    update public.excavator_challans set bill_id = null where bill_id = v_id and id <> all(v_hours);
  end if;
  update public.material_loads   set bill_id = v_id where id = any(v_loads);
  update public.excavation_loads set bill_id = v_id where id = any(v_exc);
  update public.excavator_challans set bill_id = v_id where id = any(v_hours);
  return v_id;
end $$;

-- Invoice the given unbilled loads at current rates (used by the demo data)
create or replace function public.create_bill(p_site uuid, p_loads uuid[], p_exc uuid[] default '{}') returns uuid
language sql security definer set search_path = '' as $$
  select public.save_invoice(s.company_id, null, p_site, null, (now() at time zone 'Asia/Kolkata')::date, null,
    (select jsonb_agg(jsonb_build_object('load_id', t.load_id, 'exc_id', t.exc_id, 'description', t.material, 'date', (t.at at time zone 'Asia/Kolkata')::date,
       'challan_no', t.challan_no, 'quantity', t.brass, 'rate', r.rate_per_brass) order by t.material, t.at, t.challan_no)
     from (select id load_id, null::uuid exc_id, material, entry_at at, challan_no, brass from public.material_loads where id = any(p_loads)
           union all
           select null, id, (select material from public.material_rates where company_id = s.company_id and kind = 'excavation' limit 1), exit_at, '', brass from public.excavation_loads where id = any(p_exc)) t
     join public.material_rates r on r.company_id = s.company_id and r.material = t.material),
    c.cgst_percent, c.sgst_percent)
  from public.sites s join public.company_settings c on c.id = s.company_id where s.id = p_site
$$;

-- Change machine state, closing the running session. Runs with the caller's own RLS.
drop function if exists public.set_machine_state(uuid, text);
create or replace function public.set_machine_state(p_machine uuid, p_state text, p_source text default 'manual', p_at timestamptz default now()) returns void
language plpgsql security invoker set search_path = '' as $$
declare m public.machines; secs bigint; v_at timestamptz;
begin
  select * into m from public.machines where id = p_machine for update;
  if m.id is null then raise exception 'Machine not found or not permitted'; end if;
  if m.state = p_state then return; end if;
  v_at := least(now(), greatest(p_at, m.state_since));
  secs := extract(epoch from v_at - m.state_since)::bigint;
  update public.machine_sessions set ended_at = greatest(v_at, started_at) where machine_id = p_machine and ended_at is null;
  update public.machines set
    working_seconds = working_seconds + case when m.state = 'Working' then secs else 0 end,
    idle_seconds    = idle_seconds    + case when m.state = 'Idle'    then secs else 0 end,
    state = p_state, state_since = v_at, state_source = p_source
  where id = p_machine;
  if p_state <> 'Off' then
    insert into public.machine_sessions (machine_id, state, started_at) values (p_machine, p_state, v_at);
  end if;
end $$;

-- Turns the Working timer into one daily challan per excavator per day, from the last 62 days.
-- Days set by hand or already billed are left alone.
create or replace function public.sync_excavator_days(p_site uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if (select auth.role()) <> 'service_role' and (select company_id from public.sites where id = p_site) is distinct from public.app_company() then
    raise exception 'Site not found.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_site::text, 0));
  -- The camera started this machine and then went offline: stop its clock at the last moment it was watched.
  for r in select m.id, greatest(s.camera_seen_at, m.state_since) at from public.machines m join public.sites s on s.id = m.site_id
           where s.id = p_site and m.state <> 'Off' and m.state_source = 'camera' and coalesce(s.camera_seen_at, m.state_since) < now() - interval '5 minutes' loop
    perform public.set_machine_state(r.id, 'Off', 'camera', r.at);
  end loop;
  insert into public.excavator_challans (site_id, machine_id, work_date, machine_name, operator, poclain_size, attachment, hourly_rate, hours_worked)
  select p_site, m.id, d.day, m.name, m.operator, m.poclain_size, m.attachment, m.hourly_rate, least(24, round(d.secs / 3600, 2))
  from public.machines m
  cross join lateral (
    select g::date as day, sum(extract(epoch from least(coalesce(z.ended_at, now()), (g + interval '1 day') at time zone 'Asia/Kolkata') - greatest(z.started_at, g at time zone 'Asia/Kolkata'))) as secs
    from public.machine_sessions z
    cross join lateral generate_series(date_trunc('day', z.started_at at time zone 'Asia/Kolkata'), coalesce(z.ended_at, now()) at time zone 'Asia/Kolkata', interval '1 day') g
    where z.machine_id = m.id and z.state = 'Working' and coalesce(z.ended_at, now()) > now() - interval '62 days'
    group by 1
  ) d
  where m.site_id = p_site and d.secs >= 36 and d.day > (now() - interval '61 days')::date
    -- checked here as well, so looking at the page doesn't use up challan numbers
    and not exists (select 1 from public.excavator_challans e where e.machine_id = m.id and e.work_date = d.day)
  order by d.day, m.name
  on conflict (machine_id, work_date) do nothing;
  update public.excavator_challans x set hours_worked = d.hours,
    -- today's challan follows the machine's settings; earlier days keep the ones they were worked with
    machine_name = case when d.today then m.name else x.machine_name end, operator = case when d.today then m.operator else x.operator end,
    poclain_size = case when d.today then m.poclain_size else x.poclain_size end, attachment = case when d.today then m.attachment else x.attachment end,
    hourly_rate = case when d.today then m.hourly_rate else x.hourly_rate end
  from public.machines m, lateral (
    select e.id, e.work_date = (now() at time zone 'Asia/Kolkata')::date today, (
      select coalesce(least(24, round(sum(greatest(0, extract(epoch from least(coalesce(z.ended_at, now()), (e.work_date + 1)::timestamp at time zone 'Asia/Kolkata') - greatest(z.started_at, e.work_date::timestamp at time zone 'Asia/Kolkata')))) / 3600, 2)), 0)
      from public.machine_sessions z where z.machine_id = m.id and z.state = 'Working') hours
    from public.excavator_challans e where e.machine_id = m.id and e.bill_id is null and not e.hours_is_manual and e.work_date >= (now() at time zone 'Asia/Kolkata')::date - 2) d
  where m.site_id = p_site and x.id = d.id and (d.today or x.hours_worked <> d.hours);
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

-- Everything the monthly report needs, aggregated in the database
create or replace function public.monthly_report(p_month date, p_site uuid default null) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with b as (
    select (date_trunc('month', p_month)::timestamp at time zone 'Asia/Kolkata') s,
           ((date_trunc('month', p_month) + interval '1 month')::timestamp at time zone 'Asia/Kolkata') e
  ), l as (
    select ml.*, si.distance_km, v.mileage_kmpl
    from public.material_loads ml join public.sites si on si.id = ml.site_id
    left join public.vehicles v on v.id = ml.vehicle_id, b
    where ml.entry_at >= b.s and ml.entry_at < b.e and (p_site is null or ml.site_id = p_site)
  ), x as (
    select el.* from public.excavation_loads el, b
    where el.exit_at >= b.s and el.exit_at < b.e and (p_site is null or el.site_id = p_site)
  ), ms as (
    select z.state, sum(extract(epoch from least(coalesce(z.ended_at, now()), b.e) - greatest(z.started_at, b.s))) secs
    from public.machine_sessions z join public.machines mc on mc.id = z.machine_id, b
    where z.started_at < b.e and coalesce(z.ended_at, now()) > b.s and (p_site is null or mc.site_id = p_site)
    group by z.state
  )
  select jsonb_build_object(
    'materials', coalesce((select jsonb_agg(t order by t.material) from (select material, sum(brass) brass, count(*) trips from l group by material) t), '[]'),
    -- fuel = round trip crusher <-> site at the vehicle's rated mileage
    'vehicles', coalesce((select jsonb_agg(t order by t.trips desc, t.plate) from (
        select plate, count(*) trips, sum(brass) brass, round(coalesce(sum(2 * distance_km / mileage_kmpl), 0), 1) fuel_l from l group by plate) t), '[]'),
    'excavated_brass', coalesce((select sum(brass) from x), 0),
    'excavated_trips', (select count(*) from x),
    'working_seconds', coalesce((select round(secs) from ms where state = 'Working'), 0),
    'idle_seconds',    coalesce((select round(secs) from ms where state = 'Idle'), 0)
  )
$$;

-- Raw log size before a cutoff (row counts + bytes)
drop function if exists public.raw_log_stats(timestamptz);
drop function if exists public.export_raw_logs(text, timestamptz, bigint, int);
drop function if exists public.purge_raw_logs(timestamptz);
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

create or replace function public.export_raw_logs(p_company integer, p_table text, p_cutoff timestamptz, p_after bigint, p_limit int default 10000) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if p_table = 'gps_pings' then
    select coalesce(jsonb_agg(t order by t.id), '[]') into r from
      (select * from public.gps_pings where company_id = p_company and recorded_at < p_cutoff and id > p_after order by id limit p_limit) t;
  elsif p_table = 'anpr_scans' then
    select coalesce(jsonb_agg(t order by t.id), '[]') into r from
      (select * from public.anpr_scans where company_id = p_company and scanned_at < p_cutoff and id > p_after order by id limit p_limit) t;
  else raise exception 'Unknown log table'; end if;
  return r;
end $$;

create or replace function public.purge_raw_logs(p_company integer, p_cutoff timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g bigint; a bigint;
begin
  delete from public.gps_pings  where company_id = p_company and recorded_at < p_cutoff; get diagnostics g = row_count;
  delete from public.anpr_scans where company_id = p_company and scanned_at  < p_cutoff; get diagnostics a = row_count;
  return jsonb_build_object('gps_rows', g, 'scan_rows', a);
end $$;

-- -------------------------------------------- companies and the live demo ----

-- A new company with a starting material list. Rates are examples.
create or replace function public.new_company(p_name text, p_demo boolean default false) returns integer
language plpgsql security definer set search_path = '' as $$
declare c integer := nextval('public.company_seq');
begin
  insert into public.company_settings (id, company_name, is_demo) values (c, trim(p_name), p_demo);
  insert into public.material_rates (company_id, material, rate_per_brass, kind, color) values
    (c, 'Plaster Sand', 6500, 'supply', 4), (c, 'Crush Sand', 4800, 'supply', 1), (c, 'Metal 60mm', 3600, 'supply', 3), (c, 'Murrum / Mud', 1200, 'excavation', 2);
  return c;
end $$;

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

-- ------------------------------------------------------------------ views ----

create or replace view public.site_progress with (security_invoker = true) as
select s.id site_id,
  coalesce(l.brass, 0) delivered_brass, coalesce(l.n, 0) load_count, coalesce(l.unbilled, 0) unbilled_loads,
  coalesce(x.brass, 0) excavated_brass, coalesce(x.n, 0) excavation_trips, coalesce(x.unbilled, 0) unbilled_excavation
from public.sites s
left join (select site_id, sum(brass) brass, count(*) n, count(*) filter (where bill_id is null) unbilled
           from public.material_loads group by site_id) l on l.site_id = s.id
left join (select site_id, sum(brass) brass, count(*) n, count(*) filter (where bill_id is null) unbilled
           from public.excavation_loads group by site_id) x on x.site_id = s.id;

create or replace view public.client_summary with (security_invoker = true) as
select c.id client_id,
  (select count(*) from public.sites s where s.client_id = c.id) site_count,
  coalesce(b.billed, 0) total_billed, coalesce(b.billed - b.paid, 0) balance,
  case when b.billed is null then 'No bills' when b.paid >= b.billed then 'Paid'
       when b.paid > 0 then 'Partial' else 'Pending' end payment_status,
  coalesce(b.pending, 0) pending_bills
from public.clients c
left join (select client_id, sum(total) billed, sum(paid_amount) paid, count(*) filter (where status <> 'Paid') pending from public.bills group by client_id) b on b.client_id = c.id;

-- Material names and colours
create or replace view public.materials as
select material, kind, active, color from public.material_rates where company_id = (select public.app_company());

-- --------------------------------------------------- row level security ----
-- A login sees and edits everything of its own company and nothing of any other.
-- Logins, company profiles, gate loads, invoices, pings and files are written only by the server (service key).

do $$
declare t text; server_only text[] := array['profiles','company_settings','bills','material_loads','excavation_loads','excavator_challans','vehicle_status','gps_pings','anpr_scans','documents'];
begin
  foreach t in array array['profiles','clients','sites','camera_slots','material_rates','vehicles','bills','material_loads','machines','machine_sessions',
    'excavation_loads','excavator_challans','vehicle_status','gps_pings','anpr_scans','documents','material_samples','company_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    if not t = any(server_only) then execute format('grant insert, update, delete on public.%I to authenticated', t); end if;
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists admin_all on public.%I', t);      -- from older versions
    execute format('drop policy if exists manager_read on public.%I', t);
    execute format('drop policy if exists manager_write on public.%I', t);
    execute format('drop policy if exists operator_read on public.%I', t);
    execute format('drop policy if exists own_company on public.%I', t);
    execute format('create policy own_company on public.%I for all to authenticated using (%2$I = (select public.app_company())) with check (%2$I = (select public.app_company()))',
      t, case when t = 'company_settings' then 'id' else 'company_id' end);
  end loop;
end $$;
drop policy if exists own_profile on public.profiles;
create policy own_profile on public.profiles for select to authenticated using (id = (select auth.uid()));

revoke all on public.site_progress, public.client_summary, public.materials from anon, authenticated;
grant select on public.site_progress, public.client_summary, public.materials to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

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

-- ---------------------------------------------------------------- storage ----
-- Private bucket. The server hands out short-lived signed links after a role check,
-- so no storage policies are needed. Folders appear when the first file is saved:
--   challans/  bills/  monthly-reports/  snapshots/  branding/
insert into storage.buckets (id, name, public, file_size_limit)
values ('erp-files', 'erp-files', false, 20971520)
on conflict (id) do update set public = false;

-- Make the new tables and functions visible to the API immediately
notify pgrst, 'reload schema';
