package main

import (
	"bufio"
	"context"
	"encoding/json"
	"net"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// fakeDaemon serves quavad's line protocol on a temporary socket. handle gets
// each connection's decoded requests in order and returns the replies to send.
func fakeDaemon(t *testing.T, handle func(requests <-chan map[string]any, replies chan<- map[string]any)) *DaemonService {
	t.Helper()

	path := filepath.Join(t.TempDir(), "quavad.sock")
	listener, err := net.Listen("unix", path)
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	t.Cleanup(func() { _ = listener.Close() })

	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer func() { _ = conn.Close() }()
				requests := make(chan map[string]any)
				replies := make(chan map[string]any)
				go handle(requests, replies)

				reader := bufio.NewReader(conn)
				go func() {
					for reply := range replies {
						if err := writeLine(conn, reply); err != nil {
							return
						}
					}
				}()
				for {
					line, err := reader.ReadBytes('\n')
					if err != nil {
						close(requests)
						return
					}
					var request map[string]any
					if err := json.Unmarshal(line, &request); err != nil {
						t.Errorf("daemon got invalid JSON %q: %v", line, err)
					}
					requests <- request
				}
			}()
		}
	}()

	service := NewDaemonService()
	service.socketPath = func() string { return path }
	return service
}

func echoHandler(requests <-chan map[string]any, replies chan<- map[string]any) {
	defer close(replies)
	for request := range requests {
		replies <- map[string]any{"echo": request["command"], "peer": request["peer_device_id"]}
	}
}

func TestRequestRoundTrip(t *testing.T) {
	service := fakeDaemon(t, echoHandler)

	reply, err := service.Request(context.Background(), map[string]any{"command": "connect", "peer_device_id": "abc"})
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	if reply["echo"] != "connect" || reply["peer"] != "abc" {
		t.Fatalf("unexpected reply %v", reply)
	}
}

func TestRequestReturnsDaemonError(t *testing.T) {
	service := fakeDaemon(t, func(requests <-chan map[string]any, replies chan<- map[string]any) {
		defer close(replies)
		for range requests {
			replies <- map[string]any{"error": "device is not paired"}
		}
	})

	_, err := service.Request(context.Background(), map[string]any{"command": "connect"})
	if err == nil || err.Error() != "device is not paired" {
		t.Fatalf("want the daemon's error, got %v", err)
	}
}

func TestRequestWithoutDaemon(t *testing.T) {
	service := NewDaemonService()
	service.socketPath = func() string { return filepath.Join(t.TempDir(), "missing.sock") }

	_, err := service.Request(context.Background(), map[string]any{"command": "devices"})
	if err == nil || !strings.HasPrefix(err.Error(), "cannot reach quavad: ") {
		t.Fatalf("want a 'cannot reach quavad' error, got %v", err)
	}
	if strings.Contains(err.Error(), "dial unix") {
		t.Fatalf("error repeats the socket path noise: %v", err)
	}
}

func TestRequestNeedsCommand(t *testing.T) {
	if _, err := NewDaemonService().Request(context.Background(), map[string]any{}); err == nil {
		t.Fatal("a request without a command was sent")
	}
}

func TestRequestCancelledByCaller(t *testing.T) {
	// The daemon never answers; cancelling the call must unblock it.
	service := fakeDaemon(t, func(requests <-chan map[string]any, replies chan<- map[string]any) {
		defer close(replies)
		for range requests {
		}
	})

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := service.Request(ctx, map[string]any{"command": "devices"})
		done <- err
	}()

	time.Sleep(50 * time.Millisecond)
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancelled request reported success")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("cancelling did not unblock the request")
	}
}

func TestPairingFlow(t *testing.T) {
	confirmed := make(chan bool, 1)
	service := fakeDaemon(t, func(requests <-chan map[string]any, replies chan<- map[string]any) {
		defer close(replies)
		first := <-requests
		if first["command"] != "pair" || first["peer_device_id"] != "phone-1" {
			replies <- map[string]any{"error": "unexpected first request"}
			return
		}
		replies <- map[string]any{"event": "pairing_code", "code": 42007, "peer_name": "Pixel"}

		second, ok := <-requests
		if !ok {
			return
		}
		accepted, _ := second["confirm"].(bool)
		confirmed <- second["command"] == "confirm_pairing" && accepted
		replies <- map[string]any{"ok": true}
	})

	// The call's context ending (as Wails does once PairStart returns) must
	// not close the connection the answer goes out on.
	ctx, cancel := context.WithCancel(context.Background())
	code, err := service.PairStart(ctx, "phone-1")
	cancel()
	if err != nil {
		t.Fatalf("pair start: %v", err)
	}
	if code.Code != "042 007" || code.PeerName != "Pixel" || code.Paired {
		t.Fatalf("unexpected code %+v", code)
	}

	if err := service.PairFinish(true); err != nil {
		t.Fatalf("pair finish: %v", err)
	}
	if !<-confirmed {
		t.Fatal("the daemon did not receive the confirmation")
	}

	if err := service.PairFinish(true); err == nil {
		t.Fatal("a second answer was accepted with no pairing pending")
	}
}

func TestArtworkFromFile(t *testing.T) {
	// The smallest valid PNG header is enough for content sniffing.
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	path := filepath.Join(t.TempDir(), "cover.png")
	if err := os.WriteFile(path, png, 0o600); err != nil {
		t.Fatal(err)
	}

	dataURL, err := NewDaemonService().Artwork(context.Background(), "file://"+path)
	if err != nil {
		t.Fatalf("artwork: %v", err)
	}
	if !strings.HasPrefix(dataURL, "data:image/png;base64,") {
		t.Fatalf("unexpected data URL %q", dataURL)
	}
}

func TestArtworkRejectsNonImages(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notes.txt")
	if err := os.WriteFile(path, []byte("hello"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := NewDaemonService().Artwork(context.Background(), "file://"+path); err == nil {
		t.Fatal("a text file was served as artwork")
	}
	if _, err := NewDaemonService().Artwork(context.Background(), "ftp://example.com/a.png"); err == nil {
		t.Fatal("an unsupported scheme was accepted")
	}
}

func TestDesktopEntryExec(t *testing.T) {
	if entry := desktopEntry("/tmp/.mount_quava-abc/usr/bin/quava-gui"); !strings.Contains(entry, "\nExec=quava-gui\n") {
		t.Fatalf("installed binary should use the stable command name:\n%s", entry)
	}
	if entry := desktopEntry("/home/me/My Apps/quava"); !strings.Contains(entry, "\nExec=\"/home/me/My Apps/quava\"\n") {
		t.Fatalf("path with a space should be quoted:\n%s", entry)
	}
	if !strings.Contains(desktopEntry("/x/quava"), "StartupWMClass=io.quava.Desktop") {
		t.Fatal("entry must match the window's app id")
	}
}
