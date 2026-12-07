/**
 * What must be true before the release workflow publishes to npm. An SDK with an empty
 * LIVERY_PUBLIC_KEYS would verify nothing against production, so it never ships, and a package
 * without a README would have a blank page on npm.
 */
export interface ReleaseCandidate {
  /** The git tag that triggered the release, e.g. v1.2.0. */
  tag: string;
  packages: { name: string; version: string }[];
  /** LIVERY_PUBLIC_KEYS as built into liverymail's dist. */
  publicKeys: Readonly<Record<string, string>>;
}

export function releaseProblems(candidate: ReleaseCandidate): string[] {
  const problems: string[] = [];
  const version = /^v(\d+\.\d+\.\d+(?:-[\w.]+)?)$/.exec(candidate.tag)?.[1];
  if (version === undefined) {
    problems.push(`The release tag must look like v1.2.3, not "${candidate.tag}"`);
  } else {
    for (const pkg of candidate.packages) {
      if (pkg.version !== version) {
        problems.push(`${pkg.name} is ${pkg.version} but the tag is ${candidate.tag}`);
      }
    }
  }
  if (Object.keys(candidate.publicKeys).length === 0) {
    problems.push(
      "liverymail trusts no bundle signing key: add the production public key to LIVERY_PUBLIC_KEYS (docs/runbook.md)",
    );
  }
  return problems;
}

/**
 * Problems with one packed tarball, from the paths it holds as `tar tzf` lists them
 * (`package/README.md`). `pnpm release:check` runs this on every tarball, not only on release.
 */
export function tarballProblems(name: string, files: readonly string[]): string[] {
  const problems: string[] = [];
  if (!files.includes("package/README.md")) {
    problems.push(`${name} has no README.md: npm would show a blank page for it`);
  }
  return problems;
}
