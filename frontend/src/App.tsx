import { useEffect } from "react";
import { TvDisplay } from "./pages/TvDisplay";
import { HostDashboard } from "./pages/HostDashboard";
import { PhoneBuzzer } from "./pages/PhoneBuzzer";
import { applyRouteFavicon, type AppRouteKind } from "./utils/favicon";

function resolveRoute(pathname: string): AppRouteKind {
  const path = pathname.toLowerCase();
  if (path.startsWith("/host")) return "host";
  if (path.startsWith("/buzzer") || path.startsWith("/play")) return "buzzer";
  return "board";
}

export function App() {
  const route = resolveRoute(window.location.pathname);

  useEffect(() => {
    applyRouteFavicon(route);
  }, [route]);

  if (route === "host") {
    return <HostDashboard />;
  }
  if (route === "buzzer") {
    return <PhoneBuzzer />;
  }
  return <TvDisplay />;
}
