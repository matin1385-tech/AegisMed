import { NextResponse } from "next/server";
import { getDb } from "@/lib/clients";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const devices = await db.collection("devices").find({}, { projection: { _id: 0 } }).sort({ device_id: 1 }).toArray();
    const alerts = await db
      .collection("alerts")
      .find({}, { projection: { _id: 0 } })
      .sort({ timestamp: -1 })
      .limit(25)
      .toArray();

    return NextResponse.json({
      fleet_count: devices.length,
      devices,
      recent_alerts: alerts,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
