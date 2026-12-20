import "dotenv/config";
import { createApp } from "./app.js";
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw new Error("PORT must be an integer from 0 to 65535.");
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (
  !Number.isInteger(trustProxyHops) ||
  trustProxyHops < 0 ||
  trustProxyHops > 5
)
  throw new Error("TRUST_PROXY_HOPS must be an integer from 0 to 5.");
const app = createApp({ trustProxyHops });
const server = app.listen(port, "0.0.0.0", () =>
  console.log(`EchoGuard listening on port ${server.address().port}`),
);
server.requestTimeout = 120000;
server.headersTimeout = 15000;
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 25_000).unref();
    server.close(async () => {
      try {
        await app.locals.closeCommunity();
      } catch {
        process.exitCode = 1;
      } finally {
        clearTimeout(deadline);
      }
    });
  });
}
