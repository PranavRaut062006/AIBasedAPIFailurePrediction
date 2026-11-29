import { createFileRoute, redirect } from "@tanstack/react-router";
import { AppShell, PageError, PagePending } from "@/components/layout";
import { meQo } from "@/lib/queries";

export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ context, location }) => {
    // Session cookies live in the browser; skip auth redirect during Node SSR.
    if (typeof window === "undefined") {
      return;
    }
    const user = await context.queryClient.ensureQueryData(meQo());
    if (!user) {
      throw redirect({
        to: "/login",
        search: { redirect: location.href },
      });
    }
    return { user };
  },
  component: AppShell,
  pendingComponent: PagePending,
  errorComponent: PageError,
});
