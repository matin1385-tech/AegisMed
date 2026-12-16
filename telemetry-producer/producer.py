"""
MedPulse PdM — Dual-Mode Telemetry Producer.

Publishes 1Hz–10Hz telemetry packets to RabbitMQ (`telemetry.stream`) and
listens on `fault.commands` for live fault-injection / mode-switch commands.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

import pika

from benchmark_replay import iter_ai4i_replay, iter_cmapss_replay
from physics_models import build_hospital_fleet

RABBITMQ_URL = os.getenv("RABBITMQ_URL", "amqp://medpulse:medpulse_secret@localhost:5672/")
PRODUCER_MODE = os.getenv("PRODUCER_MODE", "digital_twin")  # digital_twin | benchmark_replay
EMIT_INTERVAL_SEC = float(os.getenv("EMIT_INTERVAL_SEC", "1.0"))
DATA_DIR = Path(os.getenv("DATA_DIR", "/app/data"))

TELEMETRY_QUEUE = "telemetry.stream"
FAULT_CMD_QUEUE = "fault.commands"


def connect_rabbitmq(url: str) -> pika.BlockingConnection:
    params = pika.URLParameters(url)
    params.heartbeat = 60
    for attempt in range(30):
        try:
            return pika.BlockingConnection(params)
        except Exception as exc:
            print(f"[Producer] Waiting for RabbitMQ ({attempt + 1}/30): {exc}")
            time.sleep(2)
    raise RuntimeError("Could not connect to RabbitMQ")


def main() -> None:
    conn = connect_rabbitmq(RABBITMQ_URL)
    channel = conn.channel()
    channel.queue_declare(queue=TELEMETRY_QUEUE, durable=True)
    channel.queue_declare(queue=FAULT_CMD_QUEUE, durable=True)

    fleet = build_hospital_fleet()
    mode = PRODUCER_MODE
    replay_iter = None

    def handle_command(_ch, _method, _properties, body: bytes) -> None:
        nonlocal mode, replay_iter
        try:
            cmd = json.loads(body.decode("utf-8"))
            action = cmd.get("action")
            if action == "inject_fault":
                dev_id = cmd.get("device_id")
                fault_type = cmd.get("fault_type")
                speed = float(cmd.get("speed", 0.008))
                if dev_id in fleet and fault_type:
                    fleet[dev_id].inject_fault(fault_type, speed)
                    print(f"[Producer] Injected fault {fault_type} on {dev_id} (speed={speed})")
            elif action == "clear_fault":
                dev_id = cmd.get("device_id")
                if dev_id in fleet:
                    fleet[dev_id].clear_fault()
                    print(f"[Producer] Cleared fault on {dev_id}")
            elif action == "set_mode":
                new_mode = cmd.get("mode", "digital_twin")
                if new_mode in ("digital_twin", "benchmark_replay"):
                    mode = new_mode
                    replay_iter = None
                    print(f"[Producer] Switched mode to {mode}")
        except Exception as exc:
            print(f"[Producer] Command error: {exc}")

    channel.basic_consume(queue=FAULT_CMD_QUEUE, on_message_callback=handle_command, auto_ack=True)
    print(f"[Producer] Started in mode={mode}, fleet={len(fleet)} devices")

    while True:
        # Process any pending fault injection commands non-blockingly
        conn.process_data_events(time_limit=0.05)

        if mode == "benchmark_replay":
            if replay_iter is None:
                replay_iter = iter(list(iter_cmapss_replay(DATA_DIR)) or list(iter_ai4i_replay(DATA_DIR)))
            try:
                packet = next(replay_iter)
                channel.basic_publish(
                    exchange="",
                    routing_key=TELEMETRY_QUEUE,
                    body=json.dumps(packet).encode("utf-8"),
                    properties=pika.BasicProperties(delivery_mode=2),
                )
            except StopIteration:
                replay_iter = None
        else:
            for twin in fleet.values():
                packet = twin.step(dt=EMIT_INTERVAL_SEC)
                channel.basic_publish(
                    exchange="",
                    routing_key=TELEMETRY_QUEUE,
                    body=json.dumps(packet).encode("utf-8"),
                    properties=pika.BasicProperties(delivery_mode=2),
                )

        time.sleep(EMIT_INTERVAL_SEC)


if __name__ == "__main__":
    main()
