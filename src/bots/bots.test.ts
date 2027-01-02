import { describe, expect, test } from 'vitest'
import { BOTS, configure, type Configured } from '.'
import { interval, match, playGame, randomFor, type Pairing } from '../arena'
import { initialState, type Piece, type State } from '../rules'
import type { Settings } from '../session'
import { World } from '../test-world'
import type { Bot, View, Wish } from './bot'
import { Player } from './player'
import { BotSeat } from './seat'

const FAST: Settings = { turnMs: 200, freezeTurns: 25, cutoffMs: 200 }
const SLOW: Settings = { turnMs: 20_000, freezeTurns: 1, cutoffMs: 200 }

const bot = (name: string, values: Record<string, number> = {}) =>
  configure(name, Object.entries(values).map(([key, value]) => [key, String(value)] as const))
const thinking = (think: (view: View) => readonly Wish[], reactionMs = 800): Configured =>
  ({ name: 'test', params: { reactionMs }, bot: { params: {}, create: () => think } satisfies Bot })
const pieces = (list: Record<string, Partial<Piece>>): Piece[] =>
  initialState().pieces.filter(piece => piece.id in list).map(piece => ({ ...piece, ...list[piece.id] }))
const find = (state: State, id: string) => state.pieces.find(piece => piece.id === id)

describe('configuration', () => {
  test('sets named numbers and keeps the defaults of the others', () => {
    expect(bot('greedy', { attack: 2 }).params).toEqual({ ...BOTS.greedy!.params, reactionMs: 800, attack: 2 })
    expect(BOTS.greedy!.params.attack).toBe(1)
  })
  test('refuses unknown bots and parameters', () => {
    expect(() => configure('toString', [])).toThrow('no bot "toString"')
    expect(() => configure('greedy', [['atack', '1']])).toThrow('no parameter "atack"')
    for (const value of ['', 'x', 'Infinity']) expect(() => configure('greedy', [['attack', value]])).toThrow('must be a number')
    expect(() => configure('greedy', [['reactionMs', '-1']])).toThrow('negative')
  })
})

describe('player', () => {
  function play(think: (view: View) => readonly Wish[], reactionMs: number, state: State = initialState()) {
    const table = { state, plans: [] as string[], planOf: (piece: Piece) => piece.plan, plan: (id: string) => { table.plans.push(id) } }
    return { table, player: new Player(table, { color: 'white', settings: FAST, bot: thinking(think, reactionMs), random: () => 0 }) }
  }
  const three: Wish[] = [{ piece: 'white9', to: [0, 2] }, { piece: 'white10', to: [1, 2] }, { piece: 'white11', to: [2, 2] }]

  test('does not see plans of the enemy', () => {
    const state = { ...initialState(), pieces: initialState().pieces.map(piece => ({ ...piece, plan: [4, 4] as const, stamp: 7 })) }
    let seen: View | undefined
    play(view => { seen = view; return [] }, 0, state).player.act(0, true)
    for (const piece of seen!.pieces) {
      expect(piece.plan).toEqual(piece.color === 'white' ? [4, 4] : null)
      expect(piece).not.toHaveProperty('stamp')
    }
  })
  test('makes one plan per reaction time', () => {
    const { player, table } = play(() => three, 800)
    for (let time = 0; time < 1600; time += 10) player.act(time, true)
    expect(table.plans).toEqual(['white9'])
    expect(player.finished).toBe(false)
    for (let time = 1600; time <= 2400; time += 10) player.act(time, true)
    expect(table.plans).toEqual(['white9', 'white10', 'white11'])
    expect(player.finished).toBe(true)
  })
  test('makes all plans at once without reaction time', () => {
    const { player, table } = play(() => three, 0)
    player.act(0, true)
    expect(table.plans).toHaveLength(3)
  })
  test('makes all plans at once before pressing "Ready", also the one it is working on', () => {
    const { player, table } = play(() => three, 800)
    player.act(0, true)
    player.act(10, false)
    expect(table.plans).toEqual(['white9', 'white10', 'white11'])
    expect(player.finished).toBe(true)
  })
  test('looks again after a turn, and drops a wish for a piece that has moved', () => {
    const { player, table } = play(view => view.turn === 0 ? three : [], 800)
    player.act(0, true)
    table.state = { ...table.state, turn: 1, pieces: table.state.pieces.map(piece => piece.id === 'white9' ? { ...piece, at: [0, 3] } : piece) }
    player.act(800, true)
    expect(table.plans).toEqual([])
    expect(player.finished).toBe(true)
  })
  test('ignores wishes for pieces of the enemy', () => {
    const { player, table } = play(() => [{ piece: 'black9', to: [0, 5] }], 0)
    player.act(0, true)
    expect(table.plans).toEqual([])
  })
})

describe('greedy', () => {
  const wishes = (list: Record<string, Partial<Piece>>) =>
    BOTS.greedy!.create({ color: 'white', settings: FAST, params: { ...BOTS.greedy!.params, noise: 0 }, random: () => 0 })({ color: 'white', turn: 10, pieces: pieces(list) })

  test('takes the king rather than the queen', () => {
    const first = wishes({ white5: { at: [0, 0] }, white1: { at: [3, 3] }, black4: { at: [3, 7] }, black5: { at: [7, 3] } })[0]
    expect(first).toMatchObject({ piece: 'white1', to: [7, 3] })
  })
  test('saves its king', () => {
    const first = wishes({ white5: { at: [0, 0] }, white9: { at: [6, 1] }, black1: { at: [0, 7] }, black5: { at: [7, 7] } })[0]
    expect(first!.piece).toBe('white5')
    expect(first!.to![0]).toBe(1)
  })
  test('does not plan frozen pieces', () => {
    expect(wishes({ white5: { at: [0, 0], movableFrom: 99 }, white1: { at: [7, 0], movableFrom: 99 }, black5: { at: [7, 7] } })).toEqual([])
  })
  test('removes a blocked plan', () => {
    // The rook wants to go through its own king.
    expect(wishes({ white5: { at: [1, 0], movableFrom: 99 }, white1: { at: [0, 0], plan: [5, 0] }, white9: { at: [0, 1], movableFrom: 99 }, black5: { at: [7, 7] } }))
      .toEqual([{ piece: 'white1', to: null, rating: 0 }])
  })
})

describe('arena', () => {
  const options = { settings: FAST, seed: 1, maxTurns: 5000 }
  test('plays the same game with the same seed only', () => {
    const bots = { white: bot('greedy'), black: bot('greedy') }
    const game = (seed: number) => JSON.stringify(playGame(bots, { ...options, seed }))
    expect(game(1)).toBe(game(1))
    expect(game(1)).not.toBe(game(2))
  })
  test('changes colors, so that a bot is even with itself', () => {
    const { wins, losses, draws, stopped, games } = match([bot('random'), bot('random')], 200, options)
    expect(wins + losses + draws + stopped).toBe(games)
    expect(wins / games).toBeGreaterThan(0.35)
    expect(wins / games).toBeLessThan(0.65)
  })
  test('greedy beats random', () => {
    expect(match([bot('greedy'), bot('random')], 50, options).wins).toBeGreaterThanOrEqual(45)
  })
  test('stops endless games', () => {
    const idle = thinking(() => [])
    for (const settings of [FAST, SLOW]) {
      expect(match([idle, idle], 2, { ...options, settings, maxTurns: 50 })).toMatchObject({ stopped: 2, averageTurns: 50 })
    }
  })
  test('plans reach the turn that they reach in the browser', () => {
    // With 200 ms per turn and a cutoff of 200 ms, the plans for the next turn are closed when a turn is played.
    const first = (settings: Settings, reactionMs: number, after = 1) => {
      const turns: number[] = []
      const mover = thinking(view => view.turn === after ? [{ piece: 'white9', to: [0, 2] }] : [], reactionMs)
      playGame({ white: mover, black: thinking(() => []) }, { settings, seed: 1, maxTurns: 10 }, state => {
        if (find(state, 'white9')!.at[1] === 2) turns.push(state.turn)
      })
      return turns[0]
    }
    expect(first(FAST, 0)).toBe(3)
    expect(first(FAST, 500)).toBe(5)
    expect(first({ ...SLOW, turnMs: 4000 }, 500)).toBe(2)
    // Before the start and in long turns, the reaction time does not matter.
    expect(first(FAST, 500, 0)).toBe(1)
    expect(first(SLOW, 60_000)).toBe(2)
  })
  test('gives the range of the score', () => {
    const [low, high] = interval({ games: 100, wins: 40, draws: 10, stopped: 10 } as Pairing)
    expect(low).toBeCloseTo(0.404, 2)
    expect(high).toBeCloseTo(0.596, 2)
  })
})

describe('bot in the browser', () => {
  /** Two browsers, those in the list with a bot. */
  function sit(settings: Settings, bots: Record<string, { bot: Configured, color?: 'white' | 'black' }>, seed = 1, names = ['a', 'b']) {
    const world = new World(settings, names)
    const seats: Record<string, BotSeat> = {}
    for (const [name, { bot, color }] of Object.entries(bots)) {
      // Before the bot has taken a color, it does not need random numbers.
      let random: (() => number) | null = null
      const seat = seats[name] = new BotSeat(world.sessions[name]!, {
        bot, color: color ?? null, now: () => world.time,
        random: () => (random ??= randomFor(seed, world.sessions[name]!.side!))()
      })
      world.afterTick[name] = () => seat.tick()
    }
    for (const a of names) for (const b of names) world.link(a, b)
    return { world, seats }
  }
  const at = (world: World, id: string) => find(world.sessions.a!.saved!.state, id)!.at
  const side = (world: World, name: string) => world.sessions[name]!.side

  test('takes the color that is left, but only after the other player has chosen', () => {
    const { world } = sit(FAST, { b: { bot: bot('greedy') } })
    world.run(1000)
    expect(side(world, 'b')).toBeNull()
    world.sessions.a!.choose('black')
    world.run(1000)
    expect(side(world, 'b')).toBe('white')
  })
  test('does not take a color that is taken', () => {
    const { world } = sit(FAST, { b: { bot: bot('greedy'), color: 'white' } })
    world.sessions.a!.choose('white')
    world.run(1000)
    expect(side(world, 'b')).toBeNull()
    world.sessions.a!.choose('black')
    world.run(1000)
    expect(side(world, 'b')).toBe('white')
  })
  test('a person can pause, and the game goes on when this person is ready', () => {
    const { world } = sit(FAST, { b: { bot: bot('greedy') } })
    world.run(100)
    world.sessions.a!.choose('white')
    world.run(1000)
    expect(world.phases).toEqual(['paused', 'paused'])
    world.press('a')
    world.run(3000)
    expect(world.phases).toEqual(['running', 'running'])
    world.press('a')
    world.run(1000)
    expect(world.phases).toEqual(['paused', 'paused'])
    world.press('a')
    world.run(1000)
    expect(world.phases).toEqual(['running', 'running'])
  })

  for (const [name, settings] of Object.entries({ fast: FAST, slow: SLOW })) {
    test(`pause and single steps, ${name}`, () => {
      const greedy = { bot: bot('greedy') }
      const { world, seats } = sit(settings, { a: { ...greedy, color: 'white' }, b: { ...greedy, color: 'black' } })
      world.run(500)
      while (world.turns[0]! < 2 && world.time < 5000) world.run(10)
      expect(world.phases).toEqual(['running', 'running'])
      seats.a!.pause()
      world.run(1000)
      const [turn] = world.turns
      expect(world.phases).toEqual(['paused', 'paused'])
      world.run(5000)
      expect(world.turns).toEqual([turn, turn])
      for (let step = 1; step <= 3; step++) {
        seats.a!.step()
        world.run(25_000)
        expect(world.turns).toEqual([turn! + step, turn! + step])
        expect(world.phases).toEqual(['paused', 'paused'])
        expect(seats.a!.mode).toBe('hold')
      }
      seats.a!.go()
      world.run(25_000)
      expect(world.turns[0]).toBeGreaterThan(turn! + 3)
      world.expectSameHistory()
    })
  }

  /** Wants to move all pawns by one square. */
  const pawns = (reactionMs: number) => thinking(view => view.pieces
    .filter(piece => piece.type === 'P' && piece.color === view.color && !piece.plan)
    .map(piece => ({ piece: piece.id, to: [piece.at[0], piece.at[1] + (view.color === 'white' ? 1 : -1)] })), reactionMs)
  const planned = (world: World, name: string) => world.sessions[name]!.saved!.pending.length

  test('makes all plans before it is ready, at the start and when a person has paused', () => {
    const { world } = sit({ ...FAST, freezeTurns: 0 }, { b: { bot: pawns(60_000) } })
    world.run(100)
    world.sessions.a!.choose('white')
    world.run(1000)
    expect(world.sessions.b!.ready).toBe(true)
    expect(planned(world, 'b')).toBe(8)
    world.press('a')
    world.run(1000)
    expect(planned(world, 'b')).toBe(0)
    world.press('a')
    world.run(1000)
    expect(world.sessions.b!.ready).toBe(true)
    expect(planned(world, 'b')).toBe(8)
  })
  test('makes all plans in a long turn before it is ready', () => {
    const { world } = sit({ ...SLOW, freezeTurns: 0 }, { b: { bot: pawns(60_000) } })
    world.run(100)
    world.sessions.a!.choose('white')
    world.run(1000)
    for (let turn = 1; turn <= 3; turn++) {
      world.press('a')
      world.run(1000)
      if (turn === 1) { // The first time, the button starts the game.
        world.press('a')
        world.run(1000)
      }
      expect(world.turns).toEqual([turn, turn])
      expect(planned(world, 'b')).toBe(8)
      expect(world.sessions.b!.done).toBe(true)
    }
  })
  test('does not use a pause on its own page to plan', () => {
    const { world, seats } = sit({ ...FAST, freezeTurns: 0 }, { a: { bot: pawns(60_000), color: 'white' }, b: { bot: thinking(() => []), color: 'black' } })
    world.run(3000)
    const turn = world.turns[0]!
    expect(turn).toBeGreaterThan(0)
    seats.a!.pause()
    world.run(1000)
    seats.a!.step()
    world.run(1000)
    seats.a!.go()
    world.run(1000)
    expect(world.turns[0]).toBeGreaterThan(turn)
    expect(at(world, 'white9')).toEqual([0, 2])
  })

  test('does not think while the game is paused', () => {
    let looks = 0
    const { world, seats } = sit(FAST, { a: { bot: thinking(() => { looks++; return [] }), color: 'white' }, b: { bot: bot('random'), color: 'black' } })
    world.run(3000)
    seats.b!.pause()
    world.run(1000)
    const before = looks
    expect(before).toBeGreaterThan(0)
    world.run(5000)
    expect(looks).toBe(before)
  })

  test('plays the same games as in the arena', () => {
    for (const [settings, reactionMs] of [[FAST, 0], [SLOW, 800]] as const) {
      for (const seed of [1, 2]) {
        const player = bot('greedy', { reactionMs })
        const rival = bot('random', { reactionMs })
        const { world } = sit(settings, { a: { bot: player, color: 'white' }, b: { bot: rival, color: 'black' } }, seed)
        const boards = (state: State) => state.pieces.map(({ id, type, at, plan }) => [id, type, at, plan])
        const expected: unknown[] = []
        const end = playGame({ white: player, black: rival }, { settings, seed, maxTurns: 5000 }, state => expected.push(boards(state)))
        expect(end.result).not.toBeNull()
        world.run(1000 + end.turn * settings.turnMs * 1.2)
        const history = world.history.a!
        const played = Array.from({ length: end.turn }, (_, i) => boards({ pieces: JSON.parse(history.get(i + 1)!.board) } as State))
        expect(played).toEqual(expected)
        expect(world.sessions.b!.saved!.state.result).toBe(end.result)
      }
    }
  })
})
