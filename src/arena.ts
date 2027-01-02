// Lets bots play against each other as fast as possible, on a simulated clock without network.

import { initialState, other, playTurn, same, type Change, type Color, type Piece, type State } from './rules'
import type { Configured } from './bots'
import { seeded } from './bots/bot'
import { Player, type Table } from './bots/player'
import { LONG_TURN_MS, type Settings } from './session'

export interface GameOptions {
  readonly settings: Settings
  readonly seed: number
  /** The game ends without a result after this many turns. */
  readonly maxTurns: number
}

/** The random numbers of one color in a game. */
export const randomFor = (seed: number, color: Color) => seeded(Math.imul(seed, 2) + (color === 'white' ? 0 : 1))

/** Plays a game with the same course of turns as in the browser, see Session. */
export function playGame(bots: Readonly<Record<Color, Configured>>, { settings, seed, maxTurns }: GameOptions, onTurn?: (state: State) => void): State {
  const { turnMs, cutoffMs, freezeTurns } = settings
  let state = initialState()
  let time = 0
  let nextTurnAt = Math.max(turnMs, cutoffMs)
  let nextClose = 1
  let stamp = 0
  const closed = new Map<number, readonly Change[]>()

  const seat = (color: Color) => {
    const pending = new Map<string, Change>()
    const table: Table = {
      get state() { return state },
      planOf: (piece: Piece) => {
        const change = pending.get(piece.id)
        return change && same(change.from, piece.at) ? change.to : piece.plan
      },
      plan: (id, to) => {
        const piece = state.pieces.find(piece => piece.id === id)
        if (piece) pending.set(id, { piece: id, from: piece.at, to, stamp: ++stamp })
      }
    }
    return { pending, player: new Player(table, { color, settings, bot: bots[color], random: randomFor(seed, color) }) }
  }
  const seats = [seat('white'), seat('black')]

  const close = () => closed.set(nextClose++, seats.flatMap(({ pending }) => [...pending.values()]))
  const closeAt = () => nextTurnAt + (nextClose - state.turn - 1) * turnMs - cutoffMs
  const play = () => {
    const turn = state.turn + 1
    state = playTurn(state, closed.get(turn)!, freezeTurns)
    closed.delete(turn)
    nextTurnAt = time + turnMs
    for (const { pending } of seats) {
      for (const { piece: id, stamp } of pending.values()) {
        const piece = state.pieces.find(piece => piece.id === id)
        if (!piece || stamp <= piece.stamp) pending.delete(id)
      }
    }
    onTurn?.(state)
  }

  // Everybody makes all plans before pressing "Ready", at the start and in long turns.
  const hurry = turnMs < LONG_TURN_MS
  for (const { player } of seats) player.act(time, false)
  while (!state.result && state.turn < maxTurns) {
    while (time >= closeAt()) close()
    if (time >= nextTurnAt) {
      play()
      if (state.result) break
    }
    for (const { player } of seats) player.act(time, hurry)
    if (!hurry && nextClose === state.turn + 1 && seats.every(({ player }) => player.finished)) {
      close()
      play()
      continue
    }
    time = Math.min(closeAt(), nextTurnAt, ...seats.map(({ player }) => player.dueAt ?? Infinity))
  }
  return state
}

export interface Pairing {
  readonly bots: readonly [Configured, Configured]
  readonly games: number
  readonly wins: number
  readonly losses: number
  readonly draws: number
  /** Games that were stopped after too many turns. They count like a draw. */
  readonly stopped: number
  readonly averageTurns: number
}

/** Plays a number of games between two bots. They change colors after each game. */
export function match(bots: readonly [Configured, Configured], games: number, options: GameOptions): Pairing {
  let [wins, losses, draws, stopped, turns] = [0, 0, 0, 0, 0]
  for (let i = 0; i < games; i++) {
    const color: Color = i % 2 === 0 ? 'white' : 'black'
    const colors = { [color]: bots[0], [other(color)]: bots[1] } as Record<Color, Configured>
    const { result, turn } = playGame(colors, { ...options, seed: options.seed + i })
    turns += turn
    if (result === color) wins++
    else if (result === 'draw') draws++
    else if (result) losses++
    else stopped++
  }
  return { bots, games, wins, losses, draws, stopped, averageTurns: turns / games }
}

export const score = ({ wins, draws, stopped, games }: Pairing): number => (wins + (draws + stopped) / 2) / games

/** The range in which the true score lies with a probability of 95 % (Wilson interval). */
export function interval(pairing: Pairing): [number, number] {
  const [p, n, z] = [score(pairing), pairing.games, 1.96]
  const center = (p + z * z / (2 * n)) / (1 + z * z / n)
  const half = z / (1 + z * z / n) * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
  return [Math.max(0, center - half), Math.min(1, center + half)]
}
