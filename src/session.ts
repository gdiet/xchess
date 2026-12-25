// The course of a game between two browsers, independent of page and network.
//
// Both browsers send a commit for every turn, even if there is nothing to change. A turn
// is played when its time has come and both commits are there, so both browsers compute
// the same board. Whenever the contact is lost, the game pauses. Then the browsers compare
// their boards ("hello"), and the one with more turns counts.

import { canPlan, other, playTurn, same, type Change, type Color, type Piece, type Square, type State } from './rules'

export interface Settings {
  readonly turnMs: number
  /** Number of turns a piece sits out after moving, 0 or more. */
  readonly freezeTurns: number
  /** Plans for a turn are closed this long before the turn. */
  readonly cutoffMs: number
}

/** What a browser needs to continue the game, also after it has been closed. */
export interface Saved {
  readonly settings: Settings
  readonly color: Color
  readonly state: State
  /** Time left until the next turn when the game was paused. */
  readonly remainingMs: number
  /** Own changes that no turn has included yet. */
  readonly pending: readonly Change[]
}

interface Commit {
  readonly type: 'commit'
  readonly epoch: string
  readonly turn: number
  readonly changes: readonly Change[]
  /** When the sender wants to play the turn, by the sender's clock. */
  readonly at: number
  /** Everybody was ready, the turn need not wait for its time. */
  readonly early: boolean
  /** The game pauses after this turn. */
  readonly pause: boolean
  /** Checksum of the board after an earlier turn. */
  readonly check: readonly [turn: number, checksum: number]
}

export type Message =
  | { readonly type: 'hello', readonly version: number, readonly id: string, readonly re: string | null, readonly saved: Omit<Saved, 'pending'> | null }
  | { readonly type: 'ready', readonly epoch: string }
  | { readonly type: 'done', readonly epoch: string, readonly turn: number, readonly done: boolean }
  | Commit
  | { readonly type: 'ping', readonly at: number }
  | { readonly type: 'pong', readonly at: number, readonly now: number }

/** alone: no contact. syncing: comparing boards. */
export type Phase = 'alone' | 'syncing' | 'paused' | 'running' | 'over'
export type Problem = 'version' | 'unknown game' | 'same color'

export interface Environment {
  readonly send: (message: Message) => void
  readonly save: (saved: Saved) => void
  readonly now: () => number
}

/** Raise this when browsers with different versions can not play with each other. */
export const PROTOCOL_VERSION = 2
/** In turns at least this long, players can end the turn early. In shorter ones, they can pause. */
export const LONG_TURN_MS = 5000
const LOST_AFTER_MS = 2000
const PING_MS = 500
const HELLO_RETRY_MS = 1000

function checksum(state: State): number {
  let hash = 0x811c9dc5
  for (const char of JSON.stringify(state.pieces)) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193)
  return hash >>> 0
}

export class Session {
  phase: Phase = 'alone'
  problem: Problem | null = null
  /** This player has pressed the button to start or to go on. */
  ready = false

  readonly #env: Environment
  #saved: Saved | null
  #pending = new Map<string, Change>()

  #linked = false
  #lastHeard = 0
  #lastTick: number
  #lastPing = 0
  #pongs: { rtt: number, offset: number }[] = []

  #myId = ''
  #theirId: string | null = null
  #answered: string | null = null
  #lastHello = 0

  /** Names a stretch of play without pause. Both browsers use the same names. */
  #epoch = ''
  #peerReadyFor = ''

  #nextTurnAt = 0
  #nextCommit = 0
  #mine = new Map<number, Commit>()
  #theirs = new Map<number, { commit: Commit, arrived: number }>()
  #pauseRequested = false
  #doneTurn = 0
  #peerDoneTurn = 0
  #checksums = new Map<number, number>()

  constructor(env: Environment, saved: Saved | null) {
    this.#env = env
    this.#saved = saved
    this.#lastTick = env.now()
    for (const change of saved?.pending ?? []) this.#pending.set(change.piece, change)
    if (saved?.state.result) this.phase = 'over'
  }

  // ---- What the page shows ----

  get saved(): Saved | null { return this.#saved }
  get linked(): boolean { return this.#linked }
  get peerReady(): boolean { return this.phase === 'paused' && this.#peerReadyFor === this.#epoch }
  get done(): boolean { return this.phase === 'running' && this.#doneTurn === this.#currentTurn }
  get peerDone(): boolean { return this.phase === 'running' && this.#peerDoneTurn === this.#currentTurn }
  get pausing(): boolean { return this.phase === 'running' && this.#pauseRequested }
  get isLongTurn(): boolean { return (this.#saved?.settings.turnMs ?? 0) >= LONG_TURN_MS }
  get msUntilTurn(): number { return Math.max(0, this.#nextTurnAt - this.#env.now()) }
  /** Estimated time a message takes to the other browser. */
  get latencyMs(): number | null { return this.#linked && this.#pongs.length > 0 ? this.#bestPong().rtt / 2 : null }

  /** The latest plan for an own piece, including changes that wait for the next turn. */
  planOf(piece: Piece): Square | null {
    const changes = [...this.#mine.values()].flatMap(commit => commit.changes)
    const change = this.#pending.get(piece.id) ?? changes.findLast(change => change.piece === piece.id)
    return change && same(change.from, piece.at) ? change.to : piece.plan
  }

  // ---- What the player does ----

  /** Plans a move for an own piece, or removes its plan. Returns whether the plan is possible. */
  plan(pieceId: string, to: Square | null): boolean {
    const piece = this.#saved?.state.pieces.find(piece => piece.id === pieceId)
    if (!piece || piece.color !== this.#saved!.color || this.#saved!.state.result) return false
    if (to && !canPlan(piece, to)) return false
    const current = this.planOf(piece)
    if (to === current || (to && current && same(to, current))) return true
    this.#pending.set(piece.id, { piece: piece.id, from: piece.at, to })
    if (this.done && !this.#mine.has(this.#currentTurn)) {
      this.#doneTurn = 0
      this.#env.send({ type: 'done', epoch: this.#epoch, turn: this.#currentTurn, done: false })
    }
    this.#save()
    return true
  }

  /** The one button: ready to start or go on, done with a long turn, or pause. */
  press(): void {
    if (this.phase === 'paused' && !this.ready) {
      this.ready = true
      this.#env.send({ type: 'ready', epoch: this.#epoch })
      this.#startIfReady()
    } else if (this.phase === 'running' && !this.isLongTurn) {
      this.#pauseRequested = true
    } else if (this.phase === 'running' && !this.done) {
      this.#doneTurn = this.#currentTurn
      this.#env.send({ type: 'done', epoch: this.#epoch, turn: this.#currentTurn, done: true })
      this.tick()
    }
  }

  // ---- What the network does ----

  connected(): void {
    this.#linked = true
    this.#pongs = []
    this.#lastHeard = this.#env.now()
    this.#startSync()
  }

  disconnected(): void {
    this.#linked = false
    this.#halt()
  }

  receive(message: Message): void {
    this.#lastHeard = this.#env.now()
    switch (message.type) {
      case 'ping':
        return this.#env.send({ type: 'pong', at: message.at, now: this.#env.now() })
      case 'pong': {
        const rtt = this.#env.now() - message.at
        this.#pongs = [...this.#pongs.slice(-9), { rtt, offset: message.now - message.at - rtt / 2 }]
        return
      }
      case 'hello':
        return this.#receiveHello(message)
      case 'ready':
        this.#peerReadyFor = message.epoch
        return this.#startIfReady()
      case 'done':
        if (message.epoch !== this.#epoch) return
        if (message.done) this.#peerDoneTurn = message.turn
        else if (this.#peerDoneTurn === message.turn) this.#peerDoneTurn = 0
        return this.tick()
      case 'commit':
        return this.#receiveCommit(message)
    }
  }

  /** To be called often, at least several times per turn. */
  tick(): void {
    const now = this.#env.now()
    const slept = now - this.#lastTick > LOST_AFTER_MS
    this.#lastTick = now
    if (!this.#linked) return
    if (now - this.#lastPing >= PING_MS) {
      this.#lastPing = now
      this.#env.send({ type: 'ping', at: now })
    }
    if ((slept || this.silent) && (this.phase === 'running' || this.phase === 'paused')) this.#startSync()
    if (this.phase === 'syncing' && now - this.#lastHello >= HELLO_RETRY_MS) this.#sendHello()
    if (this.phase === 'running') {
      this.#commitDueTurns()
      this.#playDueTurns()
    }
  }

  /** The connection may look open, but nothing arrives. */
  get silent(): boolean { return this.#env.now() - this.#lastHeard > LOST_AFTER_MS }

  // ---- Comparing boards ----

  #startSync(): void {
    this.#halt()
    this.phase = 'syncing'
    this.#myId = crypto.randomUUID()
    this.#theirId = null
    this.#answered = null
    this.#sendHello()
  }

  #sendHello(): void {
    this.#lastHello = this.#env.now()
    this.#answered = this.#theirId
    const { settings, color, state, remainingMs } = this.#saved ?? {}
    const saved = settings && color && state && remainingMs !== undefined ? { settings, color, state, remainingMs } : null
    this.#env.send({ type: 'hello', version: PROTOCOL_VERSION, id: this.#myId, re: this.#theirId, saved })
  }

  // Each browser chooses an id for every comparison. It is complete as soon as both
  // have received a hello that answers their own id.
  #receiveHello(hello: Message & { type: 'hello' }): void {
    if (hello.version !== PROTOCOL_VERSION) { this.problem = 'version'; return }
    if (this.phase !== 'syncing') {
      if (hello.id === this.#theirId) {
        if (hello.re !== this.#myId) this.#sendHello()
        return
      }
      this.#startSync()
    }
    this.#theirId = hello.id
    if (this.#answered !== hello.id) this.#sendHello()
    if (hello.re === this.#myId) this.#completeSync(hello.saved)
  }

  #completeSync(theirs: Omit<Saved, 'pending'> | null): void {
    const mine = this.#saved
    this.problem = !mine && !theirs ? 'unknown game' : mine && mine.color === theirs?.color ? 'same color' : null
    if (this.problem) return
    if (!mine) this.#saved = { ...theirs!, color: other(theirs!.color), pending: [] }
    else if (theirs) {
      const [me, they] = [mine.state.turn, theirs.state.turn]
      // With the same number of turns, the boards are the same. If a bug makes them differ, white's counts.
      const useTheirs = they > me || (they === me && theirs.color === 'white')
      const remainingMs = they === me ? Math.max(mine.remainingMs, theirs.remainingMs) : (useTheirs ? theirs : mine).remainingMs
      this.#saved = { ...mine, state: useTheirs ? theirs.state : mine.state, remainingMs }
    }
    this.#epoch = [this.#myId, this.#theirId].sort().join()
    this.#checksums.clear()
    this.phase = this.#saved!.state.result ? 'over' : 'paused'
    this.#dropVoidChanges()
    this.#save()
  }

  // ---- Playing ----

  get #currentTurn(): number { return (this.#saved?.state.turn ?? 0) + 1 }

  #startIfReady(): void {
    if (this.phase !== 'paused' || !this.ready || this.#peerReadyFor !== this.#epoch) return
    const { settings, remainingMs } = this.#saved!
    this.phase = 'running'
    this.#nextCommit = this.#currentTurn
    this.#nextTurnAt = this.#env.now() + Math.max(remainingMs, settings.cutoffMs)
  }

  /** Stops playing. Own changes that were not played yet wait for the next turn. */
  #halt(): void {
    if (this.phase === 'running') {
      const remainingMs = Math.min(this.msUntilTurn, this.#saved!.settings.turnMs)
      this.#saved = { ...this.#saved!, remainingMs }
    }
    for (const commit of [...this.#mine.values()].reverse()) {
      for (const change of commit.changes) {
        if (!this.#pending.has(change.piece)) this.#pending.set(change.piece, change)
      }
    }
    this.#mine.clear()
    this.#theirs.clear()
    this.#pauseRequested = false
    this.#doneTurn = this.#peerDoneTurn = 0
    this.ready = false
    if (this.phase !== 'over') this.phase = 'alone'
    if (this.#saved) this.#save()
  }

  #commitDueTurns(): void {
    const { turnMs, cutoffMs } = this.#saved!.settings
    for (;;) {
      const turn = this.#nextCommit
      const at = this.#nextTurnAt + (turn - this.#currentTurn) * turnMs
      const early = turn === this.#currentTurn && this.done && this.peerDone
      const pauseAhead = [...this.#mine.values(), ...[...this.#theirs.values()].map(({ commit }) => commit)]
        .some(commit => commit.pause && commit.turn < turn)
      if (pauseAhead || (!early && this.#env.now() < at - cutoffMs)) return
      const { state } = this.#saved!
      const commit: Commit = {
        type: 'commit', epoch: this.#epoch, turn, at, early, pause: this.#pauseRequested,
        changes: [...this.#pending.values()], check: [state.turn, checksum(state)]
      }
      this.#pending.clear()
      this.#mine.set(turn, commit)
      this.#nextCommit = turn + 1
      this.#env.send(commit)
    }
  }

  #receiveCommit(commit: Commit): void {
    if (this.phase !== 'running' || commit.epoch !== this.#epoch || commit.turn < this.#currentTurn) return
    const expected = this.#checksums.get(commit.check[0])
    if (expected !== undefined && expected !== commit.check[1]) {
      console.error(`The boards differ after turn ${commit.check[0]}.`)
      return this.#startSync()
    }
    this.#theirs.set(commit.turn, { commit, arrived: this.#env.now() })
    if (commit.early) this.#peerDoneTurn = commit.turn
    if (this.#pongs.length > 0) {
      // The later time counts, so that both browsers play the turn at the same moment.
      const at = commit.at - this.#bestPong().offset - (commit.turn - this.#currentTurn) * this.#saved!.settings.turnMs
      if (at > this.#nextTurnAt + 10) this.#nextTurnAt = at
    }
    this.tick()
  }

  #playDueTurns(): void {
    while (this.phase === 'running') {
      const turn = this.#currentTurn
      const mine = this.#mine.get(turn)
      const theirs = this.#theirs.get(turn)
      if (!mine || !theirs) return
      const early = mine.early && theirs.commit.early
      if (!early && this.#env.now() < this.#nextTurnAt) return

      const { settings, color, state } = this.#saved!
      const isColor = (color: Color) => (change: Change) => change.piece.startsWith(color)
      const changes = [...mine.changes.filter(isColor(color)), ...theirs.commit.changes.filter(isColor(other(color)))]
      const next = playTurn(state, changes, settings.freezeTurns)
      this.#saved = { ...this.#saved!, state: next, remainingMs: settings.turnMs }
      this.#nextTurnAt = (early ? this.#env.now() : Math.max(this.#nextTurnAt, theirs.arrived)) + settings.turnMs
      this.#mine.delete(turn)
      this.#theirs.delete(turn)
      this.#checksums.set(turn, checksum(next))
      this.#checksums.delete(turn - 100)
      this.#dropVoidChanges()

      if (next.result) {
        this.#halt()
        this.phase = 'over'
      } else if (mine.pause || theirs.commit.pause) {
        this.#nextTurnAt = this.#env.now() + settings.turnMs
        this.#halt()
        this.#epoch += '+'
        this.phase = 'paused'
      }
      this.#save()
    }
  }

  #dropVoidChanges(): void {
    for (const change of this.#pending.values()) {
      const piece = this.#saved!.state.pieces.find(piece => piece.id === change.piece)
      if (!piece || !same(piece.at, change.from)) this.#pending.delete(change.piece)
    }
  }

  #bestPong() { return this.#pongs.reduce((best, pong) => pong.rtt < best.rtt ? pong : best) }

  #save(): void {
    this.#saved = { ...this.#saved!, pending: [...this.#pending.values()] }
    this.#env.save(this.#saved)
  }
}
