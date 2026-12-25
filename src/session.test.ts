import { beforeEach, describe, expect, test, vi } from 'vitest'
import { canPlan, initialState, type Square, type State } from './rules'
import { Session, type Message, type Saved, type Settings } from './session'

const FAST: Settings = { turnMs: 200, freezeTurns: 25, cutoffMs: 200 }
const SLOW: Settings = { turnMs: 20_000, freezeTurns: 1, cutoffMs: 200 }
const WEEK_MS = 7 * 24 * 3600 * 1000

type Kind = Message['type']

/** Several browsers with clocks that differ, and a network with delay, in virtual time. */
class World {
  time = 0
  /** Time a message takes from the first browser to the second one. */
  delay = (_from: string, _to: string): number => 50
  /** Messages for which this is true are lost. */
  lost = (_from: string, _to: string): boolean => false
  asleep = new Set<string>()
  stored: Record<string, Saved | null> = {}
  sessions: Record<string, Session> = {}
  history: Record<string, Map<number, { time: number, board: string }>> = {}
  sent: { from: string, to: string, type: Kind }[] = []
  #links = new Set<string>()
  #mail: { due: number, from: string, to: string, message: Message }[] = []

  constructor(settings: Settings, names: readonly string[] = ['white', 'black'], state: State = initialState()) {
    this.stored[names[0]!] = { settings, side: null, state, remainingMs: settings.turnMs, pending: [] }
    for (const name of names) this.open(name)
  }

  /** Opens the page. The name tells the side: white..., black..., or somebody who only watches. */
  open(name: string): Session {
    const clock = 1_000_000 + 12_345 * Object.keys(this.history).length
    this.history[name] ??= new Map()
    return this.sessions[name] = new Session({
      now: () => clock + this.time,
      send: (message, to) => {
        this.sent.push({ from: name, to, type: message.type })
        if (!this.lost(name, to)) this.#mail.push({ due: this.time + this.delay(name, to), from: name, to, message: JSON.parse(JSON.stringify(message)) })
      },
      save: saved => {
        this.stored[name] = JSON.parse(JSON.stringify(saved))
        const { turn, pieces } = saved.state
        if (!this.history[name]!.has(turn)) this.history[name]!.set(turn, { time: this.time, board: JSON.stringify(pieces) })
      }
    }, this.stored[name] ?? null)
  }

  run(ms: number, step = 10) {
    for (const end = this.time + ms; this.time < end;) {
      this.time += step
      for (const [name, session] of Object.entries(this.sessions)) {
        if (this.asleep.has(name)) continue
        const due = this.#mail.filter(mail => mail.to === name && mail.due <= this.time)
        if (due.length > 0) this.#mail = this.#mail.filter(mail => !due.includes(mail))
        for (const { from, message } of due) session.receive(message, from)
        session.tick()
      }
    }
  }

  link(a: string, b: string) {
    const link = [a, b].sort().join()
    if (a === b || this.#links.has(link)) return
    this.#links.add(link)
    this.sessions[a]!.connected(b)
    this.sessions[b]!.connected(a)
  }
  /** Connects these browsers with all others, and they take their sides. */
  connect(...names: string[]) {
    if (names.length === 0) names = Object.keys(this.sessions)
    for (const a of names) for (const b of Object.keys(this.sessions)) this.link(a, b)
    this.run(200)
    for (const name of names) this.sessions[name]!.choose(name.startsWith('white') ? 'white' : name.startsWith('black') ? 'black' : null)
    this.run(1000)
  }
  /** The connection breaks, and both sides notice it. */
  cut(...names: string[]) {
    for (const link of this.#links) {
      const [a, b] = link.split(',') as [string, string]
      if (!names.includes(a) && !names.includes(b)) continue
      this.#links.delete(link)
      this.#mail = this.#mail.filter(({ from, to }) => [from, to].sort().join() !== link)
      this.sessions[a]?.disconnected(b)
      this.sessions[b]?.disconnected(a)
    }
  }
  /** Closes the page. */
  close(name: string) { this.cut(name); delete this.sessions[name] }
  press(...names: string[]) { for (const name of names) this.sessions[name]!.press() }
  pressAll() { this.press(...Object.keys(this.sessions)) }
  start() { this.connect(); this.pressAll(); this.run(100) }

  get white() { return this.sessions.white! }
  get black() { return this.sessions.black! }
  get turns() { return Object.values(this.sessions).map(session => session.saved!.state.turn) }
  get phases() { return Object.values(this.sessions).map(session => session.phase) }

  expectSameHistory() {
    const boards = new Map<number, string>()
    for (const [name, history] of Object.entries(this.history)) {
      for (const [turn, { board }] of history) {
        if (!boards.has(turn)) boards.set(turn, board)
        expect(board, `${name}, turn ${turn}`).toBe(boards.get(turn))
      }
    }
  }
}

const at = (session: Session, id: string) => session.saved!.state.pieces.find(piece => piece.id === id)?.at
const planOf = (session: Session, id: string) => session.planOf(session.saved!.state.pieces.find(piece => piece.id === id)!)
const e2: Square = [4, 1], e4: Square = [4, 3], e3: Square = [4, 2]
const TEAMS = ['white', 'white2', 'black', 'black2', 'watcher']

function randomPlans(world: World, count: number, each: (i: number) => void = () => {}, seed = 7) {
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  for (let i = 0; i < count; i++) {
    const players = Object.values(world.sessions).filter(session => session.side)
    const session = players[random(players.length)]!
    const own = session.saved!.state.pieces.filter(p => p.color === session.side)
    const piece = own[random(own.length)]
    const targets = Array.from({ length: 64 }, (_, i): Square => [i % 8, i >> 3]).filter(to => piece && canPlan(piece, to))
    if (piece) session.plan(piece.id, targets[random(targets.length)]!)
    each(i)
    world.run(50)
  }
}

let errors: ReturnType<typeof vi.spyOn>
beforeEach(() => { errors = vi.spyOn(console, 'error').mockClear() })

describe('start', () => {
  test('everybody gets the board and the settings, and there are no sides before somebody chooses', () => {
    const world = new World(FAST, TEAMS)
    for (const a of TEAMS) for (const b of TEAMS) world.link(a, b)
    world.run(1000)
    expect(world.phases).toEqual(Array(5).fill('waiting'))
    expect(world.sessions.black2!.saved).toMatchObject({ side: null, settings: FAST })
    world.connect()
    expect(world.phases).toEqual(Array(5).fill('paused'))
    expect(world.sessions.watcher!.count('white')).toBe(2)
    expect(world.sessions.black2!.count(null)).toBe(1)
  })
  test('starts only when all players are ready, watchers do not count', () => {
    const world = new World(FAST, TEAMS)
    world.connect()
    world.press('white', 'black', 'black2', 'watcher')
    world.run(3000)
    expect(world.turns).toEqual([0, 0, 0, 0, 0])
    expect(world.sessions.white2!.readyCount).toBe(3)
    world.press('white2')
    world.run(1000)
    expect(world.phases).toEqual(Array(5).fill('running'))
    expect(Math.min(...world.turns)).toBeGreaterThan(2)
  })
  test('does not start with one color only', () => {
    const world = new World(FAST, ['white', 'white2'])
    world.connect()
    world.pressAll()
    world.run(1000)
    expect(world.phases).toEqual(['waiting', 'waiting'])
    expect(world.white.ready).toBe(false)
  })
  test('who joins before the start must be ready, too', () => {
    const world = new World(FAST, ['white', 'black'])
    world.connect()
    world.press('white')
    world.open('black2')
    world.connect('black2')
    world.press('black')
    world.run(1000)
    expect(world.turns).toEqual([0, 0, 0])
    world.press('black2')
    world.run(1000)
    expect(world.phases).toEqual(Array(3).fill('running'))
  })
  test('starts although the players hear of each other at different times', () => {
    const world = new World({ ...FAST, cutoffMs: 700 }, TEAMS)
    world.delay = (from, to) => from === 'white2' && to === 'black2' ? 600 : 20
    world.start()
    world.run(3000)
    expect(world.phases).toEqual(Array(5).fill('running'))
    expect(Math.min(...world.turns)).toBeGreaterThan(3)
  })
  test('problems: nobody knows the game, or another version', () => {
    const strangers = new World(FAST)
    strangers.stored.white = null
    strangers.open('white')
    strangers.connect()
    expect(strangers.white.problem).toBe('unknown game')
    const world = new World(FAST)
    world.connect()
    world.white.receive({ type: 'hello', version: 2 } as unknown as Message, 'black')
    expect(world.white.problem).toBe('version')
  })
})

describe('play', () => {
  test('plans move pieces on both boards, invalid ones are refused', () => {
    const world = new World(FAST)
    world.start()
    expect(world.white.plan('white13', e4)).toBe(true)
    expect(world.white.plan('white13', [4, 5])).toBe(false)
    expect(world.white.plan('black13', [4, 4])).toBe(false)
    expect(planOf(world.white, 'white13')).toEqual(e4)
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
    world.press('white', 'black')
    world.run(1000)
    expect(at(world.black, 'white13')).toEqual(e3)
    expect(at(world.black, 'white12')).toEqual([3, 1])
  })

  // Random plans, also with a cutoff longer than the turn, so that several commits are on their way.
  test.each([
    ['fast', FAST, 50, 50, ['white', 'black']], ['uneven', FAST, 10, 180, ['white', 'black']],
    ['slower than the cutoff', FAST, 300, 400, ['white', 'black']],
    ['long cutoff', { ...FAST, turnMs: 100, cutoffMs: 700, freezeTurns: 3 }, 250, 30, ['white', 'black']],
    ['teams', FAST, 50, 90, TEAMS], ['teams with a slow line', FAST, 20, 300, TEAMS],
    ['teams with a long cutoff', { ...FAST, turnMs: 100, cutoffMs: 700, freezeTurns: 3 }, 250, 30, TEAMS]
  ])('boards stay equal: %s', (_, settings, fromFirst, fromOthers, names) => {
    const world = new World(settings, names)
    world.delay = from => from === 'white' ? fromFirst : fromOthers
    world.start()
    randomPlans(world, 600)
    world.expectSameHistory()
    expect(errors).not.toHaveBeenCalled()
    expect(Math.min(...world.turns)).toBeGreaterThan(20)
    expect(world.white.saved!.state.pieces.length).toBeLessThan(32)
  })

  test('both see a turn at about the same time, also over an uneven line', () => {
    const world = new World(FAST)
    world.delay = from => from === 'white' ? 20 : 120
    world.start()
    world.run(5000)
    const { white, black } = world.history as Record<'white' | 'black', Map<number, { time: number }>>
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
    const world = new World(FAST, ['white', 'black'], { ...state, pieces: state.pieces.filter(p => p.num === 5 || p.id === 'white4').map(p => p.id === 'white4' ? { ...p, at: e2 } : p) })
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
    expect(world.black.readyCount).toBe(1)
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
    world.press('white', 'black')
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
    world.lost = () => true
    world.run(5000)
    const turns = world.turns
    expect([world.white.phase, world.black.phase]).toEqual(['alone', 'alone'])
    world.run(60_000)
    expect(world.turns).toEqual(turns)
    world.lost = () => false
    world.run(3000)
    expect([world.white.phase, world.black.phase]).toEqual(['paused', 'paused'])
    world.press('white', 'black')
    world.run(2000)
    expect(at(world.black, 'white13')).toEqual(e4)
    world.expectSameHistory()
  })
  test('a short stall only delays the game', () => {
    const world = new World(FAST)
    world.start()
    world.run(1000)
    world.delay = () => 1200
    world.run(1000)
    world.delay = () => 50
    world.run(3000)
    expect([world.white.phase, world.black.phase]).toEqual(['running', 'running'])
    world.expectSameHistory()
  })
  test('if one browser is a turn ahead, its board counts', () => {
    const world = new World(FAST)
    world.start()
    world.run(2000)
    // Black still hears white, but not the other way round.
    world.lost = from => from === 'black'
    world.white.plan('white13', e4)
    world.run(600)
    expect(world.turns[1]).toBeGreaterThan(world.turns[0]!)
    const ahead = world.black.saved!.state
    world.cut('white')
    world.lost = () => false
    world.connect()
    expect(world.white.saved!.state).toEqual(ahead)
    expect(world.black.saved!.state).toEqual(ahead)
    world.press('white', 'black')
    world.run(1000)
    expect(at(world.white, 'white13')).toEqual(e4)
    expect(at(world.black, 'white13')).toEqual(e4)
  })
  test('a browser that was asleep does not play on alone', () => {
    const world = new World(FAST)
    world.start()
    world.run(2000)
    world.asleep.add('black')
    world.run(60_000)
    const before = world.turns
    world.asleep.delete('black')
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
    world.close('white')
    world.close('black')
    world.open('white')
    world.open('black')
    world.run(WEEK_MS / 1000, 1000)
    world.connect()
    expect(world.white.saved!.state).toEqual(state)
    expect(world.black.side).toBe('black')
    world.press('white', 'black')
    world.run(1000)
    expect(at(world.black, 'white12')).toEqual([3, 3])
  })
  test('somebody new can take over the free color', () => {
    const world = new World(FAST)
    world.start()
    world.run(2000)
    world.close('black')
    world.stored.black = null
    world.open('black')
    world.connect()
    expect(world.black.side).toBe('black')
    expect(world.turns[1]).toBe(world.turns[0])
  })
  test('the paused clock of a long turn does not go back to the full time', () => {
    const world = new World(SLOW)
    world.start()
    world.run(15_000)
    world.cut('white')
    world.run(60_000)
    world.connect()
    world.press('white', 'black')
    world.run(7000)
    expect(world.turns).toEqual([1, 1])
  })
})

describe('teams', () => {
  test('a team shares its plans, and the opponents do not get them', () => {
    const world = new World(SLOW, TEAMS)
    world.connect()
    world.sent = []
    world.white.plan('white13', e4)
    world.run(200)
    expect(planOf(world.sessions.white2!, 'white13')).toEqual(e4)
    expect(planOf(world.black, 'white13')).toBe(null)
    world.sessions.white2!.plan('white13', e3)
    world.run(200)
    expect(planOf(world.white, 'white13')).toEqual(e3)
    world.sessions.white2!.plan('white13', null)
    world.run(200)
    expect(planOf(world.white, 'white13')).toBe(null)
    expect(world.sent.some(({ from, to, type }) => type === 'plan' && from.startsWith('white') && to.startsWith('black'))).toBe(false)
  })
  test('watchers see the plans of both sides', () => {
    const world = new World(SLOW, TEAMS)
    world.start()
    world.white.plan('white13', e4)
    world.black.plan('black13', [4, 4])
    world.run(200)
    const { watcher } = world.sessions
    expect([planOf(watcher!, 'white13'), planOf(watcher!, 'black13')]).toEqual([e4, [4, 4]])
    world.open('late')
    world.connect('late')
    expect([planOf(world.sessions.late!, 'white13'), planOf(world.sessions.late!, 'black13')]).toEqual([e4, [4, 4]])
    world.sessions.late!.choose('black')
    expect(planOf(world.sessions.late!, 'white13')).toBe(null)
    expect(watcher!.plan('white13', e3)).toBe(false)
  })
  test('when two change the same plan at the same moment, all agree on one of them', () => {
    const world = new World(SLOW, TEAMS)
    world.start()
    const { white2 } = world.sessions
    for (let i = 0; i < 20; i++) {
      world.white.plan('white13', i % 2 ? e3 : e4)
      white2!.plan('white13', i % 2 ? e4 : e3)
      world.run(100)
      expect(planOf(white2!, 'white13')).toEqual(planOf(world.white, 'white13'))
    }
    const plan = planOf(world.white, 'white13')
    world.run(20_000)
    for (const session of Object.values(world.sessions)) expect(at(session, 'white13')).toEqual(plan)
  })
  test('changes at the same moment around the end of planning keep the boards equal', () => {
    const world = new World({ ...FAST, freezeTurns: 0 }, TEAMS)
    world.delay = from => from === 'white2' ? 90 : 20
    world.start()
    for (let i = 0; i < 100; i++) {
      world.white.plan('white2', i % 2 ? [0, 2] : [2, 2])
      world.white.plan('white2', i % 2 ? [1, 0] : [0, 2])
      world.sessions.white2!.plan('white2', [2, 2])
      world.run(70)
    }
    expect(world.phases).toEqual(Array(5).fill('running'))
    expect(errors).not.toHaveBeenCalled()
    world.expectSameHistory()
  })
  test('a changed plan withdraws done for the own team only', () => {
    const world = new World(SLOW, TEAMS)
    world.start()
    world.press('white', 'black', 'black2')
    world.run(200)
    world.sessions.white2!.plan('white13', e4)
    world.run(200)
    expect([world.white.done, world.black.done]).toEqual([false, true])
    world.press('white2')
    world.run(500)
    expect(world.turns).toEqual([0, 0, 0, 0, 0])
    world.press('white')
    world.run(500)
    expect(world.turns).toEqual([1, 1, 1, 1, 1])
    expect(at(world.black, 'white13')).toEqual(e4)
  })
  test('one player pauses for all', () => {
    const world = new World(FAST, TEAMS)
    world.start()
    world.run(2000)
    world.press('black2')
    world.run(1000)
    expect(world.phases).toEqual(Array(5).fill('paused'))
    expect(new Set(world.turns).size).toBe(1)
    world.pressAll()
    world.run(1000)
    expect(world.phases).toEqual(Array(5).fill('running'))
  })
  test('the others can go on without a missing player, whose plans stay', () => {
    const world = new World(FAST, TEAMS)
    world.connect()
    world.sessions.white2!.plan('white13', e4)
    world.run(200)
    world.close('white2')
    world.run(1000)
    world.pressAll()
    world.run(1000)
    expect(world.phases).toEqual(Array(4).fill('running'))
    expect(at(world.black, 'white13')).toEqual(e4)
  })
  test('two players vanish shortly after each other, once without a word', () => {
    const world = new World(FAST, TEAMS)
    world.start()
    world.run(1000)
    world.asleep.add('white2')
    world.run(1950)
    world.close('black2')
    world.run(1000)
    world.press('white', 'black')
    world.run(2000)
    expect([world.white.phase, world.black.phase, world.sessions.watcher!.phase]).toEqual(['running', 'running', 'running'])
    // One comes back: a pause for all, then together again.
    world.asleep.delete('white2')
    world.run(2000)
    expect(world.phases).toEqual(Array(4).fill('paused'))
    world.pressAll()
    world.run(1000)
    expect(world.phases).toEqual(Array(4).fill('running'))
    expect(new Set(world.turns).size).toBeLessThanOrEqual(2)
    expect(errors).not.toHaveBeenCalled()
    world.expectSameHistory()
  })
  test('pauses if a color is left without players', () => {
    const world = new World(FAST, TEAMS)
    world.start()
    world.run(1000)
    world.close('black')
    world.close('black2')
    world.run(1000)
    world.pressAll()
    world.run(1000)
    expect(world.phases).toEqual(Array(3).fill('waiting'))
  })
  test('joining as a player during the game', () => {
    const world = new World(FAST, ['white', 'black'])
    world.start()
    world.run(2000)
    world.white.plan('white13', e4)
    world.open('white2')
    world.link('white2', 'white')
    world.link('white2', 'black')
    world.run(500)
    expect(world.phases).toEqual(Array(3).fill('running'))
    world.sessions.white2!.choose('white')
    world.run(1000)
    expect(world.phases).toEqual(Array(3).fill('paused'))
    expect(new Set(world.turns).size).toBe(1)
    world.pressAll()
    world.run(1000)
    expect(world.phases).toEqual(Array(3).fill('running'))
    world.expectSameHistory()
  })
  test('without contact between two of the players, nobody starts', () => {
    const world = new World(FAST, TEAMS)
    world.lost = (from, to) => [from, to].sort().join() === 'black2,white2'
    world.connect()
    world.pressAll()
    world.run(3000)
    expect(world.turns).toEqual([0, 0, 0, 0, 0])
    expect(world.white.split).toBe(true)
    world.lost = () => false
    world.run(1000)
    expect(world.phases).toEqual(Array(5).fill('running'))
  })
  test('a split group that plays on in both parts agrees on one board again', () => {
    const world = new World(FAST, ['white', 'black', 'white2', 'black2'])
    const part = (name: string) => name.endsWith('2')
    world.start()
    world.lost = (from, to) => part(from) !== part(to)
    world.run(3000)
    world.press('white', 'black')
    world.run(3000)
    world.press('white2', 'black2')
    world.white.plan('white13', e4)
    world.run(3000)
    expect(world.turns[0]).toBeGreaterThan(world.turns[2]!)
    world.lost = () => false
    world.run(3000)
    expect(world.phases).toEqual(Array(4).fill('paused'))
    for (const session of Object.values(world.sessions)) expect(at(session, 'white13')).toEqual(e4)
  })
  test.each([1, 2, 3, 4, 5, 6])('ten participants with random plans, changing groups and different lines, %i', seed => {
    const names = ['white', 'white2', 'white3', 'white4', 'black', 'black2', 'black3', 'black4', 'watcher', 'watcher2']
    const world = new World({ ...FAST, freezeTurns: 5 }, names)
    world.delay = (from, to) => 20 + 13 * ((names.indexOf(from) * 3 + names.indexOf(to)) % 9)
    world.start()
    randomPlans(world, 400, i => {
      if (i % 80 === 30) { world.close('white3'); world.run(60); world.close('watcher') }
      if (i % 80 === 45) { world.open('white3'); world.open('watcher'); world.connect('white3', 'watcher') }
      if (i % 80 === 32 || i % 80 === 47) { world.run(1000); if (!world.white.saved!.state.result) world.pressAll() }
    }, seed)
    world.run(3000)
    expect(errors).not.toHaveBeenCalled()
    expect(world.phases).toEqual(Array(10).fill(world.white.saved!.state.result ? 'over' : 'running'))
    expect(Math.max(...world.turns)).toBeGreaterThan(20)
    expect(Math.max(...world.turns) - Math.min(...world.turns)).toBeLessThanOrEqual(1)
    world.expectSameHistory()
  })
})

describe('watchers', () => {
  test('never hold up the game', () => {
    const world = new World(FAST, TEAMS)
    world.start()
    world.asleep.add('watcher')
    world.run(5000)
    expect(world.sessions.white2!.phase).toBe('running')
    expect(world.white.saved!.state.turn).toBeGreaterThan(20)
    world.asleep.delete('watcher')
    world.run(3000)
    expect(world.sessions.watcher!.saved!.state.turn).toBeGreaterThan(world.white.saved!.state.turn - 3)
    world.close('watcher')
    world.run(1000)
    expect(world.phases).toEqual(Array(4).fill('running'))
  })
  test('can keep the board for players who have lost it', () => {
    const world = new World(FAST, ['white', 'black', 'watcher'])
    world.start()
    world.white.plan('white13', e4)
    world.run(2000)
    world.close('white')
    world.close('black')
    world.stored.white = world.stored.black = null
    world.open('white')
    world.open('black')
    world.connect('white', 'black')
    expect(at(world.white, 'white13')).toEqual(e4)
    world.press('white', 'black')
    world.run(1000)
    expect(world.phases).toEqual(Array(3).fill('running'))
  })
  test('see the countdown and the end', () => {
    const state = initialState()
    const world = new World(SLOW, ['white', 'black', 'watcher'], { ...state, pieces: state.pieces.filter(p => p.num === 5 || p.id === 'white4').map(p => p.id === 'white4' ? { ...p, at: e2 } : p) })
    world.start()
    world.run(5000)
    expect(Math.abs(world.sessions.watcher!.msUntilTurn - world.white.msUntilTurn)).toBeLessThan(100)
    world.white.plan('white4', [4, 7])
    world.press('white', 'black')
    world.run(1000)
    expect(world.phases).toEqual(Array(3).fill('over'))
  })
})
