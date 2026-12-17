import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BadgePercent,
  BarChart3,
  CheckCircle2,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Inbox,
  Link2,
  Mail,
  MailCheck,
  Pause,
  Pencil,
  Play,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Target,
  Trash2,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { useStore } from "../lib/store";
import { useTenant } from "../lib/tenants";
import { addDays, downloadCsv, naira, prettyDate, timeAgo, todayISO } from "../lib/format";
import {
  AUDIENCES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  LEAD_STATUS_LABEL,
  audienceLabel,
  audienceTargets,
  emailCampaignStats,
  leadCaptureEmbed,
  leadCapturePath,
  personalize,
} from "../lib/leads";
import { captureUrl } from "../lib/leadStorage";
import type { EmailCampaign, EmailCampaignStatus, LeadStatus } from "../lib/types";
import {
  Avatar,
  Button,
  EmptyState,
  Input,
  PageHeader,
  Progress,
  SectionCard,
  Select,
  StatCard,
  StatusPill,
  Tabs,
  buttonClass,
  cn,
} from "../components/ui";
import {
  AddLeadModal,
  CampaignComposer,
  CampaignReportModal,
  CaptureFormModal,
  EmailAccountModal,
  LeadDetailModal,
} from "../components/LeadModals";

type Tab = "overview" | "leads" | "capture" | "campaigns" | "templates";

const stageDot: Record<LeadStatus, string> = {
  new: "bg-sky-500",
  contacted: "bg-indigo-500",
  qualified: "bg-emerald-500",
  converted: "bg-primary",
  lost: "bg-slate-400",
};

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy copy
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function MiniMetric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-muted/20 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-display text-lg font-semibold leading-none">{value}</p>
      {hint && <p className="mt-0.5 text-[10px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export default function Leads() {
  const {
    db,
    sendEmailCampaign,
    deleteEmailCampaign,
    toggleLeadFormStatus,
    deleteLeadForm,
    verifyEmailAccount,
  } = useStore();
  const { currentTenant } = useTenant();

  const [tab, setTab] = useState<Tab>("overview");
  const [notice, setNotice] = useState("");
  const [addLeadOpen, setAddLeadOpen] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [captureModal, setCaptureModal] = useState<{ formId?: string; nonce: number } | null>(null);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [composer, setComposer] = useState<{ campaignId?: string; templateId?: string; nonce: number } | null>(
    null,
  );
  const [reportCampaignId, setReportCampaignId] = useState<string | null>(null);
  const [embedFormId, setEmbedFormId] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | LeadStatus>("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [campaignFilter, setCampaignFilter] = useState<"all" | EmailCampaignStatus>("all");

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const flash = (message: string) => setNotice(message);
  const handleCopy = (text: string, label: string) => {
    void copyToClipboard(text).then((ok) => {
      flash(ok ? `${label} copied to clipboard` : `Couldn't copy automatically — select and copy: ${text}`);
    });
  };

  const account = db.emailAccount;
  const connected = account?.status === "connected";
  const leads = db.leads;

  const metrics = useMemo(() => {
    const openLeads = leads.filter((lead) => lead.status !== "lost" && lead.status !== "converted");
    const pipelineValue = openLeads.reduce((sum, lead) => sum + lead.value, 0);
    const converted = leads.filter((lead) => lead.status === "converted").length;
    const conversionRate = leads.length ? Math.round((converted / leads.length) * 100) : 0;
    const newThisWeek = leads.filter(
      (lead) => lead.createdAt.slice(0, 10) >= addDays(todayISO(), -7),
    ).length;
    const sentCampaigns = db.emailCampaigns.filter((campaign) => campaign.status === "sent");
    const emailTotals = sentCampaigns.reduce(
      (totals, campaign) => {
        const stats = emailCampaignStats(campaign);
        totals.total += stats.total;
        totals.delivered += stats.delivered;
        totals.opened += stats.opened;
        totals.clicked += stats.clicked;
        totals.bounced += stats.bounced;
        return totals;
      },
      { total: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0 },
    );
    const sentToday = sentCampaigns
      .filter((campaign) => (campaign.sentAt ?? "").slice(0, 10) === todayISO())
      .reduce((sum, campaign) => sum + campaign.recipients.length, 0);
    const stageCounts = LEAD_STATUSES.map((status) => ({
      status,
      count: leads.filter((lead) => lead.status === status).length,
    }));
    return {
      openLeads,
      pipelineValue,
      converted,
      conversionRate,
      newThisWeek,
      emailTotals,
      openRate: emailTotals.delivered ? Math.round((emailTotals.opened / emailTotals.delivered) * 100) : 0,
      clickRate: emailTotals.delivered ? Math.round((emailTotals.clicked / emailTotals.delivered) * 100) : 0,
      sentToday,
      stageCounts,
    };
  }, [leads, db.emailCampaigns]);

  const filteredLeads = useMemo(() => {
    const q = query.trim().toLowerCase();
    return leads.filter((lead) => {
      if (statusFilter !== "all" && lead.status !== statusFilter) return false;
      if (sourceFilter !== "all" && lead.source !== sourceFilter) return false;
      if (!q) return true;
      return [lead.name, lead.email, lead.company ?? "", lead.phone, lead.interest, lead.source, ...lead.tags]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [leads, query, statusFilter, sourceFilter]);

  const filteredCampaigns = useMemo(
    () => db.emailCampaigns.filter((campaign) => campaignFilter === "all" || campaign.status === campaignFilter),
    [db.emailCampaigns, campaignFilter],
  );

  const selectedLead = selectedLeadId ? leads.find((lead) => lead.id === selectedLeadId) ?? null : null;
  const captureEditing = captureModal?.formId
    ? db.leadForms.find((form) => form.id === captureModal.formId) ?? null
    : null;
  const composerCampaign = composer?.campaignId
    ? db.emailCampaigns.find((campaign) => campaign.id === composer.campaignId) ?? null
    : null;
  const composerTemplate = composer?.templateId
    ? db.emailTemplates.find((template) => template.id === composer.templateId) ?? null
    : null;
  const reportCampaign = reportCampaignId
    ? db.emailCampaigns.find((campaign) => campaign.id === reportCampaignId) ?? null
    : null;

  const tabItems = useMemo(
    () => [
      { id: "overview" as Tab, label: "Overview" },
      { id: "leads" as Tab, label: "Leads", count: leads.length },
      { id: "capture" as Tab, label: "Capture pages", count: db.leadForms.length },
      { id: "campaigns" as Tab, label: "Email campaigns", count: db.emailCampaigns.length },
      { id: "templates" as Tab, label: "Templates", count: db.emailTemplates.length },
    ],
    [leads.length, db.leadForms.length, db.emailCampaigns.length, db.emailTemplates.length],
  );

  const recentLeads = useMemo(
    () => [...leads].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5),
    [leads],
  );

  const exportLeads = () => {
    const rows: (string | number)[][] = [
      ["Name", "Email", "Phone", "Company", "Interest", "Source", "Status", "Score", "Value", "Travel date", "Guests", "Created"],
      ...filteredLeads.map((lead) => [
        lead.name,
        lead.email,
        lead.phone,
        lead.company ?? "",
        lead.interest,
        lead.source,
        LEAD_STATUS_LABEL[lead.status],
        lead.score,
        lead.value,
        lead.travelDate ?? "",
        lead.guests ?? "",
        lead.createdAt.slice(0, 10),
      ]),
    ];
    downloadCsv(`leads-${todayISO()}.csv`, rows);
    flash(`Exported ${filteredLeads.length} lead${filteredLeads.length === 1 ? "" : "s"} to CSV`);
  };

  const sendExisting = (campaign: EmailCampaign) => {
    const result = sendEmailCampaign(campaign.id);
    if (!result.ok) {
      flash(result.error ?? "Unable to send campaign right now");
      return;
    }
    flash(`“${campaign.name}” sent to ${result.count} recipient${result.count === 1 ? "" : "s"}`);
    setReportCampaignId(campaign.id);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Growth"
        title="Lead generator"
        description="Generate leads with shareable capture pages, connect your hotel email and send promotional campaigns that fill rooms."
        actions={
          <>
            <Button variant="outline" onClick={() => setEmailModalOpen(true)}>
              {connected ? (
                <MailCheck className="size-4 text-emerald-600" />
              ) : (
                <PlugZap className="size-4" />
              )}
              <span className="max-w-[190px] truncate">
                {connected && account ? account.email : "Connect email"}
              </span>
            </Button>
            <Button onClick={() => setComposer({ nonce: Date.now() })}>
              <Send className="size-4" /> New campaign
            </Button>
          </>
        }
      />

      {!connected && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>
              <strong>Connect your hotel email</strong> to start sending promotional campaigns. Leads and capture
              pages work right away.
            </span>
          </span>
          <Button size="sm" onClick={() => setEmailModalOpen(true)}>
            <PlugZap className="size-3.5" /> Connect email
          </Button>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0" /> {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice("")}
            aria-label="Dismiss notification"
            className="rounded p-0.5 hover:bg-emerald-100"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      <div className="mb-4">
        <Tabs tabs={tabItems} value={tab} onChange={setTab} />
      </div>

      {/* ------------------------------------------------------------ */}
      {/* Overview                                                      */}
      {/* ------------------------------------------------------------ */}
      {tab === "overview" && (
        <div className="space-y-4">
          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Leads captured"
              value={String(leads.length)}
              delta={`+${metrics.newThisWeek}`}
              up={metrics.newThisWeek > 0}
              hint="in the last 7 days"
              icon={Users}
            />
            <StatCard
              label="Open pipeline"
              value={naira(metrics.pipelineValue)}
              hint={`${metrics.openLeads.length} active lead${metrics.openLeads.length === 1 ? "" : "s"}`}
              icon={Target}
              tone="noir"
            />
            <StatCard
              label="Conversion rate"
              value={`${metrics.conversionRate}%`}
              hint={`${metrics.converted} converted to guest${metrics.converted === 1 ? "" : "s"}`}
              icon={TrendingUp}
              tone="green"
            />
            <StatCard
              label="Email engagement"
              value={`${metrics.openRate}% open`}
              hint={`${metrics.emailTotals.total} sent · ${metrics.clickRate}% click rate`}
              icon={MailCheck}
              tone="gold"
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-3">
            <div className="space-y-4 xl:col-span-2">
              <SectionCard
                title="Recent leads"
                subtitle="Newest enquiries across every source"
                bodyClassName="p-0"
                action={
                  <Button size="sm" variant="outline" onClick={() => setTab("leads")}>
                    View all leads <ArrowRight className="size-3.5" />
                  </Button>
                }
              >
                <div className="grid grid-cols-2 gap-2 border-b border-border p-3.5 sm:grid-cols-5">
                  {metrics.stageCounts.map(({ status, count }) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => {
                        setStatusFilter(status);
                        setTab("leads");
                      }}
                      className="rounded-lg border border-border bg-white px-2.5 py-2 text-left transition hover:border-primary/40 hover:bg-muted/30"
                    >
                      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        <span className={cn("size-1.5 rounded-full", stageDot[status])} />
                        {LEAD_STATUS_LABEL[status]}
                      </span>
                      <span className="mt-0.5 block font-display text-lg font-semibold leading-none">{count}</span>
                    </button>
                  ))}
                </div>
                {recentLeads.length === 0 ? (
                  <div className="p-5">
                    <EmptyState
                      icon={Users}
                      title="No leads yet"
                      description="Add a lead manually or share a capture page to start filling the pipeline."
                      action={
                        <Button onClick={() => setAddLeadOpen(true)}>
                          <Plus className="size-4" /> Add lead
                        </Button>
                      }
                    />
                  </div>
                ) : (
                  recentLeads.map((lead) => (
                    <button
                      key={lead.id}
                      type="button"
                      onClick={() => setSelectedLeadId(lead.id)}
                      className="flex w-full items-center gap-3 border-b border-border px-3.5 py-2.5 text-left transition last:border-b-0 hover:bg-muted/40 sm:px-4"
                    >
                      <Avatar name={lead.name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{lead.name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {lead.interest} · {lead.source}
                        </p>
                      </div>
                      <div className="hidden text-right sm:block">
                        <p className="text-xs font-semibold">{naira(lead.value)}</p>
                        <p className="text-[10px] text-muted-foreground">score {lead.score}</p>
                      </div>
                      <StatusPill status={lead.status} />
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  ))
                )}
              </SectionCard>

              <SectionCard
                title="Recent email campaigns"
                subtitle="Promotional sends from your hotel mailbox"
                bodyClassName="p-0"
                action={
                  <Button size="sm" variant="outline" onClick={() => setTab("campaigns")}>
                    All campaigns <ArrowRight className="size-3.5" />
                  </Button>
                }
              >
                {db.emailCampaigns.length === 0 ? (
                  <div className="p-5">
                    <EmptyState
                      icon={Mail}
                      title="No email campaigns yet"
                      description="Create a promotional email, choose an audience and send it from your connected mailbox."
                      action={
                        <Button onClick={() => setComposer({ nonce: Date.now() })}>
                          <Send className="size-4" /> New campaign
                        </Button>
                      }
                    />
                  </div>
                ) : (
                  db.emailCampaigns.slice(0, 4).map((campaign) => {
                    const stats = emailCampaignStats(campaign);
                    const targets =
                      campaign.status === "sent"
                        ? stats.total
                        : audienceTargets(campaign.audience, db.leads, db.guests).length;
                    return (
                      <button
                        key={campaign.id}
                        type="button"
                        onClick={() =>
                          campaign.status === "sent"
                            ? setReportCampaignId(campaign.id)
                            : setComposer({ campaignId: campaign.id, nonce: Date.now() })
                        }
                        className="flex w-full items-center gap-3 border-b border-border px-3.5 py-3 text-left transition last:border-b-0 hover:bg-muted/40 sm:px-4"
                      >
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-gold">
                          <Mail className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{campaign.name}</p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {personalize(campaign.subject, currentTenant.name, currentTenant.city)}
                          </p>
                        </div>
                        <div className="hidden text-right sm:block">
                          <p className="text-xs font-semibold">
                            {targets} recipient{targets === 1 ? "" : "s"}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {campaign.status === "sent"
                              ? `${stats.openRate}% opened · ${stats.clickRate}% clicked`
                              : audienceLabel(campaign.audience)}
                          </p>
                        </div>
                        <StatusPill status={campaign.status} />
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                      </button>
                    );
                  })
                )}
              </SectionCard>
            </div>

            <div className="space-y-4">
              <SectionCard
                title="Sender email"
                subtitle="Where promotional campaigns are sent from"
                action={<StatusPill status={connected ? "connected" : "disconnected"} />}
              >
                {account ? (
                  <div className="space-y-3">
                    <div className="flex items-start gap-2.5">
                      <span
                        className={cn(
                          "grid size-10 shrink-0 place-items-center rounded-xl",
                          connected ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600",
                        )}
                      >
                        {connected ? <MailCheck className="size-5" /> : <Mail className="size-5" />}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{account.senderName}</p>
                        <p className="truncate text-xs text-muted-foreground">{account.email}</p>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {account.provider} · {account.host}:{account.port}
                        </p>
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>Daily sending limit</span>
                        <span className="font-semibold text-foreground">
                          {metrics.sentToday.toLocaleString("en-NG")} / {account.dailyLimit.toLocaleString("en-NG")} today
                        </span>
                      </div>
                      <div className="mt-1.5">
                        <Progress
                          value={account.dailyLimit ? (metrics.sentToday / account.dailyLimit) * 100 : 0}
                          tone={metrics.sentToday >= account.dailyLimit ? "red" : "gold"}
                        />
                      </div>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {connected
                        ? `Verified ${timeAgo(account.lastVerifiedAt ?? account.connectedAt)} · ${account.maskedSecret}`
                        : "Disconnected — reconnect to resume sending campaigns."}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant={connected ? "outline" : "primary"}
                        onClick={() => setEmailModalOpen(true)}
                      >
                        {connected ? (
                          <>
                            <Pencil className="size-3.5" /> Manage sender
                          </>
                        ) : (
                          <>
                            <PlugZap className="size-3.5" /> Connect email
                          </>
                        )}
                      </Button>
                      {connected && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            verifyEmailAccount();
                            flash("Connection verified — ready to send");
                          }}
                        >
                          <RefreshCw className="size-3.5" /> Verify
                        </Button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="py-2 text-center">
                    <span className="mx-auto grid size-11 place-items-center rounded-full bg-amber-50 text-amber-600">
                      <Mail className="size-5" />
                    </span>
                    <p className="mt-2 text-sm font-semibold">Connect your hotel email</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Link Gmail, Outlook, Zoho, Yahoo or your own SMTP mailbox to start sending promotional emails.
                    </p>
                    <Button className="mt-3 w-full" onClick={() => setEmailModalOpen(true)}>
                      <PlugZap className="size-4" /> Connect email
                    </Button>
                  </div>
                )}
              </SectionCard>

              <SectionCard
                title="Capture pages"
                subtitle="Share links that turn interest into leads"
                action={
                  <Button size="sm" variant="outline" onClick={() => setTab("capture")}>
                    Manage
                  </Button>
                }
              >
                {db.leadForms.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No capture pages yet. Create an offer page to start collecting enquiries.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {db.leadForms.slice(0, 4).map((form) => (
                      <div key={form.id} className="flex items-center gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-gold">
                          <Link2 className="size-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold">{form.name}</p>
                          <p className="text-[10px] text-muted-foreground">
                            {form.views} views · {form.submissions} enquir{form.submissions === 1 ? "y" : "ies"} ·{" "}
                            {form.status === "live" ? "Live" : "Paused"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(captureUrl(currentTenant.id, form.slug), "Capture link")}
                          className="rounded-md border border-border p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground"
                          aria-label={`Copy link for ${form.name}`}
                        >
                          <Copy className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              <div className="rounded-xl border border-primary/25 bg-accent p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold">
                  <Sparkles className="size-3.5 text-gold" /> Lead generator playbook
                </p>
                <ol className="mt-2 list-inside list-decimal space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
                  <li>Share a capture page link or QR code on social, your website and at reception.</li>
                  <li>Every enquiry lands in Leads with an intent score so you follow up in the right order.</li>
                  <li>Convert qualified leads to guest profiles, then win them back with promotional email.</li>
                </ol>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------ */}
      {/* Leads                                                        */}
      {/* ------------------------------------------------------------ */}
      {tab === "leads" && (
        <div className="space-y-4">
          <div className="surface-card flex flex-wrap items-center gap-2.5 p-3">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search leads"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search name, email, company, interest…"
                className="pl-9"
              />
            </div>
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as "all" | LeadStatus)}
              className="w-auto min-w-[140px]"
            >
              <option value="all">All statuses ({leads.length})</option>
              {LEAD_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {LEAD_STATUS_LABEL[status]} ({leads.filter((lead) => lead.status === status).length})
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter by source"
              value={sourceFilter}
              onChange={(event) => setSourceFilter(event.target.value)}
              className="w-auto min-w-[150px]"
            >
              <option value="all">All sources</option>
              {LEAD_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
            </Select>
            <Button variant="outline" onClick={exportLeads} disabled={filteredLeads.length === 0}>
              <Download className="size-4" /> Export CSV
            </Button>
            <Button onClick={() => setAddLeadOpen(true)}>
              <Plus className="size-4" /> Add lead
            </Button>
          </div>

          <div className="surface-card overflow-hidden">
            {filteredLeads.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  icon={Inbox}
                  title="No leads match these filters"
                  description="Try a different status or source, or add a lead manually."
                  action={
                    <Button
                      variant="outline"
                      onClick={() => {
                        setQuery("");
                        setStatusFilter("all");
                        setSourceFilter("all");
                      }}
                    >
                      Clear filters
                    </Button>
                  }
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[10px] uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Lead</th>
                      <th className="px-4 py-2.5 font-semibold">Interest</th>
                      <th className="px-4 py-2.5 font-semibold">Source</th>
                      <th className="px-4 py-2.5 font-semibold">Score</th>
                      <th className="px-4 py-2.5 font-semibold">Value</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                      <th className="px-4 py-2.5 font-semibold">Last activity</th>
                      <th className="px-4 py-2.5" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredLeads.map((lead) => (
                      <tr
                        key={lead.id}
                        tabIndex={0}
                        onClick={() => setSelectedLeadId(lead.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedLeadId(lead.id);
                          }
                        }}
                        className="cursor-pointer bg-white transition hover:bg-muted/40 focus:bg-muted/40 focus:outline-none"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={lead.name} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-foreground">{lead.name}</p>
                              <p className="truncate text-[11px] text-muted-foreground">
                                {lead.email}
                                {lead.company ? ` · ${lead.company}` : ""}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="max-w-[220px] px-4 py-3">
                          <p className="truncate font-medium">{lead.interest}</p>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">
                            {lead.travelDate ? prettyDate(lead.travelDate) : "Flexible dates"}
                            {lead.guests ? ` · ${lead.guests} guest${lead.guests === 1 ? "" : "s"}` : ""}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{lead.source}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1.5 font-semibold">
                            <span
                              className={cn(
                                "size-1.5 rounded-full",
                                lead.score >= 70
                                  ? "bg-emerald-500"
                                  : lead.score >= 45
                                    ? "bg-amber-500"
                                    : "bg-rose-400",
                              )}
                            />
                            {lead.score}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold">{naira(lead.value)}</td>
                        <td className="px-4 py-3">
                          <StatusPill status={lead.status} />
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{timeAgo(lead.lastActivityAt)}</td>
                        <td className="px-4 py-3 text-right">
                          <ChevronRight className="ml-auto size-4 text-muted-foreground" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Showing {filteredLeads.length} of {leads.length} lead{leads.length === 1 ? "" : "s"}. Click any lead to
            view the full timeline, log a follow-up or convert to a guest profile.
          </p>
        </div>
      )}

      {/* ------------------------------------------------------------ */}
      {/* Capture pages                                                */}
      {/* ------------------------------------------------------------ */}
      {tab === "capture" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Lead capture pages</h2>
              <p className="text-xs text-muted-foreground">
                Share these pages on social, your website, email footer or a QR code at reception. Every enquiry
                lands straight in your pipeline.
              </p>
            </div>
            <Button onClick={() => setCaptureModal({ nonce: Date.now() })}>
              <Plus className="size-4" /> New capture page
            </Button>
          </div>

          {db.leadForms.length === 0 ? (
            <div className="surface-card p-5">
              <EmptyState
                icon={Link2}
                title="No capture pages yet"
                description="Create your first offer page and start collecting enquiries around the clock."
                action={
                  <Button onClick={() => setCaptureModal({ nonce: Date.now() })}>
                    <Plus className="size-4" /> New capture page
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {db.leadForms.map((form) => {
                const conversion = form.views ? Math.round((form.submissions / form.views) * 100) : 0;
                const url = captureUrl(currentTenant.id, form.slug);
                const path = leadCapturePath(currentTenant.id, form.slug);
                const embed = leadCaptureEmbed(window.location.origin, currentTenant.id, form);
                return (
                  <div key={form.id} className="surface-card flex flex-col p-4">
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-accent px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gold">
                        <BadgePercent className="size-3" /> {form.name}
                      </span>
                      <StatusPill status={form.status} />
                    </div>
                    <h3 className="mt-2.5 font-display text-base font-semibold leading-snug">{form.headline}</h3>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {form.description}
                    </p>
                    {form.offer && (
                      <p className="mt-2 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-[11px] font-medium">
                        {form.offer}
                      </p>
                    )}
                    <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                      <div className="rounded-lg border border-border bg-white px-2 py-1.5">
                        <p className="font-display text-base font-semibold leading-none">{form.views}</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">Views</p>
                      </div>
                      <div className="rounded-lg border border-border bg-white px-2 py-1.5">
                        <p className="font-display text-base font-semibold leading-none">{form.submissions}</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">Enquiries</p>
                      </div>
                      <div className="rounded-lg border border-border bg-white px-2 py-1.5">
                        <p className="font-display text-base font-semibold leading-none">{conversion}%</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">Conversion</p>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5">
                      <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted-foreground">
                        {path}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(url, "Capture link")}
                        className="rounded p-1 text-muted-foreground transition hover:bg-white hover:text-foreground"
                        aria-label={`Copy link for ${form.name}`}
                      >
                        <Copy className="size-3.5" />
                      </button>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      <Button size="sm" variant="soft" onClick={() => handleCopy(url, "Capture link")}>
                        <Copy className="size-3.5" /> Copy link
                      </Button>
                      <a
                        href={path}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={buttonClass("outline", "sm")}
                      >
                        <ExternalLink className="size-3.5" /> Open page
                      </a>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setCaptureModal({ formId: form.id, nonce: Date.now() })}
                      >
                        <Pencil className="size-3.5" /> Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          toggleLeadFormStatus(form.id);
                          flash(form.status === "live" ? `“${form.name}” paused` : `“${form.name}” is live again`);
                        }}
                      >
                        {form.status === "live" ? (
                          <>
                            <Pause className="size-3.5" /> Pause
                          </>
                        ) : (
                          <>
                            <Play className="size-3.5" /> Resume
                          </>
                        )}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setEmbedFormId(embedFormId === form.id ? null : form.id)}
                      >
                        <Code2 className="size-3.5" /> Embed
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-rose-600"
                        aria-label={`Delete ${form.name}`}
                        onClick={() => {
                          deleteLeadForm(form.id);
                          flash(`Capture page “${form.name}” deleted`);
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                    {embedFormId === form.id && (
                      <div className="mt-3 rounded-lg border border-border bg-[#0b1f33] p-2.5 text-white">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/60">
                            Website embed code
                          </p>
                          <button
                            type="button"
                            onClick={() => handleCopy(embed, "Embed code")}
                            className="inline-flex items-center gap-1 rounded border border-white/20 px-2 py-0.5 text-[10px] font-semibold text-white transition hover:bg-white/10"
                          >
                            <Copy className="size-3" /> Copy
                          </button>
                        </div>
                        <pre className="scroll-thin mt-2 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-relaxed text-white/75">
                          {embed}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------ */}
      {/* Email campaigns                                              */}
      {/* ------------------------------------------------------------ */}
      {tab === "campaigns" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Promotional email campaigns</h2>
              <p className="text-xs text-muted-foreground">
                Send offers, seasonal news and win-back emails from your connected hotel mailbox.
              </p>
            </div>
            <Button onClick={() => setComposer({ nonce: Date.now() })}>
              <Plus className="size-4" /> New campaign
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(["all", "draft", "scheduled", "sent"] as const).map((filter) => {
              const count =
                filter === "all"
                  ? db.emailCampaigns.length
                  : db.emailCampaigns.filter((campaign) => campaign.status === filter).length;
              return (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setCampaignFilter(filter)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-semibold capitalize transition",
                    campaignFilter === filter
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-white text-muted-foreground hover:text-foreground",
                  )}
                >
                  {filter === "all" ? "All campaigns" : filter} ({count})
                </button>
              );
            })}
          </div>

          {filteredCampaigns.length === 0 ? (
            <div className="surface-card p-5">
              <EmptyState
                icon={Mail}
                title={db.emailCampaigns.length === 0 ? "No email campaigns yet" : "No campaigns in this view"}
                description="Write a promotional email, pick your audience and send it from your hotel address."
                action={
                  <Button onClick={() => setComposer({ nonce: Date.now() })}>
                    <Plus className="size-4" /> New campaign
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCampaigns.map((campaign) => {
                const stats = emailCampaignStats(campaign);
                const targets =
                  campaign.status === "sent"
                    ? campaign.recipients.length
                    : audienceTargets(campaign.audience, db.leads, db.guests).length;
                return (
                  <div key={campaign.id} className="surface-card p-4">
                    <div className="flex flex-wrap items-start gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-gold">
                        <Mail className="size-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold">{campaign.name}</h3>
                          <StatusPill status={campaign.status} />
                        </div>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          Subject: {personalize(campaign.subject, currentTenant.name, currentTenant.city)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {audienceLabel(campaign.audience)} · {targets} recipient{targets === 1 ? "" : "s"}
                          {campaign.status === "scheduled" && campaign.scheduledFor
                            ? ` · scheduled for ${prettyDate(campaign.scheduledFor)}`
                            : campaign.status === "sent" && campaign.sentAt
                              ? ` · sent ${prettyDate(campaign.sentAt)}`
                              : ""}
                          {campaign.fromEmail ? ` · from ${campaign.fromEmail}` : ""}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {campaign.status === "sent" ? (
                          <Button size="sm" variant="outline" onClick={() => setReportCampaignId(campaign.id)}>
                            <BarChart3 className="size-3.5" /> View report
                          </Button>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setComposer({ campaignId: campaign.id, nonce: Date.now() })}
                            >
                              <Pencil className="size-3.5" /> Edit
                            </Button>
                            <Button size="sm" onClick={() => sendExisting(campaign)}>
                              <Send className="size-3.5" /> Send now
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-rose-600"
                              aria-label={`Delete ${campaign.name}`}
                              onClick={() => {
                                deleteEmailCampaign(campaign.id);
                                flash(`Campaign “${campaign.name}” deleted`);
                              }}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    {campaign.status === "sent" ? (
                      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                        <MiniMetric label="Sent" value={String(stats.total)} hint="recipients" />
                        <MiniMetric label="Delivered" value={String(stats.delivered)} hint={`${100 - stats.bounceRate}% of sent`} />
                        <MiniMetric
                          label="Opened"
                          value={`${stats.openRate}%`}
                          hint={`${stats.opened} open${stats.opened === 1 ? "" : "s"}`}
                        />
                        <MiniMetric
                          label="Clicked"
                          value={`${stats.clickRate}%`}
                          hint={`${stats.clicked} click${stats.clicked === 1 ? "" : "s"}`}
                        />
                        <MiniMetric label="Bounced" value={String(stats.bounced)} hint={`${stats.bounceRate}% bounce rate`} />
                      </div>
                    ) : (
                      <div className="mt-3 flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                        <Sparkles className="mt-0.5 size-3.5 shrink-0 text-gold" />
                        <span className="line-clamp-2">
                          {personalize(campaign.body, currentTenant.name, currentTenant.city)}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------ */}
      {/* Templates                                                    */}
      {/* ------------------------------------------------------------ */}
      {tab === "templates" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold">Email templates</h2>
              <p className="text-xs text-muted-foreground">
                Proven promotional formats for offers, seasons, corporate stays and events — personalise and send in
                seconds.
              </p>
            </div>
            <Button onClick={() => setComposer({ nonce: Date.now() })}>
              <Plus className="size-4" /> Start blank campaign
            </Button>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {db.emailTemplates.map((template) => (
              <div key={template.id} className="surface-card flex flex-col p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full border border-primary/25 bg-accent px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gold">
                    {template.category}
                  </span>
                  {template.offerCode && (
                    <span className="font-mono text-[10px] font-semibold text-muted-foreground">
                      Code {template.offerCode}
                    </span>
                  )}
                </div>
                <h3 className="mt-2.5 font-display text-lg font-semibold">{template.name}</h3>
                <p className="mt-1 text-xs font-medium">{template.subject}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{template.preheader}</p>
                <p className="mt-3 line-clamp-4 flex-1 rounded-lg border border-border bg-muted/30 p-3 text-[11px] leading-relaxed text-muted-foreground">
                  {template.body}
                </p>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] text-muted-foreground">CTA: {template.ctaLabel}</span>
                  <Button size="sm" onClick={() => setComposer({ templateId: template.id, nonce: Date.now() })}>
                    <Send className="size-3.5" /> Use template
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modals */}
      {addLeadOpen && <AddLeadModal onClose={() => setAddLeadOpen(false)} flash={flash} />}
      {selectedLead && (
        <LeadDetailModal lead={selectedLead} onClose={() => setSelectedLeadId(null)} flash={flash} />
      )}
      {captureModal && (
        <CaptureFormModal
          key={captureModal.nonce}
          form={captureEditing}
          onClose={() => setCaptureModal(null)}
          flash={flash}
        />
      )}
      {emailModalOpen && <EmailAccountModal onClose={() => setEmailModalOpen(false)} flash={flash} />}
      {composer && (
        <CampaignComposer
          key={composer.nonce}
          campaign={composerCampaign}
          template={composerTemplate}
          onClose={() => setComposer(null)}
          flash={flash}
        />
      )}
      {reportCampaign && (
        <CampaignReportModal campaign={reportCampaign} onClose={() => setReportCampaignId(null)} />
      )}
    </div>
  );
}
