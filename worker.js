// 2048 versus-race backend. One Durable Object per room code.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function makeCode() {
  let s = "";
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}
function cleanName(n) {
  return String(n || "Player").slice(0, 16).trim() || "Player";
}

export class Room {
  constructor(state) {
    this.state = state;
  }
  async load() {
    if (!this.room) this.room = (await this.state.storage.get("room")) || null;
    return this.room;
  }
  async save() {
    await this.state.storage.put("room", this.room);
  }
  publicState() {
    const r = this.room;
    return {
      code: r.code,
      status: r.status,
      round: r.round,
      winnerId: r.winnerId,
      reason: r.reason,
      players: r.players.map((p) => ({
        id: p.id, name: p.name, board: p.board, score: p.score,
        over: p.over, won: p.won,
      })),
    };
  }
  finish(winnerId, reason) {
    this.room.status = "finished";
    this.room.winnerId = winnerId;
    this.room.reason = reason;
  }
  async fetch(request) {
    const url = new URL(request.url);
    const action = url.pathname.split("/").pop();
    const body = await request.json().catch(() => ({}));
    const playerId = String(body.playerId || "");
    if (!playerId) return json({ error: "Missing player" }, 400);
    await this.load();

    if (action === "create") {
      if (this.room && this.room.players.length && Date.now() - this.room.created < 2 * 60 * 60 * 1000) {
        return json({ error: "code-taken" }, 409);
      }
      this.room = {
        code: url.searchParams.get("code"),
        status: "waiting",
        round: 1,
        winnerId: null,
        reason: "",
        rematch: [],
        created: Date.now(),
        players: [{ id: playerId, name: cleanName(body.name), board: Array(16).fill(0), score: 0, over: false, won: false }],
      };
      await this.save();
      return json({ code: this.room.code, state: this.publicState() });
    }

    if (!this.room) return json({ error: "Room not found" }, 404);
    const me = this.room.players.find((p) => p.id === playerId);

    if (action === "join") {
      if (me) {
        me.name = cleanName(body.name);
      } else {
        if (this.room.players.length >= 2) return json({ error: "Room is full" }, 409);
        this.room.players.push({ id: playerId, name: cleanName(body.name), board: Array(16).fill(0), score: 0, over: false, won: false });
      }
      if (this.room.players.length === 2 && this.room.status === "waiting") {
        this.room.status = "playing";
      }
      await this.save();
      return json({ state: this.publicState() });
    }

    if (!me) return json({ error: "You are not in this room" }, 403);

    if (action === "state") {
      return json({ state: this.publicState() });
    }

    if (action === "update") {
      if (this.room.status === "playing") {
        if (Array.isArray(body.board) && body.board.length === 16) {
          me.board = body.board.map((v) => Math.max(0, Math.min(131072, +v || 0)));
        }
        me.score = Math.max(0, +body.score || 0);
        me.over = !!body.over;
        me.won = !!body.won;
        const opp = this.room.players.find((p) => p.id !== playerId);
        if (me.won) {
          this.finish(playerId, me.name + " reached 2048 first!");
        } else if (me.over && opp && opp.over) {
          if (me.score === opp.score) this.finish(null, "Both boards filled with the same score.");
          else {
            const winner = me.score > opp.score ? me : opp;
            this.finish(winner.id, "Both boards filled — " + winner.name + " had the higher score.");
          }
        }
        await this.save();
      }
      return json({ state: this.publicState() });
    }

    if (action === "giveup") {
      if (this.room.status === "playing") {
        const opp = this.room.players.find((p) => p.id !== playerId);
        this.finish(opp ? opp.id : null, me.name + " gave up.");
        await this.save();
      }
      return json({ state: this.publicState() });
    }

    if (action === "rematch") {
      if (!this.room.rematch.includes(playerId)) this.room.rematch.push(playerId);
      if (this.room.players.length === 2 && this.room.rematch.length >= 2) {
        this.room.rematch = [];
        this.room.status = "playing";
        this.room.winnerId = null;
        this.room.reason = "";
        this.room.round = (this.room.round || 1) + 1;
        this.room.players.forEach((p) => {
          p.board = Array(16).fill(0); p.score = 0; p.over = false; p.won = false;
        });
      }
      await this.save();
      return json({ state: this.publicState() });
    }

    return json({ error: "Unknown action" }, 404);
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const url = new URL(request.url);
    if (request.method !== "POST") return json({ error: "POST only" }, 405);

    if (url.pathname === "/api/create") {
      const body = await request.text();
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = makeCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.fetch("https://room/create?code=" + code, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        if (res.status !== 409) return res;
      }
      return json({ error: "Could not create a room, try again" }, 500);
    }

    const m = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4})\/(join|state|update|giveup|rematch)$/);
    if (m) {
      const code = m[1].toUpperCase();
      const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
      return stub.fetch("https://room/" + m[2], request);
    }
    return json({ error: "Not found" }, 404);
  },
};
