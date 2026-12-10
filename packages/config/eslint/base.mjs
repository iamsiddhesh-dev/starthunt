// Plain TypeScript packages (no React, no Next).
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig([...tseslint.configs.recommended, globalIgnores(["coverage/**"])]);
