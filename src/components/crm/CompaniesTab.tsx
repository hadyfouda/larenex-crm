import React, { useCallback, useEffect, useState } from "react";
import { need } from "@/lib/supabase";
import { callAdmin } from "@/components/crm/AdminUsersTab";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";
import { Building2, Copy, ImagePlus, LifeBuoy, LogIn, Plus, Power, RefreshCw } from "lucide-react";
import { setupService } from "@/lib/crm.service";
import { LogoPicker } from "./LogoPicker";

interface CompanyRow {
  id: string;
  name: string;
  active: boolean;
  created_at: string;
  staff_count: number;
  admins: string[];
}

const EMPTY = { companyName: "", adminName: "", email: "" };

/** Platform admin only: every company using Larenex, and adding a new one with its first Admin. */
interface Props {
  /** the platform admin's own (demo) company */
  currentCompanyId: string;
  /** the company open as support right now, if any */
  supportCompanyId?: string;
  /** open a company: support mode for a client, the normal view for the own company */
  onOpen: (companyId: string) => Promise<void>;
}

export function CompaniesTab({ currentCompanyId, supportCompanyId, onOpen, onLogoChanged }: Props & { onLogoChanged?: () => void }) {
  const [logos, setLogos] = useState<Map<string, string>>(new Map());
  const [newLogo, setNewLogo] = useState<string | null>(null);
  const [logoFor, setLogoFor] = useState<CompanyRow | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const open = async (id: string) => {
    setOpening(id);
    try {
      await onOpen(id);
    } catch (e: any) {
      toast.error(e?.message || "Could not open the company");
    } finally {
      setOpening(null);
    }
  };
  const [rows, setRows] = useState<CompanyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [secret, setSecret] = useState<{ company: string; email: string; password: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await need().rpc("lx_company_list");
      if (error) throw new Error(error.message);
      setRows((data as CompanyRow[]) || []);
      setLogos(await setupService.logos().catch(() => new Map<string, string>()));
    } catch (e: any) {
      toast.error(e?.message || "Could not load companies");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setSaving(true);
    try {
      const email = form.email.trim().toLowerCase();
      const res = await callAdmin({
        action: "create_company",
        company_name: form.companyName.trim(),
        display_name: form.adminName.trim(),
        email,
      });
      if (newLogo && res.company_id) {
        try {
          await setupService.saveLogo(res.company_id, newLogo);
        } catch (e: any) {
          toast.error(`Company added, but the logo was not saved: ${e?.message || "error"}`);
        }
      }
      setFormOpen(false);
      setForm(EMPTY);
      setNewLogo(null);
      setSecret({ company: form.companyName.trim(), email, password: res.temp_password });
      toast.success("Company added");
      void load();
    } catch (e: any) {
      toast.error(e?.message || "Could not add the company");
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (r: CompanyRow) => {
    try {
      const { error } = await need().rpc("lx_company_set_active", { p_id: r.id, p_active: !r.active });
      if (error) throw new Error(error.message);
      toast.success(r.active ? `${r.name} disabled: its staff can no longer sign in` : `${r.name} enabled`);
      void load();
    } catch (e: any) {
      toast.error(e?.message || "Could not change the company");
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text);
    toast.success("Copied");
  };

  const valid = form.companyName.trim() && form.adminName.trim() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div>
          <p className="text-xs text-muted-foreground">
            Each company works in its own space: its staff, customers, plans and visits are never visible to another company. Use{" "}
            <b>Open as support</b> to fix something inside a company as its Admin; every entry is logged and its Admins can see it.
          </p>
        </div>
        <div className="ms-auto flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button size="sm" onClick={() => setFormOpen(true)}>
            <Plus className="size-4" /> Add company
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <div key={r.id} className={`rounded-xl border bg-card p-4 space-y-2 ${r.active ? "" : "opacity-60"}`}>
            <div className="flex items-start gap-2">
              {logos.get(r.id) ? (
                <img src={logos.get(r.id)} alt="" className="h-9 w-16 shrink-0 object-contain" />
              ) : (
                <Building2 className="size-5 text-primary mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-bold truncate">{r.name}</div>
                <div className="text-[11px] text-muted-foreground">
                  Since {new Date(r.created_at).toLocaleDateString()} · {r.staff_count} active staff
                </div>
              </div>
              {r.id === currentCompanyId && <Badge variant="secondary">Demo / yours</Badge>}
              {r.id === supportCompanyId && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Support open</Badge>}
              {!r.active && <Badge variant="destructive">Disabled</Badge>}
            </div>
            <div className="text-xs">
              <span className="text-muted-foreground">Admins: </span>
              {r.admins.length ? r.admins.join(", ") : "none"}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setLogoFor(r)}>
                <ImagePlus className="size-4" /> Logo
              </Button>
              {r.id === currentCompanyId ? (
                <Button variant="outline" size="sm" disabled={!!opening} onClick={() => void open(r.id)}>
                  <LogIn className="size-4" /> Open
                </Button>
              ) : (
                <>
                  <Button size="sm" disabled={!!opening} onClick={() => void open(r.id)}>
                    <LifeBuoy className="size-4" /> {opening === r.id ? "Opening…" : "Open as support"}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void toggle(r)}>
                    <Power className="size-4" /> {r.active ? "Disable" : "Enable"}
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
        {!loading && rows.length === 0 && <p className="text-sm text-muted-foreground">No companies yet.</p>}
      </div>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add company</DialogTitle>
            <DialogDescription>
              The company starts empty. Its Admin signs in with a temporary password, then adds the team, bricks, products and customers.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Company name</Label>
              <Input value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} placeholder="e.g. Nile Pharma" />
            </div>
            <div className="space-y-1">
              <Label>Admin's full name</Label>
              <Input value={form.adminName} onChange={(e) => setForm({ ...form, adminName: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>Admin's email</Label>
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              <p className="text-[11px] text-muted-foreground">Must be an email that has no account yet.</p>
            </div>
            <div className="space-y-1">
              <Label>Company logo (optional)</Label>
              <LogoPicker value={newLogo} onChange={setNewLogo} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!valid || saving} onClick={() => void create()}>
              {saving ? "Adding…" : "Add company"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!logoFor} onOpenChange={(o) => !o && setLogoFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{logoFor?.name} logo</DialogTitle>
            <DialogDescription>Shown next to the Larenex CRM logo in the top bar for everyone in this company.</DialogDescription>
          </DialogHeader>
          {logoFor && (
            <LogoPicker
              value={logos.get(logoFor.id) || null}
              onChange={async (l) => {
                try {
                  await setupService.saveLogo(logoFor.id, l);
                  setLogos((m) => {
                    const n = new Map(m);
                    if (l) n.set(logoFor.id, l);
                    else n.delete(logoFor.id);
                    return n;
                  });
                  toast.success(l ? "Logo saved" : "Logo removed");
                  if (logoFor.id === currentCompanyId) onLogoChanged?.();
                } catch (e: any) {
                  toast.error(e?.message || "Could not save the logo");
                }
              }}
            />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLogoFor(null)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!secret} onOpenChange={(o) => !o && setSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{secret?.company} is ready</DialogTitle>
            <DialogDescription>Temporary password for {secret?.email}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded-lg bg-muted p-3 font-mono text-base tracking-wider text-center select-all">{secret?.password}</code>
            <Button variant="outline" size="icon" onClick={() => secret && copy(secret.password)} title="Copy">
              <Copy className="size-4" />
            </Button>
          </div>
          <p className="text-[11px] text-amber-700">
            Shown once only. Send it to the company Admin privately; they choose their own password at first sign-in.
          </p>
          <DialogFooter>
            <Button onClick={() => setSecret(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
