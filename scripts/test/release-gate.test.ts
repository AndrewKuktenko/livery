import { describe, expect, test } from "vitest";
import { releaseProblems, tarballProblems } from "../release/gate.ts";

const ready = {
  tag: "v1.2.0",
  packages: [
    { name: "liverymail", version: "1.2.0" },
    { name: "@liverymail/cli", version: "1.2.0" },
  ],
  publicKeys: { "livery-2026-11": "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo" },
};

describe("the release gate", () => {
  test("a tag matching every package version, with a production key baked in, may publish", () => {
    expect(releaseProblems(ready)).toEqual([]);
  });

  test("an SDK that trusts no signing key is never published", () => {
    expect(releaseProblems({ ...ready, publicKeys: {} })).toEqual([
      "liverymail trusts no bundle signing key: add the production public key to LIVERY_PUBLIC_KEYS (docs/runbook.md)",
    ]);
  });

  test("the tag must name the version each package will publish as", () => {
    const packages = [
      { name: "liverymail", version: "1.2.0" },
      { name: "@liverymail/cli", version: "1.1.0" },
    ];

    expect(releaseProblems({ ...ready, packages })).toEqual([
      "@liverymail/cli is 1.1.0 but the tag is v1.2.0",
    ]);
    expect(releaseProblems({ ...ready, tag: "release-1" })).toEqual([
      'The release tag must look like v1.2.3, not "release-1"',
    ]);
  });
});

describe("the tarball checks", () => {
  const packed = [
    "package/LICENSE",
    "package/README.md",
    "package/dist/index.js",
    "package/package.json",
  ];

  test("a tarball with a README passes", () => {
    expect(tarballProblems("liverymail", packed)).toEqual([]);
  });

  test("a tarball without a README is refused", () => {
    const files = packed.filter((file) => file !== "package/README.md");
    expect(tarballProblems("@liverymail/send-smtp", files)).toEqual([
      "@liverymail/send-smtp has no README.md: npm would show a blank page for it",
    ]);
  });

  test("a README somewhere else in the tarball doesn't count", () => {
    const files = [
      ...packed.filter((file) => file !== "package/README.md"),
      "package/dist/README.md",
    ];
    expect(tarballProblems("@liverymail/cli", files)).toHaveLength(1);
  });
});
