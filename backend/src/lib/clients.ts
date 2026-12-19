import amqp from "amqplib";
import { Client as MinioClient } from "minio";
import { Db, MongoClient } from "mongodb";

const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/medpulse";
const RABBITMQ_URL = process.env.RABBITMQ_URL || "amqp://medpulse:medpulse_secret@localhost:5672/";
const MINIO_ENDPOINT = process.env.MINIO_ENDPOINT || "localhost";
const MINIO_PORT = parseInt(process.env.MINIO_PORT || "9000", 10);
const MINIO_ACCESS_KEY = process.env.MINIO_ACCESS_KEY || "medpulse_minio";
const MINIO_SECRET_KEY = process.env.MINIO_SECRET_KEY || "medpulse_minio_secret";

let cachedDb: Db | null = null;

export async function getDb(): Promise<Db> {
  if (cachedDb) return cachedDb;
  const client = new MongoClient(MONGO_URI);
  await client.connect();
  cachedDb = client.db();
  return cachedDb;
}

export async function publishRabbitCommand(queue: string, payload: Record<string, unknown>): Promise<void> {
  const conn = await amqp.connect(RABBITMQ_URL);
  try {
    const ch = await conn.createChannel();
    await ch.assertQueue(queue, { durable: true });
    ch.sendToQueue(queue, Buffer.from(JSON.stringify(payload)), { persistent: true });
    await ch.close();
  } finally {
    await conn.close();
  }
}

export function getMinioClient(): MinioClient {
  return new MinioClient({
    endPoint: MINIO_ENDPOINT,
    port: MINIO_PORT,
    useSSL: false,
    accessKey: MINIO_ACCESS_KEY,
    secretKey: MINIO_SECRET_KEY,
  });
}
