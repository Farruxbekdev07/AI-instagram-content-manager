import { FlatCompat } from "@eslint/eslintrc";
import path from "node:path";
import { fileURLToPath } from "node:url";

const compat = new FlatCompat({
  baseDirectory: path.dirname(fileURLToPath(import.meta.url)),
});

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "out/**",
      "build/**",
      "dist/**",
      "coverage/**",
      "drizzle/**",
      "next-env.d.ts",
      "**/*.generated.*",
      "**/generated/**",
    ],
  },
  ...compat.extends("next/core-web-vitals"),
];

export default eslintConfig;
