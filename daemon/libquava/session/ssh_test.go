package session

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"sync"
	"testing"
	"time"

	"libquava/models"
	"libquava/protocol"
)

// stalledTunnel behaves like a tunnel whose shell side stopped reading: the
// inbound pipe fills up and every further write blocks, while the outbound
// side stays quiet instead of reaching EOF.
type stalledTunnel struct {
	in  *os.File
	inR *os.File
	out *os.File
}

func newStalledTunnel(t *testing.T) *stalledTunnel {
	t.Helper()

	inR, in, err := os.Pipe()
	if err != nil {
		t.Fatalf("create inbound pipe: %v", err)
	}
	out, outW, err := os.Pipe()
	if err != nil {
		_ = inR.Close()
		_ = in.Close()
		t.Fatalf("create outbound pipe: %v", err)
	}
	// Nothing is ever written, so reads block like an idle shell would.
	t.Cleanup(func() { _ = outW.Close() })

	return &stalledTunnel{in: in, inR: inR, out: out}
}

func (t *stalledTunnel) Read(p []byte) (int, error)  { return t.out.Read(p) }
func (t *stalledTunnel) Write(p []byte) (int, error) { return t.in.Write(p) }
func (t *stalledTunnel) SetWriteDeadline(deadline time.Time) error {
	return t.in.SetWriteDeadline(deadline)
}
func (t *stalledTunnel) Close() error {
	return errors.Join(t.in.Close(), t.inR.Close(), t.out.Close())
}

func tcpPair(t *testing.T) (*protocol.Conn, *protocol.Conn) {
	t.Helper()

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer func() { _ = listener.Close() }()

	accepted := make(chan net.Conn, 1)
	go func() {
		conn, acceptErr := listener.Accept()
		if acceptErr != nil {
			close(accepted)
			return
		}
		accepted <- conn
	}()

	peerNetConn, err := net.Dial("tcp4", listener.Addr().String())
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	serverNetConn, ok := <-accepted
	if !ok {
		_ = peerNetConn.Close()
		t.Fatalf("accept failed")
	}

	return protocol.NewConn(serverNetConn), protocol.NewConn(peerNetConn)
}

// testSession builds a Session by hand: the SSH path under test never looks at
// the peer record or the identity, so only what the dispatcher and heartbeat
// touch is needed.
func testSession(conn *protocol.Conn) *Session {
	return &Session{
		conn:    conn,
		peer:    models.PairResult{},
		pending: make(map[string]chan protocol.Message),
	}
}

// TestSSHDataOverflowDoesNotStarveSession covers a peer that opens a tunnel and
// keeps streaming while the shell side has stopped consuming. Overflowing the
// SSH queue must not block the one goroutine that reads frames: doing so also
// stops pongs being dispatched, so the daemon's heartbeat fails 15s later and
// tears the whole session down - which the phone shows as a spurious
// "disconnected" while the SSH tunnel is still initialising.
func TestSSHDataOverflowDoesNotStarveSession(t *testing.T) {
	serverConn, peerConn := tcpPair(t)
	defer func() { _ = peerConn.Close() }()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	s := testSession(serverConn)
	s.SetSSHOpenHandler(func(context.Context, SSHOpenRequest) (io.ReadWriteCloser, [32]byte, error) {
		return newStalledTunnel(t), [32]byte{}, nil
	})
	s.startDispatcher(ctx)

	openID := make([]byte, 16)
	openID[0] = 1

	// One goroutine owns peerConn's reads, answering pings and reporting
	// tunnel teardown.
	tunnelClosed := make(chan struct{}, 1)
	go func() {
		for {
			msg, readErr := peerConn.ReadMessage(context.Background())
			if readErr != nil {
				return
			}
			switch msg.Type {
			case protocol.MessageTypePing:
				_ = peerConn.WriteMessage(context.Background(), protocol.NewMessage(
					protocol.MessageTypePingAck, msg.TransactionID, nil))
			case protocol.MessageTypeSSHOpenAck:
				if granted, _ := msg.Payload[0].(bool); !granted {
					select {
					case tunnelClosed <- struct{}{}:
					default:
					}
				}
			case protocol.MessageTypeSSHClose:
				select {
				case tunnelClosed <- struct{}{}:
				default:
				}
			}
		}
	}()

	var writeMu sync.Mutex
	send := func(messageType uint64, payload map[uint64]any) error {
		writeMu.Lock()
		defer writeMu.Unlock()
		return peerConn.WriteMessage(context.Background(), protocol.NewMessage(messageType, openID, payload))
	}

	if err := send(protocol.MessageTypeSSHOpen, map[uint64]any{0: []byte("client-key")}); err != nil {
		t.Fatalf("send ssh open: %v", err)
	}

	// Stream hard enough to overrun both the tunnel pipe and the session's SSH
	// hand-off queue, like a shell that stopped draining its input.
	chunk := make([]byte, protocol.SSHDataChunkSize)
	streamDone := make(chan struct{})
	go func() {
		defer close(streamDone)
		for range 4 * cap(s.sshQueue) {
			if writeErr := send(protocol.MessageTypeSSHData, map[uint64]any{0: chunk}); writeErr != nil {
				return
			}
		}
	}()

	// Whatever the daemon does with the stalled tunnel, heartbeats must keep
	// working: a frame reader parked on the SSH queue cannot deliver a pong.
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case <-tunnelClosed:
			return
		default:
		}

		pingCtx, pingCancel := context.WithTimeout(ctx, 2*time.Second)
		err := s.sendHeartbeat(pingCtx)
		pingCancel()
		if err != nil {
			t.Fatalf("heartbeat failed while a stalled tunnel was streaming: %v", err)
		}

		select {
		case <-streamDone:
		case <-time.After(20 * time.Millisecond):
		}
	}

	t.Fatalf("stalled tunnel was never torn down; the session keeps a wedged frame reader")
}

// TestSSHWriteDeadlineReleasesWorker covers the other half of a stalled tunnel:
// the queue still has room, so nothing overflows, but the worker's own write
// into the tunnel blocks because the shell stopped reading. The write deadline
// has to release the worker and drop the tunnel instead of wedging it forever.
func TestSSHWriteDeadlineReleasesWorker(t *testing.T) {
	serverConn, peerConn := tcpPair(t)
	defer func() { _ = peerConn.Close() }()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	tunnel := newStalledTunnel(t)
	s := testSession(serverConn)
	s.sshTunnel = tunnel
	s.sshTunnelID = []byte("tunnel-id")

	// Fill the pipe so the next write has to block until the deadline fires:
	// keep writing under a short deadline until the pipe refuses more.
	filler := make([]byte, 4096)
	for {
		_ = tunnel.in.SetWriteDeadline(time.Now().Add(50 * time.Millisecond))
		if _, err := tunnel.in.Write(filler); err != nil {
			break
		}
	}
	_ = tunnel.in.SetWriteDeadline(time.Time{})

	done := make(chan error, 1)
	go func() {
		done <- s.handleSSHData(ctx, protocol.NewMessage(
			protocol.MessageTypeSSHData, s.sshTunnelID, map[uint64]any{0: make([]byte, protocol.SSHDataChunkSize)}))
	}()

	select {
	case err := <-done:
		if err == nil {
			t.Fatalf("expected a timeout error writing into a stalled tunnel")
		}
		var netErr net.Error
		if !errors.As(err, &netErr) || !netErr.Timeout() {
			t.Fatalf("expected a timeout error, got %v", err)
		}
	case <-time.After(sshTunnelWriteTimeout + 5*time.Second):
		t.Fatalf("write into a stalled tunnel was not bounded by %s", sshTunnelWriteTimeout)
	}

	if s.sshTunnel != nil {
		t.Fatalf("stalled tunnel was left installed after the write timed out")
	}
}
