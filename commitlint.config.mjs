// One lowercase line: type(scope): what was done
const config = {
  extends: ["@commitlint/config-conventional"],
  rules: {
    "type-enum": [2, "always", ["feat", "fix", "perf", "refactor", "test", "docs", "chore", "ci"]],
    "scope-empty": [2, "never"],
    "header-case": [2, "always", "lower-case"],
    "header-max-length": [2, "always", 120],
    "subject-case": [0],
    "body-empty": [2, "always"],
    "footer-empty": [2, "always"],
  },
};

export default config;
