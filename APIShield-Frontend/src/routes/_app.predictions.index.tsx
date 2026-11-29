import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { predictionsQo, apisQo, qk } from "@/lib/queries";
import { isDemo, services } from "@/lib/services";
import type { Prediction, RiskLevel } from "@/lib/types";
import { pct, resolveApiName } from "@/lib/format";
import { RelTime, DemoTag, EmptyState, HealthBadge, PageHeader, Panel, RiskBadge  } from "@/components/shared";
import { PageError, PagePending } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const Route = createFileRoute("/_app/predictions/")({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(predictionsQo()),
      context.queryClient.ensureQueryData(apisQo()),
    ]),
  pendingComponent: PagePending,
  errorComponent: PageError,
  head: () => ({
    meta: [
      { title: "Failure predictions — APIShield" },
      { name: "description", content: "Model-generated failure risk per endpoint, with feature explanations." },
      { property: "og:title", content: "Failure predictions — APIShield" },
      { property: "og:description", content: "Model-generated failure risk per endpoint, with feature explanations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PredictionsPage,
});

function PredictionsPage() {
  const { data: predictions } = useSuspenseQuery({ ...predictionsQo() });
  const { data: apis } = useSuspenseQuery({ ...apisQo() });

  const [apiFilter, setApiFilter] = useState<string>("all");
  const [riskFilter, setRiskFilter] = useState<string>("all");

  const list: Prediction[] = Array.isArray(predictions) ? predictions : (predictions as any)?.items && Array.isArray((predictions as any).items) ? (predictions as any).items : [];

  const apiNameById = useMemo(
    () => new Map(apis.map((a) => [a.id, a.name])),
    [apis],
  );

  const filtered = useMemo(
    () =>
      list.filter(
        (p) => (apiFilter === "all" || p.apiId === apiFilter) && (riskFilter === "all" || p.risk === (riskFilter as RiskLevel)),
      ),
    [list, apiFilter, riskFilter],
  );

  return (
    <>
      <PageHeader
        title="Predictions"
        description="Estimated failure probability for a future window, produced by the trained model. Risk estimates are probabilistic and cannot guarantee future failures."
        actions={
          <div className="flex items-center gap-2">
            <RunPredictionDialog apis={apis} />
            {isDemo && <DemoTag>Demo inference</DemoTag>}
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <Select value={apiFilter} onValueChange={setApiFilter}>
          <SelectTrigger className="w-44" aria-label="Filter by API"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All APIs</SelectItem>
            {apis.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={riskFilter} onValueChange={setRiskFilter}>
          <SelectTrigger className="w-40" aria-label="Filter by risk"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All risk levels</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <Panel bodyClassName="p-0">
        {filtered.length === 0 ? (
          <EmptyState
            title={list.length === 0 ? "No predictions yet" : "No predictions match these filters"}
            description={
              list.length === 0
                ? "Run a prediction on one of your monitored APIs to see failure risk estimates."
                : "Try a different API or risk level, or click Run Prediction to generate a new evaluation."
            }
            action={<RunPredictionDialog apis={apis} />}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>API</TableHead>
                <TableHead>Current health</TableHead>
                <TableHead>Failure probability</TableHead>
                <TableHead>Risk</TableHead>
                <TableHead>Horizon</TableHead>
                <TableHead>Predicted</TableHead>
                <TableHead>Model</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <Link to="/predictions/$id" params={{ id: p.id }} className="text-sm font-medium hover:underline">
                      {resolveApiName(apiNameById, p.apiId, p.apiName)}
                    </Link>
                  </TableCell>
                  <TableCell><HealthBadge status={p.currentHealth} /></TableCell>
                  <TableCell className="font-mono text-sm tabular-nums">{pct(p.probability, 1)}</TableCell>
                  <TableCell><RiskBadge risk={p.risk} /></TableCell>
                  <TableCell className="text-sm">{p.horizonMin} min</TableCell>
                  <TableCell className="text-sm text-muted-foreground"><RelTime at={p.predictedAt} /></TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{p.modelVersion}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </>
  );
}

function RunPredictionDialog({ apis }: { apis: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [selectedApi, setSelectedApi] = useState(apis[0]?.id || "");
  const [method, setMethod] = useState<"shap" | "lime">("shap");
  const [loading, setLoading] = useState(false);
  const queryClient = useQueryClient();
  const router = useRouter();

  const handleRun = async () => {
    const apiId = selectedApi || apis[0]?.id;
    if (!apiId) {
      toast.error("Please add an API endpoint first");
      return;
    }
    setLoading(true);
    try {
      const pred = await services.predictions.predict(apiId, method);
      toast.success(`Prediction generated: ${Math.round(pred.probability * 100)}% failure risk (${pred.risk.toUpperCase()})`);
      queryClient.invalidateQueries({ queryKey: qk.predictions });
      setOpen(false);
      await router.navigate({ to: "/predictions/$id", params: { id: pred.id } });
    } catch (e: any) {
      toast.error(e?.message || "Prediction failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" className="gap-1.5">
          <Play className="size-3.5 fill-current" aria-hidden /> Run Prediction
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Run AI Failure Prediction</DialogTitle>
          <DialogDescription>
            Select a monitored API to compute predicted failure probability and generate SHAP / LIME feature attributions.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Monitored API Endpoint</Label>
            <Select value={selectedApi || apis[0]?.id || ""} onValueChange={setSelectedApi}>
              <SelectTrigger><SelectValue placeholder="Select API" /></SelectTrigger>
              <SelectContent>
                {apis.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Explainability Method</Label>
            <Select value={method} onValueChange={(v: "shap" | "lime") => setMethod(v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="shap">SHAP (TreeExplainer Feature Attribution)</SelectItem>
                <SelectItem value="lime">LIME (Local Interpretable Explanations)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={loading}>Cancel</Button>
          <Button onClick={handleRun} disabled={loading || apis.length === 0}>
            {loading && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}
            Generate Prediction
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
