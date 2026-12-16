import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { NotificationType } from "./types";
import type { Tenant } from "./tenants";
import { useTenant } from "./tenants";
import { useAuth } from "./auth";
import { useStore } from "./store";
import {
  DEFAULT_PLAN_SETTINGS,
  addBillingPeriod,
  addOnMonthlyTotal,
  checkLimit,
  daysUntil,
  draftInvoice,
  effectiveStatus,
  formatLimit,
  isSubscriptionUsable,
  moduleAllowed,
  normalizePlanId,
  planFor,
  priceFor,
  requiredPlanFor,
  resolveEntitlements,
  sizeToGb,
  type AddOn,
  type BillingCycle,
  type Entitlements,
  type PlanDefinition,
  type PlanId,
  type PlanSettings,
  type SubscriptionStatus,
} from "./plans";
import { registerBillingSnapshot } from "./entitlements";
import { pushWorkspaceNotification, readWorkspaceRoomSales } from "./admin";
import {
  COMMISSION_CONSENT_VERSION,
  COMMISSION_PAYMENT_TERMS_DAYS,
  COMMISSION_RATE_PCT,
  commissionInvoiceNumber,
  computeCommission,
  computeRoomSales,
  formatMoney,
  periodBounds,
  periodLabel,
  reconcileCommissionInvoices,
  type BillingModel,
  type CommissionConsent,
  type CommissionInvoice,
  type CommissionUsage,
} from "./commission";

export type {
  BillingModel,
  CommissionConsent,
  CommissionInvoice,
  CommissionInvoiceStatus,
  CommissionUsage,
} from "./commission";

/* ------------------------------------------------------------------ *
 * Schema
 * ------------------------------------------------------------------ */

export interface Subscription {
  id: string;
  hotelId: string;
  planId: PlanId;
  status: SubscriptionStatus;
  cycle: BillingCycle;
  startedAt: string;
  expiresAt: string;
  nextBillingDate: string;
  autoRenew: boolean;
  trialEndsAt?: string;
  graceEndsAt?: string;
  cancelledAt?: string;
  previousPlanId?: PlanId;
  paymentMethodId?: string;
  creditBalance: number;
  createdAt: string;
  updatedAt: string;
}

export type InvoiceStatus = "open" | "paid" | "void" | "overdue";

export interface BillingInvoice {
  id: string;
  number: string;
  hotelId: string;
  planId: PlanId;
  cycle: BillingCycle;
  issuedAt: string;
  dueAt: string;
  paidAt?: string;
  subtotal: number;
  tax: number;
  total: number;
  currency: "USD";
  status: InvoiceStatus;
  lines: { label: string; amount: number }[];
  provider?: string;
  reference?: string;
}

export interface BillingTransaction {
  id: string;
  hotelId: string;
  invoiceId?: string;
  at: string;
  amount: number;
  currency: "USD";
  provider: string;
  status: "succeeded" | "pending" | "failed" | "refunded";
  reference: string;
  idempotencyKey: string;
  description: string;
}

export interface AddOnSubscription {
  id: string;
  hotelId: string;
  addOnId: string;
  status: "active" | "cancelled";
  startedAt: string;
  cancelledAt?: string;
}

export type SubscriptionEventType =
  | "created"
  | "plan_assigned"
  | "upgraded"
  | "downgraded"
  | "renewed"
  | "extended"
  | "cancelled"
  | "resumed"
  | "suspended"
  | "reactivated"
  | "expired"
  | "past_due"
  | "payment_succeeded"
  | "payment_failed"
  | "invoice_issued"
  | "credit_issued"
  | "addon_added"
  | "addon_cancelled"
  | "settings_updated"
  | "limit_reached"
  | "commission_enabled"
  | "commission_disabled"
  | "commission_invoice_created"
  | "commission_invoice_sent"
  | "commission_invoice_paid"
  | "commission_invoice_overdue"
  | "commission_invoice_void";

export interface SubscriptionEvent {
  id: string;
  hotelId: string;
  at: string;
  type: SubscriptionEventType;
  detail: string;
  actor: string;
  source: "hotel" | "platform" | "system";
  amount?: number;
  /** Currency for amounts raised in a hotel's local currency (commission invoices). */
  currency?: string;
}

export interface PaymentMethod {
  id: string;
  hotelId: string;
  provider: string;
  brand: string;
  last4: string;
  expiry: string;
  isDefault: boolean;
}

interface BillingState {
  version: number;
  subscriptions: Record<string, Subscription>;
  invoices: BillingInvoice[];
  transactions: BillingTransaction[];
  addOns: AddOnSubscription[];
  paymentMethods: PaymentMethod[];
  events: SubscriptionEvent[];
  settings: PlanSettings;
  seededAt: string;
  /** Billing model per workspace. Missing means "subscription". */
  billingModels: Record<string, BillingModel>;
  /** Commission (pay-as-you-sell) consent record per workspace. */
  consents: Record<string, CommissionConsent>;
  commissionInvoices: CommissionInvoice[];
}

const STORAGE_KEY = "stayora.billing.v1";
const DATA_VERSION = 3;

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

const nowISO = () => new Date().toISOString();

const invoiceNumber = (count: number) =>
  `SB-${new Date().getFullYear()}-${String(1001 + count).padStart(4, "0")}`;

const makeSubscription = (
  hotelId: string,
  planId: PlanId,
  status: SubscriptionStatus,
  cycle: BillingCycle,
  startedAt: string,
  expiresAt: string,
): Subscription => ({
  id: `sub-${hotelId}`,
  hotelId,
  planId,
  status,
  cycle,
  startedAt,
  expiresAt,
  nextBillingDate: expiresAt,
  autoRenew: planId !== "free",
  graceEndsAt: planId === "free" ? undefined : new Date(new Date(expiresAt).getTime() + 7 * 86_400_000).toISOString(),
  creditBalance: 0,
  createdAt: startedAt,
  updatedAt: startedAt,
});

/**
 * Seeded billing models: the small Zuri House Nairobi workspace showcases
 * pay-as-you-sell, every other seeded workspace stays on a subscription.
 */
const SEEDED_COMMISSION_TENANTS = ["tnt-zuri-nairobi"];

const seedBillingModels = (tenants: Tenant[]): Record<string, BillingModel> => {
  const models: Record<string, BillingModel> = {};
  tenants.forEach((tenant) => {
    models[tenant.id] = SEEDED_COMMISSION_TENANTS.includes(tenant.id) ? "commission" : "subscription";
  });
  return models;
};

const seedConsents = (tenants: Tenant[]): Record<string, CommissionConsent> => {
  const consents: Record<string, CommissionConsent> = {};
  tenants
    .filter((tenant) => SEEDED_COMMISSION_TENANTS.includes(tenant.id))
    .forEach((tenant) => {
      consents[tenant.id] = {
        hotelId: tenant.id,
        ratePct: COMMISSION_RATE_PCT,
        consentedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
        acceptedBy: tenant.ownerName,
        acceptedByEmail: tenant.ownerEmail,
        version: COMMISSION_CONSENT_VERSION,
      };
    });
  return consents;
};

const seedState = (tenants: Tenant[]): BillingState => {
  const settings = clone(DEFAULT_PLAN_SETTINGS);
  const subscriptions: Record<string, Subscription> = {};
  const invoices: BillingInvoice[] = [];
  const transactions: BillingTransaction[] = [];

  tenants.forEach((tenant, index) => {
    const planId = normalizePlanId(tenant.plan);
    const cycle: BillingCycle = index === 1 ? "yearly" : "monthly";
    const startedAt = tenant.createdAt;
    const expiresAt =
      planId === "free"
        ? addBillingPeriod(nowISO(), "yearly")
        : index === 1
          ? addBillingPeriod(nowISO(), "yearly")
          : new Date(Date.now() + 12 * 86_400_000).toISOString();

    subscriptions[tenant.id] = makeSubscription(
      tenant.id,
      planId,
      planId === "free" ? "free" : "active",
      cycle,
      startedAt,
      expiresAt,
    );
    if (planId === "free") return;

    const amount = priceFor(planId, cycle, settings);
    const paidAt = new Date(Date.now() - 24 * 86_400_000).toISOString();
    const invoice: BillingInvoice = {
      id: `inv-${tenant.id}-seed`,
      number: invoiceNumber(invoices.length),
      hotelId: tenant.id,
      planId,
      cycle,
      issuedAt: paidAt,
      dueAt: paidAt,
      paidAt,
      subtotal: amount,
      tax: 0,
      total: amount,
      currency: "USD",
      status: "paid",
      lines: [{ label: `${planFor(planId, settings).name} · ${cycle === "yearly" ? "annual" : "monthly"}`, amount }],
      provider: index === 1 ? "paystack" : "stripe",
      reference: `seed_${tenant.id.slice(-6)}`,
    };
    invoices.push(invoice);
    transactions.push({
      id: `txn-${tenant.id}-seed`,
      hotelId: tenant.id,
      invoiceId: invoice.id,
      at: paidAt,
      amount,
      currency: "USD",
      provider: invoice.provider ?? "stripe",
      status: "succeeded",
      reference: invoice.reference ?? "seed",
      idempotencyKey: `seed-${tenant.id}`,
      description: `Renewal · ${planFor(planId, settings).name}`,
    });

    if (tenant.id === "tnt-stayora-lagos") {
      const open: BillingInvoice = {
        ...invoice,
        id: `inv-${tenant.id}-open`,
        number: invoiceNumber(1),
        issuedAt: nowISO(),
        dueAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
        paidAt: undefined,
        status: "open",
        provider: undefined,
        reference: undefined,
        lines: [
          { label: `${planFor(planId, settings).name} · monthly`, amount },
          { label: "Additional 10 rooms", amount: 10 },
        ],
        subtotal: amount + 10,
        total: amount + 10,
      };
      invoices.push(open);
    }
  });

  return {
    version: DATA_VERSION,
    subscriptions,
    invoices,
    transactions,
    addOns:
      tenants[0] !== undefined
        ? [
            {
              id: `addon-sub-${tenants[0].id}-rooms`,
              hotelId: tenants[0].id,
              addOnId: "addon-rooms-10",
              status: "active",
              startedAt: tenants[0].createdAt,
            },
          ]
        : [],
    paymentMethods: tenants
      .filter((tenant) => normalizePlanId(tenant.plan) !== "free")
      .map((tenant, index) => ({
        id: `pm-${tenant.id}`,
        hotelId: tenant.id,
        provider: index === 1 ? "paystack" : "stripe",
        brand: index === 1 ? "Verve" : "Visa",
        last4: index === 1 ? "4081" : "4242",
        expiry: "09/28",
        isDefault: true,
      })),
    events: [],
    settings,
    seededAt: nowISO(),
    billingModels: seedBillingModels(tenants),
    consents: seedConsents(tenants),
    commissionInvoices: [],
  };
};

const readState = (tenants: Tenant[]): BillingState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BillingState>;
      if (parsed && parsed.version === DATA_VERSION && parsed.subscriptions) {
        const storedSettings = (parsed.settings ?? {}) as Partial<PlanSettings>;
        const storedAddOns = Array.isArray(storedSettings.addOns) ? storedSettings.addOns : DEFAULT_PLAN_SETTINGS.addOns;
        const missingAddOns = DEFAULT_PLAN_SETTINGS.addOns.filter(
          (addOn) => !storedAddOns.some((entry) => entry.id === addOn.id),
        );
        const seeded = seedState(tenants);
        return {
          ...seeded,
          ...parsed,
          billingModels: { ...seeded.billingModels, ...(parsed.billingModels ?? {}) },
          consents: { ...seeded.consents, ...(parsed.consents ?? {}) },
          commissionInvoices: Array.isArray(parsed.commissionInvoices) ? parsed.commissionInvoices : [],
          settings: {
            ...clone(DEFAULT_PLAN_SETTINGS),
            ...storedSettings,
            addOns: [...storedAddOns, ...missingAddOns],
          },
        } as BillingState;
      }
    }
  } catch {
    // corrupted storage — reseed
  }
  return seedState(tenants);
};

/** Pay-as-you-sell unlocks the complete Stayora suite, including the booking engine. */
const commissionEntitlements = (settings: PlanSettings): Entitlements => {
  const base = resolveEntitlements("professional", [], settings);
  return {
    ...base,
    modules: Array.from(new Set([...base.modules, "booking"])),
  };
};


/* ------------------------------------------------------------------ *
 * Context
 * ------------------------------------------------------------------ */

export interface SubscriptionValue {
  state: BillingState;
  subscription: Subscription;
  plan: PlanDefinition;
  settings: PlanSettings;
  addOnIds: string[];
  addOns: AddOnSubscription[];
  invoices: BillingInvoice[];
  transactions: BillingTransaction[];
  events: SubscriptionEvent[];
  paymentMethods: PaymentMethod[];
  effective: SubscriptionStatus;
  usable: boolean;
  outstanding: number;
  monthlyTotal: number;
  changePlan: (hotelId: string, planId: PlanId, cycle: BillingCycle) => BillingInvoice | null;
  assignPlan: (hotelId: string, planId: PlanId, cycle: BillingCycle, days?: number) => void;
  /**
   * Platform override used by the admin console: set plan, cycle, status and
   * access expiry for any workspace in one step, without touching code or data.
   */
  adminUpdateSubscription: (
    hotelId: string,
    patch: {
      planId?: PlanId;
      cycle?: BillingCycle;
      status?: SubscriptionStatus;
      expiresAt?: string;
      autoRenew?: boolean;
    },
  ) => void;
  cancelSubscription: (hotelId: string) => void;
  resumeSubscription: (hotelId: string) => void;
  renewSubscription: (hotelId: string) => BillingInvoice | null;
  extendSubscription: (hotelId: string, days: number) => void;
  suspendSubscription: (hotelId: string, reason?: string) => void;
  reactivateSubscription: (hotelId: string) => void;
  issueCredit: (hotelId: string, amount: number, note: string) => void;
  addAddOn: (hotelId: string, addOnId: string) => void;
  cancelAddOn: (hotelId: string, addOnId: string) => void;
  addPaymentMethod: (hotelId: string, provider: string, brand: string, last4: string, expiry: string) => void;
  recordPayment: (input: {
    invoiceId: string;
    provider: string;
    reference: string;
    idempotencyKey: string;
  }) => BillingTransaction | null;
  recordFailedPayment: (invoiceId: string, provider: string, reason: string) => void;
  updateSettings: (patch: Partial<PlanSettings>) => void;
  subscriptionFor: (hotelId: string) => Subscription;
  invoiceById: (id: string) => BillingInvoice | undefined;
  /** Remove all billing records for a workspace that is being deleted. */
  removeWorkspaceBilling: (hotelId: string) => void;
  /** Pay-as-you-sell (commission) billing ---------------------------------- */
  /** Billing model of the current workspace. */
  billingModel: BillingModel;
  /** Consent record of the current workspace, if any. */
  commissionConsent: CommissionConsent | null;
  /** Commission rate charged on pay-as-you-sell room sales (3 = 3%). */
  commissionRatePct: number;
  /** Commission invoices issued to the current workspace (hotel-facing). */
  commissionInvoices: CommissionInvoice[];
  billingModelFor: (hotelId: string) => BillingModel;
  consentFor: (hotelId: string) => CommissionConsent | null;
  /** Live rooms-sold, room-revenue and 3% commission figures for a hotel and month. */
  commissionUsageFor: (hotelId: string, period: string) => CommissionUsage;
  /**
   * Switch a workspace to pay-as-you-sell. Requires explicit consent — the
   * caller must pass `accepted: true` once the hotel ticks the consent box.
   */
  switchToCommission: (
    hotelId: string,
    input: { accepted: boolean; acceptedByName: string; acceptedByEmail: string },
  ) => { ok: boolean; error?: string };
  /** Leave pay-as-you-sell and return to subscription billing. */
  switchToSubscription: (hotelId: string) => void;
  /**
   * Admin: snapshot a month's room sales into a commission invoice draft.
   * Pass `sendTo` to raise and send the invoice in one step.
   */
  createCommissionInvoice: (
    hotelId: string,
    period: string,
    notes?: string,
    sendTo?: string,
  ) => CommissionInvoice | null;
  /** Admin: send an invoice to the hotel (records sent date, due date and notifies the hotel). */
  sendCommissionInvoice: (invoiceId: string, sentTo?: string) => CommissionInvoice | null;
  markCommissionInvoicePaid: (invoiceId: string, reference?: string) => void;
  markCommissionInvoiceOverdue: (invoiceId: string) => void;
  voidCommissionInvoice: (invoiceId: string) => void;
}

const SubscriptionContext = createContext<SubscriptionValue | null>(null);

export function SubscriptionProvider({ children }: { children: ReactNode }) {
  const { tenants, currentTenant, updateTenant } = useTenant();
  const { user, staffSeats } = useAuth();
  const { db, addNotification, logAudit } = useStore();
  const [state, setState] = useState<BillingState>(() => readState(tenants));
  const stateRef = useRef(state);
  stateRef.current = state;

  const actor = user?.name ?? "System";

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage full — keep running in memory
    }
  }, [state]);

  /* Keep every workspace represented, even ones created after seeding. */
  useEffect(() => {
    setState((prev) => {
      const missing = tenants.filter((tenant) => !prev.subscriptions[tenant.id]);
      if (missing.length === 0) return prev;
      const subscriptions = { ...prev.subscriptions };
      missing.forEach((tenant) => {
        const planId = normalizePlanId(tenant.plan);
        subscriptions[tenant.id] = makeSubscription(
          tenant.id,
          planId,
          planId === "free" ? "free" : "trial",
          "monthly",
          tenant.createdAt,
          tenant.trialEndsAt,
        );
      });
      return { ...prev, subscriptions };
    });
  }, [tenants]);

  const notify = useCallback(
    (hotelId: string, title: string, message: string, type: NotificationType = "system", link = "/subscription") => {
      if (hotelId === currentTenant.id) {
        addNotification({ type, title, message, audience: "all", link, actor: "Stayora Billing" });
      } else {
        // The hotel's workspace is not loaded in this session — persist the
        // notice into its database so it is there the next time it is opened.
        pushWorkspaceNotification(
          hotelId,
          { type, title, message, link, actor: "Stayora Billing" },
          tenants.find((item) => item.id === hotelId),
        );
      }
    },
    [addNotification, currentTenant.id, tenants],
  );

  const auditTenant = useCallback(
    (hotelId: string, action: string) => {
      if (hotelId !== currentTenant.id) return;
      logAudit(action, "Subscription");
    },
    [currentTenant.id, logAudit],
  );

  const pushEvent = (
    prev: BillingState,
    event: Omit<SubscriptionEvent, "id" | "at">,
  ): SubscriptionEvent[] => [{ ...event, id: uid("evt"), at: nowISO() }, ...prev.events].slice(0, 500);

  /** Derived helpers ------------------------------------------------- */

  const subscriptionFor = useCallback(
    (hotelId: string): Subscription => {
      const existing = stateRef.current.subscriptions[hotelId];
      if (existing) return existing;
      const tenant = tenants.find((item) => item.id === hotelId);
      const planId = normalizePlanId(tenant?.plan);
      return makeSubscription(
        hotelId,
        planId,
        planId === "free" ? "free" : "trial",
        "monthly",
        tenant?.createdAt ?? nowISO(),
        tenant?.trialEndsAt ?? nowISO(),
      );
    },
    [tenants],
  );

  const subscription = useMemo(() => {
    const base = subscriptionFor(currentTenant.id);
    return { ...base, status: effectiveStatus(base) };
  }, [subscriptionFor, currentTenant.id]);

  const billingModelFor = useCallback(
    (hotelId: string): BillingModel => stateRef.current.billingModels[hotelId] ?? "subscription",
    [],
  );

  const consentFor = useCallback(
    (hotelId: string): CommissionConsent | null => stateRef.current.consents[hotelId] ?? null,
    [],
  );

  const billingModel: BillingModel = state.billingModels[currentTenant.id] ?? "subscription";
  const isCommission = billingModel === "commission";
  const commissionConsent = state.consents[currentTenant.id] ?? null;

  const commissionInvoices = useMemo(
    () =>
      state.commissionInvoices.filter(
        (invoice) =>
          invoice.hotelId === currentTenant.id && invoice.status !== "draft" && invoice.status !== "void",
      ),
    [state.commissionInvoices, currentTenant.id],
  );

  const commissionUsageFor = useCallback(
    (hotelId: string, period: string): CommissionUsage => {
      const bounds = periodBounds(period);
      const isCurrent = hotelId === currentTenant.id;
      const sales = isCurrent
        ? computeRoomSales(db.reservations, bounds.period)
        : readWorkspaceRoomSales(
            hotelId,
            bounds.period,
            tenants.find((item) => item.id === hotelId),
          );
      return {
        period: bounds.period,
        periodStart: bounds.start,
        periodEnd: bounds.end,
        roomsSold: sales.roomsSold,
        reservations: sales.reservations,
        roomRevenue: sales.roomRevenue,
        ratePct: COMMISSION_RATE_PCT,
        commission: computeCommission(sales.roomRevenue, COMMISSION_RATE_PCT),
      };
    },
    [currentTenant.id, db.reservations, tenants],
  );

  const plan = useMemo(
    () => planFor(isCommission ? "professional" : subscription.planId, state.settings),
    [isCommission, subscription.planId, state.settings],
  );

  const addOns = useMemo(
    () => state.addOns.filter((entry) => entry.hotelId === currentTenant.id),
    [state.addOns, currentTenant.id],
  );

  const addOnIds = useMemo(
    () => addOns.filter((entry) => entry.status === "active").map((entry) => entry.addOnId),
    [addOns],
  );

  const invoices = useMemo(
    () => state.invoices.filter((invoice) => invoice.hotelId === currentTenant.id),
    [state.invoices, currentTenant.id],
  );

  const transactions = useMemo(
    () => state.transactions.filter((txn) => txn.hotelId === currentTenant.id),
    [state.transactions, currentTenant.id],
  );

  const events = useMemo(
    () => state.events.filter((event) => event.hotelId === currentTenant.id),
    [state.events, currentTenant.id],
  );

  const paymentMethods = useMemo(
    () => state.paymentMethods.filter((method) => method.hotelId === currentTenant.id),
    [state.paymentMethods, currentTenant.id],
  );

  const outstanding = useMemo(
    () =>
      invoices
        .filter((invoice) => invoice.status === "open" || invoice.status === "overdue")
        .reduce((sum, invoice) => sum + invoice.total, 0),
    [invoices],
  );

  const monthlyTotal = useMemo(
    () =>
      isCommission
        ? 0
        : subscription.planId === "free"
          ? addOnMonthlyTotal(addOnIds, state.settings)
          : (subscription.cycle === "yearly"
              ? Math.round((priceFor(subscription.planId, "yearly", state.settings) / 12) * 100) / 100
              : priceFor(subscription.planId, "monthly", state.settings)) + addOnMonthlyTotal(addOnIds, state.settings),
    [isCommission, subscription.planId, subscription.cycle, addOnIds, state.settings],
  );

  const usable = isCommission
    ? subscription.status !== "suspended"
    : isSubscriptionUsable(subscription.status) && subscription.status !== "suspended";

  /* Publish the authoritative snapshot for mutation-level guards. */
  const liveEntitlements = useMemo(
    () =>
      isCommission
        ? commissionEntitlements(state.settings)
        : resolveEntitlements(subscription.planId, addOnIds, state.settings),
    [isCommission, subscription.planId, addOnIds, state.settings],
  );

  const liveUsage = useMemo(() => {
    const month = new Date().toISOString().slice(0, 7);
    return {
      rooms: db.rooms.length,
      staff: staffSeats,
      properties: currentTenant.branches.length,
      reservationsThisMonth: db.reservations.filter(
        (reservation) => reservation.createdAt.slice(0, 7) === month && reservation.status !== "cancelled",
      ).length,
      storageGb: Math.round(db.documents.reduce((sum, doc) => sum + sizeToGb(doc.size), 0) * 100) / 100,
    };
  }, [db.rooms, staffSeats, db.documents, db.reservations, currentTenant.branches.length]);

  useEffect(() => {
    registerBillingSnapshot({
      hotelId: currentTenant.id,
      planId: liveEntitlements.planId,
      status: subscription.status,
      usable,
      limits: liveEntitlements.limits,
      usage: liveUsage,
      modules: liveEntitlements.modules,
      settings: state.settings,
    });
    return () => registerBillingSnapshot(null);
  }, [currentTenant.id, liveEntitlements, subscription.status, usable, liveUsage, state.settings]);

  /* Lifecycle ------------------------------------------------------- */

  const changePlan = useCallback(
    (hotelId: string, planId: PlanId, cycle: BillingCycle): BillingInvoice | null => {
      const previous = subscriptionFor(hotelId);
      const previousPlan = previous.planId;
      const wasCommission = stateRef.current.billingModels[hotelId] === "commission";
      if (previousPlan === planId && previous.cycle === cycle && !wasCommission) return null;

      const settings = stateRef.current.settings;
      const target = planFor(planId, settings);
      const now = nowISO();
      const isFree = planId === "free";
      const expiresAt = isFree
        ? addBillingPeriod(now, "yearly")
        : addBillingPeriod(now, cycle);
      const activeAddOns = stateRef.current.addOns
        .filter((entry) => entry.hotelId === hotelId && entry.status === "active")
        .map((entry) => entry.addOnId);
      const draft = draftInvoice(planId, cycle, activeAddOns, settings, 0);
      const upgrade = planId !== "free" && draft.total > 0;

      const invoice: BillingInvoice | null = upgrade
        ? {
            id: uid("inv"),
            number: invoiceNumber(stateRef.current.invoices.length),
            hotelId,
            planId,
            cycle,
            issuedAt: now,
            dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
            subtotal: draft.subtotal,
            tax: draft.tax,
            total: draft.total,
            currency: "USD",
            status: "open",
            lines: draft.lines,
          }
        : null;

      setState((prev) => {
        const next: Subscription = {
          ...prev.subscriptions[hotelId],
          ...previous,
          planId,
          cycle,
          status: isFree ? "free" : "active",
          startedAt: now,
          expiresAt,
          nextBillingDate: expiresAt,
          autoRenew: !isFree,
          graceEndsAt: isFree ? undefined : new Date(new Date(expiresAt).getTime() + settings.graceDays * 86_400_000).toISOString(),
          cancelledAt: undefined,
          previousPlanId: previousPlan,
          updatedAt: now,
        };
        return {
          ...prev,
          billingModels: { ...prev.billingModels, [hotelId]: "subscription" },
          subscriptions: { ...prev.subscriptions, [hotelId]: next },
          invoices: invoice ? [invoice, ...prev.invoices] : prev.invoices,
          events: pushEvent(prev, {
            hotelId,
            type: previousPlan === "free" ? "created" : planId === "free" ? "cancelled" : isDowngrade(previousPlan, planId) ? "downgraded" : "upgraded",
            detail: `${target.name} · ${cycle}${wasCommission ? " · switched from pay-as-you-sell" : previousPlan !== planId ? ` · was ${planFor(previousPlan, settings).name}` : ""}`,
            actor,
            source: hotelId === currentTenant.id ? "hotel" : "platform",
            amount: draft.total,
          }),
        };
      });

      updateTenant(hotelId, { plan: planId });
      auditTenant(hotelId, `Subscription changed to ${target.name} (${cycle})`);
      notify(
        hotelId,
        previousPlan === "free" ? "Subscription activated" : "Plan updated",
        `Your workspace is now on ${target.name} (${cycle}). ${upgrade ? `Invoice ${invoice?.number ?? ""} is ready.` : ""}`.trim(),
        "payment",
      );
      return invoice;
    },
    [actor, auditTenant, currentTenant.id, notify, subscriptionFor, updateTenant],
  );

  const assignPlan = useCallback(
    (hotelId: string, planId: PlanId, cycle: BillingCycle, days = 30) => {
      const settings = stateRef.current.settings;
      const now = nowISO();
      const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
      setState((prev) => {
        const previous = prev.subscriptions[hotelId] ?? subscriptionFor(hotelId);
        const next: Subscription = {
          ...previous,
          planId,
          cycle,
          status: planId === "free" ? "free" : "active",
          expiresAt: planId === "free" ? addBillingPeriod(now, "yearly") : expiresAt,
          nextBillingDate: planId === "free" ? addBillingPeriod(now, "yearly") : expiresAt,
          autoRenew: planId !== "free",
          cancelledAt: undefined,
          graceEndsAt: new Date(new Date(expiresAt).getTime() + settings.graceDays * 86_400_000).toISOString(),
          previousPlanId: previous.planId,
          updatedAt: now,
        };
        return {
          ...prev,
          billingModels: { ...prev.billingModels, [hotelId]: "subscription" },
          subscriptions: { ...prev.subscriptions, [hotelId]: next },
          events: pushEvent(prev, {
            hotelId,
            type: "plan_assigned",
            detail: `Platform assigned ${planFor(planId, settings).name} for ${days} days`,
            actor,
            source: "platform",
          }),
        };
      });
      updateTenant(hotelId, { plan: planId, status: planId === "free" ? "trial" : "active" });
      notify(hotelId, "Plan assigned", `The platform team moved this workspace to ${planFor(planId, settings).name}.`, "system");
    },
    [actor, notify, subscriptionFor, updateTenant],
  );

  /**
   * One-shot platform override for the admin console. Keeps the subscription,
   * the workspace status and the audit trail in sync so an operator can change
   * a plan, pause access or move the renewal date without editing data.
   */
  const adminUpdateSubscription = useCallback(
    (
      hotelId: string,
      patch: {
        planId?: PlanId;
        cycle?: BillingCycle;
        status?: SubscriptionStatus;
        expiresAt?: string;
        autoRenew?: boolean;
      },
    ) => {
      const settings = stateRef.current.settings;
      const now = nowISO();
      setState((prev) => {
        const current = prev.subscriptions[hotelId] ?? subscriptionFor(hotelId);
        const planId = patch.planId ?? current.planId;
        const cycle = patch.cycle ?? current.cycle;
        const status = patch.status ?? current.status;
        const expiresAt = patch.expiresAt ?? current.expiresAt;
        const next: Subscription = {
          ...current,
          planId,
          cycle,
          status,
          expiresAt,
          nextBillingDate: expiresAt,
          autoRenew: patch.autoRenew ?? current.autoRenew,
          cancelledAt: status === "cancelled" ? current.cancelledAt ?? now : undefined,
          graceEndsAt: new Date(
            new Date(expiresAt).getTime() + settings.graceDays * 86_400_000,
          ).toISOString(),
          updatedAt: now,
        };
        return {
          ...prev,
          billingModels: { ...prev.billingModels, [hotelId]: "subscription" },
          subscriptions: { ...prev.subscriptions, [hotelId]: next },
          events: pushEvent(prev, {
            hotelId,
            type: "plan_assigned",
            detail: `Platform updated access · ${planFor(planId, settings).name} · ${status.replace("_", " ")} · renews ${new Date(expiresAt).toLocaleDateString("en-GB")}`,
            actor,
            source: "platform",
          }),
        };
      });

      const tenantStatus =
        patch.status === "suspended"
          ? "suspended"
          : patch.status === "trial" || patch.status === "free"
            ? "trial"
            : patch.status
              ? "active"
              : undefined;
      updateTenant(hotelId, {
        ...(patch.planId ? { plan: patch.planId } : {}),
        ...(tenantStatus ? { status: tenantStatus } : {}),
      });
      notify(
        hotelId,
        "Subscription updated",
        "The platform team updated your plan and access dates.",
        "system",
      );
    },
    [actor, notify, subscriptionFor, updateTenant],
  );

  const cancelSubscription = useCallback(
    (hotelId: string) => {
      const now = nowISO();
      const current = subscriptionFor(hotelId);
      setState((prev) => ({
        ...prev,
        subscriptions: {
          ...prev.subscriptions,
          [hotelId]: { ...current, status: "cancelled", autoRenew: false, cancelledAt: now, updatedAt: now },
        },
        events: pushEvent(prev, {
          hotelId,
          type: "cancelled",
          detail: `Auto-renewal cancelled · access until ${new Date(current.expiresAt).toLocaleDateString("en-GB")}`,
          actor,
          source: "hotel",
        }),
      }));
      notify(hotelId, "Subscription cancelled", "Auto-renewal is off. You keep access until the end of the paid period.", "system");
      auditTenant(hotelId, "Cancelled subscription auto-renewal");
    },
    [actor, auditTenant, notify, subscriptionFor],
  );

  const resumeSubscription = useCallback(
    (hotelId: string) => {
      const current = subscriptionFor(hotelId);
      setState((prev) => ({
        ...prev,
        subscriptions: {
          ...prev.subscriptions,
          [hotelId]: { ...current, status: current.planId === "free" ? "free" : "active", autoRenew: current.planId !== "free", cancelledAt: undefined, updatedAt: nowISO() },
        },
        events: pushEvent(prev, {
          hotelId,
          type: "resumed",
          detail: "Auto-renewal restored",
          actor,
          source: "hotel",
        }),
      }));
      notify(hotelId, "Subscription resumed", "Auto-renewal is back on for this workspace.", "system");
    },
    [actor, notify, subscriptionFor],
  );

  const renewSubscription = useCallback(
    (hotelId: string): BillingInvoice | null => {
      const current = subscriptionFor(hotelId);
      if (current.planId === "free") return null;
      const settings = stateRef.current.settings;
      const activeAddOns = stateRef.current.addOns
        .filter((entry) => entry.hotelId === hotelId && entry.status === "active")
        .map((entry) => entry.addOnId);
      const draft = draftInvoice(current.planId, current.cycle, activeAddOns, settings, 0);
      const base = new Date(current.expiresAt).getTime() > Date.now() ? current.expiresAt : nowISO();
      const expiresAt = addBillingPeriod(base, current.cycle);
      const invoice: BillingInvoice = {
        id: uid("inv"),
        number: invoiceNumber(stateRef.current.invoices.length),
        hotelId,
        planId: current.planId,
        cycle: current.cycle,
        issuedAt: nowISO(),
        dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        subtotal: draft.subtotal,
        tax: draft.tax,
        total: draft.total,
        currency: "USD",
        status: "open",
        lines: draft.lines,
      };

      setState((prev) => {
        return {
          ...prev,
          invoices: [invoice, ...prev.invoices],
          subscriptions: {
            ...prev.subscriptions,
            [hotelId]: {
              ...current,
              status: "active",
              expiresAt,
              nextBillingDate: expiresAt,
              graceEndsAt: new Date(new Date(expiresAt).getTime() + settings.graceDays * 86_400_000).toISOString(),
              cancelledAt: undefined,
              autoRenew: true,
              updatedAt: nowISO(),
            },
          },
          events: pushEvent(prev, {
            hotelId,
            type: "renewed",
            detail: `Renewed ${planFor(current.planId, settings).name} until ${new Date(expiresAt).toLocaleDateString("en-GB")}`,
            actor,
            source: "hotel",
            amount: draft.total,
          }),
        };
      });
      notify(hotelId, "Renewal invoice issued", `Invoice ${invoice.number} is ready for payment.`, "payment");
      return invoice;
    },
    [actor, notify, subscriptionFor],
  );

  const extendSubscription = useCallback(
    (hotelId: string, days: number) => {
      const current = subscriptionFor(hotelId);
      const base = new Date(current.expiresAt).getTime() > Date.now() ? current.expiresAt : nowISO();
      const expiresAt = new Date(new Date(base).getTime() + days * 86_400_000).toISOString();
      setState((prev) => ({
        ...prev,
        subscriptions: {
          ...prev.subscriptions,
          [hotelId]: { ...current, status: "active", expiresAt, nextBillingDate: expiresAt, updatedAt: nowISO() },
        },
        events: pushEvent(prev, {
          hotelId,
          type: "extended",
          detail: `Extended by ${days} days to ${new Date(expiresAt).toLocaleDateString("en-GB")}`,
          actor,
          source: "platform",
        }),
      }));
      notify(hotelId, "Subscription extended", `Access extended by ${days} days.`, "system");
    },
    [actor, notify, subscriptionFor],
  );

  const suspendSubscription = useCallback(
    (hotelId: string, reason = "Payment failed") => {
      const current = subscriptionFor(hotelId);
      setState((prev) => ({
        ...prev,
        subscriptions: { ...prev.subscriptions, [hotelId]: { ...current, status: "suspended", updatedAt: nowISO() } },
        events: pushEvent(prev, {
          hotelId,
          type: "suspended",
          detail: reason,
          actor,
          source: "platform",
        }),
      }));
      updateTenant(hotelId, { status: "suspended" });
      notify(hotelId, "Workspace suspended", reason, "system");
    },
    [actor, notify, subscriptionFor, updateTenant],
  );

  const reactivateSubscription = useCallback(
    (hotelId: string) => {
      const current = subscriptionFor(hotelId);
      const status: SubscriptionStatus = current.planId === "free" ? "free" : "active";
      const expiresAt = new Date(current.expiresAt).getTime() > Date.now() ? current.expiresAt : addBillingPeriod(nowISO(), current.cycle);
      setState((prev) => ({
        ...prev,
        subscriptions: {
          ...prev.subscriptions,
          [hotelId]: { ...current, status, expiresAt, nextBillingDate: expiresAt, graceEndsAt: new Date(new Date(expiresAt).getTime() + prev.settings.graceDays * 86_400_000).toISOString(), updatedAt: nowISO() },
        },
        events: pushEvent(prev, {
          hotelId,
          type: "reactivated",
          detail: "Workspace reactivated",
          actor,
          source: "platform",
        }),
      }));
      updateTenant(hotelId, { status: "active" });
      notify(hotelId, "Workspace reactivated", "Your team can sign in and use every module on the plan.", "system");
    },
    [actor, notify, subscriptionFor, updateTenant],
  );

  const issueCredit = useCallback(
    (hotelId: string, amount: number, note: string) => {
      const current = subscriptionFor(hotelId);
      setState((prev) => ({
        ...prev,
        subscriptions: {
          ...prev.subscriptions,
          [hotelId]: { ...current, creditBalance: current.creditBalance + amount, updatedAt: nowISO() },
        },
        events: pushEvent(prev, {
          hotelId,
          type: "credit_issued",
          detail: note || `$${amount} credit issued`,
          actor,
          source: "platform",
          amount,
        }),
      }));
      notify(hotelId, "Credit applied", `$${amount} was credited to this workspace.`, "payment");
    },
    [actor, notify, subscriptionFor],
  );

  const addAddOn = useCallback(
    (hotelId: string, addOnId: string) => {
      const addOn = stateRef.current.settings.addOns.find((item) => item.id === addOnId);
      if (!addOn) return;
      setState((prev) => {
        const existing = prev.addOns.find(
          (entry) => entry.hotelId === hotelId && entry.addOnId === addOnId && entry.status === "active",
        );
        if (existing) return prev;
        return {
          ...prev,
          addOns: [
            { id: uid("addon-sub"), hotelId, addOnId, status: "active", startedAt: nowISO() },
            ...prev.addOns,
          ],
          events: pushEvent(prev, {
            hotelId,
            type: "addon_added",
            detail: `${addOn.name} activated`,
            actor,
            source: "hotel",
            amount: addOn.priceMonthly,
          }),
        };
      });
      notify(hotelId, "Add-on activated", `${addOn.name} is now part of this workspace.`, "payment");
    },
    [actor, notify],
  );

  const cancelAddOn = useCallback(
    (hotelId: string, addOnId: string) => {
      const addOn = stateRef.current.settings.addOns.find((item) => item.id === addOnId);
      setState((prev) => ({
        ...prev,
        addOns: prev.addOns.map((entry) =>
          entry.hotelId === hotelId && entry.addOnId === addOnId && entry.status === "active"
            ? { ...entry, status: "cancelled", cancelledAt: nowISO() }
            : entry,
        ),
        events: pushEvent(prev, {
          hotelId,
          type: "addon_cancelled",
          detail: `${addOn?.name ?? "Add-on"} cancelled`,
          actor,
          source: "hotel",
        }),
      }));
    },
    [actor],
  );

  const addPaymentMethod = useCallback(
    (hotelId: string, provider: string, brand: string, last4: string, expiry: string) => {
      setState((prev) => ({
        ...prev,
        paymentMethods: [
          ...prev.paymentMethods.filter((method) => method.hotelId !== hotelId).map((method) => ({ ...method, isDefault: false })),
          { id: uid("pm"), hotelId, provider, brand, last4, expiry, isDefault: true },
        ],
      }));
    },
    [],
  );

  const recordPayment = useCallback(
    (input: { invoiceId: string; provider: string; reference: string; idempotencyKey: string }): BillingTransaction | null => {
      const existing = stateRef.current.transactions.find(
        (txn) => txn.idempotencyKey === input.idempotencyKey,
      );
      if (existing) return existing;

      const invoice = stateRef.current.invoices.find((item) => item.id === input.invoiceId);
      if (!invoice) return null;
      const txn: BillingTransaction = {
        id: uid("txn"),
        hotelId: invoice.hotelId,
        invoiceId: invoice.id,
        at: nowISO(),
        amount: invoice.total,
        currency: "USD",
        provider: input.provider,
        status: "succeeded",
        reference: input.reference,
        idempotencyKey: input.idempotencyKey,
        description: `${invoice.number} · ${planFor(invoice.planId, stateRef.current.settings).name}`,
      };

      setState((prev) => {
        const current = prev.subscriptions[invoice.hotelId] ?? subscriptionFor(invoice.hotelId);
        return {
          ...prev,
          invoices: prev.invoices.map((item) =>
            item.id === invoice.id ? { ...item, status: "paid", paidAt: nowISO(), provider: input.provider, reference: input.reference } : item,
          ),
          transactions: [txn, ...prev.transactions],
          subscriptions: {
            ...prev.subscriptions,
            [invoice.hotelId]: {
              ...current,
              status: current.planId === "free" ? "free" : "active",
              graceEndsAt: undefined,
              updatedAt: nowISO(),
            },
          },
          events: pushEvent(prev, {
            hotelId: invoice.hotelId,
            type: "payment_succeeded",
            detail: `${invoice.number} paid via ${input.provider}`,
            actor,
            source: invoice.hotelId === currentTenant.id ? "hotel" : "platform",
            amount: invoice.total,
          }),
        };
      });

      notify(invoice.hotelId, "Payment received", `Invoice ${invoice.number} was paid successfully.`, "payment");
      auditTenant(invoice.hotelId, `Paid subscription invoice ${invoice.number}`);
      return txn;
    },
    [actor, auditTenant, currentTenant.id, notify, subscriptionFor],
  );

  const recordFailedPayment = useCallback(
    (invoiceId: string, provider: string, reason: string) => {
      const invoice = stateRef.current.invoices.find((item) => item.id === invoiceId);
      if (!invoice) return;
      const txn: BillingTransaction = {
        id: uid("txn"),
        hotelId: invoice.hotelId,
        invoiceId,
        at: nowISO(),
        amount: invoice.total,
        currency: "USD",
        provider,
        status: "failed",
        reference: `fail_${Date.now().toString(36)}`,
        idempotencyKey: uid("attempt"),
        description: reason,
      };
      setState((prev) => {
        const current = prev.subscriptions[invoice.hotelId] ?? subscriptionFor(invoice.hotelId);
        return {
          ...prev,
          transactions: [txn, ...prev.transactions],
          invoices: prev.invoices.map((item) => (item.id === invoiceId ? { ...item, status: "overdue" } : item)),
          subscriptions: {
            ...prev.subscriptions,
            [invoice.hotelId]: { ...current, status: "past_due", updatedAt: nowISO() },
          },
          events: pushEvent(prev, {
            hotelId: invoice.hotelId,
            type: "payment_failed",
            detail: `${invoice.number} · ${reason}`,
            actor,
            source: "system",
            amount: invoice.total,
          }),
        };
      });
      notify(invoice.hotelId, "Payment failed", `We could not collect payment for ${invoice.number}. ${reason}`, "payment");
    },
    [actor, notify, subscriptionFor],
  );

  const updateSettings = useCallback(
    (patch: Partial<PlanSettings>) => {
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
        events: pushEvent(prev, {
          hotelId: "platform",
          type: "settings_updated",
          detail: "Plan configuration updated",
          actor,
          source: "platform",
        }),
      }));
    },
    [actor],
  );

  /* Pay-as-you-sell (commission) ------------------------------------ */

  const switchToCommission = useCallback(
    (
      hotelId: string,
      input: { accepted: boolean; acceptedByName: string; acceptedByEmail: string },
    ): { ok: boolean; error?: string } => {
      if (!input.accepted) {
        return { ok: false, error: "Tick the consent checkbox to continue without a subscription." };
      }
      const currentSub = stateRef.current.subscriptions[hotelId] ?? subscriptionFor(hotelId);
      const tenant = tenants.find((item) => item.id === hotelId);
      if (currentSub.status === "suspended" || tenant?.status === "suspended") {
        return {
          ok: false,
          error: "This workspace is suspended. Ask the Stayora team to reactivate it before changing billing.",
        };
      }

      const already = stateRef.current.billingModels[hotelId] === "commission";
      const now = nowISO();
      const acceptedByName = input.acceptedByName.trim() || tenant?.ownerName || "Workspace owner";
      const acceptedByEmail = (input.acceptedByEmail.trim() || tenant?.ownerEmail || "").toLowerCase();

      const prev = stateRef.current;
      const consent: CommissionConsent = {
        hotelId,
        ratePct: COMMISSION_RATE_PCT,
        consentedAt: now,
        acceptedBy: acceptedByName,
        acceptedByEmail,
        version: COMMISSION_CONSENT_VERSION,
      };
      const keepExisting = prev.billingModels[hotelId] === "commission" && prev.consents[hotelId];
      const next: BillingState = {
        ...prev,
        billingModels: { ...prev.billingModels, [hotelId]: "commission" },
        consents: { ...prev.consents, [hotelId]: keepExisting ? prev.consents[hotelId] : consent },
        events: keepExisting
          ? prev.events
          : pushEvent(prev, {
              hotelId,
              type: "commission_enabled",
              detail: `Switched to pay-as-you-sell · ${COMMISSION_RATE_PCT}% of rooms sold monthly · consent accepted by ${acceptedByName}`,
              actor: acceptedByName,
              source: hotelId === currentTenant.id ? "hotel" : "platform",
            }),
      };
      stateRef.current = next;
      setState(next);
      // Persist immediately: a brand-new workspace signs up by switching tenant,
      // which remounts this provider before the state update commits, so the
      // stored copy is what the new workspace loads.
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // storage unavailable — the in-memory update still applies
      }

      if (!already) {
        auditTenant(hotelId, `Switched to pay-as-you-sell (${COMMISSION_RATE_PCT}% commission) with recorded consent`);
        notify(
          hotelId,
          "Pay as you sell is active",
          `No subscription fee. Stayora will invoice ${COMMISSION_RATE_PCT}% of the rooms you sell each month.`,
          "system",
        );
      }
      return { ok: true };
    },
    [auditTenant, currentTenant.id, notify, subscriptionFor, tenants],
  );

  const switchToSubscription = useCallback(
    (hotelId: string) => {
      if ((stateRef.current.billingModels[hotelId] ?? "subscription") !== "commission") return;
      setState((prev) => {
        const current = prev.subscriptions[hotelId] ?? subscriptionFor(hotelId);
        const settings = prev.settings;
        const now = nowISO();
        const expiresAt = addBillingPeriod(now, "yearly");
        // Leaving pay-as-you-sell drops the workspace onto the free plan; it can
        // then pick Starter or Professional from the plans tab (paid at checkout).
        const next: Subscription = {
          ...current,
          planId: "free",
          cycle: "monthly",
          status: "free",
          startedAt: now,
          expiresAt,
          nextBillingDate: expiresAt,
          autoRenew: false,
          cancelledAt: undefined,
          graceEndsAt: undefined,
          previousPlanId: current.planId,
          updatedAt: now,
        };
        return {
          ...prev,
          billingModels: { ...prev.billingModels, [hotelId]: "subscription" },
          subscriptions: { ...prev.subscriptions, [hotelId]: next },
          events: pushEvent(prev, {
            hotelId,
            type: "commission_disabled",
            detail: "Left pay-as-you-sell — back on subscription billing (Free plan)",
            actor,
            source: hotelId === currentTenant.id ? "hotel" : "platform",
          }),
        };
      });
      updateTenant(hotelId, { plan: "free" });
      auditTenant(hotelId, "Left pay-as-you-sell billing");
      notify(
        hotelId,
        "Back to subscription billing",
        "Pay-as-you-sell has ended. You are on the Free plan — pick a subscription plan any time to unlock more capacity.",
        "system",
      );
    },
    [actor, auditTenant, currentTenant.id, notify, subscriptionFor, updateTenant],
  );

  const createCommissionInvoice = useCallback(
    (
      hotelId: string,
      periodInput: string,
      notes?: string,
      sendTo?: string,
    ): CommissionInvoice | null => {
      const tenant = tenants.find((item) => item.id === hotelId);
      if (!tenant) return null;
      if ((stateRef.current.billingModels[hotelId] ?? "subscription") !== "commission") return null;

      const usage = commissionUsageFor(hotelId, periodInput);
      if (usage.roomsSold <= 0 || usage.commission <= 0) return null;
      const existing = stateRef.current.commissionInvoices.find(
        (invoice) =>
          invoice.hotelId === hotelId && invoice.period === usage.period && invoice.status !== "void",
      );
      if (existing) return null;

      const now = nowISO();
      const year = Number(usage.period.slice(0, 4)) || new Date().getFullYear();
      const recipient = sendTo?.trim() || undefined;
      const dueAt = recipient
        ? new Date(Date.now() + COMMISSION_PAYMENT_TERMS_DAYS * 86_400_000).toISOString()
        : undefined;
      const invoice: CommissionInvoice = {
        id: uid("cinv"),
        number: commissionInvoiceNumber(stateRef.current.commissionInvoices.length, year),
        hotelId,
        period: usage.period,
        periodStart: usage.periodStart,
        periodEnd: usage.periodEnd,
        roomsSold: usage.roomsSold,
        reservations: usage.reservations,
        roomRevenue: usage.roomRevenue,
        ratePct: usage.ratePct,
        commission: usage.commission,
        currency: tenant.currency,
        status: recipient ? "sent" : "draft",
        createdAt: now,
        createdBy: actor,
        sentAt: recipient ? now : undefined,
        dueAt,
        sentTo: recipient,
        notes: notes?.trim() || undefined,
      };

      setState((prev) => ({
        ...prev,
        commissionInvoices: [invoice, ...prev.commissionInvoices],
        events: pushEvent(prev, {
          hotelId,
          type: recipient ? "commission_invoice_sent" : "commission_invoice_created",
          detail: recipient
            ? `Commission invoice ${invoice.number} raised and sent to ${recipient} · ${periodLabel(invoice.period)} · ${invoice.roomsSold} room-nights · ${formatMoney(invoice.commission, invoice.currency, 2)}${dueAt ? ` · due ${new Date(dueAt).toLocaleDateString("en-GB")}` : ""}`
            : `Draft commission invoice ${invoice.number} · ${periodLabel(invoice.period)} · ${invoice.roomsSold} room-nights · ${formatMoney(invoice.commission, invoice.currency, 2)}`,
          actor,
          source: "platform",
          amount: invoice.commission,
          currency: invoice.currency,
        }),
      }));

      if (recipient && dueAt) {
        notify(
          hotelId,
          "Commission invoice issued",
          `Invoice ${invoice.number} for ${periodLabel(invoice.period)}: ${formatMoney(invoice.commission, invoice.currency, 2)} (${invoice.ratePct}% of ${invoice.roomsSold} room-nights sold). Due ${new Date(dueAt).toLocaleDateString("en-GB")}.`,
          "payment",
        );
        auditTenant(hotelId, `Sent commission invoice ${invoice.number}`);
      }
      return invoice;
    },
    [actor, auditTenant, commissionUsageFor, notify, tenants],
  );

  const sendCommissionInvoice = useCallback(
    (invoiceId: string, sentTo?: string): CommissionInvoice | null => {
      const invoice = stateRef.current.commissionInvoices.find((item) => item.id === invoiceId);
      if (!invoice || invoice.status === "paid" || invoice.status === "void") return null;

      const tenant = tenants.find((item) => item.id === invoice.hotelId);
      const recipient = sentTo?.trim() || tenant?.ownerEmail || "billing@stayora.app";
      const now = nowISO();
      const firstSend = invoice.status === "draft" || !invoice.sentAt;
      const dueAt =
        invoice.dueAt ?? new Date(Date.now() + COMMISSION_PAYMENT_TERMS_DAYS * 86_400_000).toISOString();
      const updated: CommissionInvoice = {
        ...invoice,
        status: invoice.status === "overdue" ? "overdue" : "sent",
        sentAt: firstSend ? now : invoice.sentAt,
        dueAt,
        sentTo: recipient,
      };

      setState((prev) => ({
        ...prev,
        commissionInvoices: prev.commissionInvoices.map((item) =>
          item.id === invoiceId ? updated : item,
        ),
        events: pushEvent(prev, {
          hotelId: invoice.hotelId,
          type: "commission_invoice_sent",
          detail: `Commission invoice ${invoice.number} sent to ${recipient} · ${periodLabel(invoice.period)} · ${formatMoney(invoice.commission, invoice.currency, 2)} due ${new Date(dueAt).toLocaleDateString("en-GB")}`,
          actor,
          source: "platform",
          amount: invoice.commission,
          currency: invoice.currency,
        }),
      }));
      notify(
        invoice.hotelId,
        "Commission invoice issued",
        `Invoice ${invoice.number} for ${periodLabel(invoice.period)}: ${formatMoney(invoice.commission, invoice.currency, 2)} (${invoice.ratePct}% of ${invoice.roomsSold} room-nights sold). Due ${new Date(dueAt).toLocaleDateString("en-GB")}.`,
        "payment",
      );
      auditTenant(invoice.hotelId, `Sent commission invoice ${invoice.number}`);
      return updated;
    },
    [actor, auditTenant, notify, tenants],
  );

  const markCommissionInvoicePaid = useCallback(
    (invoiceId: string, reference?: string) => {
      const invoice = stateRef.current.commissionInvoices.find((item) => item.id === invoiceId);
      if (!invoice || invoice.status === "paid" || invoice.status === "void") return;
      const now = nowISO();
      const ref = reference?.trim() || undefined;
      setState((prev) => ({
        ...prev,
        commissionInvoices: prev.commissionInvoices.map((item) =>
          item.id === invoiceId
            ? { ...item, status: "paid", paidAt: now, reference: ref ?? item.reference }
            : item,
        ),
        events: pushEvent(prev, {
          hotelId: invoice.hotelId,
          type: "commission_invoice_paid",
          detail: `Commission invoice ${invoice.number} marked paid${ref ? ` · ref ${ref}` : ""}`,
          actor,
          source: "platform",
          amount: invoice.commission,
          currency: invoice.currency,
        }),
      }));
      notify(
        invoice.hotelId,
        "Commission invoice paid",
        `Thank you — commission invoice ${invoice.number} has been marked as paid.`,
        "payment",
      );
      auditTenant(invoice.hotelId, `Marked commission invoice ${invoice.number} paid`);
    },
    [actor, auditTenant, notify],
  );

  const markCommissionInvoiceOverdue = useCallback(
    (invoiceId: string) => {
      const invoice = stateRef.current.commissionInvoices.find((item) => item.id === invoiceId);
      if (!invoice || invoice.status !== "sent") return;
      setState((prev) => ({
        ...prev,
        commissionInvoices: prev.commissionInvoices.map((item) =>
          item.id === invoiceId ? { ...item, status: "overdue" } : item,
        ),
        events: pushEvent(prev, {
          hotelId: invoice.hotelId,
          type: "commission_invoice_overdue",
          detail: `Commission invoice ${invoice.number} marked overdue`,
          actor,
          source: "platform",
          amount: invoice.commission,
          currency: invoice.currency,
        }),
      }));
      notify(
        invoice.hotelId,
        "Commission invoice overdue",
        `Commission invoice ${invoice.number} (${formatMoney(invoice.commission, invoice.currency, 2)}) is now overdue. Please settle it with the Stayora team.`,
        "payment",
      );
    },
    [actor, notify],
  );

  const voidCommissionInvoice = useCallback(
    (invoiceId: string) => {
      const invoice = stateRef.current.commissionInvoices.find((item) => item.id === invoiceId);
      if (!invoice || invoice.status === "paid" || invoice.status === "void") return;
      setState((prev) => ({
        ...prev,
        commissionInvoices: prev.commissionInvoices.map((item) =>
          item.id === invoiceId ? { ...item, status: "void" } : item,
        ),
        events: pushEvent(prev, {
          hotelId: invoice.hotelId,
          type: "commission_invoice_void",
          detail: `Commission invoice ${invoice.number} voided`,
          actor,
          source: "platform",
          amount: invoice.commission,
          currency: invoice.currency,
        }),
      }));
    },
    [actor],
  );

  /* Automatic status reconciliation -------------------------------- */

  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    const throttleKey = `stayora.billing.notice.${currentTenant.id}.${today}`;
    let alreadyNotified = false;
    try {
      alreadyNotified = localStorage.getItem(throttleKey) === "1";
    } catch {
      // ignore
    }

    const updates: Record<string, Subscription> = {};
    const notifications: { title: string; message: string; type: NotificationType }[] = [];

    Object.values(stateRef.current.subscriptions).forEach((sub) => {
      // Pay-as-you-sell workspaces are not gated by subscription expiry.
      if (stateRef.current.billingModels[sub.hotelId] === "commission") return;
      const next = effectiveStatus(sub);
      if (next === sub.status || (next !== "past_due" && next !== "expired")) return;
      updates[sub.hotelId] = { ...sub, status: next, updatedAt: nowISO() };
      if (sub.hotelId === currentTenant.id) {
        notifications.push({
          title: next === "past_due" ? "Payment past due" : "Subscription expired",
          message:
            next === "past_due"
              ? "We could not renew your plan. Update payment details during the grace period to avoid suspension."
              : "Your subscription has expired. Existing data is safe, but new records are blocked.",
          type: "payment",
        });
      }
    });

    if (Object.keys(updates).length > 0) {
      setState((prev) => ({ ...prev, subscriptions: { ...prev.subscriptions, ...updates } }));
    }

    // Commission invoices left unpaid past their due date become overdue.
    setState((prev) => {
      const reconciled = reconcileCommissionInvoices(prev.commissionInvoices);
      return reconciled === prev.commissionInvoices
        ? prev
        : { ...prev, commissionInvoices: reconciled };
    });

    if (!alreadyNotified && notifications.length > 0) {
      notifications.forEach((entry) =>
        addNotification({ ...entry, audience: "all", link: "/subscription", actor: "Stayora Billing" }),
      );
      try {
        localStorage.setItem(throttleKey, "1");
      } catch {
        // ignore
      }
    }
  }, [currentTenant.id, addNotification]);

  useEffect(() => {
    if ((stateRef.current.billingModels[currentTenant.id] ?? "subscription") === "commission") return;
    const sub = subscriptionFor(currentTenant.id);
    const days = daysUntil(sub.expiresAt);
    if (sub.planId === "free" || sub.status === "cancelled" || sub.status === "suspended") return;
    if (days < 0 || days > 7) return;
    const key = `stayora.billing.renewal.${sub.hotelId}.${sub.expiresAt.slice(0, 10)}`;
    try {
      if (localStorage.getItem(key) === "1") return;
      localStorage.setItem(key, "1");
    } catch {
      // ignore
    }
    addNotification({
      type: "payment",
      title: "Upcoming renewal",
      message: `Your ${planFor(sub.planId, state.settings).name} plan renews in ${days} day${days === 1 ? "" : "s"} (${new Date(sub.expiresAt).toLocaleDateString("en-GB")}).`,
      audience: "all",
      link: "/subscription",
      actor: "Stayora Billing",
    });
  }, [addNotification, currentTenant.id, state.settings, subscriptionFor]);

  const invoiceById = useCallback(
    (id: string) => state.invoices.find((invoice) => invoice.id === id),
    [state.invoices],
  );

  const removeWorkspaceBilling = useCallback((hotelId: string) => {
    setState((prev) => {
      const subscriptions = { ...prev.subscriptions };
      delete subscriptions[hotelId];
      const billingModels = { ...prev.billingModels };
      delete billingModels[hotelId];
      const consents = { ...prev.consents };
      delete consents[hotelId];
      return {
        ...prev,
        subscriptions,
        billingModels,
        consents,
        invoices: prev.invoices.filter((invoice) => invoice.hotelId !== hotelId),
        commissionInvoices: prev.commissionInvoices.filter((invoice) => invoice.hotelId !== hotelId),
        transactions: prev.transactions.filter((entry) => entry.hotelId !== hotelId),
        addOns: prev.addOns.filter((entry) => entry.hotelId !== hotelId),
        paymentMethods: prev.paymentMethods.filter((entry) => entry.hotelId !== hotelId),
        events: prev.events.filter((entry) => entry.hotelId !== hotelId),
      };
    });
  }, []);

  const value = useMemo<SubscriptionValue>(
    () => ({
      state,
      subscription,
      plan,
      settings: state.settings,
      addOnIds,
      addOns,
      invoices,
      transactions,
      events,
      paymentMethods,
      effective: subscription.status,
      usable,
      outstanding,
      monthlyTotal,
      changePlan,
      assignPlan,
      adminUpdateSubscription,
      cancelSubscription,
      resumeSubscription,
      renewSubscription,
      extendSubscription,
      suspendSubscription,
      reactivateSubscription,
      issueCredit,
      addAddOn,
      cancelAddOn,
      addPaymentMethod,
      recordPayment,
      recordFailedPayment,
      updateSettings,
      subscriptionFor,
      invoiceById,
      removeWorkspaceBilling,
      billingModel,
      commissionConsent,
      commissionRatePct: COMMISSION_RATE_PCT,
      commissionInvoices,
      billingModelFor,
      consentFor,
      commissionUsageFor,
      switchToCommission,
      switchToSubscription,
      createCommissionInvoice,
      sendCommissionInvoice,
      markCommissionInvoicePaid,
      markCommissionInvoiceOverdue,
      voidCommissionInvoice,
    }),
    [
      state,
      subscription,
      plan,
      addOnIds,
      addOns,
      invoices,
      transactions,
      events,
      paymentMethods,
      usable,
      outstanding,
      monthlyTotal,
      changePlan,
      assignPlan,
      adminUpdateSubscription,
      cancelSubscription,
      resumeSubscription,
      renewSubscription,
      extendSubscription,
      suspendSubscription,
      reactivateSubscription,
      issueCredit,
      addAddOn,
      cancelAddOn,
      addPaymentMethod,
      recordPayment,
      recordFailedPayment,
      updateSettings,
      subscriptionFor,
      invoiceById,
      removeWorkspaceBilling,
      billingModel,
      commissionConsent,
      commissionInvoices,
      billingModelFor,
      consentFor,
      commissionUsageFor,
      switchToCommission,
      switchToSubscription,
      createCommissionInvoice,
      sendCommissionInvoice,
      markCommissionInvoicePaid,
      markCommissionInvoiceOverdue,
      voidCommissionInvoice,
    ],
  );

  return <SubscriptionContext.Provider value={value}>{children}</SubscriptionContext.Provider>;
}

export function useSubscription() {
  const ctx = useContext(SubscriptionContext);
  if (!ctx) throw new Error("useSubscription must be used inside SubscriptionProvider");
  return ctx;
}

/* ------------------------------------------------------------------ *
 * Entitlements (plan + add-ons + live usage)
 * ------------------------------------------------------------------ */

export interface UsageSnapshot {
  rooms: number;
  staff: number;
  properties: number;
  reservationsThisMonth: number;
  storageGb: number;
}

export function useEntitlements() {
  const { db } = useStore();
  const { currentTenant } = useTenant();
  const { staffSeats } = useAuth();
  const { subscription, addOnIds, settings, effective, usable, billingModel } = useSubscription();
  const isCommission = billingModel === "commission";

  const entitlements: Entitlements = useMemo(
    () =>
      isCommission
        ? commissionEntitlements(settings)
        : resolveEntitlements(subscription.planId, addOnIds, settings),
    [isCommission, subscription.planId, addOnIds, settings],
  );

  const usage = useMemo<UsageSnapshot>(() => {
    const month = new Date().toISOString().slice(0, 7);
    const storage = db.documents.reduce((sum, doc) => sum + sizeToGb(doc.size), 0);
    return {
      rooms: db.rooms.length,
      staff: staffSeats,
      properties: currentTenant.branches.length,
      reservationsThisMonth: db.reservations.filter(
        (reservation) => reservation.createdAt.slice(0, 7) === month && reservation.status !== "cancelled",
      ).length,
      storageGb: Math.round(storage * 100) / 100,
    };
  }, [db.rooms, staffSeats, db.documents, db.reservations, currentTenant.branches.length]);

  const checks = useMemo(
    () => ({
      rooms: checkLimit(usage.rooms, entitlements.limits.rooms, entitlements.planId),
      staff: checkLimit(usage.staff, entitlements.limits.staff, entitlements.planId),
      properties: checkLimit(usage.properties, entitlements.limits.properties, entitlements.planId),
      storage: checkLimit(usage.storageGb, entitlements.limits.storageGb, entitlements.planId),
      reservations:
        entitlements.limits.reservationsPerMonth === null
          ? null
          : checkLimit(usage.reservationsThisMonth, entitlements.limits.reservationsPerMonth, entitlements.planId),
    }),
    [entitlements, usage],
  );

  const planModules = useMemo(
    () => new Set(planFor(entitlements.planId, settings).modules),
    [entitlements.planId, settings],
  );

  const canModule = useCallback(
    (moduleId: string) =>
      moduleAllowed(entitlements.planId, moduleId, settings) ||
      (!planModules.has(moduleId) && entitlements.modules.includes(moduleId)),
    [entitlements.planId, entitlements.modules, settings, planModules],
  );

  const requiredFor = useCallback(
    (moduleId: string) => requiredPlanFor(moduleId, settings),
    [settings],
  );

  return {
    ...entitlements,
    subscription,
    effective,
    usable,
    usage,
    checks,
    canModule,
    requiredFor,
    plan: planFor(entitlements.planId, settings),
    settings,
    billingModel,
    formatLimit,
  };
}

export const isDowngrade = (from: PlanId, to: PlanId): boolean =>
  ["free", "starter", "professional"].indexOf(to) < ["free", "starter", "professional"].indexOf(from);

export const planList = (settings: PlanSettings): PlanDefinition[] =>
  (["free", "starter", "professional"] as PlanId[]).map((planId) => planFor(planId, settings));

export type { AddOn, PlanDefinition, PlanId, PlanSettings };
