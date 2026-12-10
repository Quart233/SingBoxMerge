// 生成目标。字面量只写在这里。
// 1.12 用 download_detour。1.14 起改用 HTTP 客户端；1.16 删掉 download_detour，下载方式仍同 1.14。
export const SingBoxTarget = {
  V1_12_0: "1.12.0",
  V1_14_0: "1.14.0",
  V1_16_0: "1.16.0",
} as const;

export type SingBoxTarget = (typeof SingBoxTarget)[keyof typeof SingBoxTarget];

// 非官方客户端，以及 CLI 省略 --target，都用最老的一份。
export const fallbackTarget = SingBoxTarget.V1_12_0;

const officialClients = ["SFA", "SFI", "SFM", "SFT", "SFW", "SFL"] as const;

// SFA (sing-box 1.14.4; language zh_CN)
// 1.14.0-rc.3 仍按 1.14.0。预发布后缀不降档。
const officialUserAgent = new RegExp(
  `^(?:${
    officialClients.join("|")
  }) \\(sing-box (\\d+)\\.(\\d+)\\.(\\d+)(?:[-+][^;)]*)?; language [^)]+\\)$`,
);

interface CoreVersion {
  major: number;
  minor: number;
  patch: number;
}

export function asTarget(value: string): SingBoxTarget {
  switch (value) {
    case SingBoxTarget.V1_12_0:
    case SingBoxTarget.V1_14_0:
    case SingBoxTarget.V1_16_0:
      return value;
    default:
      throw new Error(
        `Invalid target: ${value}. Expected ${
          Object.values(SingBoxTarget).join(", ")
        }`,
      );
  }
}

export function targetForUserAgent(userAgent: string | null): SingBoxTarget {
  const version = officialCoreVersion(userAgent);
  if (!version) return fallbackTarget;
  return targetForCore(version);
}

function officialCoreVersion(userAgent: string | null): CoreVersion | undefined {
  if (userAgent == null) return undefined;
  const match = officialUserAgent.exec(userAgent);
  if (!match) return undefined;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

function targetForCore(version: CoreVersion): SingBoxTarget {
  if (atLeast(version, 1, 16, 0)) return SingBoxTarget.V1_16_0;
  if (atLeast(version, 1, 14, 0)) return SingBoxTarget.V1_14_0;
  return SingBoxTarget.V1_12_0;
}

function atLeast(
  version: CoreVersion,
  major: number,
  minor: number,
  patch: number,
): boolean {
  if (version.major !== major) return version.major > major;
  if (version.minor !== minor) return version.minor > minor;
  return version.patch >= patch;
}
