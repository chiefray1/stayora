import { sizeToGb } from "./plans";
import { computeRoomSales, type RoomSalesSummary } from "./commission";
import { seedDatabase } from "./seed";
import { PLAN_LIMITS, totalRooms, type Tenant } from "./tenants";
import type { AppNotification, AuditLog, Database, NotificationType } from "./types";

const DB_KEY = (tenantId: string) => `stayora.hms.${tenantId}.v1`;

/**
 * Builds the same initial workspace database `StoreProvider` seeds on first
 * open, so platform reporting can mirror a workspace the operator has not
 * visited yet in this browser.
 */
const seedWorkspaceDatabase = (tenant: Tenant): Database =>
  seedDatabase({
    roomCount: Math.max(1, totalRooms(tenant)),
    staffCount: Math.max(1, Math.min(12, PLAN_LIMITS[tenant.plan]?.staff ?? 5)),
    tenantName: tenant.name,
    city: tenant.city,
  });

export interface WorkspaceUsage {
  rooms: number;
  staff: number;
  guests: number;
  reservations: number;
  documents: number;
  storageGb: number;
  auditLogs: AuditLog[];
}

/**
 * Read a workspace's persisted operational data for platform reporting.
 * Returns null when the workspace has never been opened in this browser.
 */
export function readWorkspaceUsage(tenantId: string): WorkspaceUsage | null {
  try {
    const raw = localStorage.getItem(DB_KEY(tenantId));
    if (!raw) return null;
    const db = JSON.parse(raw) as Partial<Database>;
    const documents = Array.isArray(db.documents) ? db.documents : [];
    return {
      rooms: Array.isArray(db.rooms) ? db.rooms.length : 0,
      staff: Array.isArray(db.staff) ? db.staff.length : 0,
      guests: Array.isArray(db.guests) ? db.guests.length : 0,
      reservations: Array.isArray(db.reservations) ? db.reservations.length : 0,
      documents: documents.length,
      storageGb:
        Math.round(documents.reduce((sum, document) => sum + sizeToGb(document.size), 0) * 100) / 100,
      auditLogs: Array.isArray(db.auditLogs) ? db.auditLogs : [],
    };
  } catch {
    return null;
  }
}

/**
 * Reads rooms sold (room-nights) and room revenue for a workspace directly from
 * its persisted operational database. When the workspace has never been opened
 * in this browser and a tenant profile is supplied, the figures are computed
 * from the same seeded database the hotel will see on first open.
 */
export function readWorkspaceRoomSales(
  tenantId: string,
  period: string,
  fallback?: Tenant,
): RoomSalesSummary {
  try {
    const raw = localStorage.getItem(DB_KEY(tenantId));
    if (raw) {
      const db = JSON.parse(raw) as Partial<Database>;
      return computeRoomSales(Array.isArray(db.reservations) ? db.reservations : [], period);
    }
  } catch {
    // corrupted storage — fall through to the seeded mirror
  }
  if (!fallback) return { roomsSold: 0, reservations: 0, roomRevenue: 0 };
  return computeRoomSales(seedWorkspaceDatabase(fallback).reservations, period);
}

/**
 * Delivers an in-app notification to a workspace that is not currently loaded
 * in the store (e.g. the platform operator sending an invoice to a hotel).
 * The live store picks it up the next time that workspace is opened.
 */
export function pushWorkspaceNotification(
  tenantId: string,
  input: {
    type: NotificationType;
    title: string;
    message: string;
    link?: string;
    actor?: string;
    audience?: "all" | "superadmin";
  },
  fallback?: Tenant,
) {
  try {
    const raw = localStorage.getItem(DB_KEY(tenantId));
    let db: Partial<Database> | null = null;
    if (raw) {
      try {
        db = JSON.parse(raw) as Partial<Database>;
      } catch {
        db = null;
      }
    }
    if (!db) {
      if (!fallback) return;
      // The workspace has never been opened here: persist a fresh seeded copy
      // so the notice survives until the hotel logs in.
      db = seedWorkspaceDatabase(fallback);
    }
    const notifications = Array.isArray(db.notifications) ? db.notifications : [];
    const notification: AppNotification = {
      id: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      type: input.type,
      title: input.title,
      message: input.message,
      createdAt: new Date().toISOString(),
      read: false,
      audience: input.audience ?? "all",
      link: input.link,
      actor: input.actor,
    };
    localStorage.setItem(
      DB_KEY(tenantId),
      JSON.stringify({ ...db, notifications: [notification, ...notifications] }),
    );
  } catch {
    // Storage may be unavailable or full — the billing event is still recorded.
  }
}

/**
 * Remove every browser-side artefact for a deleted workspace: operational
 * data, login directory, sessions, reset codes and per-tenant billing notices.
 */
export function purgeWorkspaceStorage(tenantId: string) {
  const exact = [
    DB_KEY(tenantId),
    `stayora.accounts.${tenantId}.v1`,
    `stayora.session.${tenantId}`,
    `stayora.password-resets.${tenantId}.v1`,
    `stayora.login-attempts.${tenantId}.v1`,
  ];
  exact.forEach((key) => localStorage.removeItem(key));

  const prefixes = [`stayora.billing.notice.${tenantId}.`, `stayora.billing.renewal.${tenantId}.`];
  Object.keys(localStorage)
    .filter((key) => prefixes.some((prefix) => key.startsWith(prefix)))
    .forEach((key) => localStorage.removeItem(key));
}
