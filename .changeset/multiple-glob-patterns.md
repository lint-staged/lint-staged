---
lint-staged: minor
---

You can now configure _lint-staged_ with an array of entries to run the same task for multiple glob patterns or exclude some files from the match.

```json
[
  {
    "include": ["**/*.js", "**/*.ts"],
    "exclude": ["dist/**", "**/*.generated.ts"],
    "task": "eslint"
  },
  {
    "include": "**/*.ts",
    "task": "prettier --check"
  }
]
```

In this example, both `eslint` and `prettier` will run on `src/index.ts`, but only `prettier` will run on `src/types.generated.ts`.

Both `include` and `exclude` accept a single glob pattern or an array of patterns, and `exclude` is optional. For `task` you can use the same commands and functions as in the object syntax.

You can use the same glob pattern in multiple entries. By default the entries run concurrently, so avoid tasks editing the same files.

The existing object syntax is still supported.
