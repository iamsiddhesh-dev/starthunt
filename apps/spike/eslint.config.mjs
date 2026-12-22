import base from "@starthunt/config/eslint/base";

const config = [{ ignores: ["dist/**", ".wrangler/**"] }, ...base];

export default config;
