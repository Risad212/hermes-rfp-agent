interface Env {
  DB: D1Database;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_APPLICATION_ID: string;
  DISCORD_BOT_TOKEN: string;
  DISCORD_ALLOWED_USER_ID: string;
  INTERNAL_TOKEN: string;
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "content-type": "application/json" }
});

async function verifyDiscord(request: Request, body: string, publicKey: string): Promise<boolean> {
  const signature = request.headers.get("x-signature-ed25519");
  const timestamp = request.headers.get("x-signature-timestamp");
  if (!signature || !timestamp) return false;
  try {
    const key = await crypto.subtle.importKey("raw", hexToBytes(publicKey), { name: "Ed25519" }, false, ["verify"]);
    return crypto.subtle.verify("Ed25519", key, hexToBytes(signature), new TextEncoder().encode(timestamp + body));
  } catch { return false; }
}
function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") return json({ ok: true, service: "hermes-rfp-control" });
    if (url.pathname === "/discord/interactions" && request.method === "POST") {
      const body = await request.text();
      if (!await verifyDiscord(request, body, env.DISCORD_PUBLIC_KEY)) return new Response("Invalid signature", { status: 401 });
      const interaction = JSON.parse(body);
      if (interaction.type === 1) return json({ type: 1 });
      if (interaction.type === 2) {
        const userId = interaction.member?.user?.id ?? interaction.user?.id;
        if (userId !== env.DISCORD_ALLOWED_USER_ID) return json({ type: 4, data: { content: "Not authorized.", flags: 64 } });
        const command = interaction.data?.name;
        if (command === "status") {
          const state = await env.DB.prepare("SELECT enabled, updated_at, last_summary FROM agent_state WHERE id=1").first();
          return json({ type: 4, data: { content: `Hermes RFP Agent status: ${state?.enabled ? "ON" : "OFF"}\nLast update: ${state?.updated_at ?? "not available"}` , flags: 64 } });
        }
        if (command === "on" || command === "off") {
          const enabled = command === "on" ? 1 : 0;
          await env.DB.prepare("UPDATE agent_state SET enabled=?, updated_at=CURRENT_TIMESTAMP WHERE id=1").bind(enabled).run();
          return json({ type: 4, data: { content: `Hermes Agent set to ${command.toUpperCase()}.`, flags: 64 } });
        }
        return json({ type: 4, data: { content: "Command received. Additional command handlers are not configured in this starter scaffold yet.", flags: 64 } });
      }
      return json({ type: 4, data: { content: "Unsupported interaction." } });
    }
    if (url.pathname.startsWith("/internal/") && request.method === "POST") {
      if (request.headers.get("authorization") !== `Bearer ${env.INTERNAL_TOKEN}`) return new Response("Unauthorized", { status: 401 });
      return json({ ok: false, message: "Internal task endpoints are a setup milestone and are not implemented in this scaffold." }, 501);
    }
    return new Response("Not found", { status: 404 });
  }
};
