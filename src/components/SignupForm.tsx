import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Building2,
  Check,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MapPin,
  Phone,
  Sparkles,
  UserRound,
} from "lucide-react";
import { useAuth } from "../lib/auth";
import { useTenant } from "../lib/tenants";
import { DEFAULT_PLANS, formatLimit } from "../lib/plans";
import {
  COMMISSION_PAYMENT_TERMS_DAYS,
  COMMISSION_RATE_PCT,
  commissionConsentStatement,
} from "../lib/commission";
import { Button, Field, Input, Select, cn } from "./ui";

const paygPlan = DEFAULT_PLANS.professional;

const countries = [
  "Nigeria",
  "Ghana",
  "Kenya",
  "South Africa",
  "United Kingdom",
  "United States",
  "United Arab Emirates",
  "Other",
];

const currencies = ["NGN", "USD", "GBP", "EUR", "KES", "GHS"] as const;
type Currency = (typeof currencies)[number];

/**
 * Self-serve signup for a pay-as-you-sell workspace: every Stayora feature is
 * unlocked (Professional limits + online booking engine) with no monthly
 * subscription, in exchange for consent to the 3% monthly commission.
 */
export function SignupForm({
  consentGiven = false,
  compact = false,
  className,
}: {
  /** Pre-tick the 3% consent box (e.g. opened from the pricing card checkbox). */
  consentGiven?: boolean;
  /** Tighter spacing for use inside the pricing signup dialog. */
  compact?: boolean;
  className?: string;
}) {
  const { provisionAccount, signIn } = useAuth();
  const { tenants, createTenant, switchTenant } = useTenant();
  const navigate = useNavigate();

  const [form, setForm] = useState({
    hotelName: "",
    ownerName: "",
    email: "",
    phone: "",
    city: "",
    country: "Nigeria",
    currency: "NGN" as Currency,
    rooms: 20,
    password: "",
    confirm: "",
  });
  const [consent, setConsent] = useState(consentGiven);
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setError("");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");

    const email = form.email.trim().toLowerCase();
    if (!form.hotelName.trim() || !form.ownerName.trim() || !email || !form.city.trim()) {
      setError("Complete the hotel name, owner name, work email and city.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError("Enter a valid work email address.");
      return;
    }
    if (tenants.some((tenant) => tenant.ownerEmail.toLowerCase() === email)) {
      setError("A workspace already exists for that email. Sign in instead, or use another address.");
      return;
    }
    if (form.password.length < 6) {
      setError("Choose a password with at least 6 characters.");
      return;
    }
    if (form.password !== form.confirm) {
      setError("The two passwords do not match.");
      return;
    }
    if (!consent) {
      setError(
        `Tick the consent checkbox — Stayora takes ${COMMISSION_RATE_PCT}% of all rooms you sell monthly.`,
      );
      return;
    }

    setBusy(true);
    try {
      const rooms = Math.max(1, Math.min(paygPlan.limits.rooms, Number(form.rooms) || 1));
      const tenant = createTenant({
        name: form.hotelName,
        ownerName: form.ownerName,
        ownerEmail: email,
        phone: form.phone,
        city: form.city,
        country: form.country,
        // Full-feature workspace: Professional limits and entitlements apply
        // through commission mode, with no subscription charged.
        plan: "professional",
        rooms,
        currency: form.currency,
      });

      const result = await provisionAccount({
        email,
        name: form.ownerName,
        password: form.password,
        role: "Superadmin",
        tenantId: tenant.id,
      });
      if (!result.ok) {
        setError(result.error ?? "The workspace was created but the owner account could not be provisioned.");
        return;
      }

      switchTenant(tenant.id);
      const signedIn = await signIn(email, form.password, tenant.id);
      if (!signedIn.ok) {
        setError(signedIn.error ?? "Account created. Please sign in to continue.");
        navigate("/auth");
        return;
      }

      // Pay-as-you-sell is activated on the freshly mounted workspace provider
      // via the navigation state, recording the hotel's 3% consent.
      navigate("/dashboard", {
        replace: true,
        state: {
          welcome: tenant.name,
          signupCommission: {
            tenantId: tenant.id,
            acceptedByName: form.ownerName,
            acceptedByEmail: email,
          },
        },
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className={cn(compact ? "space-y-3.5" : "mt-7 space-y-4", className)} noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Hotel / hostel name" className="sm:col-span-2">
          <div className="relative">
            <Building2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={form.hotelName}
              onChange={(e) => set({ hotelName: e.target.value })}
              className="pl-9"
              placeholder="e.g. Azura House Lagos"
              autoComplete="organization"
              required
            />
          </div>
        </Field>

        <Field label="Owner name" hint="This person becomes the Superadmin.">
          <div className="relative">
            <UserRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={form.ownerName}
              onChange={(e) => set({ ownerName: e.target.value })}
              className="pl-9"
              placeholder="e.g. Chioma Nwankwo"
              autoComplete="name"
              required
            />
          </div>
        </Field>

        <Field label="Work email">
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="email"
              value={form.email}
              onChange={(e) => set({ email: e.target.value })}
              className="pl-9"
              placeholder="owner@hotel.com"
              autoComplete="email"
              required
            />
          </div>
        </Field>

        <Field label="Phone">
          <div className="relative">
            <Phone className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="tel"
              inputMode="tel"
              value={form.phone}
              onChange={(e) => set({ phone: e.target.value })}
              className="pl-9"
              placeholder="0803 000 0000"
              autoComplete="tel"
            />
          </div>
        </Field>

        <Field label="City">
          <div className="relative">
            <MapPin className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={form.city}
              onChange={(e) => set({ city: e.target.value })}
              className="pl-9"
              placeholder="Lagos"
              autoComplete="address-level2"
              required
            />
          </div>
        </Field>

        <Field label="Country">
          <Select value={form.country} onChange={(e) => set({ country: e.target.value })}>
            {countries.map((country) => (
              <option key={country} value={country}>{country}</option>
            ))}
          </Select>
        </Field>

        <Field label="Currency">
          <Select value={form.currency} onChange={(e) => set({ currency: e.target.value as Currency })}>
            {currencies.map((currency) => (
              <option key={currency} value={currency}>{currency}</option>
            ))}
          </Select>
        </Field>

        <Field
          label="Rooms at launch"
          hint={`Up to ${formatLimit(paygPlan.limits.rooms)} rooms included — add more any time.`}
        >
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            max={paygPlan.limits.rooms}
            value={form.rooms}
            onChange={(e) => set({ rooms: Number(e.target.value) })}
          />
        </Field>

        <Field label="Password" hint="At least 6 characters.">
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type={show ? "text" : "password"}
              value={form.password}
              onChange={(e) => set({ password: e.target.value })}
              className="pl-9 pr-10"
              placeholder="••••••••"
              autoComplete="new-password"
              required
            />
            <button
              type="button"
              onClick={() => setShow((value) => !value)}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              aria-label={show ? "Hide password" : "Show password"}
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>

        <Field label="Confirm password">
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type={show ? "text" : "password"}
              value={form.confirm}
              onChange={(e) => set({ confirm: e.target.value })}
              className="pl-9"
              placeholder="••••••••"
              autoComplete="new-password"
              required
            />
          </div>
        </Field>
      </div>

      <div className="rounded-xl border border-primary/25 bg-accent px-3.5 py-3 text-[11px] text-accent-foreground sm:px-4 sm:text-xs">
        <p className="flex items-center gap-1.5 font-semibold">
          <Sparkles className="size-3.5 text-gold" /> You are creating a Pay as you sell workspace
        </p>
        <p className="mt-0.5 leading-relaxed text-muted-foreground">
          Every Stayora feature is unlocked — {paygPlan.limits.rooms} rooms, {paygPlan.limits.staff} staff
          seats, {paygPlan.limits.properties} properties, unlimited reservations, the online booking engine,
          payroll, CRM, AI assistant and every other module. No monthly subscription.
        </p>
      </div>

      <label
        className={cn(
          "flex cursor-pointer items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition",
          consent
            ? "border-[#0f766e]/50 bg-[#0f766e]/5"
            : "border-border hover:border-[#0f766e]/40 hover:bg-muted/30",
        )}
      >
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => {
            setConsent(event.target.checked);
            setError("");
          }}
          className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[#0f766e]"
        />
        <span className="min-w-0 text-xs font-semibold leading-snug">
          {commissionConsentStatement(COMMISSION_RATE_PCT)}
          <span className="mt-1 block text-[11px] font-normal leading-relaxed text-muted-foreground">
            No monthly fee — Stayora invoices {COMMISSION_RATE_PCT}% of the room revenue from rooms you sell
            each month, payable within {COMMISSION_PAYMENT_TERMS_DAYS} days. Switch to a subscription plan any
            time.
          </span>
        </span>
      </label>

      {error && (
        <p className="rounded-md border border-destructive/20 bg-rose-50 px-3 py-2 text-xs font-medium text-destructive">
          {error}
        </p>
      )}

      <Button type="submit" size="lg" className="w-full" disabled={busy || !consent}>
        {busy ? "Creating your workspace…" : "Create workspace & start selling"}{" "}
        <ArrowRight className="size-4" />
      </Button>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1"><Check className="size-3 text-emerald-600" /> Every feature unlocked</span>
        <span className="flex items-center gap-1"><Check className="size-3 text-emerald-600" /> No monthly subscription</span>
        <span className="flex items-center gap-1"><Check className="size-3 text-emerald-600" /> Only pay {COMMISSION_RATE_PCT}% when you sell</span>
      </div>
    </form>
  );
}
