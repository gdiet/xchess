// Trystero introduces the browsers to each other using public Nostr relays.
// Messages then travel directly between the browsers. This is the only code that
// knows how browsers find each other.

import {
  createUserIdentity, exportUserIdentity, getRelaySockets, importUserIdentity, joinRoom, setRelayConnectivity
} from 'trystero'
import type { Message } from './session'

export interface Handlers {
  readonly onJoin: (peer: string) => void
  readonly onLeave: (peer: string) => void
  readonly onMessage: (message: Message, peer: string) => void
  /** There is no room for this browser, MAX_BROWSERS are already connected. */
  readonly onFull: () => void
  /** Reports the state of each step of connecting, to find out where it fails. */
  readonly onStep: (step: string, state: string) => void
}

export interface Connection {
  readonly send: (message: Message, peer: string) => void
  /** Checks whether any connection works, and connects again if not. */
  readonly check: () => Promise<void>
}

/** Each browser is connected with all others, so there can not be many. */
export const MAX_BROWSERS = 10

const IDENTITY = 'xchess:identity'

// With the same identity after reconnecting, the other browsers do not mistake this one for another one.
async function identity() {
  const stored = sessionStorage.getItem(IDENTITY)
  if (stored) return importUserIdentity(JSON.parse(stored))
  const created = await createUserIdentity()
  sessionStorage.setItem(IDENTITY, JSON.stringify(exportUserIdentity(created)))
  return created
}

export function connect(gameId: string, { onJoin, onLeave, onMessage, onFull, onStep }: Handlers): Connection {
  let room: ReturnType<typeof joinRoom>
  let post: (data: string, peer: string) => Promise<void>
  const queues = new Map<string, Promise<void>>()
  let checking = false
  const peers = () => Object.keys(room.getPeers())
  const isConnected = () => peers().length > 0
  const showCount = () => onStep('Other browsers', isConnected() ? `${peers().length} connected` : 'none connected')

  function join() {
    onStep('Relay servers', 'connecting ...')
    onStep('Own public address', 'searching ...')
    onStep('Other browsers', 'not found yet')
    onStep('Direct connection', 'not started')
    let joined: typeof room | undefined

    // Trystero creates its connections with this class, so the steps can be observed here.
    class ObservedConnection extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        super(config)
        this.addEventListener('icecandidate', ({ candidate }) => {
          if (candidate?.candidate.includes(' typ srflx')) onStep('Own public address', 'found')
        })
        this.addEventListener('iceconnectionstatechange', () => {
          if (joined === room && this.remoteDescription && !isConnected()) onStep('Direct connection', this.iceConnectionState)
        })
      }
      override setRemoteDescription(description: RTCSessionDescriptionInit) {
        if (joined === room && !isConnected()) {
          onStep('Other browsers', 'found')
          onStep('Direct connection', 'trying ...')
        }
        return super.setRemoteDescription(description)
      }
    }

    joined = room = joinRoom({ appId: 'github.com/gdiet/xchess', identity, maxUsers: MAX_BROWSERS, rtcPolyfill: ObservedConnection }, `game-${gameId}`)
    queues.clear()
    const action = room.makeAction<string>('game')
    post = (data, peer) => action.send(data, { target: peer })
    action.onMessage((data, { peerId }) => { if (joined === room) onMessage(JSON.parse(data), peerId) })
    room.onPeerJoin(({ peerId }) => {
      if (joined !== room) return
      showCount()
      onStep('Direct connection', 'connected')
      queues.delete(peerId)
      onJoin(peerId)
    })
    room.onPeerLeave(({ peerId }) => {
      if (joined !== room) return
      showCount()
      if (!isConnected()) onStep('Direct connection', 'closed')
      queues.delete(peerId)
      onLeave(peerId)
    })
    room.onError(error => {
      if (joined !== room) return
      console.warn(error)
      if (error.code === 'room-full') {
        if (!isConnected()) onFull()
      } else if (error.code === 'peer-connect-failed') {
        // After a reconnect, an older attempt can still fail while the new connection works.
        if (!isConnected()) onStep('Direct connection', 'failed, probably blocked by one of the networks')
      } else onStep('Last error', `${error.code}: ${error.message}`)
    })
  }

  async function isAlive() {
    const timeout = new Promise<boolean>(resolve => setTimeout(resolve, 3000, false))
    const answers = peers().map(async peer => { await room.ping(peer); return true })
    return Promise.race([timeout, Promise.any(answers).catch(() => false)])
  }

  async function check() {
    if (checking) return
    checking = true
    try {
      if (await isAlive()) return
      for (const peer of peers()) onLeave(peer)
      await room.leave()
      // Sockets may look open but be dead after a pause, so open new ones.
      setRelayConnectivity('offline')
      setRelayConnectivity('auto')
      join()
    } finally {
      checking = false
    }
  }

  join()
  setInterval(() => {
    const sockets = Object.values(getRelaySockets())
    const open = sockets.filter(socket => socket.readyState === WebSocket.OPEN).length
    onStep('Relay servers', `${open} of ${sockets.length} reached`)
  }, 1000)

  return {
    // Sends one message after the other to the same browser, so that they arrive in order.
    // A slow connection to one browser does not hold up the others.
    send(message, peer) {
      const data = JSON.stringify(message)
      const send = post
      queues.set(peer, (queues.get(peer) ?? Promise.resolve()).then(() => send(data, peer)).catch(error => console.warn(error)))
    },
    check
  }
}
