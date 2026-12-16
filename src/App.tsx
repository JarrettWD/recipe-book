import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { AuthProvider } from "./lib/auth";
import { AppShell } from "./components/AppShell";

// Each feature lives in its own folder and is loaded as a separate route module.
// To add a feature later: create src/features/<name>/route.tsx exporting `Component`, add one line here.
// basename: the app's folder on the published site ("/recipe-book"), or "/" in local development.
// Every Link, NavLink and navigate() below is relative to it, so they need no changes.
const basename = import.meta.env.BASE_URL.replace(/\/$/, "") || "/";

const router = createBrowserRouter([
  {
    path: "/",
    Component: AppShell,
    children: [
      { index: true, element: <Navigate to="/book" replace /> },
      { path: "book/:recipeId?", lazy: () => import("./features/book/route") },
      { path: "import", lazy: () => import("./features/import/route") },
      { path: "cook/:id", lazy: () => import("./features/cook/route") },
      { path: "recipe/:id/edit", lazy: () => import("./features/edit/route") },
      { path: "recipe/:id/history", lazy: () => import("./features/history/route") },
      { path: "dungeon", lazy: () => import("./features/dungeon/route") },
      { path: "spin", lazy: () => import("./features/spin/route") },
      { path: "people", lazy: () => import("./features/people/route") },
      { path: "tastes", lazy: () => import("./features/tastes/route") },
      { path: "plan", lazy: () => import("./features/plan/route") },
      { path: "requests", lazy: () => import("./features/plan/requestsPage") },
      { path: "list", lazy: () => import("./features/plan/list") },
      { path: "ideas", lazy: () => import("./features/ideas/route") },
      { path: "passport", lazy: () => import("./features/passport/route") },
      { path: "globe", lazy: () => import("./features/globe/route") },
      { path: "*", element: <Navigate to="/book" replace /> },
    ],
  },
], { basename });

export function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
