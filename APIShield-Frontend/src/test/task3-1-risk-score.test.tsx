import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { RiskBadge } from "@/components/shared";
import { pct } from "@/lib/format";
import { countHighRiskApis } from "@/routes/_app.index";

async function loadServices(useMock: "true" | "false" = "false") {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", useMock);
  return await import("@/lib/services");
}

describe("Task 3.1 — Risk Score Scale & Dashboard Critical Risk Counting", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Task A: mapApiResponse normalizes backend 0–100 riskScore to 0–1 scale", async () => {
    const { mapApiResponse } = await loadServices("false");

    const cases: Array<[number, number, string]> = [
      [0, 0, "0%"],
      [25, 0.25, "25%"],
      [50, 0.5, "50%"],
      [80, 0.8, "80%"],
      [100, 1, "100%"],
    ];

    for (const [backendScore, expectedFrontend, expectedDisplay] of cases) {
      const mapped = mapApiResponse({
        id: `api_${backendScore}`,
        name: "Test API",
        url: "https://api.example.com",
        riskScore: backendScore,
      });
      expect(mapped.riskScore).toBe(expectedFrontend);
      expect(pct(mapped.riskScore)).toBe(expectedDisplay);
    }

    // Also supports snake_case risk_score
    const snake = mapApiResponse({
      id: "api_snake",
      name: "Snake API",
      url: "https://api.example.com",
      risk_score: 80,
    });
    expect(snake.riskScore).toBe(0.8);
  });

  it("Task A: handles null, undefined, and non-finite riskScore safely", async () => {
    const { mapApiResponse } = await loadServices("false");

    expect(
      mapApiResponse({ id: "1", name: "A", url: "https://a.com", riskScore: null }).riskScore,
    ).toBeNull();
    expect(
      mapApiResponse({ id: "2", name: "B", url: "https://b.com" }).riskScore,
    ).toBeNull();
    expect(
      mapApiResponse({ id: "3", name: "C", url: "https://c.com", riskScore: Number.NaN }).riskScore,
    ).toBeNull();
    expect(pct(null)).toBe("—");
  });

  it("Task A: RiskBadge displays 80% for normalized 0.8 and omits percentage for null", () => {
    const { rerender } = render(<RiskBadge risk="high" score={0.8} />);
    expect(screen.getByText("80%")).toBeInTheDocument();

    rerender(<RiskBadge risk="unknown" score={null} />);
    expect(screen.getByText("N/A")).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it("Task B: countHighRiskApis includes both high and critical and excludes other levels", () => {
    const apis = [
      { risk: "low" },
      { risk: "medium" },
      { risk: "unknown" },
      { risk: "high" },
      { risk: "critical" },
      { risk: "critical" },
    ];
    expect(countHighRiskApis(apis)).toBe(3);
    expect(countHighRiskApis([{ risk: "low" }, { risk: "medium" }, { risk: "unknown" }])).toBe(0);
    expect(countHighRiskApis([])).toBe(0);
  });

  it("Demo mode remains unaffected when VITE_USE_MOCK_DATA=true", async () => {
    const { services, isDemo } = await loadServices("true");
    expect(isDemo).toBe(true);

    const demoApis = await services.apis.list();
    expect(demoApis.length).toBeGreaterThan(0);
    for (const api of demoApis) {
      if (api.riskScore != null) {
        expect(api.riskScore).toBeGreaterThanOrEqual(0);
        expect(api.riskScore).toBeLessThanOrEqual(1);
      }
    }
  });
});
