const SESSION_KEY = "vapt9.online.session.v1";

function normalizeApiBase(value) {
  return String(value ?? "").trim().replace(/\/+$/, "");
}

function isConfiguredApiBase(value) {
  try {
    const url = new URL(value);
    const isLocal = ["localhost", "127.0.0.1"].includes(url.hostname);
    return (url.protocol === "https:" || (isLocal && url.protocol === "http:"))
      && !url.hostname.includes("YOUR-WORKER-NAME");
  } catch {
    return false;
  }
}

export class OnlineClient {
  constructor({ apiBase, onState = () => {}, onStatus = () => {}, onError = () => {}, onRoomClosed = () => {} } = {}) {
    this.apiBase = normalizeApiBase(apiBase);
    this.onState = onState;
    this.onStatus = onStatus;
    this.onError = onError;
    this.onRoomClosed = onRoomClosed;
    this.session = null;
    this.socket = null;
    this.retryTimer = null;
    this.retryDelay = 600;
    this.closedByUser = false;
    this.actionPending = false;
    this.rematchRequestPending = false;
    this.lastRevision = 0;
  }

  get configured() {
    return isConfiguredApiBase(this.apiBase);
  }

  async request(path, body) {
    if (!this.configured) {
      throw new Error("オンラインサーバーのURLが未設定です。online-config.jsを設定してください。");
    }
    const response = await fetch(`${this.apiBase}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    let payload;
    try { payload = await response.json(); }
    catch { payload = {}; }
    if (!response.ok) {
      const error = new Error(payload.message || `サーバーエラー (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  async createRoom(name, { isPublic = true, reconnectGraceSeconds = 150 } = {}) {
    const result = await this.request("/api/rooms", {
      name,
      isPublic: isPublic !== false,
      reconnectGraceSeconds,
    });
    this.setSession({ roomCode: result.roomCode, playerId: result.playerId, token: result.token, name });
    this.connect();
    return result;
  }

  async joinRoom(roomCode, name) {
    const code = String(roomCode || "").trim().toUpperCase();
    const result = await this.request(`/api/rooms/${encodeURIComponent(code)}/join`, { name });
    this.setSession({ roomCode: result.roomCode, playerId: result.playerId, token: result.token, name });
    this.connect();
    return result;
  }

  async joinRandomRoom(name) {
    const result = await this.request("/api/rooms/random-join", { name });
    this.setSession({ roomCode: result.roomCode, playerId: result.playerId, token: result.token, name });
    this.connect();
    return result;
  }

  setSession(session) {
    this.session = session;
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    this.closedByUser = false;
    this.retryDelay = 600;
  }

  static readSavedSession() {
    try {
      const value = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
      if (value && value.roomCode && value.playerId && value.token) return value;
    } catch { /* ignore malformed local storage */ }
    return null;
  }

  async restoreSession() {
    const session = OnlineClient.readSavedSession();
    if (!session) return false;
    if (!this.configured) {
      this.onError("オンラインサーバーのURLが未設定のため、前回のルームに接続できません。");
      return false;
    }
    this.session = session;
    this.closedByUser = false;
    try {
      await this.request(`/api/rooms/${encodeURIComponent(session.roomCode)}`);
    } catch (error) {
      if (error.status === 404) {
        this.disconnect({ forget: true });
        this.onRoomClosed("前回のオンラインルームは終了または期限切れです。新しいルームを作成するか、参加コードを入力してください。", "ROOM_EXPIRED");
        return false;
      }
      // A temporary network failure should not erase the session; the
      // WebSocket reconnect loop will keep trying in the background.
    }
    this.connect();
    return true;
  }

  connect() {
    if (!this.session || !this.configured || this.closedByUser) return;
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) return;
    clearTimeout(this.retryTimer);
    const wsBase = this.apiBase.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    const socket = new WebSocket(`${wsBase}/ws/rooms/${encodeURIComponent(this.session.roomCode)}`);
    this.socket = socket;
    this.onStatus("connecting");

    socket.addEventListener("open", () => {
      socket.send(JSON.stringify({
        type: "AUTH",
        playerId: this.session.playerId,
        token: this.session.token,
      }));
    });

    socket.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(event.data); }
      catch { return; }
      if (message.type === "STATE") {
        this.retryDelay = 600;
        this.actionPending = false;
        this.lastRevision = message.revision || this.lastRevision;
        this.onStatus("connected");
        this.onState(message);
      } else if (message.type === "REMATCH_REQUEST_ACK") {
        this.rematchRequestPending = false;
      } else if (message.type === "ERROR") {
        this.actionPending = false;
        this.rematchRequestPending = false;
        if (["ROOM_CLOSED", "ROOM_EXPIRED", "SESSION_REVOKED"].includes(message.code)) {
          const notice = message.message || "オンラインルームは終了しました。";
          this.disconnect({ forget: true });
          this.onRoomClosed(notice, message.code);
          return;
        }
        this.onError(message.message || "オンライン操作に失敗しました。");
      } else if (message.type === "NOTICE") {
        this.onStatus(message.status || "connected");
      }
    });

    socket.addEventListener("close", () => {
      if (this.socket === socket) this.socket = null;
      this.actionPending = false;
      this.rematchRequestPending = false;
      if (this.closedByUser) {
        this.onStatus("disconnected");
        return;
      }
      this.onStatus("reconnecting");
      this.scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      this.onStatus("reconnecting");
    });
  }

  scheduleReconnect() {
    if (this.closedByUser || this.retryTimer) return;
    const delay = this.retryDelay + Math.floor(Math.random() * 250);
    this.retryDelay = Math.min(15000, Math.round(this.retryDelay * 1.7));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delay);
  }

  sendAction(action) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.onError("サーバーとの接続が復旧するまでお待ちください。");
      return false;
    }
    if (this.actionPending) return false;
    this.actionPending = true;
    this.socket.send(JSON.stringify({ type: "ACTION", action }));
    return true;
  }

  sendRematchRequest() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      this.onError("サーバーとの接続が復旧するまでお待ちください。");
      return false;
    }
    // Prevent rapid double-clicks from toggling a wish on and immediately off.
    if (this.rematchRequestPending) return false;
    this.rematchRequestPending = true;
    this.socket.send(JSON.stringify({ type: "REMATCH_REQUEST" }));
    return true;
  }

  async leaveRoom() {
    if (!this.session) return;
    await this.request(`/api/rooms/${encodeURIComponent(this.session.roomCode)}/leave`, {
      playerId: this.session.playerId,
      token: this.session.token,
    });
    this.disconnect({ forget: true });
  }

  disconnect({ forget = false } = {}) {
    this.closedByUser = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.socket) {
      try { this.socket.close(1000, "client disconnect"); } catch { /* ignore */ }
      this.socket = null;
    }
    if (forget) {
      localStorage.removeItem(SESSION_KEY);
      this.session = null;
    }
    this.onStatus("disconnected");
  }
}
