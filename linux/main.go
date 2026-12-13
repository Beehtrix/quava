// Command quava-gui is the Quava desktop app: a Wails window over the
// quavad daemon's local IPC socket. All state lives in the daemon; this app
// only shows it and sends commands.
package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed res/icon.png
var icon []byte

func init() {
	application.RegisterEvent[string](ThemeEvent)
}

func main() {
	registerDesktopEntry(icon)

	var window *application.WebviewWindow

	app := application.New(application.Options{
		Name:        "Quava",
		Description: "Connect your Android phone to this computer",
		Icon:        icon,
		Services: []application.Service{
			application.NewService(NewDaemonService()),
			application.NewService(&ThemeService{}),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Linux: application.LinuxOptions{
			// Matches the .desktop file name and StartupWMClass, so the dock
			// shows Quava's icon for the window.
			ApplicationID: appID,
		},
		// Launching Quava again brings the open window forward, as the GTK app did.
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: appID,
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				if window != nil {
					window.Show()
					window.Focus()
				}
			},
		},
	})

	window = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title: "Quava",
		// The page draws its own title bar (wordmark, refresh, minimise and
		// close), so the window manager's title bar would only repeat it in
		// the system theme's colours.
		Frameless:        true,
		Width:            1080,
		Height:           740,
		MinWidth:         760,
		MinHeight:        520,
		BackgroundColour: application.NewRGB(26, 25, 21),
		URL:              "/",
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
