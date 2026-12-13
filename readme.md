# Quava

Connect an Android phone to a Linux computer: notifications, clipboard, media
controls, remote input (touchpad and keyboard), ping/ring, and system volume.

| Part | What it is | Where |
| --- | --- | --- |
| `quavad` | Background daemon (Go). Talks to the phone, owns all state. | `daemon/quavad` |
| `quava` | Command-line tool for the daemon (Go). | `daemon/cli` |
| Quava (desktop) | [Wails](https://v3.wails.io) app (Go + TypeScript). Optional, talks to the daemon. | `linux/` |
| Quava (Android) | Phone app (Kotlin, Jetpack Compose). | `android/` |

## Releases

Tagged releases (`vX.Y.Z`, [SemVer](https://semver.org/)) are built automatically and
published to [GitHub Releases](https://github.com/DHIBAID/quava/releases): daemon/CLI
binaries (`amd64`/`arm64` tarballs), a `.deb`/`.rpm`/AppImage for the desktop app, and a
signed Android APK. See `.github/workflows/release.yml`.

## Install on Linux

### Quick install

Installs the daemon, CLI, and desktop app (GUI) from the latest GitHub release:

```sh
curl -fsSL https://raw.githubusercontent.com/DHIBAID/quava/main/install.sh | bash
```

This sets up the systemd user service, shell completions, and `uinput` access, and
installs the GUI as an AppImage (amd64 only; see `install.sh` for details). To build
from source instead, see below.

### What you need

Runtime (daemon):

| Needs | Why | Fedora package |
| --- | --- | --- |
| systemd user session, D-Bus session bus | runs the daemon, notifications, media players | `systemd`, `dbus` |
| `/dev/uinput` access | remote input (see `make uinput`) | kernel module `uinput` |
| PipeWire (`wpctl`) **or** PulseAudio (`pactl`) | system volume and output devices; picked automatically | `wireplumber` or `pulseaudio-utils` |
| An MPRIS media player | media page (Spotify, Firefox, VLC, mpv, ...) | |
| GTK4 | reply prompt for notification actions (`quava-reply-prompt`, built by `make systemd`) | `gtk4` |
| `rsvg-convert` or ImageMagick (optional) | shows SVG-only app icons next to media players | `librsvg2-tools` or `ImageMagick` |

Build:

| Needs | Why | Fedora package |
| --- | --- | --- |
| Go 1.27 or newer | `go.mod` requires it | `golang` |
| `make` | install and lint targets | `make` |
| GTK4 development files (optional) | builds `quava-reply-prompt`; skipped with a warning if missing | `gtk4-devel` |

### Daemon and CLI

```sh
cd daemon
make systemd        # builds quavad + quava, installs a socket-activated user service
```

`make systemd` also sets up `uinput` access (it asks for sudo, and you need to log
out and back in once). `make update-systemd` rebuilds and restarts after code
changes. `make clean-systemd` removes everything, including the config.

Look at the daemon's logs:

```sh
journalctl --user -u quavad.service -f -n 50
```

The daemon's HTTP pprof debugger is **disabled by default** because profiling
endpoints expose process memory to other local users. For a temporary debugging
session, run `QUAVA_ENABLE_PPROF=1 quavad` (or set
`Environment=QUAVA_ENABLE_PPROF=1` in a temporary systemd user-service override
and restart the service). This opt-in serves pprof on `127.0.0.1:6060`; unset
the variable and restart the daemon when finished.

The user systemd unit needs the graphical-session environment. If remote input says
no desktop session is available, run this from your desktop session and restart the
service:

```sh
systemctl --user import-environment DISPLAY WAYLAND_DISPLAY XAUTHORITY XDG_RUNTIME_DIR XDG_SESSION_TYPE
systemctl --user restart quavad.service
```

### Desktop app

| Needs | Fedora package | Debian/Ubuntu package |
| --- | --- | --- |
| Go 1.26 or newer | `golang` | `golang` |
| Node.js 20+ and npm (builds the frontend) | `nodejs npm` | `nodejs npm` |
| GTK 3 and WebKitGTK 4.1 development files | `gtk3-devel webkit2gtk4.1-devel` | `libgtk-3-dev libwebkit2gtk-4.1-dev` |
| GCC, make, pkg-config | `gcc make pkgconf-pkg-config` | `build-essential pkg-config` |

```sh
cd linux
make run        # build and launch
make install    # add Quava to your app menu (installs quava-gui and its icon)
```

The app follows the desktop's light/dark setting (through the XDG desktop portal)
and registers its own launcher entry and icon on every start, which is what makes
the icon show up in the dock on Wayland.

For development, `make dev` (needs the Wails CLI:
`go install -tags gtk3 github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`) rebuilds the Go
side on change and hot-reloads the frontend. After changing a Go service's methods,
run `make bindings` and commit the regenerated `frontend/bindings`.

## Install on Android

| Needs | Version |
| --- | --- |
| Android Studio or the Android SDK | compile/target SDK 37, min SDK 24 (Android 7.0) |
| JDK | 17 or newer (the Makefile assumes `/usr/lib/jvm/java-21-openjdk`; change `JDK` there) |
| Gradle | 9.6 (the wrapper `./gradlew` downloads it) |
| ADB | for installing over USB or Wi-Fi |

Libraries (fetched by Gradle): Kotlin 2.2.10, Android Gradle Plugin 9.4.1, Jetpack
Compose BOM 2026.02.01 with Material 3 and extended icons, Coil 2.7.0, AndroidX Media
1.7.0, Bouncy Castle 1.78.1, CBOR 4.5.2.

```sh
cd android
make run        # build, install and launch on a connected phone
```

Grant notification access when the app asks, so the phone can forward notifications.

## Development

```sh
cd daemon
make lint       # go vet, go fmt, golangci-lint, staticcheck, deadcode
```

`make lint` needs `golangci-lint`, `staticcheck` and `deadcode` on your `PATH`
(`go install honnef.co/go/tools/cmd/staticcheck@latest`,
`go install golang.org/x/tools/cmd/deadcode@latest`). The desktop app builds with
strict warnings (`-Wshadow -Wconversion -Wcast-qual ...`) and must stay warning-free.

Error-message style: `docs/error-style.md`. See `docs/` for everything else
(usage, protocol/security details, feature status).
