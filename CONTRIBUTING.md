# Contributing

Thanks for your interest in improving mermaid-erd-cli.

## Setup

```bash
npm install
npm run build
```

## Tests

```bash
npm test           # unit + integration tests (vitest)
npm run lint       # Biome lint + format check
npm run format     # apply Biome fixes/formatting
npm run e2e        # headless-browser check of the generated HTML viewer
```

`npm run e2e` needs a Chromium build:

```bash
npx playwright install chromium
```

### Verifying live databases (optional)

`scripts/verify-db.sh` spins up throwaway PostgreSQL and MySQL containers with
Docker, seeds an identical schema, runs the CLI against each, and checks the
generated Mermaid output. Requires Docker:

```bash
npm run build
bash scripts/verify-db.sh
```

## Conventions

- TypeScript, ESM. Keep the introspection layer (`src/introspect/`) the only
  database-specific code; everything downstream works on the normalized
  `RawSchema` from `src/types.ts`.
- The bundled front-end viewer lives in `assets/` and is reused as-is — see
  the acknowledgements in the README before changing it.
- Add tests for new behavior. Test names should describe the scenario.

## Vendored front-end files

`assets/vendor/` holds the files inlined into every generated HTML: the Mermaid
and Vue bundles (`dist/mermaid.min.js` of the `mermaid` package and
`dist/vue.global.prod.js` of the `vue` package, copied as they are published) and
`tailwind.css`. Their versions are in `scripts/licenses/bundles.json`. They are
files, not npm dependencies, so `node scripts/audit-vendor.mjs` checks that each
file is byte-for-byte the file npm publishes for that version (`upstream` in
`bundles.json`) and then checks the versions against the npm advisory database;
the Audit workflow runs it. The
stylesheet is not downloaded; it is built from the viewer's markup with the
Tailwind CSS command-line tool (4.x, with the forms plugin).
Inputs are in `scripts/tailwind/`.

After changing a class in `assets/template.html`, or a pinned version:

```bash
cd scripts/tailwind && npm ci && npm run build   # writes assets/vendor/tailwind.css
```

A class is found only when it appears in the template as a complete string; one
assembled at runtime (`'bg-' + color`) is not.

`assets/vendor/LICENSES.md` carries the copyright notice and license text of
everything inside those files and is copied into the head of every generated
HTML. It is generated, not written by hand. Rebuild it, and update
`CHECKSUMS.txt`, after replacing a file or changing the icons in the template:

```bash
cd assets/vendor && sha256sum mermaid.min.js tailwind.css vue.global.prod.min.js   # then edit CHECKSUMS.txt
cd ../.. && node scripts/licenses/generate.mjs     # needs network
```

The script stops on a GPL-family license, and `test/vendor.test.ts` fails when
`LICENSES.md`, `CHECKSUMS.txt` and the files disagree. Then regenerate the demo
with `npm run build && npm run demo`.

## Pull requests

Pull requests and issues are welcome: bug fixes, support for more databases, and
improvements to the viewer. For a larger change, open an issue first so the
direction can be agreed before you write it.

Open PRs against `main`. CI runs the build, tests, and the e2e check across
Node 22/24.

## Rights in your contribution

A contribution you send in a pull request is licensed under the same
[MIT License](LICENSE) as the rest of the project; there is no CLA to sign.
Send only work that is your own, or that is under a license compatible with MIT,
and say where it comes from when it is not yours.

## Releasing

A release is staged from CI and approved by a maintainer. npm no longer lets an
access token that bypasses 2FA publish directly (direct publishing with such
tokens ends in January 2027), so no npm token is used: the `Release` workflow
authenticates with npm trusted publishing (OIDC) and runs `npm stage publish`,
and the version goes public only when a maintainer approves it with 2FA.

One-time setup, on npmjs.com for the `mermaid-erd-cli` package (Settings, Trusted
publisher): GitHub Actions, repository `koedame/mermaid-erd-cli`, workflow
`release.yml`, and allow `npm stage publish` only (leave direct `npm publish`
off).

Do this right before the first release that uses it (after step 1, just before
pushing the tag), not ahead of time: a new trusted publisher entry expires unless
its first successful publish happens
[within 2 days](https://docs.npmjs.com/trusted-publishers/). The npm docs do not
say whether staging alone counts, so finish the approval in step 3 within those
2 days too. An expired entry cannot be used or edited; delete it and add a new
one.

1. Bump `version` in `package.json` and add a matching `CHANGELOG.md` entry;
   commit and push to `main`.
2. Tag the commit: `git tag vX.Y.Z && git push origin vX.Y.Z`. The `Release`
   workflow checks that the tag matches `package.json` and is on `main`, builds
   `dist/` (the `prepack` script), and stages the version.
3. A maintainer approves the staged version: on npmjs.com open the package's
   **Staged Packages** tab and click **Approve** (2FA is asked), or run
   `npm stage list mermaid-erd-cli` and `npm stage approve <stage-id>`
   (npm 11.15.0 or later). To abort, reject it (`npm stage reject <stage-id>`)
   and delete the tag (`git push origin :vX.Y.Z`).
4. Create a GitHub release for the tag, using the `CHANGELOG.md` entry as the
   notes: `gh release create vX.Y.Z --title vX.Y.Z --notes "<changelog section>"`.
5. Build and push the multi-arch Docker image to both registries. Log in first
   (`docker login ghcr.io` and `docker login`), then:

   ```bash
   docker buildx build --platform linux/amd64,linux/arm64 \
     -t ghcr.io/koedame/mermaid-erd-cli:X.Y.Z -t ghcr.io/koedame/mermaid-erd-cli:latest \
     -t koedame/mermaid-erd-cli:X.Y.Z -t koedame/mermaid-erd-cli:latest \
     --push .
   ```
