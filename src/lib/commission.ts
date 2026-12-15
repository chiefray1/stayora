/**
 * Pay-as-you-sell billing helpers.
 *
 * Hotels that do not want a subscription can consent to pay Stayora a flat
 * percentage (3%) of all rooms they sell each month instead. Everything in
 * this module is pure and storage-free so the same calculation runs for the
 * hotel's live workspace and for the platform operator's admin console.
 */
import type { Reservation } from "./types";
import { prettyDate } from "./format";

export const COMMISSION_RATE_PCT = 3;
export const COMMISSION_CONSENT_VERSION = "2026-12-v1";
export const COMMISSION_PAYMENT_TERMS_DAYS = 14;

export type BillingModel = "subscription" | "commission";

export type CommissionInvoiceStatus = "draft" | "sent" | "paid" | "overdue" | "void";

export interface CommissionConsent {
  hotelId: string;
  /** Commission percentage the hotel consented to (3 = 3%). */
  ratePct: number;
  consentedAt: string;
  acceptedBy: string;
  acceptedByEmail: string;
  /** Version of the consent wording the hotel accepted. */
  version: string;
}

export interface CommissionUsage {
  /** Billing month as YYYY-MM. */
  period: string;
  periodStart: string;
  periodEnd: string;
  /** Room-nights sold during the period. */
  roomsSold: number;
  /** Distinct bookings that contributed room-nights. */
  reservations: number;
  /** Room charges for the nights sold (excludes taxes and extras). */
  roomRevenue: number;
  ratePct: number;
  commission: number;
}

export interface CommissionInvoice {
  id: string;
  number: string;
  hotelId: string;
  period: string;
  periodStart: string;
  periodEnd: string;
  roomsSold: number;
  reservations: number;
  roomRevenue: number;
  ratePct: number;
  commission: number;
  /** Currency of the hotel's workspace at the time the invoice was raised. */
  currency: string;
  status: CommissionInvoiceStatus;
  createdAt: string;
  createdBy: string;
  sentAt?: string;
  sentTo?: string;
  dueAt?: string;
  paidAt?: string;
  reference?: string;
  notes?: string;
}

export const roundMoney = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

export const commissionConsentStatement = (ratePct = COMMISSION_RATE_PCT) =>
  `I consent that Stayora takes ${ratePct}% of all rooms I sell monthly.`;

export const commissionConsentTerms = (ratePct = COMMISSION_RATE_PCT): string[] => [
  `No monthly subscription fee — Stayora charges ${ratePct}% of the room revenue from rooms you sell each month.`,
  "Every confirmed, checked-in and checked-out stay is counted night by night for the month it falls in. Cancelled and pending bookings are excluded.",
  "Room revenue means the room charge only — taxes and extras such as breakfast or transfers are not commissionable.",
  `Stayora sends a commission invoice each month for ${ratePct}% of room revenue, payable within ${COMMISSION_PAYMENT_TERMS_DAYS} days.`,
  "You can switch back to a subscription plan at any time; the commission stops applying from that point.",
];

const pad = (value: number) => String(value).padStart(2, "0");

export const currentPeriod = (date = new Date()) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;

export const normalizePeriod = (value: string | undefined | null) => {
  const text = String(value ?? "");
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : currentPeriod();
};

export const periodLabel = (period: string) => {
  const [year, month] = normalizePeriod(period).split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
};

export const periodBounds = (period: string) => {
  const normalized = normalizePeriod(period);
  const [year, month] = normalized.split("-").map(Number);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    period: normalized,
    start: `${normalized}-01`,
    end: `${normalized}-${pad(lastDay)}`,
    daysInMonth: lastDay,
  };
};

export const shiftPeriod = (period: string, deltaMonths: number) => {
  const [year, month] = normalizePeriod(period).split("-").map(Number);
  return currentPeriod(new Date(year, month - 1 + deltaMonths, 1));
};

const dayKey = (value: string | undefined) => (value ?? "").slice(0, 10);

const parseDay = (day: string) => new Date(`${day}T12:00:00`);

const addISODays = (day: string, amount: number) => {
  const date = parseDay(day);
  date.setDate(date.getDate() + amount);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

export interface RoomSalesSummary {
  roomsSold: number;
  reservations: number;
  roomRevenue: number;
}

/**
 * Counts rooms sold (room-nights) and room revenue for a calendar month.
 * A stay that crosses a month boundary is split night by night.
 */
export const computeRoomSales = (
  reservations: Reservation[],
  period: string,
): RoomSalesSummary => {
  const target = normalizePeriod(period);
  let roomsSold = 0;
  let bookings = 0;
  let roomRevenue = 0;

  (Array.isArray(reservations) ? reservations : []).forEach((reservation) => {
    if (!reservation || reservation.status === "cancelled" || reservation.status === "pending") return;
    const checkIn = dayKey(reservation.checkIn);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) return;

    let nights =
      Number.isFinite(reservation.nights) && reservation.nights > 0
        ? Math.round(reservation.nights)
        : 0;
    const checkOut = dayKey(reservation.checkOut);
    if (/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) {
      const span = Math.round(
        (parseDay(checkOut).getTime() - parseDay(checkIn).getTime()) / 86_400_000,
      );
      if (span > 0) nights = span;
    }
    if (nights <= 0) return;

    const nightlyRate =
      Number.isFinite(reservation.rate) && reservation.rate > 0
        ? reservation.rate
        : Number.isFinite(reservation.total) && reservation.total > 0
          ? reservation.total / nights
          : 0;

    let counted = 0;
    for (let offset = 0; offset < nights; offset += 1) {
      const night = addISODays(checkIn, offset);
      if (night.slice(0, 7) !== target) continue;
      counted += 1;
      roomRevenue += nightlyRate;
    }
    if (counted > 0) {
      bookings += 1;
      roomsSold += counted;
    }
  });

  return { roomsSold, reservations: bookings, roomRevenue: roundMoney(roomRevenue) };
};

export const computeCommission = (roomRevenue: number, ratePct = COMMISSION_RATE_PCT) =>
  roundMoney((roomRevenue * ratePct) / 100);

export const buildCommissionUsage = (
  reservations: Reservation[],
  period: string,
  ratePct = COMMISSION_RATE_PCT,
): CommissionUsage => {
  const bounds = periodBounds(period);
  const sales = computeRoomSales(reservations, bounds.period);
  return {
    period: bounds.period,
    periodStart: bounds.start,
    periodEnd: bounds.end,
    roomsSold: sales.roomsSold,
    reservations: sales.reservations,
    roomRevenue: sales.roomRevenue,
    ratePct,
    commission: computeCommission(sales.roomRevenue, ratePct),
  };
};

/** Applies the grace-free payment terms: an unpaid sent invoice past due is overdue. */
export const commissionStatusOf = (
  invoice: Pick<CommissionInvoice, "status" | "dueAt">,
  now = Date.now(),
): CommissionInvoiceStatus => {
  if (invoice.status === "sent" && invoice.dueAt) {
    const due = new Date(invoice.dueAt).getTime();
    if (Number.isFinite(due) && due < now) return "overdue";
  }
  return invoice.status;
};

/** Applies the overdue rule to a whole invoice list (used by reconciliation). */
export const reconcileCommissionInvoices = (
  invoices: CommissionInvoice[],
  now = Date.now(),
): CommissionInvoice[] => {
  let changed = false;
  const next = invoices.map((invoice) => {
    if (invoice.status !== "sent") return invoice;
    if (commissionStatusOf(invoice, now) !== "overdue") return invoice;
    changed = true;
    return { ...invoice, status: "overdue" as const };
  });
  return changed ? next : invoices;
};

export const commissionInvoiceNumber = (sequence: number, year = new Date().getFullYear()) =>
  `CI-${year}-${String(1001 + sequence).padStart(4, "0")}`;

const CURRENCY_LOCALES: Record<string, string> = {
  NGN: "en-NG",
  USD: "en-US",
  GBP: "en-GB",
  EUR: "de-DE",
  KES: "en-KE",
  GHS: "en-GH",
};

export const formatMoney = (value: number, currency = "NGN", decimals?: number) => {
  const safe = Number.isFinite(value) ? value : 0;
  const digits = decimals ?? (Number.isInteger(safe) ? 0 : 2);
  try {
    return new Intl.NumberFormat(CURRENCY_LOCALES[currency] ?? "en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(safe);
  } catch {
    return `${currency} ${safe.toLocaleString("en-US", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}`;
  }
};

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: "₦",
  USD: "$",
  GBP: "£",
  EUR: "€",
  KES: "KSh ",
  GHS: "GH₵ ",
};

/** Short currency amount for stat cards: ₦1.2M, KSh 45k, $320. */
export const formatMoneyCompact = (value: number, currency = "NGN") => {
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  if (abs >= 1_000_000) return `${symbol}${(safe / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 10_000) return `${symbol}${Math.round(safe / 1_000)}k`;
  return `${symbol}${Math.round(safe).toLocaleString("en-US")}`;
};

/** CSV rows for a commission invoice — shared by the hotel and admin consoles. */
export const commissionInvoiceCsvRows = (
  invoice: CommissionInvoice,
  hotelName: string,
  hotelId: string,
): (string | number)[][] => [
  ["Stayora commission invoice", invoice.number],
  ["Hotel", hotelName],
  ["Hotel ID", hotelId],
  ["Billing model", `Pay as you sell · ${invoice.ratePct}% of rooms sold`],
  ["Period", periodLabel(invoice.period)],
  ["Issued", invoice.sentAt ? prettyDate(invoice.sentAt) : "Not sent yet"],
  ["Due", invoice.dueAt ? prettyDate(invoice.dueAt) : "—"],
  ["Status", invoice.status],
  ["Currency", invoice.currency],
  [],
  ["Description", `Amount (${invoice.currency})`],
  [
    `Room revenue · ${invoice.roomsSold} room-nights sold (${invoice.reservations} booking${invoice.reservations === 1 ? "" : "s"})`,
    invoice.roomRevenue.toFixed(2),
  ],
  [`Stayora commission (${invoice.ratePct}%)`, invoice.commission.toFixed(2)],
  [],
  ["Total due", invoice.commission.toFixed(2)],
  ...(invoice.reference ? [["Payment reference", invoice.reference]] : []),
  ...(invoice.notes ? [["Notes", invoice.notes]] : []),
];
