import { useMemo, useState } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { apisQo, predictionExplanationQo, predictionQo, rcasQo } from "@/lib/queries";
import { isDemo } from "@/lib/services";
import type { ExplanationMethod } from "@/lib/types";
import { dateTime, pct, resolveApiName } from "@/lib/format";
import { ContributionChart } from "@/components/charts";
import { RelTime, DemoTag, HealthBadge, KV, MetricCard, Panel, Pill, RiskBadge } from "@/components/shared";
import { PageError, PagePending } from "@/components/layout";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_app/predictions/$id")({
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(predictionQo(params.id)),
  pendingComponent: PagePending,
  errorComponent: PageError,
  head: () => ({
    meta: [
      { title: "Prediction detail — APIShield" },
      { name: "description", content: "Failure probability, risk category and feature contributions for one prediction." },
      { property: "og:title", content: "Prediction detail — APIShield" },
      { property: "og:description", content: "Failure probability, risk category and feature contributions for one prediction." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: PredictionDetail,
});

export function resolvePredictionRcaId(
  apiId: string | null | undefined,
  predictionId: string,
  demoMode: boolean,
  demoRcas?: { id: string; predictionId?: string }[],
): string | undefined {
  if (demoMode) {
    return demoRcas?.find((r) => r.predictionId === predictionId)?.id;
  }
  const trimmed = apiId?.trim();
  return trimmed || undefined;
}

function PredictionDetail() {
  const { id } = Route.useParams();
  const [method, setMethod] = useState<ExplanationMethod>("shap");
  const { data: p } = useSuspenseQuery({ ...predictionQo(id) });
  const explanationQuery = useQuery({ ...predictionExplanationQo(id, method), retry: false });
  const { data: apis, isPending: apisPending } = useQuery({ ...apisQo(), retry: false });
  const { data: rcas } = useQuery({ ...rcasQo(), enabled: isDemo, retry: false });

  const apiNameById = useMemo(
    () => new Map((apis ?? []).map((a) => [a.id, a.name])),
    [apis],
  );
  const displayName = resolveApiName(apiNameById, p.apiId, p.apiName, apisPending);
  const validApiId = p.apiId?.trim() || undefined;
  const rcaId = resolvePredictionRcaId(p.apiId, p.id, isDemo, rcas);

  return (
    <>
      <Link to="/predictions" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> All predictions
      </Link>
      <div className="mt-3 mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold tracking-tight">{displayName}</h1>
        <HealthBadge status={p.currentHealth} />
        <RiskBadge risk={p.risk} score={p.probability} />
        {(isDemo || p.simulated) && <DemoTag>{p.simulated ? "Demo provenance" : "Simulated prediction"}</DemoTag>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Failure probability" value={pct(p.probability, 1)} hint={`Within ${p.horizonMin} minutes`} />
        <MetricCard label="Risk category" value={<RiskBadge risk={p.risk} />} hint="Threshold-based classification" />
        <MetricCard label="Prediction horizon" value={`${p.horizonMin} min`} hint="Window the estimate covers" />
        <MetricCard label="Model version" value={<span className="font-mono text-base">{p.modelVersion}</span>} hint={dateTime(p.predictedAt)} />
      </div>

      <Panel
        title="Feature contributions"
        description="How much each input feature pushed the prediction toward (red) or away from (green) failure. Feature importance does not establish the actual root cause."
        className="mt-6"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {explanationQuery.data && (
              <>
                <Pill t="neutral">{explanationQuery.data.method.toUpperCase()}</Pill>
                {explanationQuery.data.isFallback && <Pill t="warning">Fallback</Pill>}
              </>
            )}
            <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5" role="group" aria-label="Explanation method">
              {(["shap", "lime", "heuristic"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  aria-pressed={method === m}
                  className={`rounded px-2.5 py-1 text-xs font-medium uppercase transition-colors ${
                    method === m
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
        }
      >
        {explanationQuery.isLoading ? (
          <p className="py-6 text-sm text-muted-foreground">Loading {method.toUpperCase()} explanation…</p>
        ) : explanationQuery.isError ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/30 bg-danger-soft/40 p-3 text-sm">
            <span className="text-danger">
              {explanationQuery.error instanceof Error
                ? explanationQuery.error.message
                : "Could not load explanation."}
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => explanationQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : (explanationQuery.data?.features ?? p.features).length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No feature attributions available for this method.</p>
        ) : (
          <ContributionChart data={explanationQuery.data?.features ?? p.features} />
        )}
      </Panel>

      <Panel title="Reading this prediction" className="mt-4">
        <dl className="grid gap-4 sm:grid-cols-2">
          <KV label="Current health">This reflects checks that already ran — {p.currentHealth} right now.</KV>
          <KV label="Predicted risk">This is the model's estimate for the next {p.horizonMin} minutes, not a measurement.</KV>
          <KV label="Generated">{dateTime(p.predictedAt)} (<RelTime at={p.predictedAt} />)</KV>
          <KV label="Explanation">
            {isDemo
              ? "Contributions shown are simulated until a trained backend model is connected."
              : "Feature attributions computed for this prediction."}
          </KV>
        </dl>
      </Panel>

      <div className="mt-4 flex flex-wrap gap-2">
        {validApiId && (
          <Button asChild variant="outline" size="sm">
            <Link to="/apis/$id" params={{ id: validApiId }}>View API</Link>
          </Button>
        )}
        {rcaId && (
          <Button asChild size="sm">
            <Link to="/analysis/$id" params={{ id: rcaId }}><ShieldAlert className="size-3.5" aria-hidden /> Open root-cause analysis</Link>
          </Button>
        )}
      </div>
    </>
  );
}
