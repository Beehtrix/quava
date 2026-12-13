package main

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// DaemonService is the frontend's only way to reach quavad. The daemon speaks
// newline-delimited JSON over a Unix socket: one request line, one reply line
// (pairing is the exception, see PairStart). Every call opens its own
// connection, like the old GTK client did, so a slow request never holds up
// the polling ones.
type DaemonService struct {
	socketPath func() string

	pairMu sync.Mutex
	pair   *pendingPairing

	httpClient *http.Client
}

type pendingPairing struct {
	conn   net.Conn
	reader *bufio.Reader
	expiry *time.Timer
}

// PairingCode is what the phone shows during pairing; the user compares the two.
type PairingCode struct {
	// Code is formatted the way the phone shows it, e.g. "123 456".
	Code     string `json:"code"`
	PeerName string `json:"peerName"`
	// Paired is set when the daemon finished pairing without asking for a code.
	Paired bool `json:"paired"`
}

const (
	defaultRequestTimeout = 30 * time.Second
	pairingCodeTimeout    = 120 * time.Second
	pairingConfirmTimeout = 60 * time.Second
	maxArtworkBytes       = 12 << 20
)

func NewDaemonService() *DaemonService {
	return &DaemonService{
		socketPath: defaultSocketPath,
		httpClient: &http.Client{Timeout: 15 * time.Second},
	}
}

// defaultSocketPath mirrors g_get_user_config_dir(): $XDG_CONFIG_HOME, else ~/.config.
func defaultSocketPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		dir = filepath.Join(os.Getenv("HOME"), ".config")
	}
	return filepath.Join(dir, "quava", "quavad.sock")
}

// Request sends one command to quavad and returns its reply. A reply that
// carries an "error" member is returned as an error, so the frontend can
// treat every failure (daemon down, bad reply, refused command) the same way.
func (d *DaemonService) Request(ctx context.Context, request map[string]any) (map[string]any, error) {
	if _, ok := request["command"].(string); !ok {
		return nil, errors.New("internal error: request has no command")
	}

	timeout := defaultRequestTimeout
	if ms, ok := request["timeout_ms"].(float64); ok && ms > 0 {
		// The daemon spends up to timeout_ms on the command itself (e.g.
		// discovery); allow for that on top of the usual round trip.
		timeout = time.Duration(ms)*time.Millisecond + 10*time.Second
	}

	conn, reader, release, err := d.dial(ctx, timeout)
	if err != nil {
		return nil, err
	}
	defer release()
	defer func() { _ = conn.Close() }()

	if err := writeLine(conn, request); err != nil {
		return nil, fmt.Errorf("cannot send the request to quavad: %w", err)
	}
	return readReply(reader)
}

// PairStart asks quavad to pair with a phone and waits for the verification
// code. The connection stays open until PairFinish answers it (or two minutes
// pass), because the daemon expects the user's answer on that same
// connection.
func (d *DaemonService) PairStart(ctx context.Context, peerDeviceID string) (PairingCode, error) {
	d.cancelPairing()

	conn, reader, release, err := d.dial(ctx, pairingCodeTimeout+10*time.Second)
	if err != nil {
		return PairingCode{}, err
	}
	// The connection outlives this call (PairFinish answers on it), so it
	// must stop following this call's context once the code has arrived.
	defer release()

	request := map[string]any{"command": "pair", "peer_device_id": peerDeviceID, "timeout_ms": pairingCodeTimeout.Milliseconds()}
	if err := writeLine(conn, request); err != nil {
		_ = conn.Close()
		return PairingCode{}, fmt.Errorf("cannot send the request to quavad: %w", err)
	}

	reply, err := readReply(reader)
	if err != nil {
		_ = conn.Close()
		return PairingCode{}, err
	}

	if event, _ := reply["event"].(string); event != "pairing_code" {
		_ = conn.Close()
		return PairingCode{Paired: true}, nil
	}

	code, _ := reply["code"].(float64)
	peerName, _ := reply["peer_name"].(string)
	n := int64(code)

	d.pairMu.Lock()
	pending := &pendingPairing{conn: conn, reader: reader}
	// An unanswered prompt must not hold the daemon's pairing slot forever.
	pending.expiry = time.AfterFunc(pairingCodeTimeout, func() { d.dropPairing(pending) })
	d.pair = pending
	d.pairMu.Unlock()

	return PairingCode{Code: fmt.Sprintf("%03d %03d", n/1000, n%1000), PeerName: peerName}, nil
}

// PairFinish sends the user's answer to the code shown by PairStart and
// waits for the daemon to finish (or abandon) pairing.
func (d *DaemonService) PairFinish(accept bool) error {
	d.pairMu.Lock()
	pending := d.pair
	d.pair = nil
	d.pairMu.Unlock()

	if pending == nil {
		return errors.New("the pairing request expired; start it again")
	}
	pending.expiry.Stop()
	defer func() { _ = pending.conn.Close() }()

	_ = pending.conn.SetDeadline(time.Now().Add(pairingConfirmTimeout))
	if err := writeLine(pending.conn, map[string]any{"command": "confirm_pairing", "confirm": accept}); err != nil {
		return fmt.Errorf("cannot confirm pairing: %w", err)
	}
	_, err := readReply(pending.reader)
	return err
}

func (d *DaemonService) cancelPairing() {
	d.pairMu.Lock()
	pending := d.pair
	d.pair = nil
	d.pairMu.Unlock()
	if pending != nil {
		pending.expiry.Stop()
		_ = pending.conn.Close()
	}
}

func (d *DaemonService) dropPairing(pending *pendingPairing) {
	d.pairMu.Lock()
	if d.pair == pending {
		d.pair = nil
	}
	d.pairMu.Unlock()
	_ = pending.conn.Close()
}

// Artwork loads a track's cover art and returns it as a data: URL. Media
// players report file:// URLs (and sometimes http ones) that the webview is
// not allowed to load directly.
func (d *DaemonService) Artwork(ctx context.Context, artURL string) (string, error) {
	parsed, err := url.Parse(artURL)
	if err != nil {
		return "", fmt.Errorf("invalid artwork URL: %w", err)
	}

	var data []byte
	switch parsed.Scheme {
	case "file":
		data, err = readLimited(parsed.Path)
	case "http", "https":
		data, err = d.fetch(ctx, artURL)
	case "data":
		return artURL, nil
	default:
		return "", fmt.Errorf("unsupported artwork URL scheme %q", parsed.Scheme)
	}
	if err != nil {
		return "", err
	}

	mime := http.DetectContentType(data)
	if !strings.HasPrefix(mime, "image/") {
		return "", fmt.Errorf("artwork is not an image (%s)", mime)
	}
	return "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data), nil
}

func (d *DaemonService) fetch(ctx context.Context, artURL string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, artURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := d.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("artwork download failed: %s", resp.Status)
	}
	return readAllLimited(resp.Body)
}

func readLimited(path string) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	return readAllLimited(file)
}

func readAllLimited(r io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, maxArtworkBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxArtworkBytes {
		return nil, errors.New("artwork is too large")
	}
	return data, nil
}

// dial connects to quavad. Until release is called, cancelling ctx (the
// frontend abandoning the call) unblocks any read or write on the connection.
func (d *DaemonService) dial(ctx context.Context, timeout time.Duration) (conn net.Conn, reader *bufio.Reader, release func(), err error) {
	var dialer net.Dialer
	dialCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	conn, err = dialer.DialContext(dialCtx, "unix", d.socketPath())
	if err != nil {
		return nil, nil, nil, fmt.Errorf("cannot reach quavad: %w", unwrapOpError(err))
	}
	_ = conn.SetDeadline(time.Now().Add(timeout))

	stop := context.AfterFunc(ctx, func() { _ = conn.SetDeadline(time.Now()) })
	return conn, bufio.NewReader(conn), func() { stop() }, nil
}

func writeLine(w io.Writer, value any) error {
	line, err := json.Marshal(value)
	if err != nil {
		return err
	}
	_, err = w.Write(append(line, '\n'))
	return err
}

func readReply(r *bufio.Reader) (map[string]any, error) {
	line, err := r.ReadBytes('\n')
	if err != nil {
		if errors.Is(err, io.EOF) && len(line) == 0 {
			return nil, errors.New("quavad closed the connection without replying")
		}
		if len(line) == 0 {
			return nil, fmt.Errorf("cannot read quavad's reply: %w", unwrapOpError(err))
		}
	}

	var reply map[string]any
	if err := json.Unmarshal(line, &reply); err != nil {
		return nil, fmt.Errorf("invalid reply from quavad: %w", err)
	}
	if reply == nil {
		return nil, errors.New("invalid reply from quavad: expected a JSON object")
	}
	if message, ok := reply["error"].(string); ok && message != "" {
		return nil, errors.New(message)
	}
	return reply, nil
}

// unwrapOpError drops net.OpError's "dial unix /path:" prefix, which only
// repeats what the caller's own message already says.
func unwrapOpError(err error) error {
	var opErr *net.OpError
	if errors.As(err, &opErr) && opErr.Err != nil {
		var sysErr *os.SyscallError
		if errors.As(opErr.Err, &sysErr) {
			return sysErr.Err
		}
		return opErr.Err
	}
	return err
}
