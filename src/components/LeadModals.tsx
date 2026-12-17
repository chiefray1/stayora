import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  BadgePercent,
  Building2,
  CalendarDays,
  CheckCircle2,
  Eye,
  EyeOff,
  Mail,
  MailCheck,
  Phone,
  PlugZap,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unplug,
  UserPlus,
  Users,
} from "lucide-react";
import { useStore, type EmailCampaignInput } from "../lib/store";
import { useTenant } from "../lib/tenants";
import { naira, prettyDate, timeAgo, todayISO } from "../lib/format";
import {
  AUDIENCES,
  EMAIL_DAILY_LIMITS,
  EMAIL_PROVIDERS,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_STATUS_LABEL,
  audienceTargets,
  campaignChecks,
  emailCampaignStats,
  emailProvider,
  isValidEmail,
  personalize,
  validateEmailAccountInput,
  type EmailAccountInput,
} from "../lib/leads";
import type {
  EmailCampaign,
  EmailProviderId,
  EmailTemplate,
  Lead,
  LeadCaptureFields,
  LeadCaptureForm,
  LeadSource,
  LeadStatus,
} from "../lib/types";
import {
  Avatar,
  Button,
  Field,
  Input,
  Modal,
  Progress,
  Select,
  StatusPill,
  Textarea,
  buttonClass,
  cn,
} from "./ui";

/* ------------------------------------------------------------------ *
 * Add lead
 * ------------------------------------------------------------------ */

export function AddLeadModal({ onClose, flash }: { onClose: () => void; flash: (message: string) => void }) {
  const { addLead } = useStore();
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    company: "",
    interest: "",
    source: "Manual" as LeadSource,
    value: "",
    travelDate: "",
    guests: "",
    status: "new" as LeadStatus,
    notes: "",
  });
  const [error, setError] = useState("");

  const update = (key: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (error) setError("");
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (form.name.trim().length < 2) {
      setError("Enter the lead's full name.");
      return;
    }
    if (!isValidEmail(form.email)) {
      setError("Enter a valid email address.");
      return;
    }
    addLead({
      name: form.name,
      email: form.email,
      phone: form.phone,
      company: form.company,
      interest: form.interest || "General enquiry",
      source: form.source,
      value: Number(form.value) || 0,
      travelDate: form.travelDate || undefined,
      guests: Number(form.guests) > 0 ? Number(form.guests) : undefined,
      notes: form.notes,
      status: form.status,
      actor: "Reservations",
    });
    flash(`Lead ${form.name.trim()} added to the pipeline`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Add a lead"
      description="Log a phone enquiry, walk-in or referral so the team can follow up."
      width="lg"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-lead-form">
            <UserPlus className="size-4" /> Add lead
          </Button>
        </>
      }
    >
      <form id="add-lead-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <Field label="Full name *">
          <Input value={form.name} onChange={(e) => update("name", e.target.value)} placeholder="e.g. Tolu Ogundipe" />
        </Field>
        <Field label="Email address *">
          <Input
            type="email"
            value={form.email}
            onChange={(e) => update("email", e.target.value)}
            placeholder="name@example.com"
          />
        </Field>
        <Field label="Phone / WhatsApp">
          <Input value={form.phone} onChange={(e) => update("phone", e.target.value)} placeholder="0803 555 0170" />
        </Field>
        <Field label="Company / group">
          <Input
            value={form.company}
            onChange={(e) => update("company", e.target.value)}
            placeholder="Optional"
          />
        </Field>
        <Field label="What are they interested in?" className="sm:col-span-2">
          <Input
            value={form.interest}
            onChange={(e) => update("interest", e.target.value)}
            placeholder="e.g. Weekend escape · Deluxe room"
          />
        </Field>
        <Field label="Source">
          <Select value={form.source} onChange={(e) => update("source", e.target.value)}>
            {LEAD_SOURCES.map((source) => (
              <option key={source} value={source}>
                {source}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status">
          <Select value={form.status} onChange={(e) => update("status", e.target.value)}>
            {LEAD_STATUSES.map((status) => (
              <option key={status} value={status}>
                {LEAD_STATUS_LABEL[status]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Estimated booking value (₦)">
          <Input
            type="number"
            min={0}
            step={1000}
            value={form.value}
            onChange={(e) => update("value", e.target.value)}
            placeholder="e.g. 480000"
          />
        </Field>
        <Field label="Preferred travel date">
          <Input type="date" value={form.travelDate} onChange={(e) => update("travelDate", e.target.value)} />
        </Field>
        <Field label="Guests">
          <Input
            type="number"
            min={1}
            value={form.guests}
            onChange={(e) => update("guests", e.target.value)}
            placeholder="2"
          />
        </Field>
        <Field label="Notes" className="sm:col-span-2">
          <Textarea
            value={form.notes}
            onChange={(e) => update("notes", e.target.value)}
            placeholder="Requirements, dates, budget, next step…"
          />
        </Field>
        {error && (
          <p
            role="alert"
            className="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ *
 * Lead detail
 * ------------------------------------------------------------------ */

export function LeadDetailModal({
  lead,
  onClose,
  flash,
}: {
  lead: Lead;
  onClose: () => void;
  flash: (message: string) => void;
}) {
  const { db, setLeadStatus, addLeadNote, convertLeadToGuest } = useStore();
  const [note, setNote] = useState("");
  const timeline = useMemo(
    () => [...lead.activities].sort((a, b) => b.at.localeCompare(a.at)),
    [lead.activities],
  );
  const guest = lead.convertedGuestId
    ? db.guests.find((entry) => entry.id === lead.convertedGuestId)
    : db.guests.find((entry) => entry.email.toLowerCase() === lead.email.toLowerCase());

  const logNote = (event: React.FormEvent) => {
    event.preventDefault();
    const text = note.trim();
    if (!text) return;
    addLeadNote(lead.id, text);
    setNote("");
    flash("Activity logged on the lead");
  };

  const convert = () => {
    const wasConverted = lead.status === "converted";
    const result = convertLeadToGuest(lead.id);
    if (!result) return;
    flash(
      wasConverted
        ? `${lead.name} is already linked to guest ${result.name}`
        : `${lead.name} converted into a guest profile`,
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={lead.name}
      description={`${lead.interest} · ${lead.source}`}
      width="lg"
    >
      <div className="grid gap-5 lg:grid-cols-[1.55fr_1fr]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={lead.status} />
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 px-2.5 py-0.5 text-[11px] font-semibold text-foreground">
              <Sparkles className="size-3 text-gold" /> Score {lead.score}/100
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-white px-2.5 py-0.5 text-[11px] font-semibold">
              {naira(lead.value)} est.
            </span>
            {lead.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gold"
              >
                #{tag}
              </span>
            ))}
          </div>

          <div className="grid gap-2.5 rounded-xl border border-border bg-muted/20 p-3.5 text-xs sm:grid-cols-2">
            <div className="flex items-start gap-2">
              <Mail className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Email</p>
                <a href={`mailto:${lead.email}`} className="block truncate font-medium hover:text-gold">
                  {lead.email}
                </a>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Phone className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Phone</p>
                <p className="font-medium">{lead.phone || "—"}</p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Building2 className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Company</p>
                <p className="font-medium">{lead.company || "—"}</p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <CalendarDays className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Travel date</p>
                <p className="font-medium">{lead.travelDate ? prettyDate(lead.travelDate) : "Flexible"}</p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Users className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Guests</p>
                <p className="font-medium">{lead.guests ? `${lead.guests} guest${lead.guests === 1 ? "" : "s"}` : "—"}</p>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Sparkles className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Captured</p>
                <p className="font-medium">{prettyDate(lead.createdAt)}</p>
              </div>
            </div>
          </div>

          {lead.notes && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-900">
              <p className="font-semibold">Notes</p>
              <p className="mt-1">{lead.notes}</p>
            </div>
          )}

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Activity</p>
            <div className="space-y-2.5">
              {timeline.map((entry) => (
                <div key={entry.id} className="flex items-start gap-2.5 text-xs">
                  <span className="mt-1 size-2 shrink-0 rounded-full bg-primary" />
                  <div className="min-w-0 flex-1 rounded-lg border border-border bg-white px-3 py-2">
                    <p className="text-foreground">{entry.text}</p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      {entry.author} · {timeAgo(entry.at)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={logNote} className="mt-3 flex items-end gap-2">
              <Field label="Log a call, email or note" className="flex-1">
                <Input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Called — confirmed 2 nights, sending rate sheet"
                />
              </Field>
              <Button type="submit" variant="outline" disabled={!note.trim()}>
                Log activity
              </Button>
            </form>
          </div>
        </div>

        <div className="space-y-3">
          <div className="rounded-xl border border-border bg-white p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Pipeline status
            </p>
            <Select
              aria-label="Lead status"
              className="mt-2"
              value={lead.status}
              onChange={(event) => setLeadStatus(lead.id, event.target.value as LeadStatus)}
            >
              {LEAD_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {LEAD_STATUS_LABEL[status]}
                </option>
              ))}
            </Select>
            <div className="mt-3">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Intent score</span>
                <span className="font-semibold text-foreground">{lead.score}/100</span>
              </div>
              <div className="mt-1.5">
                <Progress value={lead.score} tone={lead.score >= 70 ? "green" : lead.score >= 45 ? "gold" : "red"} />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {lead.status !== "contacted" && lead.status !== "converted" && (
                <Button
                  size="sm"
                  variant="soft"
                  onClick={() => {
                    setLeadStatus(lead.id, "contacted");
                    flash(`${lead.name} marked as contacted`);
                  }}
                >
                  Mark contacted
                </Button>
              )}
              {lead.status !== "qualified" && lead.status !== "converted" && (
                <Button
                  size="sm"
                  variant="soft"
                  onClick={() => {
                    setLeadStatus(lead.id, "qualified");
                    flash(`${lead.name} marked as qualified`);
                  }}
                >
                  Mark qualified
                </Button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-white p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Guest profile
            </p>
            {lead.status === "converted" && guest ? (
              <div className="mt-2 space-y-2 text-xs">
                <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  <span>
                    Converted to guest <strong>{guest.name}</strong>. Their profile now powers future stays and
                    campaigns.
                  </span>
                </p>
                <Link
                  to="/guests"
                  onClick={onClose}
                  className={cn(buttonClass("outline", "sm"), "w-full")}
                >
                  Open guest profiles <ArrowRight className="size-3.5" />
                </Link>
              </div>
            ) : (
              <>
                <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  Turn this qualified enquiry into a guest profile so front desk can attach reservations and
                  loyalty points.
                </p>
                <Button className="mt-3 w-full" onClick={convert}>
                  <UserPlus className="size-4" /> Convert to guest
                </Button>
              </>
            )}
            {lead.status !== "converted" && lead.status !== "lost" && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-1.5 w-full text-muted-foreground"
                onClick={() => {
                  setLeadStatus(lead.id, "lost");
                  flash(`${lead.name} marked as lost`);
                }}
              >
                Mark as lost
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ *
 * Capture page form
 * ------------------------------------------------------------------ */

export function CaptureFormModal({
  form,
  onClose,
  flash,
}: {
  form?: LeadCaptureForm | null;
  onClose: () => void;
  flash: (message: string) => void;
}) {
  const { db, addLeadForm, updateLeadForm, deleteLeadForm } = useStore();
  const { currentTenant } = useTenant();
  const [values, setValues] = useState({
    name: form?.name ?? "",
    headline: form?.headline ?? "",
    offer: form?.offer ?? "",
    description: form?.description ?? "",
    ctaLabel: form?.ctaLabel ?? "Send my enquiry",
    thankYou: form?.thankYou ?? "Thank you — our reservations team will be in touch shortly.",
    status: form?.status ?? ("live" as LeadCaptureForm["status"]),
  });
  const [fields, setFields] = useState<LeadCaptureFields>(
    form?.fields ?? { email: true, phone: true, company: false, travelDate: true, message: true },
  );
  const [error, setError] = useState("");

  const update = (key: keyof typeof values, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    if (error) setError("");
  };
  const toggleField = (key: Exclude<keyof LeadCaptureFields, "email">) =>
    setFields((prev) => ({ ...prev, [key]: !prev[key] }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (values.name.trim().length < 3) {
      setError("Give this capture page a name, e.g. “Weekend escape offer”.");
      return;
    }
    if (values.headline.trim().length < 8) {
      setError("Add a headline guests will see at the top of the page.");
      return;
    }
    const payload = {
      name: values.name.trim(),
      headline: values.headline.trim(),
      offer: values.offer.trim(),
      description: values.description.trim() || "Tell us a little about your plans and our team will be in touch.",
      ctaLabel: values.ctaLabel.trim() || "Send my enquiry",
      thankYou: values.thankYou.trim() || "Thank you — our reservations team will be in touch shortly.",
      fields: { ...fields, email: true },
      status: values.status,
    };
    if (form) {
      updateLeadForm(form.id, payload);
      flash(`Capture page “${payload.name}” updated`);
    } else {
      addLeadForm(payload);
      flash(`Capture page “${payload.name}” is live`);
    }
    onClose();
  };

  const remove = () => {
    if (!form) return;
    deleteLeadForm(form.id);
    flash(`Capture page “${form.name}” deleted`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={form ? "Edit capture page" : "New capture page"}
      description="Publish a shareable page that turns interest into enquiries straight into your pipeline."
      width="lg"
      footer={
        <>
          {form && (
            <Button type="button" variant="ghost" className="mr-auto text-rose-600" onClick={remove}>
              Delete page
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="capture-form">
            {form ? "Save changes" : "Publish capture page"}
          </Button>
        </>
      }
    >
      <form id="capture-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <Field label="Page name *" hint="Internal label shown in your dashboard and on the page.">
          <Input
            value={values.name}
            onChange={(e) => update("name", e.target.value)}
            placeholder="Weekend escape offer"
          />
        </Field>
        <Field label="Offer / incentive" hint="What the guest gets for enquiring.">
          <Input
            value={values.offer}
            onChange={(e) => update("offer", e.target.value)}
            placeholder="15% off a two-night stay + late checkout"
          />
        </Field>
        <Field label="Headline *" className="sm:col-span-2">
          <Input
            value={values.headline}
            onChange={(e) => update("headline", e.target.value)}
            placeholder={`e.g. Unwind this weekend at ${currentTenant.name}`}
          />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea
            value={values.description}
            onChange={(e) => update("description", e.target.value)}
            placeholder="Two nights of slow mornings, poolside afternoons and a late checkout on us…"
          />
        </Field>
        <Field label="Button label">
          <Input
            value={values.ctaLabel}
            onChange={(e) => update("ctaLabel", e.target.value)}
            placeholder="Claim this offer"
          />
        </Field>
        <Field label="Page status">
          <Select value={values.status} onChange={(e) => update("status", e.target.value)}>
            <option value="live">Live — accepting enquiries</option>
            <option value="paused">Paused — show closed message</option>
          </Select>
        </Field>
        <Field label="Thank-you message" className="sm:col-span-2" hint="Shown to the guest after they submit the form.">
          <Textarea
            value={values.thankYou}
            onChange={(e) => update("thankYou", e.target.value)}
            placeholder="Thank you — our reservations team will email you within 2 hours."
          />
        </Field>
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-xs font-semibold text-foreground/80">Fields the guest fills in</p>
          <p className="mb-2 text-[11px] text-muted-foreground">Name and email are always required.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
              <input type="checkbox" checked disabled className="size-4 accent-primary" />
              <span className="font-medium">Full name</span>
              <span className="ml-auto text-[10px] text-muted-foreground">Required</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
              <input type="checkbox" checked disabled className="size-4 accent-primary" />
              <span className="font-medium">Email address</span>
              <span className="ml-auto text-[10px] text-muted-foreground">Required</span>
            </label>
            {(
              [
                ["phone", "Phone / WhatsApp"],
                ["company", "Company / organisation"],
                ["travelDate", "Preferred travel date"],
                ["message", "Message / special requests"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-xs transition hover:border-primary/40"
              >
                <input
                  type="checkbox"
                  checked={fields[key]}
                  onChange={() => toggleField(key)}
                  className="size-4 accent-primary"
                />
                <span className="font-medium">{label}</span>
              </label>
            ))}
          </div>
        </div>
        {error && (
          <p
            role="alert"
            className="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ *
 * Email sender account
 * ------------------------------------------------------------------ */

export function EmailAccountModal({
  onClose,
  flash,
}: {
  onClose: () => void;
  flash: (message: string) => void;
}) {
  const { db, connectEmailAccount, disconnectEmailAccount, verifyEmailAccount } = useStore();
  const account = db.emailAccount;
  const connected = account?.status === "connected";
  const [provider, setProvider] = useState<EmailProviderId>(account?.provider ?? "Gmail");
  const [email, setEmail] = useState(account?.email ?? "");
  const [senderName, setSenderName] = useState(account?.senderName ?? "");
  const [replyTo, setReplyTo] = useState(account?.replyTo ?? "");
  const [secret, setSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [customHost, setCustomHost] = useState(account?.provider === "Custom SMTP" ? account.host : "");
  const [customPort, setCustomPort] = useState(account?.provider === "Custom SMTP" ? String(account.port) : "587");
  const [username, setUsername] = useState(account?.provider === "Custom SMTP" ? account.username : "");
  const [dailyLimit, setDailyLimit] = useState(String(account?.dailyLimit ?? 250));
  const [signature, setSignature] = useState(account?.signature ?? "");
  const [footerAddress, setFooterAddress] = useState(account?.footerAddress ?? "");
  const [error, setError] = useState("");

  const preset = emailProvider(provider);
  const isCustom = provider === "Custom SMTP";
  const limitOptions = EMAIL_DAILY_LIMITS.map((limit) => String(limit));
  if (!limitOptions.includes(dailyLimit)) limitOptions.push(dailyLimit);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    const input: EmailAccountInput = {
      provider,
      email,
      senderName,
      replyTo,
      secret,
      host: isCustom ? customHost : undefined,
      port: isCustom ? Number(customPort) : undefined,
      username: isCustom ? username : undefined,
      dailyLimit: Number(dailyLimit),
      signature,
      footerAddress,
    };
    const problem = validateEmailAccountInput(input);
    if (problem) {
      setError(problem);
      return;
    }
    connectEmailAccount(input);
    flash(`Sender email ${email.trim().toLowerCase()} connected and verified`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Hotel sender email"
      description="Connect the mailbox promotional campaigns should be sent from."
      width="lg"
    >
      {account && (
        <div
          className={cn(
            "mb-4 rounded-xl border p-3.5",
            connected ? "border-emerald-200 bg-emerald-50/60" : "border-amber-200 bg-amber-50/70",
          )}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-lg",
                  connected ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700",
                )}
              >
                {connected ? <MailCheck className="size-4" /> : <ShieldAlert className="size-4" />}
              </span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {account.senderName}{" "}
                  <span className="text-xs font-normal text-muted-foreground">· {account.email}</span>
                  <StatusPill status={account.status} />
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {account.provider} · {account.host}:{account.port} · {account.maskedSecret}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {connected
                    ? `Verified ${timeAgo(account.lastVerifiedAt ?? account.connectedAt)} · ${account.dailyLimit} sends/day`
                    : "Disconnected — reconnect below to resume sending campaigns."}
                </p>
              </div>
            </div>
            {connected && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    verifyEmailAccount();
                    flash("Connection verified — ready to send");
                  }}
                >
                  <RefreshCw className="size-3.5" /> Verify connection
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600"
                  onClick={() => {
                    disconnectEmailAccount();
                    flash("Sender email disconnected");
                    onClose();
                  }}
                >
                  <Unplug className="size-3.5" /> Disconnect
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        <Field label="Email provider *" className="sm:col-span-2">
          <Select
            value={provider}
            onChange={(event) => {
              setProvider(event.target.value as EmailProviderId);
              setError("");
            }}
          >
            {EMAIL_PROVIDERS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
        </Field>

        <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50/70 p-3 text-[11px] leading-relaxed text-sky-900 sm:col-span-2">
          <PlugZap className="mt-0.5 size-3.5 shrink-0" />
          <div>
            <p>{preset.hint}</p>
            <p className="mt-1 font-semibold">
              Server: {isCustom ? "your own SMTP host" : `${preset.host} · port ${preset.port}`}
            </p>
          </div>
        </div>

        <Field label="Sender email address *">
          <Input
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError("");
            }}
            placeholder="reservations@yourhotel.com"
            autoComplete="email"
          />
        </Field>
        <Field label="Sender name *" hint="Shown in the guest's inbox.">
          <Input
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            placeholder="e.g. Zuri House Reservations"
          />
        </Field>
        <Field label="Reply-to address" hint="Leave blank to use the sender address.">
          <Input
            type="email"
            value={replyTo}
            onChange={(e) => setReplyTo(e.target.value)}
            placeholder="reservations@yourhotel.com"
          />
        </Field>
        <Field label="App password *" hint="Use an app-specific password, never your login password.">
          <div className="relative">
            <Input
              type={showSecret ? "text" : "password"}
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value);
                if (error) setError("");
              }}
              placeholder="16-character app password"
              className="pr-16"
              autoComplete="new-password"
            />
            <button
              type="button"
              onClick={() => setShowSecret((value) => !value)}
              className="absolute right-2 top-1/2 inline-flex -translate-y-1/2 items-center gap-1 rounded px-1.5 py-1 text-[10px] font-semibold text-muted-foreground hover:text-foreground"
            >
              {showSecret ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              {showSecret ? "Hide" : "Show"}
            </button>
          </div>
        </Field>

        {isCustom && (
          <>
            <Field label="SMTP host *">
              <Input
                value={customHost}
                onChange={(e) => setCustomHost(e.target.value)}
                placeholder="mail.yourhotel.com"
              />
            </Field>
            <Field label="SMTP port *">
              <Input
                type="number"
                min={1}
                max={65535}
                value={customPort}
                onChange={(e) => setCustomPort(e.target.value)}
                placeholder="587"
              />
            </Field>
            <Field label="SMTP username *">
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="reservations@yourhotel.com"
              />
            </Field>
          </>
        )}

        <Field label="Daily send limit">
          <Select value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)}>
            {limitOptions.map((limit) => (
              <option key={limit} value={limit}>
                {Number(limit).toLocaleString("en-NG")} emails per day
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Footer address" hint="Shown at the bottom of every campaign.">
          <Input
            value={footerAddress}
            onChange={(e) => setFooterAddress(e.target.value)}
            placeholder="12 Adeola Odeku Street, Victoria Island, Lagos"
          />
        </Field>
        <Field label="Email signature" className="sm:col-span-2">
          <Textarea
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
            placeholder={"Warm regards,\nReservations Team"}
          />
        </Field>

        {error && (
          <p
            role="alert"
            className="sm:col-span-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">
            <ShieldCheck className="size-4" /> {connected ? "Save & verify" : "Connect email"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ *
 * Campaign composer
 * ------------------------------------------------------------------ */

export function CampaignComposer({
  campaign,
  template,
  onClose,
  flash,
}: {
  campaign: EmailCampaign | null;
  template: EmailTemplate | null;
  onClose: () => void;
  flash: (message: string) => void;
}) {
  const { db, saveEmailCampaign, sendEmailCampaign, sendNewEmailCampaign } = useStore();
  const { currentTenant } = useTenant();
  const account = db.emailAccount;
  const connected = account?.status === "connected";
  const editingId = campaign?.id;

  const [name, setName] = useState(campaign?.name ?? template?.name ?? "");
  const [subject, setSubject] = useState(campaign?.subject ?? template?.subject ?? "");
  const [preheader, setPreheader] = useState(campaign?.preheader ?? template?.preheader ?? "");
  const [heading, setHeading] = useState(campaign?.heading ?? template?.heading ?? "");
  const [body, setBody] = useState(campaign?.body ?? template?.body ?? "");
  const [ctaLabel, setCtaLabel] = useState(campaign?.ctaLabel ?? template?.ctaLabel ?? "Book your stay");
  const [ctaUrl, setCtaUrl] = useState(campaign?.ctaUrl ?? template?.ctaUrl ?? "https://book.stayora.app");
  const [offerCode, setOfferCode] = useState(campaign?.offerCode ?? template?.offerCode ?? "");
  const [audience, setAudience] = useState(campaign?.audience ?? "all-leads");
  const [scheduledDate, setScheduledDate] = useState(campaign?.scheduledFor?.slice(0, 10) ?? "");
  const [templateId, setTemplateId] = useState(template?.id ?? "");
  const [error, setError] = useState("");

  const hotelName = currentTenant.name;
  const city = currentTenant.city;
  const audienceSize = useMemo(
    () => audienceTargets(audience, db.leads, db.guests).length,
    [audience, db.leads, db.guests],
  );
  const audienceOption = AUDIENCES.find((item) => item.id === audience) ?? AUDIENCES[0];
  const checks = useMemo(
    () => [
      { label: "Campaign has an internal name", ok: name.trim().length >= 2 },
      { label: "Hotel sender email is connected", ok: connected },
      ...campaignChecks({ subject, preheader, heading, body, ctaLabel, ctaUrl, audienceSize }),
    ],
    [name, connected, subject, preheader, heading, body, ctaLabel, ctaUrl, audienceSize],
  );
  const allOk = checks.every((check) => check.ok);

  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const tpl = db.emailTemplates.find((entry) => entry.id === id);
    if (!tpl) return;
    setSubject(tpl.subject);
    setPreheader(tpl.preheader);
    setHeading(tpl.heading);
    setBody(tpl.body);
    setCtaLabel(tpl.ctaLabel);
    setCtaUrl(tpl.ctaUrl);
    setOfferCode(tpl.offerCode ?? "");
    if (!name.trim()) setName(tpl.name);
    if (error) setError("");
  };

  const buildInput = (overrides: Partial<EmailCampaignInput> = {}): EmailCampaignInput => ({
    name,
    subject,
    preheader,
    heading,
    body,
    ctaLabel,
    ctaUrl,
    offerCode,
    audience,
    scheduledFor: scheduledDate ? new Date(`${scheduledDate}T09:00:00`).toISOString() : undefined,
    ...overrides,
  });

  const handleSave = () => {
    setError("");
    if (name.trim().length < 2) {
      setError("Give this campaign an internal name before saving.");
      return;
    }
    saveEmailCampaign(buildInput(), editingId);
    flash(
      scheduledDate
        ? `Campaign scheduled for ${prettyDate(scheduledDate)}`
        : editingId
          ? "Campaign draft updated"
          : "Campaign saved as draft",
    );
    onClose();
  };

  const handleSend = () => {
    setError("");
    if (name.trim().length < 2) {
      setError("Give this campaign an internal name before sending.");
      return;
    }
    if (!connected) {
      setError("Connect your hotel email address before sending campaigns.");
      return;
    }
    const failed = checks.find((check) => !check.ok);
    if (failed) {
      setError(`Before sending: ${failed.label.toLowerCase()}.`);
      return;
    }
    const input = buildInput({ scheduledFor: undefined });
    const result = editingId ? sendEmailCampaign(editingId, input) : sendNewEmailCampaign(input);
    if (!result.ok) {
      setError(result.error ?? "Unable to send campaign right now.");
      return;
    }
    flash(`Campaign sent to ${result.count} recipient${result.count === 1 ? "" : "s"}`);
    onClose();
  };

  const previewBody = personalize(body, hotelName, city)
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const previewSubject = personalize(subject, hotelName, city);
  const previewPreheader = personalize(preheader, hotelName, city);
  const previewHeading = personalize(heading, hotelName, city);
  const previewCta = personalize(ctaLabel, hotelName, city) || "Book your stay";
  const signature = account?.signature?.trim() || `Warm regards,\n${hotelName} Reservations`;
  const footer = account?.footerAddress?.trim() || `${hotelName}, ${city}`;

  return (
    <Modal
      open
      onClose={onClose}
      title={editingId ? "Edit email campaign" : "New email campaign"}
      description="Write once, preview exactly what guests receive, then send from your hotel mailbox."
      width="xl"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="outline" onClick={handleSave}>
            {scheduledDate ? "Schedule campaign" : "Save draft"}
          </Button>
          <Button type="button" onClick={handleSend} disabled={!allOk}>
            <Send className="size-4" /> Send now
          </Button>
        </>
      }
    >
      {!connected && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>
            No sender email is connected yet. You can still save this campaign as a draft — connect your hotel
            email from the <strong>Email sender</strong> card before sending.
          </span>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1.05fr_1fr]">
        {/* Builder */}
        <div className="space-y-3.5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Campaign name *" hint="Internal only.">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. December getaway offer"
              />
            </Field>
            <Field label="Start from a template">
              <Select value={templateId} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">Blank campaign</option>
                {db.emailTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    {tpl.name} · {tpl.category}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field
            label="Subject line *"
            hint={`${subject.trim().length} characters · aim for 20–70. Use {hotel} and {city} to personalise.`}
          >
            <Input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="A little getaway is waiting at {hotel}"
            />
          </Field>

          <Field label="Preview text" hint="The snippet inboxes show next to the subject.">
            <Input
              value={preheader}
              onChange={(e) => setPreheader(e.target.value)}
              placeholder="Save on your next direct booking — limited rooms."
            />
          </Field>

          <Field label="Headline in the email *">
            <Input
              value={heading}
              onChange={(e) => setHeading(e.target.value)}
              placeholder="Your next escape, with a little extra"
            />
          </Field>

          <Field label="Email body *" hint="Separate paragraphs with a blank line. Variables: {hotel}, {city}.">
            <Textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="min-h-36"
              placeholder={`Whether it's a weekend reset or a midweek escape, {hotel} is ready when you are.\n\nBook direct with us this week and enjoy our best available rate.`}
            />
          </Field>

          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Call-to-action label *">
              <Input value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} placeholder="Book your stay" />
            </Field>
            <Field label="Call-to-action link *">
              <Input
                value={ctaUrl}
                onChange={(e) => setCtaUrl(e.target.value)}
                placeholder="https://book.yourhotel.com"
              />
            </Field>
            <Field label="Offer code" hint="Optional — shown in a dashed box in the email.">
              <Input value={offerCode} onChange={(e) => setOfferCode(e.target.value)} placeholder="STAY15" />
            </Field>
            <Field label="Schedule for" hint="Leave blank to keep as a draft.">
              <Input
                type="date"
                min={todayISO()}
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
              />
            </Field>
          </div>

          <Field label="Audience">
            <Select
              value={audience}
              onChange={(e) => {
                setAudience(e.target.value as typeof audience);
                if (error) setError("");
              }}
            >
              {AUDIENCES.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label} ({audienceTargets(option.id, db.leads, db.guests).length})
                </option>
              ))}
            </Select>
          </Field>
          <p className="-mt-2 text-[11px] text-muted-foreground">
            {audienceOption.description} · <strong className="text-foreground">{audienceSize}</strong>{" "}
            recipient{audienceSize === 1 ? "" : "s"} will receive this campaign.
          </p>
        </div>

        {/* Preview + checks */}
        <div className="space-y-4">
          <div className="overflow-hidden rounded-xl border border-border bg-muted/30 p-2.5">
            <div className="mb-2 flex items-center justify-between px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              <span>Live preview</span>
              <span className="normal-case tracking-normal">
                From: {account?.status === "connected" ? `${account.senderName} <${account.email}>` : "No sender connected"}
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-border bg-white shadow-sm">
              <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-500">
                <p className="truncate font-semibold text-slate-800">
                  {previewSubject || "Your subject line will appear here"}
                </p>
                <p className="truncate">{previewPreheader || "Preview text appears here"}</p>
              </div>
              <div className="px-5 py-5">
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#0f766e]">
                  {hotelName} · {city}
                </p>
                <h3 className="mt-2 font-display text-xl font-semibold leading-snug text-[#0b1f33]">
                  {previewHeading || "Your headline appears here"}
                </h3>
                <div className="mt-3 space-y-2.5 text-[13px] leading-relaxed text-slate-600">
                  {previewBody.length > 0 ? (
                    previewBody.map((paragraph, index) => <p key={index}>{paragraph}</p>)
                  ) : (
                    <p className="text-slate-400">Your email story appears here as you type…</p>
                  )}
                </div>
                {offerCode.trim() && (
                  <div className="mt-4 rounded-lg border border-dashed border-[#0f766e]/40 bg-[#0f766e]/5 px-3 py-2.5 text-center">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#0f766e]">
                      Your offer code
                    </p>
                    <p className="mt-0.5 font-display text-lg font-semibold tracking-wider text-[#0b1f33]">
                      {offerCode.trim().toUpperCase()}
                    </p>
                  </div>
                )}
                <div className="mt-4">
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-4 py-2.5 text-xs font-semibold text-white">
                    {previewCta} <ArrowRight className="size-3.5" />
                  </span>
                </div>
                <div className="mt-5 border-t border-slate-100 pt-3 text-[11px] leading-relaxed text-slate-500">
                  {signature.split("\n").map((line, index) => (
                    <p key={index}>{line}</p>
                  ))}
                </div>
              </div>
              <div className="border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-[10px] leading-relaxed text-slate-400">
                {footer} · You&apos;re receiving this because you enquired with {hotelName}. Unsubscribe anytime.
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-white p-3.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Pre-send checklist
            </p>
            <ul className="mt-2 space-y-1.5">
              {checks.map((check) => (
                <li
                  key={check.label}
                  className={cn(
                    "flex items-start gap-2 text-xs",
                    check.ok ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {check.ok ? (
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                  )}
                  {check.label}
                </li>
              ))}
            </ul>
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ *
 * Campaign report
 * ------------------------------------------------------------------ */

export function CampaignReportModal({
  campaign,
  onClose,
}: {
  campaign: EmailCampaign;
  onClose: () => void;
}) {
  const { currentTenant } = useTenant();
  const stats = emailCampaignStats(campaign);
  const cards = [
    { label: "Recipients", value: String(stats.total), hint: campaign.status === "sent" ? "Sent" : campaign.status },
    { label: "Delivered", value: String(stats.delivered), hint: `${100 - stats.bounceRate}% of total` },
    { label: "Opened", value: `${stats.openRate}%`, hint: `${stats.opened} open${stats.opened === 1 ? "" : "s"}` },
    { label: "Clicked", value: `${stats.clickRate}%`, hint: `${stats.clicked} click${stats.clicked === 1 ? "" : "s"}` },
    { label: "Bounced", value: String(stats.bounced), hint: `${stats.bounceRate}% bounce rate` },
  ];

  return (
    <Modal
      open
      onClose={onClose}
      title={campaign.name}
      description={`${personalize(campaign.subject, currentTenant.name, currentTenant.city)} · ${campaign.recipients.length} recipients`}
      width="lg"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        {cards.map((card) => (
          <div key={card.label} className="rounded-lg border border-border bg-muted/20 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{card.label}</p>
            <p className="mt-1 font-display text-xl font-semibold leading-none">{card.value}</p>
            <p className="mt-1 text-[10px] text-muted-foreground">{card.hint}</p>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-2 rounded-xl border border-border bg-white p-3.5 text-xs sm:grid-cols-2">
        <p>
          <span className="text-muted-foreground">Audience:</span>{" "}
          <span className="font-medium">{AUDIENCES.find((item) => item.id === campaign.audience)?.label ?? campaign.audience}</span>
        </p>
        <p>
          <span className="text-muted-foreground">Sent:</span>{" "}
          <span className="font-medium">{campaign.sentAt ? prettyDate(campaign.sentAt) : "Not sent yet"}</span>
        </p>
        <p>
          <span className="text-muted-foreground">From:</span>{" "}
          <span className="font-medium">
            {campaign.fromName && campaign.fromEmail ? `${campaign.fromName} <${campaign.fromEmail}>` : "—"}
          </span>
        </p>
        <p>
          <span className="text-muted-foreground">Offer code:</span>{" "}
          <span className="font-medium">{campaign.offerCode || "—"}</span>
        </p>
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recipients</p>
        {campaign.recipients.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
            No recipients yet. This campaign will reach its audience when sent.
          </p>
        ) : (
          <div className="max-h-64 overflow-y-auto rounded-xl border border-border">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-muted/70 text-[10px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-semibold">Recipient</th>
                  <th className="px-3 py-2 font-semibold">Email</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {campaign.recipients.slice(0, 60).map((recipient, index) => (
                  <tr key={`${recipient.email}-${index}`} className="bg-white">
                    <td className="px-3 py-2">
                      <span className="flex items-center gap-2">
                        <Avatar name={recipient.name} size="sm" />
                        <span className="font-medium">{recipient.name}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{recipient.email}</td>
                    <td className="px-3 py-2">
                      <StatusPill status={recipient.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {campaign.recipients.length > 60 && (
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            Showing the first 60 of {campaign.recipients.length} recipients.
          </p>
        )}
      </div>
    </Modal>
  );
}
