import React, { useState } from "react";
import { staffAuthService, MIN_PASSWORD_LENGTH, type StaffUser } from "@/lib/staff-auth.service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import systemLogo from "@/assets/larenex-logo.png";
import { toast } from "sonner";
import { Lock, AlertCircle, Mail, KeyRound, Eye, EyeOff, ShieldCheck, LifeBuoy } from "lucide-react";

type Lang = "en" | "ar";

interface CorporateLoginScreenProps {
  onSuccess: (user: StaffUser) => void;
  /** English for the staff system, Arabic for the hotline portal. */
  language?: Lang;
  /** Optional line shown under the title (e.g. the portal name). */
  subtitle?: string;
}

// The sign-in service reports English messages; translate the known ones for Arabic screens
function translateAuthError(message: string, language: Lang): string {
  if (language !== "ar") return message;
  if (message.startsWith("Email or password")) return "البريد الإلكتروني أو كلمة المرور غير صحيحة.";
  if (message.startsWith("Your account is not registered")) return "حسابك غير مسجل أو تم إيقافه. يرجى التواصل مع مسؤول النظام.";
  if (message.startsWith("The service is not available")) return "الخدمة غير متاحة حالياً، حاول مرة أخرى لاحقاً.";
  return message;
}

export function CorporateLoginScreen({ onSuccess, language = "en", subtitle }: CorporateLoginScreenProps) {
  const ar = language === "ar";
  const t = (en: string, arText: string) => (ar ? arText : en);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError(t("Please enter your email and password.", "يرجى إدخال البريد الإلكتروني وكلمة المرور."));
      return;
    }

    setLoading(true);
    try {
      const user = await staffAuthService.signIn(cleanEmail, password);
      toast.success(ar ? `أهلاً ${user.displayName}` : `Welcome, ${user.displayName}`);
      onSuccess(user);
    } catch (err: any) {
      setError(translateAuthError(err?.message || "Sign-in failed.", language));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-linear-to-b from-background via-muted/20 to-background flex flex-col justify-between p-4 sm:p-6" dir={ar ? "rtl" : "ltr"}>
      <div className="max-w-md w-full mx-auto flex items-center justify-center pt-2">
        <Badge variant="outline" className="text-[11px] px-3 py-1 border-primary/30 text-primary bg-primary/5 font-bold flex items-center gap-1.5 shadow-2xs">
          <ShieldCheck className="size-3.5 text-primary" />
          <span>{t("Secure staff sign-in", "تسجيل دخول آمن للموظفين")}</span>
        </Badge>
      </div>

      <div className="w-full max-w-md mx-auto my-auto py-6">
        <div className="text-center space-y-3 mb-6">
          <div className="mx-auto flex items-center justify-center">
            <img src={systemLogo} alt="Larenex CRM by foudio" className="h-30 sm:h-36 w-auto object-contain" />
          </div>
          <p className="text-xs text-muted-foreground font-medium">{subtitle || "Pharma field force CRM: customers, plans, visits"}</p>
        </div>

        <div className="p-6 sm:p-8 rounded-3xl border bg-card shadow-xl space-y-5">
          {error && (
            <div className="p-3.5 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertCircle className="size-4 shrink-0" />
                <span>{t("Authentication Notice", "تنبيه تسجيل الدخول")}</span>
              </div>
              <p className="text-[11px] leading-relaxed">{error}</p>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-semibold text-foreground">{t("Work Email *", "البريد الإلكتروني للعمل *")}</Label>
              <div className="relative">
                <Input
                  type="email"
                  placeholder="name@company.com" dir="ltr"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError(null);
                  }}
                  required
                  autoFocus
                  autoComplete="username"
                  className="text-xs pl-8 font-mono h-11"
                />
                <Mail className="size-3.5 text-muted-foreground absolute left-2.5 top-3.5 pointer-events-none" />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold text-foreground">{t("Password *", "كلمة المرور *")}</Label>
                <button
                  type="button"
                  onClick={() => setShowHelp((v) => !v)}
                  className="text-[10px] text-primary hover:underline font-medium cursor-pointer"
                >
                  {t("Forgot password?", "نسيت كلمة المرور؟")}
                </button>
              </div>
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setError(null);
                  }}
                  required
                  autoComplete="current-password"
                  className="text-xs pl-8 pr-9 font-mono h-11 tracking-wider"
                />
                <KeyRound className="size-3.5 text-muted-foreground absolute left-2.5 top-3.5 pointer-events-none" />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 top-3.5 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  {showPassword ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
              </div>
            </div>

            {showHelp && (
              <div className="p-3 rounded-xl bg-primary/5 border border-primary/20 text-[11px] leading-relaxed flex gap-2">
                <LifeBuoy className="size-4 text-primary shrink-0 mt-0.5" />
                <span>
                  {t(
                    "Password resets are handled by your Admin. Please contact them and you will receive a temporary password, which you will be asked to replace after signing in.",
                    "إعادة تعيين كلمة المرور تتم عن طريق مسؤول النظام. تواصل معه لتحصل على كلمة مرور مؤقتة، وستُطلب منك تغييرها بعد الدخول."
                  )}
                </span>
              </div>
            )}

            <Button type="submit" disabled={loading} className="w-full h-11 text-xs sm:text-sm font-bold gap-2 shadow-sm cursor-pointer mt-2">
              <Lock className="size-4" />
              {loading ? t("Authenticating...", "جاري التحقق...") : t("Sign In", "تسجيل الدخول")}
            </Button>
          </form>
        </div>
      </div>

      <footer className="text-center text-xs text-muted-foreground py-2">
        <p>© {new Date().getFullYear()} Larenex CRM. All rights reserved.</p>
      </footer>
    </div>
  );
}

interface ForcePasswordChangeScreenProps {
  user: StaffUser;
  onDone: () => void;
  onSignOut: () => void;
  language?: Lang;
}

/** Shown after the first sign-in with a temporary password issued by an Admin. */
export function ForcePasswordChangeScreen({ user, onDone, onSignOut, language = "en" }: ForcePasswordChangeScreenProps) {
  const ar = language === "ar";
  const t = (en: string, arText: string) => (ar ? arText : en);
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (pw1.length < MIN_PASSWORD_LENGTH) {
      setError(ar ? `يجب ألا تقل كلمة المرور عن ${MIN_PASSWORD_LENGTH} أحرف.` : `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      return;
    }
    if (pw1 !== pw2) {
      setError(t("The two passwords do not match.", "كلمتا المرور غير متطابقتين."));
      return;
    }
    setLoading(true);
    try {
      await staffAuthService.changePassword(pw1);
      toast.success(t("Password updated.", "تم تغيير كلمة المرور."));
      onDone();
    } catch (err: any) {
      setError(err?.message || "Could not change the password.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-linear-to-b from-background via-muted/20 to-background flex items-center justify-center p-4" dir={ar ? "rtl" : "ltr"}>
      <form onSubmit={submit} className="w-full max-w-md p-6 sm:p-8 rounded-3xl border bg-card shadow-xl space-y-4">
        <div className="space-y-1">
          <h1 className="text-lg font-black">{t("Set your own password", "اختر كلمة مرور خاصة بك")}</h1>
          <p className="text-xs text-muted-foreground">
            {ar ? `أهلاً ${user.displayName}، دخلت بكلمة مرور مؤقتة. اختر كلمة مرور جديدة للمتابعة.` : `Hello ${user.displayName}, you signed in with a temporary password. Please choose a new password to continue.`}
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/25 text-destructive text-[11px] flex gap-1.5">
            <AlertCircle className="size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <Label className="text-xs font-semibold">{ar ? `كلمة المرور الجديدة (${MIN_PASSWORD_LENGTH} أحرف على الأقل)` : `New password (min. ${MIN_PASSWORD_LENGTH} characters)`}</Label>
          <Input type="password" value={pw1} onChange={(e) => setPw1(e.target.value)} autoComplete="new-password" required className="text-xs font-mono h-11" />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs font-semibold">{t("Confirm new password", "تأكيد كلمة المرور الجديدة")}</Label>
          <Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" required className="text-xs font-mono h-11" />
        </div>

        <Button type="submit" disabled={loading} className="w-full h-11 text-xs font-bold cursor-pointer">
          {loading ? t("Saving...", "جاري الحفظ...") : t("Save password and continue", "حفظ ومتابعة")}
        </Button>
        <button type="button" onClick={onSignOut} className="w-full text-[11px] text-muted-foreground hover:text-foreground cursor-pointer">
          {t("Sign out", "تسجيل الخروج")}
        </button>
      </form>
    </div>
  );
}
