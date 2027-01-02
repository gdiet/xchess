// What a bot is, and helpers for writing one.

import { canPlan, destination, SIZE, type Color, type Piece, type Square } from '../rules'
import type { Settings } from '../session'

/** A piece as the bot sees it. Plans of the enemy are not shown, they are always null. */
export type SeenPiece = Omit<Piece, 'stamp'>

export interface View {
  readonly color: Color
  /** The number of turns played. */
  readonly turn: number
  readonly pieces: readonly SeenPiece[]
}

/** A plan that the bot would like to have. Null removes the plan of the piece. */
export interface Wish { readonly piece: string, readonly to: Square | null }

/** Looks at the board and names the wishes, the most important one first. No wishes: everything is planned. */
export type Think = (view: View) => readonly Wish[]

export type Params = Record<string, number>

export interface Game<P extends Params = Params> {
  readonly color: Color
  readonly settings: Settings
  readonly params: P
  /** The only source of randomness, so that a game can be repeated exactly. Like Math.random. */
  readonly random: () => number
}

export interface Bot<P extends Params = Params> {
  /** Named numbers to configure the bot, with their defaults. All bots also have COMMON_PARAMS. */
  readonly params: P
  /** Called once per game. The bot can remember things between its calls. */
  create(game: Game<P>): Think
}

/** Parameters that are handled outside of the bots. */
export const COMMON_PARAMS = {
  /**
   * While short turns are running, a plan takes effect this long after the bot has looked at the board,
   * then it looks again. 0: all wishes at once. Before pressing "Ready", it makes all plans without waiting.
   */
  reactionMs: 800
}

/** The board as a lookup from square to piece. */
export class Squares {
  readonly #pieces: (SeenPiece | undefined)[] = Array(SIZE * SIZE).fill(undefined)
  constructor(pieces: readonly SeenPiece[]) { for (const piece of pieces) this.#pieces[piece.at[0] * SIZE + piece.at[1]] = piece }
  readonly at = (square: Square): SeenPiece | undefined => this.#pieces[square[0] * SIZE + square[1]]
}

const ALL_SQUARES: readonly Square[] = Array.from({ length: SIZE * SIZE }, (_, i) => [Math.floor(i / SIZE), i % SIZE] as const)

/** The squares to which the piece could move now if it was not frozen. */
export function moves(piece: SeenPiece, squares: Squares): Square[] {
  return ALL_SQUARES.filter(to => canPlan(piece, to) && destination(piece, to, squares.at)?.join() === to.join())
}

export const canMoveNext = (piece: SeenPiece, { turn }: View): boolean => piece.movableFrom <= turn + 1

/** Random numbers that are the same for the same seed (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}
