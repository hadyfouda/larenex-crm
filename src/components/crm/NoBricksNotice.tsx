import React from "react";
import { MapPinned } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Shown when the person has no bricks to work in, so "New …" buttons are disabled. */
export function NoBricksNotice({ isAdmin, onGoSetup }: { isAdmin: boolean; onGoSetup?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
      <MapPinned className="size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        {isAdmin ? (
          <>
            <b>Add your bricks first.</b> Every customer and activity belongs to a brick (territory). Add them in Setup, one by one or from Excel.
          </>
        ) : (
          <>
            <b>No bricks are assigned to you yet.</b> Ask your Admin to give you your bricks in Users &amp; Hierarchy.
          </>
        )}
      </div>
      {isAdmin && onGoSetup && (
        <Button size="sm" className="h-8 text-xs font-bold" onClick={onGoSetup}>
          Go to Setup
        </Button>
      )}
    </div>
  );
}
