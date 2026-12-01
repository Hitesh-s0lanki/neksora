import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const name = `neksora-backend-test-${process.pid}`;
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 180_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}
const clickhouseName = `neksora-backend-clickhouse-test-${process.pid}`;
let clickhouseStarted = false;
let started = false;
try {
  run("docker", [
    "run",
    "--detach",
    "--rm",
    "--name",
    name,
    "-e",
    "POSTGRES_PASSWORD=test-only",
    "-e",
    "POSTGRES_DB=neksora_backend_test",
    "-p",
    "127.0.0.1::5432",
    "postgres:17-alpine",
  ]);
  started = true;
  const address = run("docker", ["port", name, "5432/tcp"]);
  const port = address.split(":").at(-1);
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = spawnSync(
      "docker",
      ["exec", name, "pg_isready", "-U", "postgres"],
      { encoding: "utf8" },
    );
    if (result.status === 0) {
      ready = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!ready) throw new Error("Disposable PostgreSQL did not become ready");
  run("docker", [
    "run",
    "--detach",
    "--rm",
    "--name",
    clickhouseName,
    "-e",
    "CLICKHOUSE_SKIP_USER_SETUP=1",
    "clickhouse/clickhouse-server:25.8-alpine",
  ]);
  clickhouseStarted = true;
  let clickhouseReady = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = spawnSync(
      "docker",
      ["exec", clickhouseName, "clickhouse-client", "--query", "SELECT 1"],
      { encoding: "utf8", timeout: 5000 },
    );
    if (result.status === 0) {
      clickhouseReady = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!clickhouseReady)
    throw new Error("Disposable ClickHouse did not become ready");
  console.log(
    run(
      "uv",
      ["run", "--directory", "services/backend", "--locked", "pytest", "-q"],
      {
        ...process.env,
        BACKEND_TEST_CLICKHOUSE_CONTAINER: clickhouseName,
        BACKEND_TEST_DATABASE_URL: `postgresql://postgres:test-only@127.0.0.1:${port}/neksora_backend_test`,
      },
    ),
  );
} finally {
  if (clickhouseStarted) run("docker", ["stop", clickhouseName]);
  if (started) run("docker", ["stop", name]);
}
