// Accessing either storage property can throw when site data is blocked.
// A private tab draft must never fall back to persistent storage.
type Scope = "local" | "tab";
const storage = (scope: Scope) => scope === "tab" ? window.sessionStorage : window.localStorage;

export const readStorage = (key: string, scope: Scope = "local"): string | null => {
  try {
    return storage(scope).getItem(key);
  } catch {
    return null;
  }
};

export const writeStorage = (key: string, value: string, scope: Scope = "local") => {
  try {
    storage(scope).setItem(key, value);
  } catch {
    // Not remembered on this browser; the current page still works.
  }
};
