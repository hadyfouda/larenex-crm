import React, { Suspense, lazy } from "react";
import { Clock } from "lucide-react";

const AchievementDonutChart = lazy(() => import("./AchievementDonutChart").then((m) => ({ default: m.AchievementDonutChart })));

const ACHIEVED = "#36a2eb";
const REMAINING = "#ff6384";

/** "Achievement: 31.01%" card with a donut (achieved vs. remaining), like the sales dashboard. */
export function AchievementDonut({ title, subtitle, sales, target, asOf }: { title: string; subtitle: string; sales: number; target: number; asOf?: Date }) {
  const pct = target ? (sales / target) * 100 : 0;
  const achieved = Math.min(100, Math.max(0, pct));
  const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return (
    <div className="rounded-xl border bg-card p-5">
      <div className="text-base font-bold">{title}</div>
      <div className="text-xs text-muted-foreground">{subtitle}</div>
      {target ? (
        <>
          <div className="mt-3 text-lg font-black">Achievement: {pct.toFixed(2)}%</div>
          <div className="relative mx-auto h-48 w-48">
            <Suspense fallback={<div className="size-full animate-pulse rounded-full bg-primary/10" />}>
              <AchievementDonutChart achieved={achieved} achievedColor={ACHIEVED} remainingColor={REMAINING} />
            </Suspense>
          </div>
          <div className="mt-2 flex justify-center gap-4 text-[11px] text-muted-foreground">
            <span className="flex items-center gap-1">
              <span className="size-2.5 rounded-full" style={{ background: ACHIEVED }} /> Sales {money(sales)} units
            </span>
            <span className="flex items-center gap-1">
              <span className="size-2.5 rounded-full" style={{ background: REMAINING }} /> Target {money(target)} units
            </span>
          </div>
        </>
      ) : (
        <div className="py-12 text-center text-xs text-muted-foreground">No sales target for this period yet.</div>
      )}
      <div className="mt-3 flex items-center gap-1.5 border-t pt-2 text-[11px] text-muted-foreground">
        <Clock className="size-3.5" /> As of {(asOf || new Date()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
      </div>
    </div>
  );
}
