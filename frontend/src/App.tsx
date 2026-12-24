import { TvDisplay } from "./pages/TvDisplay";
import { HostDashboard } from "./pages/HostDashboard";
import { PhoneBuzzer } from "./pages/PhoneBuzzer";

export function App() {
  const path = window.location.pathname.toLowerCase();

  if (path.startsWith("/host")) {
    return <HostDashboard />;
  }
  if (path.startsWith("/buzzer") || path.startsWith("/play")) {
    return <PhoneBuzzer />;
  }
  return <TvDisplay />;
}
