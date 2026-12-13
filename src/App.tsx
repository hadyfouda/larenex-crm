import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { Toaster, toast } from "sonner";
import {
  ArrowLeftRight,
  BarChart3,
  Briefcase,
  LifeBuoy,
  CalendarDays,
  ClipboardList,
  LogOut,
  MapPin,
  Building2,
  Megaphone,
  Menu,
  Package,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Stethoscope,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import logo from "@/assets/larenex-logo.png";
import { isSupabaseConfigured } from "@/lib/supabase";
import { staffAuthService, type StaffUser } from "@/lib/staff-auth.service";
import { can, type Capability } from "@/lib/permissions";
import { customerService, setupService } from "@/lib/crm.service";
import type { Brick, Customer, Line, Product, StaffLite } from "@/lib/crm.types";
import { CorporateLoginScreen, ForcePasswordChangeScreen } from "@/components/auth/CorporateLoginScreen";
import { AppSidebar, type SidebarItem } from "@/components/crm/AppSidebar";
import { VisitWidget } from "@/components/crm/VisitWidget";
import { Skeleton } from "@/components/ui/skeleton";

// Tabs load on first open, so the first paint only ships the shell and the active tab.
const OverviewTab = lazy(() => import("@/components/crm/OverviewTab").then((m) => ({ default: m.OverviewTab })));
const CustomersTab = lazy(() => import("@/components/crm/CustomersTab").then((m) => ({ default: m.CustomersTab })));
const WeeklyPlanTab = lazy(() => import("@/components/crm/WeeklyPlanTab").then((m) => ({ default: m.WeeklyPlanTab })));
const VisitsTab = lazy(() => import("@/components/crm/VisitsTab").then((m) => ({ default: m.VisitsTab })));
const AttendanceTab = lazy(() => import("@/components/crm/AttendanceTab").then((m) => ({ default: m.AttendanceTab })));
const SamplesTab = lazy(() => import("@/components/crm/SamplesTab").then((m) => ({ default: m.SamplesTab })));
const ActivitiesTab = lazy(() => import("@/components/crm/ActivitiesTab").then((m) => ({ default: m.ActivitiesTab })));
const AdminUsersTab = lazy(() => import("@/components/crm/AdminUsersTab").then((m) => ({ default: m.AdminUsersTab })));
const SetupTab = lazy(() => import("@/components/crm/SetupTab").then((m) => ({ default: m.SetupTab })));
const CompaniesTab = lazy(() => import("@/components/crm/CompaniesTab").then((m) => ({ default: m.CompaniesTab })));
const KpiTab = lazy(() => import("@/components/crm/KpiTab").then((m) => ({ default: m.KpiTab })));
const SalesTab = lazy(() => import("@/components/crm/SalesTab").then((m) => ({ default: m.SalesTab })));
const DailyReportTab = lazy(() => import("@/components/crm/DailyReportTab").then((m) => ({ default: m.DailyReportTab })));

type TabId = "overview" | "customers" | "plan" | "daily" | "visits" | "attendance" | "activities" | "samples" | "kpis" | "sales" | "users" | "setup" | "companies";

interface TabDef {
  id: TabId;
  cap: Capability;
  group: string;
  icon: SidebarItem["icon"];
  label: (u: StaffUser) => string;
  hint: (u: StaffUser) => string;
  /** only for the platform admin (the Larenex owner) */
  platform?: true;
}

const TABS: TabDef[] = [
  { id: "overview", cap: "view_overview", group: "Dashboard", icon: BarChart3, label: () => "Overview", hint: () => "Visits, coverage, plan done" },
  { id: "customers", cap: "view_customers", group: "Field work", icon: Users, label: () => "Customers", hint: () => "Doctors, pharmacies, hospitals" },
  {
    id: "plan",
    cap: "view_weekly_plans",
    group: "Field work",
    icon: CalendarDays,
    label: (u) => (u.role === "Medical Rep" ? "My Weekly Plan" : "Weekly Plans"),
    hint: (u) => (u.role === "Medical Rep" ? "Who you will visit this week" : "Approve and follow reps' plans"),
  },
  {
    id: "daily",
    cap: "view_weekly_plans",
    group: "Field work",
    icon: ClipboardList,
    label: (u) => (u.role === "Medical Rep" ? "My Daily Report" : "MR Daily Report"),
    hint: () => "Planned, done and remaining today",
  },
  { id: "visits", cap: "view_visits", group: "Field work", icon: Stethoscope, label: () => "Visits", hint: () => "Call reports with GPS" },
  { id: "activities", cap: "view_activities", group: "Field work", icon: Megaphone, label: () => "Activities", hint: () => "Round tables, medical days…" },
  { id: "samples", cap: "view_samples", group: "Field work", icon: Package, label: (u) => (u.role === "Medical Rep" ? "My Samples" : "Samples"), hint: () => "Samples in hand" },
  {
    id: "kpis",
    cap: "view_kpis",
    group: "Performance",
    icon: Target,
    label: (u) => (u.role === "Medical Rep" ? "My KPIs" : "KPIs & Targets"),
    hint: (u) => (u.role === "Medical Rep" ? "Your month vs. targets" : "Rep targets and monthly review"),
  },
  {
    id: "sales",
    cap: "view_sales",
    group: "Performance",
    icon: TrendingUp,
    label: (u) => (u.role === "Medical Rep" ? "My Sales" : "Sales"),
    hint: () => "Sales vs. target, quarter and YTD",
  },
  { id: "attendance", cap: "view_attendance", group: "Team", icon: MapPin, label: () => "Field Days", hint: () => "First in, last out, GPS flags" },
  { id: "users", cap: "manage_staff", group: "Administration", icon: ShieldCheck, label: () => "Users & Hierarchy", hint: () => "Accounts, managers, bricks" },
  { id: "setup", cap: "manage_setup", group: "Administration", icon: Settings2, label: () => "Setup", hint: () => "Company, products, bricks" },
  { id: "companies", cap: "manage_staff", platform: true, group: "Larenex", icon: Building2, label: () => "Companies", hint: () => "Companies using Larenex" },
];

/** Capabilities an Admin has only when the company turns on "Admin does field work". */
const FIELD_CAPS: Capability[] = ["make_visits", "write_weekly_plan", "hold_samples"];

const SIDEBAR_KEY = "larenex.sidebarHidden";
const SPACE_KEY = "larenex.space";
const TAB_KEY = "larenex.activeTab";

export function App() {
  const [user, setUser] = useState<StaffUser | null>(staffAuthService.getCurrentUser());
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void staffAuthService.whenReady().then(() => {
      if (!alive) return;
      setUser(staffAuthService.getCurrentUser());
      setAuthReady(true);
    });
    const off = staffAuthService.subscribe(setUser);
    return () => {
      alive = false;
      off();
    };
  }, []);

  if (!isSupabaseConfigured) return <NotConfigured />;
  if (!authReady) return <div className="min-h-screen flex items-center justify-center text-xs text-muted-foreground">Loading…</div>;

  if (!user) {
    return (
      <>
        <CorporateLoginScreen onSuccess={setUser} />
        <Toaster position="bottom-right" richColors />
      </>
    );
  }
  if (user.mustChangePassword) {
    return (
      <>
        <ForcePasswordChangeScreen user={user} onDone={() => setUser(staffAuthService.getCurrentUser())} onSignOut={() => void staffAuthService.signOut()} />
        <Toaster position="bottom-right" richColors />
      </>
    );
  }
  // remount on company change (support mode) so every screen reloads that company's data
  return <Workspace key={user.companyId} user={user} />;
}

function Workspace({ user }: { user: StaffUser }) {
  const role = user.role;
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [bricks, setBricks] = useState<Brick[]>([]);
  const [staff, setStaff] = useState<StaffLite[]>([]);
  const [companyName, setCompanyName] = useState("Larenex CRM");
  const [companyLogo, setCompanyLogo] = useState<string | null>(null);
  const [adminFieldWork, setAdminFieldWork] = useState(false);
  const [minVisitProducts, setMinVisitProducts] = useState(1);
  // the platform admin (Larenex owner) switches between the platform (Companies) and their own company
  // chosen once per sign-in (sessionStorage); null = show the chooser
  const [space, setSpaceState] = useState<"platform" | "company" | null>(() => {
    if (user.support) return "company";
    try {
      const v = sessionStorage.getItem(SPACE_KEY);
      return v === "platform" || v === "company" ? v : null;
    } catch {
      return null;
    }
  });
  const inPlatform = user.isPlatformAdmin && space === "platform";
  const setSpace = (s: "platform" | "company" | null) => {
    setSpaceState(s);
    try {
      if (s) sessionStorage.setItem(SPACE_KEY, s);
      else sessionStorage.removeItem(SPACE_KEY);
    } catch {
      /* ignore */
    }
  };
  const signOut = () => {
    try {
      sessionStorage.removeItem(SPACE_KEY);
    } catch {
      /* ignore */
    }
    void staffAuthService.signOut();
  };
  const canDo = useCallback(
    (cap: Capability) =>
      can(role, cap) && !(user.support && FIELD_CAPS.includes(cap)) && (role !== "Admin" || adminFieldWork || !FIELD_CAPS.includes(cap)),
    [role, adminFieldWork, user.support],
  );
  const [loading, setLoading] = useState(true);
  const [visitTick, setVisitTick] = useState(0);
  const [navOpen, setNavOpen] = useState(false);
  const [sideHidden, setSideHidden] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });

  const tabs = useMemo(() => TABS.filter((t) => (inPlatform ? !!t.platform : !t.platform && canDo(t.cap))), [inPlatform, canDo]);
  const [tab, setTab] = useState<TabId>(() => {
    try {
      // deep link: ?tab=visits
      return ((new URLSearchParams(window.location.search).get("tab") || localStorage.getItem(TAB_KEY)) as TabId) || "overview";
    } catch {
      return "overview";
    }
  });
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [c, p, b, s, co, ln] = await Promise.all([
        customerService.list(),
        setupService.products(),
        setupService.bricks(),
        setupService.staff(),
        setupService.company(user.companyId),
        setupService.lines().catch(() => [] as Line[]),
      ]);
      setLines(ln);
      setCustomers(c);
      setProducts(p);
      setBricks(b);
      setStaff(s);
      if (co) {
        setCompanyName(co.name);
        setCompanyLogo(co.logo);
        setAdminFieldWork(co.admin_field_work);
        setMinVisitProducts(co.min_visit_products ?? 1);
      }
    } catch (e: any) {
      toast.error(e?.message || "Could not load data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // platform admin: open a company (support mode for a client company, plain view for their own)
  const openCompany = async (companyId: string) => {
    if (companyId === user.homeCompanyId) {
      if (user.support) await setupService.supportExit();
    } else {
      await setupService.supportEnter(companyId);
    }
    try {
      sessionStorage.setItem(SPACE_KEY, "company");
      localStorage.setItem(TAB_KEY, "overview");
    } catch {
      /* ignore */
    }
    if (companyId === user.homeCompanyId && !user.support) setSpace("company");
    else await staffAuthService.refresh();
  };
  const exitSupport = async () => {
    try {
      await setupService.supportExit();
      try {
        sessionStorage.setItem(SPACE_KEY, "platform");
      } catch {
        /* ignore */
      }
      await staffAuthService.refresh();
    } catch (e: any) {
      toast.error(e?.message || "Could not leave support mode");
    }
  };

  const selectTab = (id: string) => {
    setTab(id as TabId);
    try {
      localStorage.setItem(TAB_KEY, id);
    } catch {
      /* ignore */
    }
  };

  const toggleNav = () => {
    if (window.matchMedia("(min-width: 768px)").matches) {
      setSideHidden((v) => {
        try {
          localStorage.setItem(SIDEBAR_KEY, v ? "0" : "1");
        } catch {
          /* ignore */
        }
        return !v;
      });
    } else setNavOpen(true);
  };

  // bricks the person may add customers / plan in: a rep's own; a manager's team; Admin: all
  const workBricks = role === "Admin" ? bricks.map((b) => b.name) : user.assignedBricks;
  const navItems: SidebarItem[] = tabs.map((t) => ({
    id: t.id,
    label: t.label(user),
    hint: t.hint(user),
    icon: t.icon,
    group: t.group,
    count: t.id === "customers" ? customers.filter((c) => c.active).length : undefined,
  }));
  const active = navItems.find((i) => i.id === activeTab);
  const initials = user.displayName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  if (user.isPlatformAdmin && !space) {
    return (
      <SpaceChooser
        name={user.displayName}
        companyName={companyName !== "Larenex CRM" ? companyName : "My company"}
        companyLogo={companyLogo}
        onPick={(s) => {
          if (s === "company") selectTab("overview");
          setSpace(s);
        }}
        onSignOut={signOut}
      />
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans" dir="ltr">
      <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur-md px-3 sm:px-6 py-2" style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={toggleNav}
              className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-card hover:bg-muted cursor-pointer"
              aria-label="Open or close the menu"
            >
              <Menu className="size-5" />
            </button>
            <img src={logo} alt="Larenex CRM" className="h-8 sm:h-10 w-auto shrink-0 object-contain" />
            {!inPlatform && companyLogo ? (
              <div className="flex min-w-0 shrink items-center gap-2 overflow-hidden border-l pl-2 sm:pl-3">
                <img src={companyLogo} alt={companyName} title={companyName} className="h-8 sm:h-9 min-w-0 max-w-full sm:max-w-[160px] w-auto object-contain object-left" />
                <span className="hidden lg:block text-xs font-bold text-muted-foreground truncate">{companyName}</span>
              </div>
            ) : (
              <div className="hidden sm:block border-l pl-3 text-xs font-bold text-muted-foreground truncate">
                {inPlatform ? "Larenex platform" : companyName !== "Larenex CRM" ? companyName : ""}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {!inPlatform && canDo("make_visits") && (
              <VisitWidget
                userId={user.id}
                isRep={canDo("write_weekly_plan")}
                customers={customers}
                products={products}
                staff={staff}
                managerId={user.managerId}
                minProducts={minVisitProducts}
                lines={lines}
                onChanged={() => setVisitTick((t) => t + 1)}
              />
            )}
            {user.isPlatformAdmin && !user.support && (
              <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs font-semibold" onClick={() => setSpace(null)} title="Choose Platform or Larenex Demo">
                <ArrowLeftRight className="size-3.5" />
                <span className="hidden sm:inline">Switch</span>
              </Button>
            )}
            <div className="flex items-center gap-1.5 bg-muted/40 pl-2 pr-1 py-0.5 rounded-full border">
              <div className="size-6 rounded-full bg-primary text-primary-foreground font-black text-[10px] flex items-center justify-center">{initials}</div>
              <div className="hidden lg:block text-left">
                <span className="font-bold block text-[11px] leading-tight">{user.displayName}</span>
                <span className="text-[9px] text-muted-foreground block">{role}</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={signOut}
                className="size-7 p-0 rounded-full text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                title="Sign out"
              >
                <LogOut className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </header>

      {user.support && (
        <div className="sticky z-20 flex flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:px-6" style={{ top: 57 }}>
          <LifeBuoy className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <b>Support mode: {user.support.companyName}.</b> You are acting as this company&apos;s Admin. This entry is logged and its Admins can see it. Field work is off.
          </span>
          <Button size="sm" variant="outline" className="h-7 border-amber-400 bg-white text-xs font-bold" onClick={() => void exitSupport()}>
            Exit support
          </Button>
        </div>
      )}
      <div className="flex flex-1 w-full min-w-0">
        <AppSidebar items={navItems} activeId={activeTab} onSelect={selectTab} mobileOpen={navOpen} onMobileClose={() => setNavOpen(false)} hidden={sideHidden} />
        <main className="flex-1 min-w-0 max-w-7xl w-full mx-auto p-3.5 sm:p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2 border-b pb-2">
            <div className="min-w-0">
              {active?.group && <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{active.group}</div>}
              <h2 className="text-base sm:text-lg font-black tracking-tight leading-tight">{active?.label ?? ""}</h2>
            </div>
            <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading} className="text-xs font-semibold gap-1.5 h-8">
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          </div>

          {!activeTab && <div className="py-16 text-center text-sm text-muted-foreground">Your role has no screens yet. Contact your Admin.</div>}
          <Suspense fallback={<TabFallback />}>
          {activeTab === "overview" && <OverviewTab key={visitTick} customers={customers} products={products} staff={staff} showSales={canDo("view_sales")} salesScope={role === "Medical Rep" ? "All your lines" : "Your team"} />}
          {activeTab === "customers" && (
            <CustomersTab customers={customers} products={products} bricks={workBricks} canEdit={can(role, "edit_customers")} canResetLocation={role === "Admin"} onGoSetup={() => selectTab("setup")} onChanged={() => void load()} />
          )}
          {activeTab === "plan" && <WeeklyPlanTab key={`${visitTick}-${adminFieldWork}`} role={role} userId={user.id} customers={customers} bricks={workBricks} canWrite={canDo("write_weekly_plan")} />}
          {activeTab === "daily" && (
            <DailyReportTab
              key={`${visitTick}-${adminFieldWork}`}
              userId={user.id}
              role={role}
              customers={customers}
              products={products}
              staff={staff}
              canTransfer={canDo("write_weekly_plan")}
              canVisit={!inPlatform && canDo("make_visits")}
              refreshKey={visitTick}
            />
          )}
          {activeTab === "visits" && <VisitsTab customers={customers} products={products} staff={staff} refreshKey={visitTick} />}
          {activeTab === "attendance" && <AttendanceTab customers={customers} staff={staff} />}
          {activeTab === "activities" && (
            <ActivitiesTab
              userId={user.id}
              userName={user.displayName}
              canRequest={canDo("request_activities") && !user.support}
              canApprove={can(role, "approve_activities")}
              bricks={workBricks}
              customers={customers}
              products={products}
              isAdmin={role === "Admin"}
              onGoSetup={() => selectTab("setup")}
            />
          )}
          {activeTab === "samples" && <SamplesTab userId={user.id} canManage={can(role, "manage_samples")} products={products} staff={staff} customers={customers} adminFieldWork={adminFieldWork} />}
          {activeTab === "kpis" && <KpiTab userId={user.id} role={role} customers={customers} staff={staff} />}
          {activeTab === "sales" && <SalesTab userId={user.id} role={role} staff={staff} products={products} lines={lines} canImport={can(role, "import_sales")} />}
          {activeTab === "users" && <AdminUsersTab currentUserId={user.id} bricks={bricks} lines={lines} />}
          {activeTab === "companies" && <CompaniesTab currentCompanyId={user.homeCompanyId} supportCompanyId={user.support?.companyId} onOpen={openCompany} onLogoChanged={() => void load()} />}
          {activeTab === "setup" && <SetupTab companyId={user.companyId} bricks={bricks} products={products} lines={lines} companyName={companyName} companyLogo={companyLogo} adminFieldWork={adminFieldWork} minVisitProducts={minVisitProducts} onChanged={() => void load()} />}
          </Suspense>
        </main>
      </div>
      <Toaster position="bottom-right" richColors />
    </div>
  );
}

/** After sign-in the platform admin picks where to work: the Larenex platform or their own demo company. */
function SpaceChooser({ name, companyName, companyLogo, onPick, onSignOut }: { name: string; companyName: string; companyLogo?: string | null; onPick: (s: "platform" | "company") => void; onSignOut: () => void }) {
  const card = "group flex flex-col items-start gap-3 rounded-2xl border bg-card p-6 text-left shadow-sm transition hover:border-primary hover:shadow-md cursor-pointer";
  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6" dir="ltr">
      <div className="w-full max-w-2xl space-y-6">
        <div className="text-center space-y-2">
          <img src={logo} alt="Larenex CRM" className="mx-auto h-16 w-auto" />
          <h1 className="text-xl font-black tracking-tight">Welcome, {name.split(" ")[0]}</h1>
          <p className="text-sm text-muted-foreground">Where do you want to work?</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <button type="button" className={card} onClick={() => onPick("platform")}>
            <span className="flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 className="size-6" /></span>
            <span className="text-lg font-black">Larenex Platform</span>
            <span className="text-xs text-muted-foreground">Client companies: add, disable, and open a company as support.</span>
          </button>
          <button type="button" className={card} onClick={() => onPick("company")}>
            {companyLogo ? (
              <img src={companyLogo} alt="" className="h-12 max-w-[180px] w-auto object-contain" />
            ) : (
              <span className="flex size-12 items-center justify-center rounded-xl bg-brand/10 text-brand"><Briefcase className="size-6" /></span>
            )}
            <span className="text-lg font-black">{companyName}</span>
            <span className="text-xs text-muted-foreground">Your demo company: try every screen and show Larenex to clients.</span>
          </button>
        </div>
        <div className="text-center">
          <button type="button" onClick={onSignOut} className="text-xs font-semibold text-muted-foreground hover:text-destructive cursor-pointer">Sign out</button>
        </div>
      </div>
      <Toaster position="bottom-right" richColors />
    </div>
  );
}

/** Shown while a tab's code loads: a few placeholder cards in the app's card style. */
function TabFallback() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="Loading">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
      </div>
      <Skeleton className="h-56 rounded-xl" />
    </div>
  );
}

function NotConfigured() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md space-y-4 rounded-2xl border bg-card p-6 text-center shadow-sm">
        <img src={logo} alt="Larenex CRM" className="mx-auto h-20 w-auto" />
        <h1 className="text-lg font-black">Connect Larenex to its database</h1>
        <p className="text-xs text-muted-foreground">
          Create a Supabase project, run the migration in <code>supabase/migrations</code>, then copy <code>.env.example</code> to <code>.env.local</code> and set{" "}
          <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>. See README.md.
        </p>
      </div>
    </div>
  );
}
