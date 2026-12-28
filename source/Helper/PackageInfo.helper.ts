import path from "node:path";
import { readFile } from "node:fs/promises";

export interface AxioDBPackageInfo {
  name: string;
  version: string;
  author: string;
  license: string;
}

const DEFAULT_PACKAGE_INFO: AxioDBPackageInfo = {
  name: "axiodb",
  version: "unknown",
  author: "Ankan Saha",
  license: "MIT",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

export async function getAxioDBPackageInfo(
  moduleDirectory: string = __dirname,
  workingDirectory: string = process.cwd(),
): Promise<AxioDBPackageInfo> {
  const packagePaths = [
    path.resolve(moduleDirectory, "package.json"),
    path.resolve(moduleDirectory, "../../package.json"),
    path.resolve(moduleDirectory, "../../../package.json"),
    path.resolve(workingDirectory, "package.json"),
  ];

  for (const packagePath of packagePaths) {
    try {
      const parsed: unknown = JSON.parse(await readFile(packagePath, "utf8"));
      if (
        !isRecord(parsed) ||
        parsed.name !== "axiodb" ||
        typeof parsed.version !== "string" ||
        parsed.version.trim().length === 0
      ) {
        continue;
      }

      return {
        name: "axiodb",
        version: parsed.version,
        author: readOptionalString(parsed.author, DEFAULT_PACKAGE_INFO.author),
        license: readOptionalString(parsed.license, DEFAULT_PACKAGE_INFO.license),
      };
    } catch {
      continue;
    }
  }

  return DEFAULT_PACKAGE_INFO;
}
