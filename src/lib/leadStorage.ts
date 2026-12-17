/**
 * Public lead-capture storage helpers.
 *
 * The capture page at /lead/:tenantId/:slug is public (no sign-in), so it
 * loads the hotel's workspace data straight from localStorage, records views
 * and writes new leads back before the signed-in workspace re-reads it.
 */

import { seedDatabase } from "./seed";
import { composeLead, DEFAULT_CAPTURE_LEAD_VALUE, isValidEmail, type NewLeadInput } from "./leads";
import { PLAN_LIMITS, totalRooms, type Tenant } from "./tenants";
import type { Database, Lead, LeadCaptureForm } from "./types";

const TENANTS_KEY = "stayora.tenants.v1";
const dbKey = (tenantId: string) => `stayora.hms.${tenantId}.v1`;

export interface CaptureContext {
  tenant: Tenant;
  db: Database;
  form: LeadCaptureForm | null;
}

function readTenants(): Tenant[] {
  try {
    const raw = localStorage.getItem(TENANTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Tenant[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function seedFor(tenant: Tenant): Database {
  return seedDatabase({
    roomCount: Math.max(1, totalRooms(tenant)),
    staffCount: Math.max(1, Math.min(12, PLAN_LIMITS[tenant.plan].staff)),
    tenantName: tenant.name,
    city: tenant.city,
  });
}

function loadDbFor(tenant: Tenant): Database {
  const seed = seedFor(tenant);
  try {
    const raw = localStorage.getItem(dbKey(tenant.id));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Database>;
      if (parsed && parsed.dataVersion === seed.dataVersion && Array.isArray(parsed.rooms) && parsed.rooms.length > 0) {
        return {
          ...seed,
          ...parsed,
          leads: Array.isArray(parsed.leads) ? parsed.leads : seed.leads,
          leadForms: Array.isArray(parsed.leadForms) ? parsed.leadForms : seed.leadForms,
          dataVersion: seed.dataVersion,
        } as Database;
      }
    }
  } catch {
    // corrupted storage — fall back to the seeded workspace
  }
  return seed;
}

function persistDb(tenantId: string, db: Database) {
  try {
    localStorage.setItem(dbKey(tenantId), JSON.stringify(db));
  } catch {
    // ignore storage errors
  }
}

export function loadCaptureContext(tenantId: string, slug: string): CaptureContext | null {
  const tenant = readTenants().find((entry) => entry.id === tenantId);
  if (!tenant) return null;
  const db = loadDbFor(tenant);
  const form = db.leadForms.find((entry) => entry.slug === slug) ?? null;
  return { tenant, db, form };
}

/** Counts a capture page view once per call. */
export function recordCaptureView(tenantId: string, slug: string) {
  const tenant = readTenants().find((entry) => entry.id === tenantId);
  if (!tenant) return;
  const db = loadDbFor(tenant);
  const form = db.leadForms.find((entry) => entry.slug === slug);
  if (!form) return;
  const next: Database = {
    ...db,
    leadForms: db.leadForms.map((entry) => (entry.id === form.id ? { ...entry, views: entry.views + 1 } : entry)),
  };
  persistDb(tenant.id, next);
}

export interface CaptureSubmitInput {
  name: string;
  email: string;
  phone?: string;
  company?: string;
  travelDate?: string;
  guests?: number;
  message?: string;
}

export interface CaptureSubmitResult {
  ok: boolean;
  error?: string;
  lead?: Lead;
  thankYou?: string;
  hotelName?: string;
}

export function submitCaptureLead(tenantId: string, slug: string, input: CaptureSubmitInput): CaptureSubmitResult {
  const tenant = readTenants().find((entry) => entry.id === tenantId);
  if (!tenant) return { ok: false, error: "This capture page is no longer available." };
  const db = loadDbFor(tenant);
  const form = db.leadForms.find((entry) => entry.slug === slug);
  if (!form) return { ok: false, error: "This capture page could not be found." };
  if (form.status !== "live") {
    return { ok: false, error: "This offer is paused and is not accepting enquiries right now." };
  }
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (name.length < 2) return { ok: false, error: "Please enter your full name." };
  if (!isValidEmail(email)) return { ok: false, error: "Please enter a valid email address." };
  if (form.fields.phone && !input.phone?.trim()) return { ok: false, error: "Please add a phone number so we can reach you." };
  if (form.fields.company && !input.company?.trim()) return { ok: false, error: "Please add your company or group name." };
  if (form.fields.travelDate && !input.travelDate) return { ok: false, error: "Please choose your preferred date." };

  const guestCount = Number(input.guests) > 0 ? Math.round(Number(input.guests)) : undefined;
  const notesParts = [
    input.message?.trim(),
    form.fields.travelDate && input.travelDate ? `Preferred date: ${input.travelDate}` : "",
    guestCount ? `Guests: ${guestCount}` : "",
  ].filter(Boolean);

  const leadInput: NewLeadInput = {
    name,
    email,
    phone: input.phone?.trim(),
    company: input.company?.trim(),
    interest: `${form.name} · ${form.offer}`,
    source: "Lead capture page",
    value: DEFAULT_CAPTURE_LEAD_VALUE,
    travelDate: input.travelDate || undefined,
    guests: guestCount,
    notes: notesParts.join(" · ") || undefined,
    tags: ["capture-page", form.slug],
    formId: form.id,
    actor: "Lead capture page",
  };
  const lead = composeLead(leadInput);
  const next: Database = {
    ...db,
    leads: [lead, ...db.leads],
    leadForms: db.leadForms.map((entry) =>
      entry.id === form.id ? { ...entry, submissions: entry.submissions + 1 } : entry,
    ),
    activity: [
      {
        time: new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
        text: `New lead ${lead.name} captured on “${form.name}”`,
        who: "Lead capture page",
      },
      ...db.activity,
    ],
  };
  persistDb(tenant.id, next);
  return { ok: true, lead, thankYou: form.thankYou, hotelName: tenant.name };
}

/** Builds a shareable capture link; safe to call in the browser only. */
export const captureUrl = (tenantId: string, slug: string) => {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/lead/${tenantId}/${slug}`;
};
