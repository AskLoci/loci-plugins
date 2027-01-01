// Prepare a separate review directory after packaging the signed native client.
// Leave the installed HTTP plugin untouched until the replacement is validated.
import { execFileSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const template = fileURLToPath(new URL("../loci-hermes", import.meta.url));

export function manifest(build) {
  const schemas = build.agent_discovery_schemas;
  if (!Array.isArray(schemas) || !schemas.includes(1) || !schemas.includes(2) || build.agent_tls_pinning !== true)
    throw new Error("Use a connector that supports both discovery formats and local TLS pinning.");
  const plugin = JSON.parse(readFileSync(join(template, "plugin.json"), "utf8"));
  const server = plugin.extensions["com.nousresearch.hermes"].servers.loci;
  delete server.liveness;
  return plugin;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , packaged, output] = process.argv;
  if (!packaged || !output) throw new Error("Supply the trusted packaged loci directory and a new staging directory.");
  const binary = resolve(packaged, "bin/loci-connector");
  if (!lstatSync(binary).isFile()) throw new Error("Expected a regular connector binary.");
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", '-R=anchor apple generic and certificate leaf[subject.OU] = "C5B436XXD8" and identifier "ai.askloci.loci-connector"', binary]);
  const plugin = manifest(JSON.parse(execFileSync(binary, ["--build-info"], {encoding:"utf8"})));
  mkdirSync(output);
  for (const name of ["bin", "skills", "skills/loci", "skills/setup"]) mkdirSync(join(output, name));
  for (const name of ["LICENSE", "README.md", "skills/loci/SKILL.md", "skills/setup/SKILL.md"])
    copyFileSync(join(template, name), join(output, name));
  for (const name of ["bin/loci-connector", "THIRD_PARTY_NOTICES.txt"])
    copyFileSync(join(packaged, name), join(output, name));
  copyFileSync(join(template, "../loci/mcp.json"), join(output, "mcp.json"));
  writeFileSync(join(output,"plugin.json"), JSON.stringify(plugin,null,2)+"\n");
}
