import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { qk } from "./lib/queries";
import { setUnauthorizedHandler } from "./lib/services";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
  });

  setUnauthorizedHandler(() => {
    queryClient.setQueryData(qk.me, null);
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
    if (typeof window !== "undefined" && window.location.pathname !== "/login") {
      void router.navigate({ to: "/login" });
    }
  });

  return router;
};
