import React, { useCallback, useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Customer, CustomerType } from "@/lib/crm.types";
import { CUSTOMER_TYPE_LABEL } from "@/lib/crm.types";
import { PLAN_PURPOSES, addDays, hhmm, todayCairo, type PlanEntry } from "@/lib/weekly-plan.service";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckCircle2, MapPin, Plus, Search, Trash2, X } from "lucide-react";

/** A plan entry while it is being edited (or shown). `key` is stable inside the editor. */
export interface CalEntry extends PlanEntry {
  key: string;
  other?: boolean;
}

// ---------------------------------------------------------------- colours and time slots

type Kind = "doctor" | "pharmacy" | "hospital" | "other";
const kindOf = (t?: CustomerType | null): Kind =>
  t === "doctor" ? "doctor" : t === "pharmacy" || t === "distributor" ? "pharmacy" : t === "hospital" || t === "clinic" || t === "medical_center" ? "hospital" : "other";

/** Same colour language everywhere: doctors red-orange, pharmacies blue, hospitals / clinics amber. */
export const KIND_STYLE: Record<Kind, { chip: string; dot: string; label: string }> = {
  doctor: { chip: "bg-[#f4511e] text-white", dot: "bg-[#f4511e]", label: "Doctors" },
  pharmacy: { chip: "bg-[#1e88e5] text-white", dot: "bg-[#1e88e5]", label: "Pharmacies" },
  hospital: { chip: "bg-[#fb9c2c] text-white", dot: "bg-[#fb9c2c]", label: "Hospitals & clinics" },
  other: { chip: "bg-slate-500 text-white", dot: "bg-slate-500", label: "Other" },
};

const CLASS_BADGE: Record<string, string> = {
  A: "bg-yellow-300 text-yellow-950",
  B: "bg-white/85 text-slate-800",
  C: "bg-white/60 text-slate-700",
};

const FIRST_HOUR = 8;
const LAST_HOUR = 20; // slots end at 20:00
const SLOTS: string[] = [];
for (let h = FIRST_HOUR; h < LAST_HOUR; h++) for (const m of ["00", "30"]) SLOTS.push(`${String(h).padStart(2, "0")}:${m}`);

const plus30 = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  const total = Math.min(h * 60 + m + 30, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
};
const slotOf = (t: string | null): string | null => {
  if (!t) return null;
  const [h, m] = t.slice(0, 5).split(":").map(Number);
  if (h < FIRST_HOUR) return SLOTS[0];
  if (h >= LAST_HOUR) return SLOTS[SLOTS.length - 1];
  return `${String(h).padStart(2, "0")}:${m < 30 ? "00" : "30"}`;
};
const hourLabel = (slot: string) => {
  const h = Number(slot.slice(0, 2));
  return `${h % 12 || 12}${h < 12 ? "am" : "pm"}`;
};
const dayHead = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return {
    wd: d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" }),
    dm: d.toLocaleDateString("en-GB", { day: "numeric", month: "numeric", timeZone: "UTC" }),
  };
};

// ---------------------------------------------------------------- customers panel (drag or tap to place)

const TABS: { id: "all" | Kind; label: string }[] = [
  { id: "all", label: "All" },
  { id: "doctor", label: "Doctors" },
  { id: "pharmacy", label: "Pharmacies" },
  { id: "hospital", label: "Hospitals" },
];

const initials = (name: string) =>
  name
    .replace(/^(dr\.?|د\.?)\s*/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

/** Per-customer values the panel needs, worked out once per customer list (not on every keystroke or drag). */
interface PanelItem {
  c: Customer;
  kind: Kind;
  initials: string;
  /** lower-case "name specialty brick" for the search box */
  hay: string;
}

const PanelRow = React.memo(function PanelRow({
  item,
  planned,
  isSelected,
  onToggle,
}: {
  item: PanelItem;
  planned: number;
  isSelected: boolean;
  onToggle: (id: string) => void;
}) {
  const { c, kind } = item;
  return (
    <button
      type="button"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", `new:${c.id}`);
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => onToggle(c.id)}
      className={`flex w-full items-center gap-2.5 rounded-lg border p-2 text-left cursor-grab active:cursor-grabbing ${isSelected ? "border-primary bg-primary/5 ring-2 ring-primary/30" : "hover:bg-muted/60"}`}
    >
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-full text-[11px] font-black text-white ${KIND_STYLE[kind].dot}`}>
        {item.initials}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-bold">{c.name}</span>
        <span className="block truncate text-[11px] text-muted-foreground">
          {c.specialty || CUSTOMER_TYPE_LABEL[c.customer_type]} · {c.brick}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="rounded border border-amber-300 bg-amber-50 px-1.5 text-[10px] font-black text-amber-800">{c.class}</span>
        <span className={`text-[10px] font-semibold ${planned ? "text-emerald-700" : "text-muted-foreground"}`}>
          {planned} wk · {c.monthly_target}/mo
        </span>
      </span>
    </button>
  );
});

const CustomerPanel = React.memo(function CustomerPanel({
  customers,
  plannedCount,
  selected,
  onSelect,
}: {
  customers: Customer[];
  plannedCount: Map<string, number>;
  selected: string | null;
  /** a state setter: called with an updater so its identity can stay stable */
  onSelect: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const [tab, setTab] = useState<"all" | Kind>("all");
  const [q, setQ] = useState("");
  // typing stays responsive; the list catches up in a background render
  const deferredQ = useDeferredValue(q);
  // active customers, sorted once (class, then name); filtering keeps this order
  const items = useMemo<PanelItem[]>(
    () =>
      customers
        .filter((c) => c.active)
        .sort((a, b) => a.class.localeCompare(b.class) || a.name.localeCompare(b.name))
        .map((c) => ({
          c,
          kind: kindOf(c.customer_type),
          initials: initials(c.name) || "?",
          hay: `${c.name} ${c.specialty} ${c.brick}`.toLowerCase(),
        })),
    [customers]
  );
  const list = useMemo(() => {
    const needle = deferredQ.trim().toLowerCase();
    return items.filter((it) => (tab === "all" || it.kind === tab) && (!needle || it.hay.includes(needle)));
  }, [items, tab, deferredQ]);
  const toggle = useCallback((id: string) => onSelect((cur) => (cur === id ? null : id)), [onSelect]);

  return (
    <div className="flex min-h-0 flex-col rounded-xl border bg-card">
      <div className="border-b p-3">
        <div className="mb-2 flex flex-wrap gap-1 text-xs font-bold">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 rounded-md px-2 py-1.5 cursor-pointer ${tab === t.id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search customers"
            className="h-9 w-full rounded-md border bg-background pl-8 pr-2 text-sm outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>
        <p className="mt-2 text-[10px] text-muted-foreground">Drag a customer into the calendar, or tap it and then tap a time.</p>
      </div>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2" style={{ maxHeight: 620 }}>
        <button
          type="button"
          draggable
          onDragStart={(e) => e.dataTransfer.setData("text/plain", "new:__other")}
          onClick={() => toggle("__other")}
          className={`flex w-full items-center gap-2 rounded-lg border border-dashed p-2 text-left text-xs font-bold cursor-pointer ${selected === "__other" ? "border-primary bg-primary/5" : "hover:bg-muted"}`}
        >
          <Plus className="size-4" /> Other place (event, office…)
        </button>
        {list.map((it) => (
          <PanelRow key={it.c.id} item={it} planned={plannedCount.get(it.c.id) || 0} isSelected={selected === it.c.id} onToggle={toggle} />
        ))}
        {list.length === 0 && <div className="p-4 text-center text-xs text-muted-foreground">No customers here.</div>}
      </div>
    </div>
  );
});

// ---------------------------------------------------------------- entry dialog (purpose, time, note)

function EntryDialog({
  entry,
  bricks,
  days,
  onSave,
  onRemove,
  onClose,
}: {
  entry: CalEntry;
  bricks: string[];
  days: string[];
  onSave: (p: Partial<CalEntry>) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [d, setD] = useState<CalEntry>(entry);
  const field = "h-9 w-full rounded-md border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-primary/30";
  const bad = (d.other && (!d.place_name.trim() || !d.brick)) || (d.time_from && d.time_to && d.time_to <= d.time_from);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{d.other ? "Other place" : d.place_name}</DialogTitle>
          <DialogDescription>{d.other ? "A place that is not a customer, like an event or the office." : d.brick}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2 text-xs">
          {d.other && (
            <>
              <label className="col-span-2 space-y-1">
                <span className="font-semibold">Place name</span>
                <input className={field} maxLength={120} value={d.place_name} onChange={(e) => setD({ ...d, place_name: e.target.value })} autoFocus />
              </label>
              <label className="col-span-2 space-y-1">
                <span className="font-semibold">Brick</span>
                <select className={field} value={d.brick} onChange={(e) => setD({ ...d, brick: e.target.value })}>
                  <option value="" disabled>
                    Choose…
                  </option>
                  {bricks.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="col-span-2 space-y-1">
            <span className="font-semibold">Day</span>
            <select className={field} value={d.day} onChange={(e) => setD({ ...d, day: e.target.value })}>
              {days.map((x) => (
                <option key={x} value={x}>
                  {new Date(`${x}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "2-digit", month: "short", timeZone: "UTC" })}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold">From</span>
            <input type="time" className={field} value={hhmm(d.time_from)} onChange={(e) => setD({ ...d, time_from: e.target.value || null })} />
          </label>
          <label className="space-y-1">
            <span className="font-semibold">To</span>
            <input type="time" className={field} value={hhmm(d.time_to)} onChange={(e) => setD({ ...d, time_to: e.target.value || null })} />
          </label>
          <label className="col-span-2 space-y-1">
            <span className="font-semibold">Purpose</span>
            <select className={field} value={d.purpose || ""} onChange={(e) => setD({ ...d, purpose: e.target.value })}>
              {PLAN_PURPOSES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="col-span-2 space-y-1">
            <span className="font-semibold">Note</span>
            <input className={field} maxLength={300} value={d.note || ""} onChange={(e) => setD({ ...d, note: e.target.value || null })} placeholder="Optional" />
          </label>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button variant="ghost" className="gap-1.5 text-rose-600" onClick={onRemove}>
            <Trash2 className="size-4" /> Remove
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!!bad} onClick={() => onSave(d)}>
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- calendar cells and chips

/** One placed visit. Declared at module level and memoized so it is not remounted (which would cancel a drag). */
const Chip = React.memo(function Chip({
  e,
  customer,
  done,
  editable,
  onEdit,
  onRemove,
}: {
  e: CalEntry;
  customer: Customer | undefined;
  done: boolean;
  editable: boolean;
  onEdit: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  const c = customer;
  const kind = e.customer_id ? kindOf(c?.customer_type) : "other";
  return (
    <div
      draggable={editable}
      onDragStart={(ev) => {
        ev.stopPropagation();
        ev.dataTransfer.setData("text/plain", `move:${e.key}`);
        ev.dataTransfer.effectAllowed = "move";
      }}
      onClick={(ev) => {
        ev.stopPropagation();
        if (editable) onEdit(e.key);
      }}
      title={`${e.place_name || "Other place"}${e.purpose ? ` · ${e.purpose}` : ""}${e.time_from ? ` · ${hhmm(e.time_from)}${e.time_to ? `–${hhmm(e.time_to)}` : ""}` : ""}${done ? " · Visited" : ""}`}
      className={`group flex h-[26px] items-center gap-1 rounded px-1.5 text-[11.5px] font-semibold leading-none shadow-sm ${KIND_STYLE[kind].chip} ${editable ? "cursor-pointer" : ""} ${done ? "ring-2 ring-emerald-400" : ""}`}
    >
      {done && <CheckCircle2 className="size-3 shrink-0" />}
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {e.place_name || "Other place"}
      </span>
      {c && <span className={`shrink-0 rounded px-1 py-0.5 text-[9px] font-black ${CLASS_BADGE[c.class] || CLASS_BADGE.B}`}>{c.class}</span>}
      {editable && (
        <button
          type="button"
          aria-label="Remove"
          className="hidden shrink-0 rounded hover:bg-black/20 group-hover:block"
          onClick={(ev) => {
            ev.stopPropagation();
            onRemove(e.key);
          }}
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
});

const NO_ENTRIES: CalEntry[] = [];

interface CellProps {
  day: string;
  /** null = the "Any time" row */
  slot: string | null;
  list: CalEntry[];
  isToday: boolean;
  /** a drag is over this cell */
  isOver: boolean;
  editable: boolean;
  /** a customer is picked in the panel (tap a time to place it) */
  picking: boolean;
  custById: Map<string, Customer>;
  visited: Set<string>;
  onDragOverCell: (k: string | null) => void;
  onDropCell: (what: string, day: string, slot: string | null) => void;
  onCellClick: (day: string, slot: string | null) => void;
  onEdit: (key: string) => void;
  onRemove: (key: string) => void;
}

/** Entries of a cell are rebuilt as new arrays whenever any entry changes; same items = same cell. */
const sameCell = (a: CellProps, b: CellProps) => {
  for (const k of Object.keys(a) as (keyof CellProps)[]) {
    if (k === "list") continue;
    if (!Object.is(a[k], b[k])) return false;
  }
  return a.list.length === b.list.length && a.list.every((e, i) => e === b.list[i]);
};

/** One day × time cell. Memoized so a drag moving between cells only re-renders the two cells it touches. */
const Cell = React.memo(function Cell({
  day,
  slot,
  list,
  isToday,
  isOver,
  editable,
  picking,
  custById,
  visited,
  onDragOverCell,
  onDropCell,
  onCellClick,
  onEdit,
  onRemove,
}: CellProps) {
  const k = `${day}|${slot ?? ""}`;
  const handlers = editable
    ? {
        onDragOver: (e: React.DragEvent) => {
          e.preventDefault();
          onDragOverCell(k);
        },
        onDragLeave: () => onDragOverCell(null),
        onDrop: (e: React.DragEvent) => {
          e.preventDefault();
          onDragOverCell(null);
          const what = e.dataTransfer.getData("text/plain");
          if (what) onDropCell(what, day, slot);
        },
        onClick: () => onCellClick(day, slot),
      }
    : {};
  const className =
    slot === null
      ? `min-h-[34px] space-y-0.5 border-b border-l bg-muted/30 p-0.5 ${isOver ? "bg-primary/15" : ""} ${editable && picking ? "cursor-copy hover:bg-primary/5" : ""}`
      : `min-h-[30px] space-y-0.5 border-l p-0.5 ${slot.endsWith(":00") ? "border-t" : "border-t border-t-muted/50"} ${isToday ? "bg-amber-50/50" : ""} ${isOver ? "!bg-primary/15" : ""} ${editable && picking ? "cursor-copy hover:bg-primary/5" : ""}`;
  return (
    <div {...handlers} className={className}>
      {list.map((e) => (
        <Chip
          key={e.key}
          e={e}
          customer={e.customer_id ? custById.get(e.customer_id) : undefined}
          done={!!e.id && visited.has(e.id)}
          editable={editable}
          onEdit={onEdit}
          onRemove={onRemove}
        />
      ))}
    </div>
  );
}, sameCell);

/** A callback with a stable identity that always runs the latest render's function (for memoized children). */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

// ---------------------------------------------------------------- the calendar

export function PlanCalendar({
  weekStart,
  entries,
  customers,
  bricks,
  editable,
  visited,
  onChange,
}: {
  weekStart: string;
  entries: CalEntry[];
  customers: Customer[];
  bricks: string[];
  editable: boolean;
  /** plan entry ids that were visited (plan vs. actual) */
  visited: Set<string>;
  /** the whole new list of entries (only when editable) */
  onChange?: (next: CalEntry[]) => void;
}) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const today = todayCairo();
  const [mode, setMode] = useState<"week" | "day">(() => (typeof window !== "undefined" && window.innerWidth < 768 ? "day" : "week"));
  const [dayIdx, setDayIdx] = useState(() => Math.max(0, days.indexOf(today)));
  const [selected, setSelected] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const shownDays = mode === "week" ? days : [days[Math.min(dayIdx, 6)]];

  const plannedCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) if (e.customer_id) m.set(e.customer_id, (m.get(e.customer_id) || 0) + 1);
    return m;
  }, [entries]);

  // entries per day + slot ("" = no time)
  const cells = useMemo(() => {
    const m = new Map<string, CalEntry[]>();
    for (const e of entries) {
      const k = `${e.day}|${slotOf(e.time_from) ?? ""}`;
      m.set(k, [...(m.get(k) || []), e]);
    }
    for (const list of m.values()) list.sort((a, b) => (a.time_from || "").localeCompare(b.time_from || ""));
    return m;
  }, [entries]);

  let seq = entries.length;
  const place = (what: string, day: string, slot: string | null) => {
    if (!onChange) return;
    const time_from = slot ? `${slot}:00` : null;
    const time_to = slot ? `${plus30(slot)}:00` : null;
    if (what.startsWith("move:")) {
      const key = what.slice(5);
      onChange(entries.map((e) => (e.key === key ? { ...e, day, time_from, time_to } : e)));
      return;
    }
    const id = what.replace(/^new:/, "");
    const key = `n${Date.now()}${++seq}`;
    if (id === "__other") {
      onChange([...entries, { key, other: true, day, brick: bricks[0] || "", customer_id: null, place_name: "", purpose: "Other", time_from, time_to, note: null }]);
      setEditingKey(key); // ask for the place name
      return;
    }
    const c = custById.get(id);
    if (!c) return;
    const purpose = kindOf(c.customer_type) === "pharmacy" ? "Pharmacy visit" : kindOf(c.customer_type) === "hospital" ? "Hospital visit" : PLAN_PURPOSES[0];
    onChange([...entries, { key, other: false, day, brick: c.brick, customer_id: c.id, place_name: c.name, purpose, time_from, time_to, note: null }]);
  };

  // stable handlers for the memoized cells and chips (they always see the latest entries / selection)
  const onDropCell = useStableCallback(place);
  const onCellClick = useStableCallback((day: string, slot: string | null) => {
    if (!editable || !selected) return;
    place(`new:${selected}`, day, slot);
  });
  const removeEntry = useStableCallback((key: string) => onChange?.(entries.filter((x) => x.key !== key)));

  const editingEntry = editingKey ? entries.find((e) => e.key === editingKey) : undefined;
  const selectedName = selected === "__other" ? "Other place" : selected ? custById.get(selected)?.name : null;
  const colTemplate = `56px repeat(${shownDays.length}, minmax(${mode === "week" ? 96 : 220}px, 1fr))`;
  const picking = !!selected;
  const cellProps = {
    editable,
    picking,
    custById,
    visited,
    onDragOverCell: setDragOver,
    onDropCell,
    onCellClick,
    onEdit: setEditingKey,
    onRemove: removeEntry,
  };

  const calendar = (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border p-0.5 text-xs font-bold">
          {(["day", "week"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1.5 capitalize cursor-pointer ${mode === m ? "bg-primary text-primary-foreground" : "text-primary"}`}
            >
              {m}
            </button>
          ))}
        </div>
        {mode === "day" && (
          <div className="flex gap-1 overflow-x-auto">
            {days.map((d, i) => {
              const h = dayHead(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDayIdx(i)}
                  className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-bold cursor-pointer ${i === dayIdx ? "border-primary bg-primary/10 text-primary" : ""}`}
                >
                  {h.wd} {h.dm}
                </button>
              );
            })}
          </div>
        )}
        <div className="ms-auto flex flex-wrap items-center gap-2 text-[10px] font-semibold text-muted-foreground">
          {(["doctor", "pharmacy", "hospital"] as Kind[]).map((k) => (
            <span key={k} className="flex items-center gap-1">
              <span className={`size-2.5 rounded-sm ${KIND_STYLE[k].dot}`} /> {KIND_STYLE[k].label}
            </span>
          ))}
          <span className="flex items-center gap-1">
            <CheckCircle2 className="size-3 text-emerald-600" /> Visited
          </span>
        </div>
      </div>

      {editable && selectedName && (
        <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs">
          <MapPin className="size-3.5 text-primary" />
          <span>
            Tap a time to place <b dir="auto">{selectedName}</b>
          </span>
          <button type="button" className="ms-auto font-bold text-primary cursor-pointer" onClick={() => setSelected(null)}>
            Done
          </button>
        </div>
      )}

      <div className="overflow-auto rounded-xl border bg-card" style={{ maxHeight: 680 }}>
        <div className="grid min-w-fit text-xs" style={{ gridTemplateColumns: colTemplate }}>
          {/* header */}
          <div className="sticky top-0 z-20 border-b bg-card" />
          {shownDays.map((d) => {
            const h = dayHead(d);
            return (
              <div
                key={d}
                className={`sticky top-0 z-10 border-b border-l px-1 py-2 text-center text-[13px] font-bold underline-offset-2 ${d === today ? "bg-amber-50 text-primary" : "bg-card text-primary"}`}
              >
                {h.wd} {h.dm}
              </div>
            );
          })}
          {/* no-time row */}
          <div className="border-b bg-muted/30 px-1 py-1 text-right text-[10px] font-semibold text-muted-foreground">Any time</div>
          {shownDays.map((d) => {
            const k = `${d}|`;
            return <Cell key={k} day={d} slot={null} list={cells.get(k) || NO_ENTRIES} isToday={d === today} isOver={dragOver === k} {...cellProps} />;
          })}
          {/* time rows */}
          {SLOTS.map((slot) => (
            <React.Fragment key={slot}>
              <div className={`px-1.5 text-right text-[12px] text-muted-foreground ${slot.endsWith(":00") ? "border-t pt-1" : ""}`}>
                {slot.endsWith(":00") ? hourLabel(slot) : ""}
              </div>
              {shownDays.map((d) => {
                const k = `${d}|${slot}`;
                return <Cell key={k} day={d} slot={slot} list={cells.get(k) || NO_ENTRIES} isToday={d === today} isOver={dragOver === k} {...cellProps} />;
              })}
            </React.Fragment>
          ))}
        </div>
      </div>

      {editingEntry && (
        <EntryDialog
          key={editingEntry.key}
          entry={editingEntry}
          bricks={bricks}
          days={days}
          onClose={() => {
            // a new "other place" left without a name is dropped
            if (editingEntry.other && !editingEntry.place_name.trim()) onChange?.(entries.filter((x) => x.key !== editingEntry.key));
            setEditingKey(null);
          }}
          onRemove={() => {
            onChange?.(entries.filter((x) => x.key !== editingEntry.key));
            setEditingKey(null);
          }}
          onSave={(p) => {
            onChange?.(entries.map((x) => (x.key === editingEntry.key ? { ...x, ...p } : x)));
            setEditingKey(null);
          }}
        />
      )}
    </div>
  );

  if (!editable) return calendar;
  return (
    <div className="grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
      <CustomerPanel customers={customers} plannedCount={plannedCount} selected={selected} onSelect={setSelected} />
      {calendar}
    </div>
  );
}

/** Visits a week needs so every customer gets their monthly target (12 months / 52 weeks). */
export function weeklyRequired(customers: Customer[]): number {
  const monthly = customers.filter((c) => c.active).reduce((s, c) => s + (c.monthly_target || 0), 0);
  return Math.round((monthly * 12) / 52);
}
