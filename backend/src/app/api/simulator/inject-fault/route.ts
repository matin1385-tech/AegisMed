import { NextRequest, NextResponse } from "next/server";
import { publishRabbitCommand } from "@/lib/clients";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body.action || "inject_fault";
    const device_id = body.device_id;
    const fault_type = body.fault_type;
    const speed = Number(body.speed ?? 0.008);
    const mode = body.mode;

    if (action === "inject_fault" && (!device_id || !fault_type)) {
      return NextResponse.json(
        { error: "device_id and fault_type are required for inject_fault" },
        { status: 400 }
      );
    }

    await publishRabbitCommand("fault.commands", {
      action,
      device_id,
      fault_type,
      speed,
      mode,
    });

    return NextResponse.json({
      status: "accepted",
      command: { action, device_id, fault_type, speed, mode },
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
