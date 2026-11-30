import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { qk } from "./lib/queries";
import { ServiceError, setUnauthorizedHandler } from "./lib/services";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => {
          if (error instanceof ServiceError && error.status === 401) {
            return false;
          }
          return failureCount < 1;
        },
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  let isRedirecting = false;

  setUnauthorizedHandler(() => {
    queryClient.setQueryData(qk.me, null);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
    if (typeof window !== "undefined") {
      const path = window.location.pathname;
      if (path !== "/login" && path !== "/signup" && path !== "/forgot-password") {
        if (!isRedirecting) {
          isRedirecting = true;
          const redirectTarget = `${path}${window.location.search}`;
          void router
            .navigate({ to: "/login", search: { redirect: redirectTarget } })
            .finally(() => {
              isRedirecting = false;
            });
        }
      }
    }
  });

  return router;
};
