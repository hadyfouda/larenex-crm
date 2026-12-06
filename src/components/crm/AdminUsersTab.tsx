import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { type StaffRow } from "@/lib/staff-auth.service";
import { STAFF_ROLES, ROLE_LABELS, roleNeedsBricks, roleHasManager, managerRolesFor, type StaffRole } from "@/lib/permissions";
import type { Brick, Line } from "@/lib/crm.types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { UserPlus, RefreshCw, Copy, KeyRound, Pencil, ShieldCheck, Power } from "lucide-react";

interface AdminUsersTabProps {
  currentUserId: string;
  /** territories defined under Setup */
  bricks: Brick[];
  /** product lines defined under Setup */
  lines?: Line[];
}

interface FormState {
  userId?: string;
  email: string;
  displayName: string;
  role: StaffRole;
  line: string;
  district: string;
  bricks: string[];
  /** direct manager (the person who approves plans and sees this person's work) */
  managerId: string;
}

const EMPTY_FORM: FormState = { email: "", displayName: "", role: "Medical Rep", line: "", district: "", bricks: [], managerId: "" };

const selectClass =
  "w-full h-10 rounded-md border bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/40";

export async function callAdmin(payload: Record<string, unknown>): Promise<any> {
  if (!supabase) throw new Error("Service unavailable");
  const { data, error } = await supabase.functions.invoke("lx-staff-admin", { body: payload });
  if (error) {
    // supabase-js hides the JSON body of non-2xx responses in error.context
    let message = error.message;
    try {
      const body = await (error as any).context?.json?.();
      if (body?.error) message = body.error;
    } catch {
      /* keep default message */
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export function AdminUsersTab({ currentUserId, bricks, lines = [] }: AdminUsersTabProps) {
  const [rows, setRows] = useState<StaffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [brickSearch, setBrickSearch] = useState("");
  const [secret, setSecret] = useState<{ email: string; password: string; note?: string } | null>(null);

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("lx_staff")
      .select("user_id, email, display_name, role, line, district, bricks, active, created_at, manager_id")
      .order("created_at", { ascending: true });
    if (error) toast.error("Could not load users: " + error.message);
    setRows((data as StaffRow[]) || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.email.toLowerCase().includes(q) || r.display_name.toLowerCase().includes(q) || r.role.toLowerCase().includes(q));
  }, [rows, filter]);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setBrickSearch("");
    setFormOpen(true);
  };

  const openEdit = (r: StaffRow) => {
    setForm({
      userId: r.user_id,
      email: r.email,
      displayName: r.display_name,
      role: r.role,
      line: r.line || "",
      district: r.district || "",
      bricks: r.bricks || [],
      managerId: r.manager_id || "",
    });
    setBrickSearch("");
    setFormOpen(true);
  };

  const toggleBrick = (id: string) =>
    setForm((f) => ({ ...f, bricks: f.bricks.includes(id) ? f.bricks.filter((b) => b !== id) : [...f.bricks, id] }));

  const save = async () => {
    const needsBricks = roleNeedsBricks(form.role);
    if (!form.displayName.trim()) return toast.error("Name is required");
    if (!form.userId && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) return toast.error("Enter a valid email");
    if (roleHasManager(form.role) && !form.managerId) return toast.error("Choose the manager this person reports to.");
    if (needsBricks && form.bricks.length === 0) return toast.error("Select at least one brick for this role, otherwise the person will see no data.");

    setSaving(true);
    try {
      const common = {
        display_name: form.displayName.trim(),
        role: form.role,
        line: form.line.trim(),
        district: form.district.trim(),
        bricks: needsBricks ? form.bricks : [],
        manager_id: roleHasManager(form.role) ? form.managerId || null : null,
      };
      if (form.userId) {
        await callAdmin({ action: "update", user_id: form.userId, ...common });
        toast.success("User updated");
      } else {
        const res = await callAdmin({ action: "create", email: form.email.trim().toLowerCase(), ...common });
        toast.success("User created");
        if (res.temp_password) setSecret({ email: form.email.trim().toLowerCase(), password: res.temp_password });
      }
      setFormOpen(false);
      await load();
    } catch (err: any) {
      toast.error(err?.message || "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (r: StaffRow) => {
    try {
      await callAdmin({ action: "update", user_id: r.user_id, active: !r.active });
      toast.success(r.active ? "Access disabled" : "Access enabled");
      await load();
    } catch (err: any) {
      toast.error(err?.message || "Could not update");
    }
  };

  const resetPassword = async (r: StaffRow) => {
    try {
      const res = await callAdmin({ action: "reset_password", user_id: r.user_id });
      setSecret({ email: r.email, password: res.temp_password });
    } catch (err: any) {
      toast.error(err?.message || "Could not reset the password");
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard.writeText(text);
    toast.success("Copied");
  };

  const brickGroups = useMemo(() => {
    const q = brickSearch.trim().toLowerCase();
    const m = new Map<string, string[]>();
    for (const b of bricks) {
      if (q && !b.name.toLowerCase().includes(q)) continue;
      const region = b.region || "Other";
      m.set(region, [...(m.get(region) || []), b.name]);
    }
    return [...m.entries()].map(([region, list]) => ({ region, bricks: list }));
  }, [brickSearch, bricks]);
  const nameOf = (id: string | null) => rows.find((r) => r.user_id === id)?.display_name;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-black flex items-center gap-1.5">
            <ShieldCheck className="size-4 text-primary" /> Users & Roles
          </h2>
          <p className="text-[11px] text-muted-foreground">Create accounts, set each person's manager (the hierarchy) and the bricks reps work in.</p>
        </div>
        <div className="flex items-center gap-2">
          <Input placeholder="Search name, email, role…" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-8 text-xs w-56" />
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="h-8 gap-1.5 text-xs">
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
          <Button size="sm" onClick={openCreate} className="h-8 gap-1.5 text-xs font-bold">
            <UserPlus className="size-3.5" /> New User
          </Button>
        </div>
      </div>

      <div className="rounded-xl border overflow-x-auto bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-left">
              <th className="p-2.5 font-semibold">Name</th>
              <th className="p-2.5 font-semibold">Role</th>
              <th className="p-2.5 font-semibold">Reports to</th>
              <th className="p-2.5 font-semibold">Scope</th>
              <th className="p-2.5 font-semibold">Status</th>
              <th className="p-2.5 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-muted-foreground">
                  {loading ? "Loading…" : "No users"}
                </td>
              </tr>
            )}
            {visibleRows.map((r) => (
              <tr key={r.user_id} className="border-t">
                <td className="p-2.5">
                  <div className="font-bold">{r.display_name}</div>
                  <div className="font-mono text-[10px] text-muted-foreground">{r.email}</div>
                </td>
                <td className="p-2.5">
                  <Badge variant="outline" className="text-[10px]">{r.role}</Badge>
                </td>
                <td className="p-2.5 text-[11px]">{nameOf(r.manager_id) || (roleHasManager(r.role) ? "⚠ no manager" : "—")}</td>
                <td className="p-2.5 text-[11px]">
                  {roleNeedsBricks(r.role)
                    ? `${r.bricks?.length || 0} bricks${r.bricks?.length ? "" : " ⚠ none assigned"}`
                    : roleHasManager(r.role)
                      ? `Team of ${rows.filter((d) => d.manager_id === r.user_id).length}`
                      : "Whole company"}
                </td>
                <td className="p-2.5">
                  <Badge className={r.active ? "bg-emerald-600 text-white" : "bg-slate-400 text-white"}>{r.active ? "Active" : "Disabled"}</Badge>
                </td>
                <td className="p-2.5">
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="ghost" size="sm" className="h-7 px-2 gap-1" onClick={() => openEdit(r)} title="Edit role / scope">
                      <Pencil className="size-3.5" /> Edit
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 px-2 gap-1" onClick={() => void resetPassword(r)} title="Issue a new temporary password">
                      <KeyRound className="size-3.5" /> Reset
                    </Button>
                    {r.user_id !== currentUserId && (
                      <Button variant="ghost" size="sm" className="h-7 px-2 gap-1" onClick={() => void toggleActive(r)} title={r.active ? "Disable access" : "Enable access"}>
                        <Power className="size-3.5" /> {r.active ? "Disable" : "Enable"}
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Create / edit dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto" dir="ltr">
          <DialogHeader>
            <DialogTitle>{form.userId ? "Edit user" : "New user"}</DialogTitle>
            <DialogDescription>
              {form.userId ? form.email : "A temporary password is generated; the person must change it at first sign-in."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {!form.userId && (
              <div className="space-y-1">
                <Label className="text-xs">Email *</Label>
                <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" className="h-10 text-xs font-mono" />
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs">Full name *</Label>
              <Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} className="h-10 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Role *</Label>
              <select className={selectClass} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as StaffRole })}>
                {STAFF_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-muted-foreground">{ROLE_LABELS[form.role].description}</p>
            </div>

            {roleHasManager(form.role) && (
              <div className="space-y-1">
                <Label className="text-xs">Reports to *</Label>
                <select className={selectClass} value={form.managerId} onChange={(e) => setForm({ ...form, managerId: e.target.value })}>
                  <option value="">Choose manager…</option>
                  {rows
                    .filter((r) => r.active && r.user_id !== form.userId && managerRolesFor(form.role).includes(r.role))
                    .map((r) => (
                      <option key={r.user_id} value={r.user_id}>
                        {r.display_name} ({r.role})
                      </option>
                    ))}
                </select>
                <p className="text-[10px] text-muted-foreground">The manager approves this person's weekly plans and activities and sees their visits.</p>
              </div>
            )}

            <div className="space-y-1">
              <Label className="text-xs">Line (optional)</Label>
              {lines.length > 0 ? (
                <select value={form.line} onChange={(e) => setForm({ ...form, line: e.target.value })} className={selectClass}>
                  <option value="">No line (all products)</option>
                  {lines
                    .filter((l) => l.active || l.name === form.line)
                    .map((l) => (
                      <option key={l.id} value={l.name}>
                        {l.name}
                      </option>
                    ))}
                  {form.line && !lines.some((l) => l.name === form.line) && <option value={form.line}>{form.line} (not in Setup)</option>}
                </select>
              ) : (
                <Input value={form.line} onChange={(e) => setForm({ ...form, line: e.target.value })} placeholder="Add lines in Setup first, or type one" className="h-10 text-xs" />
              )}
              <p className="text-[10px] text-muted-foreground">A rep reports visits and gets sales targets for the products of their line.</p>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">District / team (optional)</Label>
              <Input value={form.district} onChange={(e) => setForm({ ...form, district: e.target.value })} className="h-10 text-xs" />
            </div>

            {roleNeedsBricks(form.role) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">Assigned bricks * ({form.bricks.length} selected)</Label>
                  {form.bricks.length > 0 && (
                    <button type="button" className="text-[10px] text-primary hover:underline" onClick={() => setForm({ ...form, bricks: [] })}>
                      Clear
                    </button>
                  )}
                </div>
                <Input placeholder="Search bricks…" value={brickSearch} onChange={(e) => setBrickSearch(e.target.value)} className="h-8 text-xs" />
                <div className="max-h-52 overflow-y-auto rounded-lg border p-2 space-y-2">
                  {bricks.length === 0 && <div className="text-[11px] text-muted-foreground">No bricks yet. Add them under Setup → Bricks.</div>}
                  {brickGroups.map((g) => (
                    <div key={g.region}>
                      <div className="text-[10px] font-black uppercase text-muted-foreground mb-1">{g.region}</div>
                      <div className="flex flex-wrap gap-1">
                        {g.bricks.map((b) => (
                          <button
                            key={b}
                            type="button"
                            onClick={() => toggleBrick(b)}
                            className={`text-[10px] px-1.5 py-0.5 rounded border cursor-pointer ${
                              form.bricks.includes(b) ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"
                            }`}
                          >
                            {b}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving} className="font-bold">
              {saving ? "Saving…" : form.userId ? "Save changes" : "Create user"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* One-time temporary password */}
      <Dialog open={!!secret} onOpenChange={(o) => !o && setSecret(null)}>
        <DialogContent className="max-w-md" dir="ltr">
          <DialogHeader>
            <DialogTitle>{secret?.password ? "Temporary password" : "Account ready"}</DialogTitle>
            <DialogDescription>{secret?.email}</DialogDescription>
          </DialogHeader>
          {secret?.password ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <code className="flex-1 rounded-lg bg-muted p-3 font-mono text-base tracking-wider text-center select-all">{secret.password}</code>
                <Button variant="outline" size="icon" onClick={() => copy(secret.password)} title="Copy">
                  <Copy className="size-4" />
                </Button>
              </div>
              <p className="text-[11px] text-amber-700">
                Shown once only — send it to the person privately. They will be asked to choose their own password at first sign-in.
              </p>
            </div>
          ) : (
            <p className="text-xs">{secret?.note}</p>
          )}
          <DialogFooter>
            <Button onClick={() => setSecret(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
