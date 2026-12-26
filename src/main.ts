import './style.css'
import { Board } from './board'
import { connect, MAX_BROWSERS, type Connection } from './connection'
import { initialState } from './rules'
import { Session, type Saved, type Settings, type Side } from './session'

declare const __VERSION__: string

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => get<HTMLInputElement>(id)

// ---- Saved games ----

// Several tabs of the same browser can take part in the same game. Each one has a seat of its own to save the game.
const storageKey = (gameId: string, seat: number) => `xchess:${gameId}:${seat}`

function load(gameId: string, seat: number): Saved | null {
  try { return JSON.parse(localStorage.getItem(storageKey(gameId, seat)) ?? 'null') } catch { return null }
}

function store(gameId: string, seat: number, saved: Saved): void {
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
async function findSeat(gameId: string): Promise<number> {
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
const ID_LENGTH = 10

// ---- Creating a game ----

function showCreate(badLink: boolean): void {
  get('bad-link').hidden = !badLink
  const fill = (turn: number, unit: number, freeze: number, cutoff: number) => {
    input('turn').value = String(turn)
    get<HTMLSelectElement>('unit').value = String(unit)
    input('freeze').value = String(freeze)
    input('cutoff').value = String(cutoff)
    input('turn').setCustomValidity('')
  }
  get('create').hidden = false
  get('version').textContent = __VERSION__
  get('fast').onclick = () => fill(200, 1, 25, 200)
  get('slow').onclick = () => fill(20, 1000, 1, 200)
  fill(200, 1, 25, 200)

  const turnMs = () => Math.round(input('turn').valueAsNumber * Number(get<HTMLSelectElement>('unit').value))
  get('settings').oninput = () => {
    const valid = turnMs() >= 100 && turnMs() <= 7 * 24 * 3600 * 1000
    input('turn').setCustomValidity(valid ? '' : 'A turn takes at least 100 milliseconds and at most 7 days.')
  }
  get('settings').onsubmit = event => {
    event.preventDefault()
    const settings: Settings = {
      turnMs: turnMs(), freezeTurns: input('freeze').valueAsNumber, cutoffMs: input('cutoff').valueAsNumber
    }
    const gameId = [...crypto.getRandomValues(new Uint8Array(ID_LENGTH))].map(byte => (byte % 36).toString(36)).join('')
    store(gameId, 0, { settings, side: null, state: initialState(), remainingMs: settings.turnMs, pending: [] })
    location.hash = gameId // Reloads the page, see below.
  }
}

// ---- Playing ----

function duration(ms: number): string {
  const seconds = Math.ceil(ms / 1000)
  const [d, h, m, s] = [Math.floor(seconds / 86400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60]
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : m ? `${m} min ${s} s` : `${s} s`
}

const PROBLEMS = {
  'version': 'Some browsers have another version of xChess. Reload the page in all of them.',
  'unknown game': 'This game is not known here. It needs somebody who has played it.'
}

const SIDES: readonly { id: string, side: Side, name: string }[] = [
  { id: 'white', side: 'white', name: 'White' }, { id: 'black', side: 'black', name: 'Black' }, { id: 'watch', side: null, name: 'Watch' }
]

async function showGame(gameId: string): Promise<void> {
  get('game').hidden = false
  const button = get<HTMLButtonElement>('button')
  let connection: Connection | null = null
  let full = false

  const seat = await findSeat(gameId)
  const session = new Session({
    now: () => Date.now(),
    send: (message, peer) => connection?.send(message, peer),
    save: saved => store(gameId, seat, saved)
  }, load(gameId, seat))
  /** Who has not chosen yet is treated like somebody who watches. */
  let chosen = session.side !== null

  const board = new Board(get('board'), (piece, to) => { session.plan(piece, to); render() })
  button.onclick = () => {
    if (session.phase === 'over') location.href = './'
    else session.press()
    render()
  }
  for (const { id, side } of SIDES) {
    get(id).onclick = () => {
      if (session.choose(side)) chosen = true
      render()
    }
  }
  input('plans').onchange = () => render()

  const how = get<HTMLDialogElement>('how')
  const rules = get('rules').cloneNode(true) as HTMLElement
  rules.removeAttribute('id')
  get('how-title').after(rules)
  get('help').onclick = () => how.showModal()
  get('how-close').onclick = () => how.close()
  how.onclick = event => { if (event.target === how) how.close() } // Beside the text.

  // Players leave a game that has started only with a second tap. A dialog would stop the page and so the game.
  let leaving = 0
  get('new').onclick = event => {
    if (leaving || !session.side || !session.saved?.state.turn) return
    event.preventDefault()
    get('new').textContent = 'Tap again to leave this game'
    leaving = setTimeout(() => { leaving = 0; get('new').textContent = 'New game' }, 3000)
  }

  // The link for the others.
  input('link').value = location.href
  input('link').onfocus = () => input('link').select()
  const canShare = typeof navigator.share === 'function'
  get('share').textContent = canShare ? 'Send link' : 'Copy link'
  get('share').onclick = async () => {
    try {
      if (canShare) return await navigator.share({ title: 'xChess', url: location.href })
      await navigator.clipboard.writeText(location.href)
      get('share').textContent = 'Copied'
    } catch { input('link').select() }
  }

  function texts(): { status: string, detail?: string, button?: string } {
    const { saved, phase, side } = session
    if (session.problem) return { status: PROBLEMS[session.problem] }
    if (saved?.state.result) {
      const { result } = saved.state
      const winner = result === 'white' ? 'White wins.' : 'Black wins.'
      const status = result === 'draw' ? 'A draw: both kings are captured.' : !side ? winner : result === side ? 'You win!' : 'You lose.'
      return { status, button: 'New game' }
    }
    if (full && phase === 'alone') return { status: `This game is full, ${MAX_BROWSERS} browsers are already connected.` }
    if (phase === 'syncing') return { status: 'Loading the game ...' }
    if (!saved) return { status: 'Looking for the others ...' }
    if (!chosen) return { status: 'Choose White, Black, or Watch.', detail: phase === 'alone' ? 'Send the link to the others and keep this page open.' : undefined }
    const started = saved.state.turn > 0
    if (phase === 'alone') {
      return started
        ? { status: 'Paused, nobody else is here.', detail: 'The game goes on with the same link.' }
        : { status: 'Waiting for the others.', detail: 'Send them the link and keep this page open.' }
    }
    if (phase === 'waiting') {
      const missing = [session.count('white') === 0 && 'White', session.count('black') === 0 && 'Black'].filter(name => name)
      return { status: `${started ? 'Paused. ' : ''}${missing.join(' and ')} ${missing.length > 1 ? 'have' : 'has'} no player.`, detail: 'Each color needs at least one.' }
    }
    const readyCount = `${session.readyCount} of ${session.playerCount} players are ready.`
    if (phase === 'paused') {
      return {
        status: started ? 'Paused.' : 'Everybody ready?',
        detail: session.split ? 'Some browsers have no direct connection to each other yet.' : readyCount,
        button: side ? 'Ready' : undefined
      }
    }
    if (!session.isLongTurn) return { status: 'Playing', button: side ? 'Pause' : undefined }
    const wait = session.msUntilTurn
    return {
      status: wait > 0 ? `Next turn in ${duration(wait)}` : 'Waiting for the other browsers ...',
      detail: side ? readyCount : undefined,
      button: side ? 'Ready' : undefined
    }
  }

  let shown = ''
  function render(): void {
    const { saved, side, phase } = session
    const text = texts()
    const latency = session.latencyMs === null ? '' : `Slowest connection: about ${Math.max(10, Math.round(session.latencyMs / 10) * 10)} ms`
    const counts = SIDES.map(({ side }) => session.count(side))
    const showPlans = input('plans').checked
    const key = JSON.stringify([text, latency, saved?.state.turn, saved?.pending, session.ready, session.done, phase, side, chosen, counts, showPlans])
    if (key === shown) return
    shown = key
    get('status').textContent = `${side === 'white' ? 'White · ' : side === 'black' ? 'Black · ' : chosen ? 'Watching · ' : ''}${text.status}`
    get('detail').textContent = text.detail ?? latency
    // The button keeps its place, even if there is nothing to press.
    button.textContent = text.button ?? (phase === 'running' && !session.isLongTurn ? 'Pause' : 'Ready')
    button.disabled = !text.button || session.ready || session.done
    SIDES.forEach(({ id, side: choice, name }, i) => {
      const element = get<HTMLButtonElement>(id)
      element.textContent = `${name} · ${counts[i]}`
      element.setAttribute('aria-pressed', String(chosen && side === choice))
      element.disabled = phase === 'over' || (phase === 'running' && side !== null)
    })
    get('new').hidden = phase === 'over' // Then the large button does the same.
    // Without the game there is nothing to show or to choose yet.
    get('board').hidden = get('sides').hidden = !saved
    get('no-board').hidden = saved !== null || full || session.problem !== null
    get('invite').hidden = !saved || phase === 'running' || phase === 'over'
    get('show-plans').hidden = !saved || !chosen || side !== null || phase === 'over'
    if (saved) {
      board.show({
        state: saved.state, color: side, freezeTurns: saved.settings.freezeTurns,
        planOf: piece => piece.color === side || (chosen && side === null && showPlans) ? session.planOf(piece) : null
      })
    }
  }

  const steps = new Map<string, HTMLElement>()
  connection = connect(gameId, {
    onJoin: peer => { full = false; session.connected(peer) },
    onLeave: peer => session.disconnected(peer),
    onMessage: (message, peer) => session.receive(message, peer),
    onFull: () => { full = true; setTimeout(check, 5000) },
    onStep: (step, state) => {
      if (!steps.has(step)) steps.set(step, get('steps').appendChild(document.createElement('li')))
      steps.get(step)!.textContent = `${step}: ${state}`
    }
  })
  function check() { void connection!.check() }

  // Mobile browsers pause pages in the background, which breaks connections.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
  addEventListener('online', check)
  setInterval(() => { if (session.silent) check() }, 3000)
  setInterval(() => { session.tick(); render() }, 20)
  render()
}

addEventListener('hashchange', () => location.reload())
const gameId = location.hash.slice(1)
if (gameId.length === ID_LENGTH && /^[a-z0-9]+$/.test(gameId)) void showGame(gameId)
else showCreate(gameId !== '')
