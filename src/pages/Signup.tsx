import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  BadgePercent,
  BedDouble,
  CheckCircle2,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { SignupForm } from "../components/SignupForm";
import { DEFAULT_PLANS, formatLimit, usd } from "../lib/plans";
import { COMMISSION_RATE_PCT } from "../lib/commission";

const fullSuite = DEFAULT_PLANS.professional;

export default function Signup() {
  const perks = [
    { icon: Sparkles, text: "Every Stayora feature unlocked — no module limits" },
    { icon: BedDouble, text: `${formatLimit(fullSuite.limits.rooms)} rooms, ${formatLimit(fullSuite.limits.properties)} properties & unlimited reservations` },
    { icon: Users, text: `${formatLimit(fullSuite.limits.staff)} staff seats plus the owner account` },
    { icon: BadgePercent, text: `No monthly fee — ${COMMISSION_RATE_PCT}% of all rooms you sell` },
    { icon: ShieldCheck, text: "The first account is your workspace Superadmin" },
  ];

  return (
    <div className="grid min-h-dvh bg-background lg:grid-cols-[1fr_1.05fr]">
      <div className="relative hidden overflow-hidden bg-noir lg:sticky lg:top-0 lg:block lg:h-dvh">
        <img
          src="/assets/stayora-slide-1.jpg"
          alt="Stayora hotel"
          className="absolute inset-0 size-full object-cover opacity-40"
        />
        <div className="absolute inset-0 bg-[linear-gradient(160deg,rgba(20,18,14,0.82),rgba(20,18,14,0.92))]" />
        <div className="relative flex h-full flex-col p-10 xl:p-14">
          <Link to="/" className="flex items-center gap-3">
            <img src="/assets/stayora-mark.png" alt="Stayora" className="h-11 w-auto" />
            <div>
              <p className="font-display text-xl text-white">Stayora</p>
              <p className="text-[10px] uppercase tracking-[0.26em] text-noir-muted">Hotel Suite</p>
            </div>
          </Link>

          <div className="my-auto max-w-md py-12">
            <p className="text-xs uppercase tracking-[0.3em] text-brand-bright">Create your workspace</p>
            <h1 className="mt-3 font-display text-4xl leading-tight text-white xl:text-5xl">
              Your hotel, online in a few minutes.
            </h1>
            <p className="mt-4 text-sm text-noir-muted">
              Start on pay as you sell: tick the consent box and every Stayora feature is unlocked — every
              module, every property, no monthly subscription. Stayora simply invoices {COMMISSION_RATE_PCT}%
              of the rooms you sell each month.
            </p>
            <ul className="mt-8 space-y-4">
              {perks.map((perk) => (
                <li key={perk.text} className="flex items-center gap-3 text-sm text-noir-text">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-white/10 text-brand-bright">
                    <perk.icon className="size-4" />
                  </span>
                  {perk.text}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 text-xs text-noir-muted">
            <p className="flex items-center gap-2 font-semibold text-white">
              <CheckCircle2 className="size-4 text-brand-bright" /> Pay as you sell · no monthly fee
            </p>
            <p className="mt-1">
              Your full workspace is unlocked from day one — {fullSuite.limits.rooms} rooms,{" "}
              {fullSuite.limits.staff} staff seats and {fullSuite.limits.properties} properties. Prefer a flat
              plan? Switch to Starter ({usd(DEFAULT_PLANS.starter.monthly)}/mo) or Professional (
              {usd(DEFAULT_PLANS.professional.monthly)}/mo) anytime from Subscription &amp; billing.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5">
          <Link to="/" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground lg:hidden">
            <img src="/assets/stayora-mark-dark.png" alt="" className="h-8 w-auto" /> Stayora
          </Link>
          <div className="ml-auto flex items-center gap-3 text-[11px] sm:gap-4 sm:text-xs">
            <Link to="/pricing" className="text-muted-foreground hover:text-foreground">Compare plans</Link>
            <Link to="/auth" className="flex items-center gap-1.5 font-semibold text-gold hover:underline">
              Staff sign in <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>

        <div className="flex flex-1 items-start justify-center px-4 pb-12 pt-2 sm:px-6 sm:pb-16">
          <div className="w-full max-w-xl sm:max-w-2xl lg:max-w-xl">
            <div className="mb-4 flex flex-wrap gap-2 lg:hidden">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-accent px-2.5 py-1 text-[10px] font-semibold text-gold">
                <Sparkles className="size-3" /> Pay as you sell
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[10px] font-semibold text-muted-foreground">
                <BedDouble className="size-3" /> {fullSuite.limits.rooms} rooms
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[10px] font-semibold text-muted-foreground">
                <Users className="size-3" /> {fullSuite.limits.staff} staff seats
              </span>
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-muted-foreground">
              Pay as you sell · full suite unlocked
            </p>
            <h2 className="mt-2 font-display text-3xl font-semibold sm:text-4xl">Create your hotel account</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The first account for this hotel becomes its Superadmin. Tick the consent box to unlock every
              Stayora feature with no monthly subscription — Stayora invoices {COMMISSION_RATE_PCT}% of the
              rooms you sell each month.
            </p>

            <SignupForm />

            <p className="mt-4 text-center text-[11px] leading-5 text-muted-foreground sm:text-xs">
              Already have a workspace?{" "}
              <Link to="/auth" className="font-semibold text-gold hover:underline">Staff sign in</Link>
              . By creating an account you agree to our{" "}
              <Link to="/privacy" className="font-semibold text-gold hover:underline">Privacy Policy</Link>,{" "}
              <Link to="/refund" className="font-semibold text-gold hover:underline">Refund Policy</Link> and
              the {COMMISSION_RATE_PCT}% pay-as-you-sell commission consent.
            </p>

            <Link to="/" className="mt-6 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-3.5" /> Back to homepage
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
