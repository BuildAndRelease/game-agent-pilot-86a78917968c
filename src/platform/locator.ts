export interface ActivityLocator {
  gameID: string;
  activityID: string;
  releaseID: string;
}

interface LocatorInput {
  pathname: string;
  search: string;
}

function decoded(value: string | null): string {
  return value ? decodeURIComponent(value.trim()) : "";
}

/**
 * Reads the activity locator from the URL.
 *
 * Returns `null` when the page was opened without a complete activity context
 * (a bare preview, for example). Callers must treat that as "local mode" —
 * missing platform context never blocks the login/guest entry or gameplay.
 */
export function readActivityLocator(
  location: LocatorInput,
): ActivityLocator | null {
  const params = new URLSearchParams(location.search);
  const pathMatch = location.pathname.match(
    /\/games\/([^/]+)\/activities\/([^/]+)\/?$/,
  );
  const gameID = decoded(params.get("game_id")) || decoded(pathMatch?.[1] ?? null);
  const activityID =
    decoded(params.get("activity_id")) || decoded(pathMatch?.[2] ?? null);
  const releaseID = decoded(params.get("release_id"));
  if (!gameID || !activityID || !releaseID) return null;
  return { gameID, activityID, releaseID };
}
