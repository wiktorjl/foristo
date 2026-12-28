import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";

export function parseOptions(args) {
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (
      !["--engine", "--image", "--host", "--pull"].includes(name) ||
      !value ||
      value.startsWith("--") ||
      options[name.slice(2)]
    ) {
      throw new Error(
        "Usage: npm run test:container -- [--engine docker|podman] [--image registry/image@sha256:digest] [--host docker] [--pull always|never]",
      );
    }
    options[name.slice(2)] = value;
  }
  if (options.engine && !["docker", "podman"].includes(options.engine))
    throw new Error("Engine must be docker or podman.");
  if (options.host && !/^[a-zA-Z0-9.-]+$/.test(options.host))
    throw new Error("Host must be an IP address or hostname.");
  if (options.pull && !["always", "never"].includes(options.pull))
    throw new Error("Pull must be always or never.");
  return options;
}
export async function smokeContainer(options = {}) {
  const engine =
    options.engine ||
    ["docker", "podman"].find(
      (name) => spawnSync(name, ["info"], { stdio: "ignore" }).status === 0,
    );
  if (!engine)
    throw new Error(
      "Install and start Docker or Podman before running this check.",
    );

  const root = fileURLToPath(new URL("../", import.meta.url));
  const name = `turbo-smoke-${randomUUID().slice(0, 8)}`;
  const image = options.image || `localhost/${name}:test`;
  let runImage = image;
  const volume = `${name}-data`;
  let commitSha = "a".repeat(40);
  let imageBuiltAt = new Date().toISOString();
  const { version } = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../package.json", import.meta.url)),
      "utf8",
    ),
  );
  const host = options.host || "127.0.0.1";

  function run(command, { quiet = false } = {}) {
    const result = spawnSync(engine, command, {
      cwd: root,
      encoding: "utf8",
      stdio: quiet ? "pipe" : "inherit",
    });
    if (result.status !== 0)
      throw new Error(
        `${engine} ${command[0]} failed: ${result.error?.message || result.stderr || result.status}`,
      );
    return result.stdout?.trim();
  }

  async function start() {
    run(
      [
        "run",
        "-d",
        "--name",
        name,
        "--read-only",
        "--tmpfs",
        "/tmp",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges:true",
        "-p",
        `${options.host ? "0.0.0.0" : "127.0.0.1"}::3000`,
        "-v",
        `${volume}:/data`,
        runImage,
      ],
      { quiet: true },
    );
    const mapping = run(["port", name, "3000/tcp"], { quiet: true });
    const port = mapping.match(/(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)/)?.[1];
    assert.ok(port, `Expected a port mapping, got: ${mapping}`);
    const origin = `http://${host}:${port}`;
    for (let attempt = 0; attempt < 90; attempt++) {
      try {
        const response = await fetch(`${origin}/healthz`, {
          signal: AbortSignal.timeout(1000),
        });
        if (response.ok) return origin;
      } catch {
        /* Wait for the server and its database to become ready. */
      }
      await setTimeout(1000);
    }
    throw new Error("Container did not become healthy within 90 seconds.");
  }

  async function request(origin, path, { token, json, ...options } = {}) {
    const response = await fetch(`${origin}${path}`, {
      ...options,
      signal: AbortSignal.timeout(10000),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(json ? { "Content-Type": "application/json" } : {}),
        ...options.headers,
      },
      ...(json ? { body: JSON.stringify(json) } : {}),
    });
    assert.ok(
      response.ok,
      `${path}: ${response.status} ${response.ok ? "" : await response.text()}`,
    );
    return response;
  }

  try {
    run(["info"], { quiet: true });
    if (options.image) {
      // With `never`, test an image that was only built locally.
      if (options.pull !== "never") run(["pull", image]);
    } else {
      run([
        "build",
        "-f",
        "Containerfile",
        "--build-arg",
        `TURBO_COMMIT_SHA=${commitSha}`,
        "--build-arg",
        `TURBO_BUILD_DATE=${imageBuiltAt}`,
        "--label",
        `org.opencontainers.image.revision=${commitSha}`,
        "--label",
        `org.opencontainers.image.created=${imageBuiltAt}`,
        "--label",
        `org.opencontainers.image.version=${version}`,
        "-t",
        image,
        ".",
      ]);
    }
    const [inspected] = JSON.parse(
      run(["image", "inspect", image], { quiet: true }),
    );
    // Pin both runs to the same local content ID even if a supplied tag moves.
    runImage = inspected.Id;
    assert.match(runImage, /^(?:sha256:)?[a-f0-9]{64}$/);
    const labels = inspected.Config?.Labels || {};
    if (options.image) {
      commitSha = labels["org.opencontainers.image.revision"];
      imageBuiltAt = labels["org.opencontainers.image.created"];
      assert.match(
        commitSha || "",
        /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i,
        "Published image must carry its source SHA",
      );
      assert.ok(
        Number.isFinite(Date.parse(imageBuiltAt)),
        "Published image must carry its creation timestamp",
      );
    }
    run(["volume", "create", volume], { quiet: true });
    let origin = await start();
    assert.equal(
      run(["exec", name, "node", "-p", "process.getuid()"], { quiet: true }),
      "1000",
    );
    assert.match(await (await request(origin, "/")).text(), /<base href="\/">/);
    const manifest = await (
      await request(origin, "/manifest.webmanifest")
    ).json();
    assert.ok(manifest.icons.length > 0);
    for (const icon of manifest.icons) {
      const response = await request(
        origin,
        `/${icon.src.replace(/^\.?\//, "")}`,
      );
      assert.match(response.headers.get("content-type"), /^image\//);
    }
    const config = await (await request(origin, "/api/auth/config")).json();
    assert.equal(config.demoAvailable, false);
    const credentials = { username: "container-user", password: randomUUID() };
    let { token } = await (
      await request(origin, "/api/auth/signup", {
        method: "POST",
        json: credentials,
      })
    ).json();
    const appInfo = await (
      await request(origin, "/api/app-info", { token })
    ).json();
    assert.equal(appInfo.commitSha, commitSha);
    assert.equal(appInfo.imageBuiltAt, new Date(imageBuiltAt).toISOString());
    assert.equal(
      labels["org.opencontainers.image.revision"],
      appInfo.commitSha,
    );
    assert.equal(
      new Date(labels["org.opencontainers.image.created"]).toISOString(),
      appInfo.imageBuiltAt,
    );
    assert.equal(
      labels["org.opencontainers.image.version"],
      appInfo.version,
      "The image must be labelled with the version it reports",
    );
    if (!options.image) assert.equal(appInfo.version, version);
    assert.ok(appInfo.deployedAt);
    assert.match(appInfo.changelog, /# Changelog/);
    const { maps } = await (
      await request(origin, "/api/maps", { token })
    ).json();
    const mapId = maps[0].id;
    await request(origin, `/api/maps/${mapId}`, {
      method: "PUT",
      token,
      json: { title: "Persisted container map" },
    });
    const bytes = "Attachment saved before the container was replaced.";
    const { asset } = await (
      await request(origin, `/api/maps/${mapId}/assets`, {
        method: "POST",
        token,
        headers: {
          "X-File-Name": "container.txt",
          "Content-Type": "text/plain",
        },
        body: bytes,
      })
    ).json();
    // Exercise sharp in the Alpine runtime, not just static PNG serving.
    const png = readFileSync(
      new URL("../public/icons/icon-192.png", import.meta.url),
    );
    const { asset: picture } = await (
      await request(origin, `/api/maps/${mapId}/assets`, {
        method: "POST",
        token,
        headers: {
          "X-File-Name": "container.png",
          "Content-Type": "image/png",
        },
        body: png,
      })
    ).json();
    const thumbnail = await request(
      origin,
      `${picture.download_url}/thumbnail`,
      { token },
    );
    assert.match(thumbnail.headers.get("content-type"), /^image\/webp/);
    assert.equal(
      Buffer.from(await thumbnail.arrayBuffer())
        .subarray(0, 4)
        .toString(),
      "RIFF",
    );

    // Recreate rather than restart: the writable container layer must be disposable.
    run(["stop", "--time", "15", name], { quiet: true });
    run(["rm", name], { quiet: true });
    origin = await start();
    ({ token } = await (
      await request(origin, "/api/auth/login", {
        method: "POST",
        json: credentials,
      })
    ).json());
    // The operator can replace a forgotten password while the server runs.
    const reset = run(
      [
        "exec",
        name,
        "node",
        "scripts/reset-password.mjs",
        "/data/turbo.db",
        credentials.username,
      ],
      { quiet: true },
    );
    credentials.password = /^New password for container-user: (\S+)$/m.exec(
      reset,
    )?.[1];
    ({ token } = await (
      await request(origin, "/api/auth/login", {
        method: "POST",
        json: credentials,
      })
    ).json());
    const restartedInfo = await (
      await request(origin, "/api/app-info", { token })
    ).json();
    assert.equal(restartedInfo.deployedAt, appInfo.deployedAt);
    assert.equal(restartedInfo.imageBuiltAt, appInfo.imageBuiltAt);
    assert.ok(restartedInfo.serverStartedAt > appInfo.serverStartedAt);
    assert.equal(restartedInfo.deployments.length, 1);
    const restored = await (
      await request(origin, "/api/maps", { token })
    ).json();
    assert.equal(
      restored.maps.find((map) => map.id === mapId)?.title,
      "Persisted container map",
    );
    assert.equal(
      await (await request(origin, asset.download_url, { token })).text(),
      bytes,
    );
    console.log(
      `${engine}: non-root startup, frontend/icons, native thumbnails, build metadata, deployment dates, sign-up, password reset, map and upload persistence passed.`,
    );
  } catch (error) {
    spawnSync(engine, ["logs", name], { stdio: "inherit" });
    console.error(error);
    process.exitCode = 1;
  } finally {
    // These unique names belong only to this check, never to the user's own instance.
    for (const command of [
      ["rm", "-f", name],
      ["volume", "rm", volume],
      ...(!options.image ? [["image", "rm", image]] : []),
    ]) {
      const result = spawnSync(engine, command, { encoding: "utf8" });
      if (result.status !== 0)
        console.error(`Cleanup: ${result.stderr || result.error?.message}`);
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  smokeContainer(parseOptions(process.argv.slice(2))).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
