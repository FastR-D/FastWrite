export type HarnessSource = "cloud" | "local";
export type HarnessProvider = "codex" | "claude";
export type HarnessPreference = { source: HarnessSource; provider?: HarnessProvider; profileId?: string; effort?: string };
export type HarnessOption = {
  id: string; name: string; provider: HarnessProvider; model: string; policy: string;
  reasoningEffort?: string; allowedReasoningEfforts?: string[];
};

const key = "fastwrite.harness.execution";
function load(): HarnessPreference {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as HarnessPreference | null;
    if (saved?.source === "cloud" || saved?.source === "local") return saved;
  } catch { /* A browser can disable persistent storage. */ }
  return { source: "cloud" };
}

let preference = load();
const listeners = new Set<() => void>();
export const getHarnessPreference = () => preference;
export function subscribeHarnessPreference(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function saveHarnessPreference(value: HarnessPreference) {
  preference = value;
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Keep the current tab usable. */ }
  for (const listener of listeners) listener();
}
