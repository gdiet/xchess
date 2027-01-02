// What the page of the game and the page of the bot have in common: saved games and the way into a game.

import { connect, type Connection } from './connection'
import { assessNetwork } from './network'
import type { Saved, Session } from './session'

// ---- Saved games ----

// Several tabs of the same browser can take part in the same game. Each one has a seat of its own to save the game.
const storageKey = (gameId: string, seat: number) => `xchess:${gameId}:${seat}`

export function load(gameId: string, seat: number): Saved | null {
  try { return JSON.parse(localStorage.getItem(storageKey(gameId, seat)) ?? 'null') } catch { return null }
}

export function store(gameId: string, seat: number, saved: Saved): void {
  try { localStorage.setItem(storageKey(gameId, seat), JSON.stringify(saved)) } catch (error) { console.warn(error) }
}

/** Reserves a seat for this tab. Waits a moment for the lock, because after reloading, the old page may still hold it. */
async function claim(gameId: string, seat: number, waitMs: number): Promise<boolean> {
  if (!navigator.locks) return true
  return new Promise(resolve => {
    navigator.locks.request(storageKey(gameId, seat), { signal: AbortSignal.timeout(waitMs) }, () => {
      resolve(true)
      return new Promise(() => {}) // Held until the page is closed.
    }).catch(() => resolve(false))
  })
}

/** Finds a seat, after reloading the same one as before. */
export async function findSeat(gameId: string): Promise<number> {
  const remembered = sessionStorage.getItem(`xchess:${gameId}`)
  const last = /^\d+$/.test(remembered ?? '') ? Number(remembered) : -1
  let seat = last
  if (last < 0 || !await claim(gameId, last, 1500)) {
    seat = 0
    while (seat === last || !await claim(gameId, seat, 200)) seat++
  }
  sessionStorage.setItem(`xchess:${gameId}`, String(seat))
  return seat
}

/** Every game has an id of this length. */
export const ID_LENGTH = 10

/** The game that a link leads to, or null if the link is not complete. Also accepts the id alone. */
export function gameIdOf(link: string): string | null {
  const id = link.trim().split('#').at(-1)!
  return id.length === ID_LENGTH && /^[a-z0-9]+$/.test(id) ? id : null
}

// ---- Texts ----

export function duration(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  const [d, h, m, s] = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : m ? `${m} min ${s} s` : `${s} s`
}

export const PROBLEMS = {
  'version': 'Some browsers have another version of xChess. Reload the page in all of them.',
  'unknown game': 'This game is not known here. It needs somebody who has played it.'
}

// ---- Connecting ----

const NETWORK = {
  good: 'good. Direct connections usually work, unless the network of the other side is difficult.',
  difficult: 'difficult. Direct connections only work if the network of the other side is more open.',
  bad: 'bad. The test servers do not answer, so direct connections probably only work within the same network.',
  unclear: 'unclear. Not all test servers answered, try again later.'
}

/** Estimates the own network each time the list is opened, because a phone may have changed its network since. */
function showNetwork(list: HTMLElement): void {
  const details = list.closest('details')!
  const item = list.appendChild(document.createElement('li'))
  const show = (text: string) => { item.textContent = `Own network (estimate): ${text}` }
  let running = false
  details.addEventListener('toggle', async () => {
    if (!details.open || running) return
    running = true
    show('checking ...')
    try {
      show(NETWORK[await assessNetwork()])
    } catch (error) {
      console.warn(error)
      show(NETWORK.unclear)
    } finally {
      running = false
    }
  })
}

export interface JoinOptions {
  /** Shows the steps of connecting. */
  readonly list: HTMLElement
  readonly onFull: (full: boolean) => void
  readonly onTick: () => void
}

/** Connects the session with the other browsers of the game and keeps it going. */
export function join(gameId: string, session: Session, { list, onFull, onTick }: JoinOptions): Connection {
  showNetwork(list)
  const steps = new Map<string, HTMLElement>()
  const connection = connect(gameId, {
    onJoin: peer => { onFull(false); session.connected(peer) },
    onLeave: peer => session.disconnected(peer),
    onMessage: (message, peer) => session.receive(message, peer),
    onFull: () => { onFull(true); setTimeout(check, 5000) },
    onStep: (step, state) => {
      if (!steps.has(step)) steps.set(step, list.appendChild(document.createElement('li')))
      steps.get(step)!.textContent = `${step}: ${state}`
    }
  })
  function check() { void connection.check() }

  // Mobile browsers pause pages in the background, which breaks connections.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
  addEventListener('online', check)
  setInterval(() => { if (session.silent) check() }, 3000)
  setInterval(() => { session.tick(); onTick() }, 20)
  return connection
}
