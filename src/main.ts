import './style.css'
import { Board } from './board'
import { connect, type Connection } from './connection'
import { initialState, type Color } from './rules'
import { Session, type Saved, type Settings } from './session'

declare const __VERSION__: string

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const input = (id: string) => get<HTMLInputElement>(id)

// ---- Saved games, one per game and color ----

const storageKey = (gameId: string, color: Color) => `xchess:${gameId}:${color}`

function load(gameId: string, color: Color): Saved | null {
  try { return JSON.parse(localStorage.getItem(storageKey(gameId, color)) ?? 'null') } catch { return null }
}

function store(gameId: string, saved: Saved): void {
  try {
    localStorage.setItem(storageKey(gameId, saved.color), JSON.stringify(saved))
    sessionStorage.setItem(`xchess:${gameId}`, saved.color)
  } catch (error) { console.warn(error) }
}

/**
 * Reserves a color of a game for this tab. So a second tab in the same browser becomes the opponent.
 * Waits a moment for the lock, because after reloading, the old page may still hold it.
 */
async function claim(gameId: string, color: Color, waitMs: number): Promise<boolean> {
  if (!navigator.locks) return true
  return new Promise(resolve => {
    navigator.locks.request(storageKey(gameId, color), { signal: AbortSignal.timeout(waitMs) }, () => {
      resolve(true)
      return new Promise(() => {}) // Held until the page is closed.
    }).catch(() => resolve(false))
  })
}

async function findSaved(gameId: string): Promise<Saved | null> {
  const last = sessionStorage.getItem(`xchess:${gameId}`)
  for (const color of last === 'black' ? ['black', 'white'] as const : ['white', 'black'] as const) {
    const saved = load(gameId, color)
    if (saved && await claim(gameId, color, color === last ? 1500 : 200)) return saved
  }
  return null
}

// ---- Creating a game ----

function showCreate(): void {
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
  get('slow').onclick = () => fill(20, 1000, 2, 200)
  fill(200, 1, 25, 200)

  const turnMs = () => Math.round(input('turn').valueAsNumber * Number(get<HTMLSelectElement>('unit').value))
  get('settings').oninput = () => {
    const valid = turnMs() >= 100 && turnMs() <= 7 * 24 * 3600 * 1000
    input('turn').setCustomValidity(valid ? '' : 'A turn takes at least 100 milliseconds and at most 7 days.')
  }
  get('settings').onsubmit = event => {
    event.preventDefault()
    const color = document.querySelector<HTMLInputElement>('input[name=color]:checked')!.value as Color
    const settings: Settings = {
      turnMs: turnMs(), freezeTurns: input('freeze').valueAsNumber, cutoffMs: input('cutoff').valueAsNumber
    }
    const gameId = [...crypto.getRandomValues(new Uint8Array(10))].map(byte => (byte % 36).toString(36)).join('')
    store(gameId, { settings, color, state: initialState(), remainingMs: settings.turnMs, pending: [] })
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
  'version': 'The two browsers have different versions of xChess. Reload the page in both.',
  'unknown game': 'This game is not known here. It needs a player who has it.',
  'same color': 'Both browsers have the same color in this game. Open the link in only one of them.'
}

async function showGame(gameId: string): Promise<void> {
  get('game').hidden = false
  const button = get<HTMLButtonElement>('button')
  let connection: Connection | null = null
  let full = false
  let claimed = false

  const saved = await findSaved(gameId)
  claimed = saved !== null
  const session = new Session({
    now: () => Date.now(),
    send: message => connection?.send(message),
    save: saved => {
      if (!claimed) { claimed = true; void claim(gameId, saved.color, 200) }
      store(gameId, saved)
    }
  }, saved)

  const board = new Board(get('board'), (piece, to) => { session.plan(piece, to); render() })
  button.onclick = () => {
    if (session.phase === 'over') location.href = './'
    else session.press()
    render()
  }

  // The link for the other player.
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
    const { saved, phase } = session
    if (session.problem) return { status: PROBLEMS[session.problem] }
    if (saved?.state.result) {
      const { result } = saved.state
      return { status: result === 'draw' ? 'A draw: both kings are captured.' : result === saved.color ? 'You win!' : 'You lose.', button: 'New game' }
    }
    if (phase === 'syncing') return { status: 'Connecting to the other player ...' }
    if (phase === 'alone') {
      if (full) return { status: 'Two players are already connected in this game.' }
      if (!saved) return { status: 'Looking for the other player ...', detail: 'The other player must have the game open.' }
      return saved.state.turn > 0
        ? { status: 'Paused, the other player is away.', detail: 'The game goes on with the same link.' }
        : { status: 'Waiting for the other player.', detail: 'Send this link and keep this page open.' }
    }
    if (phase === 'paused') {
      const what = saved!.state.turn > 0 ? 'Paused.' : 'Both players are here.'
      return session.ready
        ? { status: what, detail: 'Waiting until the other player is ready, too.', button: 'Ready' }
        : { status: what, detail: session.peerReady ? 'The other player is ready.' : 'It goes on when both are ready.', button: 'Ready' }
    }
    const wait = session.msUntilTurn
    if (!session.isLongTurn) return { status: session.pausing ? 'Pausing ...' : 'Playing', button: 'Pause' }
    return {
      status: wait > 0 ? `Next turn in ${duration(wait)}` : 'Waiting for the other browser ...',
      detail: session.done ? 'Waiting until the other player is ready, too.' : session.peerDone ? 'The other player is ready.' : 'Press Ready when you have finished planning.',
      button: 'Ready'
    }
  }

  let shown = ''
  function render(): void {
    const { saved } = session
    const text = texts()
    const latency = session.latencyMs === null ? '' : `Delay between the browsers: about ${Math.max(10, Math.round(session.latencyMs / 10) * 10)} ms`
    const key = JSON.stringify([text, latency, saved?.state.turn, saved?.pending, session.ready, session.done, session.pausing, session.phase])
    if (key === shown) return
    shown = key
    get('status').textContent = `${saved ? `${saved.color === 'white' ? 'White' : 'Black'} · ` : ''}${text.status}`
    get('detail').textContent = text.detail ?? latency
    button.hidden = !text.button
    button.textContent = text.button ?? ''
    button.disabled = session.phase === 'running' ? session.done || session.pausing : session.phase === 'paused' && session.ready
    get('invite').hidden = !(session.phase === 'alone' && saved && !saved.state.result)
    if (saved) board.show({ state: saved.state, color: saved.color, freezeTurns: saved.settings.freezeTurns, planOf: piece => session.planOf(piece) })
  }

  const steps = new Map<string, HTMLElement>()
  connection = connect(gameId, {
    onJoin: () => { full = false; session.connected() },
    onLeave: () => session.disconnected(),
    onMessage: message => session.receive(message),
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
  setInterval(() => { if (session.linked && session.silent) check() }, 3000)
  setInterval(() => { session.tick(); render() }, 20)
  render()
}

addEventListener('hashchange', () => location.reload())
const gameId = location.hash.slice(1)
if (/^[a-z0-9]{4,40}$/.test(gameId)) void showGame(gameId)
else showCreate()
