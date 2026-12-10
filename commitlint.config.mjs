// One lowercase line: type(scope): what was done
// A message says what changed in the code, not where it sat in a work plan.
const PLAN_WORDS = /\b(phases?|steps?|milestones?|sprints?)\b|\b(part|stage) ?\d/i;

const config = {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        "no-plan-words": ({ header }) => [
          !PLAN_WORDS.test(header ?? ""),
          "say what changed, without phase, step, milestone or sprint",
        ],
      },
    },
  ],
  rules: {
    "no-plan-words": [2, "always"],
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
