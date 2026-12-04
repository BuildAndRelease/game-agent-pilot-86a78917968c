import type { ActivityLocator } from "./locator";
import type {
  ActivityContext,
  GameSession,
  LeaderboardView,
  RewardCenter,
  RewardContact,
  RewardRanking,
  SaveRead,
  SaveRecord,
  SaveRequest,
} from "./types";

interface APIEnvelope<T> {
  data: T;
  request_id: string;
}

interface APIErrorBody {
  error?: {
    code?: string;
    message?: string;
    retryable?: boolean;
    details?: Record<string, unknown>;
  };
  request_id?: string;
}

export class PlatformError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryable = false,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "PlatformError";
  }
}

export class PlatformClient {
  private csrfToken = "";

  constructor(private readonly locator: ActivityLocator) {}

  private get contextPath() {
    return `/api/v1/game/games/${encodeURIComponent(this.locator.gameID)}/activities/${encodeURIComponent(this.locator.activityID)}`;
  }

  private async csrf(): Promise<string> {
    if (this.csrfToken) return this.csrfToken;
    const response = await this.request<{ csrf_token: string }>(
      "/api/v1/game/auth/csrf",
      "GET",
      undefined,
      false,
    );
    this.csrfToken = response.csrf_token;
    return this.csrfToken;
  }

  private async request<T>(
    path: string,
    method: "GET" | "POST" | "PUT" | "DELETE",
    body?: unknown,
    csrf = method !== "GET",
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (csrf) headers["X-CSRF-Token"] = await this.csrf();

    let response: Response;
    try {
      response = await fetch(path, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new PlatformError(
        0,
        "NETWORK_ERROR",
        "网络连接失败，请检查网络后重试",
        true,
      );
    }

    if (response.status === 204) return undefined as T;
    const payload = (await response.json().catch(() => ({}))) as
      APIEnvelope<T> | APIErrorBody;
    if (!response.ok) {
      const error = (payload as APIErrorBody).error;
      throw new PlatformError(
        response.status,
        error?.code ?? "REQUEST_FAILED",
        error?.message ?? "请求失败，请稍后重试",
        error?.retryable ?? response.status >= 500,
        error?.details ?? {},
      );
    }
    return (payload as APIEnvelope<T>).data;
  }

  getContext(): Promise<ActivityContext> {
    return this.request<ActivityContext>(
      this.contextPath +
        "/context?release_id=" +
        encodeURIComponent(this.locator.releaseID),
      "GET",
    );
  }

  exchangeSession(providerAccessToken: string): Promise<GameSession> {
    return this.request<GameSession>("/api/v1/game/sessions", "POST", {
      provider_access_token: providerAccessToken,
      game_id: this.locator.gameID,
      activity_id: this.locator.activityID,
      release_id: this.locator.releaseID,
    });
  }

  loadSave(): Promise<SaveRead> {
    return this.request<SaveRead>(this.contextPath + "/save", "GET");
  }

  save(request: SaveRequest): Promise<SaveRecord> {
    return this.request<SaveRecord>(this.contextPath + "/save", "PUT", request);
  }

  rewards(): Promise<RewardCenter> {
    return this.request<RewardCenter>(this.contextPath + "/rewards", "GET");
  }

  rewardRanking(ruleID: string, periodDate?: string): Promise<RewardRanking> {
    const query = new URLSearchParams({ rule_id: ruleID });
    if (periodDate) query.set("period_date", periodDate);
    return this.request<RewardRanking>(
      this.contextPath + "/rankings?" + query.toString(),
      "GET",
    );
  }

  cdk(awardID: string): Promise<{ award_id: string; codes: string[] }> {
    return this.request(
      this.contextPath + "/rewards/" + encodeURIComponent(awardID) + "/cdk",
      "GET",
    );
  }

  loadProfileAddress(): Promise<{
    exists: boolean;
    address: RewardContact | null;
  }> {
    return this.request(this.contextPath + "/profile/address", "GET");
  }

  saveProfileAddress(
    address: RewardContact,
  ): Promise<{ saved: boolean; address: RewardContact }> {
    return this.request(this.contextPath + "/profile/address", "PUT", address);
  }

  saveAwardAddress(
    awardID: string,
    address: RewardContact,
  ): Promise<{
    award_id: string;
    address_state: "submitted";
    version: number;
  }> {
    return this.request(
      this.contextPath + "/rewards/" + encodeURIComponent(awardID) + "/address",
      "PUT",
      address,
    );
  }

  leaderboard(): Promise<LeaderboardView> {
    return this.request<LeaderboardView>(
      this.contextPath + "/leaderboard?view=final",
      "GET",
    );
  }

  async logout(): Promise<void> {
    await this.request<void>(
      "/api/v1/game/sessions/current?game_id=" +
        encodeURIComponent(this.locator.gameID),
      "DELETE",
    );
    this.csrfToken = "";
  }
}
