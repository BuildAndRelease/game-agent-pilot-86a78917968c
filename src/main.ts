import "./style.css";
import type { TetrisGame } from "./game/scenes/tetris";
import type { FinishedRun, TetrisSnapshot } from "./game/domain/tetris";
import { applyFinishedRun, createEmptyProgress } from "./game/domain/progress";
import { PlatformClient, PlatformError } from "./platform/client";
import { LoginSDK } from "./platform/ms-web-sdk";
import { readActivityLocator, type ActivityLocator } from "./platform/locator";
import type {
  ActivityContext,
  GameSaveData,
  GameSession,
  RewardCenter,
  RewardContact,
  RewardRanking,
} from "./platform/types";
import { SaveAdapter, userFacingSaveError } from "./save/adapter";

type Screen = "boot" | "entry" | "login" | "game" | "reward" | "error";
type IdentityMode = "guest" | "formal";

function element<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`缺少页面元素 ${selector}`);
  return found;
}

const views: Record<Screen, HTMLElement> = {
  boot: element("#boot-view"),
  entry: element("#entry-view"),
  login: element("#login-view"),
  game: element("#game-view"),
  reward: element("#reward-view"),
  error: element("#error-view"),
};
const activityTitle = element<HTMLElement>("#activity-title");
const activityMeta = element<HTMLElement>("#activity-meta");
const environmentBadge = element<HTMLElement>("#environment-badge");
const guestButton = element<HTMLButtonElement>("#guest-button");
const loginButton = element<HTMLButtonElement>("#login-button");
const loginBack = element<HTMLButtonElement>("#login-back");
const loginForm = element<HTMLFormElement>("#login-form");
const phoneInput = element<HTMLInputElement>("#phone");
const codeInput = element<HTMLInputElement>("#verify-code");
const sendCodeButton = element<HTMLButtonElement>("#send-code");
const loginSubmit = element<HTMLButtonElement>("#login-submit");
const loginMessage = element<HTMLElement>("#login-message");
const identityBadge = element<HTMLElement>("#identity-badge");
const scoreValue = element<HTMLOutputElement>("#score-value");
const levelValue = element<HTMLOutputElement>("#level-value");
const linesValue = element<HTMLOutputElement>("#lines-value");
const bestScore = element<HTMLOutputElement>("#best-score");
const completedRuns = element<HTMLOutputElement>("#completed-runs");
const gameContainer = element<HTMLElement>("#game");
const gameStatus = element<HTMLElement>("#game-status");
const saveStatus = element<HTMLElement>("#save-status");
const startGameButton = element<HTMLButtonElement>("#start-game");
const pauseGameButton = element<HTMLButtonElement>("#pause-game");
const overlay = element<HTMLElement>("#game-overlay");
const overlayTitle = element<HTMLElement>("#overlay-title");
const overlayMessage = element<HTMLElement>("#overlay-message");
const overlayPrimary = element<HTMLButtonElement>("#overlay-primary");
const overlaySecondary = element<HTMLButtonElement>("#overlay-secondary");
const touchControls = element<HTMLElement>("#touch-controls");
const retrySaveButton = element<HTMLButtonElement>("#retry-save");
const leaveGameButton = element<HTMLButtonElement>("#leave-game");
const openRewardsButton = element<HTMLButtonElement>("#open-rewards");
const rewardBackButton = element<HTMLButtonElement>("#reward-back");
const rewardMessage = element<HTMLElement>("#reward-message");
const rewardRulesContainer = element<HTMLElement>("#reward-rules");
const rewardRankingContainer = element<HTMLElement>("#reward-ranking");
const rewardPointsContainer = element<HTMLElement>("#reward-points");
const rewardAwardsContainer = element<HTMLElement>("#reward-awards");
const rewardAddressPanel = element<HTMLElement>("#reward-address-panel");
const rewardAddressForm = element<HTMLFormElement>("#reward-address-form");
const rewardAwardID = element<HTMLInputElement>("#reward-award-id");
const retryContextButton = element<HTMLButtonElement>("#retry-context");

let locator: ActivityLocator;
let client: PlatformClient;
let context: ActivityContext;
let loginSDK: LoginSDK | undefined;
let saveAdapter: SaveAdapter | undefined;
let activeGame: TetrisGame | undefined;
let formalSession: GameSession | undefined;
let identityMode: IdentityMode = "guest";
let currentData: GameSaveData = createEmptyProgress();
let countdownTimer: number | undefined;
let overlayMode: "start" | "pause" | "gameover" = "start";
/** Platform sync is an optional enhancement; gameplay never depends on it. */
let platformReady = false;

const BEST_SCORE_KEY = "tetris.bestScore";

/** Best score always readable offline; platform sync stays optional. */
function readLocalBest(): number {
  try {
    const value = Number(localStorage.getItem(BEST_SCORE_KEY));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

function writeLocalBest(value: number): void {
  try {
    localStorage.setItem(BEST_SCORE_KEY, String(Math.max(0, Math.floor(value))));
  } catch {
    // Private mode or storage quota: the round still completes normally.
  }
}

function displayedBest(score = 0): number {
  return Math.max(
    readLocalBest(),
    currentData.leaderboard.best_score,
    Math.floor(score),
  );
}

function showOverlay(
  mode: "start" | "pause" | "gameover",
  title: string,
  message: string,
  primaryLabel: string,
  secondaryLabel?: string,
): void {
  overlayMode = mode;
  overlayTitle.textContent = title;
  overlayMessage.textContent = message;
  overlayPrimary.textContent = primaryLabel;
  overlaySecondary.hidden = !secondaryLabel;
  if (secondaryLabel) overlaySecondary.textContent = secondaryLabel;
  overlay.hidden = false;
}

function hideOverlay(): void {
  overlay.hidden = true;
}

function setScreen(screen: Screen) {
  for (const [name, view] of Object.entries(views)) {
    view.hidden = name !== screen;
  }
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function renderData(data: GameSaveData) {
  bestScore.value = String(displayedBest());
  completedRuns.value = `${data.state.completed_runs} 局`;
}

function renderSnapshot(snapshot: TetrisSnapshot) {
  scoreValue.value = String(snapshot.score);
  levelValue.value = String(snapshot.level);
  linesValue.value = String(snapshot.lines);
  bestScore.value = String(displayedBest(snapshot.score));
}

function setSaveStatus(message: string, isError = false) {
  saveStatus.textContent = message;
  saveStatus.classList.toggle("error", isError);
}

function setLoginMessage(message: string, success = false) {
  loginMessage.textContent = message;
  loginMessage.classList.toggle("success", success);
}

function setLoginBusy(busy: boolean) {
  loginSubmit.disabled = busy;
  phoneInput.disabled = busy;
  codeInput.disabled = busy;
  if (busy && countdownTimer === undefined) sendCodeButton.disabled = true;
  if (!busy && countdownTimer === undefined) sendCodeButton.disabled = false;
}

function startCodeCountdown(seconds: number) {
  if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
  let remaining = seconds;
  const render = () => {
    sendCodeButton.textContent = `${remaining} 秒后重发`;
    sendCodeButton.disabled = true;
  };
  render();
  countdownTimer = window.setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      if (countdownTimer !== undefined) window.clearInterval(countdownTimer);
      countdownTimer = undefined;
      sendCodeButton.textContent = "重新获取";
      sendCodeButton.disabled = false;
      return;
    }
    render();
  }, 1000);
}

async function enterFormalGame(session: GameSession) {
  if (!client || !locator || !context) return;
  formalSession = session;
  identityMode = "formal";
  if (!saveAdapter) {
    saveAdapter = new SaveAdapter(client, locator, context);
  }
  const loaded = await saveAdapter.load();
  currentData = loaded.data;
  renderData(currentData);
  setScreen("game");
  identityBadge.textContent = session.user_public.display_name
    ? `已登录 · ${session.user_public.display_name}`
    : "已登录玩家";
  openRewardsButton.hidden = false;
  leaveGameButton.textContent = "退出登录";
  setSaveStatus(
    loaded.exists ? "已恢复本次活动存档。" : "首次参与，本次活动尚无存档。",
  );
  void prepareGame();
}

async function exchangeExistingToken(sdk: LoginSDK): Promise<boolean> {
  const token = sdk.existingToken();
  if (!token || !client) return false;
  setLoginMessage("正在恢复登录状态…", true);
  setLoginBusy(true);
  try {
    const session = await client.exchangeSession(token);
    await enterFormalGame(session);
    return true;
  } catch (error) {
    if (error instanceof PlatformError && error.status === 401) {
      setLoginMessage("登录已过期，请重新验证手机号。");
      return false;
    }
    setLoginMessage(
      error instanceof Error ? error.message : "登录状态恢复失败，请重试。",
    );
    return false;
  } finally {
    setLoginBusy(false);
  }
}

async function openLogin() {
  if (!platformReady || !context || !client) {
    setLoginMessage("当前为本地模式，登录暂不可用；请选择游客游玩。");
    setScreen("login");
    return;
  }
  if (!context.auth) {
    setLoginMessage("当前活动未配置可用的登录服务，请选择游客游玩。");
    setScreen("login");
    return;
  }
  setScreen("login");
  setLoginMessage("正在准备登录…", true);
  setLoginBusy(true);
  try {
    loginSDK = await LoginSDK.create(context.auth);
    setLoginMessage("");
    const restored = await exchangeExistingToken(loginSDK);
    if (!restored) phoneInput.focus();
  } catch (error) {
    setLoginMessage(
      error instanceof Error ? error.message : "登录服务初始化失败",
    );
  } finally {
    setLoginBusy(false);
  }
}

async function sendCode() {
  if (!loginSDK) {
    setLoginMessage("登录服务尚未就绪，请稍后重试。");
    return;
  }
  const phone = phoneInput.value.trim();
  if (!/^1\d{10}$/.test(phone)) {
    setLoginMessage("请输入有效的 11 位手机号。");
    phoneInput.focus();
    return;
  }
  sendCodeButton.disabled = true;
  sendCodeButton.textContent = "发送中…";
  setLoginMessage("");
  try {
    await loginSDK.sendCode(phone);
    setLoginMessage("验证码已发送，请查看短信。", true);
    startCodeCountdown(60);
    codeInput.focus();
  } catch (error) {
    sendCodeButton.disabled = false;
    sendCodeButton.textContent = "重新获取";
    setLoginMessage(error instanceof Error ? error.message : "验证码发送失败");
  }
}

async function submitLogin(event: SubmitEvent) {
  event.preventDefault();
  if (!loginSDK || !client) {
    setLoginMessage("登录服务尚未就绪，请稍后重试。");
    return;
  }
  const phone = phoneInput.value.trim();
  const code = codeInput.value.trim();
  if (!/^1\d{10}$/.test(phone) || !code) {
    setLoginMessage("请输入手机号和短信验证码。");
    return;
  }
  setLoginMessage("正在验证并进入活动…", true);
  setLoginBusy(true);
  try {
    const token = await loginSDK.login(phone, code);
    const session = await client.exchangeSession(token);
    await enterFormalGame(session);
  } catch (error) {
    setLoginMessage(
      error instanceof Error ? error.message : "登录失败，请重试",
    );
  } finally {
    setLoginBusy(false);
  }
}

async function persistFormalRun(result: FinishedRun) {
  if (!saveAdapter || !formalSession) return;
  startGameButton.disabled = true;
  retrySaveButton.hidden = true;
  setSaveStatus("正在保存活动进度…");
  try {
    const saved = await saveAdapter.saveFinished(
      result.duration_ms,
      result.score,
    );
    currentData = saved.data;
    renderData(currentData);
    gameStatus.textContent = "本局完成！成绩已保存。";
    setSaveStatus(
      `已保存 · 最高分 ${saved.data.leaderboard.best_score} · 已完成 ${saved.data.state.completed_runs} 局`,
    );
  } catch (error) {
    currentData = saveAdapter.getData();
    renderData(currentData);
    gameStatus.textContent = "本局完成，但成绩尚未保存。";
    setSaveStatus(userFacingSaveError(error), true);
    retrySaveButton.hidden = !saveAdapter.hasPendingSave();
    if (error instanceof PlatformError && error.status === 401) {
      formalSession = undefined;
      leaveGameButton.textContent = "返回登录";
    }
  } finally {
    startGameButton.disabled = saveAdapter.hasPendingSave();
  }
}

async function retrySave() {
  if (!saveAdapter) return;
  retrySaveButton.disabled = true;
  setSaveStatus("正在重试保存…");
  try {
    const saved = await saveAdapter.retryPending();
    currentData = saved.data;
    renderData(currentData);
    retrySaveButton.hidden = true;
    startGameButton.disabled = false;
    gameStatus.textContent = "本局完成！成绩已保存。";
    setSaveStatus(
      `已保存 · 最高分 ${saved.data.leaderboard.best_score} · 已完成 ${saved.data.state.completed_runs} 局`,
    );
  } catch (error) {
    setSaveStatus(userFacingSaveError(error), true);
  } finally {
    retrySaveButton.disabled = false;
  }
}

function previousShanghaiDate(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const date = new Date(parts + "T00:00:00+08:00");
  date.setDate(date.getDate() - 1);
  return date.toISOString().slice(0, 10);
}

function rewardRuleText(rule: RewardCenter["rules"][number]): string {
  if (rule.criterion_type === "daily_task") {
    return `每日任务：${rule.task_field} ${rule.task_operator} ${String(rule.task_value)}，奖励 ${rule.resource_name} × ${rule.quantity_per_award}`;
  }
  const scope = rule.period_type === "daily" ? "每日榜" : "活动最终榜";
  const range =
    rule.rank_from && rule.rank_to
      ? `第 ${rule.rank_from}${rule.rank_to === rule.rank_from ? "" : `–${rule.rank_to}`} 名`
      : "指定名次";
  return `${scope} ${range}：按 ${rule.primary_field} ${rule.primary_order}${rule.secondary_field ? `，再按 ${rule.secondary_field} ${rule.secondary_order}` : ""}，奖励 ${rule.resource_name} × ${rule.quantity_per_award}`;
}

function renderRewardRules(rules: RewardCenter["rules"]) {
  rewardRulesContainer.replaceChildren();
  if (!rules.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "当前活动暂无奖励规则。";
    rewardRulesContainer.append(empty);
    return;
  }
  for (const rule of rules) {
    const item = document.createElement("article");
    item.className = "reward-center-item";
    const title = document.createElement("strong");
    title.textContent = rule.resource_name;
    const body = document.createElement("p");
    body.textContent = rewardRuleText(rule);
    item.append(title, body);
    rewardRulesContainer.append(item);
  }
}

function renderRewardRanking(ranking: RewardRanking | null) {
  rewardRankingContainer.replaceChildren();
  if (!ranking) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "当前没有可展示的排名。";
    rewardRankingContainer.append(empty);
    return;
  }
  if (ranking.me) {
    const me = document.createElement("article");
    me.className = "reward-center-item";
    const title = document.createElement("strong");
    title.textContent = `我的排名：第 ${ranking.me.rank} 名`;
    const body = document.createElement("p");
    body.textContent = JSON.stringify(ranking.me.metrics);
    me.append(title, body);
    rewardRankingContainer.append(me);
  }
  const top = document.createElement("ol");
  for (const row of ranking.items.slice(0, 10)) {
    const item = document.createElement("li");
    item.textContent = `${row.rank}. ${row.display_name} · ${JSON.stringify(row.metrics)}`;
    top.append(item);
  }
  rewardRankingContainer.append(top);
}

function showRewardAddressForm(awardID: string) {
  rewardAwardID.value = awardID;
  rewardAddressPanel.hidden = false;
  rewardAddressPanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function renderRewardCenter(data: RewardCenter) {
  renderRewardRules(data.rules);
  rewardPointsContainer.replaceChildren();
  for (const balance of data.point_balances) {
    const badge = document.createElement("span");
    badge.textContent = `${balance.name}：${balance.balance}`;
    rewardPointsContainer.append(badge);
  }
  rewardAwardsContainer.replaceChildren();
  if (!data.awards.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "暂无已授奖记录。运营人工确认后会显示在这里。";
    rewardAwardsContainer.append(empty);
  }
  for (const award of data.awards) {
    const item = document.createElement("article");
    item.className = "reward-center-item";
    const title = document.createElement("strong");
    title.textContent = `${award.resource_name} × ${award.quantity}`;
    const body = document.createElement("p");
    body.textContent =
      award.resource_kind === "physical"
        ? `已授奖 · ${award.address_state === "submitted" ? "地址已提交" : "待填地址"}`
        : "已授奖";
    item.append(title, body);
    if (award.resource_kind === "cdk") {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "查看 CDK";
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          const result = await client.cdk(award.award_id);
          const code = document.createElement("code");
          code.className = "cdk-code";
          code.textContent = result.codes.join("  ");
          item.append(code);
          button.remove();
        } catch (error) {
          rewardMessage.textContent = userFacingSaveError(error);
          button.disabled = false;
        }
      });
      item.append(button);
    }
    if (
      award.resource_kind === "physical" &&
      award.address_state !== "submitted"
    ) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "填写收货地址";
      button.addEventListener("click", () =>
        showRewardAddressForm(award.award_id),
      );
      item.append(button);
    }
    rewardAwardsContainer.append(item);
  }
  const rankRule = data.rules.find((rule) => rule.criterion_type === "rank");
  if (!rankRule) {
    renderRewardRanking(null);
    return;
  }
  try {
    const ranking = await client.rewardRanking(
      rankRule.rule_id,
      rankRule.period_type === "daily" ? previousShanghaiDate() : undefined,
    );
    renderRewardRanking(ranking);
  } catch (error) {
    renderRewardRanking(null);
    rewardMessage.textContent =
      error instanceof PlatformError ? error.message : "排名暂时不可用";
  }
}

async function openRewardCenter() {
  if (!formalSession) return;
  setScreen("reward");
  rewardMessage.textContent = "正在读取奖励记录…";
  rewardAddressPanel.hidden = true;
  try {
    const [data, address] = await Promise.all([
      client.rewards(),
      client.loadProfileAddress(),
    ]);
    if (address.exists && address.address) {
      for (const key of [
        "recipient_name",
        "phone",
        "province",
        "city",
        "district",
        "address_detail",
      ] as const) {
        const input = rewardAddressForm.elements.namedItem(key);
        if (
          input instanceof HTMLInputElement ||
          input instanceof HTMLTextAreaElement
        )
          input.value = address.address[key];
      }
    }
    await renderRewardCenter(data);
    rewardMessage.textContent = "";
  } catch (error) {
    rewardMessage.textContent = userFacingSaveError(error);
  }
}

async function submitRewardAddress(event: SubmitEvent) {
  event.preventDefault();
  if (!formalSession || !rewardAwardID.value) return;
  const form = new FormData(rewardAddressForm);
  const address: RewardContact = {
    recipient_name: String(form.get("recipient_name") || "").trim(),
    phone: String(form.get("phone") || "").trim(),
    province: String(form.get("province") || "").trim(),
    city: String(form.get("city") || "").trim(),
    district: String(form.get("district") || "").trim(),
    address_detail: String(form.get("address_detail") || "").trim(),
  };
  try {
    await client.saveAwardAddress(rewardAwardID.value, address);
    rewardMessage.textContent = "收货地址已保存";
    rewardAddressPanel.hidden = true;
    await openRewardCenter();
  } catch (error) {
    rewardMessage.textContent = userFacingSaveError(error);
  }
}

function handleGameOver(result: FinishedRun) {
  writeLocalBest(Math.max(readLocalBest(), result.score));
  renderSnapshot({
    board: [],
    active: [],
    ghost: [],
    nextType: null,
    score: result.score,
    level: result.level,
    lines: result.lines,
    status: "gameover",
  });
  startGameButton.disabled = false;
  startGameButton.textContent = "重新开始";
  pauseGameButton.disabled = true;
  showOverlay(
    "gameover",
    "游戏结束",
    `本局 ${result.score} 分 · 消除 ${result.lines} 行 · 等级 ${result.level}`,
    "重新开始",
    "返回选择",
  );
  gameStatus.textContent = "游戏结束。";
  if (identityMode === "guest") {
    currentData = applyFinishedRun(
      currentData,
      result.duration_ms,
      result.score,
    );
    renderData(currentData);
    setSaveStatus("游客成绩仅本次有效，不保存、不参与排行榜。");
    return;
  }
  void persistFormalRun(result);
}

async function prepareGame() {
  if (identityMode === "formal" && saveAdapter?.hasPendingSave()) return;
  activeGame?.destroy();
  scoreValue.value = "0";
  levelValue.value = "1";
  linesValue.value = "0";
  bestScore.value = String(displayedBest());
  startGameButton.disabled = true;
  startGameButton.textContent = "开始游戏";
  pauseGameButton.disabled = true;
  gameStatus.textContent = "点击开始游戏。";
  retrySaveButton.hidden = true;
  showOverlay(
    "start",
    "准备开始",
    "方向键左右移动、↓ 软降、↑ 旋转、空格硬降；P 或 Esc 暂停。",
    "开始游戏",
  );
  const { TetrisGame } = await import("./game/scenes/tetris");
  const callbacks = {
    onReady() {
      startGameButton.disabled = false;
    },
    onUpdate(snapshot: TetrisSnapshot) {
      renderSnapshot(snapshot);
    },
    onPause(paused: boolean) {
      pauseGameButton.textContent = paused ? "继续" : "暂停";
      pauseGameButton.disabled = false;
      if (paused) {
        gameStatus.textContent = "已暂停。";
        showOverlay("pause", "已暂停", "按 P 或 Esc 继续游戏。", "继续");
      } else {
        hideOverlay();
        gameStatus.textContent = "游戏中…";
      }
    },
    onGameOver(result: FinishedRun) {
      handleGameOver(result);
    },
  };
  activeGame = new TetrisGame(gameContainer, callbacks);
}

function beginRound() {
  if (!activeGame) return;
  hideOverlay();
  startGameButton.disabled = false;
  startGameButton.textContent = "重新开始";
  pauseGameButton.disabled = false;
  pauseGameButton.textContent = "暂停";
  gameStatus.textContent = "游戏中…";
  activeGame.start();
}

function beginGuestGame() {
  identityMode = "guest";
  formalSession = undefined;
  saveAdapter = undefined;
  currentData = createEmptyProgress();
  renderData(currentData);
  identityBadge.textContent = "游客";
  openRewardsButton.hidden = true;
  leaveGameButton.textContent = "返回选择";
  setSaveStatus("游客进度不保存、不参与排行榜。");
  setScreen("game");
  void prepareGame();
}

async function leaveGame() {
  leaveGameButton.disabled = true;
  try {
    if (formalSession && client) await client.logout();
  } catch {
    // A revoked/expired session still ends the local game entry path.
  }
  loginSDK?.logout();
  window.location.reload();
}

/**
 * Renders the login/guest entry in local mode. Missing activity context is not
 * an error: the guest path never touches platform storage or leaderboards.
 */
function enterLocalMode(reason: string) {
  platformReady = false;
  activityTitle.textContent = "俄罗斯方块";
  activityMeta.textContent = reason;
  environmentBadge.hidden = true;
  loginButton.disabled = false;
  loginButton.title = reason;
  setScreen("entry");
}

async function boot() {
  setScreen("boot");
  const found = readActivityLocator(window.location);
  if (!found) {
    enterLocalMode(
      "本地模式 · 最高分保存在本机；平台存档与排行榜不可用。选择游客即可开始游戏。",
    );
    return;
  }
  locator = found;
  client = new PlatformClient(found);
  try {
    context = await client.getContext();
    if (
      context.game_id !== locator.gameID ||
      context.activity_id !== locator.activityID
    ) {
      throw new Error("活动上下文与页面定位信息不一致");
    }
    if (!context.release_compatible) {
      throw new Error("当前游戏代码版本与活动不兼容，请重新进入活动");
    }
    platformReady = true;
    activityTitle.textContent = "俄罗斯方块";
    const state = context.activity_writable ? "进行中" : "已截止（只读）";
    activityMeta.textContent = `${formatDate(context.starts_at)} 至 ${formatDate(context.ends_at)} · ${state}`;
    environmentBadge.textContent =
      context.auth?.env === "prod" ? "正式环境" : "测试环境";
    environmentBadge.hidden = false;
    loginButton.disabled = !context.auth;
    loginButton.title = context.auth ? "" : "当前活动未配置可用的登录服务";
    setScreen("entry");
  } catch (error) {
    enterLocalMode(
      `活动信息暂不可用（${error instanceof Error ? error.message : "读取失败"}）· 已降级本地模式，选择游客仍可正常游玩。`,
    );
  }
}

guestButton.addEventListener("click", beginGuestGame);
loginButton.addEventListener("click", () => void openLogin());
loginBack.addEventListener("click", () => {
  setLoginMessage("");
  setScreen("entry");
});
sendCodeButton.addEventListener("click", () => void sendCode());
loginForm.addEventListener("submit", (event) => void submitLogin(event));
startGameButton.addEventListener("click", beginRound);
pauseGameButton.addEventListener("click", () => {
  if (!activeGame) return;
  if (activeGame.isPlaying) activeGame.pause();
  else activeGame.togglePause();
});
overlayPrimary.addEventListener("click", () => {
  if (!activeGame) return;
  if (overlayMode === "pause") activeGame.togglePause();
  else beginRound();
});
overlaySecondary.addEventListener("click", () => void leaveGame());
touchControls.addEventListener("pointerdown", (event) => {
  const button = (event.target as HTMLElement | null)?.closest<
    HTMLButtonElement
  >("[data-tetris-action]");
  if (!button || !activeGame) return;
  event.preventDefault();
  switch (button.dataset.tetrisAction) {
    case "left":
      activeGame.moveLeft();
      break;
    case "right":
      activeGame.moveRight();
      break;
    case "soft":
      activeGame.softDrop();
      break;
    case "rotate":
      activeGame.rotate();
      break;
    case "hard":
      activeGame.hardDrop();
      break;
    case "pause":
      if (activeGame.isPlaying) activeGame.pause();
      else activeGame.togglePause();
      break;
    default:
      break;
  }
});
retrySaveButton.addEventListener("click", () => void retrySave());
leaveGameButton.addEventListener("click", () => void leaveGame());
openRewardsButton.addEventListener("click", () => void openRewardCenter());
rewardBackButton.addEventListener("click", () => setScreen("game"));
rewardAddressForm.addEventListener(
  "submit",
  (event) => void submitRewardAddress(event),
);
retryContextButton.addEventListener("click", () => window.location.reload());
// Activity parameters may arrive after first paint (history navigation). The
// entry is already usable in local mode, so this only upgrades to platform sync.
window.addEventListener("popstate", () => {
  if (!platformReady) void boot();
});
window.addEventListener("pagehide", () => activeGame?.destroy(), {
  once: true,
});

void boot();
