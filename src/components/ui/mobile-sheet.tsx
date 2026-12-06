import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface MobileSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  dir?: "ltr" | "rtl";
  className?: string;
  children: React.ReactNode;
}

/**
 * Full-screen panel for long forms on phones. It scrolls natively: unlike the drawer / dialog
 * libraries it doesn't intercept touch gestures, which froze scrolling on iPhone.
 */
export function MobileSheet({ open, onOpenChange, title, description, dir = "ltr", className, children }: MobileSheetProps) {
  // stop the page behind from scrolling while the sheet is open
  React.useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onOpenChange(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onOpenChange]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      dir={dir}
      className="fixed inset-0 z-50 flex flex-col bg-background"
      style={{ height: "100dvh" }}
    >
      <div className="flex items-start justify-between gap-3 border-b px-4 py-3 shrink-0">
        <div className="min-w-0">
          {title && <div className="text-base font-bold flex items-center gap-2">{title}</div>}
          {description && <div className="text-xs text-muted-foreground mt-0.5">{description}</div>}
        </div>
        <button
          type="button"
          onClick={() => onOpenChange(false)}
          className="rounded-full p-1.5 hover:bg-muted shrink-0 cursor-pointer"
          aria-label="Close"
        >
          <X className="size-5" />
        </button>
      </div>
      <div className={cn("flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 pb-10", className)}>{children}</div>
    </div>,
    document.body
  );
}
