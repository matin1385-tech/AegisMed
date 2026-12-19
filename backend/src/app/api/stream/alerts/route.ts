import { getDb } from "@/lib/clients";

export const dynamic = "force-dynamic";

const PUSH_INTERVAL_MS = 1000;

export async function GET() {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;
  let lastFingerprint = "";
  let ticks = 0;

  const stream = new ReadableStream({
    async start(controller) {
      const pushSnapshot = async () => {
        try {
          const db = await getDb();
          const [devices, alerts] = await Promise.all([
            db.collection("devices").find({}, { projection: { _id: 0 } }).sort({ device_id: 1 }).toArray(),
            db.collection("alerts").find({}, { projection: { _id: 0 } }).sort({ timestamp: -1 }).limit(10).toArray(),
          ]);

          const now = Date.now();
          const newest = devices.reduce((m, d) => Math.max(m, Date.parse(String(d.updated_at)) || 0), 0);
          const pipeline = {
            devices_reporting: devices.filter((d) => now - (Date.parse(String(d.updated_at)) || 0) < 15000).length,
            devices_total: devices.length,
            newest_data_age_sec: newest ? Math.max(0, (now - newest) / 1000) : null,
          };

          // Skip identical snapshots, but always send a heartbeat every ~5s so the UI can tell
          // "nothing changed" apart from "connection lost".
          const fingerprint = devices.map((d) => `${d.device_id}:${d.updated_at}`).join("|");
          ticks++;
          if (fingerprint === lastFingerprint && ticks % 5 !== 0) return;
          lastFingerprint = fingerprint;

          const payload = JSON.stringify({ devices, alerts, pipeline, server_time: new Date(now).toISOString() });
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        } catch (err) {
          controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: String(err) })}\n\n`));
        }
      };

      await pushSnapshot();
      timer = setInterval(pushSnapshot, PUSH_INTERVAL_MS);
    },
    cancel() {
      if (timer) clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
