import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { apisQo, historyQo, reportSummaryQo } from "@/lib/queries";
import { isDemo, services } from "@/lib/services";
import type { HistoryEvent, TimeRange } from "@/lib/types";
import { dateTime, downloadCsv, ms, pct } from "@/lib/format";
import { RangePicker } from "@/components/charts";
import { RelTime, DemoTag, EmptyState, ErrorState, LoadingRows, MetricCard, PageHeader, Panel, Pill  } from "@/components/shared";
import { PageError, PagePending } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const Route = createFileRoute("/_app/reports")({
  loader: ({ context }) =>
    isDemo
      ? context.queryClient.ensureQueryData(historyQo())
      : context.queryClient.ensureQueryData(apisQo()),
  pendingComponent: PagePending,
  errorComponent: PageError,
  head: () => ({
    meta: [
      { title: "Reports — APIShield" },
      { name: "description", content: "Monitoring summary reports and sanitized CSV telemetry exports." },
      { property: "og:title", content: "Reports — APIShield" },
      { property: "og:description", content: "Monitoring summary reports and sanitized CSV telemetry exports." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ReportsPage,
});

const categoryLabel: Record<HistoryEvent["category"], string> = {
  test: "Test",
  failure: "Failure",
  prediction: "Prediction",
  alert: "Alert",
  model: "Model",
};

const categoryTone: Record<HistoryEvent["category"], Parameters<typeof Pill>[0]["t"]> = {
  test: "info",
  failure: "danger",
  prediction: "warning",
  alert: "danger",
  model: "neutral",
};

function ReportsPage() {
  return isDemo ? <DemoReportsPage /> : <RemoteReportsPage />;
}

function RemoteReportsPage() {
  const { data: apis } = useSuspenseQuery({ ...apisQo() });
  const [selectedApiId, setSelectedApiId] = useState<string>(() => apis[0]?.id ?? "");
  const [range, setRange] = useState<TimeRange>("24h");
  const [exporting, setExporting] = useState(false);

  const activeApiId = apis.some((a) => a.id === selectedApiId) ? selectedApiId : (apis[0]?.id ?? "");
  const { data: summary, isPending, isError, error, refetch } = useQuery({
    ...reportSummaryQo(activeApiId, range),
    enabled: Boolean(activeApiId),
    retry: false,
  });

  const handleExportCsv = async () => {
    if (!activeApiId || exporting) return;
    setExporting(true);
    try {
      const { blob, filename } = await services.reports.exportCsv(activeApiId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to export CSV");
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Reports"
        description="Monitoring and health summary reports per API, with sanitized telemetry CSV export."
        actions={
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={!activeApiId || exporting}>
            <Download className="size-4" aria-hidden /> {exporting ? "Exporting…" : "Export CSV"}
          </Button>
        }
      />

      {apis.length === 0 ? (
        <Panel>
          <EmptyState title="No APIs to report on" description="Add an API endpoint first to view monitoring summaries and export telemetry." />
        </Panel>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Select value={activeApiId} onValueChange={setSelectedApiId}>
              <SelectTrigger className="w-56" aria-label="Select API"><SelectValue placeholder="Select API" /></SelectTrigger>
              <SelectContent>
                {apis.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <RangePicker value={range} onChange={setRange} />
          </div>

          {isPending ? (
            <Panel><LoadingRows rows={4} /></Panel>
          ) : isError ? (
            <Panel><ErrorState message={(error as Error)?.message} onRetry={() => refetch()} /></Panel>
          ) : summary ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard label="Total observations" value={summary.totalObservations} hint={`Window: ${summary.timeRange}`} />
                <MetricCard label="Availability" value={summary.availability != null ? `${summary.availability.toFixed(2)}%` : "—"} t={summary.availability != null && summary.availability < 99 ? "warning" : "success"} />
                <MetricCard label="Avg / p95 latency" value={ms(summary.avgLatencyMs)} hint={`p95: ${ms(summary.p95LatencyMs)}`} />
                <MetricCard label="Error / timeout rate" value={`${summary.errorRate.toFixed(1)}%`} hint={`Timeouts: ${summary.timeoutRate.toFixed(1)}%`} t={summary.errorRate > 5 ? "danger" : "success"} />
              </div>
              <Panel title="Risk & alert summary" description={`Generated ${dateTime(summary.generatedAt)}`}>
                <div className="grid gap-4 sm:grid-cols-3">
                  <MetricCard label="Predictions run" value={summary.predictionCount} />
                  <MetricCard label="High-risk predictions" value={summary.highRiskPredictions} t={summary.highRiskPredictions > 0 ? "warning" : "success"} />
                  <MetricCard label="Open alerts" value={summary.openAlerts} t={summary.openAlerts > 0 ? "danger" : "success"} />
                </div>
              </Panel>
            </div>
          ) : (
            <Panel><EmptyState title="No summary available" /></Panel>
          )}
        </>
      )}
    </>
  );
}

function DemoReportsPage() {
  const { data: events } = useSuspenseQuery({ ...historyQo() });
  const [category, setCategory] = useState<string>("all");

  const filtered = useMemo(
    () => (category === "all" ? events : events.filter((e) => e.category === category)),
    [events, category],
  );

  const exportCsv = () => {
    downloadCsv(
      `apishield-history-${new Date().toISOString().slice(0, 10)}.csv`,
      filtered.map((e) => ({
        at: e.at,
        category: e.category,
        api: e.apiName,
        description: e.description,
        status: e.status,
        statusCode: e.statusCode ?? "",
        latencyMs: e.latencyMs ?? "",
        riskScore: e.riskScore ?? "",
      })),
    );
  };

  return (
    <>
      <PageHeader
        title="Reports"
        description="Combined event history across tests, failures, predictions, alerts and model evaluations. Simulated demo data."
        actions={
          <>
            <DemoTag />
            <Button variant="outline" size="sm" onClick={exportCsv} disabled={filtered.length === 0}>
              <Download className="size-4" aria-hidden /> Export CSV
            </Button>
          </>
        }
      />

      <div className="mb-4">
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="w-44" aria-label="Filter by category"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All categories</SelectItem>
            <SelectItem value="test">Tests</SelectItem>
            <SelectItem value="failure">Failures</SelectItem>
            <SelectItem value="prediction">Predictions</SelectItem>
            <SelectItem value="alert">Alerts</SelectItem>
            <SelectItem value="model">Model events</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Panel bodyClassName="p-0">
        {filtered.length === 0 ? (
          <EmptyState title="No events match this filter" description="Try another category." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>API</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Code</TableHead>
                <TableHead className="text-right">Latency</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground" title={dateTime(e.at)}><RelTime at={e.at} /></TableCell>
                  <TableCell><Pill t={categoryTone[e.category]}>{categoryLabel[e.category]}</Pill></TableCell>
                  <TableCell className="text-sm">{e.apiName}</TableCell>
                  <TableCell className="max-w-72 truncate text-sm" title={e.description}>{e.description}</TableCell>
                  <TableCell className="text-sm capitalize text-muted-foreground">{e.status}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{e.statusCode ?? "—"}</TableCell>
                  <TableCell className="text-right font-mono text-sm">{e.latencyMs != null ? ms(e.latencyMs) : e.riskScore != null ? pct(e.riskScore, 1) : "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
