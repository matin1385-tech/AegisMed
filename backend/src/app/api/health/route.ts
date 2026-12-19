import { NextResponse } from "next/server";
import { getDb } from "@/lib/clients";

export const dynamic = "force-dynamic";

/** Pipeline health: is fresh data flowing producer → RabbitMQ → worker → MongoDB → here? */
export async function GET() {
  try {
    const db = await getDb();
    const devices = await db
      .collection("devices")
      .find({}, { projection: { _id: 0, device_id: 1, updated_at: 1 } })
      .toArray();
    const now = Date.now();
    const ages = devices.map((d) => (now - (Date.parse(String(d.updated_at)) || 0)) / 1000);
    const newest = ages.length ? Math.min(...ages) : null;
    const reporting = ages.filter((a) => a < 15).length;
    const status = newest === null ? "no_data" : newest < 15 ? "ok" : "stale";
    return NextResponse.json(
      { status, devices_total: devices.length, devices_reporting: reporting, newest_data_age_sec: newest },
      { status: status === "ok" ? 200 : 503 }
    );
  } catch (err) {
    return NextResponse.json({ status: "db_error", error: String(err) }, { status: 500 });
  }
}
