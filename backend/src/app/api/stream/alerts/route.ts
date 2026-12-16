import { getDb } from "@/lib/clients";

export const dynamic = "force-dynamic";

export async function GET() {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    async start(controller) {
      const pushSnapshot = async () => {
        try {
          const db = await getDb();
          const devices = await db
            .collection("devices")
            .find({}, { projection: { _id: 0 } })
            .sort({ device_id: 1 })
            .toArray();
          const alerts = await db
            .collection("alerts")
            .find({}, { projection: { _id: 0 } })
            .sort({ timestamp: -1 })
            .limit(10)
            .toArray();

          const payload = JSON.stringify({
            devices,
            alerts,
            timestamp: new Date().toISOString(),
          });
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        } catch (err) {
          controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ error: String(err) })}\n\n`));
        }
      };

      await pushSnapshot();
      timer = setInterval(pushSnapshot, 1500);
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
