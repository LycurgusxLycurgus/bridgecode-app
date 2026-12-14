# Build Bridgecode 0.1.13 for macOS and Linux

Start with unsigned local builds from the v0.1.13 source. **UNVERIFIED** — neither native build, installation, signing nor upload was run during this Windows documentation pass. Replace the old icons before publishing.

## Prepare the host

Root `package.json` pins Node 26.13.1 and pnpm 12.14.0. No Bun version is specified. Install Git, [Vite+](https://viteplus.dev/guide/), Rust and Cargo. From the repository root run `vp i`. See `docs/operations/00_development.md` and the prerequisite probes in `scripts/build-desktop-artifact.ts`.

**macOS** — Install Xcode and its command line tools. Check `xcrun --find iconutil`, `sips`, `clang`, `make` and `lipo`. Install the Rust targets you plan to ship.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

**Linux x64** — Use a glibc host. On Ubuntu 24.04 install the native build tools, Electron libraries and ImageMagick for icon resizing. Either `magick` or `convert` must work.

```sh
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libsecret-1-dev imagemagick patchelf libgtk-3-0t64 libnss3 libasound2t64 libgbm1
rustup target add x86_64-unknown-linux-gnu
```

## Replace the production icons

Both production inputs mapped in `scripts/lib/brand-assets.ts` still show the previous mark. Update the artwork in `assets/prod/app-icon.icon` first. Follow `assets/README.md`.

- **macOS** — Open the project in Icon Composer 2 or later. Manually export **macOS pre-Tahoe**, **Default**, **1024pt**, **1×** to `assets/prod/black-macos-1024.png`. Check for an 824×824 body inset 100 pixels on each side. The automated export skips this PNG. Packaging uses `sips` and `iconutil` to make the ICNS.
- **Linux** — Regenerate `assets/prod/black-universal-1024.png` on macOS with `vp run icons:export`. Run `vp run icons:check` and inspect all changes. The exporter also writes other platforms and variants. Pass the regenerated asset to the Linux builder.

## Package

`apps/desktop/package.json` declares 0.1.13. The root scripts call `scripts/build-desktop-artifact.ts`. Pin the version explicitly because the builder otherwise consults the source tag and server version.

| Host and output            | Command from the repository root                       |
| -------------------------- | ------------------------------------------------------ |
| macOS Apple silicon DMG    | `vp run dist:desktop:dmg:arm64 --build-version 0.1.13` |
| macOS Intel DMG            | `vp run dist:desktop:dmg:x64 --build-version 0.1.13`   |
| Linux x64 AppImage and DEB | `vp run dist:desktop:linux --build-version 0.1.13`     |
| Windows x64 NSIS reference | `vp run dist:desktop:win:x64 --build-version 0.1.13`   |

Look in `release/` for `Bridgecode-0.1.13-<arch>.<ext>`. **UNVERIFIED** — Intel cross-build on Apple silicon. Test each DMG on its intended architecture.

Leave signing variables unset and omit `--signed`. Signing discovery defaults off. macOS retains an ad hoc signature. For Developer ID signing and notarization, adapt the macOS steps in `.github/workflows/release-desktop.yml` and `scripts/sign-macos.ts`. Supply the certificate and password, Apple API key, key ID and issuer, team ID, provisioning profile and passkey domain configuration before enabling `--signed`. Keep credentials in secrets. Linux needs no Apple credentials.

## Smoke-test the installed artifact

1. Mount the DMG, copy Bridgecode to Applications and launch it. On Linux run `chmod +x` on the AppImage the build actually generated in `release/` (publishing configuration can change its filename) and launch it; also install the DEB. Check the app name and icon.
2. Inspect the installed app’s `Contents/Resources/bridgecode/` or the AppImage’s `resources/bridgecode/` (use `--appimage-extract` to inspect). The builder copies `apps/desktop/resources/bridgecode/` through staged `prod-resources` into shared `extraResources`. Ship the entire directory, including editions, hooks, roles, cards, specialists and manifest. Check at least `package.json`, `engine/engine.mjs` and `src/manifest.mjs`, the three files the Windows check requires.
3. With a local agent signed in, open a disposable Git repository outside the source checkout. Check **Settings → Engine** and confirm setup created `.bridgecode/engine/engine.mjs`. Run `node .bridgecode/engine/engine.mjs status` there. Reopen the project and ask for a read-only assessment. Confirm the agent routes it to ASSESS.
4. Check the bundled package version against 4.6.4-exp. Its README and changelog still describe 4.6.1. Record the OS, architecture, artifact name and test result before uploading.

## Publish tested files

With GitHub CLI authenticated for release writes, replace `<files>` with the tested paths.

```sh
gh release upload v0.1.13 <files> --repo LycurgusxLycurgus/bridgecode-app
```

Check the [release assets](https://github.com/LycurgusxLycurgus/bridgecode-app/releases/tag/v0.1.13) after upload.

## Recommended Actions matrix

Actions are disabled per the project handoff (**UNVERIFIED** in repository settings). Before enabling them, replace `.github/workflows/release.yml` and adapt `release-desktop.yml` in the same directory. Remove paid Blacksmith runner selections and inherited publishing steps. Retire `desktop-macos-preview.yml`, `desktop-macos-preview-publish.yml` and `publish-aur.yml` unless you maintain those channels. Audit the other inherited workflows before enabling triggers.

Start with a manual workflow and standard GitHub-hosted runners.

| Runner          | Target       | Rust target                |
| --------------- | ------------ | -------------------------- |
| `macos-latest`  | arm64 DMG    | `aarch64-apple-darwin`     |
| `macos-latest`  | x64 DMG      | `x86_64-apple-darwin`      |
| `ubuntu-latest` | x64 AppImage | `x86_64-unknown-linux-gnu` |

Check out the release tag, install the tools above, run the matching command and retain each artifact separately. Keep release write access in a separate publishing job after smoke tests. **UNVERIFIED** — runner compatibility and the proposed matrix.
