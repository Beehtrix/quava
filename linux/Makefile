# Quava desktop app (Wails v3: Go backend + Vite/TypeScript frontend).
#
#   make build      frontend + binary -> build/quava-gui
#   make dev        live-reloading development build (needs the wails3 CLI)
#   make bindings   regenerate frontend/bindings after changing a Go service
#   make install    install quava-gui, its icon and launcher entry for this user
#
# The app uses the GTK3 + WebKitGTK 4.1 backend (`gtk3` build tag): it is
# packaged on every current distro (Fedora: webkit2gtk4.1-devel gtk3-devel,
# Debian/Ubuntu: libwebkit2gtk-4.1-dev libgtk-3-dev). Dropping the tag builds
# against GTK4 + WebKitGTK 6.0 instead.

TARGET    := build/quava-gui
TAGS      ?= gtk3
GO_TAGS   := $(TAGS),production
WAILS3    ?= wails3

GO_SOURCES       := $(wildcard *.go) go.mod go.sum
FRONTEND_SOURCES := $(shell find frontend/src frontend/bindings -type f) frontend/index.html frontend/package.json frontend/vite.config.ts

.PHONY: all build frontend bindings dev run test lint clean install uninstall

all: build

build: $(TARGET)

$(TARGET): frontend/dist/index.html $(GO_SOURCES) res/icon.png
	mkdir -p $(dir $@)
	go build -tags $(GO_TAGS) -trimpath -buildvcs=false -ldflags="-w -s" -o $@ .

frontend: frontend/dist/index.html

frontend/node_modules/.package-lock.json: frontend/package.json frontend/package-lock.json
	cd frontend && npm ci --no-audit --no-fund

frontend/dist/index.html: frontend/node_modules/.package-lock.json $(FRONTEND_SOURCES)
	cd frontend && npm run build

bindings:
	$(WAILS3) generate bindings -f '-tags $(TAGS)' -clean=true -ts -d frontend/bindings

dev: frontend/node_modules/.package-lock.json
	$(WAILS3) dev -config build-config.yml -port 9245

run: build
	./$(TARGET)

test:
	go test -tags $(TAGS) ./...
	cd frontend && npm run typecheck

clean:
	rm -rf build frontend/dist

# Installed as quava-gui because `quava` is already the command-line tool.
install: build
	install -Dm755 $(TARGET) "$(HOME)/.local/bin/quava-gui"
	install -Dm644 res/icon.png "$(HOME)/.local/share/icons/hicolor/192x192/apps/io.quava.Desktop.png"
	install -Dm644 res/io.quava.Desktop.desktop "$(HOME)/.local/share/applications/io.quava.Desktop.desktop"
	-gtk-update-icon-cache -q -t "$(HOME)/.local/share/icons/hicolor"
	-update-desktop-database -q "$(HOME)/.local/share/applications"
	@echo "Installed Quava. Launch it from your app menu or run quava-gui."

uninstall:
	rm -f "$(HOME)/.local/bin/quava-gui" \
		"$(HOME)/.local/share/icons/hicolor/192x192/apps/io.quava.Desktop.png" \
		"$(HOME)/.local/share/applications/io.quava.Desktop.desktop"
