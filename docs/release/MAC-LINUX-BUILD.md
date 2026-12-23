# Build Bridgecode 0.1.13 for macOS and Linux

## Install on a Mac

Use the arm64 image for Apple silicon and x64 for Intel. Open the DMG, drag **Bridgecode** into **Applications**, eject the image and open the copy in Applications. These local builds have an ad hoc signature and no notarization or update feed. The app declares macOS 13 or later. The validation host ran macOS 26.5.1 on Apple silicon, with Rosetta for the Intel build.

Install Git and sign in to Claude Code, Codex or both. Finder launches discover tools from the login shell first. A packaged Mac build also looks for Codex in the Codex and ChatGPT applications. Bridgecode supplies a fallback Node launcher for engine commands in agent shells. The standalone development commands below still require Node.

Choose **Add project → Local folder**. The five-second timer installs Bridgecode into that project and creates a local Git repository if needed. Cancel during the countdown to prevent writes. **Finish later** keeps the initial installation and lets you reach Settings when no provider is ready. Use **Settings → Providers** to connect an agent, then **Settings → Engine** to check the installation or change editions.

The app keeps its state under `~/.bridgecode-app` and its desktop profile under `~/Library/Application Support/bridgecode`. Its terminal command is `bcode`. The app can link this into a writable user bin directory. Changes to the shell profile are optional.

For optional on-device speech input, enable Dictation and install the desired language in macOS. An available language alone does not establish that the system permits transcription. If the helper reports that Siri and Dictation are disabled, check System Settings → Keyboard → Dictation.

## Prepare the host

Root `package.json` pins Node 26.13.1 and pnpm 12.14.0. No Bun version is specified. Install Git, [Vite+](https://viteplus.dev/guide/), Rust and Cargo. From the repository root run `vp i`. See `docs/operations/00_development.md` and the prerequisite probes in `scripts/build-desktop-artifact.ts`.

**macOS** — Install Xcode Command Line Tools with macOS SDK 14 or later. The Swift helper uses SpeechTranscriber with SDK 26 and on-device SFSpeechRecognizer with earlier SDKs. The app offers Apple Speech on macOS 26 when local speech assets are available. Check `xcrun --find iconutil`, `sips`, `clang`, `make` and `lipo`. Install the Rust targets you plan to ship.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

**Linux x64** — Use a glibc host. On Ubuntu 24.04 install the native build tools, Electron libraries and ImageMagick for icon resizing. Either `magick` or `convert` must work.

```sh
sudo apt-get update
sudo apt-get install -y build-essential pkg-config libsecret-1-dev imagemagick patchelf libgtk-3-0t64 libnss3 libasound2t64 libgbm1
rustup target add x86_64-unknown-linux-gnu
```

## Icons

`node scripts/generate-bridgecode-icons.mjs` draws the Bridgecode mark from `apps/web/src/bridgecodeMark.ts` on an inset macOS plate. The builder uses `sips` and `iconutil` for the ICNS. The installer artwork lives in `apps/desktop/resources/dmg/`. Linux still uses the inherited universal PNG and needs its own artwork before publishing.

## Package

`apps/desktop/package.json` declares 0.1.13. The root scripts call `scripts/build-desktop-artifact.ts`. Pin the version explicitly because the builder otherwise consults the source tag and server version.

| Host and output            | Command from the repository root                       |
| -------------------------- | ------------------------------------------------------ |
| macOS Apple silicon DMG    | `vp run dist:desktop:dmg:arm64 --build-version 0.1.13` |
| macOS Intel DMG            | `vp run dist:desktop:dmg:x64 --build-version 0.1.13`   |
| Linux x64 AppImage and DEB | `vp run dist:desktop:linux --build-version 0.1.13`     |
| Windows x64 NSIS reference | `vp run dist:desktop:win:x64 --build-version 0.1.13`   |

Look in `release/` for `Bridgecode-0.1.13-<arch>.<ext>`. A local ad hoc DMG with no update feed omits the updater ZIP. Signed builds and builds configured for publishing also produce the ZIP. Test Intel builds on Intel hardware before public release.

Leave signing variables unset and omit `--signed`. Signing discovery defaults off. macOS retains an ad hoc signature. For Developer ID signing and notarization, adapt the macOS steps in `.github/workflows/release-desktop.yml` and `scripts/sign-macos.ts`. Supply the certificate and password, Apple API key, key ID and issuer, team ID, provisioning profile and passkey domain configuration before enabling `--signed`. Keep credentials in secrets. Linux needs no Apple credentials.

## Test a copied Mac app

Run the following from the source root, with the installed copy closed. A cold Intel launch under Rosetta can take over a minute.

```sh
APP=/Applications/Bridgecode.app
node apps/desktop/scripts/verify-macos.mjs "$APP"
node apps/server/scripts/verify-bridgecode-live.ts --app "$APP" --install-only --no-git --timeout 300
```

The first command launches the GUI with a temporary home and a system-only PATH. It adds a Git project, finishes setup without sign-in, checks both versions in Settings, and exercises the bundled Node launcher, doctor, bcode and a real terminal. The second runs the packaged server over its desktop protocol, checks the installed engine against the shipped files, and verifies repository creation and task initialization. It probes configured provider status and writes its evidence to a temporary directory. Keep that evidence private. With `--install-only` it sends no model prompt.

The Mac server runs from `Contents/Resources/app.asar`. Its method lives in `Contents/Resources/bridgecode`, alongside the Swift speech helper and Rust resource monitor in their own directories. The current CLI package is 4.6.7 and the app overlay is 4.6.7-app.12.

For the desktop and packaging suites use `(cd apps/desktop && vp test run)` and `(cd scripts && vp test run build-desktop-artifact.test.ts)`. The bundled CLI uses its own Node test runner. For server integration tests use a Git checkout. Fresh clones need the old build snapshots for migration tests. Fetch them without moving the current branch.

```sh
sh scripts/fetch-bridgecode-test-history.sh
(cd apps/server && BRIDGECODE_PACKAGE_ROOT="$PWD/../desktop/resources/bridgecode" vp test run src/bridgecode --maxWorkers=3 --testTimeout=360000)
```

For Linux, make the AppImage executable, launch it and test the DEB separately. Verify project setup and the contents of the bundled method before release.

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
