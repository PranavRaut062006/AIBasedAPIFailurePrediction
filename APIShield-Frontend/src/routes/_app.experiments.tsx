import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FlaskConical, Play } from "lucide-react";
import { experimentRunQo, experimentsQo, qk } from "@/lib/queries";
import { isDemo, services } from "@/lib/services";
import type { RunStatus, TrainingRunResult } from "@/lib/types";
import { dateTime, pct } from "@/lib/format";
import { DemoTag, EmptyState, KV, PageHeader, Panel, Pill, type Tone } from "@/components/shared";
import { PageError, PagePending } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const Route = createFileRoute("/_app/experiments")({
  loader: ({ context }) => context.queryClient.ensureQueryData(experimentsQo()),
  pendingComponent: PagePending,
  errorComponent: PageError,
  head: () => ({
    meta: [
      { title: "Experiments — APIShield" },
      { name: "description", content: "Training runs for the failure-prediction model, with metrics and artifacts." },
      { property: "og:title", content: "Experiments — APIShield" },
      { property: "og:description", content: "Training runs for the failure-prediction model, with metrics and artifacts." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ExperimentsPage,
});

const statusMap: Record<RunStatus, { t: Tone; label: string }> = {
  completed: { t: "success", label: "Completed" },
  running: { t: "info", label: "Running" },
  failed: { t: "danger", label: "Failed" },
};

function RunStatusBadge({ status }: { status: RunStatus }) {
  const { t, label } = statusMap[status];
  return <Pill t={t}>{label}</Pill>;
}

function ExperimentsPage() {
  const queryClient = useQueryClient();
  const { data: runs } = useSuspenseQuery({ ...experimentsQo() });
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [trainOpen, setTrainOpen] = useState(false);
  const [datasetPath, setDatasetPath] = useState("");
  const [apiId, setApiId] = useState("");
  const [trainResult, setTrainResult] = useState<TrainingRunResult | null>(null);

  const runDetailQuery = useQuery({
    ...experimentRunQo(selectedRunId ?? ""),
    enabled: Boolean(selectedRunId),
    retry: false,
  });

  const trainMutation = useMutation({
    mutationFn: () =>
      services.experiments.triggerTraining({
        datasetPath: datasetPath.trim() || undefined,
        apiId: apiId.trim() || undefined,
      }),
    onSuccess: (res) => {
      setTrainResult(res);
      queryClient.invalidateQueries({ queryKey: qk.experiments });
      queryClient.invalidateQueries({ queryKey: qk.models });
      queryClient.invalidateQueries({ queryKey: qk.modelServing });
    },
  });

  const handleTrainSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (trainMutation.isPending) return;
    setTrainResult(null);
    trainMutation.mutate();
  };

  const best = runs.reduce<{ id: string; f1: number } | null>((acc, r) => {
    const f1 = r.metrics?.f1;
    return f1 != null && (!acc || f1 > acc.f1) ? { id: r.id, f1 } : acc;
  }, null);

  return (
    <>
      <PageHeader
        title="Experiments"
        description="Training runs evaluated on labelled telemetry. Higher PR-AUC matters most because failures are rare compared with healthy checks."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isDemo && <DemoTag>Simulated runs</DemoTag>}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setTrainResult(null);
                trainMutation.reset();
                setTrainOpen(true);
              }}
            >
              <Play className="size-3.5" aria-hidden /> Run Training
            </Button>
          </div>
        }
      />

      <Panel bodyClassName="p-0">
        {runs.length === 0 ? (
          <EmptyState title="No experiments yet" description="No MLflow training runs have been logged yet." icon={<FlaskConical className="size-6" />} />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Run</TableHead>
                <TableHead>Model</TableHead>
                <TableHead>Dataset</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Precision</TableHead>
                <TableHead className="text-right">Recall</TableHead>
                <TableHead className="text-right">F1</TableHead>
                <TableHead className="text-right">PR-AUC</TableHead>
                <TableHead className="text-right">Started</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id} className={r.id === best?.id ? "bg-info-soft/40" : undefined}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      <button
                        type="button"
                        onClick={() => setSelectedRunId(r.runId || r.id)}
                        className="text-left underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {r.name}
                      </button>
                      {r.isPromoted && <Pill t="success">Promoted</Pill>}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">{r.runId}</div>
                  </TableCell>
                  <TableCell className="text-sm">{r.modelType}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{r.datasetVersion}</TableCell>
                  <TableCell><RunStatusBadge status={r.status} /></TableCell>
                  <TableCell className="text-right font-mono text-sm tabular-nums">{pct(r.metrics?.precision)}</TableCell>
                  <TableCell className="text-right font-mono text-sm tabular-nums">{pct(r.metrics?.recall)}</TableCell>
                  <TableCell className="text-right font-mono text-sm tabular-nums">{pct(r.metrics?.f1)}</TableCell>
                  <TableCell className="text-right font-mono text-sm tabular-nums">{pct(r.metrics?.prAuc)}</TableCell>
                  <TableCell className="text-right text-sm text-muted-foreground">{dateTime(r.startedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      {best && (
        <p className="mt-3 text-xs text-muted-foreground">
          Highlighted row: best completed run so far (F1 {pct(best.f1)}). Its model powers live predictions where noted.
        </p>
      )}

      <Dialog open={trainOpen} onOpenChange={setTrainOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Trigger model training</DialogTitle>
            <DialogDescription>
              Start a candidate training run and evaluate it against the current baseline model.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleTrainSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="train-dataset-path">Dataset path (optional)</Label>
              <Input
                id="train-dataset-path"
                placeholder="e.g. data/telemetry.parquet"
                value={datasetPath}
                onChange={(e) => setDatasetPath(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="train-api-id">API ID filter (optional)</Label>
              <Input
                id="train-api-id"
                placeholder="Leave blank for all APIs"
                value={apiId}
                onChange={(e) => setApiId(e.target.value)}
              />
            </div>
            {trainMutation.isError && (
              <p className="rounded-md border border-danger/30 bg-danger-soft/40 p-2.5 text-xs text-danger">
                {trainMutation.error instanceof Error ? trainMutation.error.message : "Training request failed."}
              </p>
            )}
            {trainResult && (
              <div className="rounded-md border border-border bg-muted/40 p-3 text-xs space-y-1">
                <div className="flex items-center gap-2 font-medium">
                  <span>Status: {trainResult.status}</span>
                  {trainResult.isPromoted && <Pill t="success">Promoted</Pill>}
                </div>
                {trainResult.modelVersion && <div>Model version: <span className="font-mono">{trainResult.modelVersion}</span></div>}
                {trainResult.reason && <div className="text-muted-foreground">{trainResult.reason}</div>}
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setTrainOpen(false)}>
                Close
              </Button>
              <Button type="submit" disabled={trainMutation.isPending}>
                {trainMutation.isPending ? "Starting training…" : "Start training"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(selectedRunId)} onOpenChange={(open) => { if (!open) setSelectedRunId(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Experiment run details</DialogTitle>
            <DialogDescription className="font-mono text-xs">{selectedRunId}</DialogDescription>
          </DialogHeader>
          {runDetailQuery.isLoading ? (
            <p className="py-4 text-sm text-muted-foreground">Loading experiment run…</p>
          ) : runDetailQuery.isError ? (
            <div className="flex items-center justify-between gap-3 rounded-md border border-danger/30 bg-danger-soft/40 p-3 text-sm">
              <span className="text-danger">
                {runDetailQuery.error instanceof Error ? runDetailQuery.error.message : "Could not load run details."}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => runDetailQuery.refetch()}>
                Retry
              </Button>
            </div>
          ) : runDetailQuery.data ? (
            <div className="space-y-4 text-sm">
              <dl className="grid gap-3 sm:grid-cols-2">
                <KV label="Experiment">{runDetailQuery.data.name}</KV>
                <KV label="Model">{runDetailQuery.data.modelType}</KV>
                <KV label="Status"><RunStatusBadge status={runDetailQuery.data.status} /></KV>
                <KV label="Backend">{runDetailQuery.data.backend ?? "—"}</KV>
                <KV label="Started">{dateTime(runDetailQuery.data.startedAt)}</KV>
                <KV label="Promotion">{runDetailQuery.data.promotionStatus ?? (runDetailQuery.data.isPromoted ? "Promoted" : "Not promoted")}</KV>
              </dl>
              {runDetailQuery.data.metrics && (
                <div>
                  <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Metrics</h4>
                  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <KV label="Precision">{pct(runDetailQuery.data.metrics.precision)}</KV>
                    <KV label="Recall">{pct(runDetailQuery.data.metrics.recall)}</KV>
                    <KV label="F1">{pct(runDetailQuery.data.metrics.f1)}</KV>
                    <KV label="PR-AUC">{pct(runDetailQuery.data.metrics.prAuc)}</KV>
                  </dl>
                </div>
              )}
              {Object.keys(runDetailQuery.data.params).length > 0 && (
                <div>
                  <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Parameters</h4>
                  <dl className="grid gap-2 sm:grid-cols-2">
                    {Object.entries(runDetailQuery.data.params).map(([k, v]) => (
                      <KV key={k} label={k}><span className="font-mono text-xs">{String(v ?? "—")}</span></KV>
                    ))}
                  </dl>
                </div>
              )}
              {runDetailQuery.data.artifacts.length > 0 && (
                <div>
                  <h4 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Artifacts</h4>
                  <ul className="space-y-1 font-mono text-xs text-muted-foreground">
                    {runDetailQuery.data.artifacts.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
