import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowRight,
  BadgePercent,
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { useTenant } from "../lib/tenants";
import { useStore } from "../lib/store";
import { loadCaptureContext, recordCaptureView, submitCaptureLead } from "../lib/leadStorage";

const inputClass =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm outline-none transition focus:border-[#0f766e] focus:ring-2 focus:ring-[#0f766e]/20";

export default function LeadCapture() {
  const { tenantId = "", slug = "" } = useParams();
  const { currentTenant } = useTenant();
  const { reloadDb } = useStore();
  const context = useMemo(() => loadCaptureContext(tenantId, slug), [tenantId, slug]);
  const viewKey = useRef<string | null>(null);
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    company: "",
    travelDate: "",
    guests: "",
    message: "",
  });
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{ name: string; thankYou?: string } | null>(null);

  useEffect(() => {
    if (!context?.form || context.form.status !== "live") return;
    const key = `${tenantId}/${slug}`;
    if (viewKey.current === key) return;
    viewKey.current = key;
    recordCaptureView(tenantId, slug);
    if (currentTenant.id === tenantId) reloadDb();
  }, [context, tenantId, slug, currentTenant.id, reloadDb]);

  if (!context || !context.form) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f7f4ec] px-4 py-12 text-[#0b1f33]">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xl">
          <span className="mx-auto grid size-12 place-items-center rounded-full bg-slate-100 text-slate-500">
            <MapPin className="size-5" />
          </span>
          <h1 className="mt-4 font-display text-2xl font-semibold">Capture page not found</h1>
          <p className="mt-2 text-sm text-slate-500">
            This lead capture link may have been removed or the address was typed incorrectly. Ask the hotel for a
            fresh link.
          </p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#0b1f33] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#123a4a]"
          >
            Explore Stayora <ArrowRight className="size-4" />
          </Link>
        </div>
      </div>
    );
  }

  const { tenant, form: capture } = context;
  const paused = capture.status !== "live";

  const update = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (error) setError("");
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const result = submitCaptureLead(tenantId, slug, {
      name: form.name,
      email: form.email,
      phone: form.phone,
      company: form.company,
      travelDate: form.travelDate,
      guests: form.guests ? Number(form.guests) : undefined,
      message: form.message,
    });
    if (!result.ok) {
      setError(result.error ?? "Something went wrong. Please try again.");
      return;
    }
    if (currentTenant.id === tenantId) reloadDb();
    setSuccess({ name: result.lead?.name ?? form.name, thankYou: result.thankYou });
    setForm({ name: "", email: "", phone: "", company: "", travelDate: "", guests: "", message: "" });
  };

  return (
    <div className="min-h-screen bg-[#f7f4ec] text-[#0b1f33]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <img src="/assets/stayora-mark.png" alt="Stayora" className="h-8 w-auto" />
          <div>
            <p className="font-display text-lg font-semibold leading-none">Stayora</p>
            <p className="mt-0.5 text-[9px] font-semibold uppercase tracking-[0.22em] text-slate-500">
              Lead generator
            </p>
          </div>
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-600 shadow-sm">
          <ShieldCheck className="size-3.5 text-[#0f766e]" /> Secure enquiry
        </span>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-14 sm:px-6">
        <div className="grid overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-900/10 lg:grid-cols-[1.02fr_1fr]">
          {/* Story panel */}
          <section className="relative overflow-hidden bg-gradient-to-br from-[#0b1f33] via-[#0f2b3d] to-[#123a4a] px-6 py-8 text-white sm:px-9 sm:py-10">
            <div className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-[#d4a536]/20 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -left-12 size-64 rounded-full bg-[#0f766e]/30 blur-3xl" />
            <div className="relative">
              <p className="inline-flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.22em] text-[#f0c96a]">
                <MapPin className="size-3.5" /> {tenant.name} · {tenant.city}
              </p>
              <h1 className="mt-4 font-display text-3xl font-semibold leading-[1.1] sm:text-4xl">
                {capture.headline}
              </h1>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-white/70">{capture.description}</p>

              {capture.offer && (
                <div className="mt-6 inline-flex items-start gap-2.5 rounded-xl border border-[#f0c96a]/30 bg-[#f0c96a]/10 px-3.5 py-3 text-sm">
                  <BadgePercent className="mt-0.5 size-4 shrink-0 text-[#f0c96a]" />
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#f0c96a]">
                      What you get
                    </p>
                    <p className="mt-0.5 font-medium text-white">{capture.offer}</p>
                  </div>
                </div>
              )}

              <ul className="mt-8 space-y-3 text-sm text-white/75">
                <li className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-white/10 text-[#f0c96a]">
                    <Clock className="size-3.5" />
                  </span>
                  Hear back from the reservations team within 2 hours
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-white/10 text-[#f0c96a]">
                    <ShieldCheck className="size-3.5" />
                  </span>
                  No prepayment needed to enquire
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-white/10 text-[#f0c96a]">
                    <Sparkles className="size-3.5" />
                  </span>
                  Best available rate held for direct enquiries
                </li>
              </ul>

              <p className="mt-10 text-[11px] text-white/40">
                {tenant.name}
                {tenant.branches[0]?.address ? ` · ${tenant.branches[0].address}` : ""}
              </p>
            </div>
          </section>

          {/* Form / success panel */}
          <section className="px-6 py-8 sm:px-9 sm:py-10">
            {success ? (
              <div className="flex h-full flex-col justify-center text-center">
                <span className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="size-7" />
                </span>
                <h2 className="mt-4 font-display text-2xl font-semibold">Thank you, {success.name.split(" ")[0]}!</h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-500">
                  {success.thankYou ?? "Your enquiry is in — our team will be in touch shortly."}
                </p>
                <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-xs text-slate-500">
                  <p className="font-semibold text-slate-700">What happens next</p>
                  <p className="mt-1 leading-relaxed">
                    The {tenant.name} reservations team has received your details and will reply to the email you
                    shared. If your plans change, just reply to their message.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSuccess(null)}
                  className="mt-6 inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Submit another enquiry
                </button>
              </div>
            ) : paused ? (
              <div className="flex h-full flex-col justify-center text-center">
                <span className="mx-auto grid size-12 place-items-center rounded-full bg-amber-50 text-amber-600">
                  <Clock className="size-5" />
                </span>
                <h2 className="mt-4 font-display text-2xl font-semibold">This offer is paused</h2>
                <p className="mt-2 text-sm text-slate-500">
                  {tenant.name} isn&apos;t taking enquiries on “{capture.name}” right now. Please check back soon or
                  contact the hotel directly.
                </p>
              </div>
            ) : (
              <>
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#0f766e]">
                  {capture.name}
                </p>
                <h2 className="mt-1.5 font-display text-2xl font-semibold leading-tight sm:text-[1.7rem]">
                  Tell us about your stay
                </h2>
                <p className="mt-1.5 text-sm text-slate-500">
                  A few quick details and {tenant.name} will send you a tailored offer.
                </p>

                <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block sm:col-span-2">
                      <span className="mb-1.5 block text-xs font-semibold text-slate-700">Full name *</span>
                      <input
                        className={inputClass}
                        value={form.name}
                        onChange={(e) => update("name", e.target.value)}
                        placeholder="e.g. Chiamaka Uzo"
                        autoComplete="name"
                        required
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-semibold text-slate-700">Email address *</span>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type="email"
                          className={`${inputClass} pl-9`}
                          value={form.email}
                          onChange={(e) => update("email", e.target.value)}
                          placeholder="you@example.com"
                          autoComplete="email"
                          required
                        />
                      </div>
                    </label>
                    {capture.fields.phone && (
                      <label className="block">
                        <span className="mb-1.5 block text-xs font-semibold text-slate-700">Phone / WhatsApp *</span>
                        <div className="relative">
                          <Phone className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                          <input
                            type="tel"
                            className={`${inputClass} pl-9`}
                            value={form.phone}
                            onChange={(e) => update("phone", e.target.value)}
                            placeholder="+234 801 234 5678"
                            autoComplete="tel"
                            required
                          />
                        </div>
                      </label>
                    )}
                    {capture.fields.company && (
                      <label className="block sm:col-span-2">
                        <span className="mb-1.5 block text-xs font-semibold text-slate-700">
                          Company / organisation *
                        </span>
                        <div className="relative">
                          <Building2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                          <input
                            className={`${inputClass} pl-9`}
                            value={form.company}
                            onChange={(e) => update("company", e.target.value)}
                            placeholder="Your company or group"
                            autoComplete="organization"
                            required
                          />
                        </div>
                      </label>
                    )}
                    {capture.fields.travelDate && (
                      <label className="block">
                        <span className="mb-1.5 block text-xs font-semibold text-slate-700">Preferred date *</span>
                        <div className="relative">
                          <CalendarDays className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                          <input
                            type="date"
                            className={`${inputClass} pl-9`}
                            value={form.travelDate}
                            onChange={(e) => update("travelDate", e.target.value)}
                            required
                          />
                        </div>
                      </label>
                    )}
                    <label className="block">
                      <span className="mb-1.5 block text-xs font-semibold text-slate-700">Number of guests</span>
                      <div className="relative">
                        <Users className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                        <input
                          type="number"
                          min={1}
                          max={500}
                          className={`${inputClass} pl-9`}
                          value={form.guests}
                          onChange={(e) => update("guests", e.target.value)}
                          placeholder="2"
                        />
                      </div>
                    </label>
                    {capture.fields.message && (
                      <label className="block sm:col-span-2">
                        <span className="mb-1.5 block text-xs font-semibold text-slate-700">
                          Anything we should know?
                        </span>
                        <div className="relative">
                          <MessageSquare className="pointer-events-none absolute left-3 top-3 size-4 text-slate-400" />
                          <textarea
                            className={`${inputClass} min-h-24 resize-y pl-9`}
                            value={form.message}
                            onChange={(e) => update("message", e.target.value)}
                            placeholder="Room preferences, occasion, arrival time…"
                          />
                        </div>
                      </label>
                    )}
                  </div>

                  {error && (
                    <p
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                    >
                      {error}
                    </p>
                  )}

                  <button
                    type="submit"
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0f766e] px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-[#0f766e]/20 transition hover:bg-[#0c625b]"
                  >
                    {capture.ctaLabel} <ArrowRight className="size-4" />
                  </button>
                  <p className="text-center text-[11px] leading-relaxed text-slate-400">
                    By sending this enquiry you agree to be contacted by {tenant.name} about your stay. We never sell
                    your details.
                  </p>
                </form>
              </>
            )}
          </section>
        </div>

        <p className="mt-6 text-center text-[11px] text-slate-400">
          Capture pages by Stayora Lead generator · helping {tenant.name} respond to every enquiry faster.
        </p>
      </main>
    </div>
  );
}
