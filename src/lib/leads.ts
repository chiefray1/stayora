/**
 * Lead generator domain logic: lead scoring, capture pages, audience segments,
 * email connection validation and campaign delivery simulation.
 *
 * Pure TypeScript (no React) so the same rules can run in the browser and in
 * tests. All persistence lives in the workspace store.
 */

import type {
  EmailAccount,
  EmailCampaign,
  EmailCampaignStatus,
  EmailProviderId,
  EmailRecipient,
  EmailTemplate,
  Guest,
  Lead,
  LeadActivity,
  LeadAudienceId,
  LeadCaptureForm,
  LeadSource,
  LeadStatus,
} from "./types";
import { addDays, todayISO, uid } from "./format";

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

export const LEAD_STATUSES: LeadStatus[] = ["new", "contacted", "qualified", "converted", "lost"];

export const LEAD_STATUS_LABEL: Record<LeadStatus, string> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  converted: "Converted",
  lost: "Lost",
};

export const LEAD_SOURCES: LeadSource[] = [
  "Lead capture page",
  "Booking engine",
  "Website form",
  "Walk-in / QR",
  "Phone enquiry",
  "Referral",
  "Social media",
  "Corporate outreach",
  "Manual",
];

export interface LeadAudienceOption {
  id: LeadAudienceId;
  label: string;
  description: string;
}

export const AUDIENCES: LeadAudienceOption[] = [
  { id: "all-leads", label: "All open leads", description: "Every lead except lost and converted" },
  { id: "new-leads", label: "New leads", description: "Captured but not yet contacted" },
  { id: "contacted-qualified", label: "Contacted & qualified", description: "Warm pipeline leads" },
  { id: "qualified-leads", label: "Qualified leads", description: "High-intent, ready to book" },
  { id: "capture-page", label: "Capture page enquiries", description: "Leads from your capture pages" },
  { id: "past-guests", label: "Past guests", description: "Guests who have stayed before" },
  { id: "vip-guests", label: "VIP guests (Gold & Platinum)", description: "Highest-value guests" },
];

export const audienceLabel = (id: LeadAudienceId): string =>
  AUDIENCES.find((audience) => audience.id === id)?.label ?? id;

export interface EmailProviderPreset {
  id: EmailProviderId;
  label: string;
  host: string;
  port: number;
  hint: string;
}

export const EMAIL_PROVIDERS: EmailProviderPreset[] = [
  {
    id: "Gmail",
    label: "Gmail / Google Workspace",
    host: "smtp.gmail.com",
    port: 587,
    hint: "Turn on 2-step verification, then create a Google app password for Stayora.",
  },
  {
    id: "Outlook",
    label: "Outlook / Microsoft 365",
    host: "smtp.office365.com",
    port: 587,
    hint: "Use an app password, or enable SMTP AUTH for your Microsoft 365 mailbox.",
  },
  {
    id: "Zoho Mail",
    label: "Zoho Mail",
    host: "smtp.zoho.com",
    port: 465,
    hint: "Enable IMAP/SMTP in Zoho Mail settings and generate an app-specific password.",
  },
  {
    id: "Yahoo Mail",
    label: "Yahoo Mail",
    host: "smtp.mail.yahoo.com",
    port: 465,
    hint: "Generate an app password in Yahoo Account Security.",
  },
  {
    id: "Custom SMTP",
    label: "Custom SMTP",
    host: "",
    port: 587,
    hint: "Works with any mailbox or your own mail server. Enter the SMTP host, port and username.",
  },
];

export const emailProvider = (id: EmailProviderId): EmailProviderPreset =>
  EMAIL_PROVIDERS.find((provider) => provider.id === id) ?? EMAIL_PROVIDERS[0];

export const EMAIL_DAILY_LIMITS = [100, 250, 500, 1000] as const;

export const DEFAULT_CAPTURE_LEAD_VALUE = 200_000;

/* ------------------------------------------------------------------ *
 * Validation & formatting helpers
 * ------------------------------------------------------------------ */

export const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

export const uniqueLeadFormSlug = (name: string, existing: string[]): string => {
  const base = slugify(name) || "offer";
  if (!existing.includes(base)) return base;
  let n = 2;
  while (existing.includes(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
};

export const maskSecret = (secret: string) => {
  const trimmed = secret.trim();
  const tail = trimmed.slice(-2);
  return `${"•".repeat(8)}${tail}`;
};

export interface EmailAccountInput {
  provider: EmailProviderId;
  email: string;
  senderName: string;
  replyTo?: string;
  host?: string;
  port?: number;
  username?: string;
  secret: string;
  dailyLimit: number;
  signature?: string;
  footerAddress?: string;
}

export function validateEmailAccountInput(input: EmailAccountInput): string | null {
  const email = input.email.trim();
  if (!isValidEmail(email)) return "Enter a valid sender email address.";
  if (input.senderName.trim().length < 2) return "Add a sender name, e.g. “Zuri House Reservations”.";
  if (input.replyTo?.trim() && !isValidEmail(input.replyTo)) return "Enter a valid reply-to email address.";
  if (!EMAIL_PROVIDERS.some((provider) => provider.id === input.provider)) return "Choose an email provider.";
  if (input.provider === "Custom SMTP") {
    if (!input.host?.trim()) return "Enter your SMTP host, e.g. mail.yourhotel.com.";
    const port = Number(input.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return "Enter a valid SMTP port (usually 587 or 465).";
    if (!input.username?.trim()) return "Enter your SMTP username.";
  }
  if (input.secret.trim().length < 6) {
    return "Enter your email app password (at least 6 characters).";
  }
  const limit = Number(input.dailyLimit);
  if (!Number.isFinite(limit) || limit < 20 || limit > 5000) return "Daily send limit must be between 20 and 5,000.";
  return null;
}

export function normalizeEmailAccountInput(input: EmailAccountInput): Omit<
  EmailAccount,
  "id" | "status" | "connectedAt" | "lastVerifiedAt"
> {
  const preset = emailProvider(input.provider);
  const email = input.email.trim().toLowerCase();
  const custom = input.provider === "Custom SMTP";
  return {
    provider: input.provider,
    email,
    senderName: input.senderName.trim(),
    replyTo: (input.replyTo?.trim() || email).toLowerCase(),
    host: custom ? (input.host ?? "").trim() : preset.host,
    port: custom ? Number(input.port) || 587 : preset.port,
    username: custom ? (input.username ?? "").trim() || email : email,
    maskedSecret: maskSecret(input.secret),
    dailyLimit: Math.max(20, Math.min(5000, Math.round(Number(input.dailyLimit) || 250))),
    signature: input.signature?.trim() || undefined,
    footerAddress: input.footerAddress?.trim() || undefined,
  };
}

/* ------------------------------------------------------------------ *
 * Lead scoring & creation
 * ------------------------------------------------------------------ */

export interface ScoreLeadInput {
  email?: string;
  phone?: string;
  company?: string;
  travelDate?: string;
  guests?: number;
  message?: string;
}

export function scoreLead(input: ScoreLeadInput): number {
  let score = 32;
  const email = input.email?.trim().toLowerCase() ?? "";
  if (email) {
    const freeMail = /@(gmail|yahoo|outlook|hotmail|icloud|aol|proton|mail)\./.test(email);
    score += freeMail ? 6 : 18;
  }
  if (input.phone?.trim()) score += 12;
  if (input.company?.trim()) score += 15;
  if (input.travelDate) {
    const target = new Date(`${input.travelDate}T12:00:00`).getTime();
    if (!Number.isNaN(target) && input.travelDate >= todayISO()) {
      const days = Math.round((target - Date.now()) / 86_400_000);
      if (days <= 21) score += 15;
      else if (days <= 60) score += 8;
    }
  }
  if ((input.guests ?? 0) >= 4) score += 6;
  if ((input.message?.trim().length ?? 0) > 20) score += 5;
  return Math.max(5, Math.min(99, score));
}

export interface NewLeadInput {
  name: string;
  email: string;
  phone?: string;
  company?: string;
  interest?: string;
  source?: LeadSource;
  value?: number;
  travelDate?: string;
  guests?: number;
  notes?: string;
  tags?: string[];
  formId?: string;
  status?: LeadStatus;
  actor?: string;
}

export const leadActivity = (author: string, text: string, at = new Date().toISOString()): LeadActivity => ({
  id: uid("act"),
  at,
  author,
  text,
});

/** Builds a complete Lead record from a capture form, manual entry or import. */
export function composeLead(input: NewLeadInput): Lead {
  const now = new Date().toISOString();
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const source = input.source ?? "Manual";
  const actor = input.actor ?? "Lead generator";
  const originText = input.formId
    ? "Captured through a lead capture page"
    : source === "Manual"
      ? "Lead added to the pipeline"
      : `Enquiry received via ${source}`;
  return {
    id: uid("lead"),
    name,
    email,
    phone: input.phone?.trim() ?? "",
    company: input.company?.trim() || undefined,
    interest: input.interest?.trim() || "General enquiry",
    source,
    status: input.status ?? "new",
    score: scoreLead({
      email,
      phone: input.phone,
      company: input.company,
      travelDate: input.travelDate,
      guests: input.guests,
      message: input.notes,
    }),
    value: Math.max(0, Math.round(input.value ?? 0)),
    travelDate: input.travelDate || undefined,
    guests: input.guests && input.guests > 0 ? input.guests : undefined,
    notes: input.notes?.trim() || undefined,
    tags: input.tags ?? [],
    formId: input.formId,
    createdAt: now,
    lastActivityAt: now,
    activities: [leadActivity(actor, originText, now)],
  };
}

/* ------------------------------------------------------------------ *
 * Audiences & delivery simulation
 * ------------------------------------------------------------------ */

export interface AudienceTarget {
  leadId?: string;
  name: string;
  email: string;
}

export function audienceTargets(
  audience: LeadAudienceId,
  leads: Lead[],
  guests: Guest[] = [],
): AudienceTarget[] {
  const targets: AudienceTarget[] = [];
  const openLeads = leads.filter((lead) => Boolean(lead.email) && lead.status !== "lost");

  const pushLead = (lead: Lead) => {
    targets.push({ leadId: lead.id, name: lead.name, email: lead.email });
  };

  switch (audience) {
    case "all-leads":
      openLeads.filter((lead) => lead.status !== "converted").forEach(pushLead);
      break;
    case "new-leads":
      openLeads.filter((lead) => lead.status === "new").forEach(pushLead);
      break;
    case "contacted-qualified":
      openLeads.filter((lead) => lead.status === "contacted" || lead.status === "qualified").forEach(pushLead);
      break;
    case "qualified-leads":
      openLeads.filter((lead) => lead.status === "qualified").forEach(pushLead);
      break;
    case "capture-page":
      openLeads.filter((lead) => lead.source === "Lead capture page").forEach(pushLead);
      break;
    case "past-guests":
      guests
        .filter((guest) => Boolean(guest.email))
        .forEach((guest) => targets.push({ name: guest.name, email: guest.email }));
      break;
    case "vip-guests":
      guests
        .filter((guest) => Boolean(guest.email) && (guest.vip === "Gold" || guest.vip === "Platinum"))
        .forEach((guest) => targets.push({ name: guest.name, email: guest.email }));
      break;
  }

  const seen = new Set<string>();
  return targets.filter((target) => {
    const key = target.email.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Simulates provider delivery, opens and clicks for a campaign send. */
export function deliverToTargets(targets: AudienceTarget[], sentAt: string): EmailRecipient[] {
  return targets.map((target) => {
    const roll = Math.random();
    const status: EmailRecipient["status"] =
      roll < 0.03 ? "bounced" : roll < 0.27 ? "clicked" : roll < 0.7 ? "opened" : "delivered";
    return { ...target, status, sentAt };
  });
}

/** Deterministic delivery pattern used for seeded campaign history. */
export function seedRecipients(targets: AudienceTarget[], sentAt: string): EmailRecipient[] {
  return targets.map((target, index) => {
    let status: EmailRecipient["status"] = "delivered";
    if (index % 19 === 13) status = "bounced";
    else if (index % 4 === 1) status = "clicked";
    else if (index % 5 === 0 || index % 5 === 2) status = "opened";
    return { ...target, status, sentAt };
  });
}

export interface CampaignStats {
  total: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  unsubscribed: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
}

export function emailCampaignStats(campaign: Pick<EmailCampaign, "recipients">): CampaignStats {
  const total = campaign.recipients.length;
  const bounced = campaign.recipients.filter((r) => r.status === "bounced").length;
  const unsubscribed = campaign.recipients.filter((r) => r.status === "unsubscribed").length;
  const clicked = campaign.recipients.filter((r) => r.status === "clicked").length;
  const opened = campaign.recipients.filter((r) => r.status === "opened" || r.status === "clicked").length;
  const delivered = Math.max(0, total - bounced);
  return {
    total,
    delivered,
    opened,
    clicked,
    bounced,
    unsubscribed,
    openRate: delivered ? Math.round((opened / delivered) * 100) : 0,
    clickRate: delivered ? Math.round((clicked / delivered) * 100) : 0,
    bounceRate: total ? Math.round((bounced / total) * 100) : 0,
  };
}

/* ------------------------------------------------------------------ *
 * Campaign checks & personalisation
 * ------------------------------------------------------------------ */

export interface CampaignCheck {
  label: string;
  ok: boolean;
}

export function campaignChecks(input: {
  subject: string;
  preheader: string;
  heading: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
  audienceSize: number;
}): CampaignCheck[] {
  const subject = input.subject.trim();
  const upperRatio = subject ? subject.replace(/[^A-Za-z]/g, "").split("").filter((c) => c === c.toUpperCase()).length / Math.max(1, subject.replace(/[^A-Za-z]/g, "").length) : 0;
  const validUrl = /^(https?:\/\/|\/)/i.test(input.ctaUrl.trim());
  return [
    { label: "Subject line is 20–70 characters", ok: subject.length >= 20 && subject.length <= 70 },
    { label: "Subject isn't written in ALL CAPS", ok: subject.length > 0 && upperRatio < 0.7 },
    { label: "Preview text is filled in", ok: input.preheader.trim().length >= 10 },
    { label: "Email body has a clear headline and story", ok: input.heading.trim().length >= 4 && input.body.trim().length >= 40 },
    { label: "Call-to-action button has a valid link", ok: input.ctaLabel.trim().length >= 3 && validUrl },
    { label: "Audience has at least one recipient", ok: input.audienceSize > 0 },
  ];
}

export const personalize = (text: string, hotelName: string, city = "") =>
  text.replace(/\{hotel\}/g, hotelName).replace(/\{city\}/g, city);

/* ------------------------------------------------------------------ *
 * Routing helpers
 * ------------------------------------------------------------------ */

export const leadCapturePath = (tenantId: string, slug: string) => `/lead/${tenantId}/${slug}`;

export const leadCaptureEmbed = (origin: string, tenantId: string, form: Pick<LeadCaptureForm, "slug" | "name">) =>
  `<iframe src="${origin}${leadCapturePath(tenantId, form.slug)}" title="${form.name}" width="100%" height="760" style="border:0;border-radius:16px" loading="lazy"></iframe>`;

/* ------------------------------------------------------------------ *
 * Seeded demo data for every new workspace
 * ------------------------------------------------------------------ */

interface SeedLeadSpec {
  name: string;
  email: string;
  phone: string;
  company?: string;
  interest: string;
  source: LeadSource;
  status: LeadStatus;
  value: number;
  guests?: number;
  inDays?: number;
  tags: string[];
  daysAgo: number;
  hoursAgo?: number;
  formId?: string;
  notes?: string;
  convertedGuestId?: string;
}

export function createLeadSeed({
  hotelName,
  city,
  today = todayISO(),
}: {
  hotelName: string;
  city: string;
  today?: string;
}): {
  leads: Lead[];
  leadForms: LeadCaptureForm[];
  emailAccount: EmailAccount;
  emailCampaigns: EmailCampaign[];
  emailTemplates: EmailTemplate[];
} {
  const now = Date.now();
  const isoAgo = (days: number, hours = 0) => new Date(now - days * 86_400_000 - hours * 3_600_000).toISOString();

  const leadForms: LeadCaptureForm[] = [
    {
      id: "form-weekend",
      name: "Weekend escape offer",
      slug: "weekend-escape",
      headline: `Unwind this weekend at ${hotelName}`,
      description:
        "Two nights of slow mornings, poolside afternoons and a late checkout on us. Tell us your dates and our reservations team will hold the best available rate for you.",
      offer: "15% off a two-night weekend stay + late checkout",
      fields: { email: true, phone: true, company: false, travelDate: true, message: true },
      ctaLabel: "Claim this offer",
      thankYou:
        "Your weekend escape is reserved for a call-back — our reservations team will email you within 2 hours.",
      status: "live",
      views: 248,
      submissions: 3,
      createdAt: isoAgo(42),
    },
    {
      id: "form-corporate",
      name: "Corporate & group rates",
      slug: "corporate-rates",
      headline: `Negotiated corporate rates at ${hotelName}`,
      description:
        "Priority rooms, airport transfers and monthly invoicing for teams of any size. Share a few details and our corporate desk will put together a tailored rate sheet.",
      offer: "Negotiated corporate rates with monthly invoicing",
      fields: { email: true, phone: true, company: true, travelDate: false, message: true },
      ctaLabel: "Request corporate rates",
      thankYou:
        "Thank you — our corporate desk will send your tailored rate sheet within one business day.",
      status: "live",
      views: 126,
      submissions: 1,
      createdAt: isoAgo(30),
    },
    {
      id: "form-events",
      name: "Wedding & event preview",
      slug: "events-preview",
      headline: `Celebrate in style at ${hotelName}`,
      description:
        "From intimate proposals to 150-guest receptions, let us show you the venues and menus. Enquire to book a private tour and tasting.",
      offer: "Complimentary venue tour & tasting for weddings and events",
      fields: { email: true, phone: true, company: false, travelDate: true, message: true },
      ctaLabel: "Book my venue tour",
      thankYou: "Your venue tour request is in — our events planner will reach out to confirm a time.",
      status: "paused",
      views: 64,
      submissions: 1,
      createdAt: isoAgo(21),
    },
  ];

  const specs: SeedLeadSpec[] = [
    {
      name: "Chiamaka Uzo",
      email: "chiamaka.uzo@gmail.com",
      phone: "0812 555 0198",
      interest: "Weekend escape · Deluxe room",
      source: "Lead capture page",
      status: "new",
      value: 264_000,
      guests: 2,
      inDays: 9,
      tags: ["weekend", "offer"],
      daysAgo: 0,
      hoursAgo: 1,
      formId: "form-weekend",
      notes: "Asked whether late checkout can be extended to 3pm.",
    },
    {
      name: "Ladipo Adewale",
      email: "ladipo.adewale@oaklinegroup.com",
      phone: "0803 555 0142",
      company: "Oakline Group",
      interest: "Corporate retainer · 10 rooms/month",
      source: "Website form",
      status: "qualified",
      value: 4_800_000,
      guests: 8,
      inDays: 12,
      tags: ["corporate", "repeat"],
      daysAgo: 2,
      hoursAgo: 5,
    },
    {
      name: "Olivia Hart",
      email: "olivia.hart@brightpath.co.uk",
      phone: "+44 7700 900 451",
      company: "Brightpath Consulting",
      interest: "Executive suite · 4 nights",
      source: "Booking engine",
      status: "new",
      value: 1_920_000,
      guests: 2,
      inDays: 21,
      tags: ["international", "suite"],
      daysAgo: 1,
      hoursAgo: 3,
    },
    {
      name: "Sadiq Bello",
      email: "sadiq.bello@lagosfoods.ng",
      phone: "0706 555 1120",
      company: "Lagos Foods Ltd",
      interest: "Conference package · 40 guests",
      source: "Phone enquiry",
      status: "contacted",
      value: 3_200_000,
      guests: 40,
      inDays: 30,
      tags: ["events", "conference"],
      daysAgo: 3,
      hoursAgo: 26,
    },
    {
      name: "Fatima Yusuf",
      email: "fatima.yusuf@outlook.com",
      phone: "0815 555 0176",
      interest: "Wedding venue preview · 150 guests",
      source: "Lead capture page",
      status: "new",
      value: 2_400_000,
      guests: 150,
      inDays: 45,
      tags: ["events", "wedding"],
      daysAgo: 1,
      hoursAgo: 7,
      formId: "form-events",
    },
    {
      name: "Kwame Asante",
      email: "kwame.asante@accraventures.com",
      phone: "+233 24 555 0188",
      company: "Accra Ventures",
      interest: "Corporate rates · weekly stays",
      source: "Lead capture page",
      status: "qualified",
      value: 6_500_000,
      guests: 1,
      inDays: 18,
      tags: ["corporate", "referral"],
      daysAgo: 5,
      hoursAgo: 20,
      formId: "form-corporate",
    },
    {
      name: "Grace Mensah",
      email: "grace.mensah@gmail.com",
      phone: "+233 24 551 8832",
      interest: "Weekend escape · Superior room",
      source: "Lead capture page",
      status: "converted",
      value: 240_000,
      guests: 2,
      inDays: 4,
      tags: ["weekend", "guest"],
      daysAgo: 8,
      hoursAgo: 30,
      formId: "form-weekend",
      convertedGuestId: "guest-6",
    },
    {
      name: "Amaka Eze",
      email: "amaka.eze@gmail.com",
      phone: "0705 555 0187",
      interest: "Weekend escape · Spa add-on",
      source: "Lead capture page",
      status: "lost",
      value: 180_000,
      guests: 2,
      inDays: 10,
      tags: ["weekend", "spa"],
      daysAgo: 9,
      hoursAgo: 40,
      formId: "form-weekend",
      notes: "Chose a different hotel for the date — follow up next season.",
    },
    {
      name: "Tolu Ogundipe",
      email: "tolu.ogundipe@zenithcrest.com",
      phone: "0803 555 0170",
      company: "Zenith Crest",
      interest: "Board retreat · 20 rooms + hall",
      source: "Corporate outreach",
      status: "qualified",
      value: 8_200_000,
      guests: 35,
      inDays: 26,
      tags: ["corporate", "events"],
      daysAgo: 6,
      hoursAgo: 12,
    },
    {
      name: "Ngozi Okeke",
      email: "ngozi.okeke@yahoo.com",
      phone: "0806 555 0128",
      interest: "Family holiday · 2 rooms",
      source: "Website form",
      status: "contacted",
      value: 720_000,
      guests: 4,
      inDays: 33,
      tags: ["family"],
      daysAgo: 2,
      hoursAgo: 18,
    },
    {
      name: "David Mensah",
      email: "david.mensah@hubtelgroup.com",
      phone: "+233 20 555 0164",
      company: "Hubtel Group",
      interest: "Airport transfer + Deluxe stay",
      source: "Booking engine",
      status: "new",
      value: 480_000,
      guests: 1,
      inDays: 5,
      tags: ["direct"],
      daysAgo: 0,
      hoursAgo: 4,
    },
    {
      name: "Grace Adeyinka",
      email: "grace.adeyinka@yahoo.com",
      phone: "0809 555 0133",
      interest: "Anniversary stay · Suite",
      source: "Social media",
      status: "contacted",
      value: 540_000,
      guests: 2,
      inDays: 14,
      tags: ["leisure"],
      daysAgo: 4,
      hoursAgo: 10,
    },
    {
      name: "Ifeanyi Nwosu",
      email: "ifeanyi.nwosu@meridianlabs.ng",
      phone: "0902 555 0111",
      company: "Meridian Labs",
      interest: "Team offsite · 12 rooms",
      source: "Walk-in / QR",
      status: "new",
      value: 1_560_000,
      guests: 24,
      inDays: 7,
      tags: ["corporate", "group"],
      daysAgo: 1,
      hoursAgo: 9,
    },
  ];

  const leads: Lead[] = specs.map((spec, index) => {
    const createdAt = isoAgo(spec.daysAgo, spec.hoursAgo ?? 2);
    const travelDate = spec.inDays !== undefined ? addDays(today, spec.inDays) : undefined;
    const activities: LeadActivity[] = [
      {
        id: `act-lead-${index + 1}-1`,
        at: createdAt,
        author: spec.source === "Lead capture page" ? "Lead capture page" : "Lead generator",
        text: spec.formId
          ? "Captured through a lead capture page"
          : `Enquiry received via ${spec.source}`,
      },
    ];
    if (spec.status !== "new") {
      const followUpAt = isoAgo(Math.max(0, spec.daysAgo - 1), 4);
      const text =
        spec.status === "contacted"
          ? "Called to introduce the reservations team and confirm requirements."
          : spec.status === "qualified"
            ? "Requirements confirmed — proposal and rate sheet shared."
            : spec.status === "converted"
              ? "Converted into a guest profile after confirming the booking."
              : "Marked as lost — date no longer available or budget mismatch.";
      activities.push({ id: `act-lead-${index + 1}-2`, at: followUpAt, author: "Reservations", text });
    }
    return {
      id: `lead-${index + 1}`,
      name: spec.name,
      email: spec.email,
      phone: spec.phone,
      company: spec.company,
      interest: spec.interest,
      source: spec.source,
      status: spec.status,
      score: scoreLead({
        email: spec.email,
        phone: spec.phone,
        company: spec.company,
        travelDate,
        guests: spec.guests,
        message: spec.notes,
      }),
      value: spec.value,
      travelDate,
      guests: spec.guests,
      notes: spec.notes,
      tags: spec.tags,
      formId: spec.formId,
      createdAt,
      lastActivityAt: activities[activities.length - 1].at,
      convertedGuestId: spec.convertedGuestId,
      activities,
    };
  });

  const brand = slugify(hotelName).replace(/-/g, "").slice(0, 24) || "hotel";
  const accountEmail = `reservations@${brand}.com`;
  const emailAccount: EmailAccount = {
    id: "mail-primary",
    provider: "Gmail",
    email: accountEmail,
    senderName: `${hotelName} Reservations`,
    replyTo: accountEmail,
    host: "smtp.gmail.com",
    port: 587,
    username: accountEmail,
    maskedSecret: "••••••••7f",
    status: "connected",
    connectedAt: isoAgo(40),
    lastVerifiedAt: isoAgo(0, 5),
    dailyLimit: 250,
    signature: `Warm regards,\n${hotelName} Reservations Team`,
    footerAddress: `${hotelName}, ${city}`,
  };

  const emailTemplates: EmailTemplate[] = [
    {
      id: "tpl-offer",
      name: "Limited-time offer",
      category: "Offer",
      subject: "A little getaway is waiting at {hotel}",
      preheader: "Save on your next direct booking — limited rooms.",
      heading: "Your next escape, with a little extra",
      body:
        "Whether it's a weekend reset or a midweek escape, {hotel} is ready when you are.\n\nBook direct with us this week and enjoy our best available rate, late checkout and a welcome drink on arrival.\n\nReply to this email or tap below to reserve your room.",
      ctaLabel: "Book your stay",
      ctaUrl: "https://book.stayora.app",
      offerCode: "STAY15",
    },
    {
      id: "tpl-weekend",
      name: "Weekend escape",
      category: "Seasonal",
      subject: "Two nights of calm at {hotel}",
      preheader: "Slow mornings, poolside afternoons and late checkout.",
      heading: "Make it a weekend to remember",
      body:
        "Take a breath in {city}. Two nights at {hotel} means lazy breakfasts, time by the pool and a room ready when you arrive.\n\nBook this weekend and we'll add a late checkout on the house.",
      ctaLabel: "Claim the weekend offer",
      ctaUrl: "https://book.stayora.app/offers/weekend",
      offerCode: "WEEKEND15",
    },
    {
      id: "tpl-corporate",
      name: "Corporate rates",
      category: "Corporate",
      subject: "Negotiated stays for your team at {hotel}",
      preheader: "Priority rates, invoicing and airport transfers.",
      heading: "A smarter stay for your team",
      body:
        "Give your team a reliable place to land at {hotel}. We offer negotiated nightly rates, consolidated monthly invoicing and priority room allocations.\n\nTell us how many rooms you need and we'll prepare a rate sheet for your business.",
      ctaLabel: "Request corporate rates",
      ctaUrl: "https://book.stayora.app/corporate",
      offerCode: "CORP10",
    },
    {
      id: "tpl-events",
      name: "Weddings & events",
      category: "Event",
      subject: "Let's plan your celebration at {hotel}",
      preheader: "Venues, menus and a dedicated events planner.",
      heading: "Your celebration, beautifully hosted",
      body:
        "From an intimate proposal to a 150-guest reception, {hotel} has the halls, kitchens and team to make it effortless.\n\nBook a private venue tour and tasting with our events planner.",
      ctaLabel: "Book a venue tour",
      ctaUrl: "https://book.stayora.app/events",
    },
  ];

  const sentAt = isoAgo(5, 2);
  const sentTargets = audienceTargets("all-leads", leads, []);

  const emailCampaigns: EmailCampaign[] = [
    {
      id: "camp-lead-1",
      name: "December getaway offer",
      subject: `Ring in the season at ${hotelName}`,
      preheader: "Warm rooms, festive dining and a late checkout on us.",
      heading: "Make December one to remember",
      body: `The lights are up and the kitchen is ready — ${hotelName} is made for cosy December escapes.\n\nBook a two-night stay before the end of the month and enjoy 10% off our best available rate, a festive welcome drink and late checkout.\n\nTap below to pick your dates — we'll hold your room for 24 hours.`,
      ctaLabel: "Book the December offer",
      ctaUrl: "https://book.stayora.app/offers/december",
      offerCode: "FESTIVE10",
      audience: "all-leads",
      status: "sent",
      sentAt,
      createdAt: isoAgo(6, 4),
      updatedAt: sentAt,
      fromName: emailAccount.senderName,
      fromEmail: emailAccount.email,
      recipients: seedRecipients(sentTargets, sentAt),
    },
    {
      id: "camp-lead-2",
      name: "Corporate year-end stays",
      subject: `Year-end team stays at ${hotelName}`,
      preheader: "Negotiated rates for teams of five rooms or more.",
      heading: "Bring the team, we'll handle the rest",
      body: `Looking for a December offsite or a place for visiting colleagues? ${hotelName} offers negotiated rates for five rooms or more, with consolidated invoicing and airport transfers.\n\nReply to this email for a tailored rate sheet.`,
      ctaLabel: "Request corporate rates",
      ctaUrl: "https://book.stayora.app/corporate",
      offerCode: "CORP10",
      audience: "contacted-qualified",
      status: "scheduled",
      scheduledFor: new Date(now + 2 * 86_400_000).toISOString(),
      createdAt: isoAgo(1, 6),
      updatedAt: isoAgo(0, 6),
      recipients: [],
    },
    {
      id: "camp-lead-3",
      name: "New Year suite upgrade",
      subject: "Start the new year in a suite",
      preheader: "A complimentary upgrade for early planners.",
      heading: "A suite start to the new year",
      body:
        "Make your first stay of the new year a little more special. Book a Deluxe room for January and we'll upgrade you to a suite when you book direct with us.\n\nTap below to explore January dates.",
      ctaLabel: "Explore January stays",
      ctaUrl: "https://book.stayora.app/offers/new-year",
      offerCode: "SUITE25",
      audience: "new-leads",
      status: "draft",
      createdAt: isoAgo(0, 8),
      updatedAt: isoAgo(0, 8),
      recipients: [],
    },
  ];

  return { leads, leadForms, emailAccount, emailCampaigns, emailTemplates };
}
