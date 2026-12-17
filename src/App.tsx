import { useEffect, useLayoutEffect } from "react";
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { PowerOff } from "lucide-react";
import { AuthProvider, useAuth } from "./lib/auth";
import { StoreProvider } from "./lib/store";
import { SubscriptionProvider, useSubscription } from "./lib/subscription";
import { BookingGate } from "./components/SubscriptionGate";
import { TenantProvider, useTenant } from "./lib/tenants";
import { isPlatformAdmin } from "./lib/permissions";
import { buttonClass } from "./components/ui";
import AppShell from "./components/AppShell";
import Landing from "./pages/Landing";
import Auth from "./pages/Auth";
import Signup from "./pages/Signup";
import Book from "./pages/Book";
import Dashboard from "./pages/Dashboard";
import Reservations from "./pages/Reservations";
import BookingDesk from "./pages/BookingDesk";
import Rooms from "./pages/Rooms";
import Guests from "./pages/Guests";
import Housekeeping from "./pages/Housekeeping";
import Crm from "./pages/Crm";
import Leads from "./pages/Leads";
import LeadCapture from "./pages/LeadCapture";
import Reports from "./pages/Reports";
import Channels from "./pages/Channels";
import Payments from "./pages/Payments";
import Accounting from "./pages/Accounting";
import Pos from "./pages/Pos";
import Inventory from "./pages/Inventory";
import Procurement from "./pages/Procurement";
import Hr from "./pages/Hr";
import Payroll from "./pages/Payroll";
import Transport from "./pages/Transport";
import Whatsapp from "./pages/Whatsapp";
import Roles from "./pages/Roles";
import Team from "./pages/Team";
import Profile from "./pages/Profile";
import Settings from "./pages/Settings";
import Policies from "./pages/Policies";
import Maintenance from "./pages/Maintenance";
import Kitchen from "./pages/Kitchen";
import Laundry from "./pages/Laundry";
import Loyalty from "./pages/Loyalty";
import Spa from "./pages/Spa";
import Events from "./pages/Events";
import Billing from "./pages/Billing";
import Documents from "./pages/Documents";
import Attendance from "./pages/Attendance";
import Integrations from "./pages/Integrations";
import Security from "./pages/Security";
import Ai from "./pages/Ai";
import Properties from "./pages/Properties";
import Tenants from "./pages/Tenants";
import Admin from "./pages/Admin";
import Subscription from "./pages/Subscription";
import Pricing from "./pages/Pricing";
import PlatformSubscriptions from "./pages/PlatformSubscriptions";

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function Protected() {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/**
 * A workspace deactivated from the admin console is signed out of its modules,
 * but the platform operator can still get in to reactivate it and the hotel can
 * still reach the billing page.
 */
function WorkspaceAccessGate() {
  const { user, signOut } = useAuth();
  const { subscription } = useSubscription();
  const { currentTenant } = useTenant();
  const { pathname } = useLocation();

  const blocked =
    Boolean(user) &&
    !isPlatformAdmin(user?.email) &&
    subscription.status === "suspended" &&
    pathname !== "/subscription";

  if (!blocked || !user) return <Outlet />;

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="surface-card w-full max-w-md p-6 text-center sm:p-8">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
          <PowerOff className="size-6" />
        </span>
        <h1 className="mt-4 font-display text-2xl text-foreground">Workspace deactivated</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {currentTenant.name} is paused. Every room, booking, guest and billing record is safe — access
          returns as soon as the workspace is activated again.
        </p>
        <p className="mt-3 rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
          Signed in as {user.email}. Contact the Stayora platform team to restore access, or review your
          invoices in billing.
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Link to="/subscription" className={buttonClass("primary", "md")}>
            Billing &amp; subscription
          </Link>
          <button type="button" onClick={signOut} className={buttonClass("outline", "md")}>
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

interface PendingCommissionSignup {
  tenantId: string;
  acceptedByName: string;
  acceptedByEmail: string;
}

/**
 * Completes a self-serve pay-as-you-sell signup on the freshly mounted
 * workspace provider: records the hotel's 3% consent, switches billing to
 * commission and leaves the welcome handoff intact.
 */
function CommissionSignupActivator() {
  const location = useLocation();
  const navigate = useNavigate();
  const { currentTenant } = useTenant();
  const { billingModel, switchToCommission } = useSubscription();
  const state = location.state as
    | { welcome?: string; signupCommission?: PendingCommissionSignup }
    | null;
  const pending = state?.signupCommission;

  useLayoutEffect(() => {
    if (!pending || pending.tenantId !== currentTenant.id) return;
    if (billingModel !== "commission") {
      switchToCommission(currentTenant.id, {
        accepted: true,
        acceptedByName: pending.acceptedByName,
        acceptedByEmail: pending.acceptedByEmail,
      });
    }
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: state?.welcome ? { welcome: state.welcome } : undefined,
    });
  }, [
    pending,
    billingModel,
    currentTenant.id,
    location.pathname,
    location.search,
    state?.welcome,
    switchToCommission,
    navigate,
  ]);

  return null;
}

function WorkspaceRoutes() {
  const { currentTenant } = useTenant();
  return (
    <AuthProvider>
      <StoreProvider key={currentTenant.id}>
        <SubscriptionProvider>
        <CommissionSignupActivator />
        <ScrollToTop />
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/book" element={<BookingGate><Book /></BookingGate>} />
          <Route path="/lead/:tenantId/:slug" element={<LeadCapture />} />
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/privacy" element={<Policies />} />
          <Route path="/refund" element={<Policies />} />

          <Route element={<Protected />}>
            <Route element={<WorkspaceAccessGate />}>
              <Route element={<AppShell />}>
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/reservations" element={<Reservations />} />
                <Route path="/booking-desk" element={<BookingDesk />} />
                <Route path="/rooms" element={<Rooms />} />
                <Route path="/guests" element={<Guests />} />
                <Route path="/housekeeping" element={<Housekeeping />} />
                <Route path="/maintenance" element={<Maintenance />} />
                <Route path="/kitchen" element={<Kitchen />} />
                <Route path="/laundry" element={<Laundry />} />
                <Route path="/spa" element={<Spa />} />
                <Route path="/events" element={<Events />} />
                <Route path="/crm" element={<Crm />} />
                <Route path="/leads" element={<Leads />} />
                <Route path="/loyalty" element={<Loyalty />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/channels" element={<Channels />} />
                <Route path="/payments" element={<Payments />} />
                <Route path="/accounting" element={<Accounting />} />
                <Route path="/billing" element={<Billing />} />
                <Route path="/pos" element={<Pos />} />
                <Route path="/inventory" element={<Inventory />} />
                <Route path="/procurement" element={<Procurement />} />
                <Route path="/hr" element={<Hr />} />
                <Route path="/attendance" element={<Attendance />} />
                <Route path="/payroll" element={<Payroll />} />
                <Route path="/transport" element={<Transport />} />
                <Route path="/whatsapp" element={<Whatsapp />} />
                <Route path="/documents" element={<Documents />} />
                <Route path="/integrations" element={<Integrations />} />
                <Route path="/security" element={<Security />} />
                <Route path="/ai" element={<Ai />} />
                <Route path="/properties" element={<Properties />} />
                <Route path="/subscription" element={<Subscription />} />
                <Route path="/tenants" element={<Tenants />} />
                <Route path="/admin" element={<Admin />} />
                <Route path="/platform" element={<PlatformSubscriptions />} />
                <Route path="/roles" element={<Roles />} />
                <Route path="/team" element={<Team />} />
                <Route path="/profile" element={<Profile />} />
                <Route path="/settings" element={<Settings />} />
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </SubscriptionProvider>
      </StoreProvider>
    </AuthProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <TenantProvider>
        <WorkspaceRoutes />
      </TenantProvider>
    </BrowserRouter>
  );
}
