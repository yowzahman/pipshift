import { type ClockPresetId, isClockPresetId } from "../engine/clock";

export { GameRoom } from "./room";

const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRoomCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return out;
}

function isValidRoomCode(code: string): boolean {
  return /^[A-Z0-9]{4,10}$/.test(code);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    try {
      if (pathname === "/api/rooms" && request.method === "POST") {
        let hostName: string | undefined;
        let clockPreset: ClockPresetId = "off";
        try {
          const body = (await request.json()) as { name?: string; clock?: string };
          if (typeof body?.name === "string") {
            hostName = body.name;
          }
          if (isClockPresetId(body?.clock)) {
            clockPreset = body.clock;
          }
        } catch {
          // Optional JSON body.
        }

        const roomCode = generateRoomCode(6);
        const stub = env.GAME_ROOM.getByName(roomCode);
        const created = await stub.initRoom(roomCode, hostName, clockPreset);
        return Response.json(created, { status: 201 });
      }

      const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,10})(\/ws)?$/);
      if (roomMatch) {
        const roomCode = roomMatch[1].toUpperCase();
        if (!isValidRoomCode(roomCode)) {
          return Response.json({ error: "Invalid room code." }, { status: 400 });
        }

        const stub = env.GAME_ROOM.getByName(roomCode);

        if (roomMatch[2] === "/ws") {
          return stub.fetch(request);
        }

        if (request.method === "GET") {
          const summary = await stub.getSummary(roomCode);
          if (!summary.exists) {
            return Response.json(summary, { status: 404 });
          }
          return Response.json(summary);
        }

        return Response.json({ error: "Method not allowed." }, { status: 405 });
      }

      if (pathname.startsWith("/api/")) {
        return Response.json({ error: "Not found." }, { status: 404 });
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "worker_error",
          path: pathname,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return Response.json({ error: "Internal server error." }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
