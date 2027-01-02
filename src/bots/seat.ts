// Lets a bot take part in a game in the browser: it takes a color, readies itself and plans.

import type { Color } from '../rules'
import type { Session } from '../session'
import type { Configured } from '.'
import { Player } from './player'

/** go: plays. step: plays one more turn. hold: somebody has paused the bot. */
export type Mode = 'go' | 'step' | 'hold'

export interface SeatOptions {
  readonly bot: Configured
  /** The color to play, or null to take the one that is left. */
  readonly color: Color | null
  readonly random: () => number
  readonly now: () => number
}

export class BotSeat {
  readonly #session: Session
  readonly #options: SeatOptions
  #mode: Mode = 'go'
  #stepFrom = 0
  /** The game was paused here. To show what the bot does in a running game, it does not use this pause to plan. */
  #held = false
  #player: { player: Player, color: Color } | null = null
  /** Time that the game was running. */
  #clock = 0
  #lastTick: number | null = null

  constructor(session: Session, options: SeatOptions) {
    this.#session = session
    this.#options = options
  }

  get mode(): Mode { return this.#mode }

  go(): void { this.#mode = 'go' }

  pause(): void {
    this.#mode = 'hold'
    this.#held = true
    this.#session.pause()
  }

  step(): void {
    if (this.#mode !== 'hold') return
    this.#mode = 'step'
    this.#stepFrom = this.#turn
  }

  /** The color that the bot waits for, or null if it waits until the others have chosen one. */
  get wanted(): Color | null {
    const { color } = this.#options
    if (color) return color
    const [white, black] = [this.#session.count('white') > 0, this.#session.count('black') > 0]
    return white === black ? null : white ? 'black' : 'white'
  }

  /** To be called after each tick of the session. */
  tick(): void {
    const session = this.#session
    this.#sitDown()
    const { phase, saved, side } = session
    if (this.#mode === 'step' && this.#turn > this.#stepFrom) this.#mode = 'hold'
    if (phase === 'paused' && side && !session.ready) {
      if (this.#mode !== 'hold' && (!this.#held || this.#turn === 0)) this.#playerOf(side).act(this.#clock, false)
      if (this.#mode === 'go') session.press()
      else if (this.#mode === 'step') session.step()
    }

    const now = this.#options.now()
    if (session.phase !== 'running' || !side || !saved) {
      this.#lastTick = null
      return
    }
    this.#clock += now - (this.#lastTick ?? now)
    this.#lastTick = now
    if (this.#mode === 'go') this.#held = false
    const player = this.#playerOf(side)
    player.act(this.#clock, !session.isLongTurn)
    // In short turns, the same button would pause the game.
    if (session.isLongTurn && player.finished && !session.done) session.press()
  }

  get #turn(): number { return this.#session.saved?.state.turn ?? 0 }

  /** Takes the color as soon as the others are known and nobody of them plays it. */
  #sitDown(): void {
    const session = this.#session
    if (session.side || !session.saved || session.saved.state.result || session.phase === 'alone' || session.phase === 'syncing') return
    const color = this.wanted
    if (color && session.count(color) === 0) session.choose(color)
  }

  #playerOf(color: Color): Player {
    if (this.#player?.color !== color) this.#player = { color, player: this.#createPlayer(color) }
    return this.#player.player
  }

  #createPlayer(color: Color): Player {
    const session = this.#session
    return new Player({
      get state() { return session.saved!.state },
      planOf: piece => session.planOf(piece),
      plan: (piece, to) => { session.plan(piece, to) }
    }, { color, settings: session.saved!.settings, bot: this.#options.bot, random: this.#options.random })
  }
}
