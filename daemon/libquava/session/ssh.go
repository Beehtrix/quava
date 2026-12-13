package session

import (
	"context"
	"crypto/hmac"
	"errors"
	"io"
	"log"
	"net"
	"time"

	"libquava/protocol"
)

// sshTunnelWriteTimeout bounds one write into a tunnel, and one tunnel frame
// written out to the peer. A shell that stops reading, or a peer that stops
// draining the socket, would otherwise park the session's SSH worker - or the
// heartbeat's write lock - indefinitely. It stays well inside the 15s
// heartbeat budget so a stalled tunnel can never be mistaken for a stalled
// session.
const sshTunnelWriteTimeout = 5 * time.Second

// SSHOpenRequest carries what the peer declared when asking to open an SSH
// tunnel: the ephemeral public key blob it will authenticate with. There is
// no destination/host/port — the tunnel always terminates in the handler's
// own local SSH server.
type SSHOpenRequest struct {
	ClientPublicKey []byte
}

// SetSSHOpenHandler installs the host-side callback that grants or denies an
// SSH tunnel request and, on success, returns the local end of the tunnel
// plus the host's SSH key fingerprint to report back to the peer. Install it
// before the session dispatcher starts.
func (s *Session) SetSSHOpenHandler(handler func(context.Context, SSHOpenRequest) (io.ReadWriteCloser, [32]byte, error)) {
	s.sshOpenHandler = handler
}

func (s *Session) runSSHWorker(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return

		case job := <-s.sshQueue:
			switch job.msg.Type {
			case protocol.MessageTypeSSHOpen:
				if err := s.handleSSHOpen(job.ctx, job.msg); err != nil {
					log.Printf("session: handle ssh open failed: %v", err)
				}

			case protocol.MessageTypeSSHData:
				if err := s.handleSSHData(job.ctx, job.msg); err != nil {
					log.Printf("session: handle ssh data failed: %v", err)
				}

			case protocol.MessageTypeSSHClose:
				s.handleSSHClose(job.ctx, job.msg)
			}
		}
	}
}

// overflowSSHTunnel runs when the SSH queue is full, which means the worker is
// stuck writing into a tunnel whose far end stopped consuming. This frame -
// and every frame behind it - could never be delivered in order anyway.
//
// The session's only frame reader must not block here: parking it would stop
// it from dispatching pongs, the daemon's 15s heartbeat would fail, and the
// peer would see the entire session drop (the reported "disconnected while the
// SSH tunnel was initialising"). So the stuck tunnel is torn down instead,
// which unblocks the worker; the peer is told why over that same tunnel ID.
// An Open that cannot be queued is denied.
func (s *Session) overflowSSHTunnel(ctx context.Context, msg protocol.Message) {
	if msg.Type == protocol.MessageTypeSSHOpen {
		go func() {
			if err := s.denySSHOpen(ctx, msg.TransactionID, "ssh tunnel could not be started"); err != nil {
				log.Printf("session: deny ssh open: %v", err)
			}
		}()
		return
	}

	tunnel, matched := s.detachSSHTunnel(msg.TransactionID)
	if !matched {
		// Stray frame from a tunnel that is already gone; there is nothing
		// left to unblock, so dropping it loses no bytes from a live stream.
		return
	}

	log.Printf("session: ssh queue full; closing stalled tunnel")
	_ = tunnel.Close()

	// The notice goes out on its own goroutine: a write can block on peer
	// backpressure, and that must not become the reader's problem again. It
	// also gets a deadline of its own - this path exists because the peer is
	// already misbehaving, and an unbounded write here would hold pingMutex
	// (and with it every heartbeat) forever, which is the failure it is
	// meant to prevent.
	tunnelID := append([]byte(nil), msg.TransactionID...)
	go func() {
		noticeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), sshTunnelWriteTimeout)
		defer cancel()

		closeMsg := protocol.NewMessage(protocol.MessageTypeSSHClose, tunnelID, map[uint64]any{0: "ssh tunnel stalled"})
		s.pingMutex.Lock()
		defer s.pingMutex.Unlock()
		if err := s.conn.WriteMessage(noticeCtx, closeMsg); err != nil {
			log.Printf("session: send ssh close for stalled tunnel: %v", err)
		}
	}()
}

func (s *Session) handleSSHOpen(ctx context.Context, msg protocol.Message) error {
	clientKey, err := protocol.PayloadBytes(msg.Payload, 0)
	if err != nil {
		return s.denySSHOpen(ctx, msg.TransactionID, "invalid request")
	}

	s.sshMu.Lock()
	alreadyOpen := s.sshTunnel != nil
	s.sshMu.Unlock()
	if alreadyOpen {
		return s.denySSHOpen(ctx, msg.TransactionID, "a tunnel is already open")
	}

	if s.sshOpenHandler == nil {
		return s.denySSHOpen(ctx, msg.TransactionID, "ssh is unavailable")
	}

	tunnel, fingerprint, err := s.sshOpenHandler(ctx, SSHOpenRequest{ClientPublicKey: clientKey})
	if err != nil {
		return s.denySSHOpen(ctx, msg.TransactionID, err.Error())
	}

	s.sshMu.Lock()
	s.sshTunnel = tunnel
	s.sshTunnelID = append([]byte(nil), msg.TransactionID...)
	s.sshMu.Unlock()

	ack := protocol.NewMessage(protocol.MessageTypeSSHOpenAck, msg.TransactionID, map[uint64]any{
		0: true,
		2: fingerprint[:],
	})

	ackCtx, cancel := context.WithTimeout(ctx, sshTunnelWriteTimeout)
	defer cancel()

	s.pingMutex.Lock()
	writeErr := s.conn.WriteMessage(ackCtx, ack)
	s.pingMutex.Unlock()
	if writeErr != nil {
		s.closeSSHTunnel(ctx, msg.TransactionID, "")
		return writeErr
	}

	go s.runSSHOutbound(ctx, tunnel, append([]byte(nil), msg.TransactionID...))
	return nil
}

func (s *Session) denySSHOpen(ctx context.Context, transactionID []byte, reason string) error {
	ack := protocol.NewMessage(protocol.MessageTypeSSHOpenAck, transactionID, map[uint64]any{
		0: false,
		1: reason,
	})

	ackCtx, cancel := context.WithTimeout(ctx, sshTunnelWriteTimeout)
	defer cancel()

	s.pingMutex.Lock()
	err := s.conn.WriteMessage(ackCtx, ack)
	s.pingMutex.Unlock()
	return err
}

func (s *Session) handleSSHData(ctx context.Context, msg protocol.Message) error {
	chunk, err := protocol.PayloadBytes(msg.Payload, 0)
	if err != nil {
		return err
	}

	s.sshMu.Lock()
	tunnel := s.sshTunnel
	matches := tunnel != nil && hmac.Equal(msg.TransactionID, s.sshTunnelID)
	s.sshMu.Unlock()
	if !matches {
		// Stray frame from an already torn-down or never-opened tunnel.
		return nil
	}

	// A write into the tunnel can block indefinitely: the shell's own socket
	// buffer can be full while the process inside it is not reading (a
	// stopped job, a suspended editor, a hang). Without a bound, this worker
	// would never accept another job and the queue would fill behind it.
	if deadline, ok := tunnel.(interface{ SetWriteDeadline(time.Time) error }); ok {
		_ = deadline.SetWriteDeadline(time.Now().Add(sshTunnelWriteTimeout))
		defer func() { _ = deadline.SetWriteDeadline(time.Time{}) }()
	}

	if _, err := tunnel.Write(chunk); err != nil {
		var netErr net.Error
		if errors.As(err, &netErr) && netErr.Timeout() {
			s.closeSSHTunnel(ctx, msg.TransactionID, "ssh tunnel stopped accepting data")
			return err
		}
		s.closeSSHTunnel(ctx, msg.TransactionID, "")
		return err
	}

	return nil
}

// detachSSHTunnel removes the tunnel with the given ID from the session and
// returns it, so the caller owns closing it. matched is false when the tunnel
// was already torn down - by this racing with another teardown, or by a
// peer-initiated handleSSHClose that got there first - which makes "who tore
// it down first" unambiguous: clearing s.sshTunnel under sshMu is the decision.
func (s *Session) detachSSHTunnel(tunnelID []byte) (tunnel io.ReadWriteCloser, matched bool) {
	s.sshMu.Lock()
	defer s.sshMu.Unlock()

	tunnel = s.sshTunnel
	matched = tunnel != nil && hmac.Equal(tunnelID, s.sshTunnelID)
	if matched {
		s.sshTunnel = nil
		s.sshTunnelID = nil
	}
	return tunnel, matched
}

// handleSSHClose is the peer-initiated teardown path: the peer told us it's
// closing the tunnel, so we just close our side locally. It deliberately
// doesn't write anything back - the peer already knows, and echoing a message
// it already sent would be pure noise.
func (s *Session) handleSSHClose(_ context.Context, msg protocol.Message) {
	if tunnel, matched := s.detachSSHTunnel(msg.TransactionID); matched {
		_ = tunnel.Close()
	}
}

// closeSSHTunnel is the daemon-initiated teardown path: it fires when the
// tunnel's own read loop hits EOF/an error (the shell exited, or a write into
// the tunnel failed), and tells the peer the tunnel is gone.
func (s *Session) closeSSHTunnel(ctx context.Context, tunnelID []byte, reason string) {
	tunnel, matched := s.detachSSHTunnel(tunnelID)
	if !matched {
		return
	}
	_ = tunnel.Close()

	// The close notice is written under the same lock as heartbeats, so it
	// gets its own short deadline: a peer that stopped reading must not make
	// teardown hold that lock forever.
	noticeCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), sshTunnelWriteTimeout)
	defer cancel()

	closeMsg := protocol.NewMessage(protocol.MessageTypeSSHClose, tunnelID, map[uint64]any{0: reason})
	s.pingMutex.Lock()
	_ = s.conn.WriteMessage(noticeCtx, closeMsg)
	s.pingMutex.Unlock()
}

func (s *Session) runSSHOutbound(ctx context.Context, tunnel io.ReadWriteCloser, tunnelID []byte) {
	buf := make([]byte, protocol.SSHDataChunkSize)
	for {
		n, err := tunnel.Read(buf)
		if n > 0 {
			chunk := append([]byte(nil), buf[:n]...)
			data := protocol.NewMessage(protocol.MessageTypeSSHData, tunnelID, map[uint64]any{0: chunk})

			// Each chunk's write is bounded, and the write itself is serialised
			// with heartbeats: a peer that stops draining the socket would
			// otherwise keep this goroutine inside the lock past the heartbeat
			// deadline, dropping the whole session because a terminal stopped
			// reading.
			writeCtx, cancel := context.WithTimeout(ctx, sshTunnelWriteTimeout)
			s.pingMutex.Lock()
			writeErr := s.conn.WriteMessage(writeCtx, data)
			s.pingMutex.Unlock()
			cancel()

			if writeErr != nil {
				s.closeSSHTunnel(ctx, tunnelID, "")
				return
			}
		}
		if err != nil {
			reason := ""
			if !errors.Is(err, io.EOF) {
				reason = err.Error()
			}

			s.closeSSHTunnel(ctx, tunnelID, reason)
			return
		}
	}
}
