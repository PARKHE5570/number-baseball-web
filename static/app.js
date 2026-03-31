const socket = io();

let myPlayerId = null;
let currentState = null;
let toastTimer = null;
let memoExcluded = new Set();
let memoInitialized = false;

const el = {
  startPage: document.getElementById("startPage"),
  lobbyPage: document.getElementById("lobbyPage"),
  secretPage: document.getElementById("secretPage"),
  gamePage: document.getElementById("gamePage"),

  hostName: document.getElementById("hostName"),
  createRoomBtn: document.getElementById("createRoomBtn"),
  joinName: document.getElementById("joinName"),
  joinCode: document.getElementById("joinCode"),
  joinRoomBtn: document.getElementById("joinRoomBtn"),

  roomInfo: document.getElementById("roomInfo"),
  copyRoomCodeBtn: document.getElementById("copyRoomCodeBtn"),
  startGameBtn: document.getElementById("startGameBtn"),
  playerList: document.getElementById("playerList"),
  lobbyLogs: document.getElementById("lobbyLogs"),
  chatLogs: document.getElementById("chatLogs"),
  chatInput: document.getElementById("chatInput"),
  sendChatBtn: document.getElementById("sendChatBtn"),

  secretInput: document.getElementById("secretInput"),
  submitSecretBtn: document.getElementById("submitSecretBtn"),
  secretStatus: document.getElementById("secretStatus"),

  gameTitle: document.getElementById("gameTitle"),
  turnInfo: document.getElementById("turnInfo"),
  statusList: document.getElementById("statusList"),
  gameLogs: document.getElementById("gameLogs"),
  chatLogsGame: document.getElementById("chatLogsGame"),
  chatInputGame: document.getElementById("chatInputGame"),
  sendChatBtnGame: document.getElementById("sendChatBtnGame"),
  guessInput: document.getElementById("guessInput"),
  submitGuessBtn: document.getElementById("submitGuessBtn"),
  endGameBtn: document.getElementById("endGameBtn"),
  guessHint: document.getElementById("guessHint"),
  memoGrid: document.getElementById("memoGrid"),
  deductionNote: document.getElementById("deductionNote"),
  toast: document.getElementById("toast"),
};

function showOnly(page) {
  [el.startPage, el.lobbyPage, el.secretPage, el.gamePage].forEach((p) => p.classList.add("hidden"));
  page.classList.remove("hidden");
}

function validNumber(v) {
  if (!/^\d{4}$/.test(v)) return false;
  if (v.includes("0")) return false;
  return new Set(v.split("")).size === 4;
}

function safeText(node, text) {
  node.textContent = text;
}

function notify(message) {
  safeText(el.toast, message);
  el.toast.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.classList.add("hidden");
  }, 2200);
}

function buildMemoBoard() {
  if (memoInitialized) return;
  for (let n = 1; n <= 9; n += 1) {
    const btn = document.createElement("button");
    btn.className = "memo-btn";
    btn.type = "button";
    btn.dataset.num = String(n);
    btn.textContent = String(n);
    btn.addEventListener("click", () => {
      if (memoExcluded.has(n)) memoExcluded.delete(n);
      else memoExcluded.add(n);
      renderMemoBoard();
    });
    el.memoGrid.appendChild(btn);
  }
  memoInitialized = true;
}

function renderMemoBoard() {
  const buttons = el.memoGrid.querySelectorAll(".memo-btn");
  buttons.forEach((btn) => {
    const n = Number(btn.dataset.num);
    btn.classList.toggle("excluded", memoExcluded.has(n));
  });
}

function renderLobby(state) {
  showOnly(el.lobbyPage);
  const players = state.players || [];
  safeText(el.roomInfo, `방 코드: ${state.room_code} | 인원: ${players.length}/4`);
  el.startGameBtn.disabled = !(myPlayerId === state.host_pid && players.length >= 2);

  el.playerList.innerHTML = "";
  players.forEach((p) => {
    const li = document.createElement("li");
    let name = p.name;
    if (p.id === state.host_pid) name += " (호스트)";
    if (p.id === myPlayerId) name += " <- 나";
    li.textContent = name;
    el.playerList.appendChild(li);
  });

  safeText(el.lobbyLogs, (state.logs || []).join("\n"));
  renderChat(state.chat_logs || []);
}

function renderSecret(state) {
  showOnly(el.secretPage);
  const ready = new Set(state.ready_secrets || []);
  const total = (state.players || []).length;
  const mine = ready.has(myPlayerId) ? "완료" : "미완료";
  safeText(el.secretStatus, `내 상태: ${mine} | 전체 준비: ${ready.size}/${total}`);
}

function renderGame(state) {
  showOnly(el.gamePage);
  const playersMap = {};
  (state.players || []).forEach((p) => {
    playersMap[p.id] = p.name;
  });

  const targetOf = state.target_of || {};
  const finished = new Set(state.finished_attackers || []);
  const phase = state.phase;
  const currentAttacker = state.current_attacker_pid;
  const winnerPid = state.winner_pid;
  const allFinished = Boolean(state.all_finished);

  let title = "게임 진행";
  if (winnerPid && playersMap[winnerPid]) {
    title += ` | 우승: ${playersMap[winnerPid]}`;
  }
  safeText(el.gameTitle, title);
  if (phase === "ended") {
    safeText(el.turnInfo, "게임 종료");
  } else if (allFinished) {
    safeText(el.turnInfo, "모든 플레이어 정답 완료! 게임 종료 버튼을 눌러주세요.");
  } else {
    safeText(el.turnInfo, `현재 턴: ${playersMap[currentAttacker] || "-"}`);
  }

  el.statusList.innerHTML = "";
  (state.players || []).forEach((p) => {
    const li = document.createElement("li");
    const targetName = playersMap[targetOf[p.id]] || "-";
    const done = finished.has(p.id) ? "완료" : "진행중";
    const me = p.id === myPlayerId ? " <- 나" : "";
    const fireworks = phase === "ended" && finished.has(p.id) ? " 🎆🎇✨" : "";
    li.textContent = `${p.name}${me} | 타겟: ${targetName} | ${done}${fireworks}`;
    el.statusList.appendChild(li);
  });

  renderGuessLogs(state.guess_logs || []);
  renderChat(state.chat_logs || []);

  const myTarget = playersMap[targetOf[myPlayerId]] || "-";
  const canGuess = phase === "playing" && !allFinished && myPlayerId === currentAttacker && !finished.has(myPlayerId);
  const canEndGame = phase === "playing" && allFinished;
  el.submitGuessBtn.disabled = !canGuess;
  el.guessInput.disabled = !canGuess;
  el.endGameBtn.disabled = !canEndGame;
  safeText(el.guessHint, canGuess ? `내 타겟: ${myTarget} | 지금 입력 가능` : `내 타겟: ${myTarget} | 대기 중`);
}

function renderState(state) {
  const prevPhase = currentState ? currentState.phase : null;
  currentState = state;
  if (prevPhase !== state.phase && state.phase === "secret") {
    memoExcluded.clear();
    renderMemoBoard();
  }
  if (state.phase === "lobby") renderLobby(state);
  else if (state.phase === "secret") renderSecret(state);
  else renderGame(state);
}

function renderChat(chatLogs) {
  const lines = chatLogs.map((item) => `[${item.name}] ${item.message}`);
  const content = lines.join("\n");
  safeText(el.chatLogs, content);
  safeText(el.chatLogsGame, content);
  el.chatLogs.scrollTop = el.chatLogs.scrollHeight;
  el.chatLogsGame.scrollTop = el.chatLogsGame.scrollHeight;
}

function renderGuessLogs(guessLogs) {
  el.gameLogs.innerHTML = "";
  if (!guessLogs.length) {
    const empty = document.createElement("div");
    empty.className = "log-item";
    empty.textContent = "아직 추측 로그가 없습니다.";
    el.gameLogs.appendChild(empty);
    return;
  }

  guessLogs.forEach((item) => {
    const row = document.createElement("div");
    row.className = `log-item${item.attacker_pid === myPlayerId ? " mine" : ""}`;

    const head = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = item.attacker_name;
    head.appendChild(strong);
    head.append(` -> ${item.target_name} : ${item.guess} / `);

    const result = document.createElement("span");
    result.className = "result";
    result.textContent = `${item.strikes}S ${item.balls}B`;
    head.appendChild(result);

    row.appendChild(head);
    el.gameLogs.appendChild(row);
  });
  el.gameLogs.scrollTop = el.gameLogs.scrollHeight;
}

function getNoteStorageKey() {
  if (!currentState || !currentState.room_code || !myPlayerId) return null;
  return `nb_note_${currentState.room_code}_${myPlayerId}`;
}

function loadNote() {
  const key = getNoteStorageKey();
  if (!key) return;
  const value = localStorage.getItem(key) || "";
  el.deductionNote.value = value;
}

function saveNote() {
  const key = getNoteStorageKey();
  if (!key) return;
  localStorage.setItem(key, el.deductionNote.value);
}

function sendChatFrom(inputEl) {
  const message = inputEl.value.trim();
  if (!message) return;
  socket.emit("send_chat", { message });
  inputEl.value = "";
}

el.createRoomBtn.addEventListener("click", () => {
  const name = el.hostName.value.trim();
  if (!name) return notify("호스트 닉네임을 입력하세요.");
  socket.emit("create_room", { name });
});

el.joinRoomBtn.addEventListener("click", () => {
  const name = el.joinName.value.trim();
  const roomCode = el.joinCode.value.trim().toUpperCase();
  if (!name || !roomCode) return notify("참가자 닉네임/방 코드를 입력하세요.");
  socket.emit("join_room", { name, room_code: roomCode });
});

el.startGameBtn.addEventListener("click", () => {
  socket.emit("start_game");
});

el.copyRoomCodeBtn.addEventListener("click", async () => {
  if (!currentState || !currentState.room_code) return;
  try {
    await navigator.clipboard.writeText(currentState.room_code);
    notify(`방 코드 복사 완료: ${currentState.room_code}`);
  } catch (e) {
    notify(`복사 실패, 수동 복사: ${currentState.room_code}`);
  }
});

el.submitSecretBtn.addEventListener("click", () => {
  const value = el.secretInput.value.trim();
  if (!validNumber(value)) return notify("1~9 중 중복 없는 4자리 숫자를 입력하세요.");
  socket.emit("set_secret", { secret: value });
  el.secretInput.value = "";
  notify("비밀 숫자를 전송했어요.");
});

el.submitGuessBtn.addEventListener("click", () => {
  const value = el.guessInput.value.trim();
  if (!validNumber(value)) return notify("1~9 중 중복 없는 4자리 숫자를 입력하세요.");
  socket.emit("submit_guess", { guess: value });
  el.guessInput.value = "";
});

el.endGameBtn.addEventListener("click", () => {
  socket.emit("end_game");
});

el.sendChatBtn.addEventListener("click", () => sendChatFrom(el.chatInput));
el.sendChatBtnGame.addEventListener("click", () => sendChatFrom(el.chatInputGame));
el.chatInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChatFrom(el.chatInput);
});
el.chatInputGame.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChatFrom(el.chatInputGame);
});

socket.on("joined", (msg) => {
  myPlayerId = msg.player_id;
  notify(`입장 성공! 방 코드: ${msg.room_code}`);
  loadNote();
});

socket.on("state", (state) => {
  renderState(state);
  loadNote();
});

socket.on("error_msg", (data) => {
  notify(data.message || "오류가 발생했습니다.");
});

buildMemoBoard();
renderMemoBoard();
el.deductionNote.addEventListener("input", saveNote);
showOnly(el.startPage);
