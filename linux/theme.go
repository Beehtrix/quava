package main

import (
	"context"
	"os"
	"strings"
	"sync"

	"github.com/godbus/dbus/v5"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// ThemeEvent is emitted with "dark", "light" or "" (no preference) whenever
// the desktop's colour scheme changes.
const ThemeEvent = "theme-changed"

const (
	portalName       = "org.freedesktop.portal.Desktop"
	portalPath       = "/org/freedesktop/portal/desktop"
	portalSettings   = "org.freedesktop.portal.Settings"
	appearanceNS     = "org.freedesktop.appearance"
	colorSchemeKey   = "color-scheme"
	colorSchemeDark  = 1
	colorSchemeLight = 2
)

// ThemeService follows the desktop's light/dark preference. The webview's
// own prefers-color-scheme does not track it reliably under GTK, so the
// XDG desktop portal (what GNOME, KDE and most others publish it through) is
// read directly, and the frontend is told when it changes.
type ThemeService struct {
	mu      sync.Mutex
	current string
	conn    *dbus.Conn
}

// ColorScheme returns "dark", "light" or "" when the desktop states no preference.
func (t *ThemeService) ColorScheme() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.current
}

// ServiceStartup reads the current scheme and starts listening for changes.
func (t *ThemeService) ServiceStartup(ctx context.Context, _ application.ServiceOptions) error {
	t.current = fallbackScheme()

	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		return nil // No session bus: keep the fallback; the theme just won't follow live changes.
	}
	t.conn = conn

	if scheme, ok := readPortalScheme(conn); ok {
		t.current = scheme
	}

	if err := conn.AddMatchSignal(
		dbus.WithMatchInterface(portalSettings),
		dbus.WithMatchMember("SettingChanged"),
		dbus.WithMatchObjectPath(portalPath),
	); err != nil {
		return nil
	}

	signals := make(chan *dbus.Signal, 8)
	conn.Signal(signals)
	go t.watch(ctx, signals)
	return nil
}

func (t *ThemeService) ServiceShutdown() error {
	if t.conn != nil {
		return t.conn.Close()
	}
	return nil
}

func (t *ThemeService) watch(ctx context.Context, signals <-chan *dbus.Signal) {
	for {
		select {
		case <-ctx.Done():
			return
		case signal, ok := <-signals:
			if !ok {
				return
			}
			if len(signal.Body) < 3 {
				continue
			}
			namespace, _ := signal.Body[0].(string)
			key, _ := signal.Body[1].(string)
			if namespace != appearanceNS || key != colorSchemeKey {
				continue
			}
			scheme := schemeName(signal.Body[2])

			t.mu.Lock()
			changed := scheme != t.current
			t.current = scheme
			t.mu.Unlock()

			if changed {
				if app := application.Get(); app != nil {
					app.Event.Emit(ThemeEvent, scheme)
				}
			}
		}
	}
}

func readPortalScheme(conn *dbus.Conn) (string, bool) {
	portal := conn.Object(portalName, portalPath)

	var value dbus.Variant
	// ReadOne is the current API; Read (deprecated) wraps the value in one more variant.
	if err := portal.Call(portalSettings+".ReadOne", 0, appearanceNS, colorSchemeKey).Store(&value); err == nil {
		return schemeName(value), true
	}
	if err := portal.Call(portalSettings+".Read", 0, appearanceNS, colorSchemeKey).Store(&value); err == nil {
		return schemeName(value), true
	}
	return "", false
}

// schemeName decodes the portal's color-scheme value: 0 no preference, 1 dark, 2 light.
func schemeName(value any) string {
	for {
		variant, ok := value.(dbus.Variant)
		if !ok {
			break
		}
		value = variant.Value()
	}

	var n uint32
	switch v := value.(type) {
	case uint32:
		n = v
	case int32:
		n = uint32(v)
	default:
		return ""
	}

	switch n {
	case colorSchemeDark:
		return "dark"
	case colorSchemeLight:
		return "light"
	default:
		return ""
	}
}

// fallbackScheme covers desktops without the portal: a "name:dark" GTK_THEME,
// or a theme whose name says it is dark.
func fallbackScheme() string {
	theme := strings.ToLower(os.Getenv("GTK_THEME"))
	if strings.HasSuffix(theme, ":dark") || strings.Contains(theme, "-dark") {
		return "dark"
	}
	return ""
}
