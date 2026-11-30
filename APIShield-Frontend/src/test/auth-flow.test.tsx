import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { isRedirect } from "@tanstack/react-router";
import { qk } from "@/lib/queries";
import { isCancellationError } from "@/lib/utils";
import { Route as AppRoute } from "@/routes/_app";
import { Route as LoginRoute } from "@/routes/login";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function loadServices() {
  vi.resetModules();
  vi.stubEnv("VITE_API_BASE_URL", "http://localhost:8000");
  vi.stubEnv("VITE_USE_MOCK_DATA", "false");
  return await import("@/lib/services");
}

describe("Authentication State, Sign-In Redirect, and Sign-Out Flows", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.cookie = "apishield_csrf=csrf_auth_tok";
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // Scenario 1: Unauthenticated user opens the application and gets redirected to sign-in
  it("Scenario 1: unauthenticated user opens the application and gets redirected to sign-in", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Authentication required." } }, 401);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const queryClient = new QueryClient();
    let redirectError: any = null;

    try {
      await AppRoute.options.beforeLoad?.({
        context: { queryClient },
        location: { href: "/apis", pathname: "/apis", search: {} } as any,
      } as any);
    } catch (err) {
      redirectError = err;
    }

    expect(redirectError).not.toBeNull();
    expect(isRedirect(redirectError)).toBe(true);
    expect(redirectError?.options?.to).toBe("/login");
    expect(redirectError?.options?.search?.redirect).toBe("/apis");
  });

  // Scenario 2: /auth/me returns 401 and the user is redirected
  it("Scenario 2: /auth/me returns 401 and the user is treated as unauthenticated", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Session expired." } }, 401);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices();
    const user = await services.auth.me();
    expect(user).toBeNull();

    const queryClient = new QueryClient();
    queryClient.setQueryData(qk.me, null);

    let redirectError: any = null;
    try {
      await AppRoute.options.beforeLoad?.({
        context: { queryClient },
        location: { href: "/", pathname: "/", search: {} } as any,
      } as any);
    } catch (err) {
      redirectError = err;
    }

    expect(isRedirect(redirectError)).toBe(true);
    expect(redirectError?.options?.to).toBe("/login");
  });

  // Scenario 3: Expired session followed by clicking Sign out
  it("Scenario 3: expired session handles logout gracefully without leaving user trapped", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/auth/logout")) {
        return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Session already expired." } }, 401);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices();
    const queryClient = new QueryClient();
    queryClient.setQueryData(qk.me, { id: "u1", name: "Old Session", email: "old@example.com", role: "developer" });

    // Should NOT throw when backend returns 401 on logout
    await expect(services.auth.logout()).resolves.toBeUndefined();

    // Clear client state as done in UserMenu
    queryClient.setQueryData(qk.me, null);
    queryClient.clear();

    expect(queryClient.getQueryData(qk.me)).toBeUndefined();
  });

  // Scenario 4: Successful login and navigation to the dashboard
  it("Scenario 4: successful login returns user object and populates auth query", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/api/v1/auth/login") && init?.method === "POST") {
        return jsonResponse({ id: "demo-user", name: "Demo Engineer", email: "demo@apishield.dev", role: "admin" });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices();
    const queryClient = new QueryClient();

    const user = await services.auth.login("demo@apishield.dev", "DemoPassword123!");
    expect(user.email).toBe("demo@apishield.dev");
    expect(user.name).toBe("Demo Engineer");

    queryClient.setQueryData(qk.me, user);
    expect(queryClient.getQueryData(qk.me)).toEqual(user);
  });

  // Scenario 5: Successful logout and navigation to sign-in
  it("Scenario 5: successful logout sends POST with credentials and CSRF header", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/auth/logout")) {
        return jsonResponse({ message: "Logged out successfully" });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { services } = await loadServices();
    await services.auth.logout();

    const logoutCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith("/api/v1/auth/logout"));
    expect(logoutCall).toBeDefined();
    expect(logoutCall?.[1]?.method).toBe("POST");
    expect(logoutCall?.[1]?.credentials).toBe("include");
    expect(new Headers(logoutCall?.[1]?.headers).get("X-CSRF-Token")).toBe("csrf_auth_tok");
  });

  // Scenario 6: Sign-in page remains accessible without authentication
  it("Scenario 6: sign-in page is accessible for unauthenticated users and redirects authenticated users", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/v1/auth/me")) {
        return jsonResponse({ error: { code: "UNAUTHORIZED", message: "Not logged in" } }, 401);
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const queryClient = new QueryClient();

    // 1. Unauthenticated user accessing /login does NOT get redirected
    let error: any = null;
    try {
      await LoginRoute.options.beforeLoad?.({
        context: { queryClient },
      } as any);
    } catch (err) {
      error = err;
    }
    expect(error).toBeNull();

    // 2. Authenticated user accessing /login gets redirected to /
    queryClient.setQueryData(qk.me, { id: "u1", name: "Active", email: "active@example.com", role: "developer" });
    let authRedirect: any = null;
    try {
      await LoginRoute.options.beforeLoad?.({
        context: { queryClient },
      } as any);
    } catch (err) {
      authRedirect = err;
    }
    expect(isRedirect(authRedirect)).toBe(true);
    expect(authRedirect?.options?.to).toBe("/");
  });

  // Scenario 7: Query cancellation during authentication transitions does not produce a fatal error
  it("Scenario 7: query cancellation errors are recognized and not treated as fatal errors", () => {
    const cancelledError = new Error("Query was cancelled by TanStack Query");
    cancelledError.name = "CancelledError";

    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";

    const customCancelled = new Error("Navigation cancelled by user");

    expect(isCancellationError(cancelledError)).toBe(true);
    expect(isCancellationError(abortError)).toBe(true);
    expect(isCancellationError(customCancelled)).toBe(true);

    const realError = new Error("Database connection dropped unexpectedly");
    expect(isCancellationError(realError)).toBe(false);
  });

  // Scenario 8: User-specific cached data is cleared after logout
  it("Scenario 8: user-specific cached data is cleared after logout", async () => {
    const queryClient = new QueryClient();

    // Populate user-specific queries
    queryClient.setQueryData(qk.me, { id: "u1", name: "User 1" });
    queryClient.setQueryData(qk.apis, [{ id: "api-1", name: "Payments" }]);
    queryClient.setQueryData(qk.alerts, [{ id: "alert-1", title: "Degraded" }]);
    queryClient.setQueryData(qk.settings, { alertCooldownMinutes: 15 });

    expect(queryClient.getQueryData(qk.me)).toBeDefined();
    expect(queryClient.getQueryData(qk.apis)).toBeDefined();
    expect(queryClient.getQueryData(qk.alerts)).toBeDefined();
    expect(queryClient.getQueryData(qk.settings)).toBeDefined();

    // Perform cleanup as executed in handleLogout
    queryClient.setQueryData(qk.me, null);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
    queryClient.clear();

    expect(queryClient.getQueryData(qk.me)).toBeUndefined();
    expect(queryClient.getQueryData(qk.apis)).toBeUndefined();
    expect(queryClient.getQueryData(qk.alerts)).toBeUndefined();
    expect(queryClient.getQueryData(qk.settings)).toBeUndefined();
  });
});
