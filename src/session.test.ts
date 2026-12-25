import { beforeEach, describe, expect, test, vi } from 'vitest'
import { canPlan, initialState, type Color, type Square, type State } from './rules'
import { Session, type Message, type Saved, type Settings } from './session'

const FAST: Settings = { turnMs: 200, freezeTurns: 25, cutoffMs: 200 }
const SLOW: Settings = { turnMs: 20_000, freezeTurns: 2, cutoffMs: 200 }
const WEEK_MS = 7 * 24 * 3600 * 1000

/** Two browsers with clocks that differ, and a network with delay, in virtual time. */
class World {
  time = 0
  delay: Record<Color, number> = { white: 50, black: 50 }
  /** Messages of this browser are lost. */
  mute: Record<Color, boolean> = { white: false, black: false }
  asleep: Record<Color, boolean> = { white: false, black: false }
  stored: Record<Color, Saved | null>
  sessions: Record<Color, Session>
  history: Record<Color, Map<number, { time: number, board: string }>> = { white: new Map(), black: new Map() }
  #mail: { due: number, to: Color, message: Message }[] = []

  constructor(settings: Settings, state: State = initialState()) {
    this.stored = { white: { settings, color: 'white', state, remainingMs: settings.turnMs, pending: [] }, black: null }
    this.sessions = { white: this.open('white'), black: this.open('black') }
  }

  open(color: Color): Session {
    const other = color === 'white' ? 'black' : 'white'
    const session = new Session({
      now: () => 1_000_000 + this.time + (color === 'white' ? 0 : 12_345),
      send: message => {
        if (!this.mute[color]) this.#mail.push({ due: this.time + this.delay[color], to: other, message: JSON.parse(JSON.stringify(message)) })
      },
      save: saved => {
        this.stored[color] = JSON.parse(JSON.stringify(saved))
        const { turn, pieces } = saved.state
        if (!this.history[color].has(turn)) this.history[color].set(turn, { time: this.time, board: JSON.stringify(pieces) })
      }
    }, this.stored[color])
    return session
  }

  run(ms: number, step = 10) {
    for (const end = this.time + ms; this.time < end;) {
      this.time += step
      for (const color of ['white', 'black'] as const) {
        if (this.asleep[color]) continue
        const due = this.#mail.filter(mail => mail.to === color && mail.due <= this.time)
        this.#mail = this.#mail.filter(mail => !due.includes(mail))
        for (const { message } of due) this.sessions[color].receive(message)
        this.sessions[color].tick()
      }
    }
  }

  connect() { this.white.connected(); this.black.connected(); this.run(1000) }
  disconnect() { this.#mail = []; this.white.disconnected(); this.black.disconnected() }
  start() { this.connect(); this.white.press(); this.black.press(); this.run(100) }

  get white() { return this.sessions.white }
  get black() { return this.sessions.black }
  get turns() { return [this.white.saved!.state.turn, this.black.saved!.state.turn] }

  expectSameHistory() {
    for (const [turn, { board }] of this.history.white) {
      const theirs = this.history.black.get(turn)
      if (theirs) expect(theirs.board, `turn ${turn}`).toBe(board)
    }
  }
}

const at = (session: Session, id: string) => session.saved!.state.pieces.find(piece => piece.id === id)?.at
const e2: Square = [4, 1], e4: Square = [4, 3], e3: Square = [4, 2]

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => { errors = vi.spyOn(console, 'error').mockClear() })

describe('start', () => {
  test('the second player gets the free color and the settings', () => {
    const world = new World(FAST)
    world.connect()
    expect(world.black.saved).toMatchObject({ color: 'black', settings: FAST })
    expect([world.white.phase, world.black.phase]).toEqual(['paused', 'paused'])
  })
  test('starts only when both are ready', () => {
    const world = new World(FAST)
    world.connect()
    world.white.press()
    world.run(3000)
    expect(world.turns).toEqual([0, 0])
    expect(world.black.peerReady).toBe(true)
    world.black.press()
    world.run(1000)
    expect(world.white.phase).toBe('running')
    expect(world.turns[0]).toBeGreaterThan(2)
  })
  test('two browsers with the same color or without the game do not start', () => {
    const world = new World(FAST)
    world.stored.black = world.stored.white
    world.sessions.black = world.open('black')
    world.connect()
    expect(world.white.problem).toBe('same color')
    const strangers = new World(FAST)
    strangers.stored.white = null
    strangers.sessions.white = strangers.open('white')
    strangers.connect()
    expect(strangers.white.problem).toBe('unknown game')
  })
})

describe('play', () => {
  test('plans move pieces on both boards, invalid ones are refused', () => {
    const world = new World(FAST)
    world.start()
    expect(world.white.plan('white13', e4)).toBe(true)
    expect(world.white.plan('white13', [4, 5])).toBe(false)
    expect(world.white.plan('black13', [4, 4])).toBe(false)
    expect(world.white.planOf(world.white.saved!.state.pieces[12]!)).toEqual(e4)
    world.run(1000)
    expect(at(world.white, 'white13')).toEqual(e4)
    expect(at(world.black, 'white13')).toEqual(e4)
  })
  test('a new plan replaces the old one, removing works while paused', () => {
    const world = new World(FAST)
    world.connect()
    world.white.plan('white13', e4)
    world.white.plan('white13', e3)
    world.white.plan('white12', [3, 3])
    world.white.plan('white12', null)
    world.white.press(); world.black.press()
    world.run(1000)
    expect(at(world.black, 'white13')).toEqual(e3)
    expect(at(world.black, 'white12')).toEqual([3, 1])
  })

  // Random plans, also with a cutoff longer than the turn, so that several commits are on their way.
  test.each([
    ['fast', FAST, 50, 50], ['uneven', FAST, 10, 180], ['slower than the cutoff', FAST, 300, 400],
    ['long cutoff', { ...FAST, turnMs: 100, cutoffMs: 700, freezeTurns: 3 }, 250, 30]
  ])('boards stay equal: %s', (_, settings, toBlack, toWhite) => {
    const world = new World(settings)
    world.delay = { white: toBlack, black: toWhite }
    world.start()
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 600; i++) {
      const session = world.sessions[random(2) ? 'white' : 'black']
      const own = session.saved!.state.pieces.filter(p => p.color === session.saved!.color)
      const piece = own[random(own.length)]
      const targets = Array.from({ length: 64 }, (_, i): Square => [i % 8, i >> 3]).filter(to => piece && canPlan(piece, to))
      if (piece) session.plan(piece.id, targets[random(targets.length)]!)
      world.run(50)
    }
    world.expectSameHistory()
    expect(errors).not.toHaveBeenCalled()
    expect(Math.min(...world.turns)).toBeGreaterThan(20)
    expect(world.white.saved!.state.pieces.length).toBeLessThan(32)
  })

  test('both see a turn at about the same time, also over an uneven line', () => {
    const world = new World(FAST)
    world.delay = { white: 20, black: 120 }
    world.start()
    world.run(5000)
    const { white, black } = world.history
    for (let turn = 5; turn < 20; turn++) expect(Math.abs(white.get(turn)!.time - black.get(turn)!.time)).toBeLessThanOrEqual(70)
    expect(world.white.latencyMs).toBeCloseTo(70, -1)
    expect(world.turns[0]).toBeGreaterThan(21)
  })
  test('a plan after the cutoff counts for the next turn', () => {
    const world = new World({ ...SLOW, cutoffMs: 1000 })
    world.start()
    while (world.white.msUntilTurn > 500 || world.white.msUntilTurn === 0) world.run(10)
    world.white.plan('white13', e4)
    world.run(1500)
    expect(world.turns).toEqual([1, 1])
    expect(at(world.white, 'white13')).toEqual(e2)
    world.run(20_000)
    expect(at(world.white, 'white13')).toEqual(e4)
  })
  test('ends with the king on both sides', () => {
    const state = initialState()
    const world = new World(FAST, { ...state, pieces: state.pieces.filter(p => p.num === 5 || p.id === 'white4').map(p => p.id === 'white4' ? { ...p, at: e2 } : p) })
    world.start()
    world.white.plan('white4', [4, 7])
    world.run(2000)
    expect([world.white.phase, world.black.phase]).toEqual(['over', 'over'])
    expect(world.black.saved!.state.result).toBe('white')
  })
})

describe('the button', () => {
  test('pauses both after the same turn, and both must press to go on', () => {
    const world = new World({ ...FAST, cutoffMs: 700 })
    world.start()
    world.run(2000)
    world.white.press()
    world.white.plan('white13', e4)
    world.run(2000)
    expect([world.white.phase, world.black.phase]).toEqual(['paused', 'paused'])
    const [turn] = world.turns
    expect(world.turns).toEqual([turn, turn])
    world.white.press()
    world.run(1000)
    expect(world.turns).toEqual([turn, turn])
    world.black.press()
    world.run(3000)
    expect(world.turns[0]).toBeGreaterThan(turn!)
    expect(at(world.black, 'white13')).toEqual(e4)
    world.expectSameHistory()
  })
  test('ends a long turn early when both are done', () => {
    const world = new World(SLOW)
    world.start()
    world.white.plan('white13', e4)
    world.white.press()
    world.run(1000)
    expect(world.black.peerDone).toBe(true)
    expect(world.turns).toEqual([0, 0])
    world.black.press()
    world.run(300)
    expect(world.turns).toEqual([1, 1])
    expect(at(world.black, 'white13')).toEqual(e4)
    world.run(10_000)
    expect(world.turns).toEqual([1, 1])
    world.run(11_000)
    expect(world.turns).toEqual([2, 2])
  })
  test('a new plan withdraws done, even if the other presses at the same moment', () => {
    const world = new World(SLOW)
    world.start()
    world.run(100)
    world.white.press()
    world.run(500)
    world.black.press()
    world.white.plan('white13', e4)
    world.run(1000)
    expect(world.turns).toEqual([0, 0])
    expect(world.white.done).toBe(false)
    world.white.press()
    world.run(300)
    expect(world.turns).toEqual([1, 1])
    expect(at(world.black, 'white13')).toEqual(e4)
  })
  test('works with turns of one week', () => {
    const world = new World({ ...SLOW, turnMs: WEEK_MS })
    world.start()
    world.run(3_600_000, 500)
    expect(world.turns).toEqual([0, 0])
    world.white.press(); world.black.press()
    world.run(1000)
    expect(world.turns).toEqual([1, 1])
  })
})

describe('lost contact', () => {
  test('the game pauses after two seconds and goes on when both are ready again', () => {
    const world = new World(FAST)
    world.start()
    world.run(2000)
    world.white.plan('white13', e4)
    world.mute = { white: true, black: true }
    world.run(5000)
    const turns = world.turns
    expect([world.white.phase, world.black.phase]).toEqual(['syncing', 'syncing'])
    world.run(60_000)
    expect(world.turns).toEqual(turns)
    world.mute = { white: false, black: false }
    world.run(3000)
    expect([world.white.phase, world.black.phase]).toEqual(['paused', 'paused'])
    world.white.press(); world.black.press()
    world.run(2000)
    expect(at(world.black, 'white13')).toEqual(e4)
    world.expectSameHistory()
  })
  test('a short stall only delays the game', () => {
    const world = new World(FAST)
    world.start()
    world.run(1000)
    world.delay = { white: 1200, black: 1200 }
    world.run(1000)
    world.delay = { white: 50, black: 50 }
    world.run(3000)
    expect([world.white.phase, world.black.phase]).toEqual(['running', 'running'])
    world.expectSameHistory()
  })
  test('if one browser is a turn ahead, its board counts', () => {
    const world = new World(FAST)
    world.start()
    world.run(2000)
    // Black still hears white, but not the other way round.
    world.mute.black = true
    world.white.plan('white13', e4)
    world.run(600)
    expect(world.turns[1]).toBeGreaterThan(world.turns[0]!)
    const ahead = world.black.saved!.state
    world.disconnect()
    world.mute.black = false
    world.connect()
    expect(world.white.saved!.state).toEqual(ahead)
    expect(world.black.saved!.state).toEqual(ahead)
    world.white.press(); world.black.press()
    world.run(1000)
    expect(at(world.white, 'white13')).toEqual(e4)
    expect(at(world.black, 'white13')).toEqual(e4)
  })
  test('a browser that was asleep does not play on alone', () => {
    const world = new World(FAST)
    world.start()
    world.run(2000)
    world.asleep.black = true
    world.run(60_000)
    const before = world.turns
    world.asleep.black = false
    world.run(3000)
    expect([world.white.phase, world.black.phase]).toEqual(['paused', 'paused'])
    expect(world.turns[0]).toBe(world.turns[1])
    expect(world.turns[0]! - Math.max(...before)).toBeLessThanOrEqual(1)
  })
  test('the game survives closing both browsers', () => {
    const world = new World(FAST)
    world.start()
    world.white.plan('white13', e4)
    world.run(2000)
    world.white.press()
    world.run(1000)
    world.white.plan('white12', [3, 3])
    const state = world.white.saved!.state
    world.disconnect()
    world.sessions = { white: world.open('white'), black: world.open('black') }
    world.run(WEEK_MS / 1000, 1000)
    world.connect()
    expect(world.white.saved!.state).toEqual(state)
    expect(world.black.saved!.color).toBe('black')
    world.white.press(); world.black.press()
    world.run(1000)
    expect(at(world.black, 'white12')).toEqual([3, 3])
  })
  test('somebody new can take over the free color', () => {
    const world = new World(FAST)
    world.start()
    world.run(2000)
    world.disconnect()
    world.stored.black = null
    world.sessions.black = world.open('black')
    world.connect()
    expect(world.black.saved!.color).toBe('black')
    expect(world.turns[1]).toBe(world.turns[0])
  })
  test('the paused clock of a long turn does not go back to the full time', () => {
    const world = new World(SLOW)
    world.start()
    world.run(15_000)
    world.disconnect()
    world.run(60_000)
    world.connect()
    world.white.press(); world.black.press()
    world.run(7000)
    expect(world.turns).toEqual([1, 1])
  })
})
