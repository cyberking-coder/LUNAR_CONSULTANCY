/** Every login has full access. A profile without the role (a stranger who signed up) has none. */
export type Role = "Admin";

export type BankDetails = { bank_name: string; account_no: string; ifsc: string; branch: string };
export type Company = {
  company_name: string; tagline: string; address: string; phone: string; email: string; gstin: string; bank_details: BankDetails;
  logo_url: string; cgst_percent: number; sgst_percent: number; invoice_prefix: string; updated_at: string; bridge_key: string;
};
/** Name from the Admin's material list. */
export type Material = string;
export type MaterialInfo = { material: string; kind: "supply" | "excavation"; active: boolean; color: number };

export type Profile = { id: string; login_id: string; full_name: string; role: Role | null; company_id: number | null; is_demo: boolean; company_name: string };

export type Client = { id: string; name: string; contact_person: string; phone: string; email: string; address: string; gstin: string };
export type PaymentStatus = "Paid" | "Partial" | "Pending" | "No bills";
export type ClientSummary = { client_id: string; site_count: number; total_billed: number; balance: number; payment_status: PaymentStatus; pending_bills: number };

export type LatLng = [number, number];
export const SITE_TYPES = ["Material Supply Only", "Excavation Only", "Both"] as const;
export type Site = {
  id: string; client_id: string | null; code: string; name: string; location: string;
  status: "Active" | "On Hold" | "Completed"; site_type: (typeof SITE_TYPES)[number];
  area_sqft: number; layer_thickness_in: number; target_brass: number; target_is_manual: boolean;
  exc_length_m: number; exc_breadth_m: number; exc_depth_m: number; exc_target_date: string | null;
  lat: number | null; lng: number | null; crusher_name: string; crusher_lat: number | null; crusher_lng: number | null;
  route: LatLng[] | null; distance_km: number; created_at: string;
  camera_id: string | null; camera_stream_url: string; camera_label: string; camera_seen_at: string | null;
};
export type SiteProgress = {
  site_id: string; delivered_brass: number; load_count: number; unbilled_loads: number;
  excavated_brass: number; excavation_trips: number; unbilled_excavation: number;
};

export type Vehicle = {
  id: string; plate: string; plate_key: string; default_material: Material;
  capacity_brass: number; mileage_kmpl: number; tank_litres: number; fuel_level_pct: number;
  puc_expiry: string | null; insurance_expiry: string | null; passing_expiry: string | null; tracker_device_id: string;
};
export type DocType = "puc" | "insurance" | "passing";
/** One certificate file. The active one is shown on View; the others are its history. */
export type VehicleDocument = { id: string; vehicle_id: string; doc_type: DocType; expiry_date: string; file_path: string; is_active: boolean; uploaded_at: string };
export type VehicleStatus = {
  vehicle_id: string; lat: number; lng: number; speed_kmh: number; halted_since: string | null;
  queue_started_at: string | null; queue_seconds: number | null; crusher_out_at: string | null; updated_at: string;
  /** Where it is queuing, or the crusher it last left */
  crusher_name: string | null; crusher_lat: number | null; crusher_lng: number | null; crusher_radius_km: number | null;
};

export type Load = {
  id: string; challan_no: string; site_id: string; vehicle_id: string | null; plate: string; material: Material;
  brass: number; entry_at: string; source: string; camera_id: string | null; confidence: number | null;
  is_override: boolean; material_source: "default" | "camera" | "manual"; snapshot_path: string | null; challan_path: string | null; bill_id: string | null;
  /** Storage paths of the two stamped photos */
  entry_snapshot_url: string | null; dump_snapshot_url: string | null; dump_at: string | null;
};
/** A plate read at a gate that isn't in Vehicle Details. */
export type UnregisteredScan = {
  id: string; site_id: string; plate: string; scanned_at: string; confidence: number | null; material: Material | null; status: "pending" | "added" | "ignored";
  entry_snapshot_url: string | null; dump_snapshot_url: string | null; dump_at: string | null; load_id: string | null;
};
/** A crusher or quarry and the circle around it. Shared by all sites. */
export type Crusher = { id: string; name: string; area_label: string; lat: number; lng: number; radius_km: number };
/** One truck of murrum leaving a site, and its challan CH-EX-00001. */
export type ExcavationLoad = {
  id: string; challan_no: string; site_id: string; machine_id: string | null; plate: string; brass: number; exit_at: string; bill_id: string | null;
  /** Storage paths of the two stamped photos */
  loading_snapshot_url: string | null; exit_snapshot_url: string | null; challan_path: string | null;
};

export type BillLine = { material: string; trips: number; brass: number; rate: number; gst_percent: number; amount: number };
/** One printed row. load_id / exc_id / hour_id tie it to the trip or excavator day it bills; all are empty on rows typed by hand. */
export type BillItem = { load_id: string | null; exc_id: string | null; hour_id?: string | null; unit?: "BRASS" | "HRS"; description: string; date: string; challan_no: string; quantity: number; rate: number };
export type Bill = {
  id: string; bill_no: string; client_id: string; site_id: string; bill_date: string; lines: BillLine[]; items: BillItem[]; month: string | null;
  cgst_percent: number; sgst_percent: number; cgst: number; sgst: number;
  subtotal: number; gst: number; total: number; paid_amount: number; status: "Paid" | "Partial" | "Pending"; pdf_path: string | null;
};
export const PAYMENT_MODES = ["Cash", "RTGS", "Cheque"] as const;
/** Money received. Without an invoice_id it pays the client's oldest bills first. "Earlier" is money from before payments were recorded one by one. */
export type Payment = {
  id: string; client_id: string; invoice_id: string | null; amount: number; payment_date: string; mode: (typeof PAYMENT_MODES)[number] | "Earlier";
  reference_number: string; bank_name: string; notes: string; created_at: string;
};
export type Rate = MaterialInfo & { rate_per_brass: number };

export type MachineState = "Working" | "Idle" | "Off";
export type Machine = {
  id: string; site_id: string; name: string; operator: string; attachment: "Bucket" | "Breaker"; poclain_size: string; hourly_rate: number;
  state: MachineState; state_since: string; working_seconds: number; idle_seconds: number;
  task_title: string; task_seconds: number; task_started_at: string | null;
};
/** One excavator's work on one day, and its daily challan. */
export type ExcavatorDay = {
  id: string; challan_no: string; site_id: string; machine_id: string | null; work_date: string; machine_name: string; operator: string;
  poclain_size: string; attachment: string; hourly_rate: number; hours_worked: number; hours_is_manual: boolean; bill_id: string | null;
};
export type CameraSlot = { id: string; site_id: string; camera_id: string; kind: "excavator"; label: string; stream_url: string };

export type Doc = { id: string; kind: "challan" | "bill" | "monthly-report" | "archive"; path: string; title: string; size_bytes: number; created_at: string };

export type MonthlyReport = {
  materials: { material: Material; brass: number; trips: number }[];
  vehicles: { plate: string; trips: number; brass: number; fuel_l: number }[];
  excavated_brass: number; excavated_trips: number; working_seconds: number; idle_seconds: number;
};
export type LogStats = { gps_rows: number; scan_rows: number; bytes: number; snapshot_files: number; snapshot_bytes: number };
