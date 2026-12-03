import { useCallback, useEffect, useState } from "react";
import LandingPage from "@/components/landing/LandingPage";
import YubiDashboard, { type DashboardTab } from "@/components/dashboard/YubiDashboard";
import { GooeySvgFilter } from "@/components/ui/gooey-button";

type RouteState =
  | { page: "landing" }
  | { page: "dashboard"; tab: DashboardTab };

function parseLocation(): RouteState {
  const { pathname, hash } = window.location;
  // Normalize /#overview -> /
  if (hash.toLowerCase() === "#overview") {
    window.history.replaceState(null, "", pathname === "/" ? "/" : pathname);
  }
  const cleanPath = pathname.replace(/\/+$/, "") || "/";
  if (cleanPath === "/portfolio") return { page: "dashboard", tab: "portfolio" };
  if (cleanPath === "/scenarios") return { page: "dashboard", tab: "scenarios" };
  if (cleanPath === "/console" || cleanPath === "/dashboard") {
    return { page: "dashboard", tab: "console" };
  }
  if (hash === "#console") return { page: "dashboard", tab: "console" };
  if (hash === "#portfolio") return { page: "dashboard", tab: "portfolio" };
  if (hash === "#scenarios") return { page: "dashboard", tab: "scenarios" };
  return { page: "landing" };
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(() => parseLocation());
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("yubi_theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("yubi_theme", theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    const onPop = () => setRoute(parseLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openDashboard = useCallback((tab: DashboardTab = "console") => {
    const target = tab === "console" ? "/dashboard" : `/${tab}`;
    if (window.location.pathname !== target || window.location.hash) {
      window.history.pushState(null, "", target);
    }
    setRoute({ page: "dashboard", tab });
    window.scrollTo({ top: 0 });
  }, []);

  const openLanding = useCallback(() => {
    if (window.location.pathname !== "/" || window.location.hash) {
      window.history.pushState(null, "", "/");
    }
    setRoute({ page: "landing" });
    window.scrollTo({ top: 0 });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === "light" ? "dark" : "light"));
  }, []);

  return (
    <>
      <GooeySvgFilter />
      {route.page === "landing" ? (
        <LandingPage
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenDashboard={openDashboard}
        />
      ) : (
        <YubiDashboard
          tab={route.tab}
          theme={theme}
          onChangeTab={openDashboard}
          onToggleTheme={toggleTheme}
          onBackLanding={openLanding}
        />
      )}
    </>
  );
}
