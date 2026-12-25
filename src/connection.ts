// Trystero introduces the two browsers to each other using public Nostr relays.
// Messages then travel directly between the browsers. This is the only code that
// knows how browsers find each other.

import {
  createUserIdentity, exportUserIdentity, getRelaySockets, importUserIdentity, joinRoom, setRelayConnectivity
} from 'trystero'
import type { Message } from './session'

export interface Handlers {
  readonly onJoin: () => void
  readonly onLeave: () => void
  readonly onMessage: (message: Message) => void
  /** Two other browsers are already connected. */
  readonly onFull: () => void
  /** Reports the state of each step of connecting, to find out where it fails. */
  readonly onStep: (step: string, state: string) => void
}

export interface Connection {
  readonly send: (message: Message) => void
  /** Checks whether the connection works, and connects again if not. */
  readonly check: () => Promise<void>
}

const IDENTITY = 'xchess:identity'

// With the same identity after reconnecting, the other browser does not mistake this one for a third.
async function identity() {
  const stored = sessionStorage.getItem(IDENTITY)
  if (stored) return importUserIdentity(JSON.parse(stored))
  const created = await createUserIdentity()
  sessionStorage.setItem(IDENTITY, JSON.stringify(exportUserIdentity(created)))
  return created
}

export function connect(gameId: string, { onJoin, onLeave, onMessage, onFull, onStep }: Handlers): Connection {
  let room: ReturnType<typeof joinRoom>
  let post: (data: string) => Promise<void>
  let queue = Promise.resolve()
  let checking = false
  const isConnected = () => Object.keys(room.getPeers()).length > 0

  function join() {
    onStep('Relay servers', 'connecting ...')
    onStep('Own public address', 'searching ...')
    onStep('Other browser', 'not found yet')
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
          onStep('Other browser', 'found')
          onStep('Direct connection', 'trying ...')
        }
        return super.setRemoteDescription(description)
      }
    }

    joined = room = joinRoom({ appId: 'github.com/gdiet/xchess', identity, maxUsers: 2, rtcPolyfill: ObservedConnection }, `game-${gameId}`)
    queue = Promise.resolve()
    const action = room.makeAction<string>('game')
    post = data => action.send(data)
    action.onMessage(data => { if (joined === room) onMessage(JSON.parse(data)) })
    room.onPeerJoin(() => {
      if (joined !== room) return
      onStep('Other browser', 'found')
      onStep('Direct connection', 'connected')
      onJoin()
    })
    room.onPeerLeave(() => {
      if (joined !== room || isConnected()) return
      onStep('Other browser', 'has left')
      onStep('Direct connection', 'closed')
      onLeave()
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
    const [peer] = Object.keys(room.getPeers())
    if (!peer) return false
    const timeout = new Promise<boolean>(resolve => setTimeout(resolve, 3000, false))
    return Promise.race([timeout, room.ping(peer).then(() => true, () => false)])
  }

  async function check() {
    if (checking) return
    checking = true
    try {
      if (await isAlive()) return
      onLeave()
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
    // Sends one message after the other, so that they arrive in order.
    send(message) {
      const data = JSON.stringify(message)
      const send = post
      queue = queue.then(() => send(data)).catch(error => console.warn(error))
    },
    check
  }
}
