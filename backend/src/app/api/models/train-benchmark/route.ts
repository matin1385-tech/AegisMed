import { NextResponse } from "next/server";
import { getDb, getMinioClient, publishRabbitCommand } from "@/lib/clients";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    await publishRabbitCommand("model.commands", {
      action: "train_benchmark",
      requested_at: new Date().toISOString(),
    });
    return NextResponse.json({
      status: "queued",
      message: "Benchmark training pipeline triggered on worker-core",
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function GET() {
  try {
    const db = await getDb();
    const latest = await db
      .collection("benchmarks")
      .findOne({}, { sort: { trained_at: -1 }, projection: { _id: 0 } });

    if (latest) {
      return NextResponse.json(latest);
    }

    // Fallback to MinIO diagnostic-reports/benchmark_metrics.json
    try {
      const minio = getMinioClient();
      const stream = await minio.getObject("diagnostic-reports", "benchmark_metrics.json");
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return NextResponse.json(JSON.parse(Buffer.concat(chunks).toString("utf-8")));
    } catch {
      return NextResponse.json({ benchmarks: {}, message: "No benchmark run recorded yet." });
    }
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
