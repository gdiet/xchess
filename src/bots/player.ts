// Lets a bot play at the pace of its reaction time. It does not know whether the game
// runs in a browser or in the arena, so bots behave the same in both.

import { same, type Color, type Piece, type Square, type State } from '../rules'
import type { Settings } from '../session'
import type { Configured } from '.'
import type { Think, View, Wish } from './bot'

/** The game as the player finds it. */
export interface Table {
  readonly state: State
  /** The latest plan, including changes that wait for the next turn. */
  readonly planOf: (piece: Piece) => Square | null
  readonly plan: (piece: string, to: Square | null) => void
}

export class Player {
  readonly #table: Table
  readonly #color: Color
  readonly #think: Think
  readonly #reactionMs: number
  /** The turn after which the bot has looked at the board. */
  #seenTurn = -1
  #wishes: { wish: Wish, from: Square }[] = []
  #next: { wish: Wish, from: Square } | null = null
  #dueAt = 0

  constructor(table: Table, { color, settings, bot, random }: { color: Color, settings: Settings, bot: Configured, random: () => number }) {
    this.#table = table
    this.#color = color
    this.#reactionMs = bot.params.reactionMs!
    this.#think = bot.bot.create({ color, settings, params: bot.params, random })
  }

  /** When the player wants to act again, or null if it waits for the next turn. */
  get dueAt(): number | null { return this.#next ? this.#dueAt : null }
  /** There is nothing left to plan for the current board. */
  get finished(): boolean { return this.#next === null && this.#seenTurn === this.#table.state.turn }

  /**
   * To be called often. The time must stand still while the game is paused.
   * Without hurry, before pressing "Ready", the bot makes all its plans at once, like a person who takes the time for it.
   */
  act(time: number, hurry: boolean): void {
    const reactionMs = hurry ? this.#reactionMs : 0
    if (!hurry) this.#dueAt = time
    for (;;) {
      if (this.#next) {
        if (time < this.#dueAt) return
        const { wish, from } = this.#next
        this.#next = null
        const piece = this.#table.state.pieces.find(piece => piece.id === wish.piece)
        if (piece && same(piece.at, from)) this.#table.plan(wish.piece, wish.to)
      }
      const { state } = this.#table
      if (state.result) return
      if (this.#seenTurn !== state.turn) {
        this.#seenTurn = state.turn
        const view = this.#look(state)
        this.#wishes = this.#think(view).flatMap(wish => {
          const piece = view.pieces.find(piece => piece.id === wish.piece && piece.color === this.#color)
          return piece ? [{ wish, from: piece.at }] : []
        })
      }
      this.#next = this.#wishes.shift() ?? null
      if (!this.#next) return
      this.#dueAt = time + reactionMs
    }
  }

  #look(state: State): View {
    return {
      color: this.#color,
      turn: state.turn,
      pieces: state.pieces.map(piece => {
        const { stamp: _, ...seen } = piece
        return { ...seen, plan: piece.color === this.#color ? this.#table.planOf(piece) : null }
      })
    }
  }
}
