# Contributing

Hoop is early and deliberately narrow. Before adding a feature, explain which real collaboration failure it addresses and why it cannot be solved with a smaller change.

## Development

```bash
npm test
npm run check
npm run overlay
```

On macOS 26 or newer, verify the native glass host with `./script/build_and_run.sh --verify`.

There are no third-party runtime packages. Please preserve that until a dependency has a concrete, measured benefit.

## Pull requests

A contribution should include:

- the user-facing problem;
- the product invariant it preserves;
- one fixture or automated test;
- failure and fallback behavior;
- whether it increases the number of visible interventions.

Avoid broad refactors mixed with behavior changes.
