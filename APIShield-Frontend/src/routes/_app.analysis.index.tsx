import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { rcasQo } from "@/lib/queries";
import { isDemo } from "@/lib/services";
import { RelTime, DemoTag, EmptyState, HealthBadge, PageHeader, Panel, Pill  } from "@/components/shared";
import { PageError, PagePending } from "@/components/layout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const Route = createFileRoute("/_app/analysis/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(rcasQo()),
  pendingComponent: PagePending,
  errorComponent: PageError,
  head: () => ({
    meta: [
      { title: "Root-cause analysis — APIShield" },
      { name: "description", content: "Investigations linking incidents, predictions, telemetry evidence and recommendations." },
      { property: "og:title", content: "Root-cause analysis — APIShield" },
      { property: "og:description", content: "Investigations linking incidents, predictions, telemetry evidence and recommendations." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AnalysisPage,
});

function AnalysisPage() {
  const { data: rcas } = useSuspenseQuery({ ...rcasQo() });

  return (
    <>
      <PageHeader
        title="Root-cause analysis"
        description="Diagnostics that connect telemetry findings and recommended troubleshooting steps for each endpoint."
        {...(isDemo ? { actions: <DemoTag>Simulated diagnostics</DemoTag> } : {})}
      />

      <Panel bodyClassName="p-0">
        {rcas.length === 0 ? (
          <EmptyState title="No analyses yet" description="Add an API endpoint and run tests or monitoring checks to generate diagnostics." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>API</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Findings</TableHead>
                <TableHead>Summary</TableHead>
                <TableHead>Investigated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rcas.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Link to="/analysis/$id" params={{ id: r.id }} className="text-sm font-medium hover:underline">{r.apiName}</Link>
                    {r.endpoint && <span className="mt-0.5 block max-w-64 truncate font-mono text-xs text-muted-foreground">{r.endpoint}</span>}
                  </TableCell>
                  <TableCell>
                    {r.overallStatus === "insufficient_data" ? (
                      <Pill t="neutral">Insufficient data</Pill>
                    ) : (
                      <HealthBadge status={r.currentHealth} />
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-sm">
                    {r.findings ? `${r.findings.length} finding${r.findings.length === 1 ? "" : "s"}` : `${r.causes.length} cause${r.causes.length === 1 ? "" : "s"}`}
                  </TableCell>
                  <TableCell className="max-w-72 truncate text-sm text-muted-foreground">
                    {r.summary || `+${r.latencyChangePct}% latency / +${r.errorRateChangePct}% errors`}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground"><RelTime at={r.investigatedAt} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
