"use client";
import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { db } from "@/lib/supabase/client";
import type { Profile } from "@/lib/types";
import { api, q, useData } from "./hooks";
import { useProfile, useToast } from "./providers";
import { Badge, Button, Card, Confirm, Field, Form, Input, Modal, Waiting } from "./ui";

export function UsersSettings() {
  const me = useProfile();
  const toast = useToast();
  const [editing, setEditing] = useState<Profile | "new" | null>(null);
  const [deleting, setDeleting] = useState<Profile | null>(null);
  const { data, error, reload } = useData("users", () => q<Profile[]>(db().from("profiles").select("id, login_id, full_name, role").order("created_at")));
  if (!data) return <Waiting error={error} retry={reload} />;
  const u = editing === "new" ? undefined : editing ?? undefined;
  return (
    <Card title="Logins" action={<Button small kind="primary" onClick={() => setEditing("new")}><Plus size={16} /> Add login</Button>}>
      <ul className="divide-y divide-line">{data.map((x) => (
        <li key={x.id} className="flex flex-wrap items-center gap-3 py-3">
          <span className="min-w-0 flex-1 basis-44"><b className="break-all">{x.login_id}</b>{x.id === me.id && <span className="text-muted"> (you)</span>}<span className="block text-muted">{x.full_name || "No name"}</span></span>
          <Badge tone={x.role ? "ok" : "warning"} icon={false}>{x.role ? "Full access" : "No access"}</Badge>
          <span className="flex"><Button small kind="quiet" aria-label={`Edit ${x.login_id}`} onClick={() => setEditing(x)}><Pencil size={17} /></Button>
            <Button small kind="quiet" aria-label={`Delete ${x.login_id}`} disabled={x.id === me.id} onClick={() => setDeleting(x)}><Trash2 size={17} /></Button></span>
        </li>))}</ul>
      <Modal title={u ? `Edit ${u.login_id}` : "Add login"} open={!!editing} onClose={() => setEditing(null)}>
        <Form submit={u ? "Save changes" : "Add login"} onSubmit={async (f) => {
          const password = String(f.get("password"));
          const body = { loginId: f.get("loginId"), fullName: f.get("fullName"), ...(password && { password }) };
          if (u) await api(`/api/users/${u.id}`, "PATCH", body); else await api("/api/users", "POST", body);
          setEditing(null);
          // Your own name and ID are shown around the app, so load them again.
          if (u?.id === me.id) { window.location.reload(); return; }
          await reload(); toast(u ? "Login updated" : "Login added");
        }}>
          <Field label="User ID" hint="What this person types to sign in"><Input name="loginId" required defaultValue={u?.login_id} autoCapitalize="none" autoComplete="off" spellCheck={false} /></Field>
          <Field label="Name"><Input name="fullName" defaultValue={u?.full_name} autoComplete="off" /></Field>
          <Field label={u ? "New password" : "Password"} hint={u ? "Leave empty to keep the current one" : "At least 8 characters"}><Input name="password" type="password" minLength={8} required={!u} autoComplete="new-password" /></Field>
          <p className="text-sm text-muted sm:col-span-2">Every login has full access, including bills and deleting records.{u && !u.role && " Saving gives this login access."}</p>
        </Form>
      </Modal>
      {deleting && <Confirm title={`Delete ${deleting.login_id}?`} label="Delete login" onClose={() => setDeleting(null)} body="This person won't be able to sign in any more. Loads they recorded stay."
        onConfirm={async () => { await api(`/api/users/${deleting.id}`, "DELETE"); setDeleting(null); await reload(); }} />}
    </Card>
  );
}
