import React, { useRef, useState } from "react";
import { toast } from "sonner";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shrinkLogo } from "@/lib/logo";

/** Logo box with Upload / Remove. The image is shrunk in the browser before it is handed to onChange. */
export function LogoPicker({ value, onChange, disabled, hint }: { value: string | null; onChange: (logo: string | null) => void | Promise<void>; disabled?: boolean; hint?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      await onChange(await shrinkLogo(f));
    } catch (e: any) {
      toast.error(e?.message || "Could not use this image");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex h-16 w-44 items-center justify-center overflow-hidden rounded-lg border border-dashed bg-[repeating-conic-gradient(#f4f4f5_0_25%,#fff_0_50%)] bg-[length:12px_12px] p-2">
        {value ? <img src={value} alt="Company logo" className="max-h-full max-w-full object-contain" /> : <span className="text-[11px] text-muted-foreground">No logo</span>}
      </div>
      <div className="space-y-1">
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-xs font-bold" disabled={disabled || busy} onClick={() => input.current?.click()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5" />} {value ? "Change logo" : "Upload logo"}
          </Button>
          {value && (
            <Button type="button" size="sm" variant="ghost" className="h-8 gap-1.5 text-xs text-destructive" disabled={disabled || busy} onClick={() => void onChange(null)}>
              <Trash2 className="size-3.5" /> Remove
            </Button>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">{hint || "PNG with a transparent background looks best. Shown next to the Larenex CRM logo in the top bar."}</p>
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  );
}
