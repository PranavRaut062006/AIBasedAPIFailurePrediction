import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Boxes } from "lucide-react";
import { fairnessReportQo, modelServingQo, modelsQo } from "@/lib/queries";
import { isDemo } from "@/lib/services";
import type { DeploymentStatus } from "@/lib/types";
import { dateTime, pct } from "@/lib/format";
import { DemoTag, EmptyState, KV, PageHeader, Panel, Pill, type Tone } from "@/components/shared";
import { PageError, PagePending } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const Route = createFileRoute("/_app/models")({
  loader: ({ context }) => context.queryClient.ensureQueryData(modelsQo()),
  pendingComponent: PagePending,
  errorComponent: PageError,
  head: () => ({
    meta: [
      { title: "Models — APIShield" },
      { name: "description", content: "Registered failure-prediction models and their deployment status." },
      { property: "og:title", content: "Models — APIShield" },
      { property: "og:description", content: "Registered failure-prediction models and their deployment status." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ModelsPage,
});

const statusMap: Record<DeploymentStatus, { t: Tone; label: string }> = {
  production: { t: "success", label: "Production" },
  staging: { t: "info", label: "Staging" },
  registered: { t: "neutral", label: "Registered" },
  not_deployed: { t: "neutral", label: "Not deployed" },
  failed: { t: "danger", label: "Deploy failed" },
};

function DeploymentBadge({ status }: { status: DeploymentStatus }) {
  const { t, label } = statusMap[status];
  return <Pill t={t}>{label}</Pill>;
}

function ModelsPage() {
  const { data: models } = useSuspenseQuery({ ...modelsQo() });
  const { data: serving } = useQuery({ ...modelServingQo(), retry: false });
  const fairnessQuery = useQuery({ ...fairnessReportQo(), retry: false });
  const live = models.filter((m) => m.status === "production");

  return (
    <>
      <PageHeader
        title="Models"
        description="Model registry: each version is evaluated on the same labelled telemetry before deployment."
        {...(isDemo ? { actions: <DemoTag>Simulated registry</DemoTag> } : {})}
      />

      {serving && (
        <Panel title="Active serving model" className="mb-4">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KV label="Model">{serving.modelName} {serving.modelVersion ? `v${serving.modelVersion}` : ""}</KV>
            <KV label="Type">{serving.modelType}</KV>
            <KV label="Provenance"><Pill t={serving.provenance === "trained_model" ? "success" : "warning"}>{serving.provenance}</Pill></KV>
            <KV label="Health">{serving.healthStatus}</KV>
          </dl>
        </Panel>
      )}

      <Panel bodyClassName="p-0">
        {models.length === 0 ? (
          <EmptyState title="No registered models" description="No model versions are currently registered in MLflow." icon={<Boxes className="size-6" />} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Model</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Dataset</TableHead>
                <TableHead className="text-right">F1</TableHead>
                <TableHead className="text-right">PR-AUC</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Serving endpoint</TableHead>
                <TableHead className="text-right">Registered</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {models.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>
                    <div className="text-sm font-medium">{m.name} v{m.version}</div>
                    <div className="font-mono text-xs text-muted-foreground">run {m.runId}</div>
                  </TableCell>
                  <TableCell className="text-sm">{m.modelType}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{m.datasetVersion}</TableCell>
                  <TableCell className="text-right font-mono text-sm tabular-nums">{pct(m.f1)}</TableCell>
                  <TableCell className="text-right font-mono text-sm tabular-nums">{pct(m.prAuc)}</TableCell>
                  <TableCell><DeploymentBadge status={m.status} /></TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{m.endpoint ?? (m.aliases?.length ? m.aliases.join(", ") : "—")}</TableCell>
                  <TableCell className="text-right text-sm text-muted-foreground">{dateTime(m.registeredAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <p className="mt-3 text-xs text-muted-foreground">
        {serving?.isLoaded
          ? `${serving.modelName} ${serving.modelVersion ? `v${serving.modelVersion}` : ""} (${serving.provenance}) is actively loaded for live predictions.`
          : live.length > 0
            ? `${live.map((m) => `${m.name} v${m.version}`).join(" and ")} marked as production.`
            : "No trained model is currently loaded; predictions use the configured baseline."}
      </p>

      <Panel
        title="Fairness evaluation"
        description="Group fairness and disparity checks across endpoint tiers."
        className="mt-6"
        actions={
          fairnessQuery.data ? (
            <div className="flex flex-wrap items-center gap-2">
              <Pill t={fairnessQuery.data.status === "ok" ? "success" : "neutral"}>{fairnessQuery.data.status}</Pill>
              {fairnessQuery.data.isSyntheticDemonstration && <Pill t="warning">Synthetic demonstration</Pill>}
            </div>
          ) : undefined
        }
      >
        {fairnessQuery.isLoading ? (
          <p className="py-4 text-sm text-muted-foreground">Loading fairness report…</p>
        ) : fairnessQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/30 bg-danger-soft/40 p-3 text-sm">
            <span className="text-danger">
              {fairnessQuery.error instanceof Error ? fairnessQuery.error.message : "Could not load fairness report."}
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => fairnessQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : !fairnessQuery.data ? (
          <p className="py-4 text-sm text-muted-foreground">No fairness evaluation available.</p>
        ) : (
          <div className="space-y-4">
            {fairnessQuery.data.disclaimer && (
              <p className="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                {fairnessQuery.data.disclaimer}
              </p>
            )}
            {Object.keys(fairnessQuery.data.summary).length > 0 && (
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {Object.entries(fairnessQuery.data.summary).map(([key, val]) => (
                  <KV key={key} label={key.replaceAll("_", " ")}>
                    <span className="font-mono text-sm">{val == null ? "—" : String(val)}</span>
                  </KV>
                ))}
              </dl>
            )}
            {fairnessQuery.data.aif360Metrics && Object.keys(fairnessQuery.data.aif360Metrics).length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">AIF360 metrics</h4>
                <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  {Object.entries(fairnessQuery.data.aif360Metrics).map(([key, val]) => (
                    <KV key={key} label={key.replaceAll("_", " ")}>
                      <span className="font-mono text-sm">{val == null ? "—" : String(val)}</span>
                    </KV>
                  ))}
                </dl>
              </div>
            )}
            {Object.keys(fairnessQuery.data.groups).length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Group breakdown</h4>
                <dl className="grid gap-3 sm:grid-cols-2">
                  {Object.entries(fairnessQuery.data.groups).map(([group, metrics]) => (
                    <KV key={group} label={group}>
                      <span className="font-mono text-xs">{JSON.stringify(metrics)}</span>
                    </KV>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
      </Panel>
    </>
  );
}
