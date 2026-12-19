import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/clients";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const limit = Math.min(300, parseInt(req.nextUrl.searchParams.get("limit") || "90", 10));
    const db = await getDb();

    const device = await db.collection("devices").findOne({ device_id: id }, { projection: { _id: 0 } });
    if (!device) {
      return NextResponse.json({ error: `Device ${id} not found` }, { status: 404 });
    }

    const series = await db
      .collection("telemetry")
      .find({ device_id: id }, { projection: { _id: 0 } })
      .sort({ timestamp: -1 })
      .limit(limit)
      .toArray();

    return NextResponse.json({
      device,
      telemetry: series.reverse(),
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
