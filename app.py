from collections import OrderedDict
import os
import random
import string

from flask import Flask, render_template
from flask_socketio import SocketIO, emit, join_room, leave_room


MAX_PLAYERS = 4
MIN_PLAYERS = 2

app = Flask(__name__)
app.config["SECRET_KEY"] = "number-baseball-web-secret"
socketio = SocketIO(app, cors_allowed_origins="*")


def valid_number(value: str) -> bool:
    if len(value) != 4 or (not value.isdigit()):
        return False
    if "0" in value:
        return False
    return len(set(value)) == 4


def strike_ball(secret: str, guess: str) -> tuple[int, int]:
    strikes = sum(1 for a, b in zip(secret, guess) if a == b)
    balls = len(set(secret) & set(guess)) - strikes
    return strikes, balls


class RoomState:
    def __init__(self, code: str):
        self.code = code
        self.players = OrderedDict()  # pid -> {"name": str, "sid": str}
        self.sid_to_pid = {}
        self.next_pid = 1
        self.host_pid = None

        self.phase = "lobby"
        self.ready_secrets = set()
        self.secrets = {}
        self.target_of = {}
        self.turn_order = []
        self.turn_index = 0
        self.finished_attackers = []
        self.winner_pid = None
        self.all_finished = False
        self.logs = ["방이 생성되었습니다."]
        self.chat_logs = []
        self.guess_logs = []

    def add_player(self, sid: str, name: str) -> int:
        pid = self.next_pid
        self.next_pid += 1
        self.players[pid] = {"name": name, "sid": sid}
        self.sid_to_pid[sid] = pid
        if self.host_pid is None:
            self.host_pid = pid
        self.logs.append(f"{name} 님이 입장했습니다.")
        return pid

    def remove_player_by_sid(self, sid: str):
        pid = self.sid_to_pid.get(sid)
        if pid is None:
            return

        player = self.players.get(pid)
        if player:
            self.logs.append(f"{player['name']} 님이 퇴장했습니다.")
        self.sid_to_pid.pop(sid, None)
        self.players.pop(pid, None)

        self.ready_secrets.discard(pid)
        self.secrets.pop(pid, None)
        self.finished_attackers = [x for x in self.finished_attackers if x != pid]
        if self.winner_pid == pid:
            self.winner_pid = None
        self.all_finished = len(self.turn_order) > 0 and len(self.finished_attackers) == len(self.turn_order)

        if self.players and self.host_pid == pid:
            self.host_pid = next(iter(self.players.keys()))
            self.logs.append(f"호스트 변경: {self.players[self.host_pid]['name']}")

        if self.phase in ("secret", "playing"):
            self.rebuild_targets()
            self.normalize_turn()

    def rebuild_targets(self):
        ids = list(self.players.keys())
        self.turn_order = ids[:]
        self.target_of = {}
        if len(ids) >= 2:
            for i, pid in enumerate(ids):
                self.target_of[pid] = ids[(i + 1) % len(ids)]
        self.finished_attackers = [p for p in self.finished_attackers if p in self.turn_order]
        if self.turn_index >= len(self.turn_order):
            self.turn_index = 0

    def normalize_turn(self):
        if not self.turn_order:
            self.turn_index = 0
            return
        self.turn_index %= len(self.turn_order)
        safety = 0
        while self.turn_order[self.turn_index] in self.finished_attackers:
            self.turn_index = (self.turn_index + 1) % len(self.turn_order)
            safety += 1
            if safety > len(self.turn_order):
                break

    def advance_turn(self):
        if not self.turn_order:
            return
        self.turn_index = (self.turn_index + 1) % len(self.turn_order)
        self.normalize_turn()

    def state_payload(self):
        current_attacker = None
        if self.phase == "playing" and self.turn_order:
            current_attacker = self.turn_order[self.turn_index]
        return {
            "phase": self.phase,
            "room_code": self.code,
            "host_pid": self.host_pid,
            "players": [{"id": pid, "name": data["name"]} for pid, data in self.players.items()],
            "ready_secrets": list(self.ready_secrets),
            "target_of": self.target_of,
            "current_attacker_pid": current_attacker,
            "finished_attackers": self.finished_attackers,
            "winner_pid": self.winner_pid,
            "all_finished": self.all_finished,
            "logs": self.logs[-80:],
            "chat_logs": self.chat_logs[-100:],
            "guess_logs": self.guess_logs[-120:],
        }


rooms = {}  # code -> RoomState
sid_to_room_code = {}  # sid -> room code


def generate_room_code() -> str:
    while True:
        code = "".join(random.choice(string.ascii_uppercase + string.digits) for _ in range(6))
        if code not in rooms:
            return code


def emit_state(room: RoomState):
    socketio.emit("state", room.state_payload(), to=room.code)


@app.route("/")
def index():
    return render_template("index.html")


@socketio.on("create_room")
def on_create_room(data):
    name = (data.get("name") or "").strip()
    if not name:
        emit("error_msg", {"message": "닉네임을 입력하세요."})
        return

    code = generate_room_code()
    room = RoomState(code)
    rooms[code] = room

    pid = room.add_player(request_sid(), name)
    sid_to_room_code[request_sid()] = code
    join_room(code)

    emit("joined", {"room_code": code, "player_id": pid, "host_pid": room.host_pid})
    emit_state(room)


@socketio.on("join_room")
def on_join_room(data):
    name = (data.get("name") or "").strip()
    code = (data.get("room_code") or "").strip().upper()
    if not name or not code:
        emit("error_msg", {"message": "닉네임과 방 코드를 입력하세요."})
        return
    room = rooms.get(code)
    if not room:
        emit("error_msg", {"message": "존재하지 않는 방 코드입니다."})
        return
    if room.phase != "lobby":
        emit("error_msg", {"message": "이미 시작된 게임 방입니다."})
        return
    if len(room.players) >= MAX_PLAYERS:
        emit("error_msg", {"message": "방 정원이 가득 찼습니다 (최대 4명)."})
        return

    pid = room.add_player(request_sid(), name)
    sid_to_room_code[request_sid()] = code
    join_room(code)

    emit("joined", {"room_code": code, "player_id": pid, "host_pid": room.host_pid})
    emit_state(room)


@socketio.on("start_game")
def on_start_game():
    room = current_room()
    if not room:
        return
    pid = room.sid_to_pid.get(request_sid())
    if pid != room.host_pid:
        emit("error_msg", {"message": "호스트만 시작할 수 있습니다."})
        return
    if room.phase != "lobby":
        return
    if len(room.players) < MIN_PLAYERS:
        emit("error_msg", {"message": "최소 2명이 필요합니다."})
        return
    room.phase = "secret"
    room.ready_secrets.clear()
    room.secrets.clear()
    room.finished_attackers = []
    room.winner_pid = None
    room.all_finished = False
    room.logs.append("게임 시작! 각자 비밀 숫자를 입력하세요.")
    room.guess_logs = []
    emit_state(room)


@socketio.on("set_secret")
def on_set_secret(data):
    room = current_room()
    if not room or room.phase != "secret":
        return
    pid = room.sid_to_pid.get(request_sid())
    if pid is None:
        return
    secret = str(data.get("secret") or "").strip()
    if not valid_number(secret):
        emit("error_msg", {"message": "비밀 숫자는 1~9 중 중복 없는 4자리여야 합니다."})
        return
    room.secrets[pid] = secret
    room.ready_secrets.add(pid)
    room.logs.append(f"{room.players[pid]['name']} 님이 숫자를 설정했습니다.")
    if len(room.ready_secrets) == len(room.players):
        room.phase = "playing"
        room.rebuild_targets()
        room.turn_index = 0
        room.all_finished = False
        room.logs.append("모든 준비 완료! 턴을 시작합니다.")
    emit_state(room)


@socketio.on("submit_guess")
def on_submit_guess(data):
    room = current_room()
    if not room or room.phase != "playing":
        return
    pid = room.sid_to_pid.get(request_sid())
    if pid is None:
        return
    guess = str(data.get("guess") or "").strip()
    if not valid_number(guess):
        emit("error_msg", {"message": "추측 숫자는 1~9 중 중복 없는 4자리여야 합니다."})
        return
    if pid in room.finished_attackers:
        return
    if not room.turn_order:
        return
    if room.all_finished:
        return
    current_attacker = room.turn_order[room.turn_index]
    if pid != current_attacker:
        return

    target_pid = room.target_of.get(pid)
    if target_pid is None or target_pid not in room.secrets:
        room.advance_turn()
        emit_state(room)
        return

    secret = room.secrets[target_pid]
    strikes, balls = strike_ball(secret, guess)
    attacker_name = room.players[pid]["name"]
    target_name = room.players[target_pid]["name"]
    room.logs.append(f"{attacker_name} -> {target_name} : {guess} / {strikes}S {balls}B")
    room.guess_logs.append(
        {
            "attacker_pid": pid,
            "attacker_name": attacker_name,
            "target_pid": target_pid,
            "target_name": target_name,
            "guess": guess,
            "strikes": strikes,
            "balls": balls,
        }
    )

    if strikes == 4:
        room.finished_attackers.append(pid)
        room.logs.append(f"정답! {attacker_name} 님이 {target_name} 님의 숫자를 맞췄습니다.")
        if room.winner_pid is None:
            room.winner_pid = pid
            room.logs.append(f"우승자: {attacker_name} 님")

    if len(room.finished_attackers) == len(room.turn_order):
        room.all_finished = True
        room.logs.append("모든 플레이어가 목표를 맞췄습니다. '게임 종료' 버튼을 눌러 마무리하세요.")
    else:
        room.advance_turn()

    emit_state(room)


@socketio.on("end_game")
def on_end_game():
    room = current_room()
    if not room:
        return
    if room.phase != "playing":
        return
    if not room.all_finished:
        emit("error_msg", {"message": "아직 모든 플레이어가 정답을 맞추지 않았습니다."})
        return

    room.phase = "ended"
    room.logs.append("게임 종료 버튼으로 게임을 마무리했습니다.")
    emit_state(room)


@socketio.on("disconnect")
def on_disconnect():
    code = sid_to_room_code.pop(request_sid(), None)
    if not code:
        return
    room = rooms.get(code)
    if not room:
        return

    leave_room(code)
    room.remove_player_by_sid(request_sid())

    if not room.players:
        rooms.pop(code, None)
    else:
        emit_state(room)


@socketio.on("send_chat")
def on_send_chat(data):
    room = current_room()
    if not room:
        return
    pid = room.sid_to_pid.get(request_sid())
    if pid is None or pid not in room.players:
        return

    text = str(data.get("message") or "").strip()
    if not text:
        return
    if len(text) > 220:
        text = text[:220]

    room.chat_logs.append(
        {
            "pid": pid,
            "name": room.players[pid]["name"],
            "message": text,
        }
    )
    emit_state(room)


def request_sid() -> str:
    from flask import request

    return request.sid


def current_room() -> RoomState | None:
    sid = request_sid()
    code = sid_to_room_code.get(sid)
    if not code:
        return None
    return rooms.get(code)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    socketio.run(app, host="0.0.0.0", port=port, debug=False)
