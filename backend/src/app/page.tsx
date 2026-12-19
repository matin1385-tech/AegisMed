export default function HomePage() {
  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem" }}>
      <h1>MedPulse PdM — BFF API</h1>
      <p>Available endpoints: /api/fleet, /api/devices/[id]/telemetry, /api/simulator/inject-fault, /api/models/train-benchmark, /api/stream/alerts</p>
    </main>
  );
}
