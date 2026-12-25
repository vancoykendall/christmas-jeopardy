import createClient from "openapi-fetch";
import type { paths } from "./schema";

export const api = createClient<paths>({
  baseUrl: "",
  cache: "no-store",
});

// Immediately apply StateResponse payloads from host mutations so the UI never
// waits on SSE (even if a proxy/tunnel momentarily stalls or reconnects).
api.use({
  async onResponse({ request, response }) {
    if (
      response.ok &&
      request.method !== "GET" &&
      request.url.includes("/api/host/")
    ) {
      try {
        const data = (await response.clone().json()) as {
          ok?: boolean;
          state?: { view?: string };
        };
        if (data && data.state && typeof data.state.view === "string") {
          window.dispatchEvent(
            new CustomEvent("jeopardy:host-state", { detail: data.state })
          );
        }
      } catch {
        // Non-JSON or empty response — ignore
      }
    }
    return response;
  },
});

export function apiErrorMessage(error: unknown, fallback = "Request failed"): string {
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
  }
  return fallback;
}
