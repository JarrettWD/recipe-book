import { createBrowserRouter, Navigate, RouterProvider } from "react-router";
import { AuthProvider } from "./lib/auth";
import { AppShell } from "./components/AppShell";

// Each feature lives in its own folder and is loaded as a separate route module.
// To add a feature later: create src/features/<name>/route.tsx exporting `Component`, add one line here.
const router = createBrowserRouter([
  {
    path: "/",
    Component: AppShell,
    children: [
      { index: true, element: <Navigate to="/book" replace /> },
      { path: "book", lazy: () => import("./features/book/route") },
      { path: "book/:recipeId", lazy: () => import("./features/book/route") },
      { path: "import", lazy: () => import("./features/import/route") },
      { path: "cook/:id", lazy: () => import("./features/cook/route") },
      { path: "*", element: <Navigate to="/book" replace /> },
    ],
  },
]);

export function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
