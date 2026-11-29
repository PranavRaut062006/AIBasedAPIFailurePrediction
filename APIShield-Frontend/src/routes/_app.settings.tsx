import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { meQo, qk, settingsQo } from "@/lib/queries";
import { isDemo, services } from "@/lib/services";
import type { Settings, TimeRange } from "@/lib/types";
import { DemoTag, PageHeader, Panel } from "@/components/shared";
import { PageError, PagePending } from "@/components/layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";

export const Route = createFileRoute("/_app/settings")({
  loader: ({ context }) => context.queryClient.ensureQueryData(settingsQo()),
  pendingComponent: PagePending,
  errorComponent: PageError,
  head: () => ({
    meta: [
      { title: "Settings — APIShield" },
      { name: "description", content: "Monitoring thresholds, alerting cooldown, webhook delivery and diagnostics settings." },
      { property: "og:title", content: "Settings — APIShield" },
      { property: "og:description", content: "Monitoring thresholds, alerting cooldown, webhook delivery and diagnostics settings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

const timezones = ["UTC", "Europe/London", "America/New_York", "Asia/Kolkata"];

export interface SettingsValidationErrors {
  latencyWarningThresholdMs?: string;
  errorRateThresholdPercent?: string;
  availabilityTargetPercent?: string;
  alertCooldownMinutes?: string;
  riskThreshold?: string;
  webhookUrl?: string;
}

export function validateSettings(s: Settings): SettingsValidationErrors {
  const errors: SettingsValidationErrors = {};
  const latency = s.monitoring.latencyWarningThresholdMs;
  if (!Number.isFinite(latency) || latency < 10 || latency > 60000) {
    errors.latencyWarningThresholdMs = "Latency threshold must be between 10 and 60,000 ms.";
  }
  const errorRate = s.monitoring.errorRateThresholdPercent;
  if (!Number.isFinite(errorRate) || errorRate < 0 || errorRate > 100) {
    errors.errorRateThresholdPercent = "Error rate threshold must be between 0 and 100%.";
  }
  const availability = s.monitoring.availabilityTargetPercent;
  if (!Number.isFinite(availability) || availability < 0 || availability > 100) {
    errors.availabilityTargetPercent = "Availability target must be between 0 and 100%.";
  }
  const cooldown = s.notifications.alertCooldownMinutes;
  if (!Number.isInteger(cooldown) || cooldown < 1 || cooldown > 1440) {
    errors.alertCooldownMinutes = "Alert cooldown must be a whole number between 1 and 1,440 minutes.";
  }
  const risk = s.ml.riskThreshold;
  if (!Number.isFinite(risk) || risk < 0 || risk > 1) {
    errors.riskThreshold = "Risk threshold must be between 0 and 1.";
  }
  const webhook = s.notifications.webhookUrl?.trim() ?? "";
  if (webhook) {
    try {
      const parsed = new URL(webhook);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        errors.webhookUrl = "Webhook URL must start with http:// or https://.";
      }
    } catch {
      errors.webhookUrl = "Enter a valid http:// or https:// URL.";
    }
  }
  return errors;
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const { data: saved } = useSuspenseQuery({ ...settingsQo() });
  const { data: currentUser } = useQuery({ ...meQo(), enabled: !isDemo });
  const [draft, setDraft] = useState<Settings>(saved);

  // Reset the form if the cached settings change (e.g. after save).
  useEffect(() => setDraft(saved), [saved]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const validationErrors = validateSettings(draft);
  const hasErrors = Object.keys(validationErrors).length > 0;

  useEffect(() => {
    if (!dirty || typeof window === "undefined") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (s: Settings) => services.settings.save(s),
    onSuccess: (updated) => {
      queryClient.setQueryData(qk.settings, updated);
      setDraft(updated);
      void queryClient.invalidateQueries({ queryKey: qk.settings });
      toast.success("Settings saved");
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error && err.message ? err.message : "Couldn't save settings");
    },
  });

  const set = <K extends keyof Settings>(key: K, patch: Partial<Settings[K]>) =>
    setDraft((d) => ({ ...d, [key]: { ...d[key], ...patch } }));

  const handleSave = () => {
    if (hasErrors) {
      toast.error("Fix validation errors before saving");
      return;
    }
    save.mutate(draft);
  };

  return (
    <>
      <PageHeader
        title="Settings"
        description={
          isDemo
            ? "Defaults applied to new APIs, notification preferences and model thresholds. Simulated demo — changes are stored in memory only."
            : "Configure monitoring thresholds, alerting cooldown, webhook delivery, and automated diagnostics."
        }
        {...(isDemo ? { actions: <DemoTag>Stored in memory</DemoTag> } : {})}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        {isDemo ? (
          <Panel title="Profile" description="Shown in the sidebar and on exported reports.">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="name">Name</Label>
                <Input id="name" value={draft.profile.name} onChange={(e) => set("profile", { name: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" value={draft.profile.email} onChange={(e) => set("profile", { email: e.target.value })} />
              </div>
            </div>
          </Panel>
        ) : (
          <Panel title="Account profile" description="Managed by your authenticated session.">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="account-name">Name</Label>
                <Input id="account-name" value={currentUser?.name ?? ""} readOnly className="bg-muted/40" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="account-email">Email</Label>
                <Input id="account-email" value={currentUser?.email ?? ""} readOnly className="bg-muted/40" />
              </div>
            </div>
          </Panel>
        )}

        <Panel title="Monitoring thresholds" description="Default SLA and latency thresholds for monitoring evaluations.">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="latency-threshold">Latency warning threshold (ms)</Label>
              <Input
                id="latency-threshold"
                type="number"
                min={10}
                max={60000}
                value={String(draft.monitoring.latencyWarningThresholdMs)}
                onChange={(e) => set("monitoring", { latencyWarningThresholdMs: Number(e.target.value) })}
                aria-invalid={!!validationErrors.latencyWarningThresholdMs}
              />
              {validationErrors.latencyWarningThresholdMs && (
                <p className="text-xs text-danger">{validationErrors.latencyWarningThresholdMs}</p>
              )}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="error-rate-threshold">Error rate threshold (%)</Label>
              <Input
                id="error-rate-threshold"
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={String(draft.monitoring.errorRateThresholdPercent)}
                onChange={(e) => set("monitoring", { errorRateThresholdPercent: Number(e.target.value) })}
                aria-invalid={!!validationErrors.errorRateThresholdPercent}
              />
              {validationErrors.errorRateThresholdPercent && (
                <p className="text-xs text-danger">{validationErrors.errorRateThresholdPercent}</p>
              )}
            </div>
            <div className="grid gap-1.5 sm:col-span-2">
              <Label htmlFor="availability-target">Availability target (%)</Label>
              <Input
                id="availability-target"
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={String(draft.monitoring.availabilityTargetPercent)}
                onChange={(e) => set("monitoring", { availabilityTargetPercent: Number(e.target.value) })}
                aria-invalid={!!validationErrors.availabilityTargetPercent}
              />
              {validationErrors.availabilityTargetPercent && (
                <p className="text-xs text-danger">{validationErrors.availabilityTargetPercent}</p>
              )}
            </div>

            {isDemo && (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="interval">Check interval</Label>
                  <Select value={String(draft.monitoring.defaultInterval)} onValueChange={(v) => set("monitoring", { defaultInterval: Number(v) })}>
                    <SelectTrigger id="interval"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[30, 60, 300, 900].map((s) => <SelectItem key={s} value={String(s)}>{s < 60 ? `${s}s` : `${s / 60} min`}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="range">Default time range</Label>
                  <Select value={draft.monitoring.defaultRange} onValueChange={(v) => set("monitoring", { defaultRange: v as TimeRange })}>
                    <SelectTrigger id="range"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1h">1 hour</SelectItem>
                      <SelectItem value="6h">6 hours</SelectItem>
                      <SelectItem value="24h">24 hours</SelectItem>
                      <SelectItem value="7d">7 days</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="sm:col-span-2">
                  <Toggle
                    checked={draft.monitoring.compactTables}
                    onChange={(v) => set("monitoring", { compactTables: v })}
                    label="Compact tables"
                    hint="Reduce row height in health and history tables."
                  />
                </div>
              </>
            )}
          </div>
        </Panel>

        <Panel title="Alerting & webhooks" description="Cooldown window and webhook destination for triggered alerts.">
          <div className="space-y-4">
            <div className="grid gap-1.5">
              <Label htmlFor="cooldown">Alert cooldown (minutes)</Label>
              <Input
                id="cooldown"
                type="number"
                min={1}
                max={1440}
                value={String(draft.notifications.alertCooldownMinutes)}
                onChange={(e) => set("notifications", { alertCooldownMinutes: Number(e.target.value) })}
                aria-invalid={!!validationErrors.alertCooldownMinutes}
              />
              <p className="text-xs text-muted-foreground">Minimum minutes between duplicate alerts (1–1,440).</p>
              {validationErrors.alertCooldownMinutes && (
                <p className="text-xs text-danger">{validationErrors.alertCooldownMinutes}</p>
              )}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="webhook-url">Webhook URL</Label>
              <Input
                id="webhook-url"
                type="url"
                placeholder="https://hooks.example.com/apishield"
                value={draft.notifications.webhookUrl ?? ""}
                onChange={(e) => set("notifications", { webhookUrl: e.target.value || null })}
                aria-invalid={!!validationErrors.webhookUrl}
              />
              <p className="text-xs text-muted-foreground">Optional HTTP/HTTPS endpoint to receive alert payloads.</p>
              {validationErrors.webhookUrl && (
                <p className="text-xs text-danger">{validationErrors.webhookUrl}</p>
              )}
            </div>

            {isDemo && (
              <>
                <Toggle checked={draft.notifications.email} onChange={(v) => set("notifications", { email: v })} label="Email notifications" hint="Send a summary email for new alerts." />
                <Toggle checked={draft.notifications.highRisk} onChange={(v) => set("notifications", { highRisk: v })} label="High predicted risk" hint="Notify when risk crosses the threshold." />
                <Toggle checked={draft.notifications.failures} onChange={(v) => set("notifications", { failures: v })} label="Test failures" hint="Notify when a scheduled test fails." />
                <Toggle checked={draft.notifications.latency} onChange={(v) => set("notifications", { latency: v })} label="Latency breaches" hint="Notify when latency exceeds the limit." />
              </>
            )}
          </div>
        </Panel>

        <Panel title="Prediction & diagnostics" description="Applies when evaluating failure risk and running automated diagnostics.">
          <div className="space-y-4">
            <div>
              <Label htmlFor="threshold">High-risk alert threshold</Label>
              <div className="mt-2 flex items-center gap-3">
                <Slider
                  id="threshold"
                  className="w-44"
                  min={0}
                  max={1}
                  step={0.05}
                  value={[draft.ml.riskThreshold]}
                  onValueChange={(vals) => set("ml", { riskThreshold: vals[0] ?? draft.ml.riskThreshold })}
                />
                <span className="w-20 text-right font-mono text-sm tabular-nums">
                  {draft.ml.riskThreshold.toFixed(2)} ({Math.round(draft.ml.riskThreshold * 100)}%)
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Probabilities at or above this level count as high risk.</p>
              {validationErrors.riskThreshold && (
                <p className="text-xs text-danger">{validationErrors.riskThreshold}</p>
              )}
            </div>

            <Toggle
              checked={draft.ml.enableAutoDiagnostics}
              onChange={(v) => set("ml", { enableAutoDiagnostics: v })}
              label="Enable auto-diagnostics"
              hint="Automatically analyze telemetry for root-cause findings when issues occur."
            />

            {isDemo && (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="horizon">Prediction horizon</Label>
                  <Select value={String(draft.ml.horizonMin)} onValueChange={(v) => set("ml", { horizonMin: Number(v) })}>
                    <SelectTrigger id="horizon" className="w-44"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[5, 15, 30].map((m) => <SelectItem key={m} value={String(m)}>{m} minutes</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="model">Model version</Label>
                  <Input id="model" value={draft.ml.modelVersion} readOnly className="font-mono text-xs" aria-describedby="model-hint" />
                  <p id="model-hint" className="text-xs text-muted-foreground">Selected in MLOps → Models; read-only here.</p>
                </div>
              </>
            )}
          </div>
        </Panel>

        {isDemo && (
          <Panel title="App" description="Display preferences.">
            <div className="grid gap-1.5">
              <Label htmlFor="tz">Timezone</Label>
              <Select value={draft.app.timezone} onValueChange={(v) => set("app", { timezone: v })}>
                <SelectTrigger id="tz" className="w-56"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {timezones.map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">Timestamps in the demo are always shown in UTC.</p>
            </div>
          </Panel>
        )}
      </div>

      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" onClick={() => setDraft(saved)} disabled={!dirty || save.isPending}>
          Discard changes
        </Button>
        <Button onClick={handleSave} disabled={!dirty || hasErrors || save.isPending}>
          {save.isPending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </>
  );
}
