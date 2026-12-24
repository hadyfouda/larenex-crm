import React, { useEffect, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import logo from "@/assets/larenex-logo-small.png";

export interface SidebarItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** number shown next to the label (e.g. records in the list) */
  count?: number;
  /** needs attention: a small pill ("3 new"); in the narrow rail it shrinks to a dot */
  alert?: string;
  /** sidebar section this screen belongs to (e.g. "Field work") */
  group?: string;
  /** one short line under the label: what the screen is for */
  hint?: string;
}

interface AppSidebarProps {
  items: SidebarItem[];
  activeId?: string;
  onSelect: (id: string) => void;
  /** phone: the drawer is open */
  mobileOpen: boolean;
  onMobileClose: () => void;
  /** tablet / laptop: the sidebar is hidden (the menu button in the header opens it again) */
  hidden?: boolean;
}

function NavButton({
  item,
  active,
  onClick,
  variant,
}: {
  item: SidebarItem;
  active: boolean;
  onClick: () => void;
  variant: "rail" | "drawer";
}) {
  const Icon = item.icon;
  const rail = variant === "rail";
  return (
    <button
      type="button"
      onClick={onClick}
      title={item.label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex w-full items-center gap-2.5 rounded-lg text-left text-[13px] font-semibold transition-colors cursor-pointer",
        rail ? "justify-center px-0 py-2.5 lg:justify-start lg:px-3 lg:py-2" : "px-3 py-3",
        active ? "bg-primary text-primary-foreground shadow-xs" : "text-foreground/80 hover:bg-muted hover:text-foreground"
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className={cn("min-w-0 flex-1", rail && "hidden lg:block")}>
        <span className="block truncate">{item.label}</span>
        {item.hint && (
          <span className={cn("block truncate text-[10px] font-medium", active ? "text-primary-foreground/75" : "text-muted-foreground")}>
            {item.hint}
          </span>
        )}
      </span>
      {item.count !== undefined && !item.alert && (
        <span
          className={cn(
            "font-mono text-[10px] tabular-nums",
            active ? "text-primary-foreground/80" : "text-muted-foreground",
            rail && "hidden lg:inline"
          )}
        >
          {item.count}
        </span>
      )}
      {item.alert && (
        <>
          <span
            className={cn(
              "shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 font-mono text-[9px] font-bold leading-none text-white",
              rail && "hidden lg:inline-block"
            )}
          >
            {item.alert}
          </span>
          {rail && <span className="absolute right-2 top-1.5 size-2 rounded-full bg-amber-500 lg:hidden" aria-hidden />}
        </>
      )}
    </button>
  );
}

const COLLAPSE_KEY = "larenex.sidebarCollapsedGroups";

function readCollapsed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Items under section titles; clicking a title folds / unfolds its screens (remembered on this device).
 * The section of the open screen always stays unfolded. In the icon-only rail (tablet) titles are hidden,
 * so every icon is shown with a thin divider between sections.
 */
function GroupedList({
  items,
  rail,
  activeId,
  render,
}: {
  items: SidebarItem[];
  rail: boolean;
  activeId?: string;
  render: (it: SidebarItem) => React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsed);
  const activeGroup = items.find((i) => i.id === activeId)?.group;

  const toggle = (g: string) =>
    setCollapsed((c) => {
      const next = c.includes(g) ? c.filter((x) => x !== g) : [...c, g];
      try {
        localStorage.setItem(COLLAPSE_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });

  return (
    <>
      {items.map((it, i) => {
        const g = it.group;
        const newGroup = g && g !== items[i - 1]?.group;
        const folded = !!g && collapsed.includes(g) && g !== activeGroup;
        return (
          <React.Fragment key={it.id}>
            {newGroup && (
              <div className={cn(i > 0 && "mt-2 border-t pt-2")}>
                <button
                  type="button"
                  onClick={() => toggle(g!)}
                  aria-expanded={!folded}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                    rail && "hidden lg:flex"
                  )}
                >
                  <span>{g}</span>
                  <ChevronDown className={cn("size-3.5 transition-transform", folded && "-rotate-90")} />
                </button>
              </div>
            )}
            {/* folded: hidden in the drawer and the wide sidebar; the icon-only rail keeps every icon */}
            <div className={cn(folded && (rail ? "lg:hidden" : "hidden"))}>{render(it)}</div>
          </React.Fragment>
        );
      })}
    </>
  );
}

/**
 * One navigation for every screen size: a fixed sidebar from tablet up (icons only on a tablet, labels on a laptop)
 * and the same list in a slide-in drawer on a phone. The list comes from the role-filtered tabs in App.tsx.
 */
export function AppSidebar({ items, activeId, onSelect, mobileOpen, onMobileClose, hidden = false }: AppSidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onMobileClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [mobileOpen, onMobileClose]);

  if (!items.length) return null;

  return (
    <>
      <aside className={cn("hidden w-16 lg:w-64 shrink-0 border-r bg-card/50", !hidden && "md:block")}>
        <nav aria-label="Main navigation" className="sticky top-24 flex max-h-[calc(100vh-6rem)] flex-col gap-1 overflow-y-auto p-2 lg:p-3">
          <GroupedList
            items={items}
            rail
            activeId={activeId}
            render={(it) => <NavButton item={it} active={it.id === activeId} variant="rail" onClick={() => onSelect(it.id)} />}
          />
        </nav>
      </aside>

      <div className={cn("fixed inset-0 z-50 md:hidden", !mobileOpen && "pointer-events-none")} aria-hidden={!mobileOpen}>
        <div
          onClick={onMobileClose}
          className={cn("absolute inset-0 bg-black/45 transition-opacity duration-200", mobileOpen ? "opacity-100" : "opacity-0")}
        />
        <nav
          aria-label="Main navigation"
          className={cn(
            "absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r bg-card shadow-xl transition-transform duration-200",
            mobileOpen ? "translate-x-0" : "-translate-x-full"
          )}
          style={{ paddingTop: "env(safe-area-inset-top, 0px)", paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          <div className="flex items-center justify-between border-b px-4 py-3">
            <img src={logo} alt="Larenex CRM by foudio" className="h-10 w-auto" />
            <button
              type="button"
              onClick={onMobileClose}
              className="flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted cursor-pointer"
              aria-label="Close menu"
              tabIndex={mobileOpen ? 0 : -1}
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
            <GroupedList
              items={items}
              rail={false}
              activeId={activeId}
              render={(it) => (
                <NavButton
                  item={it}
                  active={it.id === activeId}
                  variant="drawer"
                  onClick={() => {
                    onSelect(it.id);
                    onMobileClose();
                  }}
                />
              )}
            />
          </div>
        </nav>
      </div>
    </>
  );
}
