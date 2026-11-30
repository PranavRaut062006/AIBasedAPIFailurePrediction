import { createFileRoute, isRedirect, redirect } from "@tanstack/react-router";
import { AppShell, PageError, PagePending } from "@/components/layout";
import { meQo } from "@/lib/queries";
import { ServiceError } from "@/lib/services";

export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ context, location }) => {
    // Session cookies live in the browser; skip auth redirect during Node SSR.
    if (typeof window === "undefined") {
      return;
    }
    try {
      const user = await context.queryClient.ensureQueryData(meQo());
      if (!user) {
        throw redirect({
          to: "/login",
          search: { redirect: location.href },
        });
      }
      return { user };
    } catch (err) {
      if (isRedirect(err)) throw err;
      if (err instanceof ServiceError && err.status === 401) {
        throw redirect({
          to: "/login",
          search: { redirect: location.href },
        });
      }
      throw err;
    }
  },
  component: AppShell,
  pendingComponent: PagePending,
  errorComponent: PageError,
});
